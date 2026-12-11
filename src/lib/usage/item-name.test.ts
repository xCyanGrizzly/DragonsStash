import { describe, it, expect } from "vitest";
import { usageItemName } from "./item-name";

describe("usageItemName", () => {
  it("prefers the live item name", () => {
    expect(usageItemName({ itemName: "Old name", paint: { name: "Abaddon Black" } })).toBe("Abaddon Black");
    expect(usageItemName({ itemName: null, filament: { name: "PLA Basic" } })).toBe("PLA Basic");
  });

  it("falls back to the stored name with (deleted)", () => {
    expect(usageItemName({ itemName: "Abaddon Black", paint: null, filament: null, resin: null, supply: null })).toBe("Abaddon Black (deleted)");
    expect(usageItemName({ itemName: null })).toBe("Unknown item (deleted)");
  });
});
