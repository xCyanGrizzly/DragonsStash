import { describe, it, expect } from "vitest";
import { generateShareToken, hashShareToken, isWellFormedShareToken } from "./share-token";

describe("share token", () => {
  it("generates 43-char URL-safe tokens that differ each time", () => {
    const a = generateShareToken();
    const b = generateShareToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
    expect(isWellFormedShareToken(a)).toBe(true);
  });

  it("hashes to a stable 64-char hex digest that is not the token", () => {
    const t = generateShareToken();
    expect(hashShareToken(t)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashShareToken(t)).toBe(hashShareToken(t));
    expect(hashShareToken(t)).not.toContain(t);
  });

  it("rejects malformed tokens", () => {
    for (const bad of ["", "a".repeat(42), "a".repeat(44), "a".repeat(42) + "/", "a".repeat(42) + "=", null, 42, { length: 43 }]) {
      expect(isWellFormedShareToken(bad)).toBe(false);
    }
  });
});
