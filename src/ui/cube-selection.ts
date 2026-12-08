import {type CubeSetting, getCubeSettings, setCubeSettings} from '../features/cube-settings';

/** Reactive state shared by every TexelSmith panel. */
export interface SelectionState {
    selectionCount: number;
    /** Bumped whenever cube settings change so computed panel values re-read them. */
    materialRevision: number;
    /** True while a paint or bake runs; refreshes wait for it. */
    isPainting: boolean;
}

export function getSelectedCubes(): Cube[] {
    return typeof Cube === 'undefined' ? [] : [...Cube.selected];
}

export function getModelCubes(): Cube[] {
    if (typeof Cube === 'undefined') return [];
    const allCubes = (Cube as unknown as { all?: Cube[] }).all;
    return allCubes && allCubes.length > 0 ? [...allCubes] : getSelectedCubes();
}

export function updateSelectedCubeSetting(state: SelectionState, setting: CubeSetting, value: boolean): boolean {
    const cubes = getSelectedCubes();
    cubes.forEach((cube) => {
        const settings = getCubeSettings(cube);
        settings[setting] = value;
        setCubeSettings(cube, settings);
    });
    if (cubes.length > 0) state.materialRevision += 1;
    return cubes.length > 0;
}

export function showError(prefix: string, error: unknown): void {
    if (typeof Blockbench === 'undefined') return;
    Blockbench.showQuickMessage(`${prefix}: ${error instanceof Error ? error.message : error}`, 3_500);
}
