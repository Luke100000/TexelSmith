import {nativeModule, parentPath} from '../infrastructure/native-modules';

const LINK_PROPERTY = 'texelsmith_linked_model';

interface LinkedModel {
    path: string;
    relative_path?: string;
    texture_uuids: string[];
}

interface BBModel {
    meta: { model_format?: string };
    resolution?: { width?: number; height?: number };
    elements?: Record<string, unknown>[];
    groups?: Record<string, unknown>[];
    outliner?: unknown[];
    textures?: Record<string, unknown>[];
}

interface LinkedGroup extends Group {
    texelsmith_linked_model?: LinkedModel | null;
}

interface ImportedSnapshot {
    elements: OutlinerElement[];
    groups: Group[];
    textures: Texture[];
}

function createGroup(data: Record<string, unknown>): Group {
    const group = new Group(data);
    group.uuid = guid();
    return group.init();
}

function getLink(group: Group | undefined): LinkedModel | undefined {
    const value = (group as LinkedGroup | undefined)?.texelsmith_linked_model;
    return value && typeof value.path === 'string' && Array.isArray(value.texture_uuids)
        ? value
        : undefined;
}

function getSelectedLinkRoot(): Group | undefined {
    const selected = Group.first_selected;
    if (!selected) return undefined;
    if (getLink(selected)) return selected;
    return selected.getAllAncestors().find((node): node is Group => node instanceof Group && Boolean(getLink(node)));
}

function linkedGroups(): Group[] {
    return Group.all.filter((group) => Boolean(getLink(group)));
}

function getLinkedTextureUuids(): Set<string> {
    return new Set(linkedGroups().flatMap((group) => getLink(group)?.texture_uuids ?? []));
}

export function getLinkedTextures(): Set<Texture> {
    const linkedTextureUuids = getLinkedTextureUuids();
    return new Set(Texture.all.filter((texture) => linkedTextureUuids.has(texture.uuid)));
}

export function isLinkedTexture(texture: Texture): boolean {
    return getLinkedTextureUuids().has(texture.uuid);
}

function restoreLinkedTextureState(): void {
    getLinkedTextures().forEach((texture) => {
        texture.stopWatcher();
        texture.internal = true;
        texture.saved = true;
    });
}

function relativePath(filePath: string): string | undefined {
    if (!Project.save_path) return undefined;
    const paths = nativeModule<typeof import('node:path')>('path');
    return paths?.relative(parentPath(Project.save_path), filePath) || undefined;
}

function existingSourcePath(link: LinkedModel): string | undefined {
    const paths = nativeModule<typeof import('node:path')>('path');
    const fileSystem = nativeModule<typeof import('node:fs')>('fs');
    const candidates = [
        link.relative_path && Project.save_path && paths
            ? paths.resolve(parentPath(Project.save_path), link.relative_path)
            : undefined,
        link.path,
    ].filter((candidate): candidate is string => Boolean(candidate));

    return candidates.find((candidate) => {
        try {
            return fileSystem?.statSync(candidate).isFile() ?? true;
        } catch {
            return false;
        }
    });
}

function parseModel(file: Filesystem.FileResult): BBModel {
    let content = typeof file.content === 'string'
        ? file.content
        : new TextDecoder().decode(file.content);
    if (content.startsWith('<lz>')) {
        content = LZUTF8.decompress(content.slice(4), {inputEncoding: 'StorageBinaryString'});
    }
    const model = autoParseJSON(content, {file_path: file.path}) as BBModel;
    if (!model?.meta || !Array.isArray(model.elements) || !Array.isArray(model.outliner)) {
        throw new Error('The selected file is not a valid Blockbench model.');
    }
    if (model.meta.model_format && model.meta.model_format !== Project.format.id) {
        throw new Error('Linked models must use the same Blockbench format as the current project.');
    }
    return model;
}

function reusableTextures(modelPath: string): (Texture | undefined)[] {
    const link = linkedGroups()
        .map((group) => getLink(group))
        .find((candidate) => candidate?.path === modelPath);
    return (link?.texture_uuids ?? []).map((uuid) => Texture.all.find((texture) => texture.uuid === uuid));
}

function refreshTexture(texture: Texture, template: Record<string, unknown>, modelPath: string): void {
    const paths = nativeModule<typeof import('node:path')>('path');
    const relative = typeof template.relative_path === 'string' ? template.relative_path : undefined;
    const external =
        relative && paths ? paths.resolve(parentPath(modelPath), relative) : typeof template.path === 'string' ? template.path : undefined;
    try {
        if (typeof template.source === 'string' && template.source.startsWith('data:')) {
            texture.fromDataURL(template.source);
        } else if (external) texture.loadContentFromPath(external);
    } catch {
        // Keep the last available bitmap.
    }
}

