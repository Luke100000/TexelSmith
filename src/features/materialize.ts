import {Material, MATERIAL_FACE_DIRECTIONS, type MaterialFace, type MaterialFaceDirection,} from './material';
import {
    getCubeSettings,
    getMaterialInstance,
    type MaterialAxis,
    MaterialInstance,
    type MaterialTilingMode,
} from './cube-settings';
import {type FaceUVTransform, getFaceUVTransform, mapTexturePointToLocalUV,} from './face-uv';
import {type CubeSpaceTransform, getCubeSpaceTransform, transformLocalDirection,} from './cube-space';
import {getBevelLightVector} from './lighting-settings';
import {getLinkedTextures} from './linked-models';
import {restoreTextureLayer, selectGeneratedLayer} from './texture-layers';

interface PaintRegion {
    x: number;
    y: number;
    width: number;
    height: number;
}

interface TexturePaintRegion {
    cube: Cube;
    direction: MaterialFaceDirection;
    face: MaterialFace;
    uvFace: CubeFace;
    region: PaintRegion;
    instance: MaterialInstance;
    uvTransform: FaceUVTransform;
    bevelLightLevels: BevelLightLevels;
}

interface TexturePaintTarget {
    texture: Texture;
    regions: TexturePaintRegion[];
}

export interface MaterialPaintOptions {
    faceFilter?: (cube: Cube, direction: string, face: CubeFace) => boolean;
    manageUndo?: boolean;
}

export interface MaterialImage {
    width: number;
    height: number;
    data: Uint8ClampedArray;
}

const materialImageCache = new Map<string, Promise<MaterialImage>>();

type Vector3 = readonly [number, number, number];

function normalizeVector(vector: Vector3): Vector3 {
    const length = Math.hypot(vector[0], vector[1], vector[2]);
    return length > 0
        ? [vector[0] / length, vector[1] / length, vector[2] / length]
        : [0, 0, 0];
}

function dotVector(left: Vector3, right: Vector3): number {
    return left[0] * right[0] + left[1] * right[1] + left[2] * right[2];
}

// Keep the two edge axes distinct so all four bevel sides remain readable.
const BEVEL_DIAGONAL_LIGHT = 0.6;
const BEVEL_HIGHLIGHT_LEVELS = [1, BEVEL_DIAGONAL_LIGHT, -BEVEL_DIAGONAL_LIGHT, -1] as const;

type BevelEdge = 'uNegative' | 'uPositive' | 'vNegative' | 'vPositive';
type BevelLightLevels = Record<BevelEdge, number>;

const FACE_BEVEL_BASIS: Record<string, { normal: Vector3; u: Vector3; v: Vector3 }> = {
    north: {normal: [0, 0, -1], u: [-1, 0, 0], v: [0, -1, 0]},
    south: {normal: [0, 0, 1], u: [1, 0, 0], v: [0, -1, 0]},
    east: {normal: [1, 0, 0], u: [0, 0, -1], v: [0, -1, 0]},
    west: {normal: [-1, 0, 0], u: [0, 0, 1], v: [0, -1, 0]},
    up: {normal: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1]},
    down: {normal: [0, -1, 0], u: [1, 0, 0], v: [0, 0, -1]},
};

function addVectors(left: Vector3, right: Vector3): Vector3 {
    return [left[0] + right[0], left[1] + right[1], left[2] + right[2]];
}

function getBevelEdgeNormal(
    normal: Vector3,
    tangent: Vector3,
    sign: -1 | 1,
): Vector3 {
    return normalizeVector(
        addVectors(normal, [tangent[0] * sign, tangent[1] * sign, tangent[2] * sign]),
    );
}

