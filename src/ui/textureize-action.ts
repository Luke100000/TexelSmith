import {autoPackSelectedUVs} from '../features/auto-uv';
import {isLinkedTexture} from '../features/linked-models';
import {pruneUnusedTexturePixels} from '../features/texture-pruning';

const ACTION_ID = 'texelsmith_textureize_selected';
const AUTO_PACK_ACTION_ID = 'texelsmith_auto_pack_uvs';
const PRUNE_TEXTURE_ACTION_ID = 'texelsmith_prune_texture';

/** Moves the selected cubes' UVs into free texture space where they overlap or misfit. */
export function autoPackSelection(): void {
    try {
        const packed = autoPackSelectedUVs(Cube.selected);
        Blockbench.showQuickMessage(
            packed > 0
                ? `Auto packed ${packed} face${packed === 1 ? '' : 's'}`
                : 'No selected UV faces could be packed',
            2_500,
        );
    } catch (error) {
        Blockbench.showQuickMessage(
            `Could not auto pack UVs: ${error instanceof Error ? error.message : error}`,
            3_500,
        );
    }
}

export function registerTextureizeAction(): () => void {
    const autoPackAction = new Action(AUTO_PACK_ACTION_ID, {
        name: 'Auto Pack UVs',
        description: 'Pack UVs for selected cubes into free texture space',
        icon: 'grid_on',
        category: 'edit',
        keybind: new Keybind({key: 'u', ctrl: true, alt: true}),
        condition: () => Cube.selected.length > 0,
        click: autoPackSelection,
    });

    const pruneTextureAction = new Action(PRUNE_TEXTURE_ACTION_ID, {
        name: 'Prune Unused Texture Pixels',
        description: 'Clear pixels outside every UV on the selected texture',
        icon: 'content_cut',
        category: 'edit',
        keybind: new Keybind({key: 'p', ctrl: true, alt: true}),
        condition: () => Project.selected_texture !== null,
        click() {
            const texture = Project.selected_texture;
            if (!texture) return;
            if (isLinkedTexture(texture)) {
                Blockbench.showQuickMessage(
                    'Linked model textures are managed by sync and cannot be pruned',
                    3_000,
                );
                return;
            }
            try {
                const pruned = pruneUnusedTexturePixels(texture);
                Blockbench.showQuickMessage(
                    pruned > 0
                        ? `Pruned ${pruned} unused pixel${pruned === 1 ? '' : 's'}`
                        : 'No unused texture pixels to prune',
                    2_500,
                );
            } catch (error) {
                Blockbench.showQuickMessage(
                    `Could not prune texture: ${error instanceof Error ? error.message : error}`,
                    3_500,
                );
            }
        },
    });

    const action = new Action(ACTION_ID, {
        name: 'Textureize Selected Cubes',
        description: 'Open the TexelSmith workflow for the selected cubes',
        icon: 'texture',
        category: 'tools',
        condition: () => Cube.selected.length > 0,
        click() {
            const cubeCount = Cube.selected.length;

            Blockbench.showQuickMessage(
                `TexelSmith: ${cubeCount} selected cube${cubeCount === 1 ? '' : 's'}`,
                2_000,
            );
        },
    });

    MenuBar.menus.tools.addAction(action);
    MenuBar.menus.tools.addAction(autoPackAction);

    return () => {
        autoPackAction.delete();
        pruneTextureAction.delete();
        action.delete();
    };
}
