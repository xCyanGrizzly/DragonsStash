import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { createSupply, updateSupply, deleteSupply, archiveSupply, logSupplyUsage } from "./actions";

const valid = { name: "Holo Glitter", brand: "Generic", category: "Glitter", totalAmount: 100, usedAmount: 0, unit: "g" };

beforeEach(() => vi.clearAllMocks());

describe("supply actions", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await createSupply(valid)).toEqual({ success: false, error: "Unauthorized" });
    expect(prismaMock.supply.create).not.toHaveBeenCalled();
  });

  it("stores empty colour fields as null", async () => {
    signedIn("user-1");
    prismaMock.supply.create.mockResolvedValue({ id: "s1" });
    expect(await createSupply({ ...valid, color: "", colorHex: "" })).toEqual({ success: true, data: { id: "s1" } });
    expect(prismaMock.supply.create.mock.calls[0][0].data).toMatchObject({ userId: "user-1", color: null, colorHex: null });
  });

  it("refuses to update, delete or archive another user's supply", async () => {
    signedIn("user-1");
    prismaMock.supply.findFirst.mockResolvedValue(null);
    expect(await updateSupply("s-other", valid)).toEqual({ success: false, error: "Not found" });
    expect(await deleteSupply("s-other")).toEqual({ success: false, error: "Not found" });
    expect(await archiveSupply("s-other")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.supply.findFirst.mock.calls[0][0]).toEqual({ where: { id: "s-other", userId: "user-1" } });
    expect(prismaMock.supply.findFirst.mock.calls[1][0]).toEqual({ where: { id: "s-other", userId: "user-1" } });
    expect(prismaMock.supply.findFirst.mock.calls[2][0]).toEqual({ where: { id: "s-other", userId: "user-1" } });
    expect(prismaMock.supply.update).not.toHaveBeenCalled();
    expect(prismaMock.supply.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.supply.delete).not.toHaveBeenCalled();
  });

  it("logs usage in the supply's own unit", async () => {
    signedIn("user-1");
    prismaMock.supply.findFirst.mockResolvedValue({ id: "s1", unit: "sheets" });
    expect(await logSupplyUsage("s1", { amount: 3 })).toEqual({ success: true, data: undefined });
    expect(prismaMock.supply.findFirst).toHaveBeenCalledWith({ where: { id: "s1", userId: "user-1" } });
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(prismaMock.usageLog.create.mock.calls[0][0].data).toMatchObject({ itemType: "SUPPLY", supplyId: "s1", unit: "sheets", amount: 3 });
    expect(prismaMock.supply.update).toHaveBeenCalledWith({ where: { id: "s1" }, data: { usedAmount: { increment: 3 } } });
  });
});