function getBevelLightLevels(
    cubeTransform: CubeSpaceTransform,
    direction: string,
): BevelLightLevels {
    const basis = FACE_BEVEL_BASIS[direction] ?? FACE_BEVEL_BASIS.north!;
    const light = getBevelLightVector();
    const edges: { key: BevelEdge; light: number }[] = [
        {
            key: 'uNegative',
            light: dotVector(
                transformLocalDirection(cubeTransform, getBevelEdgeNormal(basis.normal, basis.u, -1)),
                light,
            ),
        },
        {
            key: 'uPositive',
            light: dotVector(
                transformLocalDirection(cubeTransform, getBevelEdgeNormal(basis.normal, basis.u, 1)),
                light,
            ),
        },
        {
            key: 'vNegative',
            light: dotVector(
                transformLocalDirection(cubeTransform, getBevelEdgeNormal(basis.normal, basis.v, -1)),
                light,
            ),
        },
        {
            key: 'vPositive',
            light: dotVector(
                transformLocalDirection(cubeTransform, getBevelEdgeNormal(basis.normal, basis.v, 1)),
                light,
            ),
        },
    ];
    edges.sort((left, right) => right.light - left.light);

    const levels = {} as BevelLightLevels;
    edges.forEach((edge, index) => {
        levels[edge.key] = BEVEL_HIGHLIGHT_LEVELS[index] ?? 0;
    });
    return levels;
}

function getCubeFaceDirection(direction: string): MaterialFaceDirection | undefined {
    return MATERIAL_FACE_DIRECTIONS.includes(direction as MaterialFaceDirection)
        ? (direction as MaterialFaceDirection)
        : undefined;
}

const MATERIAL_FACE_BY_TOP_AXIS: Record<
    MaterialAxis,
    Record<MaterialFaceDirection, MaterialFaceDirection>
> = {
    y: {
        north: 'north', south: 'south', east: 'east', west: 'west', up: 'up', down: 'down',
    },
    x: {
        north: 'north', south: 'south', east: 'up', west: 'down', up: 'west', down: 'east',
    },
    z: {
        north: 'down', south: 'up', east: 'east', west: 'west', up: 'north', down: 'south',
    },
};

function getMaterialFaceDirection(
    cubeDirection: MaterialFaceDirection,
    axis: MaterialAxis,
): MaterialFaceDirection {
    return MATERIAL_FACE_BY_TOP_AXIS[axis][cubeDirection];
}

function loadMaterialImage(face: MaterialFace): Promise<MaterialImage> {
    const cachedImage = materialImageCache.get(face.source);
    if (cachedImage) return cachedImage;

    const imagePromise = new Promise<MaterialImage>((resolve, reject) => {
        if (typeof Image === 'undefined' || typeof document === 'undefined') {
            reject(new Error('Material image loading is unavailable in this Blockbench context.'));
            return;
        }

        const image = new Image();
        image.onload = () => {
            const width = image.naturalWidth || image.width;
            const height = image.naturalHeight || image.height;
            if (width === 0 || height === 0) {
                reject(new Error(`Material image ${face.path} has no dimensions.`));
                return;
            }

            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const context = canvas.getContext('2d', {willReadFrequently: true});
            if (!context) {
                reject(new Error(`Material image ${face.path} could not be read.`));
                return;
            }

            context.imageSmoothingEnabled = false;
            context.drawImage(image, 0, 0);
            resolve({
                width,
                height,
                data: context.getImageData(0, 0, width, height).data,
            });
        };
        image.onerror = () => reject(new Error(`Material image ${face.path} could not be loaded.`));
        image.src = face.source;
    });

    const cachedPromise = imagePromise.catch((error) => {
        materialImageCache.delete(face.source);
        throw error;
    });
    materialImageCache.set(face.source, cachedPromise);
    return cachedPromise;
}

function positiveModulo(value: number, divisor: number): number {
    return ((value % divisor) + divisor) % divisor;
}

const SMART_EDGE_WIDTH = 4;
const BAYER_4X4 = [
    0, 8, 2, 10,
    12, 4, 14, 6,
    3, 11, 1, 9,
    15, 7, 13, 5,
] as const;

function mirrorRepeat(coord: number, textureSize: number, faceSize: number): number {
    if (textureSize >= faceSize) return coord + Math.floor((textureSize - faceSize) / 2);

    const position = positiveModulo(coord, Math.max(1, faceSize));
    const offset = position % textureSize;
    return Math.floor(position / textureSize) % 2 === 0 ? offset : textureSize - 1 - offset;
}

