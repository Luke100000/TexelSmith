import type {Component as VueComponent, VueConstructor} from 'vue';

import {getMaterialLibraryPath, Material, openMaterialLibrary, scanMaterialLibrary,} from '../features/material';
import {importMinecraftBlockTextures} from '../features/minecraft-import';
import {
  assignMaterialInstance,
  type CubeSetting,
  CubeSettings,
  getCubeSettings,
  getMaterialInstance,
  type MaterialAxis,
  MaterialInstance,
  type MaterialInstanceSetting,
  type MaterialTilingMode,
  registerCubeSettingsProperty,
  setCubeSettings,
  setMaterialInstance,
} from '../features/cube-settings';
import {paintCubesWithMaterial, refreshMaterialInstances} from '../features/materialize';
import {refreshAutoUVs} from '../features/auto-uv';
import {bakeCubeAmbientOcclusion} from '../features/ambient-occlusion';
import {getUVPackingSettings, saveUVPackingSettings, type UVPackingSettings} from '../features/uv-packing-settings';
import {type AOSettings, getAOSettings, saveAOSettings,} from '../features/ao-settings';
import {getLightingSettings, type LightingSettings, saveLightingSettings,} from '../features/lighting-settings';
import {loadPluginState, savePluginState} from '../features/plugin-state';

const EDIT_MODE_ID = 'edit';

const MATERIAL_STATE_KEY = 'texelsmith_materials';
const MATERIAL_LIBRARY_PANEL_ID = 'texelsmith_material_library';
const MATERIAL_SETTINGS_PANEL_ID = 'texelsmith_material_settings';
const GLOBAL_SETTINGS_PANEL_ID = 'texelsmith_global_settings';

interface MaterialState {
    materials: Material[];
    selected: string;
    selectionCount: number;
    isPainting: boolean;
    isImportingMinecraftTextures: boolean;
    materialRevision: number;
}

interface StoredMaterialState {
    selected?: unknown;
}

interface MaterialLibraryViewModel {
    state: MaterialState;
    query: string;
    libraryPath: string;
    currentFolder: string;
    columns: number;
    tileSize: number;
    $refs: { materialList?: HTMLElement };
    filteredMaterials: Material[];
    folders: MaterialLibraryFolder[];
    isSearching: boolean;

    openLibrary(): void;

    importMinecraftTextures(): Promise<void>;

    reloadLibrary(): void;

    selectMaterial(material: Material): void;

    openFolder(folderPath: string): void;

    openParentFolder(): void;

    updateGrid(element?: HTMLElement): void;
}

interface MaterialLibraryFolder {
    name: string;
    path: string;
}

interface MaterialSettingsViewModel {
    state: MaterialState;
    copiedMaterial: MaterialInstance | undefined;
    selectedSettings: CubeSettings | undefined;
    selectedInstance: MaterialInstance | undefined;
    selectedInstanceMaterial: Material | undefined;

    copyMaterial(): void;

    pasteMaterial(): Promise<void>;

    refreshSelectedCubes(): Promise<void>;

    setCubeSetting(setting: CubeSetting, value: boolean): void;

    setNumberSetting(setting: MaterialInstanceSetting, value: string | number): void;

    setAxis(value: string): void;

    setTilingMode(value: string): void;

    removeMaterial(): void;
}

interface GlobalSettingsViewModel {
    settings: AOSettings;
    lighting: LightingSettings;
    uvPackingSettings: UVPackingSettings;

    setRayCount(value: string | number): void;

    setExponent(value: string | number): void;

    setStrength(value: string | number): void;

    setBevelLight(axis: string, value: string | number): void;

    setPreferConnectedUVs(value: boolean): void;
}

interface Disposable {
    delete(): void;
}

interface MaterialSettingsPanel {
    isVisible?(): boolean;
}

interface HighlightableCubePreviewController {
    updateHighlight?: (element: Cube, hoverCube?: Cube | null, forceOff?: boolean) => void;
}

