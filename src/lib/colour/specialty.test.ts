import { describe, it, expect } from "vitest";
import { catalogueSpecialtyClass, finishSpecialtyClass, paintSpecialtyClass } from "./specialty";

describe("catalogueSpecialtyClass", () => {
  it.each([
    [{ paintType: "opaque", metallic: true }, "METALLIC"],
    [{ paintType: "contrast", metallic: false }, "TRANSLUCENT"],
    [{ paintType: "wash", metallic: false }, "TRANSLUCENT"],
    [{ paintType: "glaze", metallic: false }, "TRANSLUCENT"],
    [{ paintType: "ink", metallic: false }, "TRANSLUCENT"],
    [{ paintType: "technical", metallic: false }, "TECHNICAL"],
    [{ paintType: "varnish", metallic: false }, "NONE"],
    [{ paintType: "medium", metallic: false }, "NONE"],
    [{ paintType: "opaque", metallic: false }, "OPAQUE"],
    [{ paintType: "primer", metallic: false }, "OPAQUE"],
    [{ paintType: null, metallic: false }, "OPAQUE"],
    [{ paintType: "something-new", metallic: false }, "OPAQUE"],
  ] as const)("%o → %s", (product, cls) => expect(catalogueSpecialtyClass(product)).toBe(cls));
});

describe("finishSpecialtyClass", () => {
  it.each([
    ["Metallic", "METALLIC"], ["Wash", "TRANSLUCENT"], ["Contrast", "TRANSLUCENT"], ["Ink", "TRANSLUCENT"],
    ["Varnish", "NONE"], ["Matte", "OPAQUE"], ["Satin", "OPAQUE"], ["Gloss", "OPAQUE"], ["Primer", "OPAQUE"], ["Other", "OPAQUE"],
  ] as const)("%s → %s", (finish, cls) => expect(finishSpecialtyClass(finish)).toBe(cls));
});

describe("paintSpecialtyClass", () => {
  it("uses the linked catalogue product's class when linked", () => {
    expect(paintSpecialtyClass({ finish: "Matte", catalogueVariant: { product: { paintType: "wash", metallic: false } } })).toBe("TRANSLUCENT");
    expect(paintSpecialtyClass({ finish: "Wash", catalogueVariant: { product: { paintType: "technical", metallic: false } } })).toBe("TECHNICAL");
  });

  it("falls back to the finish when not linked", () => {
    expect(paintSpecialtyClass({ finish: "Metallic", catalogueVariant: null })).toBe("METALLIC");
    expect(paintSpecialtyClass({ finish: "Satin" })).toBe("OPAQUE");
  });
});
