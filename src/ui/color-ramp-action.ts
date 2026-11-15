import {generateColorRamp, hexToRgb, type RgbColor, rgbToHex} from '../features/color-ramp';

const ACTION_ID = 'texelsmith_color_ramp';
const DEFAULT_BASE: RgbColor = [143, 133, 119];

interface RampSettings {
    base: string | {toRgb?: () => {r?: unknown; g?: unknown; b?: unknown}};
    count: number;
    temperature: number;
    contrast: number;
}

function parseBaseColor(value: RampSettings['base']): RgbColor {
    if (typeof value === 'string') {
        const parsed = hexToRgb(value);
        if (parsed) return parsed;
    } else if (typeof value === 'object' && value !== null) {
        const rgb = value.toRgb?.();
        const red = Number(rgb?.r);
        const green = Number(rgb?.g);
        const blue = Number(rgb?.b);
        if (Number.isFinite(red) && Number.isFinite(green) && Number.isFinite(blue)) {
            return [red, green, blue];
        }
    }
    return [...DEFAULT_BASE] as RgbColor;
}

function getSelectedBase(): RgbColor {
    try {
        if (typeof ColorPanel !== 'undefined' && typeof ColorPanel.get === 'function') {
            return parseBaseColor(ColorPanel.get(false));
        }
    } catch {}
    return [...DEFAULT_BASE] as RgbColor;
}

function setSelectedColor(hex: string): void {
    try {
        if (typeof ColorPanel !== 'undefined' && typeof ColorPanel.set === 'function') {
            ColorPanel.set(hex, false, undefined);
        }
    } catch {}
}

async function copyColor(hex: string): Promise<boolean> {
    try {
        await navigator.clipboard.writeText(hex);
        return true;
    } catch {
        const area = document.createElement('textarea');
        area.value = hex;
        document.body.appendChild(area);
        area.select();
        try {
            return document.execCommand('copy');
        } catch {
            return false;
        } finally {
            area.remove();
        }
    }
}

export function registerColorRampAction(): () => void {
    let openDialog: Dialog | undefined;
    const action = new Action(ACTION_ID, {
        name: 'Color Ramp',
        description: 'Pick colors from a generated OKLCH hue-shift ramp (click a swatch to select and copy it)',
        icon: 'palette',
        category: 'tools',
        keybind: new Keybind({key: 'h', ctrl: true, alt: true}),
        click() {
            openDialog?.cancel();
            const baseHex = rgbToHex(getSelectedBase());
            let selectedHex = baseHex;
            const swatchRow = document.createElement('div');
            swatchRow.style.display = 'flex';
            swatchRow.style.flexWrap = 'wrap';
            swatchRow.style.gap = '4px';
            swatchRow.style.justifyContent = 'center';
            const status = document.createElement('div');
            status.style.minHeight = '15px';
            status.style.marginTop = '4px';
            status.style.color = 'var(--color-subtle)';
            status.style.fontSize = '11px';
            status.style.textAlign = 'center';

            const render = (settings: RampSettings): void => {
                const base = parseBaseColor(settings.base);
                const count = Math.round(Number(settings.count)) || 5;
                const temperature = Number(settings.temperature) || 0;
                const contrast = Number(settings.contrast) || 0;
                swatchRow.replaceChildren(...generateColorRamp(base, count, temperature, contrast).map((color) => {
                    const hex = rgbToHex(color);
                    const swatch = document.createElement('button');
                    swatch.type = 'button';
                    swatch.className = 'texelsmith-color-ramp-swatch' + (hex === selectedHex ? ' selected' : '');
                    swatch.style.background = hex;
                    swatch.style.width = '30px';
                    swatch.style.height = '30px';
                    swatch.style.padding = '0';
                    swatch.style.border = hex === selectedHex ? '2px solid var(--color-accent)' : '1px solid var(--color-border)';
                    swatch.style.borderRadius = '4px';
                    swatch.style.cursor = 'pointer';
                    swatch.title = hex;
                    swatch.addEventListener('click', () => {
                        selectedHex = hex;
                        setSelectedColor(hex);
                        swatchRow.querySelectorAll('.texelsmith-color-ramp-swatch').forEach((node) => {
                            node.classList.toggle('selected', node === swatch);
                            const element = node as HTMLElement;
                            element.style.border =
                                element === swatch ? '2px solid var(--color-accent)' : '1px solid var(--color-border)';
                        });
                        void copyColor(hex).then((copied) => {
                            status.textContent = copied ? `Selected & copied ${hex}` : `Selected ${hex}`;
                        });
                    });
                    return swatch;
                }));
            };

            openDialog = new Dialog({
                id: 'texelsmith_color_ramp_dialog',
                title: 'Color Ramp',
                width: 390,
                buttons: ['Close'],
                cancelIndex: 0,
                form: {
                    base: {label: 'Base Color', type: 'color', value: baseHex},
                    count: {label: 'Ramp Steps', type: 'range', value: 5, min: 3, max: 9, step: 1},
                    temperature: {label: 'Hue Shift (±°)', type: 'range', value: 22, min: -90, max: 90, step: 1},
                    contrast: {label: 'Contrast (%)', type: 'range', value: 100, min: 0, max: 300, step: 5},
                },
                lines: [swatchRow, status],
                onFormChange: (values) => render(values as unknown as RampSettings),
                onClose() {
                    openDialog = undefined;
                },
            }).show();
            render(openDialog.getFormResult() as unknown as RampSettings);
        },
    });
    MenuBar.menus.tools.addAction(action);
    return () => {
        openDialog?.cancel();
        action.delete();
    };
}
