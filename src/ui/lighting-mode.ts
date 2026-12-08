import type {Component as VueComponent} from 'vue';

import {bakeCubeAmbientOcclusion} from '../features/ambient-occlusion';
import {type AOSettings, getAOSettings, saveAOSettings} from '../features/ao-settings';
import {type CubeSetting, type CubeSettings, getCubeSettings} from '../features/cube-settings';
import {
    getModelCubes,
    getSelectedCubes,
    type SelectionState,
    showError,
    updateSelectedCubeSetting,
} from './cube-selection';

export const LIGHTING_MODE_ID = 'texelsmith_lighting';

interface LightingRefreshRequests {
    requestAutoUVRefresh(): void;
    requestAORefresh(): void;
}

interface LightingViewModel {
    state: SelectionState;
    selectedSettings: CubeSettings | undefined;
}

interface AOSettingsViewModel {
    settings: AOSettings;
}

function createLightingComponent(state: SelectionState, requests: LightingRefreshRequests): VueComponent {
    return {
        data: () => ({state}),
        computed: {
            selectedSettings(this: LightingViewModel): CubeSettings | undefined {
                this.state.materialRevision;
                const [cube] = getSelectedCubes();
                return cube ? getCubeSettings(cube) : undefined;
            },
        },
        methods: {
            setCubeSetting(this: LightingViewModel, setting: CubeSetting, value: boolean): void {
                if (!updateSelectedCubeSetting(this.state, setting, value)) return;
                if (setting === 'auto_uv') requests.requestAutoUVRefresh();
                else requests.requestAORefresh();
            },
            refresh(this: LightingViewModel): void {
                if (this.state.isPainting) return;
                this.state.isPainting = true;
                try {
                    bakeCubeAmbientOcclusion(getModelCubes(), getSelectedCubes());
                    Blockbench.showQuickMessage('Refreshed ambient occlusion', 2_500);
                } catch (error) {
                    showError('Could not refresh ambient occlusion', error);
                } finally {
                    this.state.isPainting = false;
                }
            },
        },
        template: `
      <div class="texelsmith-material-panel texelsmith-material-settings-panel">
        <div class="texelsmith-material-heading">Lighting</div>
        <div class="texelsmith-material-help" v-if="!selectedSettings">Select a cube to edit its lighting.</div>
        <div class="texelsmith-material-section" v-else>
          <div class="texelsmith-material-toggle-row">
            <div class="texelsmith-material-toggle">
              <label>
                <input type="checkbox" :checked="selectedSettings.auto_uv" @change="setCubeSetting('auto_uv', $event.target.checked)">
                Auto UV
              </label>
            </div>
            <div class="texelsmith-material-toggle" title="Rebake this cube's ambient occlusion whenever the model changes">
              <label>
                <input type="checkbox" :checked="selectedSettings.auto_lighting" @change="setCubeSetting('auto_lighting', $event.target.checked)">
                Auto refresh
              </label>
            </div>
          </div>
          <div class="texelsmith-material-toggle-row">
            <div class="texelsmith-material-toggle">
              <label>
                <input type="checkbox" :checked="selectedSettings.cast_ao" @change="setCubeSetting('cast_ao', $event.target.checked)">
                Cast AO
              </label>
            </div>
            <div class="texelsmith-material-toggle">
              <label>
                <input type="checkbox" :checked="selectedSettings.receive_ao" @change="setCubeSetting('receive_ao', $event.target.checked)">
                Receive AO
              </label>
            </div>
          </div>
        </div>
        <div class="texelsmith-material-action-row">
          <button
            class="texelsmith-button"
            type="button"
            title="Rebake ambient occlusion, including selected cubes with auto refresh off"
            :disabled="state.isPainting"
            @click="refresh"
          >
            Refresh
          </button>
        </div>
      </div>
    `,
    } as VueComponent;
}

function createAOSettingsComponent(settings: AOSettings, requestAORefresh: () => void): VueComponent {
    return {
        data: () => ({settings}),
        methods: {
            setSetting(this: AOSettingsViewModel, key: keyof AOSettings, value: string): void {
                const numericValue = Number(value);
                if (!Number.isFinite(numericValue)) return;
                this.settings[key] = key === 'rayCount' ? Math.round(numericValue) : numericValue;
                saveAOSettings(this.settings);
                requestAORefresh();
            },
        },
        template: `
      <div class="texelsmith-material-panel texelsmith-material-settings-panel">
        <div class="texelsmith-material-heading">Ambient Occlusion</div>
        <div class="texelsmith-material-slider">
          <label for="texelsmith-ao-quality">Quality</label>
          <input id="texelsmith-ao-quality" type="range" min="4" max="64" step="1"
                 :value="settings.rayCount" @input="setSetting('rayCount', $event.target.value)">
          <output>{{ settings.rayCount }} rays</output>
        </div>
        <div class="texelsmith-material-slider">
          <label for="texelsmith-ao-exponent">Exponent</label>
          <input id="texelsmith-ao-exponent" type="range" min="0.25" max="4" step="0.01"
                 :value="settings.exponent" @input="setSetting('exponent', $event.target.value)">
          <output>{{ Number(settings.exponent).toFixed(2) }}</output>
        </div>
        <div class="texelsmith-material-slider">
          <label for="texelsmith-ao-strength">Strength</label>
          <input id="texelsmith-ao-strength" type="range" min="0" max="2" step="0.01"
                 :value="settings.strength" @input="setSetting('strength', $event.target.value)">
          <output>{{ Number(settings.strength).toFixed(2) }}</output>
        </div>
      </div>
    `,
    } as VueComponent;
}

export function registerLightingPanels(state: SelectionState, requests: LightingRefreshRequests): Panel[] {
    const lightingPanel = new Panel('texelsmith_lighting', {
        name: 'Lighting',
        icon: 'light_mode',
        plugin: 'texel_smith',
        growable: true,
        resizable: true,
        condition: {modes: [LIGHTING_MODE_ID]},
        default_position: {slot: 'right_bar', sidebar_index: 1, height: 220},
        component: createLightingComponent(state, requests),
    });
    const aoPanel = new Panel('texelsmith_ao_settings', {
        name: 'Ambient Occlusion',
        icon: 'settings',
        plugin: 'texel_smith',
        growable: true,
        resizable: true,
        condition: {modes: [LIGHTING_MODE_ID]},
        default_position: {slot: 'right_bar', sidebar_index: 2, height: 200},
        component: createAOSettingsComponent(getAOSettings(), requests.requestAORefresh),
    });
    return [lightingPanel, aoPanel];
}
