import { describe, it, expect } from "vitest";
import { canMatch, rankColourMatches, nearestColour } from "./match";
import { hexToOklab } from "./oklab";

const red = hexToOklab("#FF0000")!;
const cand = (id: string, hex: string | null, cls: "OPAQUE" | "METALLIC" | "TRANSLUCENT" | "TECHNICAL" | "NONE" = "OPAQUE") => ({
  item: id, lab: hexToOklab(hex), specialtyClass: cls,
});

describe("canMatch", () => {
  it("matches only within the same class and never NONE", () => {
    expect(canMatch("OPAQUE", "OPAQUE")).toBe(true);
    expect(canMatch("METALLIC", "METALLIC")).toBe(true);
    expect(canMatch("OPAQUE", "METALLIC")).toBe(false);
    expect(canMatch("TRANSLUCENT", "OPAQUE")).toBe(false);
    expect(canMatch("NONE", "NONE")).toBe(false);
  });
});

describe("rankColourMatches", () => {
  it("never matches across classes, NONE, or unknown colour", () => {
    const candidates = [
      cand("same", "#FE0000"),
      cand("metallic", "#FF0000", "METALLIC"),
      cand("wash", "#FF0000", "TRANSLUCENT"),
      cand("varnish", "#FF0000", "NONE"),
      cand("nohex", null),
      cand("badhex", "#F00"),
    ];
    expect(rankColourMatches({ lab: red, specialtyClass: "OPAQUE" }, candidates).map((m) => m.item)).toEqual(["same"]);
    expect(rankColourMatches({ lab: red, specialtyClass: "NONE" }, candidates)).toEqual([]);
    expect(rankColourMatches({ lab: null, specialtyClass: "OPAQUE" }, candidates)).toEqual([]);
    expect(nearestColour({ lab: red, specialtyClass: "NONE" }, candidates)).toBeNull();
    expect(nearestColour({ lab: null, specialtyClass: "OPAQUE" }, candidates)).toBeNull();
  });

  it("ranks nearest first, labels the band and drops anything beyond 0.10", () => {
    const res = rankColourMatches({ lab: red, specialtyClass: "OPAQUE" }, [
      cand("loose", "#E00000"), cand("none", "#C00000"), cand("close", "#FE0000"), cand("near", "#F00000"),
    ]);
    expect(res.map((m) => [m.item, m.band])).toEqual([["close", "close"], ["near", "near"], ["loose", "loose"]]);
    expect(res[0].deltaE).toBeLessThan(res[1].deltaE);
  });

  it("honours a tighter tolerance and a limit", () => {
    const list = [cand("a", "#FE0000"), cand("b", "#F00000"), cand("c", "#E00000")];
    expect(rankColourMatches({ lab: red, specialtyClass: "OPAQUE" }, list, { maxDeltaE: 0.06 }).map((m) => m.item)).toEqual(["a", "b"]);
    expect(rankColourMatches({ lab: red, specialtyClass: "OPAQUE" }, list, { limit: 1 }).map((m) => m.item)).toEqual(["a"]);
  });
});

describe("nearestColour", () => {
  it("returns the nearest same-class candidate at any distance", () => {
    const res = nearestColour({ lab: red, specialtyClass: "OPAQUE" }, [cand("farther", "#0000FF"), cand("far", "#C00000"), cand("m", "#FF0000", "METALLIC")]);
    expect(res?.item).toBe("far");
    expect(res!.deltaE).toBeGreaterThan(0.1);
    expect(nearestColour({ lab: red, specialtyClass: "OPAQUE" }, [])).toBeNull();
  });
});
