import {joinPath, nativeModule, parentPath} from '../infrastructure/native-modules';

const PLUGIN_ID = 'texel_smith';
const APP_DIRECTORY = 'TexelSmith';
const MATERIAL_DIRECTORY = 'materials';

export const MATERIAL_FACE_DIRECTIONS = ['north', 'south', 'east', 'west', 'up', 'down'] as const;
export type MaterialFaceDirection = (typeof MATERIAL_FACE_DIRECTIONS)[number];

export interface MaterialFace {
    readonly path: string;
    readonly source: string;
}

export type MaterialFaces = Record<MaterialFaceDirection, MaterialFace>;

export class Material {
    readonly id: string;
    readonly name: string;
    readonly folderPath: string;
    readonly faces: Readonly<MaterialFaces>;

    constructor(id: string, name: string, folderPath: string, faces: MaterialFaces) {
        this.id = id;
        this.name = name;
        this.folderPath = folderPath;
        this.faces = faces;
    }

    getFace(direction: MaterialFaceDirection): MaterialFace {
        return this.faces[direction];
    }

    getPreviewSource(): string {
        return this.faces.north.source;
    }
}

const MIME_TYPES: Record<string, string> = {
    jpeg: 'image/jpeg',
    jpg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
};

type TextureRole = MaterialFaceDirection | 'side' | 'default';

interface MaterialTexture {
    readonly root: string;
    readonly folderPath: string;
    readonly name: string;
    readonly role: TextureRole;
    readonly path: string;
    readonly source: string;
}

interface NativeElectron {
    app?: { getPath(name: 'userData'): string };
    shell?: { openPath(path: string): Promise<string> };
}

interface NativeChildProcess {
    execFile(command: string, args: string[], callback: (error?: Error) => void): void;
}

interface NativeProcess {
    env?: Record<string, string | undefined>;
}

const DIRECTION_SUFFIXES: Record<string, MaterialFaceDirection> = {
    top: 'up',
    up: 'up',
    bottom: 'down',
    down: 'down',
    left: 'west',
    west: 'west',
    right: 'east',
    east: 'east',
    north: 'north',
    south: 'south',
    front: 'north',
    forward: 'north',
    back: 'south',
    rear: 'south',
};

function extension(fileName: string): string {
    return fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase();
}

function textureName(fileName: string): { name: string; role: TextureRole } {
    const baseName = fileName.replace(/\.[^.]+$/, '');
    const match = baseName.match(/^(.*)_([^_]+)$/);
    if (!match?.[1] || !match[2]) return {name: baseName, role: 'default'};

    const suffix = match[2].toLowerCase();
    if (suffix === 'side') return {name: match[1], role: 'side'};
    return {name: DIRECTION_SUFFIXES[suffix] ? match[1] : baseName, role: DIRECTION_SUFFIXES[suffix] ?? 'default'};
}

function base64(bytes: Uint8Array): string | undefined {
    if (typeof btoa === 'undefined') return undefined;
    let value = '';
    for (let index = 0; index < bytes.length; index += 0x8000) {
        value += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    }
    return btoa(value);
}

function dataSource(path: string, fileExtension: string, bytes: Uint8Array): string {
    const encoded = base64(bytes);
    const mimeType = MIME_TYPES[fileExtension];
    return encoded && mimeType ? `data:${mimeType};base64,${encoded}` : path;
}

function userLibraryPath(): string | undefined {
    const process = (globalThis as typeof globalThis & { process?: NativeProcess }).process;
    const xdgDataHome = process?.env?.XDG_DATA_HOME?.trim();
    if (xdgDataHome) return joinPath(joinPath(xdgDataHome, APP_DIRECTORY), MATERIAL_DIRECTORY);

    const electron = nativeModule<NativeElectron>('electron');
    try {
        const userData = electron?.app?.getPath('userData');
        if (userData) return joinPath(joinPath(userData, APP_DIRECTORY), MATERIAL_DIRECTORY);
    } catch {
        // Not available outside desktop Blockbench.
    }

    const home = nativeModule<typeof import('node:os')>('os')?.homedir();
    return home
        ? joinPath(joinPath(joinPath(joinPath(home, '.local'), 'share'), APP_DIRECTORY), MATERIAL_DIRECTORY)
        : undefined;
}

function builtInLibraryPath(): string | undefined {
    if (typeof Plugins === 'undefined') return undefined;
    const pluginPath = Plugins.registered[PLUGIN_ID]?.path;
    if (!pluginPath) return undefined;

    const fileSystem = nativeModule<ScopedFS>('fs');
    const directory = (() => {
        try {
            return fileSystem?.statSync(pluginPath).isFile() ? parentPath(pluginPath) : pluginPath;
        } catch {
            return /\.(?:c?js|mjs)$/i.test(pluginPath) ? parentPath(pluginPath) : pluginPath;
        }
    })();
    return joinPath(directory, MATERIAL_DIRECTORY);
}

export function getMaterialLibraryPath(): string | undefined {
    return userLibraryPath();
}

