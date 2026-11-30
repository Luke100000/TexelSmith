import {Material} from './material';
import {getCubeSettings, getMaterialInstance, MaterialInstance} from './cube-settings';
import {paintCubesWithMaterial} from './materialize';
import {getAutoUVFaceSize} from './auto-uv-sizing';
import {getUVPackingSettings} from './uv-packing-settings';
import {getLinkedTextures} from './linked-models';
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

interface UVPlacement {
    cube: Cube;
    face: CubeFace;
    direction: string;
    texture: Texture;
    oldRect: AtlasRect;
    desiredRect: AtlasRect;
    assignedRect?: AtlasRect;
}

interface MaterializedFacePlacement extends UVPlacement {
    instance: MaterialInstance;
    regenerate: boolean;
}

interface CubeNetLayout {
    face: UVPlacement;
    offsetX: number;
    offsetY: number;
}

interface TextureWork {
    texture: Texture;
    atlas: AtlasQuadtree;
    snapshot: TextureSnapshot;
    faces: MaterializedFacePlacement[];
    sharedFaces: Map<MaterializedFacePlacement, MaterializedFacePlacement[]>;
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

function hasArea(rect: AtlasRect | undefined): rect is AtlasRect {
    return rect !== undefined && rect.width > 0 && rect.height > 0;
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
    if (!currentFaceSize) {
        return current;
    }

    return {
        x: current.x,
        y: current.y,
        width: currentFaceSize[0] === 0 ? 0 : Math.max(1, Math.round(currentFaceSize[0])),
        height: currentFaceSize[1] === 0 ? 0 : Math.max(1, Math.round(currentFaceSize[1])),
    };
}

const CUBE_DIRECTIONS = ['north', 'east', 'south', 'west', 'up', 'down'] as const;

function getCompleteCubeFaces(faces: readonly UVPlacement[]): Map<string, UVPlacement> | undefined {
    const byDirection = new Map(faces.map((face) => [face.direction, face]));
    return byDirection.size === CUBE_DIRECTIONS.length
    && !CUBE_DIRECTIONS.some((direction) => !byDirection.has(direction))
        ? byDirection
        : undefined;
}

/** Returns a horizontal or vertical cube net without rotating face UVs. */
function createCubeNet(faces: readonly UVPlacement[], vertical: boolean): CubeNetLayout[] | undefined {
    const byDirection = getCompleteCubeFaces(faces);
    if (!byDirection) return undefined;

    const north = byDirection.get('north')!;
    const east = byDirection.get('east')!;
    const south = byDirection.get('south')!;
    const west = byDirection.get('west')!;
    const up = byDirection.get('up')!;
    const down = byDirection.get('down')!;

    if (!vertical) {
        const sideY = Math.max(up.desiredRect.height, down.desiredRect.height);
        return [
            {face: north, offsetX: 0, offsetY: sideY},
            {face: east, offsetX: north.desiredRect.width, offsetY: sideY},
            {face: south, offsetX: north.desiredRect.width + east.desiredRect.width, offsetY: sideY},
            {
                face: west,
                offsetX: north.desiredRect.width + east.desiredRect.width + south.desiredRect.width,
                offsetY: sideY
            },
            {face: up, offsetX: north.desiredRect.width, offsetY: sideY - up.desiredRect.height},
            {
                face: down,
                offsetX: north.desiredRect.width + east.desiredRect.width,
                offsetY: sideY - down.desiredRect.height
            },
        ];
    }

    const sideX = Math.max(up.desiredRect.width, down.desiredRect.width);
    return [
        {face: north, offsetX: sideX, offsetY: 0},
        {face: east, offsetX: sideX, offsetY: north.desiredRect.height},
        {face: south, offsetX: sideX, offsetY: north.desiredRect.height + east.desiredRect.height},
        {
            face: west,
            offsetX: sideX,
            offsetY: north.desiredRect.height + east.desiredRect.height + south.desiredRect.height
        },
        {face: up, offsetX: sideX - up.desiredRect.width, offsetY: north.desiredRect.height},
        {
            face: down,
            offsetX: sideX - down.desiredRect.width,
            offsetY: north.desiredRect.height + east.desiredRect.height
        },
    ];
}

function createPlaneNet(faces: readonly UVPlacement[]): CubeNetLayout[] | undefined {
    const byDirection = getCompleteCubeFaces(faces);
    if (!byDirection) return undefined;

    const size = getCubeSize(faces[0]!.cube);
    const flatAxis = size.findIndex((dimension) => dimension === 0);
    if (flatAxis < 0 || size.filter((dimension) => dimension === 0).length !== 1) return undefined;

    const primaryDirections = [
        ['east', 'west'],
        ['up', 'down'],
        ['north', 'south'],
    ][flatAxis]!;
    const first = byDirection.get(primaryDirections[0]!)!;
    const second = byDirection.get(primaryDirections[1]!)!;
    const width = first.desiredRect.width + second.desiredRect.width;
    const height = Math.max(first.desiredRect.height, second.desiredRect.height);
    if (width <= 0 || height <= 0) return undefined;

    const edgePositions: readonly [number, number][] = [
        [0, 0],
        [width, 0],
        [0, height],
        [width, height],
    ];
    const edgeFaces = CUBE_DIRECTIONS
        .filter((direction) => !primaryDirections.includes(direction))
        .map((direction) => byDirection.get(direction)!);

    return [
        {face: first, offsetX: 0, offsetY: 0},
        {face: second, offsetX: first.desiredRect.width, offsetY: 0},
        ...edgeFaces.map((face, index) => {
            const [edgeX, edgeY] = edgePositions[index]!;
            return {
                face,
                offsetX: Math.max(0, edgeX - face.desiredRect.width),
                offsetY: Math.max(0, edgeY - face.desiredRect.height),
            };
        }),
    ];
}

function placeLayout(atlas: AtlasQuadtree, layout: readonly CubeNetLayout[]): boolean {
    const width = Math.max(...layout.map(({face, offsetX}) => offsetX + face.desiredRect.width));
    const height = Math.max(...layout.map(({face, offsetY}) => offsetY + face.desiredRect.height));
    for (let y = 0; y <= atlas.height - height; y++) {
        for (let x = 0; x <= atlas.width - width; x++) {
            const rects = layout.map(({face, offsetX, offsetY}) => ({
                x: x + offsetX,
                y: y + offsetY,
                width: face.desiredRect.width,
                height: face.desiredRect.height,
            }));
            const occupiedRects = rects.filter((rect) => rect.width > 0 && rect.height > 0);
            if (!occupiedRects.every((rect, index) => atlas.canPlace(rect) && occupiedRects.slice(0, index).every((other) => !intersects(rect, other)))) {
                continue;
            }
            layout.forEach(({face}, index) => {
                const rect = rects[index]!;
                if (rect.width > 0 && rect.height > 0) atlas.place(rect);
                face.assignedRect = rect;
            });
            return true;
        }
    }
    return false;
}

/** Key of a face's UV rectangle, identical for flipped copies. Empty UVs are never shared. */
function getSharedUVKey(face: CubeFace): string | undefined {
    const [x1, y1, x2, y2] = face.uv;
    if (x1 === x2 || y1 === y2) return undefined;
    return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)].join(',');
}

