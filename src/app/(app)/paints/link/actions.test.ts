import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { linkPaintToVariant, dismissPaintLink } from "./actions";

beforeEach(() => vi.clearAllMocks());

describe("linkPaintToVariant", () => {
  it("refuses another user's paint", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue(null);
    expect(await linkPaintToVariant("paint-x", "v1")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.paint.findFirst).toHaveBeenCalledWith({ where: { id: "paint-x", userId: "user-1" }, select: { id: true } });
    expect(prismaMock.paint.updateMany).not.toHaveBeenCalled();
  });

  it("refuses an unknown variant", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "paint-1" });
    prismaMock.productVariant.findFirst.mockResolvedValue(null);
    expect(await linkPaintToVariant("paint-1", "forged")).toEqual({ success: false, error: "Catalogue item not found" });
  });

  it("only resolves variants belonging to a PAINT product", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "paint-1" });
    prismaMock.productVariant.findFirst.mockResolvedValue({ id: "v1" });
    prismaMock.paint.updateMany.mockResolvedValue({ count: 1 });
    await linkPaintToVariant("paint-1", "v1");
    expect(prismaMock.productVariant.findFirst.mock.calls[0][0].where).toMatchObject({
      id: "v1",
      product: { kind: "PAINT" },
    });
  });

  it("links only the catalogue column, never the paint's own fields", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "paint-1" });
    prismaMock.productVariant.findFirst.mockResolvedValue({ id: "v1" });
    prismaMock.paint.updateMany.mockResolvedValue({ count: 1 });
    expect(await linkPaintToVariant("paint-1", "v1")).toEqual({ success: true, data: undefined });
    expect(prismaMock.paint.updateMany).toHaveBeenCalledWith({
      where: { id: "paint-1", userId: "user-1" },
      data: { catalogueVariantId: "v1", catalogueLinkDismissedAt: null },
    });
  });

  it("reports not found when the ownership check races and updateMany touches no rows", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "paint-1" });
    prismaMock.productVariant.findFirst.mockResolvedValue({ id: "v1" });
    prismaMock.paint.updateMany.mockResolvedValue({ count: 0 });
    expect(await linkPaintToVariant("paint-1", "v1")).toEqual({ success: false, error: "Not found" });
  });

  it("refuses to link an UNLISTED variant", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "paint-1" });
    prismaMock.productVariant.findFirst.mockResolvedValue(null);
    expect(await linkPaintToVariant("paint-1", "v-unlisted")).toEqual({ success: false, error: "Catalogue item not found" });
    expect(prismaMock.productVariant.findFirst.mock.calls[0][0].where).toMatchObject({
      id: "v-unlisted",
      status: { not: "UNLISTED" },
      product: { kind: "PAINT", status: { not: "UNLISTED" } },
    });
  });

  it("refuses to link a variant whose product is UNLISTED", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "paint-1" });
    prismaMock.productVariant.findFirst.mockResolvedValue(null);
    expect(await linkPaintToVariant("paint-1", "v1")).toEqual({ success: false, error: "Catalogue item not found" });
    expect(prismaMock.productVariant.findFirst.mock.calls[0][0].where).toMatchObject({
      id: "v1",
      status: { not: "UNLISTED" },
      product: { kind: "PAINT", status: { not: "UNLISTED" } },
    });
  });

  it("rejects a malformed variant id without touching the database", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "paint-1" });
    expect(await linkPaintToVariant("paint-1", 123 as unknown as string)).toEqual({
      success: false,
      error: "Catalogue item not found",
    });
    expect(prismaMock.productVariant.findFirst).not.toHaveBeenCalled();
    expect(prismaMock.paint.updateMany).not.toHaveBeenCalled();
  });
});

describe("dismissPaintLink", () => {
  it("records the dismissal for the owner's paint", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "paint-1" });
    prismaMock.paint.updateMany.mockResolvedValue({ count: 1 });
    await dismissPaintLink("paint-1");
    expect(prismaMock.paint.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: "paint-1", userId: "user-1" },
      data: { catalogueLinkDismissedAt: expect.any(Date) },
    });
  });

  it("reports not found when updateMany touches no rows", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "paint-1" });
    prismaMock.paint.updateMany.mockResolvedValue({ count: 0 });
    expect(await dismissPaintLink("paint-1")).toEqual({ success: false, error: "Not found" });
  });

  it("rejects an oversized paint id without touching the database", async () => {
    signedIn("user-1");
    expect(await dismissPaintLink("x".repeat(65))).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.paint.findFirst).not.toHaveBeenCalled();
    expect(prismaMock.paint.updateMany).not.toHaveBeenCalled();
  });
});