const MATERIALIZE_STYLES = `
.texelsmith-material-panel {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 10px;
  height: 100%;
  min-height: 0;
  padding: 10px;
}

.texelsmith-material-settings-panel {
  overflow-x: hidden;
  overflow-y: auto;
}

.texelsmith-material-heading {
  color: var(--color-light);
  font-size: 13px;
  font-weight: 600;
}

.texelsmith-material-search {
  align-items: center;
  display: flex;
  gap: 6px;
}

.texelsmith-material-search .material-icons {
  color: var(--color-subtle);
  font-size: 18px;
}

.texelsmith-material-search input {
  background: var(--color-back);
  border: 1px solid var(--color-border);
  border-radius: 3px;
  box-sizing: border-box;
  color: var(--color-light);
  min-width: 0;
  padding: 6px 8px;
  width: 100%;
}

.texelsmith-button {
  align-items: center;
  background: var(--color-button);
  border: 1px solid var(--color-border);
  border-radius: 3px;
  box-sizing: border-box;
  color: var(--color-light);
  cursor: pointer;
  display: flex;
  font: inherit;
  justify-content: center;
  padding: 8px 10px;
}

.texelsmith-button:hover {
  border-color: var(--color-accent);
}

.texelsmith-button:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}

.texelsmith-button--primary,
.texelsmith-button.selected {
  background: var(--color-accent);
  border-color: var(--color-accent);
}

.texelsmith-button--icon {
  flex: 0 0 30px;
  height: 30px;
  padding: 4px;
  width: 30px;
}

.texelsmith-button--compact {
  background: var(--color-back);
  min-width: 30px;
  padding: 4px 6px;
}

.texelsmith-material-list {
  align-content: start;
  align-items: start;
  display: grid;
  flex: 1 1 auto;
  gap: 6px;
  justify-content: start;
  grid-auto-rows: var(--texelsmith-material-tile-size);
  grid-template-columns: repeat(auto-fill, var(--texelsmith-material-tile-size));
  --texelsmith-material-tile-size: 80px;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
}

.texelsmith-material-library-navigation {
  align-items: center;
  color: var(--color-subtle);
  display: flex;
  font-size: 12px;
  gap: 6px;
  min-height: 22px;
}

.texelsmith-material-library-navigation button {
  align-items: center;
  background: transparent;
  border: 0;
  color: var(--color-light);
  cursor: pointer;
  display: flex;
  font: inherit;
  gap: 2px;
  padding: 2px;
}

.texelsmith-material-library-navigation button:hover {
  color: var(--color-accent);
}

.texelsmith-material-library-navigation .material-icons {
  font-size: 16px;
}

.texelsmith-material-entry {
  align-self: start;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 3px;
  box-sizing: border-box;
  cursor: pointer;
  display: block;
  height: 100% !important;
  line-height: 0;
  min-height: 100% !important;
  min-width: 0;
  max-height: none;
  max-width: none;
  overflow: hidden;
  padding: 0 !important;
  position: relative;
  width: 100%;
}

.texelsmith-material-entry:hover,
.texelsmith-material-entry.selected {
  background: var(--color-button);
  border-color: var(--color-accent);
}

.texelsmith-material-folder {
  align-items: center;
  color: var(--color-light);
  display: flex;
  flex-direction: column;
  font-size: 12px;
  gap: 5px;
  justify-content: center;
  line-height: 1.2;
  padding: 6px !important;
}

.texelsmith-material-folder .material-icons {
  color: var(--color-accent);
  font-size: 30px;
}

.texelsmith-material-folder-label {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.texelsmith-material-swatch {
  border: 1px solid var(--color-border);
  border-radius: 3px;
  flex: 0 0 auto;
  height: 38px;
  width: 38px;
}

.texelsmith-material-thumbnail {
  border: 1px solid var(--color-border);
  border-radius: 3px;
  display: block;
  image-rendering: pixelated;
  object-fit: cover;
}

.texelsmith-material-entry .texelsmith-material-thumbnail {
  height: 100%;
  inset: 0;
  position: absolute;
  width: 100%;
}

.texelsmith-material-value {
  font-family: var(--font-monospace);
  font-size: 12px;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}

.texelsmith-material-empty,
.texelsmith-material-help {
  color: var(--color-subtle);
  font-size: 12px;
  line-height: 1.4;
}

.texelsmith-material-empty {
  grid-column: 1 / -1;
}

.texelsmith-material-preview {
  align-items: center;
  border-bottom: 1px solid var(--color-border);
  display: flex;
  gap: 10px;
  padding-bottom: 12px;
}

.texelsmith-material-preview .texelsmith-material-swatch {
  flex-basis: 34px;
  height: 34px;
  width: 34px;
}

.texelsmith-material-preview .texelsmith-material-thumbnail {
  height: 34px;
  width: 34px;
}

.texelsmith-material-preview-value {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  gap: 3px;
  min-width: 0;
}

.texelsmith-material-preview-actions {
  display: flex;
  flex: 0 0 auto;
  gap: 4px;
}

.texelsmith-material-preview-actions .texelsmith-button--icon {
  flex-basis: 28px;
  height: 28px;
  padding: 0;
  width: 28px;
}

.texelsmith-material-preview-actions .material-icons {
  font-size: 17px;
}

.texelsmith-material-action-row,
.texelsmith-material-toggle-row {
  display: grid;
  gap: 8px;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.texelsmith-material-action-row {
  margin-top: auto;
}

.texelsmith-material-action-row .texelsmith-button {
  width: 100%;
}

.texelsmith-material-action-row > .texelsmith-button:only-child {
  grid-column: 1 / -1;
}

.texelsmith-material-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 10px;
}

.texelsmith-material-breaker {
  border-top: 1px solid var(--color-border);
  margin: 2px 0;
}

.texelsmith-material-toggle {
  align-items: center;
  display: flex;
  gap: 7px;
  justify-content: space-between;
}

.texelsmith-material-toggle label {
  align-items: center;
  display: flex;
  gap: 7px;
}

.texelsmith-material-slider {
  align-items: center;
  display: grid;
  gap: 6px;
  grid-template-columns: minmax(70px, 1fr) minmax(90px, 1.4fr) 42px;
}

.texelsmith-material-slider input[type='range'] {
  min-width: 0;
  width: 100%;
}

.texelsmith-material-slider output {
  color: var(--color-subtle);
  font-family: var(--font-monospace);
  font-size: 11px;
  text-align: right;
}

.texelsmith-material-axis {
  align-items: center;
  display: flex;
  gap: 8px;
  justify-content: space-between;
}

.texelsmith-axis-buttons {
  display: flex;
  gap: 4px;
}

`;

function createMaterialState(): MaterialState {
    const stored = loadPluginState<StoredMaterialState>(MATERIAL_STATE_KEY);
    const materials = scanMaterialLibrary();
    const storedSelection = typeof stored?.selected === 'string' ? stored.selected : undefined;
    const selected = storedSelection && materials.some((material) => material.id === storedSelection)
        ? storedSelection
        : (materials[0]?.id ?? '');

    return {
        materials,
        selected,
        selectionCount: typeof Cube === 'undefined' ? 0 : Cube.selected.length,
        isPainting: false,
        isImportingMinecraftTextures: false,
        materialRevision: 0,
    };
}

function saveMaterialState(state: MaterialState): void {
    savePluginState(MATERIAL_STATE_KEY, {
        selected: state.selected,
    });
}

function getSelectedCubes(): Cube[] {
    return typeof Cube === 'undefined' ? [] : [...Cube.selected];
}

function getModelCubes(): Cube[] {
    if (typeof Cube === 'undefined') return [];
    const allCubes = (Cube as unknown as { all?: Cube[] }).all;
    return allCubes && allCubes.length > 0 ? [...allCubes] : getSelectedCubes();
}

function assignSelectedMaterial(state: MaterialState, material: Material): void {
    getSelectedCubes().forEach((cube) => assignMaterialInstance(cube, material.id));
    state.materialRevision += 1;
}

function updateSelectedMaterialSetting(
    state: MaterialState,
    setting: MaterialInstanceSetting,
    value: boolean | number | MaterialAxis | MaterialTilingMode,
): boolean {
    let updated = false;
    getSelectedCubes().forEach((cube) => {
        const instance = getMaterialInstance(cube);
        if (!instance) return;

        if (setting === 'axis') {
            instance.axis = value as MaterialAxis;
        } else {
            const mutableInstance = instance as unknown as Record<
                MaterialInstanceSetting,
                boolean | number | MaterialAxis | MaterialTilingMode
            >;
            mutableInstance[setting] = value;
        }
        setMaterialInstance(cube, instance);
        updated = true;
    });

    if (updated) state.materialRevision += 1;
    return updated;
}

