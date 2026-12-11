import { describe, it, expect } from "vitest";
import { normaliseBrand, normaliseName, suggestPaintMatches } from "./match";

describe("normaliseBrand", () => {
  it.each([
    ["Citadel", "warhammer"],
    ["Warhammer", "warhammer"],
    ["The Army Painter", "armypainter"],
    ["Army Painter", "armypainter"],
    ["AMMO by MIG", "mig"],
    ["Mig", "mig"],
    ["P3 (Privateer Press)", "p3"],
    ["Scale75", "scale75"],
    ["Scale 75", "scale75"],
    ["Reaper", "reaper"],
  ])("%s → %s", (input, out) => expect(normaliseBrand(input)).toBe(out));
});

describe("normaliseName", () => {
  it("ignores case, accents, punctuation and spacing", () => {
    expect(normaliseName("Abaddon  Black!")).toBe(normaliseName("abaddon black"));
    expect(normaliseName("Nuln Oil (Gloss)")).toBe("nulnoilgloss");
    expect(normaliseName("Rhinox Hide")).not.toBe(normaliseName("Rhinox Hyde"));
    expect(normaliseName("Modél Çolor")).toBe("modelcolor");
  });
});

const cat = [
  { variantId: "v-abaddon", productName: "Abaddon Black", brandName: "Warhammer", rangeName: "Base", colorHex: "#231F20" },
  { variantId: "v-black-ap", productName: "Matt Black", brandName: "Army Painter", rangeName: "Warpaints", colorHex: "#000000" },
  { variantId: "v-black-vj", productName: "Matt Black", brandName: "Vallejo", rangeName: "Model Color", colorHex: "#000000" },
];

describe("suggestPaintMatches", () => {
  it("finds an exact brand+name match through brand aliases", () => {
    const [s] = suggestPaintMatches([{ id: "p1", name: "Abaddon Black", brand: "Citadel", colorHex: "#000000" }], cat);
    expect(s.candidates).toEqual([expect.objectContaining({ variantId: "v-abaddon", confidence: "exact" })]);
  });

  it("puts exact matches before name-only matches", () => {
    const [s] = suggestPaintMatches([{ id: "p1", name: "Matt Black", brand: "The Army Painter", colorHex: "#000000" }], cat);
    expect(s.candidates.map((c) => [c.variantId, c.confidence])).toEqual([
      ["v-black-ap", "exact"],
      ["v-black-vj", "name"],
    ]);
  });

  it("omits paints with no candidates", () => {
    expect(suggestPaintMatches([{ id: "p1", name: "Homebrew Mix", brand: "Me", colorHex: "#123456" }], cat)).toEqual([]);
  });

  it("caps candidates at five per paint", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ variantId: `v${i}`, productName: "Black", brandName: `B${i}`, rangeName: null, colorHex: null }));
    const [s] = suggestPaintMatches([{ id: "p1", name: "Black", brand: "Other", colorHex: "#000000" }], many);
    expect(s.candidates).toHaveLength(5);
  });
});
