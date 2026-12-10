import { describe, it, expect } from "vitest";
import { applyRenames, normaliseOfdSpool, resolveMoves, spoolLabel } from "./normalise.js";
import { parseOfdDump } from "./schema.js";
import { IDS, ofdDump, size } from "./fixture.js";

const spoolOf = (over: Parameters<typeof ofdDump>[0] = {}) => parseOfdDump(ofdDump(over)).spools[0];
const OLD = "66666666-6666-4666-8666-666666666666";
const NEW = "77777777-7777-4777-8777-777777777777";

describe("normaliseOfdSpool", () => {
  it("maps a spool to one filament product variant", () => {
    expect(normaliseOfdSpool(spoolOf())).toMatchObject({
      externalId: IDS.size,
      movedFrom: [],
      brandName: "Prusament",
      brandSlug: "prusament",
      rangeName: "Prusament PLA",
      rangeSlug: "prusament-pla-2a2a2a2a",
      rangeDiscontinued: false,
      material: "PLA",
      name: "Galaxy Black",
      label: "1 kg · 1.75 mm",
      code: "PRM-PLA-GB-1000",
      gtin: "8594173675193",
      colorHex: "#3D3E3D",
      netWeightG: 1000,
      emptySpoolWeightG: 186,
      diameterMm: 1.75,
      discontinued: false,
    });
  });

  it("labels small, large, refill and 2.85 mm spools", () => {
    expect(spoolLabel(750, 2.85, true)).toBe("750 g · 2.85 mm · refill");
    expect(spoolLabel(2500, 1.75, false)).toBe("2.5 kg · 1.75 mm");
  });

  it("is discontinued when the brand, filament, colour or spool is", () => {
    const brand = { ...(ofdDump().brands[0] as Record<string, unknown>), discontinued: true };
    expect(normaliseOfdSpool(spoolOf({ brands: [brand] }))).toMatchObject({ discontinued: true, rangeDiscontinued: true });
    expect(normaliseOfdSpool(spoolOf({ sizes: [size({ discontinued: true })] }))).toMatchObject({
      discontinued: true,
      rangeDiscontinued: false,
    });
  });

  it("hashes content but not moved_from", () => {
    const a = normaliseOfdSpool(spoolOf());
    const moved = normaliseOfdSpool(spoolOf({ sizes: [size({ moved_from: [OLD] })] }));
    const heavier = normaliseOfdSpool(spoolOf({ sizes: [size({ filament_weight: 2000 })] }));
    expect(moved.movedFrom).toEqual([OLD]);
    expect(moved.contentHash).toBe(a.contentHash);
    expect(heavier.contentHash).not.toBe(a.contentHash);
  });

  it("keeps range slugs within 96 characters and unique per filament", () => {
    const filament = { ...(ofdDump().filaments[0] as Record<string, unknown>), slug: "x".repeat(120) };
    const n = normaliseOfdSpool(spoolOf({ filaments: [filament] }));
    expect(n.rangeSlug).toHaveLength(96);
    expect(n.rangeSlug.endsWith("-2a2a2a2a")).toBe(true);
  });
});

describe("resolveMoves", () => {
  const held = (id: string) => ({ externalId: id, contentHash: "h", missingSince: null });

  it("renames a held record whose uuid moved to a new spool", () => {
    const incoming = [normaliseOfdSpool(spoolOf({ sizes: [size({ uuid: NEW, moved_from: [OLD] })] }))];
    expect(resolveMoves(incoming, [held(OLD)])).toEqual([{ from: OLD, to: NEW }]);
  });

  it("does not rename when the new uuid is already held or the old one is still upstream", () => {
    const incoming = [normaliseOfdSpool(spoolOf({ sizes: [size({ uuid: NEW, moved_from: [OLD] })] }))];
    expect(resolveMoves(incoming, [held(OLD), held(NEW)])).toEqual([]);
    const both = parseOfdDump(ofdDump({ sizes: [size({ uuid: NEW, moved_from: [OLD] }), size({ uuid: OLD })] })).spools.map(
      normaliseOfdSpool,
    );
    expect(resolveMoves(both, [held(OLD)])).toEqual([]);
  });

  it("applyRenames rewrites only the renamed ids", () => {
    const out = applyRenames([held(OLD), held("other")], [{ from: OLD, to: NEW }]);
    expect(out.map((e) => e.externalId)).toEqual([NEW, "other"]);
  });
});
