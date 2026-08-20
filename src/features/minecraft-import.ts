import {joinPath, nativeModule, parentPath} from '../infrastructure/native-modules';

const MINECRAFT_VERSION_PATTERN = /^(\d+)\.(\d+)(?:\.(\d+))?$/;
const BLOCK_TEXTURE_PREFIX = 'assets/minecraft/textures/block/';
const PNG_SUFFIX = '.png';

export type MinecraftTextureImportResult =
    | { status: 'imported'; version: string; imported: number }
    | { status: 'minecraft_not_found' }
    | { status: 'library_not_found' }
    | { status: 'unsupported' }
    | { status: 'failed'; message: string };

interface NativeProcess {
    env?: Record<string, string | undefined>;
}

interface NativeZlib {
    inflateRawSync(input: Uint8Array): Uint8Array;
}

interface MinecraftJar {
    version: string;
    path: string;
}

interface ZipEntry {
    name: string;
    compressionMethod: number;
    compressedSize: number;
    uncompressedSize: number;
    localHeaderOffset: number;
}

function getMinecraftDirectories(): string[] {
    const process = (globalThis as typeof globalThis & { process?: NativeProcess }).process;
    const environment = process?.env;
    const os = nativeModule<typeof import('node:os')>('os');
    const homeDirectory = os?.homedir();
    if (!homeDirectory) return [];

    if (os?.platform() === 'win32') {
        const appDataDirectory = environment?.APPDATA?.trim();
        return [
            appDataDirectory ? joinPath(appDataDirectory, '.minecraft') : '',
            joinPath(joinPath(joinPath(homeDirectory, 'AppData'), 'Roaming'), '.minecraft'),
        ].filter((path): path is string => Boolean(path));
    }

    if (os?.platform() === 'darwin') {
        return [joinPath(joinPath(joinPath(homeDirectory, 'Library'), 'Application Support'), 'minecraft')];
    }

    return [joinPath(homeDirectory, '.minecraft')];
}

function compareMinecraftVersions(left: string, right: string): number {
    const leftMatch = left.match(MINECRAFT_VERSION_PATTERN);
    const rightMatch = right.match(MINECRAFT_VERSION_PATTERN);
    if (!leftMatch || !rightMatch) return 0;

    for (let index = 1; index <= 3; index += 1) {
        const difference = Number(leftMatch[index] ?? 0) - Number(rightMatch[index] ?? 0);
        if (difference !== 0) return difference;
    }
    return 0;
}

function findLatestMinecraftJar(fileSystem: ScopedFS): MinecraftJar | undefined {
    const jars: MinecraftJar[] = [];

    getMinecraftDirectories().forEach((minecraftDirectory) => {
        const versionsDirectory = joinPath(minecraftDirectory, 'versions');
        let versions: string[];
        try {
            versions = fileSystem.readdirSync(versionsDirectory) as string[];
        } catch {
            return;
        }

        versions.forEach((version) => {
            if (!MINECRAFT_VERSION_PATTERN.test(version)) return;

            const jarPath = joinPath(joinPath(versionsDirectory, version), `${version}.jar`);
            try {
                if (fileSystem.statSync(jarPath).isFile()) jars.push({version, path: jarPath});
            } catch {
                // Missing client JAR.
            }
        });
    });

    return jars.sort((left, right) => compareMinecraftVersions(right.version, left.version))[0];
}

