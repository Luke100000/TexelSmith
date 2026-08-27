import {restoreTextureLayer} from './texture-layers';
import {isLinkedTexture} from './linked-models';

interface UVRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

function getFaceRect(face: CubeFace): UVRect {
    const [x1, y1, x2, y2] = face.uv;
    const x = Math.floor(Math.min(x1, x2));
    const y = Math.floor(Math.min(y1, y2));
    return {
        x,
        y,
        width: Math.ceil(Math.max(x1, x2)) - x,
        height: Math.ceil(Math.max(y1, y2)) - y,
    };
}

function getTextureFaces(texture: Texture): UVRect[] {
    const cubes = Cube.all?.length ? Cube.all : Cube.selected;
    return cubes.flatMap((cube) => Object.values(cube.faces).flatMap((face) =>
        face.getTexture() === texture ? [getFaceRect(face)] : [],
    ));
}

function createUsageMask(width: number, height: number, faces: readonly UVRect[]): Uint8Array {
    const used = new Uint8Array(width * height);
    faces.forEach((face) => {
        const left = Math.max(0, face.x);
        const top = Math.max(0, face.y);
        const right = Math.min(width, face.x + face.width);
        const bottom = Math.min(height, face.y + face.height);
        for (let y = top; y < bottom; y++) {
            used.fill(1, y * width + left, y * width + right);
        }
    });
    return used;
}

function pruneCanvas(
    canvas: HTMLCanvasElement,
    used: Uint8Array,
    textureWidth: number,
    textureHeight: number,
    offset: readonly [number, number],
): number {
    const context = canvas.getContext('2d', {willReadFrequently: true});
    if (!context || canvas.width <= 0 || canvas.height <= 0) return 0;

    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    let pruned = 0;
    for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
            const textureX = x + offset[0];
            const textureY = y + offset[1];
            if (
                textureX >= 0 && textureX < textureWidth &&
                textureY >= 0 && textureY < textureHeight &&
                used[textureY * textureWidth + textureX]
            ) continue;

            const index = (y * canvas.width + x) * 4;
            if (image.data[index] || image.data[index + 1] || image.data[index + 2] || image.data[index + 3]) {
                image.data[index] = 0;
                image.data[index + 1] = 0;
                image.data[index + 2] = 0;
                image.data[index + 3] = 0;
                pruned += 1;
            }
        }
    }
    if (pruned > 0) context.putImageData(image, 0, 0);
    return pruned;
}

export function pruneUnusedTexturePixels(texture: Texture): number {
    if (isLinkedTexture(texture)) return 0;
    const width = texture.canvas?.width ?? 0;
    const height = texture.canvas?.height ?? 0;
    if (width <= 0 || height <= 0) return 0;

    const used = createUsageMask(width, height, getTextureFaces(texture));
    const layers = texture.layers_enabled && Array.isArray(texture.layers) && texture.layers.length > 0
        ? texture.layers
        : [undefined];
    const selectedLayer = texture.selected_layer;
    let pruned = 0;

    if (typeof Undo !== 'undefined') Undo.initEdit({textures: [texture], bitmap: true});
    try {
        layers.forEach((layer) => {
            layer?.select();
            texture.edit(
                (canvas) => {
                    pruned += pruneCanvas(canvas, used, width, height, layer?.offset ?? [0, 0]);
                },
                {method: 'canvas', no_undo: true, no_update: true},
            );
            texture.updateChangesAfterEdit();
        });
        restoreTextureLayer(texture, selectedLayer);
        if (typeof Undo !== 'undefined') Undo.finishEdit('Prune unused texture pixels');
        return pruned;
    } catch (error) {
        restoreTextureLayer(texture, selectedLayer);
        if (typeof Undo !== 'undefined') Undo.cancelEdit(true);
        throw error;
    }
}