/**
 * Faces on one texture with the same UV rectangle (flips aside) share it on purpose,
 * so only the first of them is packed and the others reuse its rect via `shareAssignedRects`.
 * The packed face is sized to fit the largest of its group.
 */
function collapseSharedUVs<T extends UVPlacement>(faces: readonly T[]): {
    leaders: T[];
    followers: Map<T, T[]>;
} {
    const leaders: T[] = [];
    const groups = new Map<string, T[]>();
    faces.forEach((face) => {
        const key = getSharedUVKey(face.face);
        const group = key && groups.get(key);
        if (group) {
            group.push(face);
            return;
        }
        leaders.push(face);
        if (key) groups.set(key, [face]);
    });

    const followers = new Map<T, T[]>();
    groups.forEach(([leader, ...rest]) => {
        if (rest.length === 0) return;
        followers.set(leader!, rest);
        rest.forEach((face) => {
            leader!.desiredRect.width = Math.max(leader!.desiredRect.width, face.desiredRect.width);
            leader!.desiredRect.height = Math.max(leader!.desiredRect.height, face.desiredRect.height);
        });
    });
    return {leaders, followers};
}

function shareAssignedRects(leader: UVPlacement, followers: readonly UVPlacement[] = []): void {
    const rect = leader.assignedRect;
    if (!rect) return;
    followers.forEach((face) => {
        face.assignedRect = rect;
    });
}

