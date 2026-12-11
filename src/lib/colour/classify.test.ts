import { describe, it, expect } from "vitest";
import {
  colourFamily, lightnessBand, matchBand, MATCH_BANDS, COLOUR_CELLS, COLOUR_FAMILIES, LIGHTNESS_BANDS, cellKey, cellCentre, cellLabel,
} from "./classify";
import { oklabToOklch } from "./oklab";

const at = (h: number, L = 0.6, C = 0.1) => colourFamily({ L, C, h });

describe("colourFamily", () => {
  it("uses the fixed hue bounds (lower bound inclusive)", () => {
    expect(at(334.99)).toBe("purple");
    expect(at(335)).toBe("pink");
    expect(at(359.9)).toBe("pink");
    expect(at(0)).toBe("pink");
    expect(at(14.99)).toBe("pink");
    expect(at(15)).toBe("red");
    expect(at(44.99)).toBe("red");
    expect(at(45)).toBe("orange");
    expect(at(74.99)).toBe("orange");
    expect(at(75)).toBe("yellow");
    expect(at(114.99)).toBe("yellow");
    expect(at(115)).toBe("green");
    expect(at(164.99)).toBe("green");
    expect(at(165)).toBe("teal");
    expect(at(214.99)).toBe("teal");
    expect(at(215)).toBe("blue");
    expect(at(279.99)).toBe("blue");
    expect(at(280)).toBe("purple");
  });

  it("turns dark reds and oranges into brown below L 0.55", () => {
    expect(at(30, 0.5499)).toBe("brown");
    expect(at(30, 0.55)).toBe("red");
    expect(at(60, 0.3)).toBe("brown");
    expect(at(60, 0.55)).toBe("orange");
    expect(at(95, 0.3)).toBe("yellow");
    expect(at(355, 0.3)).toBe("pink");
  });

  it("normalises hues outside 0..360", () => {
    expect(at(400)).toBe(at(40));
    expect(at(-20)).toBe(at(340));
    expect(at(360)).toBe(at(0));
  });

  it("classifies low chroma as black, grey or white by lightness", () => {
    expect(colourFamily({ L: 0.2999, C: 0.0399, h: 30 })).toBe("black");
    expect(colourFamily({ L: 0.3, C: 0.0399, h: 30 })).toBe("grey");
    expect(colourFamily({ L: 0.8499, C: 0, h: 0 })).toBe("grey");
    expect(colourFamily({ L: 0.85, C: 0, h: 0 })).toBe("white");
    expect(colourFamily({ L: 0.6, C: 0.04, h: 30 })).toBe("red");
  });
});

describe("lightnessBand", () => {
  it("splits at 0.45 and 0.70", () => {
    expect(lightnessBand(0.4499)).toBe("dark");
    expect(lightnessBand(0.45)).toBe("mid");
    expect(lightnessBand(0.6999)).toBe("mid");
    expect(lightnessBand(0.7)).toBe("light");
  });
});

describe("matchBand", () => {
  it("labels close / near / loose and nothing beyond 0.10", () => {
    expect(matchBand(0)).toBe("close");
    expect(matchBand(MATCH_BANDS.close)).toBe("close");
    expect(matchBand(0.0301)).toBe("near");
    expect(matchBand(MATCH_BANDS.near)).toBe("near");
    expect(matchBand(0.0601)).toBe("loose");
    expect(matchBand(MATCH_BANDS.loose)).toBe("loose");
    expect(matchBand(0.1001)).toBeNull();
  });
});

describe("colour cells", () => {
  it("lists the 29 reachable family × band cells once each", () => {
    expect(COLOUR_CELLS).toHaveLength(29);
    expect(new Set(COLOUR_CELLS.map(cellKey)).size).toBe(29);
    for (const c of COLOUR_CELLS) {
      expect(COLOUR_FAMILIES).toContain(c.family);
      expect(LIGHTNESS_BANDS).toContain(c.band);
    }
    const keys = COLOUR_CELLS.map(cellKey);
    expect(keys).not.toContain("red:dark");
    expect(keys).not.toContain("orange:dark");
    expect(keys).not.toContain("brown:light");
    expect(keys).not.toContain("black:mid");
    expect(keys).not.toContain("white:mid");
  });

  it("puts each cell's centre inside its own cell", () => {
    for (const c of COLOUR_CELLS) {
      const centre = cellCentre(c);
      expect(colourFamily(oklabToOklch(centre)), cellKey(c)).toBe(c.family);
      expect(lightnessBand(centre.L), cellKey(c)).toBe(c.band);
    }
  });

  it("labels cells for people", () => {
    expect(cellLabel({ family: "blue", band: "light" })).toBe("light blue");
    expect(cellLabel({ family: "black", band: "dark" })).toBe("black");
    expect(cellLabel({ family: "white", band: "light" })).toBe("white");
    expect(cellLabel({ family: "grey", band: "mid" })).toBe("mid grey");
  });
});
