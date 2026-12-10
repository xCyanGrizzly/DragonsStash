import { describe, it, expect } from "vitest";
import { toInventoryPrefill } from "./prefill";

const base = {
  catalogueProductName: null,
  material: null,
  diameter: null,
  spoolWeight: null,
  emptySpoolWeight: null,
  line: null,
  volume: null,
};

describe("toInventoryPrefill", () => {
  it("carries the catalogue link, colour and line for a linked paint, and never a cost", () => {
    const p = toInventoryPrefill({
      ...base,
      kind: "PAINT",
      name: "Abaddon Black",
      brand: "Warhammer",
      colorHex: "#231F20",
      catalogueVariantId: "v1",
      line: "Base",
      volume: 12,
    });
    expect(p).toEqual({
      name: "Abaddon Black", brand: "Warhammer", color: "Abaddon Black", colorHex: "#231F20",
      catalogueVariantId: "v1", line: "Base", volume: 12,
    });
    expect(Object.keys(p)).not.toContain("cost");
  });

  it("carries material, diameter and spool weights for a linked filament, using the catalogue product name as colour", () => {
    const p = toInventoryPrefill({
      ...base,
      kind: "FILAMENT",
      name: "Reinforced3D Prusament PETG Galaxy Black (750g · 2.85mm)",
      brand: "Reinforced3D",
      colorHex: "#111111",
      catalogueVariantId: "v9",
      catalogueProductName: "Galaxy Black",
      material: "PETG-CF",
      diameter: 2.85,
      spoolWeight: 750,
      emptySpoolWeight: 220,
    });
    expect(p).toEqual({
      name: "Reinforced3D Prusament PETG Galaxy Black (750g · 2.85mm)",
      brand: "Reinforced3D",
      color: "Galaxy Black",
      colorHex: "#111111",
      catalogueVariantId: "v9",
      material: "PETG",
      diameter: 2.85,
      spoolWeight: 750,
      emptySpoolWeight: 220,
    });
    expect(Object.keys(p)).not.toContain("cost");
  });

  it("trims to the inventory column widths and leaves colour, material and weights empty for an entry without a catalogue variant", () => {
    const p = toInventoryPrefill({
      ...base,
      kind: "FILAMENT",
      name: "x".repeat(160),
      brand: "b".repeat(128),
      colorHex: null,
      catalogueVariantId: null,
    });
    expect(p.name).toHaveLength(128);
    expect(p.brand).toHaveLength(64);
    expect(p.color).toBeUndefined();
    expect(p.colorHex).toBeUndefined();
    expect(p.catalogueVariantId).toBeUndefined();
    expect(p.material).toBeUndefined();
    expect(p.diameter).toBeUndefined();
    expect(p.spoolWeight).toBeUndefined();
    expect(p.emptySpoolWeight).toBeUndefined();
    expect(Object.keys(p)).not.toContain("cost");
  });

  it("slices the paint line to 64 chars to match the Paint.line column width", () => {
    const longRangeName = "x".repeat(100);
    const p = toInventoryPrefill({
      ...base,
      kind: "PAINT",
      name: "Red Paint",
      brand: "Brand",
      colorHex: "#FF0000",
      catalogueVariantId: "v1",
      line: longRangeName,
      volume: 15,
    });
    expect(p.line).toHaveLength(64);
    expect(p.line).toBe("x".repeat(64));
  });
});
