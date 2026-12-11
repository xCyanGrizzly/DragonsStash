import { describe, it, expect } from "vitest";
import { hexToOklab, oklabToOklch, oklchToOklab, deltaE, isHexColour } from "./oklab";
import { colourFamily, lightnessBand } from "./classify";

/**
 * Golden vectors: hex → OKLab L, a, b, OKLCh C, h, family, band. Tolerance 1e-4.
 * The SAME table is in worker/src/catalogue/colour.test.ts; keep the two identical.
 */
const GOLDEN: [string, number, number, number, number, number, string, string][] = [
  ["#000000", 0, 0, 0, 0, 0, "black", "dark"],
  ["#FFFFFF", 1, 0, 0, 0, 0, "white", "light"],
  ["#808080", 0.599871, 0, 0, 0, 0, "grey", "mid"],
  ["#FF0000", 0.627955, 0.224863, 0.125846, 0.257683, 29.233885, "red", "mid"],
  ["#00FF00", 0.86644, -0.233888, 0.179498, 0.294827, 142.495339, "green", "light"],
  ["#0000FF", 0.452014, -0.032457, -0.311528, 0.313214, 264.052021, "blue", "mid"],
  ["#FFFF00", 0.967983, -0.071369, 0.19857, 0.211006, 109.769232, "yellow", "light"],
  ["#00FFFF", 0.905399, -0.149444, -0.039398, 0.15455, 194.768948, "teal", "light"],
  ["#FF00FF", 0.701674, 0.274566, -0.169156, 0.322491, 328.363418, "purple", "light"],
  ["#FFA500", 0.792688, 0.056611, 0.161385, 0.171026, 70.66992, "orange", "light"],
  ["#8B4513", 0.470784, 0.070809, 0.08696, 0.112142, 50.845224, "brown", "mid"],
  ["#231F20", 0.24419, 0.00638, 0.000066, 0.00638, 0.593624, "black", "dark"],
  ["#0D407F", 0.378022, -0.027512, -0.115424, 0.118658, 256.593558, "blue", "dark"],
  ["#E8B5CE", 0.826229, 0.065552, -0.014309, 0.067095, 347.686132, "pink", "light"],
  ["#FFC0CB", 0.867738, 0.07298, 0.009071, 0.073542, 7.085514, "pink", "light"],
  ["#800080", 0.420914, 0.164704, -0.101472, 0.193453, 328.363418, "purple", "dark"],
  ["#008080", 0.543123, -0.089647, -0.023634, 0.09271, 194.768948, "teal", "mid"],
  ["#9A1115", 0.438881, 0.150416, 0.076518, 0.16876, 26.962663, "brown", "dark"],
  ["#DC143C", 0.571189, 0.208438, 0.076225, 0.221938, 20.087367, "red", "mid"],
  ["#2F4F4F", 0.402963, -0.036306, -0.010245, 0.037724, 195.757696, "grey", "dark"],
  ["#A32F26", 0.481604, 0.134885, 0.073519, 0.153619, 28.59261, "brown", "mid"],
  ["#3D3E3D", 0.362532, -0.001782, 0.001223, 0.002161, 145.530794, "grey", "dark"],
  // Linear segment of the sRGB gamma curve (channels 0x01-0x0A use c / 12.92), plus the first
  // channel value on the power branch (0x0B), so the low end of the curve is exercised too.
  ["#0A0A0A", 0.144788, 0, 0, 0, 0, "black", "dark"],
  ["#050A08", 0.13734, -0.010671, 0.00173, 0.01081, 170.790258, "black", "dark"],
  ["#0B0B0B", 0.149577, 0, 0, 0, 0, "black", "dark"],
];

/** ΔE samples: [from, to, ΔE]. */
const DELTA_E: [string, string, number][] = [
  ["#FF0000", "#FE0000", 0.002019],
  ["#FF0000", "#F00000", 0.03045],
  ["#FF0000", "#E00000", 0.063329],
  ["#FF0000", "#DC143C", 0.077165],
  ["#FF0000", "#C00000", 0.130462],
  ["#000000", "#FFFFFF", 1],
  ["#0D407F", "#0F4585", 0.017147],
  ["#0D407F", "#1B4F8F", 0.051304],
  ["#0D407F", "#2A5C9E", 0.097138],
  ["#0D407F", "#3D6DB0", 0.155416],
];

const TOL = 1e-4;

describe("OKLab", () => {
  it("matches the golden vectors", () => {
    for (const [hex, L, a, b, C, h, family, band] of GOLDEN) {
      const lab = hexToOklab(hex)!;
      const lch = oklabToOklch(lab);
      expect(Math.abs(lab.L - L), `${hex} L`).toBeLessThan(TOL);
      expect(Math.abs(lab.a - a), `${hex} a`).toBeLessThan(TOL);
      expect(Math.abs(lab.b - b), `${hex} b`).toBeLessThan(TOL);
      expect(Math.abs(lch.C - C), `${hex} C`).toBeLessThan(TOL);
      expect(Math.abs(lch.h - h), `${hex} h`).toBeLessThan(TOL);
      expect(colourFamily(lch), `${hex} family`).toBe(family);
      expect(lightnessBand(lab.L), `${hex} band`).toBe(band);
    }
  });

  it("computes ΔE as the OKLab distance", () => {
    for (const [from, to, expected] of DELTA_E) {
      expect(Math.abs(deltaE(hexToOklab(from)!, hexToOklab(to)!) - expected), `${from}→${to}`).toBeLessThan(TOL);
    }
    expect(deltaE(hexToOklab("#123456")!, hexToOklab("#123456")!)).toBe(0);
  });

  it("accepts lower-case hex and rejects anything that is not #RRGGBB", () => {
    expect(hexToOklab("#ff0000")).toEqual(hexToOklab("#FF0000"));
    for (const bad of [null, undefined, "", "#FFF", "FF0000", "#GG0000", "#FF00000", "red"]) {
      expect(hexToOklab(bad), String(bad)).toBeNull();
      expect(isHexColour(bad)).toBe(false);
    }
    expect(isHexColour("#a1B2c3")).toBe(true);
  });

  it("defines hue as 0 below a chroma of 1e-4", () => {
    expect(oklabToOklch({ L: 0.5, a: 0.00005, b: -0.00005 }).h).toBe(0);
    expect(oklabToOklch({ L: 0.5, a: 0, b: -0.001 }).h).toBeCloseTo(270, 6);
  });

  it("round-trips OKLCh back to OKLab", () => {
    const lab = hexToOklab("#0D407F")!;
    const back = oklchToOklab(oklabToOklch(lab));
    expect(Math.abs(back.L - lab.L)).toBeLessThan(1e-12);
    expect(Math.abs(back.a - lab.a)).toBeLessThan(1e-12);
    expect(Math.abs(back.b - lab.b)).toBeLessThan(1e-12);
  });
});