function updateSelectedCubeSetting(
    state: MaterialState,
    setting: CubeSetting,
    value: boolean,
): boolean {
    const cubes = getSelectedCubes();
    cubes.forEach((cube) => {
        const settings = getCubeSettings(cube);
        settings[setting] = value;
        setCubeSettings(cube, settings);
    });
    if (cubes.length > 0) state.materialRevision += 1;
    return cubes.length > 0;
}

function getVueRuntime(): VueConstructor | undefined {
    return (globalThis as typeof globalThis & { Vue?: VueConstructor }).Vue;
}

function isMaterialSettingsOpen(): boolean {
    const panels = (globalThis as typeof globalThis & {
        Panels?: Record<string, MaterialSettingsPanel>;
    }).Panels;
    return panels?.[MATERIAL_SETTINGS_PANEL_ID]?.isVisible?.() ?? false;
}

function suppressSelectionHighlightInMaterialSettings(): (() => void) | undefined {
    if (typeof Cube === 'undefined') return undefined;

    const previewController = (Cube as unknown as {
        preview_controller?: HighlightableCubePreviewController;
    }).preview_controller;
    const updateHighlight = previewController?.updateHighlight;
    if (!previewController || !updateHighlight) return undefined;

    const suppressingUpdateHighlight = (
        element: Cube,
        hoverCube?: Cube | null,
        forceOff?: boolean,
    ): void => {
        updateHighlight.call(
            previewController,
            element,
            hoverCube,
            forceOff || (element.selected && isMaterialSettingsOpen()),
        );
    };
    previewController.updateHighlight = suppressingUpdateHighlight;

    return () => {
        if (previewController.updateHighlight === suppressingUpdateHighlight) {
            previewController.updateHighlight = updateHighlight;
        }
    };
}

function refreshSelectedCubeHighlights(): void {
    if (typeof Cube === 'undefined') return;

    Cube.selected.forEach((cube) => {
        cube.preview_controller?.updateHighlight?.(cube, null);
    });
}

function createReactiveState(): MaterialState {
    const state = createMaterialState();
    return getVueRuntime()?.observable(state) ?? state;
}

function getMaterialFolders(
    materials: readonly Material[],
    parentFolder: string,
): MaterialLibraryFolder[] {
    const prefix = parentFolder ? `${parentFolder}/` : '';
    const folders = new Map<string, MaterialLibraryFolder>();

    materials.forEach((material) => {
        if (!material.folderPath.startsWith(prefix)) return;

        const remainingPath = material.folderPath.slice(prefix.length);
        const name = remainingPath.split('/', 1)[0];
        if (!name) return;

        const path = parentFolder ? `${parentFolder}/${name}` : name;
        folders.set(path, {name, path});
    });

    return [...folders.values()].sort((left, right) =>
        left.name.localeCompare(right.name, undefined, {sensitivity: 'base'}),
    );
}

function hasMaterialFolder(materials: readonly Material[], folderPath: string): boolean {
    return materials.some(
        (material) => material.folderPath === folderPath || material.folderPath.startsWith(`${folderPath}/`),
    );
}

