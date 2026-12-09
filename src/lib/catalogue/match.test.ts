import { describe, it, expect } from "vitest";
import { normaliseBrand, normaliseName } from "./match";

describe("normaliseBrand", () => {
  it.each([
    ["Citadel", "warhammer"],
    ["Warhammer", "warhammer"],
    ["The Army Painter", "armypainter"],
    ["Army Painter", "armypainter"],
    ["AMMO by MIG", "mig"],
    ["Mig", "mig"],
    ["P3 (Privateer Press)", "p3"],
    ["Scale75", "scale75"],
    ["Scale 75", "scale75"],
    ["Reaper", "reaper"],
  ])("%s → %s", (input, out) => expect(normaliseBrand(input)).toBe(out));
});

describe("normaliseName", () => {
  it("ignores case, accents, punctuation and spacing", () => {
    expect(normaliseName("Abaddon  Black!")).toBe(normaliseName("abaddon black"));
    expect(normaliseName("Nuln Oil (Gloss)")).toBe("nulnoilgloss");
    expect(normaliseName("Rhinox Hide")).not.toBe(normaliseName("Rhinox Hyde"));
    expect(normaliseName("Modél Çolor")).toBe("modelcolor");
  });
});
