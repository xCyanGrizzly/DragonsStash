import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { createFilament, updateFilament, deleteFilament, archiveFilament, logFilamentUsage } from "./actions";

const valid = {
  name: "PLA Basic Black", brand: "Bambu Lab", material: "PLA", color: "Black", colorHex: "#000000",
  diameter: 1.75, spoolWeight: 1000, usedWeight: 0, emptySpoolWeight: 250, cost: 19.99,
};

beforeEach(() => vi.clearAllMocks());

describe("filament actions", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await createFilament(valid)).toEqual({ success: false, error: "Unauthorized" });
    expect(prismaMock.filament.create).not.toHaveBeenCalled();
  });

  it("rejects invalid input without writing", async () => {
    signedIn("user-1");
    expect(await createFilament({ ...valid, colorHex: "black" })).toEqual({ success: false, error: "Validation failed" });
    expect(prismaMock.filament.create).not.toHaveBeenCalled();
  });

  it("creates the filament for the signed-in user, ignoring a smuggled userId", async () => {
    signedIn("user-1");
    prismaMock.filament.create.mockResolvedValue({ id: "f1" });
    expect(await createFilament({ ...valid, userId: "user-2" })).toEqual({ success: true, data: { id: "f1" } });
    expect(prismaMock.filament.create.mock.calls[0][0].data).toMatchObject({ userId: "user-1", name: "PLA Basic Black", cost: 19.99 });
  });

  it("refuses to update another user's filament", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue(null);
    expect(await updateFilament("f-other", valid)).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.filament.findFirst.mock.calls[0][0].where).toEqual({ id: "f-other", userId: "user-1" });
    expect(prismaMock.filament.update).not.toHaveBeenCalled();
    expect(prismaMock.filament.updateMany).not.toHaveBeenCalled();
  });

  it("refuses to delete another user's filament", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue(null);
    expect(await deleteFilament("f-other")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.filament.findFirst).toHaveBeenCalledWith({ where: { id: "f-other", userId: "user-1" } });
    expect(prismaMock.filament.delete).not.toHaveBeenCalled();
    expect(prismaMock.filament.deleteMany).not.toHaveBeenCalled();
  });

  it("toggles archived on an owned filament", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue({ id: "f1", archived: false });
    expect(await archiveFilament("f1")).toEqual({ success: true, data: undefined });
    expect(prismaMock.filament.findFirst).toHaveBeenCalledWith({ where: { id: "f1", userId: "user-1" } });
    expect(prismaMock.filament.update).toHaveBeenCalledWith({ where: { id: "f1" }, data: { archived: true } });
  });

  it("logs usage in grams and increments usedWeight in one transaction", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue({ id: "f1" });
    expect(await logFilamentUsage("f1", { amount: 25 })).toEqual({ success: true, data: undefined });
    expect(prismaMock.filament.findFirst).toHaveBeenCalledWith({ where: { id: "f1", userId: "user-1" } });
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(prismaMock.usageLog.create.mock.calls[0][0].data).toMatchObject({
      itemType: "FILAMENT", filamentId: "f1", amount: 25, unit: "g", userId: "user-1",
    });
    expect(prismaMock.filament.update).toHaveBeenCalledWith({ where: { id: "f1" }, data: { usedWeight: { increment: 25 } } });
  });

  it("rejects a non-positive usage amount", async () => {
    signedIn("user-1");
    expect(await logFilamentUsage("f1", { amount: 0 })).toEqual({ success: false, error: "Validation failed" });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("treats a repeated usage key as already applied", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue({ id: "f1", name: "PLA Basic Black" });
    prismaMock.$transaction.mockRejectedValueOnce(Object.assign(new Error("Unique constraint failed"), { code: "P2002" }));
    expect(await logFilamentUsage("f1", { amount: 25, idempotencyKey: "0b6f6a0e-3c1b-4f5e-9a51-6a1d8e9c2f10" }))
      .toEqual({ success: true, data: undefined });
    expect(prismaMock.usageLog.create.mock.calls[0][0].data).toMatchObject({ itemName: "PLA Basic Black", idempotencyKey: "0b6f6a0e-3c1b-4f5e-9a51-6a1d8e9c2f10" });
  });

  it("links a created filament to a FILAMENT catalogue variant and keeps the user's cost", async () => {
    signedIn("user-1");
    prismaMock.productVariant.findFirst.mockResolvedValue({ id: "v1", status: "ACTIVE", product: { status: "ACTIVE" } });
    prismaMock.filament.create.mockResolvedValue({ id: "f1" });
    expect(await createFilament({ ...valid, catalogueVariantId: "v1" })).toEqual({ success: true, data: { id: "f1" } });
    expect(prismaMock.productVariant.findFirst.mock.calls[0][0].where).toEqual({ id: "v1", product: { kind: "FILAMENT" } });
    expect(prismaMock.filament.create.mock.calls[0][0].data).toMatchObject({ catalogueVariantId: "v1", cost: 19.99 });
  });

  it("refuses a forged or paint variant id without writing", async () => {
    signedIn("user-1");
    prismaMock.productVariant.findFirst.mockResolvedValue(null);
    expect(await createFilament({ ...valid, catalogueVariantId: "paint-variant" })).toEqual({ success: false, error: "Catalogue item not found" });
    expect(prismaMock.filament.create).not.toHaveBeenCalled();
  });

  it("updates through updateMany keyed on id and the session user", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue({ id: "f1" });
    prismaMock.filament.updateMany.mockResolvedValue({ count: 1 });
    expect(await updateFilament("f1", { ...valid, catalogueVariantId: "" })).toEqual({ success: true, data: undefined });
    const call = prismaMock.filament.updateMany.mock.calls[0][0];
    expect(call.where).toEqual({ id: "f1", userId: "user-1" });
    expect(call.data).toMatchObject({ catalogueVariantId: null, diameter: 1.75 });
    expect(prismaMock.filament.update).not.toHaveBeenCalled();
  });

  it("reports Not found when the row vanished or changed owner before the write", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue({ id: "f1" });
    prismaMock.filament.updateMany.mockResolvedValue({ count: 0 });
    expect(await updateFilament("f1", valid)).toEqual({ success: false, error: "Not found" });
  });
});
