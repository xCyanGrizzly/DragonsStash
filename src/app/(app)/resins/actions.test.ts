import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { createResin, updateResin, deleteResin, archiveResin, logResinUsage } from "./actions";

const valid = { name: "Standard Grey", brand: "Elegoo", resinType: "Standard", color: "Grey", colorHex: "#808080", bottleSize: 1000, usedML: 0 };

beforeEach(() => vi.clearAllMocks());

describe("resin actions", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await createResin(valid)).toEqual({ success: false, error: "Unauthorized" });
    expect(prismaMock.resin.create).not.toHaveBeenCalled();
  });

  it("rejects an unknown resin type", async () => {
    signedIn("user-1");
    expect(await createResin({ ...valid, resinType: "Plutonium" })).toEqual({ success: false, error: "Validation failed" });
    expect(prismaMock.resin.create).not.toHaveBeenCalled();
  });

  it("creates the resin for the signed-in user", async () => {
    signedIn("user-1");
    prismaMock.resin.create.mockResolvedValue({ id: "r1" });
    expect(await createResin({ ...valid, userId: "user-2" })).toEqual({ success: true, data: { id: "r1" } });
    expect(prismaMock.resin.create.mock.calls[0][0].data.userId).toBe("user-1");
  });

  it("refuses to update another user's resin", async () => {
    signedIn("user-1");
    prismaMock.resin.findFirst.mockResolvedValue(null);
    expect(await updateResin("r-other", valid)).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.resin.findFirst.mock.calls[0][0].where).toEqual({ id: "r-other", userId: "user-1" });
    expect(prismaMock.resin.update).not.toHaveBeenCalled();
    expect(prismaMock.resin.updateMany).not.toHaveBeenCalled();
  });

  it("refuses to delete or archive another user's resin", async () => {
    signedIn("user-1");
    prismaMock.resin.findFirst.mockResolvedValue(null);
    expect(await deleteResin("r-other")).toEqual({ success: false, error: "Not found" });
    expect(await archiveResin("r-other")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.resin.findFirst.mock.calls[0][0]).toEqual({ where: { id: "r-other", userId: "user-1" } });
    expect(prismaMock.resin.findFirst.mock.calls[1][0]).toEqual({ where: { id: "r-other", userId: "user-1" } });
    expect(prismaMock.resin.delete).not.toHaveBeenCalled();
    expect(prismaMock.resin.update).not.toHaveBeenCalled();
  });

  it("logs usage in ml and increments usedML", async () => {
    signedIn("user-1");
    prismaMock.resin.findFirst.mockResolvedValue({ id: "r1" });
    expect(await logResinUsage("r1", { amount: 40 })).toEqual({ success: true, data: undefined });
    expect(prismaMock.resin.findFirst).toHaveBeenCalledWith({ where: { id: "r1", userId: "user-1" } });
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(prismaMock.usageLog.create.mock.calls[0][0].data).toMatchObject({ itemType: "RESIN", resinId: "r1", unit: "ml", amount: 40, userId: "user-1" });
    expect(prismaMock.resin.update).toHaveBeenCalledWith({ where: { id: "r1" }, data: { usedML: { increment: 40 } } });
  });

  it("stores the unit, opened and expiry dates and batch", async () => {
    signedIn("user-1");
    prismaMock.resin.create.mockResolvedValue({ id: "r1" });
    await createResin({ ...valid, unit: "G", openedAt: "2026-11-01", expiresAt: "2027-05-01", batch: "B-42" });
    expect(prismaMock.resin.create.mock.calls[0][0].data).toMatchObject({
      unit: "G",
      openedAt: new Date("2026-11-01"),
      expiresAt: new Date("2027-05-01"),
      batch: "B-42",
      bottleSize: 1000,
    });
  });

  it("defaults to ML and stores empty dates and batch as null", async () => {
    signedIn("user-1");
    prismaMock.resin.create.mockResolvedValue({ id: "r1" });
    await createResin({ ...valid, openedAt: "", expiresAt: "", batch: "" });
    expect(prismaMock.resin.create.mock.calls[0][0].data).toMatchObject({ unit: "ML", openedAt: null, expiresAt: null, batch: null });
  });

  it("rejects an unknown unit, a malformed date and an over-long batch", async () => {
    signedIn("user-1");
    expect(await createResin({ ...valid, unit: "L" })).toEqual({ success: false, error: "Validation failed" });
    expect(await createResin({ ...valid, expiresAt: "next week" })).toEqual({ success: false, error: "Validation failed" });
    expect(await createResin({ ...valid, batch: "x".repeat(65) })).toEqual({ success: false, error: "Validation failed" });
    expect(prismaMock.resin.create).not.toHaveBeenCalled();
  });

  it("updates the unit fields on the session user's resin", async () => {
    signedIn("user-1");
    prismaMock.resin.findFirst.mockResolvedValue({ id: "r1" });
    await updateResin("r1", { ...valid, unit: "G", expiresAt: "2027-05-01" });
    expect(prismaMock.resin.update.mock.calls[0][0]).toMatchObject({
      where: { id: "r1" },
      data: { unit: "G", expiresAt: new Date("2027-05-01"), openedAt: null, batch: null },
    });
  });

  it("logs usage in g for a gram resin, with the amount unchanged (no conversion)", async () => {
    signedIn("user-1");
    prismaMock.resin.findFirst.mockResolvedValue({ id: "r1", unit: "G" });
    expect(await logResinUsage("r1", { amount: 40 })).toEqual({ success: true, data: undefined });
    expect(prismaMock.usageLog.create.mock.calls[0][0].data).toMatchObject({ itemType: "RESIN", resinId: "r1", unit: "g", amount: 40 });
    expect(prismaMock.resin.update).toHaveBeenCalledWith({ where: { id: "r1" }, data: { usedML: { increment: 40 } } });
  });
});
