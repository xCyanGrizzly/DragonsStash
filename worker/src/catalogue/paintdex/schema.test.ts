import { describe, it, expect } from "vitest";
import { parsePaintdexFile, parsePaintdexRanges } from "./schema.js";

const good = { id: "army-painter-abomination-gore", name: "Abomination Gore", brand: "Army Painter", range: "Warpaints", type: "opaque", hex: "#A32F26", code: "WP1401", discontinued: false };

describe("parsePaintdexFile", () => {
  it("accepts a valid record and defaults metallic to false", () => {
    const r = parsePaintdexFile([good], "army-painter.json");
    expect(r.errors).toEqual([]);
    expect(r.paints).toEqual([{ ...good, metallic: false }]);
  });

  it("skips an invalid record and reports it with its id", () => {
    const r = parsePaintdexFile([good, { ...good, id: "bad-one", hex: "red" }], "f.json");
    expect(r.paints).toHaveLength(1);
    expect(r.errors).toEqual([{ file: "f.json", id: "bad-one", message: expect.stringContaining("hex") }]);
  });

  it("rejects unknown types", () => {
    const r = parsePaintdexFile([{ ...good, type: "glitter" }], "f.json");
    expect(r.paints).toHaveLength(0);
    expect(r.errors[0].message).toMatch(/type/);
  });

  it("reports a non-array file as one error", () => {
    const r = parsePaintdexFile({ nope: true }, "f.json");
    expect(r.paints).toEqual([]);
    expect(r.errors).toEqual([{ file: "f.json", id: null, message: "file is not a JSON array" }]);
  });
});

describe("parsePaintdexRanges", () => {
  it("flattens brand → range map", () => {
    const ranges = parsePaintdexRanges({
      ranges: { "Army Painter": { Warpaints: { slug: "warpaints", line: "warpaints", format: "brush", defaultType: "opaque" } } },
      exceptions: {},
    });
    expect(ranges).toEqual([{ brand: "Army Painter", name: "Warpaints", slug: "warpaints", line: "warpaints", format: "brush", discontinued: false }]);
  });

  it("throws when the ranges object is missing", () => {
    expect(() => parsePaintdexRanges({})).toThrow(/ranges/);
  });
});
