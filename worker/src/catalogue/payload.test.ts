import { describe, it, expect } from "vitest";
import { parseCatalogueSyncPayload } from "./payload.js";

describe("parseCatalogueSyncPayload", () => {
  it("accepts a paintdex request", () => {
    expect(parseCatalogueSyncPayload('{"sourceKey":"paintdex","dryRun":true}')).toEqual({ ok: true, request: { sourceKey: "paintdex", dryRun: true } });
  });
  it("defaults dryRun to false", () => {
    expect(parseCatalogueSyncPayload('{"sourceKey":"paintdex"}')).toEqual({ ok: true, request: { sourceKey: "paintdex", dryRun: false } });
  });
  it("rejects unknown sources", () => {
    expect(parseCatalogueSyncPayload('{"sourceKey":"brushforge"}').ok).toBe(false);
  });
  it("rejects malformed JSON", () => {
    expect(parseCatalogueSyncPayload("{").ok).toBe(false);
  });
  it("rejects a sourceKey that isn't a plain string, without throwing", () => {
    expect(parseCatalogueSyncPayload('{"sourceKey":{"toString":1}}').ok).toBe(false);
  });
  it("rejects a null payload", () => {
    expect(parseCatalogueSyncPayload("null").ok).toBe(false);
  });
  it("accepts an ofd request", () => {
    expect(parseCatalogueSyncPayload('{"sourceKey":"ofd","dryRun":true}')).toEqual({ ok: true, request: { sourceKey: "ofd", dryRun: true } });
  });
});
