import { describe, it, expect } from "vitest";
import { catalogCountLabel, CATALOG_DISPLAY_LIMIT } from "./count-label";

describe("catalogCountLabel", () => {
  it("states the true total when everything is shown", () => {
    expect(catalogCountLabel(1, 1)).toBe("1 product");
    expect(catalogCountLabel(37, 37)).toBe("37 products");
  });
  it("says how many are shown out of how many when the list is capped", () => {
    expect(catalogCountLabel(CATALOG_DISPLAY_LIMIT, 7612)).toBe("Showing 200 of 7612 — search or pick a brand to narrow");
  });
});
