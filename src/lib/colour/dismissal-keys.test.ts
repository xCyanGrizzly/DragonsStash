import { describe, it, expect } from "vitest";
import { gapContext, gapKey, isDismissalKey, suggestionKey, targetContext } from "./dismissal-keys";
import { COLOUR_CELLS } from "./classify";
import { SPECIALTY_CLASSES } from "./specialty";

describe("dismissal keys", () => {
  it("builds gap and suggestion keys", () => {
    const cell = { family: "blue", band: "light" } as const;
    expect(gapKey(cell, "OPAQUE")).toBe("gap:blue:light:OPAQUE");
    expect(suggestionKey(gapContext(cell, "OPAQUE"), "cm123")).toBe("suggest:gap-blue-light-OPAQUE:cm123");
    expect(suggestionKey(targetContext("t1"), "v9")).toBe("suggest:target-t1:v9");
  });

  it("accepts every key it builds", () => {
    for (const cell of COLOUR_CELLS) {
      for (const cls of SPECIALTY_CLASSES) {
        expect(isDismissalKey(gapKey(cell, cls))).toBe(true);
        expect(isDismissalKey(suggestionKey(gapContext(cell, cls), "c".repeat(25)))).toBe(true);
      }
    }
    expect(isDismissalKey(suggestionKey(targetContext("c".repeat(30)), "v".repeat(64)))).toBe(true);
  });

  it("rejects malformed or oversized keys", () => {
    for (const bad of [
      "", "gap:blue", "gap:blue:light:opaque", "gap:Blue:light:OPAQUE", "suggest:ctx:id with space",
      "suggest:ctx", `suggest:${"a".repeat(81)}:v`, "x".repeat(161), 42, null,
    ]) {
      expect(isDismissalKey(bad)).toBe(false);
    }
  });
});