function createMaterialLibraryComponent(
    state: MaterialState,
    requestMaterialRefresh: () => void,
    requestAORefresh: () => void,
): VueComponent {
    let resizeObserver: ResizeObserver | undefined;

    const component = {
        data: () => ({
            state,
            query: '',
            libraryPath: getMaterialLibraryPath() ?? 'Blockbench user data',
            currentFolder: '',
            columns: 3,
            tileSize: 80,
        }),
        computed: {
            isSearching(this: MaterialLibraryViewModel): boolean {
                return this.query.trim().length > 0;
            },
            folders(this: MaterialLibraryViewModel): MaterialLibraryFolder[] {
                return this.isSearching ? [] : getMaterialFolders(this.state.materials, this.currentFolder);
            },
            filteredMaterials(this: MaterialLibraryViewModel): Material[] {
                const query = this.query.trim().toUpperCase();
                if (query) {
                    return this.state.materials.filter((material) => material.name.toUpperCase().includes(query));
                }
                return this.state.materials.filter((material) => material.folderPath === this.currentFolder);
            },
        },
        methods: {
            openLibrary(this: MaterialLibraryViewModel): void {
                if (openMaterialLibrary()) return;
                if (typeof Blockbench !== 'undefined') {
                    Blockbench.showQuickMessage(
                        'Could not open the material library on this Blockbench installation.',
                        3_500,
                    );
                }
            },
            async importMinecraftTextures(this: MaterialLibraryViewModel): Promise<void> {
                if (this.state.isImportingMinecraftTextures) return;

                this.state.isImportingMinecraftTextures = true;
                try {
                    const result = await importMinecraftBlockTextures(getMaterialLibraryPath());
                    if (result.status === 'imported') {
                        this.reloadLibrary();
                        if (typeof Blockbench !== 'undefined') {
                            Blockbench.showQuickMessage(
                                `Imported ${result.imported} opaque 16×16 block texture${result.imported === 1 ? '' : 's'} from Minecraft ${result.version}.`,
                                3_500,
                            );
                        }
                        return;
                    }

                    if (typeof Blockbench === 'undefined') return;
                    const message = result.status === 'minecraft_not_found'
                        ? 'No release Minecraft installation was found.'
                        : result.status === 'library_not_found'
                            ? 'Could not find the TexelSmith material library.'
                            : result.status === 'unsupported'
                                ? 'Minecraft texture import is available only in Blockbench desktop.'
                                : `Could not import Minecraft textures: ${result.message}`;
                    Blockbench.showQuickMessage(message, 3_500);
                } finally {
                    this.state.isImportingMinecraftTextures = false;
                }
            },
            reloadLibrary(this: MaterialLibraryViewModel): void {
                const materials = scanMaterialLibrary();
                this.state.materials.splice(0, this.state.materials.length, ...materials);
                if (!materials.some((material) => material.id === this.state.selected)) {
                    this.state.selected = materials[0]?.id ?? '';
                    saveMaterialState(this.state);
                }
                if (this.currentFolder && !hasMaterialFolder(materials, this.currentFolder)) {
                    this.currentFolder = '';
                }
                this.state.materialRevision += 1;
            },
            selectMaterial(this: MaterialLibraryViewModel, material: Material): void {
                state.selected = material.id;
                assignSelectedMaterial(state, material);
                saveMaterialState(state);
                requestMaterialRefresh();
                requestAORefresh();
            },
            openFolder(this: MaterialLibraryViewModel, folderPath: string): void {
                this.currentFolder = folderPath;
            },
            openParentFolder(this: MaterialLibraryViewModel): void {
                const separatorIndex = this.currentFolder.lastIndexOf('/');
                this.currentFolder = separatorIndex >= 0 ? this.currentFolder.slice(0, separatorIndex) : '';
            },
            updateGrid(this: MaterialLibraryViewModel, element?: HTMLElement): void {
                const list = element ?? this.$refs.materialList;
                if (!list || list.clientWidth <= 0) return;

                const targetWidth = 80;
                const gap = 6;
                const columns = Math.max(1, Math.ceil((list.clientWidth + gap) / (targetWidth + gap)));
                const tileSize = Math.floor((list.clientWidth - gap * (columns - 1)) / columns);
                this.columns = columns;
                this.tileSize = Math.max(1, tileSize);
            },
        },
        mounted(this: MaterialLibraryViewModel): void {
            const list = this.$refs.materialList;
            if (!list) return;

            this.updateGrid(list);
            if (typeof ResizeObserver !== 'undefined') {
                resizeObserver = new ResizeObserver(() => this.updateGrid());
                resizeObserver.observe(list);
            }
        },
        beforeDestroy(): void {
            resizeObserver?.disconnect();
            resizeObserver = undefined;
        },
        template: `
      <div class="texelsmith-material-panel">
        <div class="texelsmith-material-heading">Material Library</div>
        <div class="texelsmith-material-search">
          <i class="material-icons">search</i>
          <input
            v-model="query"
            type="search"
            placeholder="Search materials"
            aria-label="Search materials"
            @keydown.stop
            @keypress.stop
            @keyup.stop
          >
          <button
            class="texelsmith-button texelsmith-button--icon"
            type="button"
            :disabled="state.isImportingMinecraftTextures"
            title="Import opaque 16×16 Minecraft block textures"
            aria-label="Import opaque 16×16 Minecraft block textures"
            @click="importMinecraftTextures"
          >
            <i class="material-icons">terrain</i>
          </button>
          <button
            class="texelsmith-button texelsmith-button--icon"
            type="button"
            title="Reload library"
            aria-label="Reload library"
            @click="reloadLibrary"
          >
            <i class="material-icons">refresh</i>
          </button>
          <button
            class="texelsmith-button texelsmith-button--icon"
            type="button"
            title="Open library"
            aria-label="Open library"
            @click="openLibrary"
          >
            <i class="material-icons">folder_open</i>
          </button>
        </div>
        <div
          v-if="currentFolder || isSearching"
          class="texelsmith-material-library-navigation"
        >
          <button
            v-if="currentFolder && !isSearching"
            type="button"
            title="Up one folder"
            aria-label="Up one folder"
            @click="openParentFolder"
          >
            <i class="material-icons">arrow_upward</i>
            Up
          </button>
          <span v-if="isSearching">Search results</span>
          <span v-else>{{ currentFolder }}</span>
        </div>
        <div
          ref="materialList"
          class="texelsmith-material-list"
          :style="{gridTemplateColumns: 'repeat(' + columns + ', minmax(0, 1fr))', gridAutoRows: tileSize + 'px'}"
        >
          <button
            v-for="folder in folders"
            :key="folder.path"
            class="texelsmith-material-entry texelsmith-material-folder"
            :aria-label="'Open folder ' + folder.name"
            :title="folder.name"
            type="button"
            @click="openFolder(folder.path)"
          >
            <i class="material-icons">folder</i>
            <span class="texelsmith-material-folder-label">{{ folder.name }}</span>
          </button>
          <button
            v-for="material in filteredMaterials"
            :key="material.id"
            class="texelsmith-material-entry"
            :class="{selected: state.selected === material.id}"
            :aria-label="material.name"
            :title="material.name"
            type="button"
            @click="selectMaterial(material)"
          >
            <img class="texelsmith-material-thumbnail" :src="material.getPreviewSource()" :alt="material.name">
          </button>
          <div v-if="folders.length === 0 && filteredMaterials.length === 0" class="texelsmith-material-empty">
            No material textures found in {{ libraryPath }}.
          </div>
        </div>
      </div>
    `,
    };

    return component as VueComponent;
}

