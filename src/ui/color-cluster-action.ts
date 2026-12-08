import {
    applyClusterPalette,
    buildClusterInput,
    type ClusterColor,
    clusterColors,
    collectClusterSources,
} from '../features/color-cluster';
import {rgbToHex} from '../features/color-ramp';

const ACTION_ID = 'texelsmith_color_cluster';
const DEFAULT_COUNT = 8;
const DEFAULT_DITHER = 25;

interface ClusterSettings {
    count: number;
    dither: number;
}

export function registerColorClusterAction(): () => void {
    let openDialog: Dialog | undefined;
    const action = new Action(ACTION_ID, {
        name: 'Cluster Colors',
        description: 'Reduce the colors of the selected faces to a smaller palette',
        icon: 'blur_on',
        category: 'tools',
        keybind: new Keybind({key: 'k', ctrl: true, alt: true}),
        condition: () => Cube.selected.length > 0,
        click() {
            openDialog?.cancel();
            const input = buildClusterInput(collectClusterSources(Cube.selected));
            if (input.colors.length === 0) {
                Blockbench.showQuickMessage('Selected faces have no opaque textured pixels.', 2_500);
                return;
            }

            const swatchRow = document.createElement('div');
            swatchRow.style.display = 'flex';
            swatchRow.style.flexWrap = 'wrap';
            swatchRow.style.gap = '4px';
            swatchRow.style.justifyContent = 'center';
            const status = document.createElement('div');
            status.style.marginTop = '4px';
            status.style.color = 'var(--color-subtle)';
            status.style.fontSize = '11px';
            status.style.textAlign = 'center';
            status.textContent = `${input.colors.length} colors in ${input.pixelCount} pixels ` +
                `across ${input.sources.length} texture${input.sources.length === 1 ? '' : 's'}`;

            let palette: ClusterColor[] = [];
            let paletteCount = 0;
            const render = ({count}: ClusterSettings): void => {
                const target = Math.max(2, Math.round(Number(count)) || DEFAULT_COUNT);
                // K-means only reruns when the cluster count changes.
                if (target !== paletteCount) {
                    palette = clusterColors(input, target);
                    paletteCount = target;
                }
                swatchRow.replaceChildren(...palette.map(({rgb, share}) => {
                    const hex = rgbToHex(rgb);
                    const swatch = document.createElement('div');
                    swatch.style.background = hex;
                    swatch.style.width = '30px';
                    swatch.style.height = '30px';
                    swatch.style.border = '1px solid var(--color-border)';
                    swatch.style.borderRadius = '4px';
                    swatch.title = `${hex} · ${(share * 100).toFixed(1)}%`;
                    return swatch;
                }));
            };

            openDialog = new Dialog({
                id: 'texelsmith_color_cluster_dialog',
                title: 'Cluster Colors',
                width: 390,
                buttons: ['Apply', 'Cancel'],
                confirmIndex: 0,
                cancelIndex: 1,
                form: {
                    count: {label: 'Clusters', type: 'range', value: DEFAULT_COUNT, min: 2, max: 32, step: 1},
                    dither: {label: 'Dither (%)', type: 'range', value: DEFAULT_DITHER, min: 0, max: 100, step: 5},
                },
                lines: [swatchRow, status],
                onFormChange: (values) => render(values as unknown as ClusterSettings),
                onConfirm(values) {
                    const {dither} = values as unknown as ClusterSettings;
                    const textures = input.sources.map(({texture}) => texture);
                    Undo.initEdit({textures, bitmap: true});
                    try {
                        applyClusterPalette(input, palette, Math.max(0, Number(dither) || 0) / 100);
                        Undo.finishEdit('Cluster colors');
                    } catch (error) {
                        Undo.cancelEdit(true);
                        Blockbench.showQuickMessage(
                            `Could not cluster colors: ${error instanceof Error ? error.message : error}`,
                            3_500,
                        );
                    }
                },
                onClose() {
                    openDialog = undefined;
                },
            }).show();
            render(openDialog.getFormResult() as unknown as ClusterSettings);
        },
    });
    MenuBar.menus.tools.addAction(action);
    return () => {
        openDialog?.cancel();
        action.delete();
    };
}
