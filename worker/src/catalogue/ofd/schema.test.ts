import { describe, it, expect } from "vitest";
import { parseOfdDump } from "./schema.js";
import { IDS, ofdDump, size } from "./fixture.js";

const OLD = "66666666-6666-4666-8666-666666666666";

describe("parseOfdDump", () => {
  it("joins each size to its variant, filament and brand", () => {
    const { version, spools, errors } = parseOfdDump(ofdDump());
    expect(version).toBe("2026.12.09");
    expect(errors).toEqual([]);
    expect(spools).toHaveLength(1);
    expect(spools[0].brand).toMatchObject({ name: "Prusament", slug: "prusament", discontinued: false });
    expect(spools[0].filament).toMatchObject({ name: "Prusament PLA", slug: "prusament-pla", material: "PLA", uuid: IDS.filamentUuid });
    expect(spools[0].variant).toMatchObject({ name: "Galaxy Black", colorHex: "#3D3E3D" });
    expect(spools[0].size).toEqual({
      uuid: IDS.size,
      variantId: IDS.variant,
      weightG: 1000,
      diameterMm: 1.75,
      emptySpoolWeightG: 186,
      refill: false,
      gtin: "8594173675193",
      articleNumber: "PRM-PLA-GB-1000",
      discontinued: false,
      movedFrom: [],
    });
  });

  it("skips a spool with an absurd weight and reports its uuid", () => {
    const { spools, errors } = parseOfdDump(ofdDump({ sizes: [size({ filament_weight: 1e9 })] }));
    expect(spools).toEqual([]);
    expect(errors).toEqual([{ id: IDS.size, message: "invalid filament_weight" }]);
  });

  it("nulls a non-numeric gtin, an over-long article number and an absurd spool weight instead of rejecting the spool", () => {
    const { spools, errors } = parseOfdDump(
      ofdDump({ sizes: [size({ gtin: "12-34", article_number: "A".repeat(67), empty_spool_weight: 1e7 })] }),
    );
    expect(errors).toEqual([]);
    expect(spools[0].size).toMatchObject({ gtin: null, articleNumber: null, emptySpoolWeightG: null });
  });

  it("reports a spool whose variant is missing", () => {
    const { spools, errors } = parseOfdDump(ofdDump({ variants: [] }));
    expect(spools).toEqual([]);
    expect(errors).toEqual([{ id: IDS.size, message: "missing or invalid parent row" }]);
  });

  it("keeps only well-formed moved_from ids and rejects an oversized list", () => {
    const ok = parseOfdDump(ofdDump({ sizes: [size({ moved_from: [OLD, "../etc", 42] })] }));
    expect(ok.spools[0].size.movedFrom).toEqual([OLD]);
    const tooMany = parseOfdDump(ofdDump({ sizes: [size({ moved_from: Array(9).fill(OLD) })] }));
    expect(tooMany.errors).toEqual([{ id: IDS.size, message: "invalid moved_from" }]);
  });

  it("reports a duplicate spool uuid instead of importing it twice", () => {
    const { spools, errors } = parseOfdDump(ofdDump({ sizes: [size(), size()] }));
    expect(spools).toHaveLength(1);
    expect(errors).toEqual([{ id: IDS.size, message: "duplicate uuid" }]);
  });

  it("never stringifies hostile values", () => {
    const hostile = {
      toString() {
        throw new Error("boom");
      },
      valueOf() {
        throw new Error("boom");
      },
    };
    const { errors } = parseOfdDump(ofdDump({ sizes: [size({ filament_weight: hostile, gtin: hostile, article_number: hostile })] }));
    expect(errors).toEqual([{ id: IDS.size, message: "invalid filament_weight" }]);
  });

  it("throws on a missing table, an oversized table, a missing version or a non-object dump", () => {
    expect(() => parseOfdDump({ ...ofdDump(), sizes: "nope" })).toThrow(/'sizes' is not an array/);
    expect(() => parseOfdDump(ofdDump({ sizes: new Array(150_001).fill(null) }))).toThrow(/limit is 150000/);
    expect(() => parseOfdDump(ofdDump({ version: 7 }))).toThrow(/no valid version/);
    expect(() => parseOfdDump(null)).toThrow(/not an object/);
  });
});