function createMaterialSettingsComponent(
    state: MaterialState,
    requestMaterialRefresh: () => void,
    requestAutoUVRefresh: () => void,
    requestAORefresh: () => void,
): VueComponent {
    const component = {
        data: () => ({
            state,
            copiedMaterial: undefined as MaterialInstance | undefined,
        }),
        computed: {
            selectedSettings(this: MaterialSettingsViewModel): CubeSettings | undefined {
                this.state.materialRevision;
                const [cube] = getSelectedCubes();
                return cube ? getCubeSettings(cube) : undefined;
            },
            selectedInstance(this: MaterialSettingsViewModel): MaterialInstance | undefined {
                return this.selectedSettings?.material ?? undefined;
            },
            selectedInstanceMaterial(this: MaterialSettingsViewModel): Material | undefined {
                const instance = this.selectedInstance;
                return instance
                    ? this.state.materials.find((material) => material.id === instance.material_id)
                    : undefined;
            },
        },
        methods: {
            copyMaterial(this: MaterialSettingsViewModel): void {
                const [cube] = getSelectedCubes();
                const instance = cube ? getMaterialInstance(cube) : undefined;
                if (!instance) return;

                this.copiedMaterial = new MaterialInstance(instance.material_id, instance.toJSON());
                if (typeof Blockbench !== 'undefined') {
                    const material = this.state.materials.find((candidate) => candidate.id === instance.material_id);
                    Blockbench.showQuickMessage(
                        material ? `Copied ${material.name} material settings` : 'Copied material settings',
                        2_000,
                    );
                }
            },
            async pasteMaterial(this: MaterialSettingsViewModel): Promise<void> {
                const copiedMaterial = this.copiedMaterial;
                const cubes = getSelectedCubes();
                if (!copiedMaterial || cubes.length === 0 || this.state.isPainting) return;

                const material = this.state.materials.find(
                    (candidate) => candidate.id === copiedMaterial.material_id,
                );
                if (!material) {
                    if (typeof Blockbench !== 'undefined') {
                        Blockbench.showQuickMessage('The copied material is no longer in the library.', 3_500);
                    }
                    return;
                }

                this.state.isPainting = true;
                try {
                    const materialData = copiedMaterial.toJSON();
                    cubes.forEach((cube) => {
                        setMaterialInstance(
                            cube,
                            new MaterialInstance(materialData.material_id, materialData),
                        );
                    });
                    this.state.materialRevision += 1;
                    const paintedCount = await paintCubesWithMaterial(cubes, material);
                    bakeCubeAmbientOcclusion(getModelCubes());

                    if (typeof Blockbench === 'undefined') return;
                    if (paintedCount > 0) {
                        Blockbench.showQuickMessage(
                            `Pasted ${material.name} material settings to ${paintedCount} cube${paintedCount === 1 ? '' : 's'}`,
                            2_000,
                        );
                    } else {
                        Blockbench.showQuickMessage('Selected cubes have no assigned texture.', 2_500);
                    }
                } catch (error) {
                    if (typeof Blockbench !== 'undefined') {
                        Blockbench.showQuickMessage(
                            `Could not paste material ${material.name}: ${error instanceof Error ? error.message : error}`,
                            3_500,
                        );
                    }
                } finally {
                    this.state.isPainting = false;
                }
            },
            async refreshSelectedCubes(this: MaterialSettingsViewModel): Promise<void> {
                const cubes = getSelectedCubes();
                if (cubes.length === 0 || this.state.isPainting) return;

                this.state.isPainting = true;
                try {
                    const paintedCount = await refreshMaterialInstances(cubes, this.state.materials, true);
                    bakeCubeAmbientOcclusion(getModelCubes());
                    if (typeof Blockbench !== 'undefined') {
                        Blockbench.showQuickMessage(
                            paintedCount > 0
                                ? `Refreshed ${paintedCount} materialized cube${paintedCount === 1 ? '' : 's'} and ambient occlusion`
                                : 'Refreshed ambient occlusion',
                            2_500,
                        );
                    }
                } catch (error) {
                    if (typeof Blockbench !== 'undefined') {
                        Blockbench.showQuickMessage(
                            `Could not refresh: ${error instanceof Error ? error.message : error}`,
                            3_500,
                        );
                    }
                } finally {
                    this.state.isPainting = false;
                }
            },
            setCubeSetting(
                this: MaterialSettingsViewModel,
                setting: CubeSetting,
                value: boolean,
            ): void {
                if (!updateSelectedCubeSetting(this.state, setting, value)) return;
                if (setting === 'auto_uv') {
                    requestAutoUVRefresh();
                } else if (setting === 'cast_ao' || setting === 'receive_ao') {
                    requestAORefresh();
                } else {
                    requestMaterialRefresh();
                }
            },
            setNumberSetting(
                this: MaterialSettingsViewModel,
                setting: MaterialInstanceSetting,
                value: string | number,
            ): void {
                const numericValue = typeof value === 'number' ? value : Number(value);
                if (!Number.isFinite(numericValue)) return;
                if (!updateSelectedMaterialSetting(this.state, setting, numericValue)) return;
                requestMaterialRefresh();
            },
            setAxis(this: MaterialSettingsViewModel, value: string): void {
                if (value !== 'x' && value !== 'y' && value !== 'z') return;
                if (!updateSelectedMaterialSetting(this.state, 'axis', value)) return;
                requestMaterialRefresh();
            },
            setTilingMode(this: MaterialSettingsViewModel, value: string): void {
                if (value !== 'smart' && value !== 'repeat') return;
                if (!updateSelectedMaterialSetting(this.state, 'tiling_mode', value as MaterialTilingMode)) {
                    return;
                }
                requestMaterialRefresh();
            },
            removeMaterial(this: MaterialSettingsViewModel): void {
                const cubes = getSelectedCubes();
                if (cubes.length === 0) return;
                cubes.forEach((cube) => setMaterialInstance(cube, null));
                this.state.materialRevision += 1;
            },
        },
        template: `
      <div class="texelsmith-material-panel texelsmith-material-settings-panel">
        <div class="texelsmith-material-heading">Cube Settings</div>
        <div class="texelsmith-material-preview">
          <img
            v-if="selectedInstanceMaterial"
            class="texelsmith-material-thumbnail"
            :src="selectedInstanceMaterial.getPreviewSource()"
            :alt="selectedInstanceMaterial.name"
          >
          <div class="texelsmith-material-preview-value">
            <span class="texelsmith-material-value" v-if="selectedInstanceMaterial">
              {{ selectedInstanceMaterial.name }}
            </span>
            <span class="texelsmith-material-help" v-else>
              {{ state.selectionCount > 0 ? 'No material is applied to the selected cube.' : 'Select a cube to apply this material.' }}
            </span>
          </div>
          <div class="texelsmith-material-preview-actions">
            <button
              class="texelsmith-button texelsmith-button--icon"
              type="button"
              title="Copy material"
              aria-label="Copy material"
              :disabled="!selectedInstance || state.selectionCount === 0"
              @click="copyMaterial"
            >
              <i class="material-icons">content_copy</i>
            </button>
            <button
              class="texelsmith-button texelsmith-button--icon"
              type="button"
              :title="state.isPainting ? 'Pasting material' : 'Paste material'"
              aria-label="Paste material"
              :disabled="!copiedMaterial || state.selectionCount === 0 || state.isPainting"
              @click="pasteMaterial"
            >
              <i class="material-icons">content_paste</i>
            </button>
          </div>
        </div>
        <div class="texelsmith-material-section" v-if="selectedSettings">
          <div class="texelsmith-material-help">Automation and ambient occlusion</div>
          <div class="texelsmith-material-toggle-row">
            <div class="texelsmith-material-toggle">
              <label>
                <input
                  type="checkbox"
                  :checked="selectedSettings.auto_uv"
                  @change="setCubeSetting('auto_uv', $event.target.checked)"
                >
                Auto UV
              </label>
            </div>
            <div class="texelsmith-material-toggle">
              <label>
                <input
                  type="checkbox"
                  :checked="selectedSettings.auto_refresh"
                  @change="setCubeSetting('auto_refresh', $event.target.checked)"
                >
                Auto refresh
              </label>
            </div>
          </div>
          <div class="texelsmith-material-toggle-row">
            <div class="texelsmith-material-toggle">
              <label>
                <input
                  type="checkbox"
                  :checked="selectedSettings.cast_ao"
                  @change="setCubeSetting('cast_ao', $event.target.checked)"
                >
                Cast AO
              </label>
            </div>
            <div class="texelsmith-material-toggle">
              <label>
                <input
                  type="checkbox"
                  :checked="selectedSettings.receive_ao"
                  @change="setCubeSetting('receive_ao', $event.target.checked)"
                >
                Receive AO
              </label>
            </div>
          </div>
        </div>
        <div class="texelsmith-material-section" v-if="selectedInstance">
          <div class="texelsmith-material-axis">
            <label>Tiling mode</label>
            <div class="texelsmith-axis-buttons" role="group" aria-label="Tiling mode">
              <button
                type="button"
                class="texelsmith-button texelsmith-button--compact"
                :class="{ selected: selectedInstance.tiling_mode === 'smart' }"
                @click="setTilingMode('smart')"
              >
                Smart
              </button>
              <button
                type="button"
                class="texelsmith-button texelsmith-button--compact"
                :class="{ selected: selectedInstance.tiling_mode === 'repeat' }"
                @click="setTilingMode('repeat')"
              >
                Repeat
              </button>
            </div>
          </div>
          <div class="texelsmith-material-axis">
            <label>Top axis</label>
            <div class="texelsmith-axis-buttons" role="group" aria-label="Top axis">
              <button
                type="button"
                class="texelsmith-button texelsmith-button--compact"
                :class="{ selected: selectedInstance.axis === 'x' }"
                @click="setAxis('x')"
              >
                X
              </button>
              <button
                type="button"
                class="texelsmith-button texelsmith-button--compact"
                :class="{ selected: selectedInstance.axis === 'y' }"
                @click="setAxis('y')"
              >
                Y
              </button>
              <button
                type="button"
                class="texelsmith-button texelsmith-button--compact"
                :class="{ selected: selectedInstance.axis === 'z' }"
                @click="setAxis('z')"
              >
                Z
              </button>
            </div>
          </div>
        </div>
        <div class="texelsmith-material-breaker"></div>
        <div class="texelsmith-material-section" v-if="selectedInstance">
          <div class="texelsmith-material-slider">
            <label for="texelsmith-brightness">Brightness</label>
            <input
              id="texelsmith-brightness"
              type="range"
              min="-1"
              max="1"
              step="0.01"
              :value="selectedInstance.brightness"
              @input="setNumberSetting('brightness', $event.target.value)"
            >
            <output>{{ Number(selectedInstance.brightness).toFixed(2) }}</output>
          </div>
          <div class="texelsmith-material-slider">
            <label for="texelsmith-contrast">Contrast</label>
            <input
              id="texelsmith-contrast"
              type="range"
              min="-1"
              max="1"
              step="0.01"
              :value="selectedInstance.contrast"
              @input="setNumberSetting('contrast', $event.target.value)"
            >
            <output>{{ Number(selectedInstance.contrast).toFixed(2) }}</output>
          </div>
          <div class="texelsmith-material-slider">
            <label for="texelsmith-roundness">Roundness</label>
            <input
              id="texelsmith-roundness"
              type="range"
              min="-1"
              max="1"
              step="0.01"
              :value="selectedInstance.roundness"
              @input="setNumberSetting('roundness', $event.target.value)"
            >
            <output>{{ Number(selectedInstance.roundness).toFixed(2) }}</output>
          </div>
          <div class="texelsmith-material-slider">
            <label for="texelsmith-hue-shift">Hue shift</label>
            <input
              id="texelsmith-hue-shift"
              type="range"
              min="-180"
              max="180"
              step="1"
              :value="selectedInstance.hue_shift"
              @input="setNumberSetting('hue_shift', $event.target.value)"
            >
            <output>{{ Math.round(selectedInstance.hue_shift) }}°</output>
          </div>
          <div class="texelsmith-material-slider">
            <label for="texelsmith-saturation">Saturation</label>
            <input
              id="texelsmith-saturation"
              type="range"
              min="-1"
              max="1"
              step="0.01"
              :value="selectedInstance.saturation"
              @input="setNumberSetting('saturation', $event.target.value)"
            >
            <output>{{ Number(selectedInstance.saturation).toFixed(2) }}</output>
          </div>
          <div class="texelsmith-material-slider">
            <label for="texelsmith-tint-hue">Tint hue</label>
            <input
              id="texelsmith-tint-hue"
              type="range"
              min="0"
              max="360"
              step="1"
              :value="selectedInstance.tint_hue"
              @input="setNumberSetting('tint_hue', $event.target.value)"
            >
            <output>{{ Math.round(selectedInstance.tint_hue) }}°</output>
          </div>
          <div class="texelsmith-material-slider">
            <label for="texelsmith-tint-amount">Tint</label>
            <input
              id="texelsmith-tint-amount"
              type="range"
              min="0"
              max="1"
              step="0.01"
              :value="selectedInstance.tint_amount"
              @input="setNumberSetting('tint_amount', $event.target.value)"
            >
            <output>{{ Math.round(Number(selectedInstance.tint_amount) * 100) }}%</output>
          </div>
          <div class="texelsmith-material-breaker"></div>
          <div class="texelsmith-material-slider">
            <label for="texelsmith-bevel-strength">Bevel strength</label>
            <input
              id="texelsmith-bevel-strength"
              type="range"
              min="0"
              max="1"
              step="0.01"
              :value="selectedInstance.bevel_strength"
              @input="setNumberSetting('bevel_strength', $event.target.value)"
            >
            <output>{{ Math.round(Number(selectedInstance.bevel_strength) * 100) }}%</output>
          </div>
          <div class="texelsmith-material-slider">
            <label for="texelsmith-bevel-size">Bevel size</label>
            <input
              id="texelsmith-bevel-size"
              type="range"
              min="1"
              max="16"
              step="0.05"
              :value="selectedInstance.bevel_size"
              @input="setNumberSetting('bevel_size', $event.target.value)"
            >
            <output>{{ Number(selectedInstance.bevel_size).toFixed(2) }} px</output>
          </div>
          <div class="texelsmith-material-slider">
            <label for="texelsmith-bevel-roundness">Bevel roundness</label>
            <input
              id="texelsmith-bevel-roundness"
              type="range"
              min="-1"
              max="1"
              step="0.01"
              :value="selectedInstance.bevel_roundness"
              @input="setNumberSetting('bevel_roundness', $event.target.value)"
            >
            <output>{{ Number(selectedInstance.bevel_roundness).toFixed(2) }}</output>
          </div>
        </div>
        <div class="texelsmith-material-action-row">
          <button
            class="texelsmith-button"
            type="button"
            v-if="selectedInstance"
            :disabled="state.selectionCount === 0"
            @click="removeMaterial"
          >
            Remove material
          </button>
          <button
            class="texelsmith-button"
            type="button"
            :disabled="state.selectionCount === 0 || state.isPainting"
            @click="refreshSelectedCubes"
          >
            Refresh
          </button>
        </div>
      </div>
    `,
    };

    return component as VueComponent;
}

