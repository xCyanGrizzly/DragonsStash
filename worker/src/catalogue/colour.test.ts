import { describe, it, expect } from "vitest";
import { hexToOklab, oklabToOklch, colourFamily, lightnessBand, computeVariantColour } from "./colour.js";

/**
 * Golden vectors: hex → OKLab L, a, b, OKLCh C, h, family, band. Tolerance 1e-4.
 * The SAME table is in src/lib/colour/oklab.test.ts; keep the two identical.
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

const TOL = 1e-4;

describe("worker colour mirror", () => {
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

  it("computes every stored column from a hex", () => {
    const c = computeVariantColour("#FF0000");
    expect(c.colourComputedFrom).toBe("#FF0000");
    expect(c.colourFamily).toBe("red");
    expect(c.lightnessBand).toBe("mid");
    expect(c.oklabL).toBeCloseTo(0.627955, 4);
    expect(c.oklabA).toBeCloseTo(0.224863, 4);
    expect(c.oklabB).toBeCloseTo(0.125846, 4);
    expect(c.oklchC).toBeCloseTo(0.257683, 4);
    expect(c.oklchH).toBeCloseTo(29.233885, 4);
  });

  it("stores nulls but remembers the source for a missing or invalid hex", () => {
    const empty = { oklabL: null, oklabA: null, oklabB: null, oklchC: null, oklchH: null, colourFamily: null, lightnessBand: null };
    expect(computeVariantColour(null)).toEqual({ ...empty, colourComputedFrom: null });
    // Remembering the bad value stops the post-sync fill from retrying it forever.
    expect(computeVariantColour("#F00")).toEqual({ ...empty, colourComputedFrom: "#F00" });
  });
});
