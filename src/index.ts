import {startHotReload} from './infrastructure/hot-reload';
import {registerEmbeddedTextureSaves} from './features/embedded-texture-saves';
import {registerLinkedModels} from './features/linked-models';
import {registerColorClusterAction} from './ui/color-cluster-action';
import {registerColorRampAction} from './ui/color-ramp-action';
import {registerMaterializePanels} from './ui/materialize-mode';
import {registerRandomizeRotationAction} from './ui/randomize-rotation-action';
import {registerTextureizeAction} from './ui/textureize-action';

const PLUGIN_ID = 'texel_smith';

let disposeAction: (() => void) | undefined;
let disposeEmbeddedTextureSaves: (() => void) | undefined;
let disposeLinkedModels: (() => void) | undefined;
let disposeMaterializePanels: (() => void) | undefined;
let disposeRandomizeRotation: (() => void) | undefined;
let disposeColorRamp: (() => void) | undefined;
let disposeColorCluster: (() => void) | undefined;
let disposeHotReload: (() => void) | undefined;

BBPlugin.register(PLUGIN_ID, {
    title: 'TexelSmith',
    author: 'TexelSmith contributors',
    description: 'Quickly textureize selected cubes.',
    icon: 'texture',
    version: '0.1.0',
    variant: 'both',
    min_version: '5.1.0',
    tags: ['Texture', 'Utility'],

    onload() {
        disposeEmbeddedTextureSaves = registerEmbeddedTextureSaves();
        disposeLinkedModels = registerLinkedModels();
        disposeRandomizeRotation = registerRandomizeRotationAction();
        disposeAction = registerTextureizeAction();
        disposeMaterializePanels = registerMaterializePanels();
        disposeColorRamp = registerColorRampAction();
        disposeColorCluster = registerColorClusterAction();

        if (__DEV__) {
            disposeHotReload = startHotReload(PLUGIN_ID, __HOT_RELOAD_PORT__);
        }
    },

    onunload() {
        if (__DEV__) {
            disposeHotReload?.();
            disposeHotReload = undefined;
        }

        disposeAction?.();
        disposeAction = undefined;

        disposeRandomizeRotation?.();
        disposeRandomizeRotation = undefined;

        disposeEmbeddedTextureSaves?.();
        disposeEmbeddedTextureSaves = undefined;

        disposeLinkedModels?.();
        disposeLinkedModels = undefined;

        disposeMaterializePanels?.();
        disposeMaterializePanels = undefined;

        disposeColorRamp?.();
        disposeColorRamp = undefined;

        disposeColorCluster?.();
        disposeColorCluster = undefined;
    },
});
