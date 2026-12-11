import { describe, it, expect } from "vitest";
import { explorerQuery, parseExplorerFilters } from "./paint-explorer.schema";

describe("parseExplorerFilters", () => {
  it("keeps valid values and drops invalid ones", () => {
    expect(
      parseExplorerFilters({
        brand: "b1", range: "", type: "wash", specialty: "METALLIC", family: "blue", band: "light",
        own: "owned", fresh: "1", unlisted: "1", sort: "hue", page: "3",
      }),
    ).toEqual({
      brandId: "b1", rangeId: undefined, paintType: "wash", specialty: "METALLIC", family: "blue", band: "light",
      ownership: "owned", fresh: true, includeUnlisted: true, sort: "hue", page: 3,
    });

    expect(
      parseExplorerFilters({
        brand: "x".repeat(65), type: "paste", specialty: "SHINY", family: "beige", band: "neon",
        own: "all", sort: "price", page: "0", fresh: "yes",
      }),
    ).toEqual({
      brandId: undefined, rangeId: undefined, paintType: undefined, specialty: undefined, family: undefined, band: undefined,
      ownership: undefined, fresh: false, includeUnlisted: false, sort: "name", page: 1,
    });
  });

  it("ignores repeated parameters", () => {
    expect(parseExplorerFilters({ brand: ["a", "b"] }).brandId).toBeUndefined();
  });

  it("serialises only the set filters, so links round-trip", () => {
    const f = parseExplorerFilters({ family: "blue", fresh: "1", sort: "hue", page: "2" });
    expect(explorerQuery(f)).toBe("family=blue&fresh=1&sort=hue&page=2");
    expect(explorerQuery({ ...f, page: 1, sort: "name" })).toBe("family=blue&fresh=1");
    expect(parseExplorerFilters(Object.fromEntries(new URLSearchParams(explorerQuery(f))))).toEqual(f);
  });
});
