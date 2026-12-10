import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { createPaint } from "./actions";

const valid = { name: "Abaddon Black", brand: "Warhammer", line: "Base", color: "Abaddon Black", colorHex: "#231F20", finish: "Matte", volumeML: 12, usedML: 0 };

beforeEach(() => vi.clearAllMocks());

describe("createPaint catalogue link", () => {
  it("stores the catalogue variant when it exists", async () => {
    signedIn("user-1");
    prismaMock.productVariant.findFirst.mockResolvedValue({ id: "v1", status: "ACTIVE", product: { status: "ACTIVE" } });
    prismaMock.paint.create.mockResolvedValue({ id: "paint-1" });
    const res = await createPaint({ ...valid, catalogueVariantId: "v1" });
    expect(res.success).toBe(true);
    expect(prismaMock.paint.create.mock.calls[0][0].data.catalogueVariantId).toBe("v1");
    expect(prismaMock.productVariant.findFirst.mock.calls[0][0].where).toMatchObject({
      id: "v1",
      product: { kind: "PAINT" },
    });
  });

  it("rejects an unknown catalogue variant without writing", async () => {
    signedIn("user-1");
    prismaMock.productVariant.findFirst.mockResolvedValue(null);
    const res = await createPaint({ ...valid, catalogueVariantId: "forged" });
    expect(res).toEqual({ success: false, error: "Catalogue item not found" });
    expect(prismaMock.paint.create).not.toHaveBeenCalled();
  });

  it("creates an unlinked paint when no variant is given", async () => {
    signedIn("user-1");
    prismaMock.paint.create.mockResolvedValue({ id: "paint-1" });
    await createPaint(valid);
    expect(prismaMock.paint.create.mock.calls[0][0].data.catalogueVariantId).toBeNull();
  });
});