export function getMaterialLibraryPaths(): string[] {
    return [...new Set([userLibraryPath(), builtInLibraryPath()].filter((path): path is string => Boolean(path)))];
}

function collectTextures(
    fileSystem: ScopedFS,
    root: string,
    directory: string,
    folderPath: string,
    textures: MaterialTexture[],
    visited: Set<string>,
): void {
    if (visited.has(directory)) return;
    visited.add(directory);

    let entries: string[];
    try {
        entries = fileSystem.readdirSync(directory) as string[];
    } catch {
        return;
    }

    for (const entry of entries.sort((left, right) => left.localeCompare(right, undefined, {sensitivity: 'base'}))) {
        const path = joinPath(directory, entry);
        let isDirectory = false;
        try {
            isDirectory = fileSystem.statSync(path).isDirectory();
        } catch {
            // File systems may not support stat.
        }
        if (isDirectory) {
            collectTextures(fileSystem, root, path, folderPath ? `${folderPath}/${entry}` : entry, textures, visited);
            continue;
        }

        const fileExtension = extension(entry);
        if (!MIME_TYPES[fileExtension]) continue;
        try {
            const bytes = new Uint8Array(fileSystem.readFileSync(path) as Uint8Array);
            const {name, role} = textureName(entry);
            textures.push({root, folderPath, name, role, path, source: dataSource(path, fileExtension, bytes)});
        } catch {
            // Skip unreadable files.
        }
    }
}

function isSide(direction: MaterialFaceDirection): boolean {
    return direction === 'north' || direction === 'south' || direction === 'east' || direction === 'west';
}

function createMaterials(textures: readonly MaterialTexture[]): Material[] {
    const groups = new Map<string, MaterialTexture[]>();
    for (const texture of textures) {
        const key = `${texture.root}\u0000${texture.folderPath}\u0000${texture.name}`;
        groups.set(key, [...(groups.get(key) ?? []), texture]);
    }

    return [...groups.values()].flatMap((group) => {
        const sorted = [...group].sort((left, right) => left.path.localeCompare(right.path));
        const fallback = sorted.find(({role}) => role === 'default') ?? sorted.find(({role}) => role === 'side') ?? sorted[0];
        if (!fallback) return [];

        const defaultTexture = sorted.find(({role}) => role === 'default');
        const sideTexture = sorted.find(({role}) => role === 'side');
        const directional = new Map<MaterialFaceDirection, MaterialTexture>();
        sorted.forEach((texture) => {
            if (texture.role !== 'default' && texture.role !== 'side' && !directional.has(texture.role)) {
                directional.set(texture.role, texture);
            }
        });
        const faces = Object.fromEntries(MATERIAL_FACE_DIRECTIONS.map((direction) => {
            const texture = directional.get(direction) ?? (isSide(direction) ? sideTexture : undefined) ?? defaultTexture ?? fallback;
            return [direction, {path: texture.path, source: texture.source}];
        })) as MaterialFaces;
        return [new Material(fallback.path, fallback.name, fallback.folderPath, faces)];
    });
}

export function openMaterialLibrary(): boolean {
    const path = userLibraryPath();
    const fileSystem = nativeModule<ScopedFS>('fs');
    if (!path || !fileSystem) return false;
    try {
        fileSystem.mkdirSync(path, {recursive: true});
    } catch {
        return false;
    }

    const electron = nativeModule<NativeElectron>('electron');
    if (electron?.shell?.openPath) {
        void electron.shell.openPath(path).then((error) => {
            if (error && typeof Blockbench !== 'undefined') Blockbench.showQuickMessage(`Could not open the material library: ${error}`, 3_500);
        }).catch(() => undefined);
        return true;
    }

    const childProcess = nativeModule<NativeChildProcess>('child_process', {optional: true});
    if (childProcess) {
        const platform = nativeModule<typeof import('node:os')>('os')?.platform();
        const command = platform === 'win32' ? 'explorer.exe' : platform === 'darwin' ? 'open' : 'xdg-open';
        try {
            childProcess.execFile(command, [path], () => undefined);
            return true;
        } catch {
            // Fall back below.
        }
    }

    if (typeof Filesystem !== 'undefined' && typeof Filesystem.showFileInFolder === 'function') {
        Filesystem.showFileInFolder(path);
        return true;
    }
    return false;
}

export function scanMaterialLibrary(root?: string | readonly string[]): Material[] {
    const fileSystem = nativeModule<ScopedFS>('fs');
    if (!fileSystem) return [];
    const roots = root === undefined ? getMaterialLibraryPaths() : typeof root === 'string' ? [root] : root;
    const textures: MaterialTexture[] = [];
    const visited = new Set<string>();
    roots.forEach((libraryRoot) => collectTextures(fileSystem, libraryRoot, libraryRoot, '', textures, visited));

    return createMaterials(textures).sort((left, right) =>
        left.name.localeCompare(right.name, undefined, {sensitivity: 'base'}) || left.id.localeCompare(right.id),
    );
}
