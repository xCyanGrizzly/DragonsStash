import { describe, it, expect } from "vitest";
import { safeEqual } from "./safe-equal";

describe("safeEqual", () => {
  it("matches identical strings", () => expect(safeEqual("abc123", "abc123")).toBe(true));
  it("rejects different strings of equal length", () => expect(safeEqual("abc123", "abc124")).toBe(false));
  it("rejects different lengths without throwing", () => expect(safeEqual("abc", "abcd")).toBe(false));
  it("rejects empty input", () => expect(safeEqual("", "")).toBe(false));
});
