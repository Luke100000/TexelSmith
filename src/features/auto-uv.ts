import {Material} from './material';
import {getMaterialInstance, MaterialInstance} from './material-instance';
import {paintCubesWithMaterial} from './materialize';
import {bakeCubeAmbientOcclusion,} from './ambient-occlusion';
import {getAutoUVFaceSize} from './auto-uv-sizing';
import {
    AO_LAYER_NAME,
    ensureGeneratedLayer,
    GENERATED_LAYER_NAME,
    restoreTextureLayer,
    selectGeneratedLayer,
    syncGeneratedLayerSize,
} from './texture-layers';

interface AtlasRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

interface AtlasNode extends AtlasRect {
    occupied: boolean;
    children?: AtlasNode[];
}

interface TextureSnapshot {
    width: number;
    height: number;
    data: Uint8ClampedArray;
}

interface ArtistLayerSnapshot {
    layer?: TextureLayer;
    snapshot: TextureSnapshot;
    offset: [number, number];
}

interface AutoUVFace {
    cube: Cube;
    face: CubeFace;
    direction: string;
    texture: Texture;
    instance: MaterialInstance;
    oldRect: AtlasRect;
    desiredRect: AtlasRect;
    assignedRect?: AtlasRect;
    regenerate: boolean;
}

interface TextureWork {
    texture: Texture;
    atlas: AtlasQuadtree;
    snapshot: TextureSnapshot;
    faces: AutoUVFace[];
    nonAutoFaces: AtlasRect[];
    artistLayers: ArtistLayerSnapshot[];
}

type CubeSize = [number, number, number];

/** Sparse atlas occupancy tree that supports rectangles of any size. */
export class AtlasQuadtree {
    private readonly root: AtlasNode;

    constructor(readonly width: number, readonly height: number) {
        this.root = {x: 0, y: 0, width, height, occupied: false};
    }

    canPlace(rect: AtlasRect): boolean {
        if (!this.isInside(rect)) return false;
        return this.canPlaceInNode(this.root, rect);
    }

    place(rect: AtlasRect): boolean {
        if (!this.canPlace(rect)) return false;
        this.occupyNode(this.root, rect);
        return true;
    }

    reserve(rect: AtlasRect): void {
        if (this.isInside(rect)) this.occupyNode(this.root, rect);
    }

    findSpace(width: number, height: number): AtlasRect | undefined {
        if (width <= 0 || height <= 0 || width > this.width || height > this.height) {
            return undefined;
        }

        for (let y = 0; y <= this.height - height; y++) {
            for (let x = 0; x <= this.width - width; x++) {
                const rect = {x, y, width, height};
                if (this.place(rect)) return rect;
            }
        }
        return undefined;
    }

    private isInside(rect: AtlasRect): boolean {
        return (
            rect.x >= 0 &&
            rect.y >= 0 &&
            rect.width > 0 &&
            rect.height > 0 &&
            rect.x + rect.width <= this.width &&
            rect.y + rect.height <= this.height
        );
    }

    private canPlaceInNode(node: AtlasNode, rect: AtlasRect): boolean {
        if (!intersects(node, rect)) return true;
        if (node.occupied) return false;
        if (!node.children) return true;
        return node.children.every((child) => this.canPlaceInNode(child, rect));
    }

    private occupyNode(node: AtlasNode, rect: AtlasRect): void {
        if (!intersects(node, rect)) return;
        if (node.occupied) return;
        if (contains(rect, node)) {
            node.occupied = true;
            delete node.children;
            return;
        }

        if (node.width === 1 && node.height === 1) {
            node.occupied = true;
            return;
        }

        if (!node.children) node.children = splitNode(node);
        node.children.forEach((child) => this.occupyNode(child, rect));
        node.occupied = node.children.every((child) => child.occupied);
        if (node.occupied) delete node.children;
    }
}

function intersects(left: AtlasRect, right: AtlasRect): boolean {
    return (
        left.x < right.x + right.width &&
        left.x + left.width > right.x &&
        left.y < right.y + right.height &&
        left.y + left.height > right.y
    );
}

