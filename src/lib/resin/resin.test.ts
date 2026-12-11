import { describe, it, expect } from "vitest";
import { resinUnitLabel, resinExpiryStatus, EXPIRY_SOON_DAYS } from "./resin";

const NOW = new Date("2026-12-11T12:00:00.000Z");

describe("resinUnitLabel", () => {
  it("labels G as g and everything else (ML, missing) as ml", () => {
    expect(resinUnitLabel("G")).toBe("g");
    expect(resinUnitLabel("ML")).toBe("ml");
    expect(resinUnitLabel(null)).toBe("ml");
    expect(resinUnitLabel(undefined)).toBe("ml");
  });
});

describe("resinExpiryStatus", () => {
  it("is null without an expiry date or with an invalid one", () => {
    expect(resinExpiryStatus(null, NOW)).toBeNull();
    expect(resinExpiryStatus(undefined, NOW)).toBeNull();
    expect(resinExpiryStatus("not a date", NOW)).toBeNull();
  });

  it("counts the expiry day itself as still usable", () => {
    expect(resinExpiryStatus("2026-12-11", NOW)).toBe("soon");
    expect(resinExpiryStatus("2026-12-10", NOW)).toBe("expired");
  });

  it("flags dates within the next 30 days as soon, later ones as fine", () => {
    expect(EXPIRY_SOON_DAYS).toBe(30);
    expect(resinExpiryStatus("2027-01-09", NOW)).toBe("soon");
    expect(resinExpiryStatus("2027-01-12", NOW)).toBeNull();
    expect(resinExpiryStatus(new Date("2026-01-01T00:00:00.000Z"), NOW)).toBe("expired");
  });
});
