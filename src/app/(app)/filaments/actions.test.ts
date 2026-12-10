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
});
