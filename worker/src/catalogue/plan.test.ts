import { describe, it, expect } from "vitest";
import { planImport, ImportGuardError } from "./plan.js";

const rec = (externalId: string, contentHash = "h") => ({ externalId, contentHash });
const ex = (externalId: string, contentHash = "h", missingSince: Date | null = null) => ({ externalId, contentHash, missingSince });

describe("planImport", () => {
  it("classifies create / update / unchanged / missing", () => {
    const p = planImport([rec("a"), rec("b", "new"), rec("c")], [ex("b"), ex("c"), ex("d")]);
    expect(p.create.map((r) => r.externalId)).toEqual(["a"]);
    expect(p.update.map((r) => r.externalId)).toEqual(["b"]);
    expect(p.unchanged).toEqual(["c"]);
    expect(p.missing).toEqual(["d"]);
  });

  it("re-lists a previously missing record even when its hash is unchanged", () => {
    const p = planImport([rec("a")], [ex("a", "h", new Date())]);
    expect(p.update.map((r) => r.externalId)).toEqual(["a"]);
    expect(p.unchanged).toEqual([]);
  });

  it("does not re-mark records that are already missing", () => {
    const p = planImport([rec("a")], [ex("a"), ex("z", "h", new Date())]);
    expect(p.missing).toEqual([]);
  });

  it("never marks kept ids (invalid upstream records) as missing", () => {
    const p = planImport([rec("a")], [ex("a"), ex("bad")], { keep: new Set(["bad"]) });
    expect(p.missing).toEqual([]);
  });

  it("refuses a snapshot far smaller than what we hold", () => {
    const existing = Array.from({ length: 200 }, (_, i) => ex(`p${i}`));
    const incoming = Array.from({ length: 50 }, (_, i) => rec(`p${i}`));
    expect(() => planImport(incoming, existing)).toThrow(ImportGuardError);
  });

  it("allows small catalogues to shrink (guard only applies at >= 100 active)", () => {
    const p = planImport([rec("a")], [ex("a"), ex("b"), ex("c")]);
    expect(p.missing).toEqual(["b", "c"]);
  });

  it("refuses duplicate external ids in the snapshot", () => {
    expect(() => planImport([rec("a"), rec("a")], [])).toThrow(/duplicate/);
  });

  it("throws when incoming is empty and anything is active", () => {
    expect(() => planImport([], [ex("a"), ex("b"), ex("c")])).toThrow(ImportGuardError);
  });

  it("throws when minRatio is 0", () => {
    expect(() => planImport([rec("a")], [ex("a")], { minRatio: 0 })).toThrow(ImportGuardError);
  });

  it("throws on a full id-rename (200 active, 200 incoming with different ids)", () => {
    const existing = Array.from({ length: 200 }, (_, i) => ex(`p${i}`));
    const incoming = Array.from({ length: 200 }, (_, i) => rec(`q${i}`));
    expect(() => planImport(incoming, existing)).toThrow(ImportGuardError);
  });

  it("does not mark an already-missing record as missing again", () => {
    const p = planImport([rec("a")], [ex("a"), ex("z", "h", new Date())]);
    expect(p.missing).toEqual([]);
  });
});