function smartWrap(coord: number, faceSize: number, textureSize: number): number {
    const edge = Math.min(SMART_EDGE_WIDTH, Math.floor(faceSize / 2));
    if (coord < edge) return coord;
    if (coord >= faceSize - edge) return textureSize - (faceSize - coord);

    const textureInterior = Math.max(1, textureSize - edge * 2);
    const faceInterior = Math.max(1, faceSize - edge * 2);
    return mirrorRepeat(coord - edge, textureInterior, faceInterior) + edge;
}

function smartCoordinate(coord: number, faceSize: number, textureSize: number, dither: boolean): number {
    const edge = Math.min(SMART_EDGE_WIDTH, Math.floor(faceSize / 2));
    const wrapped = smartWrap(coord, faceSize, textureSize);
    if (!dither || faceSize <= edge * 2) return wrapped;
    if (coord === edge - 1) return smartWrap(edge, faceSize, textureSize);
    if (coord === faceSize - edge) return smartWrap(coord - 1, faceSize, textureSize);
    return wrapped;
}

function useSmartInterior(x: number, y: number): boolean {
    return (BAYER_4X4[(positiveModulo(y, 4) << 2) | positiveModulo(x, 4)] ?? 0) < 8;
}

export function sampleMaterialTexture(
    image: MaterialImage,
    u: number,
    v: number,
    faceWidth: number,
    faceHeight: number,
    tilingMode: MaterialTilingMode,
): [number, number, number, number] {
    const pixelU = Math.floor(u);
    const pixelV = Math.floor(v);
    const dither = useSmartInterior(pixelU, pixelV);
    const sourceX = tilingMode === 'smart'
        ? positiveModulo(smartCoordinate(pixelU, Math.max(1, Math.round(faceWidth)), image.width, dither), image.width)
        : positiveModulo(pixelU, image.width);
    const sourceY = tilingMode === 'smart'
        ? positiveModulo(smartCoordinate(pixelV, Math.max(1, Math.round(faceHeight)), image.height, dither), image.height)
        : positiveModulo(pixelV, image.height);
    const sourceIndex = (sourceY * image.width + sourceX) * 4;

    return [
        image.data[sourceIndex] ?? 0,
        image.data[sourceIndex + 1] ?? 0,
        image.data[sourceIndex + 2] ?? 0,
        image.data[sourceIndex + 3] ?? 255,
    ];
}

function collectTexturePaintTargets(
    cubes: readonly Cube[],
    material: Material,
    faceFilter?: MaterialPaintOptions['faceFilter'],
): {
    cubes: Cube[];
    targets: TexturePaintTarget[];
} {
    const targetMap = new Map<Texture, TexturePaintRegion[]>();
    const paintableCubes = new Set<Cube>();
    const linkedTextures = getLinkedTextures();

    cubes.forEach((cube) => {
        const cubeTransform = getCubeSpaceTransform(cube);
        Object.entries(cube.faces).forEach(([direction, face]) => {
            const cubeDirection = getCubeFaceDirection(direction);
            const texture = face.getTexture();
            if (
                !cubeDirection ||
                !texture ||
                linkedTextures.has(texture) ||
                (faceFilter && !faceFilter(cube, direction, face))
            ) {
                return;
            }

            const [x1, y1, x2, y2] = face.uv;
            const region = {
                x: Math.floor(Math.min(x1, x2)),
                y: Math.floor(Math.min(y1, y2)),
                width: Math.ceil(Math.max(x1, x2)) - Math.floor(Math.min(x1, x2)),
                height: Math.ceil(Math.max(y1, y2)) - Math.floor(Math.min(y1, y2)),
            };
            if (region.width === 0 || region.height === 0) return;

            const regions = targetMap.get(texture) ?? [];
            const instance = getMaterialInstance(cube);
            const materialInstance =
                instance?.material_id === material.id ? instance : new MaterialInstance(material.id);
            regions.push({
                cube,
                direction: cubeDirection,
                face: material.getFace(getMaterialFaceDirection(cubeDirection, materialInstance.axis)),
                uvFace: face,
                instance: materialInstance,
                region,
                uvTransform: getFaceUVTransform(face),
                bevelLightLevels: getBevelLightLevels(cubeTransform, direction),
            });
            targetMap.set(texture, regions);
            paintableCubes.add(cube);
        });
    });

    return {
        cubes: [...paintableCubes],
        targets: [...targetMap].map(([texture, regions]) => ({texture, regions})),
    };
}

