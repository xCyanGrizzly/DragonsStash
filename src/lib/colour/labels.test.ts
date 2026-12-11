import { describe, it, expect } from "vitest";
import { SPECIALTY_LABELS, formatDeltaE, matchLabel } from "./labels";
import { SPECIALTY_CLASSES } from "./specialty";

describe("colour labels", () => {
  it("formats ΔE to two decimals", () => {
    expect(formatDeltaE(0.137)).toBe("ΔE 0.14");
    expect(formatDeltaE(0)).toBe("ΔE 0.00");
  });

  it("labels a match with its band and distance", () => {
    expect(matchLabel({ band: "near", deltaE: 0.05 })).toBe("near · ΔE 0.05");
  });

  it("has a label for every specialty class", () => {
    for (const cls of SPECIALTY_CLASSES) expect(SPECIALTY_LABELS[cls]).toBeTruthy();
  });
});
