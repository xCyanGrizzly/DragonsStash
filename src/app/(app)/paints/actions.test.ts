import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { createPaint, logPaintUsage } from "./actions";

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

describe("logPaintUsage idempotency", () => {
  const KEY = "0b6f6a0e-3c1b-4f5e-9a51-6a1d8e9c2f10";

  it("stores the key and the item-name snapshot", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "p1", name: "Abaddon Black" });
    expect(await logPaintUsage("p1", { amount: 1, idempotencyKey: KEY })).toEqual({ success: true, data: undefined });
    expect(prismaMock.paint.findFirst).toHaveBeenCalledWith({ where: { id: "p1", userId: "user-1" } });
    expect(prismaMock.usageLog.create.mock.calls[0][0].data).toMatchObject({
      itemType: "PAINT", paintId: "p1", amount: 1, unit: "ml", itemName: "Abaddon Black", idempotencyKey: KEY, userId: "user-1",
    });
    expect(prismaMock.paint.update).toHaveBeenCalledWith({ where: { id: "p1" }, data: { usedML: { increment: 1 } } });
  });

  it("returns success without a second deduction when the key was already used", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "p1", name: "Abaddon Black" });
    expect(await logPaintUsage("p1", { amount: 1, idempotencyKey: KEY })).toEqual({ success: true, data: undefined });
    prismaMock.$transaction.mockRejectedValueOnce(Object.assign(new Error("Unique constraint failed"), { code: "P2002" }));
    expect(await logPaintUsage("p1", { amount: 1, idempotencyKey: KEY })).toEqual({ success: true, data: undefined });
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(2);
    expect(prismaMock.paint.updateMany).not.toHaveBeenCalled();
  });

  it("rejects a key that is not a UUID", async () => {
    signedIn("user-1");
    expect(await logPaintUsage("p1", { amount: 1, idempotencyKey: "1" })).toEqual({ success: false, error: "Validation failed" });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });
});
