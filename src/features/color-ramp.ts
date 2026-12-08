export type RgbColor = [number, number, number];

interface Oklch {
    lightness: number;
    chroma: number;
    hue: number;
}

function srgbToLinear(channel: number): number {
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

export function linearToSrgb(value: number): number {
    const clamped = Math.min(1, Math.max(0, value));
    return clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055;
}

export function rgbToOklab(red: number, green: number, blue: number): [number, number, number] {
    const linearRed = srgbToLinear(red);
    const linearGreen = srgbToLinear(green);
    const linearBlue = srgbToLinear(blue);

    const l = Math.cbrt(0.4122214708 * linearRed + 0.5363325363 * linearGreen + 0.0514459929 * linearBlue);
    const m = Math.cbrt(0.2119034982 * linearRed + 0.6806995451 * linearGreen + 0.1073969566 * linearBlue);
    const s = Math.cbrt(0.0883024619 * linearRed + 0.2817188376 * linearGreen + 0.6299787005 * linearBlue);

    return [
        0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
}

export function oklabToLinear(lightness: number, a: number, b: number): [number, number, number] {
    const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [
        4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
}

function isInSrgbGamut(lightness: number, a: number, b: number): boolean {
    return oklabToLinear(lightness, a, b).every((channel) => channel >= -0.000001 && channel <= 1.000001);
}

function oklchToRgb8(lightness: number, chroma: number, hueDegrees: number): RgbColor {
    const hue = (hueDegrees * Math.PI) / 180;
    const toRgb = (candidate: number): RgbColor => {
        const a = candidate * Math.cos(hue);
        const b = candidate * Math.sin(hue);
        return oklabToLinear(lightness, a, b).map(
            (channel) => Math.round(linearToSrgb(channel) * 255),
        ) as RgbColor;
    };

    const linear = oklabToLinear(lightness, chroma * Math.cos(hue), chroma * Math.sin(hue));
    if (linear.every((channel) => channel >= -0.000001 && channel <= 1.000001)) return toRgb(chroma);

    // Reduce chroma to preserve lightness and hue when the color is out of gamut.
    let low = 0;
    let high = Math.max(0, chroma);
    for (let iteration = 0; iteration < 14; iteration += 1) {
        const candidate = (low + high) / 2;
        if (isInSrgbGamut(lightness, candidate * Math.cos(hue), candidate * Math.sin(hue))) {
            low = candidate;
        } else {
            high = candidate;
        }
    }
    return toRgb(low);
}

function rgb8ToOklch(red: number, green: number, blue: number): Oklch {
    const [lightness, a, b] = rgbToOklab(red / 255, green / 255, blue / 255);
    return {lightness, chroma: Math.hypot(a, b), hue: (Math.atan2(b, a) * 180) / Math.PI};
}

/**
 * Generate cool-shadow/warm-highlight colors around an sRGB base.
 * For an odd count, the center entry is exactly `base`.
 */
export function generateColorRamp(
    base: RgbColor,
    count = 5,
    temperature = 22,
    contrast = 100,
): RgbColor[] {
    const steps = Math.max(1, Math.trunc(count));
    const clampedBase = base.map((value) => Math.min(255, Math.max(0, Math.round(value)))) as RgbColor;
    const {lightness, chroma, hue} = rgb8ToOklch(...clampedBase);
    const contrastScale = Math.max(0, contrast) / 100;
    const colors: RgbColor[] = [];

    for (let index = 0; index < steps; index += 1) {
        const position = steps === 1 ? 0 : (2 * index) / (steps - 1) - 1;
        if (Math.abs(position) < 0.000001) {
            colors.push([...clampedBase] as RgbColor);
            continue;
        }

        const curvedPosition = Math.sign(position) * Math.abs(position) ** 0.9;
        const targetLightness = Math.min(0.98, Math.max(0.02, lightness + curvedPosition * 0.22 * contrastScale));

        // Soften chroma at the extremes and tint neutral bases by temperature.
        const targetChroma =
            chroma * (1 - 0.18 * Math.abs(position)) +
            0.018 * Math.abs(position) * Math.min(1, Math.abs(temperature) / 45);
        const targetHue = hue + position * temperature;
        colors.push(oklchToRgb8(targetLightness, targetChroma, targetHue));
    }

    return colors;
}

export function rgbToHex(color: RgbColor): string {
    return `#${color.map((value) => Math.min(255, Math.max(0, Math.round(value))).toString(16).padStart(2, '0')).join('')}`;
}

export function hexToRgb(hex: string): RgbColor | undefined {
    const match = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(hex.trim());
    const digits = match?.[1];
    if (!digits) return undefined;
    const full = digits.length === 3 ? [...digits].map((digit) => digit + digit).join('') : digits;
    return [
        parseInt(full.slice(0, 2), 16),
        parseInt(full.slice(2, 4), 16),
        parseInt(full.slice(4, 6), 16),
    ];
}