function createGlobalSettingsComponent(
    settings: AOSettings,
    lighting: LightingSettings,
    uvPackingSettings: UVPackingSettings,
    requestMaterialRefresh: () => void,
    requestAORefresh: () => void,
): VueComponent {
    const component = {
        data: () => ({settings, lighting, uvPackingSettings}),
        methods: {
            setRayCount(this: GlobalSettingsViewModel, value: string | number): void {
                const numericValue = typeof value === 'number' ? value : Number(value);
                if (!Number.isFinite(numericValue)) return;
                this.settings.rayCount = Math.round(numericValue);
                saveAOSettings(this.settings);
                requestAORefresh();
            },
            setExponent(this: GlobalSettingsViewModel, value: string | number): void {
                const numericValue = typeof value === 'number' ? value : Number(value);
                if (!Number.isFinite(numericValue)) return;
                this.settings.exponent = numericValue;
                saveAOSettings(this.settings);
                requestAORefresh();
            },
            setStrength(this: GlobalSettingsViewModel, value: string | number): void {
                const numericValue = typeof value === 'number' ? value : Number(value);
                if (!Number.isFinite(numericValue)) return;
                this.settings.strength = numericValue;
                saveAOSettings(this.settings);
                requestAORefresh();
            },
            setBevelLight(
                this: GlobalSettingsViewModel,
                axis: string,
                value: string | number,
            ): void {
                const numericValue = typeof value === 'number' ? value : Number(value);
                if (!Number.isFinite(numericValue)) return;

                const clampedValue = Math.min(1, Math.max(-1, numericValue));
                if (axis === 'x') this.lighting.bevelLightX = clampedValue;
                else if (axis === 'y') this.lighting.bevelLightY = clampedValue;
                else if (axis === 'z') this.lighting.bevelLightZ = clampedValue;
                else return;

                saveLightingSettings(this.lighting);
                requestMaterialRefresh();
            },
            setPreferConnectedUVs(this: GlobalSettingsViewModel, value: boolean): void {
                this.uvPackingSettings.preferConnectedUVs = value;
                saveUVPackingSettings(this.uvPackingSettings);
            },
        },
        template: `
      <div class="texelsmith-material-panel texelsmith-material-settings-panel">
        <div class="texelsmith-material-heading">Global Settings</div>
        <div class="texelsmith-material-help">
          Ambient occlusion and bevel lighting options.
        </div>
        <div class="texelsmith-material-slider">
          <label for="texelsmith-ao-quality">AO quality</label>
          <input
            id="texelsmith-ao-quality"
            type="range"
            min="4"
            max="64"
            step="1"
            :value="settings.rayCount"
            @input="setRayCount($event.target.value)"
          >
          <output>{{ settings.rayCount }} rays</output>
        </div>
        <div class="texelsmith-material-slider">
          <label for="texelsmith-ao-exponent">AO exponent</label>
          <input
            id="texelsmith-ao-exponent"
            type="range"
            min="0.25"
            max="4"
            step="0.01"
            :value="settings.exponent"
            @input="setExponent($event.target.value)"
          >
          <output>{{ Number(settings.exponent).toFixed(2) }}</output>
        </div>
        <div class="texelsmith-material-slider">
          <label for="texelsmith-ao-strength">AO strength</label>
          <input
            id="texelsmith-ao-strength"
            type="range"
            min="0"
            max="2"
            step="0.01"
            :value="settings.strength"
            @input="setStrength($event.target.value)"
          >
          <output>{{ Number(settings.strength).toFixed(2) }}</output>
        </div>
        <div class="texelsmith-material-breaker"></div>
        <div class="texelsmith-material-toggle" title="Try connected cube nets before packing faces separately. Disable this to prioritize compact UV layouts.">
          <label>
            <input
              type="checkbox"
              :checked="uvPackingSettings.preferConnectedUVs"
              @change="setPreferConnectedUVs($event.target.checked)"
            >
            Prefer connected UVs
          </label>
        </div>
        <div class="texelsmith-material-breaker"></div>
        <div class="texelsmith-material-help">
          Bevel light vector. Values are normalized when bevels are generated.
        </div>
        <div class="texelsmith-material-slider">
          <label for="texelsmith-bevel-light-x">Light X</label>
          <input
            id="texelsmith-bevel-light-x"
            type="range"
            min="-1"
            max="1"
            step="0.01"
            :value="lighting.bevelLightX"
            @input="setBevelLight('x', $event.target.value)"
          >
          <output>{{ Number(lighting.bevelLightX).toFixed(2) }}</output>
        </div>
        <div class="texelsmith-material-slider">
          <label for="texelsmith-bevel-light-y">Light Y</label>
          <input
            id="texelsmith-bevel-light-y"
            type="range"
            min="-1"
            max="1"
            step="0.01"
            :value="lighting.bevelLightY"
            @input="setBevelLight('y', $event.target.value)"
          >
          <output>{{ Number(lighting.bevelLightY).toFixed(2) }}</output>
        </div>
        <div class="texelsmith-material-slider">
          <label for="texelsmith-bevel-light-z">Light Z</label>
          <input
            id="texelsmith-bevel-light-z"
            type="range"
            min="-1"
            max="1"
            step="0.01"
            :value="lighting.bevelLightZ"
            @input="setBevelLight('z', $event.target.value)"
          >
          <output>{{ Number(lighting.bevelLightZ).toFixed(2) }}</output>
        </div>
      </div>
    `,
    };

    return component as VueComponent;
}

