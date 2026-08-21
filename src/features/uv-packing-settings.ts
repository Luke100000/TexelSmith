import {loadPluginState, observable, savePluginState} from './plugin-state';

const STATE_KEY = 'texelsmith_uv_packing_settings';

export interface UVPackingSettings {
    preferConnectedUVs: boolean;
}

interface StoredUVPackingSettings {
    prefer_connected_uvs?: unknown;
}

let settings: UVPackingSettings | undefined;

export function getUVPackingSettings(): UVPackingSettings {
    if (settings) return settings;
    const stored = loadPluginState<StoredUVPackingSettings>(STATE_KEY);
    settings = observable({
        preferConnectedUVs: stored?.prefer_connected_uvs !== false,
    });
    return settings;
}

export function saveUVPackingSettings(value: UVPackingSettings): void {
    savePluginState(STATE_KEY, {prefer_connected_uvs: value.preferConnectedUVs});
}
