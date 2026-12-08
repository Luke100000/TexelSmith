import {linearToSrgb, oklabToLinear, type RgbColor, rgbToOklab} from './color-ramp';
import {isLinkedTexture} from './linked-models';

type Lab = [number, number, number];

interface WeightedColor {
    rgb: RgbColor;
    lab: Lab;
    weight: number;
}

export interface ClusterSource {
    texture: Texture;
    /** Texture pixel indices (`y * width + x`), unique per texture. */
    pixels: number[];
}

export interface ClusterColor {
    rgb: RgbColor;
    lab: Lab;
    /** Share of the clustered pixels, 0–1. */
    share: number;
}

export interface ClusterInput {
    sources: ClusterSource[];
    colors: WeightedColor[];
    pixelCount: number;
}

const MAX_ITERATIONS = 24;
const BAYER_SIZE = 8;

/** The canvas edits go to: the active layer when layers are enabled, otherwise the texture itself. */
function getEditCanvas(texture: Texture): {canvas: HTMLCanvasElement; offset: [number, number]} | undefined {
    const layer = texture.layers_enabled ? texture.selected_layer : undefined;
    const canvas = layer?.canvas ?? texture.canvas;
    if (!canvas || canvas.width <= 0 || canvas.height <= 0) return undefined;
    return {canvas, offset: layer?.offset ?? [0, 0]};
}

function getSelectedFaceDirections(cube: Cube): string[] {
    const all = Object.keys(cube.faces);
    try {
        const selected: unknown = UVEditor.getSelectedFaces?.(cube, false);
        if (Array.isArray(selected)) {
            const directions = selected.filter((direction): direction is string => all.includes(direction));
            if (directions.length > 0) return directions;
        }
    } catch {}
    return all;
}

/** Collects the pixels under the selected faces, grouped by texture. */
export function collectClusterSources(cubes: readonly Cube[]): ClusterSource[] {
    const pixelsByTexture = new Map<Texture, Set<number>>();
    cubes.forEach((cube) => {
        getSelectedFaceDirections(cube).forEach((direction) => {
            const face = cube.faces[direction];
            const texture = face?.getTexture();
            if (!face || !texture || isLinkedTexture(texture)) return;
            const width = texture.canvas?.width ?? 0;
            const height = texture.canvas?.height ?? 0;
            if (width <= 0 || height <= 0) return;

            const [x1, y1, x2, y2] = face.uv;
            const left = Math.max(0, Math.floor(Math.min(x1, x2)));
            const top = Math.max(0, Math.floor(Math.min(y1, y2)));
            const right = Math.min(width, Math.ceil(Math.max(x1, x2)));
            const bottom = Math.min(height, Math.ceil(Math.max(y1, y2)));
            const pixels = pixelsByTexture.get(texture) ?? new Set<number>();
            for (let y = top; y < bottom; y++) {
                for (let x = left; x < right; x++) pixels.add(y * width + x);
            }
            pixelsByTexture.set(texture, pixels);
        });
    });
    return [...pixelsByTexture].map(([texture, pixels]) => ({texture, pixels: [...pixels]}));
}

/** Builds the weighted unique-color histogram of all non-transparent source pixels. */
export function buildClusterInput(sources: readonly ClusterSource[]): ClusterInput {
    const histogram = new Map<number, number>();
    let pixelCount = 0;
    sources.forEach(({texture, pixels}) => {
        const target = getEditCanvas(texture);
        const context = target?.canvas.getContext('2d', {willReadFrequently: true});
        if (!target || !context) return;
        const {canvas, offset} = target;
        const width = texture.canvas.width;
        const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
        pixels.forEach((pixel) => {
            const x = (pixel % width) - offset[0];
            const y = Math.floor(pixel / width) - offset[1];
            if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return;
            const index = (y * canvas.width + x) * 4;
            if (data[index + 3] === 0) return;
            const key = (data[index]! << 16) | (data[index + 1]! << 8) | data[index + 2]!;
            histogram.set(key, (histogram.get(key) ?? 0) + 1);
            pixelCount += 1;
        });
    });

    const colors = [...histogram].map(([key, weight]): WeightedColor => {
        const rgb: RgbColor = [(key >> 16) & 255, (key >> 8) & 255, key & 255];
        return {rgb, lab: rgbToOklab(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255), weight};
    });
    return {sources: [...sources], colors, pixelCount};
}

function distanceSquared(a: Lab, b: Lab): number {
    return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
}

function nearestIndex(lab: Lab, centers: readonly Lab[]): number {
    let best = 0;
    let bestDistance = Infinity;
    centers.forEach((center, index) => {
        const distance = distanceSquared(lab, center);
        if (distance < bestDistance) {
            bestDistance = distance;
            best = index;
        }
    });
    return best;
}

function createRandom(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let value = Math.imul(state ^ (state >>> 15), 1 | state);
        value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
}

function seedCenters(colors: readonly WeightedColor[], count: number): Lab[] {
    const random = createRandom(0x7e11);
    const pick = (weights: readonly number[]): number => {
        const total = weights.reduce((sum, weight) => sum + weight, 0);
        let threshold = random() * total;
        for (let index = 0; index < weights.length; index++) {
            threshold -= weights[index]!;
            if (threshold <= 0) return index;
        }
        return weights.length - 1;
    };

    const centers: Lab[] = [colors[pick(colors.map(({weight}) => weight))]!.lab];
    while (centers.length < count) {
        const distances = colors.map(({lab, weight}) =>
            weight * Math.min(...centers.map((center) => distanceSquared(lab, center))),
        );
        if (distances.every((distance) => distance === 0)) break;
        centers.push(colors[pick(distances)]!.lab);
    }
    return centers;
}

