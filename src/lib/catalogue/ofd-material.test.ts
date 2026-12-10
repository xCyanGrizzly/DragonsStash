import { describe, it, expect } from "vitest";
import { toAppMaterial } from "./ofd-material";

describe("toAppMaterial", () => {
  it("keeps the materials the app knows, ignoring case and suffixes", () => {
    expect(toAppMaterial("PLA")).toBe("PLA");
    expect(toAppMaterial("petg-cf")).toBe("PETG");
    expect(toAppMaterial("PLA+")).toBe("PLA");
    expect(toAppMaterial("TPU 95A")).toBe("TPU");
    expect(toAppMaterial("HIPS")).toBe("HIPS");
  });

  it("folds the polyamide family into Nylon", () => {
    for (const m of ["PA", "PA6", "PA12-CF", "PAHT-CF", "PPA-GF", "Nylon"]) expect(toAppMaterial(m)).toBe("Nylon");
  });

  it("falls back to Other for unknown, empty or missing materials", () => {
    for (const m of ["PCTG", "PVB", "PET", "", null, undefined]) expect(toAppMaterial(m)).toBe("Other");
  });
});
