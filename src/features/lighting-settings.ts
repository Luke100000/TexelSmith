import {clamp, loadPluginState, observable, savePluginState} from './plugin-state';

const STATE_KEY = 'texelsmith_lighting_settings';

export interface LightingSettings {
    bevelLightX: number;
    bevelLightY: number;
    bevelLightZ: number;
}

interface StoredLightingSettings {
    bevel_light_x?: unknown;
    bevel_light_y?: unknown;
    bevel_light_z?: unknown;
}

export const DEFAULT_LIGHTING_SETTINGS: LightingSettings = {
    bevelLightX: -0.6,
    bevelLightY: 0.8,
    bevelLightZ: 0.4,
};

let settings: LightingSettings | undefined;

export function getLightingSettings(): LightingSettings {
    if (settings) return settings;
    const stored = loadPluginState<StoredLightingSettings>(STATE_KEY);
    settings = observable({
        bevelLightX: clamp(stored?.bevel_light_x, DEFAULT_LIGHTING_SETTINGS.bevelLightX, -1, 1),
        bevelLightY: clamp(stored?.bevel_light_y, DEFAULT_LIGHTING_SETTINGS.bevelLightY, -1, 1),
        bevelLightZ: clamp(stored?.bevel_light_z, DEFAULT_LIGHTING_SETTINGS.bevelLightZ, -1, 1),
    });
    return settings;
}

export function saveLightingSettings(value: LightingSettings): void {
    savePluginState(STATE_KEY, {
        bevel_light_x: value.bevelLightX,
        bevel_light_y: value.bevelLightY,
        bevel_light_z: value.bevelLightZ,
    });
}

export function getBevelLightVector(): [number, number, number] {
    const current = getLightingSettings();
    return normalize([current.bevelLightX, current.bevelLightY, current.bevelLightZ])
        ?? normalize([
            DEFAULT_LIGHTING_SETTINGS.bevelLightX,
            DEFAULT_LIGHTING_SETTINGS.bevelLightY,
            DEFAULT_LIGHTING_SETTINGS.bevelLightZ,
        ])
        ?? [0, 1, 0];
}

function normalize(vector: readonly [number, number, number]): [number, number, number] | undefined {
    const length = Math.hypot(...vector);
    return length === 0 ? undefined : [vector[0] / length, vector[1] / length, vector[2] / length];
}
