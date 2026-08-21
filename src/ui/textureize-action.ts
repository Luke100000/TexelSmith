import {autoPackSelectedUVs} from '../features/auto-uv';

const ACTION_ID = 'texelsmith_textureize_selected';
const AUTO_PACK_ACTION_ID = 'texelsmith_auto_pack_uvs';

export function registerTextureizeAction(): () => void {
    const autoPackAction = new Action(AUTO_PACK_ACTION_ID, {
        name: 'Auto Pack UVs',
        description: 'Pack UVs for selected cubes into free texture space',
        icon: 'grid_on',
        category: 'edit',
        keybind: new Keybind({key: 'u', ctrl: true, alt: true}),
        condition: () => Cube.selected.length > 0,
        click() {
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

    return () => {
        autoPackAction.delete();
        action.delete();
    };
}
