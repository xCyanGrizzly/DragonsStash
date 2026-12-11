import { describe, it, expect } from "vitest";
import { colourGoalSchema, parseGoalClass, parseTolerance } from "./colour-goal.schema";

const target = { label: "shadow", hex: "#1e4e9e", tolerance: "near", specialtyClass: "OPAQUE" };
const goal = { name: "Ultramarine triad", note: "", preferredBrandIds: [], targets: [target] };

describe("colourGoalSchema", () => {
  it("accepts a goal with one to five targets", () => {
    expect(colourGoalSchema.safeParse(goal).success).toBe(true);
    expect(colourGoalSchema.safeParse({ ...goal, targets: Array(5).fill(target) }).success).toBe(true);
    expect(colourGoalSchema.safeParse({ ...goal, targets: [] }).success).toBe(false);
    expect(colourGoalSchema.safeParse({ ...goal, targets: Array(6).fill(target) }).success).toBe(false);
  });

  it("enforces the field limits and the allowed values", () => {
    for (const bad of [
      { ...goal, name: " " },
      { ...goal, name: "x".repeat(81) },
      { ...goal, note: "x".repeat(501) },
      { ...goal, preferredBrandIds: Array(21).fill("b") },
      { ...goal, targets: [{ ...target, label: "x".repeat(41) }] },
      { ...goal, targets: [{ ...target, hex: "#12345" }] },
      { ...goal, targets: [{ ...target, hex: "blue" }] },
      { ...goal, targets: [{ ...target, tolerance: "exact" }] },
      { ...goal, targets: [{ ...target, specialtyClass: "NONE" }] },
    ]) {
      expect(colourGoalSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("reads unknown stored values back as near and opaque", () => {
    expect(parseTolerance("loose")).toBe("loose");
    expect(parseTolerance("bogus")).toBe("near");
    expect(parseGoalClass("METALLIC")).toBe("METALLIC");
    expect(parseGoalClass("NONE")).toBe("OPAQUE");
  });
});
