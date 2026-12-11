import { describe, it, expect } from "vitest";
import type { CatalogItem, CatalogSize } from "@/types/catalog.types";
import { directSelection, itemForSize, needsSizeStep } from "./filament-sizes";

const size = (variantId: string, label: string, weight: number, owned = 0): CatalogSize => ({
  variantId, label, weight, diameter: 1.75, emptySpoolWeight: 193, owned, status: "ACTIVE",
});

const colour: CatalogItem = {
  id: "v3", name: "Prusament PA11 CF Galaxy Black", brand: "Prusament", type: "filament",
  color: "Galaxy Black", colorHex: "#1A1A1A", material: "Nylon", line: "Prusament PA11 CF",
  status: "ACTIVE", owned: 2,
  sizes: [size("v3", "0.5 kg · 1.75 mm", 500), { ...size("v1", "1 kg · 1.75 mm", 1000, 2), productCode: "PRM-1" }],
};

describe("itemForSize", () => {
  it("builds the linkable item for one size, with the size in the name and no size list", () => {
    const item = itemForSize(colour, colour.sizes![1]);
    expect(item).toEqual({
      id: "v1", variantId: "v1", name: "Prusament PA11 CF Galaxy Black (1 kg · 1.75 mm)",
      brand: "Prusament", type: "filament", color: "Galaxy Black", colorHex: "#1A1A1A", material: "Nylon",
      line: "Prusament PA11 CF", weight: 1000, diameter: 1.75, emptySpoolWeight: 193, productCode: "PRM-1",
      status: "ACTIVE", owned: 2,
    });
    expect("sizes" in item).toBe(false);
  });

  it("keeps the inventory name within 128 characters and skips a missing label", () => {
    expect(itemForSize({ ...colour, name: "x".repeat(125) }, colour.sizes![0]).name).toHaveLength(128);
    expect(itemForSize(colour, { ...colour.sizes![0], label: null }).name).toBe("Prusament PA11 CF Galaxy Black");
  });
});

describe("directSelection", () => {
  it("selects paints as they are, a single size directly, and asks when there are several sizes", () => {
    const paint: CatalogItem = { id: "p1", name: "Abaddon Black", brand: "Warhammer", type: "paint", variantId: "p1" };
    expect(directSelection(paint)).toBe(paint);
    expect(needsSizeStep(paint)).toBe(false);

    const single = { ...colour, sizes: [colour.sizes![1]] };
    expect(directSelection(single)?.variantId).toBe("v1");
    expect(needsSizeStep(single)).toBe(false);

    expect(directSelection(colour)).toBeNull();
    expect(needsSizeStep(colour)).toBe(true);
  });
});