function registerMaterialPanels(
    state: MaterialState,
    requestMaterialRefresh: () => void,
    requestAutoUVRefresh: () => void,
    requestAORefresh: () => void,
): Panel[] {
    if (typeof Panel === 'undefined' || !getVueRuntime()) {
        return [];
    }

    const libraryPanel = new Panel(MATERIAL_LIBRARY_PANEL_ID, {
        name: 'Material Library',
        icon: 'palette',
        plugin: 'texel_smith',
        growable: true,
        condition: {modes: [EDIT_MODE_ID]},
        display_condition: {modes: [EDIT_MODE_ID]},
        default_position: {
            slot: 'left_bar',
            attached_to: 'uv',
            attached_index: 1,
            sidebar_index: 1,
            height: 460,
        },
        component: createMaterialLibraryComponent(
            state,
            requestMaterialRefresh,
            requestAORefresh,
        ),
    });

    const settingsPanel = new Panel(MATERIAL_SETTINGS_PANEL_ID, {
        name: 'Cube Settings',
        icon: 'tune',
        plugin: 'texel_smith',
        min_height: 360,
        growable: true,
        resizable: true,
        condition: {modes: [EDIT_MODE_ID]},
        display_condition: {modes: [EDIT_MODE_ID]},
        default_position: {
            slot: 'right_bar',
            attached_to: 'transform',
            attached_index: 2,
            sidebar_index: 1,
            height: 460,
        },
        component: createMaterialSettingsComponent(
            state,
            requestMaterialRefresh,
            requestAutoUVRefresh,
            requestAORefresh,
        ),
    });

    const globalSettingsPanel = new Panel(GLOBAL_SETTINGS_PANEL_ID, {
        name: 'Global Settings',
        icon: 'settings',
        plugin: 'texel_smith',
        min_height: 240,
        growable: true,
        resizable: true,
        condition: {modes: [EDIT_MODE_ID]},
        display_condition: {modes: [EDIT_MODE_ID]},
        default_position: {
            slot: 'right_bar',
            attached_to: 'transform',
            attached_index: 3,
            sidebar_index: 2,
            height: 300,
        },
        component: createGlobalSettingsComponent(
            getAOSettings(),
            getLightingSettings(),
            getUVPackingSettings(),
            requestMaterialRefresh,
            requestAORefresh,
        ),
    });

    return [libraryPanel, settingsPanel, globalSettingsPanel];
}

