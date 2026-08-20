export type CubeSpaceVec3 = readonly [number, number, number];

export interface CubeSpaceTransform {
    /** The cube center in its local coordinate system. */
    localCenter: CubeSpaceVec3;
    /** The cube center after cube/group/world transforms have been applied. */
    center: CubeSpaceVec3;
    /** World-space directions of the cube's local +X, +Y and +Z axes. */
    axes: readonly [CubeSpaceVec3, CubeSpaceVec3, CubeSpaceVec3];
    halfExtents: CubeSpaceVec3;
}

function vectorLength(vector: CubeSpaceVec3): number {
    return Math.hypot(vector[0], vector[1], vector[2]);
}

function normalize(vector: CubeSpaceVec3): CubeSpaceVec3 {
    const length = vectorLength(vector);
    return length > 0
        ? [vector[0] / length, vector[1] / length, vector[2] / length]
        : [0, 0, 0];
}

function subtract(left: CubeSpaceVec3, right: CubeSpaceVec3): CubeSpaceVec3 {
    return [left[0] - right[0], left[1] - right[1], left[2] - right[2]];
}

function scale(vector: CubeSpaceVec3, factor: number): CubeSpaceVec3 {
    return [vector[0] * factor, vector[1] * factor, vector[2] * factor];
}

function add(left: CubeSpaceVec3, right: CubeSpaceVec3): CubeSpaceVec3 {
    return [left[0] + right[0], left[1] + right[1], left[2] + right[2]];
}

function average(points: readonly CubeSpaceVec3[]): CubeSpaceVec3 {
    const sum = points.reduce<CubeSpaceVec3>(
        (total, point) => add(total, point),
        [0, 0, 0],
    );
    return scale(sum, 1 / Math.max(1, points.length));
}

function isVector(value: unknown): value is CubeSpaceVec3 {
    return (
        Array.isArray(value) &&
        value.length >= 3 &&
        Number.isFinite(value[0]) &&
        Number.isFinite(value[1]) &&
        Number.isFinite(value[2])
    );
}

function identityTransform(cube: Cube): CubeSpaceTransform {
    const localCenter: CubeSpaceVec3 = [
        (cube.from[0] + cube.to[0]) * 0.5,
        (cube.from[1] + cube.to[1]) * 0.5,
        (cube.from[2] + cube.to[2]) * 0.5,
    ];
    return {
        localCenter,
        center: localCenter,
        axes: [
            [1, 0, 0],
            [0, 1, 0],
            [0, 0, 1],
        ],
        halfExtents: [
            Math.abs(cube.to[0] - cube.from[0]) * 0.5,
            Math.abs(cube.to[1] - cube.from[1]) * 0.5,
            Math.abs(cube.to[2] - cube.from[2]) * 0.5,
        ],
    };
}

/** Uses composed vertices so cube and parent transforms are included. */
export function getCubeSpaceTransform(cube: Cube): CubeSpaceTransform {
    const fallback = identityTransform(cube);
    if (typeof cube.getGlobalVertexPositions !== 'function') return fallback;

    let rawPositions: unknown;
    try {
        rawPositions = cube.getGlobalVertexPositions();
    } catch {
        return fallback;
    }
    if (!Array.isArray(rawPositions) || rawPositions.length !== 8) return fallback;

    const positions = rawPositions.filter(isVector);
    if (positions.length !== 8) return fallback;

    // Vertex 6 is the from/from/from corner; 3, 4, and 7 are adjacent.
    const localEdges: CubeSpaceVec3[] = [
        subtract(positions[3]!, positions[6]!),
        subtract(positions[4]!, positions[6]!),
        subtract(positions[7]!, positions[6]!),
    ];
    const extents = localEdges.map(vectorLength) as [number, number, number];
    if (extents.some((extent) => extent <= 0)) return fallback;

    // Keep axes aligned with increasing local coordinates for inverted cubes.
    const signs = [
        Math.sign(cube.to[0] - cube.from[0]) || 1,
        Math.sign(cube.to[1] - cube.from[1]) || 1,
        Math.sign(cube.to[2] - cube.from[2]) || 1,
    ];
    const axes = localEdges.map((edge, index) => normalize(scale(edge, signs[index] ?? 1))) as [
        CubeSpaceVec3,
        CubeSpaceVec3,
        CubeSpaceVec3,
    ];

    return {
        localCenter: fallback.localCenter,
        center: average(positions),
        axes,
        halfExtents: [extents[0] * 0.5, extents[1] * 0.5, extents[2] * 0.5],
    };
}

export function transformLocalPoint(
    transform: CubeSpaceTransform,
    point: CubeSpaceVec3,
): CubeSpaceVec3 {
    const offset: CubeSpaceVec3 = [
        point[0] - transform.localCenter[0],
        point[1] - transform.localCenter[1],
        point[2] - transform.localCenter[2],
    ];
    return [
        transform.center[0] +
        transform.axes[0][0] * offset[0] +
        transform.axes[1][0] * offset[1] +
        transform.axes[2][0] * offset[2],
        transform.center[1] +
        transform.axes[0][1] * offset[0] +
        transform.axes[1][1] * offset[1] +
        transform.axes[2][1] * offset[2],
        transform.center[2] +
        transform.axes[0][2] * offset[0] +
        transform.axes[1][2] * offset[1] +
        transform.axes[2][2] * offset[2],
    ];
}

export function transformLocalDirection(
    transform: CubeSpaceTransform,
    direction: CubeSpaceVec3,
): CubeSpaceVec3 {
    return normalize([
        transform.axes[0][0] * direction[0] +
        transform.axes[1][0] * direction[1] +
        transform.axes[2][0] * direction[2],
        transform.axes[0][1] * direction[0] +
        transform.axes[1][1] * direction[1] +
        transform.axes[2][1] * direction[2],
        transform.axes[0][2] * direction[0] +
        transform.axes[1][2] * direction[1] +
        transform.axes[2][2] * direction[2],
    ]);
}

export function getCubeWorldBounds(transform: CubeSpaceTransform): {
    min: CubeSpaceVec3;
    max: CubeSpaceVec3;
} {
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (const x of [-1, 1]) {
        for (const y of [-1, 1]) {
            for (const z of [-1, 1]) {
                const point: CubeSpaceVec3 = [
                    transform.center[0] +
                    transform.axes[0][0] * transform.halfExtents[0] * x +
                    transform.axes[1][0] * transform.halfExtents[1] * y +
                    transform.axes[2][0] * transform.halfExtents[2] * z,
                    transform.center[1] +
                    transform.axes[0][1] * transform.halfExtents[0] * x +
                    transform.axes[1][1] * transform.halfExtents[1] * y +
                    transform.axes[2][1] * transform.halfExtents[2] * z,
                    transform.center[2] +
                    transform.axes[0][2] * transform.halfExtents[0] * x +
                    transform.axes[1][2] * transform.halfExtents[1] * y +
                    transform.axes[2][2] * transform.halfExtents[2] * z,
                ];
                for (let axis = 0; axis < 3; axis++) {
                    min[axis] = Math.min(min[axis] ?? Infinity, point[axis] ?? Infinity);
                    max[axis] = Math.max(max[axis] ?? -Infinity, point[axis] ?? -Infinity);
                }
            }
        }
    }
    return {min, max};
}
