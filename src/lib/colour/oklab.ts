/** OKLab (Björn Ottosson), sRGB D65. L in 0..1; a, b roughly -0.4..0.4. */
export interface Oklab {
  L: number;
  a: number;
  b: number;
}

/** Polar OKLab. C ≥ 0; h in degrees 0..360 (0 when C < 1e-4). */
export interface Oklch {
  L: number;
  C: number;
  h: number;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

export function isHexColour(value: unknown): value is string {
  return typeof value === "string" && HEX.test(value);
}

/** sRGB channel (0..255 from two hex digits) → linear light. */
function linear(hex: string, index: number): number {
  const c = parseInt(hex.slice(index, index + 2), 16) / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** #RRGGBB → OKLab. Null for anything else: a paint without a valid hex is "colour unknown". */
export function hexToOklab(hex: string | null | undefined): Oklab | null {
  if (!isHexColour(hex)) return null;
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

export function oklchToOklab(c: Oklch): Oklab {
  const rad = (c.h * Math.PI) / 180;
  return { L: c.L, a: c.C * Math.cos(rad), b: c.C * Math.sin(rad) };
}

/** ΔE = Euclidean distance in OKLab. */
export function deltaE(x: Oklab, y: Oklab): number {
  return Math.hypot(x.L - y.L, x.a - y.a, x.b - y.b);
}
