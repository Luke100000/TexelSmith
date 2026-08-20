export interface FaceUVTransform {
    rotation: number;
    uForward: boolean;
    vForward: boolean;
}

export interface FaceWithUVTransform {
    uv?: readonly number[];
    rotation?: number;
}

function normalizeQuarterTurns(rotation: number | undefined): number {
    const numericRotation = Number.isFinite(rotation) ? rotation ?? 0 : 0;
    return ((Math.round(numericRotation / 90) % 4) + 4) % 4;
}

/** Gets the UV orientation used by Blockbench. */
export function getFaceUVTransform(face: FaceWithUVTransform): FaceUVTransform {
    const x1 = face.uv?.[0] ?? 0;
    const y1 = face.uv?.[1] ?? 0;
    const x2 = face.uv?.[2] ?? x1;
    const y2 = face.uv?.[3] ?? y1;
    return {
        rotation: normalizeQuarterTurns(face.rotation),
        uForward: x2 >= x1,
        vForward: y2 >= y1,
    };
}

/** Maps normalized UV coordinates using Blockbench's rotation order. */
function mapFaceUVCoordinates(
    u: number,
    v: number,
    transform: FaceUVTransform,
): [number, number] {
    let localU = transform.uForward ? u : 1 - u;
    let localV = transform.vForward ? v : 1 - v;

    for (let turn = 0; turn < transform.rotation; turn++) {
        [localU, localV] = [1 - localV, localU];
    }

    return [localU, localV];
}

/** Maps a texture point to local face UVs without rounding the UV rectangle. */
export function mapTexturePointToLocalUV(
    x: number,
    y: number,
    face: FaceWithUVTransform,
): [number, number] {
    const x1 = face.uv?.[0] ?? 0;
    const y1 = face.uv?.[1] ?? 0;
    const x2 = face.uv?.[2] ?? x1;
    const y2 = face.uv?.[3] ?? y1;
    let localU = x2 === x1 ? 0.5 : (x - x1) / (x2 - x1);
    let localV = y2 === y1 ? 0.5 : (y - y1) / (y2 - y1);

    for (let turn = 0; turn < normalizeQuarterTurns(face.rotation); turn++) {
        [localU, localV] = [1 - localV, localU];
    }

    return [localU, localV];
}

export function mapFacePixelToLocalUV(
    x: number,
    y: number,
    width: number,
    height: number,
    transform: FaceUVTransform,
    pixelCenter = false,
): [number, number] {
    const u = pixelCenter
        ? (x + 0.5) / Math.max(1, width)
        : width <= 1
            ? 0.5
            : x / (width - 1);
    const v = pixelCenter
        ? (y + 0.5) / Math.max(1, height)
        : height <= 1
            ? 0.5
            : y / (height - 1);
    return mapFaceUVCoordinates(u, v, transform);
}