function contains(container: AtlasRect, content: AtlasRect): boolean {
    return (
        content.x >= container.x &&
        content.y >= container.y &&
        content.x + content.width <= container.x + container.width &&
        content.y + content.height <= container.y + container.height
    );
}

function splitNode(node: AtlasNode): AtlasNode[] {
    const leftWidth = Math.floor(node.width / 2);
    const rightWidth = node.width - leftWidth;
    const topHeight = Math.floor(node.height / 2);
    const bottomHeight = node.height - topHeight;
    const children: AtlasNode[] = [];

    if (leftWidth > 0 && topHeight > 0) {
        children.push({
            x: node.x,
            y: node.y,
            width: leftWidth,
            height: topHeight,
            occupied: false,
        });
    }
    if (rightWidth > 0 && topHeight > 0) {
        children.push({
            x: node.x + leftWidth,
            y: node.y,
            width: rightWidth,
            height: topHeight,
            occupied: false,
        });
    }
    if (leftWidth > 0 && bottomHeight > 0) {
        children.push({
            x: node.x,
            y: node.y + topHeight,
            width: leftWidth,
            height: bottomHeight,
            occupied: false,
        });
    }
    if (rightWidth > 0 && bottomHeight > 0) {
        children.push({
            x: node.x + leftWidth,
            y: node.y + topHeight,
            width: rightWidth,
            height: bottomHeight,
            occupied: false,
        });
    }
    return children;
}

function getFaceRect(face: CubeFace): AtlasRect {
    const [x1, y1, x2, y2] = face.uv;
    return {
        x: Math.floor(Math.min(x1, x2)),
        y: Math.floor(Math.min(y1, y2)),
        width: Math.max(1, Math.ceil(Math.max(x1, x2)) - Math.floor(Math.min(x1, x2))),
        height: Math.max(1, Math.ceil(Math.max(y1, y2)) - Math.floor(Math.min(y1, y2))),
    };
}

function clampRect(rect: AtlasRect, width: number, height: number): AtlasRect | undefined {
    const x = Math.max(0, rect.x);
    const y = Math.max(0, rect.y);
    const right = Math.min(width, rect.x + rect.width);
    const bottom = Math.min(height, rect.y + rect.height);
    if (right <= x || bottom <= y) return undefined;
    return {x, y, width: right - x, height: bottom - y};
}

function getCubeSize(cube: Cube): CubeSize {
    return [
        Math.abs(cube.to[0] - cube.from[0]),
        Math.abs(cube.to[1] - cube.from[1]),
        Math.abs(cube.to[2] - cube.from[2]),
    ];
}

function getDesiredRect(
    cube: Cube,
    face: CubeFace,
    direction: string,
): AtlasRect {
    const current = getFaceRect(face);
    const currentSize = getCubeSize(cube);
    const currentFaceSize = getAutoUVFaceSize(currentSize, direction, face.rotation);
    if (!currentFaceSize || currentFaceSize[0] <= 0 || currentFaceSize[1] <= 0) {
        return current;
    }

    return {
        x: current.x,
        y: current.y,
        width: Math.max(1, Math.round(currentFaceSize[0])),
        height: Math.max(1, Math.round(currentFaceSize[1])),
    };
}

function getTextureSnapshot(texture: Texture): TextureSnapshot | undefined {
    const generated = syncGeneratedLayerSize(texture);
    const canvas = generated?.canvas ?? texture.canvas;
    const context = canvas?.getContext('2d', {willReadFrequently: true});
    if (!context || canvas.width <= 0 || canvas.height <= 0) return undefined;

    if (!generated && typeof TextureLayer !== 'undefined' && Array.isArray(texture.layers)) {
        return {
            width: canvas.width,
            height: canvas.height,
            data: new Uint8ClampedArray(canvas.width * canvas.height * 4),
        };
    }

    return {
        width: canvas.width,
        height: canvas.height,
        data: context.getImageData(0, 0, canvas.width, canvas.height).data,
    };
}