function getDataView(bytes: Uint8Array): DataView {
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function readUInt32(view: DataView, offset: number): number {
    return view.getUint32(offset, true);
}

function findEndOfCentralDirectory(bytes: Uint8Array): number | undefined {
    const view = getDataView(bytes);
    const minimumOffset = Math.max(0, bytes.length - 0xffff - 22);
    for (let offset = bytes.length - 22; offset >= minimumOffset; offset -= 1) {
        if (readUInt32(view, offset) === 0x06054b50) return offset;
    }
    return undefined;
}

function readZipEntries(bytes: Uint8Array): ZipEntry[] {
    const view = getDataView(bytes);
    const endOfCentralDirectory = findEndOfCentralDirectory(bytes);
    if (endOfCentralDirectory === undefined) throw new Error('The Minecraft JAR is not a valid ZIP file.');

    const entryCount = view.getUint16(endOfCentralDirectory + 10, true);
    let offset = readUInt32(view, endOfCentralDirectory + 16);
    const decoder = new TextDecoder('utf-8');
    const entries: ZipEntry[] = [];

    for (let index = 0; index < entryCount; index += 1) {
        if (offset + 46 > bytes.length || readUInt32(view, offset) !== 0x02014b50) {
            throw new Error('The Minecraft JAR has an invalid central directory.');
        }

        const compressionMethod = view.getUint16(offset + 10, true);
        const compressedSize = readUInt32(view, offset + 20);
        const uncompressedSize = readUInt32(view, offset + 24);
        const fileNameLength = view.getUint16(offset + 28, true);
        const extraLength = view.getUint16(offset + 30, true);
        const commentLength = view.getUint16(offset + 32, true);
        const localHeaderOffset = readUInt32(view, offset + 42);
        const fileNameStart = offset + 46;
        const nextOffset = fileNameStart + fileNameLength + extraLength + commentLength;
        if (nextOffset > bytes.length) throw new Error('The Minecraft JAR has an invalid ZIP entry.');

        entries.push({
            name: decoder.decode(bytes.subarray(fileNameStart, fileNameStart + fileNameLength)),
            compressionMethod,
            compressedSize,
            uncompressedSize,
            localHeaderOffset,
        });
        offset = nextOffset;
    }

    return entries;
}

function readZipEntry(bytes: Uint8Array, entry: ZipEntry, zlib: NativeZlib): Uint8Array {
    const view = getDataView(bytes);
    const offset = entry.localHeaderOffset;
    if (offset + 30 > bytes.length || readUInt32(view, offset) !== 0x04034b50) {
        throw new Error(`Could not read ${entry.name} from the Minecraft JAR.`);
    }

    const fileNameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    const dataStart = offset + 30 + fileNameLength + extraLength;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > bytes.length) throw new Error(`Could not read ${entry.name} from the Minecraft JAR.`);

    const compressed = bytes.subarray(dataStart, dataEnd);
    const contents = entry.compressionMethod === 0
        ? compressed
        : entry.compressionMethod === 8
            ? new Uint8Array(zlib.inflateRawSync(compressed))
            : undefined;
    if (!contents || contents.length !== entry.uncompressedSize) {
        throw new Error(`Could not decompress ${entry.name} from the Minecraft JAR.`);
    }
    return contents;
}

function bytesToDataUrl(bytes: Uint8Array): string | undefined {
    if (typeof btoa === 'undefined') return undefined;

    let binary = '';
    const chunkSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
    }
    return `data:image/png;base64,${btoa(binary)}`;
}

async function isOpaque16PixelPng(bytes: Uint8Array): Promise<boolean> {
    const source = bytesToDataUrl(bytes);
    if (!source || typeof Image === 'undefined' || typeof document === 'undefined') return false;

    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const loadedImage = new Image();
        loadedImage.onload = () => resolve(loadedImage);
        loadedImage.onerror = () => reject(new Error('The texture is not a readable PNG image.'));
        loadedImage.src = source;
    });
    if (image.naturalWidth !== 16 || image.naturalHeight !== 16) return false;

    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 16;
    const context = canvas.getContext('2d');
    if (!context) return false;

    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, 16, 16).data;
    for (let offset = 3; offset < pixels.length; offset += 4) {
        if (pixels[offset] !== 255) return false;
    }
    return true;
}

export async function importMinecraftBlockTextures(
    materialLibraryPath: string | undefined,
): Promise<MinecraftTextureImportResult> {
    if (!materialLibraryPath) return {status: 'library_not_found'};

    const fileSystem = nativeModule<ScopedFS>('fs');
    const zlib = nativeModule<NativeZlib>('zlib');
    if (!fileSystem || !zlib) return {status: 'unsupported'};

    const jar = findLatestMinecraftJar(fileSystem);
    if (!jar) return {status: 'minecraft_not_found'};

    try {
        const jarBytes = new Uint8Array(fileSystem.readFileSync(jar.path) as Uint8Array);
        const blockTextures = readZipEntries(jarBytes).filter(
            (entry) => entry.name.startsWith(BLOCK_TEXTURE_PREFIX) && entry.name.endsWith(PNG_SUFFIX),
        );
        const outputDirectory = joinPath(materialLibraryPath, 'minecraft');
        fileSystem.mkdirSync(outputDirectory, {recursive: true});

        let imported = 0;
        for (const entry of blockTextures) {
            try {
                const texture = readZipEntry(jarBytes, entry, zlib);
                if (!(await isOpaque16PixelPng(texture))) continue;

                const relativePath = entry.name.slice(BLOCK_TEXTURE_PREFIX.length);
                const outputPath = joinPath(outputDirectory, relativePath);
                fileSystem.mkdirSync(parentPath(outputPath), {recursive: true});
                fileSystem.writeFileSync(outputPath, texture);
                imported += 1;
            } catch {
                // Skip invalid textures.
            }
        }

        return {status: 'imported', version: jar.version, imported};
    } catch (error) {
        return {
            status: 'failed',
            message: error instanceof Error ? error.message : String(error),
        };
    }
}
