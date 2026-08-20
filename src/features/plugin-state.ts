declare const StateMemory: {
    init(key: string, type: 'object'): void;
    set(key: string, value: unknown): void;
    save(key: string): void;
    get(key: string): unknown;
};

export function loadPluginState<T extends object>(key: string): Partial<T> | undefined {
    if (typeof StateMemory !== 'undefined') {
        try {
            StateMemory.init(key, 'object');
            const value = StateMemory.get(key);
            return isObject(value) ? value as Partial<T> : undefined;
        } catch {
            return undefined;
        }
    }

    try {
        const value = typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
        const parsed: unknown = value ? JSON.parse(value) : undefined;
        return isObject(parsed) ? parsed as Partial<T> : undefined;
    } catch {
        return undefined;
    }
}

export function savePluginState(key: string, value: object): void {
    if (typeof StateMemory !== 'undefined') {
        try {
            StateMemory.set(key, value);
            StateMemory.save(key);
            return;
        } catch {
            return;
        }
    }

    try {
        globalThis.localStorage?.setItem(key, JSON.stringify(value));
    } catch {
        // Storage is optional in restricted browser contexts.
    }
}

export function observable<T>(value: T): T {
    const vue = (globalThis as typeof globalThis & { Vue?: { observable<U>(state: U): U } }).Vue;
    return vue?.observable(value) ?? value;
}

export function clamp(value: unknown, fallback: number, minimum: number, maximum: number): number {
    return typeof value === 'number' && Number.isFinite(value)
        ? Math.min(maximum, Math.max(minimum, value))
        : fallback;
}

function isObject(value: unknown): value is object {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