function getCanvasSnapshot(canvas: HTMLCanvasElement): TextureSnapshot | undefined {
    const context = canvas.getContext('2d', {willReadFrequently: true});
    if (!context || canvas.width <= 0 || canvas.height <= 0) return undefined;

    return {
        width: canvas.width,
        height: canvas.height,
        data: context.getImageData(0, 0, canvas.width, canvas.height).data,
    };
}

function getArtistLayerSnapshots(texture: Texture): ArtistLayerSnapshot[] {
    if (typeof TextureLayer === 'undefined' || !Array.isArray(texture.layers)) return [];

    const artistLayers = texture.layers.filter(
        (layer) => layer.name !== GENERATED_LAYER_NAME && layer.name !== AO_LAYER_NAME,
    );
    if (texture.layers_enabled && artistLayers.length > 0) {
        return artistLayers.flatMap((layer) => {
            const snapshot = getCanvasSnapshot(layer.canvas);
            if (!snapshot) return [];
            return [{
                layer,
                snapshot,
                offset: [layer.offset[0], layer.offset[1]],
            }];
        });
    }

    const snapshot = getCanvasSnapshot(texture.canvas);
    return snapshot ? [{snapshot, offset: [0, 0]}] : [];
}

function bindArtistLayerSnapshots(work: TextureWork): void {
    if (!Array.isArray(work.texture.layers)) return;

    const availableLayers = work.texture.layers.filter(
        (layer) => layer.name !== GENERATED_LAYER_NAME && layer.name !== AO_LAYER_NAME,
    );
    const usedLayers = new Set<TextureLayer>();
    work.artistLayers.forEach((entry) => {
        if (entry.layer) {
            usedLayers.add(entry.layer);
            return;
        }

        const layer = availableLayers.find((candidate) => !usedLayers.has(candidate));
        if (layer) {
            entry.layer = layer;
            usedLayers.add(layer);
        }
    });
}

function setFaceRect(face: CubeFace, rect: AtlasRect): void {
    const [x1, y1, x2, y2] = face.uv;
    const uForward = x2 >= x1;
    const vForward = y2 >= y1;
    face.uv = [
        uForward ? rect.x : rect.x + rect.width,
        vForward ? rect.y : rect.y + rect.height,
        uForward ? rect.x + rect.width : rect.x,
        vForward ? rect.y + rect.height : rect.y,
    ];
}

function copyTextureRegions(texture: Texture, snapshot: TextureSnapshot, faces: AutoUVFace[]): void {
    const copies = faces.filter((face) => !face.regenerate && face.assignedRect);
    if (copies.length === 0) return;

    texture.edit(
        (canvas) => {
            const context = canvas.getContext('2d');
            if (!context) return;

            context.imageSmoothingEnabled = false;
            copies.forEach((face) => {
                const target = face.assignedRect;
                if (!target) return;

                const source = clampRect(face.oldRect, snapshot.width, snapshot.height);
                if (!source) return;

                const image = context.createImageData(target.width, target.height);
                for (let y = 0; y < target.height; y++) {
                    for (let x = 0; x < target.width; x++) {
                        const sourceX = source.x + Math.min(
                            source.width - 1,
                            Math.floor((x * source.width) / target.width),
                        );
                        const sourceY = source.y + Math.min(
                            source.height - 1,
                            Math.floor((y * source.height) / target.height),
                        );
                        const sourceIndex = (sourceY * snapshot.width + sourceX) * 4;
                        const targetIndex = (y * target.width + x) * 4;
                        image.data[targetIndex] = snapshot.data[sourceIndex] ?? 0;
                        image.data[targetIndex + 1] = snapshot.data[sourceIndex + 1] ?? 0;
                        image.data[targetIndex + 2] = snapshot.data[sourceIndex + 2] ?? 0;
                        image.data[targetIndex + 3] = snapshot.data[sourceIndex + 3] ?? 255;
                    }
                }
                context.putImageData(image, target.x, target.y);
            });
        },
        {
            method: 'canvas',
            no_undo: true,
            no_update: true,
        },
    );
    texture.updateChangesAfterEdit();
}

