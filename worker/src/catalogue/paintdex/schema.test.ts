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

  it("skips a record with hostile type, without throwing", () => {
    const r = parsePaintdexFile([good, { ...good, id: "hostile", type: { toString: 1 } }], "f.json");
    expect(r.paints).toHaveLength(1);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0].message).toMatch(/type/);
  });

  it("accepts lowercase hex and returns it uppercase", () => {
    const r = parsePaintdexFile([{ ...good, hex: "#a32f26" }], "f.json");
    expect(r.paints[0].hex).toBe("#A32F26");
    expect(r.errors).toEqual([]);
  });

  it("rejects a brand that slugifies to empty or too long", () => {
    const r = parsePaintdexFile([{ ...good, brand: "???" }], "f.json");
    expect(r.paints).toHaveLength(0);
    expect(r.errors[0].message).toBe("invalid brand");
  });

  it("reports an error with id: null when id doesn't match ID_RE", () => {
    const r = parsePaintdexFile([{ ...good, id: "BAD ID!!" }], "f.json");
    expect(r.paints).toHaveLength(0);
    expect(r.errors).toEqual([{ file: "f.json", id: null, message: expect.stringContaining("invalid id") }]);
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

  it("skips an entry with an invalid slug", () => {
    const ranges = parsePaintdexRanges({
      ranges: { "Army Painter": { Good: { slug: "good", line: null, format: null, defaultType: "opaque" }, Bad: { slug: "Not A Slug!!", line: null, format: null, defaultType: "opaque" } } },
      exceptions: {},
    });
    expect(ranges).toHaveLength(1);
    expect(ranges[0].name).toBe("Good");
  });

  it("trims brand and range names", () => {
    const ranges = parsePaintdexRanges({
      ranges: { " Pad ": { " Pad ": { slug: "pad", line: null, format: null } } },
      exceptions: {},
    });
    expect(ranges).toEqual([{ brand: "Pad", name: "Pad", slug: "pad", line: null, format: null, discontinued: false }]);
  });

  it("nulls a format longer than 32 chars", () => {
    const ranges = parsePaintdexRanges({
      ranges: { "Brand": { "Range": { slug: "range", line: "line", format: "a".repeat(40) } } },
      exceptions: {},
    });
    expect(ranges[0].format).toBeNull();
  });

  it("skips a non-object def without throwing", () => {
    const ranges = parsePaintdexRanges({
      ranges: { "Brand": { "Good": { slug: "good" }, "Bad": null } },
      exceptions: {},
    });
    expect(ranges).toHaveLength(1);
    expect(ranges[0].name).toBe("Good");
  });
});