function assignFace(atlas: AtlasQuadtree, face: UVPlacement): boolean {
    const preferred = {...face.oldRect, width: face.desiredRect.width, height: face.desiredRect.height};
    if (preferred.width === 0 || preferred.height === 0) {
        face.assignedRect = preferred;
        return true;
    }
    const assigned = atlas.canPlace(preferred)
        ? (atlas.place(preferred), preferred)
        : atlas.findSpace(face.desiredRect.width, face.desiredRect.height);
    if (!assigned) return false;
    face.assignedRect = assigned;
    return true;
}

function assignFaces(atlas: AtlasQuadtree, faces: readonly UVPlacement[], preferConnectedUVs: boolean): UVPlacement[] {
    const unassigned = new Set(faces);
    const facesByCube = new Map<Cube, UVPlacement[]>();
    faces.forEach((face) => {
        const cubeFaces = facesByCube.get(face.cube) ?? [];
        cubeFaces.push(face);
        facesByCube.set(face.cube, cubeFaces);
    });

    facesByCube.forEach((cubeFaces) => {
        const plane = createPlaneNet(cubeFaces);
        if (plane && placeLayout(atlas, plane)) cubeFaces.forEach((face) => unassigned.delete(face));
    });

    if (preferConnectedUVs) {
        facesByCube.forEach((cubeFaces) => {
            if (!cubeFaces.some((face) => unassigned.has(face))) return;
            const horizontal = createCubeNet(cubeFaces, false);
            const vertical = createCubeNet(cubeFaces, true);
            if (
                (horizontal && placeLayout(atlas, horizontal)) ||
                (vertical && placeLayout(atlas, vertical))
            ) {
                cubeFaces.forEach((face) => unassigned.delete(face));
            }
        });
    }
    return [...unassigned].filter((face) => !assignFace(atlas, face));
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

function copyTextureRegions(texture: Texture, snapshot: TextureSnapshot, faces: MaterializedFacePlacement[]): void {
    const copies = faces.filter((face) => !face.regenerate && hasArea(face.assignedRect));
    if (copies.length === 0) return;

    texture.edit(
        (canvas) => {
            const context = canvas.getContext('2d');
            if (!context) return;

            context.imageSmoothingEnabled = false;
            copies.forEach((face) => {
                const target = face.assignedRect!;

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
    const movingFaces = work.faces.filter(
        (face) => face.regenerate && hasArea(face.assignedRect),
    );
    if (!layer || movingFaces.length === 0) return;

    const selectedLayer = work.texture.selected_layer;
    layer.select();
    try {
        work.texture.edit(
            (canvas) => {
                const context = canvas.getContext('2d');
                if (!context) return;

                movingFaces.forEach((face) => {
                    const target = face.assignedRect!;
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
                    copySnapshotRegion(
                        context,
                        entry.snapshot,
                        face.oldRect,
                        face.assignedRect!,
                        entry.offset,
                        entry.offset,
                    );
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
        if (selectedLayer && work.texture.layers.includes(selectedLayer)) selectedLayer.select();
        else restoreTextureLayer(work.texture, selectedLayer);
    }
}

function movePackedTexturePixels(texture: Texture, faces: readonly UVPlacement[]): void {
    const movingFaces = faces.filter((face) => hasArea(face.assignedRect));
    if (movingFaces.length === 0) return;

    const selectedLayer = texture.selected_layer;
    const layers = texture.layers_enabled && Array.isArray(texture.layers) && texture.layers.length > 0
        ? texture.layers
        : [undefined];
    try {
        layers.forEach((layer) => {
            layer?.select();
            const offset: [number, number] = layer ? [layer.offset[0], layer.offset[1]] : [0, 0];
            texture.edit(
                (canvas) => {
                    const snapshot = getCanvasSnapshot(canvas);
                    const context = canvas.getContext('2d');
                    if (!snapshot || !context) return;

                    movingFaces.forEach((face) => {
                        const target = face.assignedRect!;
                        context.clearRect(
                            face.oldRect.x - offset[0],
                            face.oldRect.y - offset[1],
                            face.oldRect.width,
                            face.oldRect.height,
                        );
                        context.clearRect(
                            target.x - offset[0],
                            target.y - offset[1],
                            target.width,
                            target.height,
                        );
                    });
                    movingFaces.forEach((face) => {
                        copySnapshotRegion(
                            context,
                            snapshot,
                            face.oldRect,
                            face.assignedRect!,
                            offset,
                            offset,
                        );
                    });
                },
                {method: 'canvas', no_undo: true, no_update: true},
            );
            texture.updateChangesAfterEdit();
        });
    } finally {
        restoreTextureLayer(texture, selectedLayer);
    }
}

function shouldMoveTextureWithUV(): boolean {
    if (typeof BarItems === 'undefined') return false;
    const toggle = BarItems.move_texture_with_uv as { value?: boolean } | undefined;
    return Boolean(toggle?.value);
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
    const linkedTextures = getLinkedTextures();
    const selectedLayersBefore = new Map<Texture, TextureLayer | null>();
    const autoFaces: MaterializedFacePlacement[] = [];

    modelCubes.forEach((cube) => {
        const settings = getCubeSettings(cube);
        const instance = getMaterialInstance(cube);

        Object.entries(cube.faces).forEach(([direction, face]) => {
            const texture = face.getTexture();
            if (!texture || linkedTextures.has(texture)) return;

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
                    sharedFaces: new Map(),
                    nonAutoFaces: [],
                    artistLayers: getArtistLayerSnapshots(texture),
                };
                workByTexture.set(texture, work);
            }

            if (!instance || !settings.auto_uv) {
                const reserved = clampRect(oldRect, work.snapshot.width, work.snapshot.height);
                if (reserved) work.atlas.reserve(reserved);
                work.nonAutoFaces.push(oldRect);
                return;
            }

            const material = materialById.get(instance.material_id);
            const regenerate = Boolean(settings.auto_refresh && material);
            const autoFace: MaterializedFacePlacement = {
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

    workByTexture.forEach((work) => {
        const {leaders, followers} = collapseSharedUVs(work.faces);
        work.faces = leaders;
        work.sharedFaces = followers;
    });

    // Reserve and leave faces without auto-uv alone
    const activeWorks = [...workByTexture.values()].filter((work) => work.faces.length > 0);
    const restoreSelectedLayers = (): void => activeWorks.forEach(({texture}) =>
        restoreTextureLayer(texture, selectedLayersBefore.get(texture)),
    );

    const assignedFaces = new Set<CubeFace>();
    const affectedCubes = new Set<Cube>();
    const unplacedByTexture = new Map<Texture, number>();
    let assignments = 0;

    activeWorks.forEach((work) => {
        const unplaced = assignFaces(work.atlas, work.faces, getUVPackingSettings().preferConnectedUVs);
        const unplacedFaces = new Set(unplaced);
        work.faces.forEach((leader) => {
            const followers = work.sharedFaces.get(leader);
            const group = [leader, ...followers ?? []];
            if (unplacedFaces.has(leader)) {
                unplacedByTexture.set(leader.texture, (unplacedByTexture.get(leader.texture) ?? 0) + group.length);
                return;
            }
            shareAssignedRects(leader, followers);
            group.forEach((autoFace) => {
                if (hasArea(autoFace.assignedRect)) assignedFaces.add(autoFace.face);
                affectedCubes.add(autoFace.cube);
                assignments += 1;
            });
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
        return 0;
    }

    const textures = activeWorks.map(({texture}) => texture);
    activeWorks.forEach((work) => {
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

    activeWorks.forEach((work) => {
        selectGeneratedLayer(work.texture);
    });

    try {
        activeWorks.forEach((work) => clearTexture(work.texture, work.snapshot));

        autoFaces.forEach((autoFace) => {
            if (autoFace.assignedRect) setFaceRect(autoFace.face, autoFace.assignedRect);
        });

        activeWorks.forEach((work) => {
            work.artistLayers.forEach((entry) => moveArtistLayer(work, entry));
        });

        activeWorks.forEach((work) => copyTextureRegions(work.texture, work.snapshot, work.faces));

        activeWorks.forEach((work) => copyPreservedRegions(work.texture, work.snapshot, work.nonAutoFaces));

        const refreshGroups = new Map<string, { material: Material; cubes: Cube[] }>();
        const regeneratedFaces = new Set<CubeFace>();
        activeWorks.flatMap((work) => work.faces).forEach((autoFace) => {
            if (!hasArea(autoFace.assignedRect) || !autoFace.regenerate) return;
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

        affectedCubes.forEach((cube) => cube.preview_controller?.updateUV(cube));
        if (typeof Canvas !== 'undefined') {
            Canvas.updateView({
                elements: [...affectedCubes],
                element_aspects: {faces: true, uv: true},
            });
            Canvas.updateAllUVs();
        }
        if (typeof TickUpdates !== 'undefined') TickUpdates.main_uv = true;

        restoreSelectedLayers();
        if (typeof Undo !== 'undefined') Undo.finishEdit('Refresh TexelSmith auto UV');
        return assignments + refreshed;
    } catch (error) {
        restoreSelectedLayers();
        if (typeof Undo !== 'undefined') Undo.cancelEdit(true);
        throw error;
    }
}

export function autoPackSelectedUVs(cubes: readonly Cube[]): number {
    const selectedCubes = [...cubes];
    if (selectedCubes.length === 0) return 0;

    const selected = new Set(selectedCubes);
    const facesByTexture = new Map<Texture, UVPlacement[]>();
    const atlases = new Map<Texture, AtlasQuadtree>();
    const linkedTextures = getLinkedTextures();
    const allCubes = getAllCubes([]);

    allCubes.forEach((cube) => {
        Object.entries(cube.faces).forEach(([direction, face]) => {
            const texture = face.getTexture();
            if (!texture || linkedTextures.has(texture) || !texture.canvas) return;
            let atlas = atlases.get(texture);
            if (!atlas) {
                atlas = new AtlasQuadtree(texture.canvas.width, texture.canvas.height);
                atlases.set(texture, atlas);
            }

            const oldRect = getFaceRect(face);
            if (!selected.has(cube)) {
                const reserved = clampRect(oldRect, atlas.width, atlas.height);
                if (reserved) atlas.reserve(reserved);
                return;
            }

            const movingFaces = facesByTexture.get(texture) ?? [];
            movingFaces.push({
                cube,
                face,
                direction,
                texture,
                oldRect,
                desiredRect: getDesiredRect(cube, face, direction),
            });
            facesByTexture.set(texture, movingFaces);
        });
    });

    const affectedCubes = new Set<Cube>();
    const textures = [...facesByTexture.keys()];
    const leadersByTexture = new Map<Texture, UVPlacement[]>();
    let assignments = 0;
    facesByTexture.forEach((faces, texture) => {
        const atlas = atlases.get(texture)!;
        const {leaders, followers} = collapseSharedUVs(faces);
        assignFaces(atlas, leaders, true);
        leaders.forEach((leader) => shareAssignedRects(leader, followers.get(leader)));
        leadersByTexture.set(texture, leaders);
        faces.forEach((face) => {
            if (!face.assignedRect) return;
            affectedCubes.add(face.cube);
            assignments += 1;
        });
    });
    if (assignments === 0) return 0;

    const moveTexture = shouldMoveTextureWithUV();
    if (typeof Undo !== 'undefined') {
        const undoAspects: { elements: Cube[]; textures?: Texture[]; bitmap?: boolean } = {
            elements: [...affectedCubes],
        };
        if (moveTexture) {
            undoAspects.textures = textures;
            undoAspects.bitmap = true;
        }
        Undo.initEdit(undoAspects);
    }
    try {
        if (moveTexture) {
            leadersByTexture.forEach((leaders, texture) => movePackedTexturePixels(texture, leaders));
        }
        facesByTexture.forEach((faces) => {
            faces.forEach((face) => {
                if (face.assignedRect) setFaceRect(face.face, face.assignedRect);
            });
        });
        affectedCubes.forEach((cube) => cube.preview_controller?.updateUV(cube));
        if (typeof Canvas !== 'undefined') {
            Canvas.updateView({elements: [...affectedCubes], element_aspects: {faces: true, uv: true}});
            Canvas.updateAllUVs();
        }
        if (typeof TickUpdates !== 'undefined') TickUpdates.main_uv = true;
        if (typeof Undo !== 'undefined') Undo.finishEdit('Auto pack UVs');
        return assignments;
    } catch (error) {
        if (typeof Undo !== 'undefined') Undo.cancelEdit(true);
        throw error;
    }
}