function clearTexture(texture: Texture, snapshot: TextureSnapshot): void {
    texture.edit(
        (canvas) => {
            const context = canvas.getContext('2d');
            if (!context) return;

            context.clearRect(0, 0, snapshot.width, snapshot.height);
        },
        {
            method: 'canvas',
            no_undo: true,
            no_update: true,
        },
    );
    texture.updateChangesAfterEdit();
}

function copyPreservedRegions(
    texture: Texture,
    snapshot: TextureSnapshot,
    rects: readonly AtlasRect[],
): void {
    const copies = rects
        .map((rect) => clampRect(rect, snapshot.width, snapshot.height))
        .filter((rect): rect is AtlasRect => rect !== undefined);
    if (copies.length === 0) return;

    texture.edit(
        (canvas) => {
            const context = canvas.getContext('2d');
            if (!context) return;

            context.imageSmoothingEnabled = false;
            copies.forEach((rect) => {
                const image = context.createImageData(rect.width, rect.height);
                for (let y = 0; y < rect.height; y++) {
                    for (let x = 0; x < rect.width; x++) {
                        const sourceIndex = ((rect.y + y) * snapshot.width + (rect.x + x)) * 4;
                        const targetIndex = (y * rect.width + x) * 4;
                        image.data[targetIndex] = snapshot.data[sourceIndex] ?? 0;
                        image.data[targetIndex + 1] = snapshot.data[sourceIndex + 1] ?? 0;
                        image.data[targetIndex + 2] = snapshot.data[sourceIndex + 2] ?? 0;
                        image.data[targetIndex + 3] = snapshot.data[sourceIndex + 3] ?? 255;
                    }
                }
                context.putImageData(image, rect.x, rect.y);
            });
        },
        {
            method: 'canvas',
            no_undo: true,
            no_update: true,
        },
    );
    texture.updateChangesAfterEdit();
}

function copySnapshotRegion(
    context: CanvasRenderingContext2D,
    snapshot: TextureSnapshot,
    sourceRect: AtlasRect,
    targetRect: AtlasRect,
    sourceOffset: [number, number],
    targetOffset: [number, number],
): void {
    const source = clampRect(
        {
            x: sourceRect.x - sourceOffset[0],
            y: sourceRect.y - sourceOffset[1],
            width: sourceRect.width,
            height: sourceRect.height,
        },
        snapshot.width,
        snapshot.height,
    );
    if (!source) return;

    const image = context.createImageData(targetRect.width, targetRect.height);
    for (let y = 0; y < targetRect.height; y++) {
        for (let x = 0; x < targetRect.width; x++) {
            const sourceX = source.x + Math.min(
                source.width - 1,
                Math.floor((x * source.width) / targetRect.width),
            );
            const sourceY = source.y + Math.min(
                source.height - 1,
                Math.floor((y * source.height) / targetRect.height),
            );
            const sourceIndex = (sourceY * snapshot.width + sourceX) * 4;
            const targetIndex = (y * targetRect.width + x) * 4;
            image.data[targetIndex] = snapshot.data[sourceIndex] ?? 0;
            image.data[targetIndex + 1] = snapshot.data[sourceIndex + 1] ?? 0;
            image.data[targetIndex + 2] = snapshot.data[sourceIndex + 2] ?? 0;
            image.data[targetIndex + 3] = snapshot.data[sourceIndex + 3] ?? 255;
        }
    }

    context.putImageData(
        image,
        targetRect.x - targetOffset[0],
        targetRect.y - targetOffset[1],
    );
}

