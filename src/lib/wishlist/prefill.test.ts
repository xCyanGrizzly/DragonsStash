import { describe, it, expect } from "vitest";
import { toInventoryPrefill } from "./prefill";

describe("toInventoryPrefill", () => {
  it("carries the catalogue link and colour for a linked paint, and never a cost", () => {
    const p = toInventoryPrefill({ kind: "PAINT", name: "Abaddon Black", brand: "Warhammer", colorHex: "#231F20", catalogueVariantId: "v1" });
    expect(p).toEqual({ name: "Abaddon Black", brand: "Warhammer", color: "Abaddon Black", colorHex: "#231F20", catalogueVariantId: "v1" });
    expect(Object.keys(p)).not.toContain("cost");
  });

  it("trims to the inventory column widths and leaves colour empty for non-paints", () => {
    const p = toInventoryPrefill({ kind: "FILAMENT", name: "x".repeat(160), brand: "b".repeat(128), colorHex: null, catalogueVariantId: null });
    expect(p.name).toHaveLength(128);
    expect(p.brand).toHaveLength(64);
    expect(p.color).toBeUndefined();
    expect(p.colorHex).toBeUndefined();
    expect(p.catalogueVariantId).toBeUndefined();
  });
});
