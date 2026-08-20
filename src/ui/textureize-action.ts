const ACTION_ID = 'texelsmith_textureize_selected';

export function registerTextureizeAction(): () => void {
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

    return () => action.delete();
}