function moveArtistLayer(work: TextureWork, entry: ArtistLayerSnapshot): void {
    const layer = entry.layer;
    if (!layer) return;

    const selectedLayer = work.texture.selected_layer;
    layer.select();
    try {
        work.texture.edit(
            (canvas) => {
                const context = canvas.getContext('2d');
                if (!context) return;

                const movingFaces = work.faces.filter((face) => face.assignedRect);
                movingFaces.forEach((face) => {
                    const target = face.assignedRect;
                    if (!target) return;
                    context.clearRect(
                        face.oldRect.x - entry.offset[0],
                        face.oldRect.y - entry.offset[1],
                        face.oldRect.width,
                        face.oldRect.height,
                    );
                    context.clearRect(
                        target.x - entry.offset[0],
                        target.y - entry.offset[1],
                        target.width,
                        target.height,
                    );
                });

                movingFaces.forEach((face) => {
                    const target = face.assignedRect;
                    if (target) {
                        copySnapshotRegion(
                            context,
                            entry.snapshot,
                            face.oldRect,
                            target,
                            entry.offset,
                            entry.offset,
                        );
                    }
                });
                work.nonAutoFaces.forEach((rect) => {
                    copySnapshotRegion(context, entry.snapshot, rect, rect, entry.offset, entry.offset);
                });
            },
            {
                method: 'canvas',
                no_undo: true,
                no_update: true,
            },
        );
        work.texture.updateChangesAfterEdit();
    } finally {
        restoreTextureLayer(work.texture, selectedLayer);
    }
}

function getAllCubes(cubes: readonly Cube[]): Cube[] {
    if (cubes.length > 0) return [...cubes];
    if (typeof Cube === 'undefined') return [];
    const allCubes = (Cube as unknown as { all?: Cube[] }).all;
    return allCubes && allCubes.length > 0 ? [...allCubes] : [...Cube.selected];
}