function textureKey(modelPath: string, index: number): string {
    return `${modelPath}.linked-texture-${index}.png`;
}

function prepareModel(model: BBModel, modelPath: string, reusable: (Texture | undefined)[], refreshTextures: boolean): BBModel {
    const paths = nativeModule<typeof import('node:path')>('path');
    const textures = (model.textures ?? []).map((template, index) => {
        const copy = {...template};
        const texture = reusable[index];
        if (texture && refreshTextures) refreshTexture(texture, copy, modelPath);
        if (!copy.relative_path && typeof copy.path === 'string' && paths) {
            copy.relative_path = paths.relative(parentPath(modelPath), copy.path);
        }
        const key = textureKey(modelPath, index);
        copy.path = key;
        if (texture) texture.path = key;
        return copy;
    });
    return {
        meta: {...model.meta},
        resolution: model.resolution ?? {
            width: Project.texture_width || 16,
            height: Project.texture_height || 16,
        },
        elements: model.elements ?? [],
        groups: model.groups ?? [],
        outliner: model.outliner ?? [],
        textures,
    };
}

function mergeWithoutOwnUndo(model: BBModel, modelPath: string): void {
    // Keep Blockbench's merge inside the import/sync transaction already in progress.
    const initEdit = Undo.initEdit;
    const finishEdit = Undo.finishEdit;
    const noUndo = (): never => undefined as never;
    Undo.initEdit = noUndo;
    Undo.finishEdit = noUndo;
    try {
        Codecs.project!.merge(model, modelPath);
    } finally {
        Undo.initEdit = initEdit;
        Undo.finishEdit = finishEdit;
    }
}

function importSnapshot(
    model: BBModel,
    modelPath: string,
    root: Group,
    reusable: (Texture | undefined)[],
): ImportedSnapshot {
    const elementsBefore = new Set(Outliner.elements);
    const groupsBefore = new Set(Group.all);
    mergeWithoutOwnUndo(model, modelPath);

    const elements = Outliner.elements.filter((element) => !elementsBefore.has(element));
    const groups = Group.all.filter((group) => !groupsBefore.has(group));
    const importedNodes = new Set<OutlinerNode>([...elements, ...groups]);
    [...elements, ...groups].filter((node) => !importedNodes.has(node.parent as OutlinerNode)).forEach((node) => node.addTo(root));
    const textures = (model.textures ?? [])
        .map((template, index) => reusable[index]
            ?? Texture.all.find((texture) => texture.path === template.path)
            ?? Texture.all.find((texture) => texture.uuid === template.uuid))
        .filter((texture): texture is Texture => Boolean(texture));
    textures.forEach((texture) => {
        texture.stopWatcher();
        texture.internal = true;
        texture.saved = true;
    });
    return {
        elements,
        groups,
        textures,
    };
}

function descendants(root: Group): OutlinerNode[] {
    const result: OutlinerNode[] = [];
    root.forEachChild((node) => result.push(node));
    return result;
}

function isTextureUsed(uuid: string): boolean {
    return Outliner.elements.some((element) => {
        const faces = (
            element as OutlinerElement & {
                faces?: Record<string, { texture?: unknown }>;
            }
        ).faces;
        return faces && Object.values(faces).some((face) => face.texture === uuid);
    });
}

type PositionedNode = OutlinerNode & Partial<Record<'from' | 'to' | 'origin' | 'position', number[]>>;

function referencePosition(element: OutlinerElement | undefined): number[] | undefined {
    const node = element as PositionedNode | undefined;
    return node?.from ?? node?.origin ?? node?.position;
}

function translate(nodes: OutlinerNode[], offset: number[]): void {
    nodes.forEach((node) => {
        const positioned = node as PositionedNode;
        (['from', 'to', 'origin', 'position'] as const).forEach((key) => {
            const vector = positioned[key];
            if (vector?.length !== 3) return;
            vector.forEach((value, axis) => {
                vector[axis] = value + (offset[axis] ?? 0);
            });
        });
    });
}

