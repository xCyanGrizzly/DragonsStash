import { describe, it, expect } from "vitest";
import { paintTypeToFinish } from "./paint-type";

describe("paintTypeToFinish", () => {
  it.each([
    ["opaque", false, "Matte"],
    ["opaque", true, "Metallic"],
    ["contrast", false, "Contrast"],
    ["wash", false, "Wash"],
    ["ink", false, "Ink"],
    ["primer", false, "Primer"],
    ["varnish", false, "Varnish"],
    ["glaze", false, "Other"],
    ["medium", false, "Other"],
    ["technical", false, "Other"],
    [null, false, "Matte"],
  ])("%s (metallic=%s) → %s", (type, metallic, finish) => {
    expect(paintTypeToFinish(type, metallic)).toBe(finish);
  });
});