export async function refreshAutoUVs(
    cubes: readonly Cube[],
    materials: readonly Material[],
): Promise<number> {
    const modelCubes = getAllCubes(cubes);
    if (modelCubes.length === 0) return 0;

    const materialById = new Map(materials.map((material) => [material.id, material]));
    const workByTexture = new Map<Texture, TextureWork>();
    const selectedLayersBefore = new Map<Texture, TextureLayer | null>();
    const autoFaces: AutoUVFace[] = [];

    modelCubes.forEach((cube) => {
        const instance = getMaterialInstance(cube);

        Object.entries(cube.faces).forEach(([direction, face]) => {
            const texture = face.getTexture();
            if (!texture) return;

            const oldRect = getFaceRect(face);
            let work = workByTexture.get(texture);
            if (!work) {
                selectedLayersBefore.set(texture, texture.selected_layer);
                const snapshot = getTextureSnapshot(texture);
                if (!snapshot) return;
                work = {
                    texture,
                    atlas: new AtlasQuadtree(snapshot.width, snapshot.height),
                    snapshot,
                    faces: [],
                    nonAutoFaces: [],
                    artistLayers: getArtistLayerSnapshots(texture),
                };
                workByTexture.set(texture, work);
            }

            if (!instance?.auto_uv) {
                const reserved = clampRect(oldRect, work.snapshot.width, work.snapshot.height);
                if (reserved) work.atlas.reserve(reserved);
                work.nonAutoFaces.push(oldRect);
                return;
            }

            const material = materialById.get(instance.material_id);
            const regenerate = Boolean(instance.auto_refresh && material);
            const autoFace: AutoUVFace = {
                cube,
                face,
                direction,
                texture,
                instance,
                oldRect,
                desiredRect: getDesiredRect(cube, face, direction),
                regenerate,
            };
            work.faces.push(autoFace);
            autoFaces.push(autoFace);
        });
    });

    const assignedFaces = new Set<CubeFace>();
    const affectedCubes = new Set<Cube>();
    const unplacedByTexture = new Map<Texture, number>();
    let assignments = 0;

    workByTexture.forEach((work) => {
        work.faces.forEach((autoFace) => {
            const preferred = {
                ...autoFace.oldRect,
                width: autoFace.desiredRect.width,
                height: autoFace.desiredRect.height,
            };
            const assigned = work.atlas.canPlace(preferred)
                ? (work.atlas.place(preferred), preferred)
                : work.atlas.findSpace(autoFace.desiredRect.width, autoFace.desiredRect.height);
            if (!assigned) {
                unplacedByTexture.set(autoFace.texture, (unplacedByTexture.get(autoFace.texture) ?? 0) + 1);
                return;
            }

            autoFace.assignedRect = assigned;
            assignedFaces.add(autoFace.face);
            affectedCubes.add(autoFace.cube);
            assignments += 1;
        });
    });

    const unplacedCount = [...unplacedByTexture.values()].reduce((total, count) => total + count, 0);
    if (unplacedCount > 0 && typeof Blockbench !== 'undefined') {
        const textureNames = [...unplacedByTexture.keys()]
            .map((texture) => texture.name || 'unnamed texture')
            .join(', ');
        Blockbench.showQuickMessage(
            `TexelSmith warning: ${unplacedCount} auto-UV face${unplacedCount === 1 ? '' : 's'} did not fit in ${textureNames}. Increase the texture resolution or free atlas space, then refresh Auto UV.`,
            7_000,
        );
    }

    if (assignments === 0) {
        bakeCubeAmbientOcclusion(modelCubes);
        return 0;
    }

    const textures = [...workByTexture.values()].map(({texture}) => texture);
    workByTexture.forEach((work) => {
        ensureGeneratedLayer(work.texture);
        bindArtistLayerSnapshots(work);
    });
    if (typeof Undo !== 'undefined') {
        Undo.initEdit({
            elements: [...affectedCubes],
            textures,
            bitmap: true,
        });
    }

    workByTexture.forEach((work) => {
        selectGeneratedLayer(work.texture);
    });

    try {
        workByTexture.forEach((work) => clearTexture(work.texture, work.snapshot));

        autoFaces.forEach((autoFace) => {
            if (autoFace.assignedRect) setFaceRect(autoFace.face, autoFace.assignedRect);
        });

        workByTexture.forEach((work) => {
            work.artistLayers.forEach((entry) => moveArtistLayer(work, entry));
        });

        workByTexture.forEach((work) => copyTextureRegions(work.texture, work.snapshot, work.faces));

        workByTexture.forEach((work) => copyPreservedRegions(work.texture, work.snapshot, work.nonAutoFaces));

        const refreshGroups = new Map<string, { material: Material; cubes: Cube[] }>();
        const regeneratedFaces = new Set<CubeFace>();
        autoFaces.forEach((autoFace) => {
            if (!autoFace.assignedRect || !autoFace.regenerate) return;
            regeneratedFaces.add(autoFace.face);
            const material = materialById.get(autoFace.instance.material_id);
            if (!material) return;
            const group = refreshGroups.get(material.id) ?? {material, cubes: []};
            if (!group.cubes.includes(autoFace.cube)) group.cubes.push(autoFace.cube);
            refreshGroups.set(material.id, group);
        });

        let refreshed = 0;
        for (const {material, cubes: groupCubes} of refreshGroups.values()) {
            refreshed += await paintCubesWithMaterial(groupCubes, material, {
                faceFilter: (_cube, _direction, face) => assignedFaces.has(face) && regeneratedFaces.has(face),
                manageUndo: false,
            });
        }

        bakeCubeAmbientOcclusion(modelCubes);

        affectedCubes.forEach((cube) => cube.preview_controller?.updateUV(cube));
        if (typeof Canvas !== 'undefined') {
            Canvas.updateView({
                elements: [...affectedCubes],
                element_aspects: {faces: true, uv: true},
            });
            Canvas.updateAllUVs();
        }
        if (typeof TickUpdates !== 'undefined') TickUpdates.main_uv = true;

        selectedLayersBefore.forEach((layer, texture) => restoreTextureLayer(texture, layer));
        if (typeof Undo !== 'undefined') Undo.finishEdit('Refresh TexelSmith auto UV');
        return assignments + refreshed;
    } catch (error) {
        selectedLayersBefore.forEach((layer, texture) => restoreTextureLayer(texture, layer));
        if (typeof Undo !== 'undefined') Undo.cancelEdit(true);
        throw error;
    }
}
