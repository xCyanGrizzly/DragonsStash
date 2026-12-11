/**
 * Worker copy of the app's colour rules (src/lib/colour/oklab.ts + classify.ts). The worker cannot
 * import the app, so this is a deliberate copy: both are pinned to the same golden vectors. Change
 * one, change both.
 */
export interface Oklab {
  L: number;
  a: number;
  b: number;
}

export interface Oklch {
  L: number;
  C: number;
  h: number;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

function linear(hex: string, index: number): number {
  const c = parseInt(hex.slice(index, index + 2), 16) / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function hexToOklab(hex: string | null | undefined): Oklab | null {
  if (typeof hex !== "string" || !HEX.test(hex)) return null;
  const r = linear(hex, 1);
  const g = linear(hex, 3);
  const b = linear(hex, 5);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

export function oklabToOklch(c: Oklab): Oklch {
  const C = Math.hypot(c.a, c.b);
  if (C < 1e-4) return { L: c.L, C, h: 0 };
  const h = (Math.atan2(c.b, c.a) * 180) / Math.PI;
  return { L: c.L, C, h: h < 0 ? h + 360 : h };
}

/** Normalises a hue to 0..360 (wrapping); a non-finite hue (e.g. NaN) becomes 0. */
function normaliseHue(h: number): number {
  if (!Number.isFinite(h)) return 0;
  return ((h % 360) + 360) % 360;
}

export function colourFamily(c: Oklch): string {
  if (c.C < 0.04) return c.L < 0.3 ? "black" : c.L >= 0.85 ? "white" : "grey";
  const h = normaliseHue(c.h);
  let family =
    h >= 335 || h < 15 ? "pink"
    : h < 45 ? "red"
    : h < 75 ? "orange"
    : h < 115 ? "yellow"
    : h < 165 ? "green"
    : h < 215 ? "teal"
    : h < 280 ? "blue"
    : "purple";
  if ((family === "red" || family === "orange") && c.L < 0.55) family = "brown";
  return family;
}

export function lightnessBand(L: number): string {
  return L < 0.45 ? "dark" : L < 0.7 ? "mid" : "light";
}

export interface VariantColour {
  oklabL: number | null;
  oklabA: number | null;
  oklabB: number | null;
  oklchC: number | null;
  oklchH: number | null;
  colourFamily: string | null;
  lightnessBand: string | null;
  colourComputedFrom: string | null;
}

/** The product_variants colour columns for a hex. `colourComputedFrom` is always the input. */
export function computeVariantColour(hex: string | null): VariantColour {
  const lab = hexToOklab(hex);
  if (!lab) {
    return {
      oklabL: null, oklabA: null, oklabB: null, oklchC: null, oklchH: null,
      colourFamily: null, lightnessBand: null, colourComputedFrom: hex,
    };
  }
  const lch = oklabToOklch(lab);
  return {
    oklabL: lab.L, oklabA: lab.a, oklabB: lab.b, oklchC: lch.C, oklchH: lch.h,
    colourFamily: colourFamily(lch), lightnessBand: lightnessBand(lab.L), colourComputedFrom: hex,
  };
}
