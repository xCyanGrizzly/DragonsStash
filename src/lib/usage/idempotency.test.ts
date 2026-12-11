import { describe, it, expect } from "vitest";
import { isUniqueViolation, snapshotItemName, batchEntryKey } from "./idempotency";

describe("isUniqueViolation", () => {
  it("recognises Prisma's P2002 and nothing else", () => {
    expect(isUniqueViolation(Object.assign(new Error("Unique constraint"), { code: "P2002" }))).toBe(true);
    expect(isUniqueViolation(Object.assign(new Error("FK"), { code: "P2003" }))).toBe(false);
    expect(isUniqueViolation(new Error("boom"))).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
    expect(isUniqueViolation("P2002")).toBe(false);
  });
});

describe("snapshotItemName", () => {
  it("keeps a real name, cut to the column width", () => {
    expect(snapshotItemName("Abaddon Black")).toBe("Abaddon Black");
    expect(snapshotItemName("x".repeat(200))).toHaveLength(128);
  });

  it("stores nothing for a missing or blank name", () => {
    expect(snapshotItemName(undefined)).toBeNull();
    expect(snapshotItemName(null)).toBeNull();
    expect(snapshotItemName("   ")).toBeNull();
    expect(snapshotItemName(42)).toBeNull();
  });
});

describe("batchEntryKey", () => {
  it("derives a stable per-entry key that fits the column", () => {
    const key = "0b6f6a0e-3c1b-4f5e-9a51-6a1d8e9c2f10";
    expect(batchEntryKey(key, 0)).toBe(`${key}:0`);
    expect(batchEntryKey(key, 99)!.length).toBeLessThanOrEqual(64);
    expect(batchEntryKey(undefined, 0)).toBeNull();
  });
});
