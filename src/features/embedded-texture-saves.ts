type SaveTextures = (lazy?: boolean) => Promise<void>;

/**
 * Embedded (internal) textures live inside the .bbmodel, so Blockbench's
 * "unsaved texture" state and save prompt are redundant for them.
 */
export function registerEmbeddedTextureSaves(): () => void {
    const markSaved = (texture: Texture): void => {
        if (texture.internal) texture.saved = true;
    };

    const scope = globalThis as unknown as { saveTextures: SaveTextures };
    const originalFromDataURL = Texture.prototype.fromDataURL;
    const originalSaveTextures = scope.saveTextures;

    Texture.prototype.fromDataURL = function (this: Texture, ...args: Parameters<typeof originalFromDataURL>) {
        const result = originalFromDataURL.apply(this, args);
        markSaved(this);
        return result;
    };
    scope.saveTextures = (lazy) => {
        Texture.all.forEach(markSaved);
        return originalSaveTextures(lazy);
    };

    return () => {
        Texture.prototype.fromDataURL = originalFromDataURL;
        scope.saveTextures = originalSaveTextures;
    };
}
