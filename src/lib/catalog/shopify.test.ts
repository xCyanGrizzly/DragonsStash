import { describe, it, expect } from "vitest";
import { parseResinVolumeMl } from "./shopify";

describe("parseResinVolumeMl", () => {
  it("reads millilitres", () => expect(parseResinVolumeMl("Grey 500ml")).toBe(500));
  it("reads litres", () => expect(parseResinVolumeMl("Clear 1L")).toBe(1000));
  it("reads decimal litres", () => expect(parseResinVolumeMl("2.5 liter")).toBe(2500));
  it("reads plural litres", () => expect(parseResinVolumeMl("2 litres")).toBe(2000));
  it("does not treat kilograms as volume", () => expect(parseResinVolumeMl("Black 1kg")).toBeUndefined());
  it("does not treat grams as volume", () => expect(parseResinVolumeMl("Black 500g")).toBeUndefined());
  it("does not read 'lb' as litres", () => expect(parseResinVolumeMl("2 lb bottle")).toBeUndefined());
  it("returns undefined with no size", () => expect(parseResinVolumeMl("Space Grey")).toBeUndefined());
});