function clamp(value: number, minimum: number, maximum: number): number {
    return Math.min(maximum, Math.max(minimum, value));
}

function getLocalFaceSize(
    face: CubeFace,
    uvTransform: FaceUVTransform,
): [number, number] {
    const [x1, y1, x2, y2] = face.uv;
    const width = Math.abs(x2 - x1);
    const height = Math.abs(y2 - y1);
    return uvTransform.rotation % 2 === 1
        ? [height, width]
        : [width, height];
}

function getCubeFaceSize(cube: Cube, direction: MaterialFaceDirection): [number, number] {
    const face = cube.faces[direction];
    return face
        ? getLocalFaceSize(face, getFaceUVTransform(face))
        : [1, 1];
}

/**
 * Maps Repeat mode onto a cube unwrap. The selected positive axis is the top
 * face; all four sides use that face's edge coordinates, and the bottom
 * follows one side so five cube seams share the same texture positions.
 */
function getRepeatCoordinates(
    cube: Cube,
    direction: MaterialFaceDirection,
    axis: MaterialAxis,
    u: number,
    v: number,
    width: number,
    height: number,
): [number, number] {
    if (axis === 'y') {
        const [topWidth, topHeight] = getCubeFaceSize(cube, 'up');
        const [, northHeight] = getCubeFaceSize(cube, 'north');
        switch (direction) {
            case 'up':
                return [u * topWidth, v * topHeight];
            case 'north':
                return [(1 - u) * topWidth, v * height];
            case 'south':
                return [u * topWidth, topHeight - 1 + v * height];
            case 'east':
                return [topWidth - 1 + v * height, (1 - u) * topHeight];
            case 'west':
                return [1 - v * height, u * topHeight];
            case 'down':
                return [u * topWidth, northHeight - 1 + (1 - v) * height];
        }
    }

    if (axis === 'x') {
        const [topWidth, topHeight] = getCubeFaceSize(cube, 'east');
        const [northWidth] = getCubeFaceSize(cube, 'north');
        switch (direction) {
            case 'east':
                return [u * topWidth, v * topHeight];
            case 'north':
                return [topWidth - 1 + u * width, v * topHeight];
            case 'south':
                return [1 - (1 - u) * width, v * topHeight];
            case 'up':
                return [(1 - v) * topWidth, 1 - (1 - u) * width];
            case 'down':
                return [v * topWidth, topHeight - 1 + (1 - u) * width];
            case 'west':
                return [topWidth + northWidth - 2 + u * width, v * topHeight];
        }
    }

    const [topWidth, topHeight] = getCubeFaceSize(cube, 'south');
    const [, eastHeight] = getCubeFaceSize(cube, 'east');
    switch (direction) {
        case 'south':
            return [u * topWidth, v * topHeight];
        case 'east':
            return [topWidth - 1 + u * width, v * topHeight];
        case 'west':
            return [1 - (1 - u) * width, v * topHeight];
        case 'up':
            return [u * topWidth, 1 - (1 - v) * height];
        case 'down':
            return [u * topWidth, topHeight - 1 + v * height];
        case 'north':
            return [topWidth + eastHeight - 2 + u * width, v * topHeight];
    }
}

interface Oklab {
    lightness: number;
    a: number;
    b: number;
}

const CHROMA_EPSILON = 0.00001;
const CHROMA_LIMIT_CACHE = new Map<string, number>();

