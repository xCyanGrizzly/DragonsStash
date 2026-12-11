import { describe, it, expect } from "vitest";
import { isNewRelease } from "./new-release";

const baseline = new Date("2026-12-10T08:08:40Z");
const now = new Date("2026-12-20T00:00:00Z");

describe("isNewRelease", () => {
  it("is false for records from the source's initial import", () => {
    expect(isNewRelease(new Date("2026-12-10T08:08:35Z"), baseline, now)).toBe(false);
  });
  it("is false when the source has never completed a real import", () => {
    expect(isNewRelease(new Date("2026-12-19T00:00:00Z"), null, now)).toBe(false);
  });
  it("is true for a record first seen after the baseline and within 30 days", () => {
    expect(isNewRelease(new Date("2026-12-19T00:00:00Z"), baseline, now)).toBe(true);
  });
  it("is false once the record is older than the window", () => {
    expect(isNewRelease(new Date("2026-12-11T00:00:00Z"), baseline, new Date("2027-01-20T00:00:00Z"))).toBe(false);
  });
});