function replaceSnapshot(model: BBModel, filePath: string, root?: Group): Group {
    const oldNodes = root ? descendants(root) : [];
    const oldElements = oldNodes.filter((node): node is OutlinerElement => !(node instanceof Group));
    const oldGroups = oldNodes.filter((node): node is Group => node instanceof Group);
    const oldTextures = (getLink(root)?.texture_uuids ?? [])
        .map((uuid) => Texture.all.find((texture) => texture.uuid === uuid))
        .filter((texture): texture is Texture => Boolean(texture));
    const reusable = reusableTextures(filePath);
    const changedElements = [...oldElements];
    const changedGroups = root ? [root, ...oldGroups] : [];
    const changedTextures = [...new Set([...oldTextures, ...reusable.filter((texture): texture is Texture => Boolean(texture))])];
    const oldReference = referencePosition(oldElements[0]);

    Undo.initEdit({elements: changedElements, groups: changedGroups, textures: changedTextures, outliner: true});
    try {
        oldNodes.filter((node) => node.parent === root).forEach((node) => node.remove(true));

        const linkRoot = root ?? createGroup({name: pathToName(filePath, false) || 'Linked Model'}).addTo();
        if (!root) changedGroups.push(linkRoot);
        const imported = importSnapshot(prepareModel(model, filePath, reusable, Boolean(root)), filePath, linkRoot, reusable);
        const newReference = referencePosition(
            descendants(linkRoot).find((node): node is OutlinerElement => !(node instanceof Group)),
        );
        if (oldReference && newReference) {
            translate(
                [...imported.elements, ...imported.groups],
                oldReference.map((value, axis) => value - (newReference[axis] ?? 0)),
            );
        }
        oldTextures.forEach((texture) => {
            if (!isTextureUsed(texture.uuid)) texture.remove(true);
        });
        changedElements.push(...imported.elements);
        changedGroups.push(...imported.groups);
        imported.textures.forEach((texture) => {
            if (!changedTextures.includes(texture)) changedTextures.push(texture);
        });
        const link: LinkedModel = {
            path: filePath,
            texture_uuids: imported.textures.map((texture) => texture.uuid),
        };
        const relative = relativePath(filePath);
        if (relative) link.relative_path = relative;
        (linkRoot as LinkedGroup).texelsmith_linked_model = link;
        Undo.finishEdit(root ? `Sync linked model ${linkRoot.name}` : `Import linked model ${linkRoot.name}`);
        Canvas.updateAllBones();
        Canvas.updateAllPositions();
        Canvas.updateAllFaces();
        return linkRoot;
    } catch (error) {
        Undo.cancelEdit(true);
        throw error;
    }
}

function chooseModel(title: string, callback: (file: Filesystem.FileResult) => void): void {
    Blockbench.import({
        resource_id: 'model',
        extensions: ['bbmodel'],
        type: 'Blockbench Project',
        readtype: 'text',
        title,
    }, (files: Filesystem.FileResult[]) => {
        const file = files[0];
        if (file) callback(file);
    });
}

function reportError(action: string, error: unknown): void {
    Blockbench.showQuickMessage(
        `Could not ${action}: ${error instanceof Error ? error.message : error}`,
        4_000,
    );
}

function importLinkedModel(): void {
    chooseModel('Import Linked BBModel', (file) => {
        try {
            replaceSnapshot(parseModel(file), file.path);
        } catch (error) {
            reportError('import linked model', error);
        }
    });
}

function readModel(filePath: string): Promise<Filesystem.FileResult | undefined> {
    return new Promise((resolve) => {
        const result = Blockbench.read(
            [filePath],
            {readtype: 'text', extensions: ['bbmodel'], errorbox: false},
            (files: Filesystem.FileResult[]) => resolve(files[0]),
        );
        if (result === false) resolve(undefined);
    });
}

async function syncGroup(root: Group): Promise<boolean> {
    const link = getLink(root);
    if (!link) return false;
    const filePath = existingSourcePath(link);
    if (!filePath) return false;
    const file = await readModel(filePath);
    if (!file?.content) return false;
    replaceSnapshot(parseModel(file), filePath, root);
    return true;
}

