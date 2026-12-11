import { describe, it, expect } from "vitest";
import { parseGapFilters } from "./colour-gaps.schema";

describe("parseGapFilters", () => {
  it("defaults to opaque with no brand or type filter", () => {
    expect(parseGapFilters({})).toEqual({ specialty: "OPAQUE", brandIds: [], paintTypes: [] });
  });

  it("keeps valid repeated values, de-duplicated, and drops invalid ones", () => {
    expect(
      parseGapFilters({ specialty: "METALLIC", brand: ["b1", "b1", "", "x".repeat(65), "b2"], type: ["wash", "paste", "ink"] }),
    ).toEqual({ specialty: "METALLIC", brandIds: ["b1", "b2"], paintTypes: ["wash", "ink"] });
  });

  it("never offers NONE, which cannot match anything", () => {
    expect(parseGapFilters({ specialty: "NONE" }).specialty).toBe("OPAQUE");
  });
});
