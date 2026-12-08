import {type AOSettings, getAOSettings} from './ao-settings';
import {getCubeSettings} from './cube-settings';
import {
    type CubeSpaceTransform,
    getCubeSpaceTransform,
    getCubeWorldBounds,
    transformLocalDirection,
    transformLocalPoint,
} from './cube-space';
import {type FaceUVTransform, getFaceUVTransform, mapFacePixelToLocalUV} from './face-uv';
import {getLinkedTextures} from './linked-models';
import {AO_LAYER_NAME, ensureTextureLayers, restoreTextureLayer} from './texture-layers';

export const AO_MAX_DISTANCE = 64;
const AO_EPSILON = 0.001;
const AO_RAY_ORIGIN_RADIUS = 0.5;
const AO_BVH_LEAF_SIZE = 4;

type Vec3 = readonly [number, number, number];
type MutableVec3 = [number, number, number];

export interface AOCuboid {
    id: string;
    min: Vec3;
    max: Vec3;
    transform: CubeSpaceTransform;
}

export interface AOFaceUV {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface AOFace {
    cuboidId: string;
    direction: string;
    uv: AOFaceUV;
    uvTransform: FaceUVTransform;
    cube: {
        from: Vec3;
        to: Vec3;
    };
    transform: CubeSpaceTransform;
}

interface BVHNode {
    min: MutableVec3;
    max: MutableVec3;
    cuboids: AOCuboid[] | null;
    left: BVHNode | null;
    right: BVHNode | null;
}

const FACE_NORMALS: Record<string, Vec3> = {
    north: [0, 0, -1],
    south: [0, 0, 1],
    east: [1, 0, 0],
    west: [-1, 0, 0],
    up: [0, 1, 0],
    down: [0, -1, 0],
};

const FACE_AXES: Record<string, [number, number]> = {
    north: [0, 1],
    south: [0, 1],
    east: [2, 1],
    west: [2, 1],
    up: [0, 2],
    down: [0, 2],
};

const FACE_PLANE: Record<string, [number, 0 | 1, 0 | 1, 0 | 1]> = {
    north: [2, 0, 1, 1],
    south: [2, 1, 1, 0],
    east: [0, 1, 1, 1],
    west: [0, 0, 1, 0],
    up: [1, 1, 0, 0],
    down: [1, 0, 1, 0],
};

function clamp01(value: number): number {
    return Math.min(1, Math.max(0, value));
}

function hash01(x: number, y: number): number {
    const value = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return value - Math.floor(value);
}

function radicalInverseBase2(value: number): number {
    let result = 0;
    let bit = 0.5;
    while (value > 0) {
        if (value % 2 === 1) result += bit;
        value = Math.floor(value / 2);
        bit *= 0.5;
    }
    return result;
}

function hammersley(index: number, count: number): [number, number] {
    return [index / count, radicalInverseBase2(index)];
}

function makeOrthonormalBasis(normal: Vec3): [Vec3, Vec3] {
    const reference: Vec3 = Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const crossU: MutableVec3 = [
        reference[1] * normal[2] - reference[2] * normal[1],
        reference[2] * normal[0] - reference[0] * normal[2],
        reference[0] * normal[1] - reference[1] * normal[0],
    ];
    const lengthU = Math.hypot(crossU[0], crossU[1], crossU[2]) || 1;
    const u: Vec3 = [crossU[0] / lengthU, crossU[1] / lengthU, crossU[2] / lengthU];
    const v: Vec3 = [
        normal[1] * u[2] - normal[2] * u[1],
        normal[2] * u[0] - normal[0] * u[2],
        normal[0] * u[1] - normal[1] * u[0],
    ];
    return [u, v];
}

function expandBounds(node: BVHNode, cuboid: AOCuboid): void {
    for (let axis = 0; axis < 3; axis++) {
        node.min[axis] = Math.min(node.min[axis] ?? Infinity, cuboid.min[axis] ?? Infinity);
        node.max[axis] = Math.max(node.max[axis] ?? -Infinity, cuboid.max[axis] ?? -Infinity);
    }
}

function buildBVH(cuboids: readonly AOCuboid[]): BVHNode {
    const node: BVHNode = {
        min: [Infinity, Infinity, Infinity],
        max: [-Infinity, -Infinity, -Infinity],
        cuboids: null,
        left: null,
        right: null,
    };
    cuboids.forEach((cuboid) => expandBounds(node, cuboid));

    if (cuboids.length <= AO_BVH_LEAF_SIZE) {
        node.cuboids = [...cuboids];
        return node;
    }

    let longestAxis = 0;
    for (let axis = 1; axis < 3; axis++) {
        const axisExtent = (node.max[axis] ?? 0) - (node.min[axis] ?? 0);
        const currentExtent = (node.max[longestAxis] ?? 0) - (node.min[longestAxis] ?? 0);
        if (axisExtent > currentExtent) longestAxis = axis;
    }

    const sorted = [...cuboids].sort((left, right) => {
        const leftCenter = ((left.min[longestAxis] ?? 0) + (left.max[longestAxis] ?? 0)) / 2;
        const rightCenter = ((right.min[longestAxis] ?? 0) + (right.max[longestAxis] ?? 0)) / 2;
        return leftCenter - rightCenter;
    });
    const mid = Math.floor(sorted.length / 2);
    node.left = buildBVH(sorted.slice(0, mid));
    node.right = buildBVH(sorted.slice(mid));
    return node;
}

function rayHitsAABB(
    origin: Vec3,
    invDir: Vec3,
    min: Vec3,
    max: Vec3,
    near: number,
    far: number,
): boolean {
    for (let axis = 0; axis < 3; axis++) {
        const inv = invDir[axis];
        if (inv === undefined || !Number.isFinite(inv)) {
            if ((origin[axis] ?? 0) < (min[axis] ?? 0) || (origin[axis] ?? 0) > (max[axis] ?? 0)) {
                return false;
            }
            continue;
        }

        let t0 = ((min[axis] ?? 0) - (origin[axis] ?? 0)) * inv;
        let t1 = ((max[axis] ?? 0) - (origin[axis] ?? 0)) * inv;
        if (t0 > t1) {
            const swap = t0;
            t0 = t1;
            t1 = swap;
        }
        if (t0 > near) near = t0;
        if (t1 < far) far = t1;
        if (far < near) return false;
    }
    return true;
}

function rayHitsBVH(
    node: BVHNode,
    origin: Vec3,
    direction: Vec3,
    invDir: Vec3,
    near: number,
    far: number,
    excludeId: string,
): boolean {
    if (!rayHitsAABB(origin, invDir, node.min, node.max, near, far)) return false;

    if (node.cuboids) {
        for (const cuboid of node.cuboids) {
            if (cuboid.id === excludeId) continue;
            if (rayHitsOBB(origin, direction, cuboid.transform, near, far)) return true;
        }
        return false;
    }

    return (
        (node.left !== null &&
            rayHitsBVH(node.left, origin, direction, invDir, near, far, excludeId)) ||
        (node.right !== null &&
            rayHitsBVH(node.right, origin, direction, invDir, near, far, excludeId))
    );
}

function rayHitsOBB(
    origin: Vec3,
    direction: Vec3,
    transform: CubeSpaceTransform,
    near: number,
    far: number,
): boolean {
    const offset: Vec3 = [
        origin[0] - transform.center[0],
        origin[1] - transform.center[1],
        origin[2] - transform.center[2],
    ];

    for (let axis = 0; axis < 3; axis++) {
        const basis = transform.axes[axis]!;
        const localOrigin = offset[0] * basis[0] + offset[1] * basis[1] + offset[2] * basis[2];
        const localDirection =
            direction[0] * basis[0] + direction[1] * basis[1] + direction[2] * basis[2];
        const extent = transform.halfExtents[axis] ?? 0;

        if (Math.abs(localDirection) < AO_EPSILON) {
            if (Math.abs(localOrigin) > extent) return false;
            continue;
        }

        let t0 = (-extent - localOrigin) / localDirection;
        let t1 = (extent - localOrigin) / localDirection;
        if (t0 > t1) {
            const swap = t0;
            t0 = t1;
            t1 = swap;
        }
        if (t0 > near) near = t0;
        if (t1 < far) far = t1;
        if (far < near) return false;
    }
    return true;
}

function getFacePoint(face: AOFace, localX: number, localY: number): Vec3 {
    const {from, to} = face.cube;
    const size: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const [uAxis, vAxis] = FACE_AXES[face.direction] ?? [0, 1];
    const [planeAxis, planeEnd, vFlip, uFlip] = FACE_PLANE[face.direction] ?? [2, 0, 0, 0];
    const [u, v] = mapFacePixelToLocalUV(
        localX,
        localY,
        face.uv.width,
        face.uv.height,
        face.uvTransform,
        true,
    );
    const point: MutableVec3 = [0, 0, 0];
    point[uAxis] =
        uFlip === 1
            ? (to[uAxis] ?? 0) - u * (size[uAxis] ?? 0)
            : (from[uAxis] ?? 0) + u * (size[uAxis] ?? 0);
    point[vAxis] =
        vFlip === 1
            ? (to[vAxis] ?? 0) - v * (size[vAxis] ?? 0)
            : (from[vAxis] ?? 0) + v * (size[vAxis] ?? 0);
    point[planeAxis] = planeEnd === 0 ? (from[planeAxis] ?? 0) : (to[planeAxis] ?? 0);
    return transformLocalPoint(face.transform, point);
}

function computeAO(
    bvh: BVHNode,
    point: Vec3,
    normal: Vec3,
    basis: [Vec3, Vec3],
    excludeId: string,
    rotation: number,
    rayCount: number,
): number {
    let visible = 0;
    const [basisU, basisV] = basis;
    const originPhase = (rotation / (2 * Math.PI) + 0.5) % 1;
    for (let i = 0; i < rayCount; i++) {
        const [u0, u1] = hammersley(i, rayCount);
        const originU = ((u0 + originPhase) % 1 - 0.5) * AO_RAY_ORIGIN_RADIUS * 2;
        const originV = ((u1 + originPhase * 0.61803398875) % 1 - 0.5) * AO_RAY_ORIGIN_RADIUS * 2;
        const origin: Vec3 = [
            point[0] + basisU[0] * originU + basisV[0] * originV + normal[0] * AO_EPSILON,
            point[1] + basisU[1] * originU + basisV[1] * originV + normal[1] * AO_EPSILON,
            point[2] + basisU[2] * originU + basisV[2] * originV + normal[2] * AO_EPSILON,
        ];
        const phi = 2 * Math.PI * u0 + rotation;
        const radius = Math.sqrt(u1);
        const height = Math.sqrt(Math.max(0, 1 - u1));
        const horizontalX = radius * Math.cos(phi);
        const horizontalY = radius * Math.sin(phi);
        const direction: Vec3 = [
            basisU[0] * horizontalX + basisV[0] * horizontalY + normal[0] * height,
            basisU[1] * horizontalX + basisV[1] * horizontalY + normal[1] * height,
            basisU[2] * horizontalX + basisV[2] * horizontalY + normal[2] * height,
        ];
        const invDir: Vec3 = [1 / direction[0], 1 / direction[1], 1 / direction[2]];

        if (
            !rayHitsBVH(
                bvh,
                origin,
                direction,
                invDir,
                AO_EPSILON,
                AO_MAX_DISTANCE,
                excludeId,
            )
        ) {
            visible += 1;
        }
    }
    return visible / rayCount;
}

function paintFaceAO(
    context: CanvasRenderingContext2D,
    face: AOFace,
    bvh: BVHNode,
    textureWidth: number,
    textureHeight: number,
    settings: AOSettings,
): void {
    const localNormal = FACE_NORMALS[face.direction];
    if (!localNormal) return;
    const normal = transformLocalDirection(face.transform, localNormal);
    const basis = makeOrthonormalBasis(normal);

    const x = Math.max(0, face.uv.x);
    const y = Math.max(0, face.uv.y);
    const right = Math.min(textureWidth, face.uv.x + face.uv.width);
    const bottom = Math.min(textureHeight, face.uv.y + face.uv.height);
    const width = right - x;
    const height = bottom - y;
    if (width <= 0 || height <= 0) return;

    const image = context.createImageData(width, height);
    for (let localY = 0; localY < height; localY++) {
        for (let localX = 0; localX < width; localX++) {
            const faceX = x + localX - face.uv.x;
            const faceY = y + localY - face.uv.y;
            const point = getFacePoint(face, faceX, faceY);
            const rotation = 2 * Math.PI * hash01(x + localX, y + localY);
            const ao = computeAO(
                bvh,
                point,
                normal,
                basis,
                face.cuboidId,
                rotation,
                settings.rayCount,
            );
            const curved = Math.pow(ao, settings.exponent);
            const normalizer = 1 / (2 * (1 - Math.pow(0.5, settings.exponent)));
            const shade = 1 - settings.strength * (1 - curved) * normalizer;
            const value = Math.round(clamp01(shade) * 255);
            const index = (localY * width + localX) * 4;
            image.data[index] = value;
            image.data[index + 1] = value;
            image.data[index + 2] = value;
            image.data[index + 3] = 255;
        }
    }
    context.putImageData(image, x, y);
}

function bakeTextureAO(
    texture: Texture,
    faces: readonly AOFace[],
    frozen: readonly AOFaceUV[],
    bvh: BVHNode | null,
): void {
    if (!ensureTextureLayers(texture)) return;

    const width = texture.canvas.width;
    const height = texture.canvas.height;
    if (width <= 0 || height <= 0) return;

    const selectedLayer = texture.selected_layer;
    const previousAO = texture.layers.find((layer) => layer.name === AO_LAYER_NAME);

    const layer =
        previousAO ?? new TextureLayer({name: AO_LAYER_NAME, blend_mode: 'multiply'}, texture);
    layer.blend_mode = 'multiply';
    if (layer.canvas.width !== width || layer.canvas.height !== height) {
        layer.setSize(width, height);
    }

    if (!texture.layers.includes(layer)) texture.layers.push(layer);
    texture.layers.splice(texture.layers.indexOf(layer), 1);
    texture.layers.push(layer);

    try {
        const context = layer.canvas.getContext('2d');
        if (context) {
            const kept = previousAO
                ? frozen.map((uv) => ({uv, image: context.getImageData(uv.x, uv.y, uv.width, uv.height)}))
                : [];
            context.clearRect(0, 0, width, height);
            kept.forEach(({uv, image}) => context.putImageData(image, uv.x, uv.y));
            if (bvh) {
                const settings = getAOSettings();
                faces.forEach((face) => paintFaceAO(context, face, bvh, width, height, settings));
            }
        }

        texture.layers_enabled = true;
        texture.updateChangesAfterEdit();
    } finally {
        restoreTextureLayer(texture, selectedLayer);
    }
}

export function bakeAmbientOcclusion(
    facesByTexture: ReadonlyMap<Texture, readonly AOFace[]>,
    cuboids: readonly AOCuboid[],
    frozenByTexture: ReadonlyMap<Texture, readonly AOFaceUV[]> = new Map(),
): void {
    const bvh = cuboids.length > 0 ? buildBVH(cuboids) : null;
    const textures = new Set([...facesByTexture.keys(), ...frozenByTexture.keys()]);
    textures.forEach((texture) => bakeTextureAO(
        texture,
        facesByTexture.get(texture) ?? [],
        frozenByTexture.get(texture) ?? [],
        bvh,
    ));
}

function getFaceUV(face: CubeFace): AOFaceUV | undefined {
    const [x1, y1, x2, y2] = face.uv;
    const x = Math.floor(Math.min(x1, x2));
    const y = Math.floor(Math.min(y1, y2));
    const width = Math.ceil(Math.max(x1, x2)) - x;
    const height = Math.ceil(Math.max(y1, y2)) - y;
    return width > 0 && height > 0 ? {x, y, width, height} : undefined;
}

/**
 * Rebakes the AO layer of every texture the cubes use. Receivers with auto lighting
 * disabled keep their current AO unless they are in `forced`.
 */
export function bakeCubeAmbientOcclusion(cubes: readonly Cube[], forced: readonly Cube[] = []): void {
    const cuboids: AOCuboid[] = [];
    const facesByTexture = new Map<Texture, AOFace[]>();
    const frozenByTexture = new Map<Texture, AOFaceUV[]>();
    const linkedTextures = getLinkedTextures();

    cubes.forEach((cube) => {
        const settings = getCubeSettings(cube);

        const transform = getCubeSpaceTransform(cube);
        if (settings.cast_ao) {
            const bounds = getCubeWorldBounds(transform);
            cuboids.push({id: cube.uuid, min: bounds.min, max: bounds.max, transform});
        }
        if (!settings.receive_ao) return;
        const frozen = !settings.auto_lighting && !forced.includes(cube);

        const from: Vec3 = [
            Math.min(cube.from[0], cube.to[0]),
            Math.min(cube.from[1], cube.to[1]),
            Math.min(cube.from[2], cube.to[2]),
        ];
        const to: Vec3 = [
            Math.max(cube.from[0], cube.to[0]),
            Math.max(cube.from[1], cube.to[1]),
            Math.max(cube.from[2], cube.to[2]),
        ];
        Object.entries(cube.faces).forEach(([direction, face]) => {
            if (!FACE_NORMALS[direction]) return;
            const texture = face.getTexture();
            const uv = getFaceUV(face);
            if (!texture || linkedTextures.has(texture) || !uv) return;

            if (frozen) {
                frozenByTexture.set(texture, [...frozenByTexture.get(texture) ?? [], uv]);
                return;
            }
            const faces = facesByTexture.get(texture) ?? [];
            faces.push({
                cuboidId: cube.uuid,
                direction,
                uv,
                uvTransform: getFaceUVTransform(face),
                cube: {from, to},
                transform,
            });
            facesByTexture.set(texture, faces);
        });
    });

    bakeAmbientOcclusion(facesByTexture, cuboids, frozenByTexture);
}
