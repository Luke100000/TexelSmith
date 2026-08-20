interface NativeModuleOptions {
    optional: boolean;
}

export function nativeModule<T>(name: string, options?: NativeModuleOptions): T | undefined {
    if (typeof requireNativeModule !== 'function') return undefined;

    try {
        const load = requireNativeModule as unknown as (module: string, options?: NativeModuleOptions) => T;
        return options ? load(name, options) : load(name);
    } catch {
        return undefined;
    }
}

export function joinPath(root: string, child: string): string {
    return nativeModule<typeof import('node:path')>('path')?.join(root, child)
        ?? `${root.replace(/[\\/]+$/, '')}/${child}`;
}

export function parentPath(filePath: string): string {
    const separator = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
    return nativeModule<typeof import('node:path')>('path')?.dirname(filePath)
        ?? (separator < 0 ? '.' : filePath.slice(0, separator) || '/');
}
