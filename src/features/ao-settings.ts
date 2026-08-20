import {clamp, loadPluginState, observable, savePluginState} from './plugin-state';

const STATE_KEY = 'texelsmith_ao_settings';

export interface AOSettings {
    rayCount: number;
    exponent: number;
    strength: number;
}

interface StoredAOSettings {
    ray_count?: unknown;
    exponent?: unknown;
    strength?: unknown;
}

export const DEFAULT_AO_SETTINGS: AOSettings = {
    rayCount: 16,
    exponent: 0.75,
    strength: 1.25,
};

let settings: AOSettings | undefined;

export function getAOSettings(): AOSettings {
    if (settings) return settings;
    const stored = loadPluginState<StoredAOSettings>(STATE_KEY);
    settings = observable({
        rayCount: Math.round(clamp(stored?.ray_count, DEFAULT_AO_SETTINGS.rayCount, 4, 64)),
        exponent: clamp(stored?.exponent, DEFAULT_AO_SETTINGS.exponent, 0.25, 4),
        strength: clamp(stored?.strength, DEFAULT_AO_SETTINGS.strength, 0, 2),
    });
    return settings;
}

export function saveAOSettings(value: AOSettings): void {
    savePluginState(STATE_KEY, {
        ray_count: value.rayCount,
        exponent: value.exponent,
        strength: value.strength,
    });
}
