import {getLinkedTextures} from './linked-models';

export const GENERATED_LAYER_NAME = 'generated';
export const AO_LAYER_NAME = 'AO';

function isPluginLayer(layer: TextureLayer): boolean {
    return layer.name === GENERATED_LAYER_NAME || layer.name === AO_LAYER_NAME;
}

function getArtistLayer(texture: Texture): TextureLayer | undefined {
    return texture.layers.find((layer) => !isPluginLayer(layer));
}

function restoreArtistLayer(texture: Texture, selectedLayer: TextureLayer | null | undefined): void {
    if (selectedLayer && texture.layers.includes(selectedLayer) && !isPluginLayer(selectedLayer)) {
        selectedLayer.select();
        return;
    }
    getArtistLayer(texture)?.select();
}

function orderPluginLayers(texture: Texture, layer: TextureLayer): void {
    const index = texture.layers.indexOf(layer);
    if (index > 0) {
        texture.layers.splice(index, 1);
        texture.layers.unshift(layer);
    }

    const ao = texture.layers.find((candidate) => candidate.name === AO_LAYER_NAME);
    const aoIndex = ao ? texture.layers.indexOf(ao) : -1;
    if (ao && aoIndex !== texture.layers.length - 1) {
        texture.layers.splice(aoIndex, 1);
        texture.layers.push(ao);
    }
}

function getTextureCanvasSize(texture: Texture): [number, number] {
    return [texture.canvas?.width || texture.width || 0, texture.canvas?.height || texture.height || 0];
}

function resizeLayerToTexture(texture: Texture, layer: TextureLayer): void {
    const [width, height] = getTextureCanvasSize(texture);
    if (width > 0 && height > 0 && (layer.canvas.width !== width || layer.canvas.height !== height)) {
        layer.setSize(width, height);
    }
}

function copyTextureCanvasToLayer(texture: Texture, layer: TextureLayer): void {
    const width = texture.canvas?.width ?? 0;
    const height = texture.canvas?.height ?? 0;
    const context = texture.canvas?.getContext('2d');
    if (!context || width <= 0 || height <= 0) return;

    layer.setSize(width, height);
    layer.ctx.putImageData(context.getImageData(0, 0, width, height), 0, 0);
}

export function getGeneratedLayer(texture: Texture): TextureLayer | undefined {
    if (typeof TextureLayer === 'undefined' || !Array.isArray(texture.layers)) return undefined;
    return texture.layers.find((layer) => layer.name === GENERATED_LAYER_NAME);
}

export function ensureTextureLayers(texture: Texture): boolean {
    if (typeof TextureLayer === 'undefined' || !Array.isArray(texture.layers)) return false;

    const selectedLayer = texture.selected_layer;
    if (!texture.layers_enabled) {
        if (typeof texture.activateLayers !== 'function') return false;
        texture.activateLayers(false);
    }
    if (!texture.layers_enabled) return false;

    if (texture.layers.length === 0) {
        const original = new TextureLayer({}, texture);
        copyTextureCanvasToLayer(texture, original);
        texture.layers.push(original);
    }
    restoreArtistLayer(texture, selectedLayer);
    return true;
}

/** Gets or creates TexelSmith's generation layer below artist layers. */
export function ensureGeneratedLayer(texture: Texture): TextureLayer | undefined {
    if (typeof TextureLayer === 'undefined' || !Array.isArray(texture.layers)) return undefined;

    const selectedLayer = texture.selected_layer;
    if (!ensureTextureLayers(texture)) return undefined;

    const existing = getGeneratedLayer(texture);
    if (existing) {
        resizeLayerToTexture(texture, existing);
        orderPluginLayers(texture, existing);
        restoreArtistLayer(texture, selectedLayer);
        return existing;
    }

    const [width, height] = getTextureCanvasSize(texture);
    const generated = new TextureLayer({name: GENERATED_LAYER_NAME}, texture);
    if (width > 0 && height > 0) generated.setSize(width, height);
    texture.layers.unshift(generated);
    orderPluginLayers(texture, generated);

    restoreArtistLayer(texture, selectedLayer);
    return generated;
}

export function syncGeneratedLayerSize(texture: Texture): TextureLayer | undefined {
    const layer = getGeneratedLayer(texture);
    if (layer) resizeLayerToTexture(texture, layer);
    return layer;
}

export function selectGeneratedLayer(texture: Texture): TextureLayer | undefined {
    const generated = ensureGeneratedLayer(texture);
    generated?.select();
    return generated;
}

export function restoreTextureLayer(texture: Texture, layer: TextureLayer | null | undefined): void {
    restoreArtistLayer(texture, layer);
}

/**
 * Clears every artist layer inside the UVs of the cubes' faces, exposing the generated
 * material layer below. Returns the number of cleared faces.
 */
export function clearArtistOverlay(cubes: readonly Cube[]): number {
    const linkedTextures = getLinkedTextures();
    const rectsByTexture = new Map<Texture, [number, number, number, number][]>();
    let faceCount = 0;
    cubes.forEach((cube) => Object.values(cube.faces).forEach((face) => {
        const texture = face.getTexture();
        if (!texture || linkedTextures.has(texture) || !getGeneratedLayer(texture)) return;
        const [x1, y1, x2, y2] = face.uv;
        const x = Math.floor(Math.min(x1, x2));
        const y = Math.floor(Math.min(y1, y2));
        const width = Math.ceil(Math.max(x1, x2)) - x;
        const height = Math.ceil(Math.max(y1, y2)) - y;
        if (width <= 0 || height <= 0) return;
        rectsByTexture.set(texture, [...rectsByTexture.get(texture) ?? [], [x, y, width, height]]);
        faceCount += 1;
    }));
    if (faceCount === 0) return 0;

    const textures = [...rectsByTexture.keys()];
    if (typeof Undo !== 'undefined') Undo.initEdit({textures, bitmap: true});
    try {
        rectsByTexture.forEach((rects, texture) => {
            const selectedLayer = texture.selected_layer;
            try {
                texture.layers.filter((layer) => !isPluginLayer(layer)).forEach((layer) => {
                    layer.select();
                    texture.edit((canvas) => {
                        const context = canvas.getContext('2d');
                        rects.forEach(([x, y, width, height]) =>
                            context?.clearRect(x - layer.offset[0], y - layer.offset[1], width, height));
                    }, {method: 'canvas', no_undo: true, no_update: true});
                });
                texture.updateChangesAfterEdit();
            } finally {
                restoreArtistLayer(texture, selectedLayer);
            }
        });
    } catch (error) {
        if (typeof Undo !== 'undefined') Undo.cancelEdit(true);
        throw error;
    }
    if (typeof Undo !== 'undefined') Undo.finishEdit('Clear overlay');
    return faceCount;
}
