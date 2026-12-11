import { describe, it, expect } from "vitest";
import { explorerQuery, parseExplorerFilters, sanitiseExplorerFilters } from "./paint-explorer.schema";
import type { ExplorerFilters } from "./paint-explorer.schema";
import type { ExplorerOptions } from "@/types/colour.types";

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

describe("sanitiseExplorerFilters", () => {
  const base: ExplorerFilters = { fresh: false, includeUnlisted: false, sort: "name", page: 1 };
  const options: ExplorerOptions = { brands: [{ id: "b1", name: "Vallejo" }], ranges: [{ id: "r1", name: "Model Color" }] };

  it("keeps a brand/range pair that matches the options", () => {
    expect(sanitiseExplorerFilters({ ...base, brandId: "b1", rangeId: "r1" }, options)).toEqual({ ...base, brandId: "b1", rangeId: "r1" });
  });

  it("drops a range left over from another brand", () => {
    expect(sanitiseExplorerFilters({ ...base, brandId: "b1", rangeId: "r-other-brand" }, options)).toEqual({
      ...base, brandId: "b1", rangeId: undefined,
    });
  });

  it("drops a range when no brand is selected", () => {
    expect(sanitiseExplorerFilters({ ...base, rangeId: "r1" }, { brands: options.brands, ranges: [] })).toEqual({
      ...base, brandId: undefined, rangeId: undefined,
    });
  });

  it("drops an unknown brand, and any range along with it", () => {
    // Options re-fetched for no brand (the caller's job once brandId drops): ranges is empty.
    expect(
      sanitiseExplorerFilters({ ...base, brandId: "unknown", rangeId: "r1" }, { brands: options.brands, ranges: [] }),
    ).toEqual({ ...base, brandId: undefined, rangeId: undefined });
  });
});
