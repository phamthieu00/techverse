/**
 * Two questions about a palette, answered with published formulas: does each
 * colour stand out from the background (WCAG 2.2 contrast ratio), and do the
 * colours stay apart for a reader with red-green colour blindness (the
 * Machado, Oliveira and Fernandes 2009 simulation of full deuteranopia, then a
 * CIE 1976 colour difference in L*a*b*)?
 *
 * Simplification: ΔE*ab 1976 is an old and simple distance, and the limit used
 * here is this building's own. It ranks palettes; it is not a standard.
 */

export const BACKGROUND = '#FFFFFF';
/** WCAG 2.2 success criterion 1.4.11, level AA. */
export const MIN_CONTRAST = 3;
/** Below this ΔE, two thin lines are easy to confuse. A teaching threshold, not part of WCAG. */
export const MIN_DISTANCE = 30;

type Triple = [number, number, number];

const channels = (hex: string): Triple => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Triple;

/** sRGB channel to linear light. The specification says 0.04045; for 8-bit colours WCAG's older 0.03928 gives the same result. */
const linear = (channel: number) => (channel / 255 <= 0.04045 ? channel / 255 / 12.92 : ((channel / 255 + 0.055) / 1.055) ** 2.4);

function encode(light: number): number {
  const clamped = Math.min(1, Math.max(0, light));
  return Math.round(255 * (clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055));
}

const linearRgb = (hex: string) => channels(hex).map(linear) as Triple;
const apply = (matrix: Triple[], [r, g, b]: Triple) => matrix.map((row) => row[0] * r + row[1] * g + row[2] * b) as Triple;

export function luminance(hex: string): number {
  const [r, g, b] = linearRgb(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** From 1 (identical) to 21 (black on white). */
export function contrastRatio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Machado et al. 2009, deuteranomaly at severity 1.0, for linear RGB. */
const DEUTERANOPIA: Triple[] = [
  [0.367322, 0.860646, -0.227968],
  [0.280085, 0.672501, 0.047413],
  [-0.01182, 0.04294, 0.968881],
];

/** Roughly what a reader without working green cones sees. */
export function asDeuteranope(hex: string): string {
  return `#${apply(DEUTERANOPIA, linearRgb(hex)).map((light) => encode(light).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

/** Linear sRGB to CIE XYZ (D65), each row divided by the white point. */
const TO_XYZ: Triple[] = [
  [0.4124564 / 0.95047, 0.3575761 / 0.95047, 0.1804375 / 0.95047],
  [0.2126729, 0.7151522, 0.072175],
  [0.0193339 / 1.08883, 0.119192 / 1.08883, 0.9503041 / 1.08883],
];

function toLab(hex: string): Triple {
  const [x, y, z] = apply(TO_XYZ, linearRgb(hex)).map((t) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116));
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** ΔE*ab, CIE 1976: 0 is identical, black to white is 100. */
export function difference(a: string, b: string): number {
  const [first, second] = [toLab(a), toLab(b)];
  return Math.hypot(...first.map((value, index) => value - second[index]));
}

export type PaletteName = 'traffic' | 'safe' | 'pastel';

/** In branch order: Hà Nội, Đà Nẵng, TP.HCM. */
export const PALETTES: Record<PaletteName, [string, string, string]> = {
  traffic: ['#2E7D32', '#F9A825', '#C62828'],
  // Blue, bluish green and vermillion from the Okabe-Ito palette.
  safe: ['#0072B2', '#009E73', '#D55E00'],
  pastel: ['#A7D8F0', '#F5C6AA', '#BFE3C0'],
};

export interface PaletteReport {
  colours: { hex: string; contrast: number; deuteranope: string }[];
  minContrast: number;
  /** Smallest difference between two colours, with full colour vision and with deuteranopia. */
  closest: number;
  closestDeuteranope: number;
}

export function inspectPalette(name: PaletteName): PaletteReport {
  const hexes = PALETTES[name];
  const pairs: [string, string][] = [[hexes[0], hexes[1]], [hexes[0], hexes[2]], [hexes[1], hexes[2]]];
  const colours = hexes.map((hex) => ({ hex, contrast: contrastRatio(hex, BACKGROUND), deuteranope: asDeuteranope(hex) }));
  return {
    colours,
    minContrast: Math.min(...colours.map((colour) => colour.contrast)),
    closest: Math.min(...pairs.map(([a, b]) => difference(a, b))),
    closestDeuteranope: Math.min(...pairs.map(([a, b]) => difference(asDeuteranope(a), asDeuteranope(b)))),
  };
}