export function registerMaterializePanels(): () => void {
    if (typeof Panel === 'undefined') {
        return () => undefined;
    }

    registerCubeSettingsProperty();
    const state = createReactiveState();
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let refreshInProgress = false;
    let autoUVRefreshPending = false;
    let materialRefreshPending = false;
    let aoRefreshPending = false;
    const requestRefresh = (
        request: { autoUV?: boolean; material?: boolean; ao?: boolean },
    ): void => {
        autoUVRefreshPending ||= Boolean(request.autoUV);
        materialRefreshPending ||= Boolean(request.material);
        aoRefreshPending ||= Boolean(request.ao);
        if (refreshTimer !== undefined) clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => {
            refreshTimer = undefined;
            if (refreshInProgress || state.isPainting) {
                requestRefresh({});
                return;
            }

            const shouldRefreshUVs = autoUVRefreshPending;
            const shouldRefreshMaterials = materialRefreshPending;
            const shouldRefreshAO = aoRefreshPending;
            autoUVRefreshPending = false;
            materialRefreshPending = false;
            aoRefreshPending = false;
            const cubes = getModelCubes();
            if (cubes.length === 0) return;

            refreshInProgress = true;
            state.isPainting = true;
            const refresh = async (): Promise<void> => {
                if (shouldRefreshUVs) await refreshAutoUVs(cubes, state.materials);
                if (shouldRefreshMaterials) await refreshMaterialInstances(cubes, state.materials);
                if (shouldRefreshAO) bakeCubeAmbientOcclusion(cubes);
            };
            void refresh()
                .catch((error: unknown) => {
                    if (typeof Blockbench !== 'undefined') {
                        Blockbench.showQuickMessage(
                            `Could not refresh: ${error instanceof Error ? error.message : error}`,
                            3_500,
                        );
                    }
                })
                .finally(() => {
                    refreshInProgress = false;
                    state.isPainting = false;
                });
        }, 0);
    };
    const requestMaterialRefresh = (): void => requestRefresh({material: true});
    const requestAutoUVRefresh = (): void => requestRefresh({autoUV: true, ao: true});
    const requestAORefresh = (): void => requestRefresh({ao: true});

    const panels = registerMaterialPanels(
        state,
        requestMaterialRefresh,
        requestAutoUVRefresh,
        requestAORefresh,
    );
    const disposeSelectionHighlightSuppression = suppressSelectionHighlightInMaterialSettings();
    const materialSettingsPanel = panels.find((panel) => panel.id === MATERIAL_SETTINGS_PANEL_ID);
    const refreshHighlightsAfterOpeningMaterialSettings = (): void => {
        setTimeout(refreshSelectedCubeHighlights, 0);
    };
    materialSettingsPanel?.handle.addEventListener(
        'mousedown',
        refreshHighlightsAfterOpeningMaterialSettings,
    );
    let selectionListener: Disposable | undefined;
    let editListener: Disposable | undefined;

    if (
        panels.length > 0 &&
        typeof Cube !== 'undefined' &&
        typeof Blockbench !== 'undefined' &&
        typeof Blockbench.on === 'function'
    ) {
        selectionListener = Blockbench.on('update_selection', () => {
            state.selectionCount = Cube.selected.length;
            state.materialRevision += 1;
        });
        editListener = Blockbench.on('finish_edit', ({aspects}) => {
            if (aspects.uv_only && aspects.elements?.length && !aspects.textures?.length) {
                aspects.elements.forEach((element) => {
                    const cube = element as Cube;
                    const settings = getCubeSettings(cube);
                    if (!settings.auto_uv) return;
                    settings.auto_uv = false;
                    setCubeSettings(cube, settings);
                });
                state.materialRevision += 1;
                requestAutoUVRefresh();
                return;
            }
            if (aspects.textures?.length && !aspects.elements?.length) {
                requestAutoUVRefresh();
                return;
            }
            if (aspects.elements && !aspects.bitmap) requestAutoUVRefresh();
        });
    }

    const styles =
        typeof Blockbench !== 'undefined' && typeof Blockbench.addCSS === 'function'
            ? Blockbench.addCSS(MATERIALIZE_STYLES)
            : undefined;

    return () => {
        if (refreshTimer !== undefined) clearTimeout(refreshTimer);
        editListener?.delete();
        selectionListener?.delete();
        materialSettingsPanel?.handle.removeEventListener(
            'mousedown',
            refreshHighlightsAfterOpeningMaterialSettings,
        );
        disposeSelectionHighlightSuppression?.();
        panels.forEach((panel) => panel.delete());
        styles?.delete();
    };
}
