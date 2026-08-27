import {startHotReload} from './infrastructure/hot-reload';
import {registerLinkedModels} from './features/linked-models';
import {registerMaterializePanels} from './ui/materialize-mode';
import {registerRandomizeRotationAction} from './ui/randomize-rotation-action';
import {registerTextureizeAction} from './ui/textureize-action';

const PLUGIN_ID = 'texel_smith';

let disposeAction: (() => void) | undefined;
let disposeLinkedModels: (() => void) | undefined;
let disposeMaterializePanels: (() => void) | undefined;
let disposeRandomizeRotation: (() => void) | undefined;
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
        disposeLinkedModels = registerLinkedModels();
        disposeRandomizeRotation = registerRandomizeRotationAction();
        disposeAction = registerTextureizeAction();
        disposeMaterializePanels = registerMaterializePanels();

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

        disposeLinkedModels?.();
        disposeLinkedModels = undefined;

        disposeMaterializePanels?.();
        disposeMaterializePanels = undefined;
    },
});