/** Weighted k-means++ in OKLab, deterministic so the preview doesn't flicker. */
export function clusterColors(input: ClusterInput, count: number): ClusterColor[] {
    const {colors, pixelCount} = input;
    if (colors.length === 0) return [];

    let centers = seedCenters(colors, Math.max(1, Math.min(count, colors.length)));
    let assignments = new Int32Array(colors.length).fill(-1);
    for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
        let changed = false;
        colors.forEach(({lab}, index) => {
            const nearest = nearestIndex(lab, centers);
            if (nearest !== assignments[index]) {
                assignments[index] = nearest;
                changed = true;
            }
        });
        if (!changed) break;

        const sums = centers.map(() => [0, 0, 0, 0]);
        colors.forEach(({lab, weight}, index) => {
            const sum = sums[assignments[index]!]!;
            sum[0]! += lab[0] * weight;
            sum[1]! += lab[1] * weight;
            sum[2]! += lab[2] * weight;
            sum[3]! += weight;
        });
        centers = centers.map((center, index) => {
            const [l, a, b, weight] = sums[index]!;
            return weight! > 0 ? [l! / weight!, a! / weight!, b! / weight!] : center;
        });
    }

    const shares = new Float64Array(centers.length);
    colors.forEach(({weight}, index) => {
        shares[assignments[index]!]! += weight / pixelCount;
    });
    return centers
        .map((lab, index): ClusterColor => ({rgb: labToRgb(lab), lab, share: shares[index]!}))
        .filter(({share}) => share > 0)
        .sort((a, b) => a.lab[0] - b.lab[0]);
}

function labToRgb([lightness, a, b]: Lab): RgbColor {
    return oklabToLinear(lightness, a, b).map(
        (channel) => Math.round(linearToSrgb(channel) * 255),
    ) as RgbColor;
}

/** 0–63 ordered-dither rank for a pixel position, converted to a −0.5…0.5 threshold. */
function bayerThreshold(x: number, y: number): number {
    const mx = x % BAYER_SIZE;
    const my = y % BAYER_SIZE;
    const diagonal = mx ^ my;
    let rank = 0;
    for (let bit = 0; bit < 3; bit++) {
        rank = (rank << 2) | (((my >> bit) & 1) << 1) | ((diagonal >> bit) & 1);
    }
    return (rank + 0.5) / (BAYER_SIZE * BAYER_SIZE) - 0.5;
}

/** Average distance from each palette color to its closest neighbour, the natural dither amplitude. */
function getPaletteSpacing(palette: readonly ClusterColor[]): number {
    if (palette.length < 2) return 0;
    const total = palette.reduce((sum, {lab}, index) => {
        const closest = Math.min(
            ...palette.flatMap((other, otherIndex) =>
                otherIndex === index ? [] : [distanceSquared(lab, other.lab)],
            ),
        );
        return sum + Math.sqrt(closest);
    }, 0);
    return total / palette.length;
}

/**
 * Remaps every source pixel to its nearest palette color.
 * `dither` (0–1) adds ordered-dither noise scaled to the palette spacing.
 */
export function applyClusterPalette(
    input: ClusterInput,
    palette: readonly ClusterColor[],
    dither: number,
): number {
    if (palette.length === 0) return 0;
    const centers = palette.map(({lab}) => lab);
    const amplitude = getPaletteSpacing(palette) * dither;
    let changed = 0;

    input.sources.forEach(({texture, pixels}) => {
        const width = texture.canvas.width;
        texture.edit(
            (canvas) => {
                const context = canvas.getContext('2d', {willReadFrequently: true});
                const offset = (texture.layers_enabled ? texture.selected_layer?.offset : undefined) ?? [0, 0];
                if (!context) return;
                const image = context.getImageData(0, 0, canvas.width, canvas.height);
                pixels.forEach((pixel) => {
                    const textureX = pixel % width;
                    const textureY = Math.floor(pixel / width);
                    const x = textureX - offset[0];
                    const y = textureY - offset[1];
                    if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return;
                    const index = (y * canvas.width + x) * 4;
                    if (image.data[index + 3] === 0) return;

                    const lab = rgbToOklab(
                        image.data[index]! / 255,
                        image.data[index + 1]! / 255,
                        image.data[index + 2]! / 255,
                    );
                    if (amplitude > 0) {
                        const threshold = bayerThreshold(textureX, textureY) * amplitude;
                        lab[0] += threshold;
                        lab[1] += threshold * 0.5;
                        lab[2] += threshold * 0.5;
                    }
                    const [red, green, blue] = palette[nearestIndex(lab, centers)]!.rgb;
                    image.data[index] = red;
                    image.data[index + 1] = green;
                    image.data[index + 2] = blue;
                    changed += 1;
                });
                context.putImageData(image, 0, 0);
            },
            {method: 'canvas', no_undo: true, no_update: true},
        );
        texture.updateChangesAfterEdit();
    });
    return changed;
}