function srgbToLinear(channel: number): number {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(channel: number): number {
    const value = clamp(channel, 0, 1);
    return (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055) * 255;
}

function rgbToOklab(red: number, green: number, blue: number): Oklab {
    const linearRed = srgbToLinear(red);
    const linearGreen = srgbToLinear(green);
    const linearBlue = srgbToLinear(blue);
    const l = Math.cbrt(0.4122214708 * linearRed + 0.5363325363 * linearGreen + 0.0514459929 * linearBlue);
    const m = Math.cbrt(0.2119034982 * linearRed + 0.6806995451 * linearGreen + 0.1073969566 * linearBlue);
    const s = Math.cbrt(0.0883024619 * linearRed + 0.2817188376 * linearGreen + 0.6299787005 * linearBlue);
    return {
        lightness: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
        a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
        b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    };
}

function oklabToLinear({lightness, a, b}: Oklab): [number, number, number] {
    const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [
        4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
}

function isInSrgbGamut(color: Oklab): boolean {
    return oklabToLinear(color).every((channel) => channel >= 0 && channel <= 1);
}

function maximumChroma(lightness: number, hue: number): number {
    const key = `${Math.round(lightness * 128)}:${Math.round(hue * 180 / Math.PI)}`;
    const cached = CHROMA_LIMIT_CACHE.get(key);
    if (cached !== undefined) return cached;

    let low = 0;
    let high = 0.5;
    for (let iteration = 0; iteration < 10; iteration += 1) {
        const chroma = (low + high) * 0.5;
        if (isInSrgbGamut({lightness, a: Math.cos(hue) * chroma, b: Math.sin(hue) * chroma})) {
            low = chroma;
        } else {
            high = chroma;
        }
    }
    if (CHROMA_LIMIT_CACHE.size > 8_192) CHROMA_LIMIT_CACHE.clear();
    CHROMA_LIMIT_CACHE.set(key, low);
    return low;
}

function fitOklabToSrgb(color: Oklab): Oklab {
    const lightness = clamp(color.lightness, 0, 1);
    if (isInSrgbGamut({...color, lightness})) return {...color, lightness};

    let low = 0;
    let high = 1;
    for (let iteration = 0; iteration < 10; iteration += 1) {
        const scale = (low + high) * 0.5;
        if (isInSrgbGamut({lightness, a: color.a * scale, b: color.b * scale})) {
            low = scale;
        } else {
            high = scale;
        }
    }
    return {lightness, a: color.a * low, b: color.b * low};
}

function smoothstep(start: number, end: number, value: number): number {
    const progress = clamp((value - start) / (end - start), 0, 1);
    return progress * progress * (3 - 2 * progress);
}

function getBevelBrightness(
    instance: MaterialInstance,
    localU: number,
    localV: number,
    localWidth: number,
    localHeight: number,
    bevelLightLevels: BevelLightLevels,
): number {
    const strength = clamp(instance.bevel_strength, 0, 1);
    const size = clamp(instance.bevel_size, 1, 64);
    if (strength === 0) return 0;

    const distanceUNegative = Math.max(0, localU * localWidth - 0.5);
    const distanceUPositive = Math.max(0, (1 - localU) * localWidth - 0.5);
    const distanceVNegative = Math.max(0, localV * localHeight - 0.5);
    const distanceVPositive = Math.max(0, (1 - localV) * localHeight - 0.5);
    const closestEdgeDistance = Math.min(
        distanceUNegative,
        distanceUPositive,
        distanceVNegative,
        distanceVPositive,
    );
    const bevelProgress = clamp(1 - closestEdgeDistance / size, 0, 1);
    if (bevelProgress === 0) return 0;

    // Keep all overlapping edges in the blend. Selecting only the nearest edge
    // creates a visible center seam when a large bevel reaches both sides.
    const edgeInfluenceUNegative = clamp(1 - distanceUNegative / size, 0, 1);
    const edgeInfluenceUPositive = clamp(1 - distanceUPositive / size, 0, 1);
    const edgeInfluenceVNegative = clamp(1 - distanceVNegative / size, 0, 1);
    const edgeInfluenceVPositive = clamp(1 - distanceVPositive / size, 0, 1);
    const totalEdgeInfluence =
        edgeInfluenceUNegative +
        edgeInfluenceUPositive +
        edgeInfluenceVNegative +
        edgeInfluenceVPositive;
    if (totalEdgeInfluence === 0) return 0;

    const edgeLight =
        (bevelLightLevels.uNegative * edgeInfluenceUNegative +
            bevelLightLevels.uPositive * edgeInfluenceUPositive +
            bevelLightLevels.vNegative * edgeInfluenceVNegative +
            bevelLightLevels.vPositive * edgeInfluenceVPositive) /
        totalEdgeInfluence;
    const roundness = clamp(instance.bevel_roundness, -1, 1);
    const roundnessProfile =
        roundness >= 0
            ? Math.sin(bevelProgress * Math.PI * 0.5)
            : 1 - Math.cos(bevelProgress * Math.PI * 0.5);
    const profile = 1 + (roundnessProfile - 1) * Math.abs(roundness);
    return strength * edgeLight * profile * 96;
}

function adjustMaterialPixel(
    red: number,
    green: number,
    blue: number,
    instance: MaterialInstance,
    localU: number,
    localV: number,
    localWidth: number,
    localHeight: number,
    bevelLightLevels: BevelLightLevels,
): [number, number, number] {
    const normalizedX = localU * 2 - 1;
    const normalizedY = localV * 2 - 1;
    const distanceFromCenter = clamp(
        Math.sqrt(normalizedX ** 2 + normalizedY ** 2) / Math.SQRT2,
        0,
        1,
    );
    const centerBias = 1 - distanceFromCenter * 2;
    const roundnessBrightness = instance.roundness * centerBias * 255;
    const bevelBrightness = getBevelBrightness(
        instance,
        localU,
        localV,
        localWidth,
        localHeight,
        bevelLightLevels,
    );
    const color = rgbToOklab(red, green, blue);
    const brightness = Math.sign(instance.brightness) * instance.brightness ** 2;
    color.lightness = clamp(
        color.lightness + brightness + (roundnessBrightness + bevelBrightness) / 255,
        0,
        1,
    );
    color.lightness = clamp(0.5 + (color.lightness - 0.5) * 2 ** instance.contrast, 0, 1);

    let chroma = Math.hypot(color.a, color.b);
    let hue = Math.atan2(color.b, color.a) + instance.hue_shift * Math.PI / 180;
    if (chroma > CHROMA_EPSILON) {
        if (instance.saturation < 0) chroma *= 1 + instance.saturation;
        else if (instance.saturation > 0) {
            chroma += (maximumChroma(color.lightness, hue) - chroma) * instance.saturation;
        }
    }

    const tintHue = instance.tint_hue * Math.PI / 180;
    const neutralWeight = 1 - smoothstep(0.02, 0.12, chroma);
    const tint = instance.tint_amount > 0 && neutralWeight > 0
        ? instance.tint_amount * neutralWeight * maximumChroma(color.lightness, tintHue)
        : 0;
    color.a = Math.cos(hue) * chroma + Math.cos(tintHue) * tint;
    color.b = Math.sin(hue) * chroma + Math.sin(tintHue) * tint;

    const [adjustedRed, adjustedGreen, adjustedBlue] = oklabToLinear(fitOklabToSrgb(color));
    return [
        Math.round(linearToSrgb(adjustedRed)),
        Math.round(linearToSrgb(adjustedGreen)),
        Math.round(linearToSrgb(adjustedBlue)),
    ];
}

function paintTextureRegions(
    texture: Texture,
    regions: readonly TexturePaintRegion[],
    images: ReadonlyMap<string, MaterialImage>,
): boolean {
    let painted = false;

    texture.edit(
        (canvas) => {
            const context = canvas.getContext('2d');
            if (!context) return;

            context.imageSmoothingEnabled = false;
            regions.forEach((paintRegion) => {
                const {
                    cube,
                    direction,
                    face,
                    uvFace,
                    instance,
                    region,
                    uvTransform,
                    bevelLightLevels,
                } = paintRegion;
                const image = images.get(face.source);
                if (!image) return;

                const x = Math.max(0, region.x);
                const y = Math.max(0, region.y);
                const right = Math.min(texture.canvas.width, region.x + region.width);
                const bottom = Math.min(texture.canvas.height, region.y + region.height);
                const width = right - x;
                const height = bottom - y;
                if (width <= 0 || height <= 0) return;

                const target = context.getImageData(x, y, width, height);
                const [localWidth, localHeight] = getLocalFaceSize(uvFace, uvTransform);
                for (let localY = 0; localY < height; localY++) {
                    for (let localX = 0; localX < width; localX++) {
                        const targetIndex = (localY * width + localX) * 4;
                        const [sourceU, sourceV] = mapTexturePointToLocalUV(
                            x + localX + 0.5,
                            y + localY + 0.5,
                            uvFace,
                        );
                        if (sourceU < 0 || sourceU >= 1 || sourceV < 0 || sourceV >= 1) continue;
                        const [repeatU, repeatV] = getRepeatCoordinates(
                            cube,
                            direction,
                            instance.axis,
                            sourceU,
                            sourceV,
                            localWidth,
                            localHeight,
                        );
                        const [sourceRed, sourceGreen, sourceBlue, sourceAlpha] = sampleMaterialTexture(
                            image,
                            instance.tiling_mode === 'repeat' ? repeatU : sourceU * localWidth,
                            instance.tiling_mode === 'repeat' ? repeatV : sourceV * localHeight,
                            localWidth,
                            localHeight,
                            instance.tiling_mode,
                        );
                        const [red, green, blue] = adjustMaterialPixel(
                            sourceRed,
                            sourceGreen,
                            sourceBlue,
                            instance,
                            sourceU,
                            sourceV,
                            localWidth,
                            localHeight,
                            bevelLightLevels,
                        );
                        target.data[targetIndex] = red;
                        target.data[targetIndex + 1] = green;
                        target.data[targetIndex + 2] = blue;
                        target.data[targetIndex + 3] = sourceAlpha;
                    }
                }
                context.putImageData(target, x, y);
                painted = true;
            });
        },
        {
            method: 'canvas',
            no_undo: true,
            no_update: true,
        },
    );

    if (painted) {
        texture.updateChangesAfterEdit();
    }

    return painted;
}

export async function paintCubesWithMaterial(
    cubes: readonly Cube[],
    material: Material,
    options: MaterialPaintOptions = {},
): Promise<number> {
    if (cubes.length === 0) return 0;

    const {cubes: paintableCubes, targets} = collectTexturePaintTargets(
        cubes,
        material,
        options.faceFilter,
    );
    if (targets.length === 0) return 0;

    const faces = [
        ...new Set(targets.flatMap(({regions}) => regions.map(({face}) => face))),
    ];
    const loadedImages = await Promise.all(
        faces.map(async (face) => [face.source, await loadMaterialImage(face)] as const),
    );
    const images = new Map(loadedImages);

    const selectedLayers = new Map<Texture, TextureLayer | null>();
    targets.forEach(({texture}) => {
        selectedLayers.set(texture, texture.selected_layer);
        selectGeneratedLayer(texture);
    });

    if (options.manageUndo !== false && typeof Undo !== 'undefined') {
        Undo.initEdit({
            elements: [...cubes],
            textures: targets.map(({texture}) => texture),
            bitmap: true,
        });
    }

    try {
        targets.forEach(({texture, regions}) => {
            paintTextureRegions(texture, regions, images);
        });

        if (typeof Canvas !== 'undefined') {
            Canvas.updateView({
                elements: paintableCubes,
                element_aspects: {faces: true},
            });
        }
    } catch (error) {
        if (options.manageUndo !== false && typeof Undo !== 'undefined') {
            Undo.cancelEdit(true);
        }
        throw error;
    } finally {
        selectedLayers.forEach((layer, texture) => restoreTextureLayer(texture, layer));
    }

    if (options.manageUndo !== false && typeof Undo !== 'undefined') {
        Undo.finishEdit(`Materialize ${material.name}`);
    }

    return paintableCubes.length;
}

export async function refreshMaterialInstances(
    cubes: readonly Cube[],
    materials: readonly Material[],
    force = false,
): Promise<number> {
    const materialById = new Map(materials.map((material) => [material.id, material]));
    const groups = new Map<string, { material: Material; cubes: Cube[] }>();

    cubes.forEach((cube) => {
        const instance = getMaterialInstance(cube);
        if (!instance || (!force && !getCubeSettings(cube).auto_refresh)) return;

        const material = materialById.get(instance.material_id);
        if (!material) return;

        const group = groups.get(material.id) ?? {material, cubes: []};
        group.cubes.push(cube);
        groups.set(material.id, group);
    });

    let paintedCount = 0;
    for (const {material, cubes: groupCubes} of groups.values()) {
        paintedCount += await paintCubesWithMaterial(groupCubes, material);
    }
    return paintedCount;
}
