import { describe, it, expect } from "vitest";
import { slugify, normalisePaintdexPaint } from "./normalise.js";
import type { PaintdexPaint } from "./paintdex/schema.js";

const paint: PaintdexPaint = { id: "army-painter-abomination-gore", name: "Abomination Gore", brand: "Army Painter", range: "Warpaints", type: "opaque", hex: "#A32F26", code: "WP1401", discontinued: false, metallic: false };
const slugs = new Map([["Army Painter|Warpaints", "warpaints"]]);

describe("slugify", () => {
  it("lowercases and hyphenates", () => expect(slugify("Scale 75")).toBe("scale-75"));
  it("strips accents and punctuation", () => expect(slugify("Coat d'Armes")).toBe("coat-d-armes"));
  it("handles multiple accents", () => expect(slugify("Vallejo Modél Çolor")).toBe("vallejo-model-color"));
});

describe("normalisePaintdexPaint", () => {
  it("maps fields and uses the range slug from ranges.json", () => {
    const n = normalisePaintdexPaint(paint, slugs);
    expect(n).toMatchObject({ externalId: paint.id, brandSlug: "army-painter", rangeSlug: "warpaints", rangeName: "Warpaints", paintType: "opaque", colorHex: "#A32F26", code: "WP1401" });
    expect(n.contentHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("falls back to a slug of the range name when ranges.json lacks it", () => {
    expect(normalisePaintdexPaint({ ...paint, range: "New Line" }, slugs).rangeSlug).toBe("new-line");
  });

  it("hash is stable and changes when content changes", () => {
    const a = normalisePaintdexPaint(paint, slugs).contentHash;
    expect(normalisePaintdexPaint({ ...paint }, slugs).contentHash).toBe(a);
    expect(normalisePaintdexPaint({ ...paint, hex: "#000000" }, slugs).contentHash).not.toBe(a);
  });
});
