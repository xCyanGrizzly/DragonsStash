import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { logBatchUsage } from "./actions";

const KEY = "0b6f6a0e-3c1b-4f5e-9a51-6a1d8e9c2f10";
const p2002 = () => Object.assign(new Error("Unique constraint failed"), { code: "P2002" });

beforeEach(() => vi.clearAllMocks());

describe("logBatchUsage", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await logBatchUsage({ entries: [{ itemType: "PAINT", itemId: "p1", amount: 1 }] })).toEqual({ success: false, error: "Unauthorized" });
  });

  it("rejects a malformed key and oversized batches without writing", async () => {
    signedIn("user-1");
    const entry = { itemType: "PAINT", itemId: "p1", amount: 1 };
    expect(await logBatchUsage({ entries: [entry], idempotencyKey: "not-a-uuid" })).toEqual({ success: false, error: "Validation failed" });
    expect(await logBatchUsage({ entries: Array.from({ length: 101 }, () => entry) })).toEqual({ success: false, error: "Validation failed" });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("refuses another user's item without writing", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue(null);
    expect(await logBatchUsage({ entries: [{ itemType: "FILAMENT", itemId: "f-other", amount: 5 }] })).toEqual({ success: false, error: "Filament not found" });
    expect(prismaMock.filament.findFirst).toHaveBeenCalledWith({ where: { id: "f-other", userId: "user-1" } });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("stores a per-entry key, the item name and the resin's own unit", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "p1", name: "Abaddon Black" });
    prismaMock.resin.findFirst.mockResolvedValue({ id: "r1", name: "Grey Resin", unit: "G" });
    const res = await logBatchUsage({
      idempotencyKey: KEY,
      entries: [{ itemType: "PAINT", itemId: "p1", amount: 2 }, { itemType: "RESIN", itemId: "r1", amount: 30 }],
    });
    expect(res).toEqual({ success: true, data: undefined });
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(prismaMock.usageLog.create.mock.calls[0][0].data).toMatchObject({
      itemType: "PAINT", paintId: "p1", amount: 2, unit: "ml", itemName: "Abaddon Black", idempotencyKey: `${KEY}:0`, userId: "user-1",
    });
    expect(prismaMock.usageLog.create.mock.calls[1][0].data).toMatchObject({
      itemType: "RESIN", resinId: "r1", amount: 30, unit: "g", itemName: "Grey Resin", idempotencyKey: `${KEY}:1`,
    });
    expect(prismaMock.resin.update).toHaveBeenCalledWith({ where: { id: "r1" }, data: { usedML: { increment: 30 } } });
  });

  it("returns success without a second deduction when the key was already used", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "p1", name: "Abaddon Black" });
    const input = { idempotencyKey: KEY, entries: [{ itemType: "PAINT", itemId: "p1", amount: 2 }] };

    expect(await logBatchUsage(input)).toEqual({ success: true, data: undefined });
    // The second submit hits the (userId, idempotencyKey) unique index; Postgres rolls the whole
    // transaction back, so the increment queued next to the insert never lands.
    prismaMock.$transaction.mockRejectedValueOnce(p2002());
    expect(await logBatchUsage(input)).toEqual({ success: true, data: undefined });

    expect(prismaMock.$transaction).toHaveBeenCalledTimes(2);
    expect(prismaMock.usageLog.create.mock.calls.map((c) => c[0].data.idempotencyKey)).toEqual([`${KEY}:0`, `${KEY}:0`]);
    // Every stock write is inside the transaction: nothing is written outside it.
    expect(prismaMock.paint.updateMany).not.toHaveBeenCalled();
  });

  it("still fails on any other error, and on a conflict when no key was sent", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "p1", name: "Abaddon Black" });
    prismaMock.$transaction.mockRejectedValueOnce(new Error("connection lost"));
    expect(await logBatchUsage({ idempotencyKey: KEY, entries: [{ itemType: "PAINT", itemId: "p1", amount: 2 }] }))
      .toEqual({ success: false, error: "Failed to log usage" });
    prismaMock.$transaction.mockRejectedValueOnce(p2002());
    expect(await logBatchUsage({ entries: [{ itemType: "PAINT", itemId: "p1", amount: 2 }] }))
      .toEqual({ success: false, error: "Failed to log usage" });
  });
});
