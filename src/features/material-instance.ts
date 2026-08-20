export const MATERIAL_INSTANCE_PROPERTY = 'texelsmith_material_instance';

export type MaterialAxis = 'x' | 'y' | 'z';
export type MaterialTilingMode = 'smart' | 'repeat';

export interface MaterialInstanceData {
    material_id: string;
    auto_uv: boolean;
    auto_refresh: boolean;
    cast_ao: boolean;
    receive_ao: boolean;
    brightness: number;
    contrast: number;
    hue_shift: number;
    saturation: number;
    tint_hue: number;
    tint_amount: number;
    roundness: number;
    bevel_strength: number;
    bevel_size: number;
    bevel_roundness: number;
    tiling_mode: MaterialTilingMode;
    axis: MaterialAxis;
}

export type MaterialInstanceSetting = Exclude<keyof MaterialInstanceData, 'material_id'>;

const DEFAULTS: Omit<MaterialInstanceData, 'material_id'> = {
    auto_uv: true,
    auto_refresh: true,
    cast_ao: true,
    receive_ao: true,
    brightness: 0,
    contrast: 0,
    hue_shift: 0,
    saturation: 0,
    tint_hue: 0,
    tint_amount: 0,
    roundness: 0,
    bevel_strength: 0,
    bevel_size: 1,
    bevel_roundness: 1,
    tiling_mode: 'smart',
    axis: 'y',
};

const NUMBER_LIMITS = {
    brightness: [-1, 1],
    contrast: [-1, 1],
    hue_shift: [-180, 180],
    saturation: [-1, 1],
    tint_hue: [0, 360],
    tint_amount: [0, 1],
    roundness: [-1, 1],
    bevel_strength: [0, 1],
    bevel_size: [0, 64],
    bevel_roundness: [-1, 1],
} as const;

type NumericSetting = keyof typeof NUMBER_LIMITS;

function clamp(value: number, [minimum, maximum]: readonly [number, number]): number {
    return Math.min(maximum, Math.max(minimum, value));
}

function readNumber(value: unknown, setting: NumericSetting): number {
    const fallback = DEFAULTS[setting];
    return typeof value === 'number' && Number.isFinite(value)
        ? clamp(value, NUMBER_LIMITS[setting])
        : fallback;
}

function readBoolean(value: unknown, setting: 'auto_uv' | 'auto_refresh' | 'cast_ao' | 'receive_ao'): boolean {
    return typeof value === 'boolean' ? value : DEFAULTS[setting];
}

export class MaterialInstance implements MaterialInstanceData {
    material_id: string;
    auto_uv: boolean;
    auto_refresh: boolean;
    cast_ao: boolean;
    receive_ao: boolean;
    brightness: number;
    contrast: number;
    hue_shift: number;
    saturation: number;
    tint_hue: number;
    tint_amount: number;
    roundness: number;
    bevel_strength: number;
    bevel_size: number;
    bevel_roundness: number;
    tiling_mode: MaterialTilingMode;
    axis: MaterialAxis;

    constructor(materialId: string, values: Partial<MaterialInstanceData> = {}) {
        this.material_id = materialId;
        this.auto_uv = readBoolean(values.auto_uv, 'auto_uv');
        this.auto_refresh = readBoolean(values.auto_refresh, 'auto_refresh');
        this.cast_ao = readBoolean(values.cast_ao, 'cast_ao');
        this.receive_ao = readBoolean(values.receive_ao, 'receive_ao');
        this.brightness = readNumber(values.brightness, 'brightness');
        this.contrast = readNumber(values.contrast, 'contrast');
        this.hue_shift = readNumber(values.hue_shift, 'hue_shift');
        this.saturation = readNumber(values.saturation, 'saturation');
        this.tint_hue = readNumber(values.tint_hue, 'tint_hue');
        this.tint_amount = readNumber(values.tint_amount, 'tint_amount');
        this.roundness = readNumber(values.roundness, 'roundness');
        this.bevel_strength = readNumber(values.bevel_strength, 'bevel_strength');
        this.bevel_size = readNumber(values.bevel_size, 'bevel_size');
        this.bevel_roundness = readNumber(values.bevel_roundness, 'bevel_roundness');
        this.tiling_mode = values.tiling_mode === 'repeat' ? 'repeat' : DEFAULTS.tiling_mode;
        this.axis = values.axis === 'x' || values.axis === 'z' ? values.axis : DEFAULTS.axis;
    }

    static from(value: unknown): MaterialInstance | undefined {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
        const data = value as Partial<MaterialInstanceData>;
        return typeof data.material_id === 'string' && data.material_id
            ? new MaterialInstance(data.material_id, data)
            : undefined;
    }

    toJSON(): MaterialInstanceData {
        return {
            material_id: this.material_id,
            auto_uv: this.auto_uv,
            auto_refresh: this.auto_refresh,
            cast_ao: this.cast_ao,
            receive_ao: this.receive_ao,
            brightness: this.brightness,
            contrast: this.contrast,
            hue_shift: this.hue_shift,
            saturation: this.saturation,
            tint_hue: this.tint_hue,
            tint_amount: this.tint_amount,
            roundness: this.roundness,
            bevel_strength: this.bevel_strength,
            bevel_size: this.bevel_size,
            bevel_roundness: this.bevel_roundness,
            tiling_mode: this.tiling_mode,
            axis: this.axis,
        };
    }
}

interface CubePropertyHost {
    properties?: Record<string, unknown>;
}

interface CubeDataHost {
    [MATERIAL_INSTANCE_PROPERTY]?: unknown;
    updateElement?: () => unknown;
}

export function registerMaterialInstanceProperty(): void {
    if (typeof Cube === 'undefined' || typeof Property === 'undefined') return;
    if ((Cube as unknown as CubePropertyHost).properties?.[MATERIAL_INSTANCE_PROPERTY]) return;

    new Property(Cube, 'object', MATERIAL_INSTANCE_PROPERTY, {
        default: null,
        copy_value: true,
        export: true,
        description: 'TexelSmith material settings for this cube',
    });
}

export function getMaterialInstance(cube: Cube): MaterialInstance | undefined {
    return MaterialInstance.from((cube as unknown as CubeDataHost)[MATERIAL_INSTANCE_PROPERTY]);
}

export function setMaterialInstance(cube: Cube, instance: MaterialInstance | null): void {
    const host = cube as unknown as CubeDataHost;
    const value = instance?.toJSON() ?? null;
    const vue = (globalThis as typeof globalThis & {
        Vue?: { set(target: object, key: string, value: unknown): void };
    }).Vue;

    if (vue?.set) vue.set(host, MATERIAL_INSTANCE_PROPERTY, value);
    else host[MATERIAL_INSTANCE_PROPERTY] = value;
    host.updateElement?.();
}

export function assignMaterialInstance(cube: Cube, materialId: string): MaterialInstance {
    const instance = getMaterialInstance(cube) ?? new MaterialInstance(materialId);
    instance.material_id = materialId;
    setMaterialInstance(cube, instance);
    return instance;
}
