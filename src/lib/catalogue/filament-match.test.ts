import { describe, it, expect } from "vitest";
import { suggestFilamentMatches, type FilamentCatalogueEntry } from "./filament-match";

const spool = {
  id: "f1", name: "Prusament PLA Galaxy Black", brand: "Prusament", material: "PLA", color: "Galaxy Black",
  colorHex: "#1C1C1C", diameter: 1.75, spoolWeight: 1000,
};

function entry(over: Partial<FilamentCatalogueEntry>): FilamentCatalogueEntry {
  return {
    variantId: "v1", productName: "Galaxy Black", brandName: "Prusament", rangeName: "PLA", material: "PLA",
    label: "1 kg · 1.75 mm", colorHex: "#1E1E1E", diameterMm: 1.75, netWeightG: 1000, ...over,
  };
}

describe("suggestFilamentMatches", () => {
  it("matches on brand, material, colour name, diameter and weight", () => {
    const res = suggestFilamentMatches([spool], [entry({})]);
    expect(res).toHaveLength(1);
    expect(res[0]).toMatchObject({ filamentId: "f1", filamentName: spool.name, filamentColorHex: "#1C1C1C" });
    expect(res[0].candidates.map((c) => c.variantId)).toEqual(["v1"]);
  });

  it("ignores case, spacing and punctuation in brand and colour", () => {
    const res = suggestFilamentMatches([{ ...spool, brand: "PRUSAMENT", color: "galaxy-black" }], [entry({})]);
    expect(res[0].candidates).toHaveLength(1);
  });

  it("maps the OFD material onto the app material (PLA+ is PLA)", () => {
    const res = suggestFilamentMatches([spool], [entry({ material: "PLA+" })]);
    expect(res[0].candidates[0].material).toBe("PLA+");
  });

  it.each([
    ["another brand", { brandName: "Hatchbox" }],
    ["another material", { material: "PETG" }],
    ["another colour", { productName: "Galaxy Purple" }],
    ["another diameter", { diameterMm: 2.85 }],
    ["an unknown diameter", { diameterMm: null }],
    ["another known weight", { netWeightG: 2000 }],
  ])("does not suggest %s", (_label, over) => {
    expect(suggestFilamentMatches([spool], [entry(over)])).toEqual([]);
  });

  it("accepts an unknown catalogue weight", () => {
    expect(suggestFilamentMatches([spool], [entry({ netWeightG: null })])[0].candidates).toHaveLength(1);
  });

  it("accepts any size when the spool weight is not known", () => {
    expect(suggestFilamentMatches([{ ...spool, spoolWeight: 0 }], [entry({ netWeightG: 2000 })])[0].candidates).toHaveLength(1);
  });

  it("ranks the exact material first and keeps at most five candidates", () => {
    const many = [
      entry({ variantId: "plus", material: "PLA+", rangeName: "A" }),
      ...Array.from({ length: 6 }, (_, i) => entry({ variantId: `v${i}`, rangeName: `R${i}` })),
    ];
    const c = suggestFilamentMatches([spool], many)[0].candidates;
    expect(c).toHaveLength(5);
    expect(c[0].variantId).toBe("v0");
    expect(c.map((x) => x.variantId)).not.toContain("plus");
  });

  it("skips filaments with no candidate", () => {
    expect(suggestFilamentMatches([spool], [])).toEqual([]);
  });
});