function syncLinkedModels(): void {
    const selected = getSelectedLinkRoot();
    const roots = selected ? [selected] : linkedGroups().filter((group) =>
        !group.getAllAncestors().some((ancestor) => ancestor instanceof Group && getLink(ancestor)),
    );
    void (async () => {
        let synced = 0;
        for (const root of roots) {
            try {
                if (await syncGroup(root)) synced += 1;
            } catch (error) {
                reportError(`sync ${root.name}`, error);
            }
        }
        const missing = roots.length - synced;
        if (selected && missing) {
            chooseModel('Relink BBModel', (file) => {
                try {
                    replaceSnapshot(parseModel(file), file.path, selected);
                    Blockbench.showQuickMessage(`Relinked and synced ${selected.name}`, 2_500);
                } catch (error) {
                    reportError(`relink ${selected.name}`, error);
                }
            });
            return;
        }
        Blockbench.showQuickMessage(
            `${synced} linked model${synced === 1 ? '' : 's'} synced${missing ? `; ${missing} source${missing === 1 ? '' : 's'} unavailable` : ''}`,
            3_000,
        );
    })();
}

function detachSelectedLink(): void {
    const root = getSelectedLinkRoot();
    if (!root) return;
    Undo.initEdit({groups: [root]});
    (root as LinkedGroup).texelsmith_linked_model = null;
    Undo.finishEdit(`Detach linked model ${root.name}`);
}

function embedLinkedTextures(model: Record<string, unknown>): void {
    const linkedTextureUuids = new Set(linkedGroups().flatMap((group) => getLink(group)?.texture_uuids ?? []));
    const savedTextures = Array.isArray(model.textures) ? model.textures as Record<string, unknown>[] : [];
    savedTextures.forEach((savedTexture) => {
        if (typeof savedTexture.uuid !== 'string' || !linkedTextureUuids.has(savedTexture.uuid)) return;
        const texture = Texture.all.find((candidate) => candidate.uuid === savedTexture.uuid);
        if (!texture) return;
        try {
            savedTexture.source = texture.source.startsWith('data:')
                ? texture.source
                : texture.canvas.toDataURL();
        } catch {
            return;
        }
        delete savedTexture.path;
        delete savedTexture.relative_path;
    });

    const paths = nativeModule<typeof import('node:path')>('path');
    if (!paths || !Project.save_path || !Array.isArray(model.groups)) return;
    (model.groups as Record<string, unknown>[]).forEach((savedGroup) => {
        const link = savedGroup[LINK_PROPERTY] as LinkedModel | undefined;
        if (link?.path) link.relative_path = paths.relative(parentPath(Project.save_path), link.path);
    });
}

function toolAction(
    id: string,
    name: string,
    description: string,
    icon: string,
    condition: () => boolean,
    click: () => void,
): Action {
    const action = new Action(id, {name, description, icon, category: 'file', condition, click});
    MenuBar.menus.tools.addAction(action);
    return action;
}

export function registerLinkedModels(): () => void {
    if (typeof isApp === 'undefined' || !isApp || typeof Group === 'undefined' || typeof Codecs === 'undefined' || !Codecs.project) {
        return () => undefined;
    }
    const projectCodec = Codecs.project;

    const property = Group.properties?.[LINK_PROPERTY]
        ? undefined
        : new Property(Group, 'object', LINK_PROPERTY, {default: null, exposed: false});
    const actions = [
        toolAction(
            'texelsmith_import_linked_model', 'Import Linked BBModel',
            'Import a standalone snapshot that can be synced from its source BBModel',
            'link', () => Boolean(Project), importLinkedModel,
        ),
        toolAction(
            'texelsmith_sync_linked_models', 'Sync Linked BBModel',
            'Sync the selected linked model, or all linked models when none is selected',
            'sync', () => linkedGroups().length > 0, syncLinkedModels,
        ),
        toolAction(
            'texelsmith_detach_linked_model', 'Detach Linked BBModel',
            'Keep the imported snapshot but remove its source link',
            'link_off', () => Boolean(getSelectedLinkRoot()), detachSelectedLink,
        ),
    ];
    const compileListener = ({model}: { model: Record<string, unknown> }): void => embedLinkedTextures(model);
    projectCodec.on('compile', compileListener);
    let restoreTimer: ReturnType<typeof setTimeout> | undefined;
    const restoreAfterProjectLoad = (): void => {
        restoreLinkedTextureState();
        if (restoreTimer !== undefined) clearTimeout(restoreTimer);
        restoreTimer = setTimeout(() => {
            restoreTimer = undefined;
            restoreLinkedTextureState();
        }, 0);
    };
    const loadProjectListener = Blockbench.on('load_project', restoreAfterProjectLoad);
    restoreAfterProjectLoad();

    return () => {
        if (restoreTimer !== undefined) clearTimeout(restoreTimer);
        loadProjectListener.delete();
        projectCodec.removeListener('compile', compileListener);
        actions.forEach((action) => action.delete());
        property?.delete();
    };
}
