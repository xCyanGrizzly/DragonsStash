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
    expect(prismaMock.paint.update).not.toHaveBeenCalled();
  });

  it("refuses an unknown variant", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "paint-1" });
    prismaMock.productVariant.findUnique.mockResolvedValue(null);
    expect(await linkPaintToVariant("paint-1", "forged")).toEqual({ success: false, error: "Catalogue item not found" });
  });

  it("links only the catalogue column, never the paint's own fields", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "paint-1" });
    prismaMock.productVariant.findUnique.mockResolvedValue({ id: "v1" });
    expect(await linkPaintToVariant("paint-1", "v1")).toEqual({ success: true, data: undefined });
    expect(prismaMock.paint.update).toHaveBeenCalledWith({
      where: { id: "paint-1" },
      data: { catalogueVariantId: "v1", catalogueLinkDismissedAt: null },
    });
  });

  it("rejects a malformed variant id without touching the database", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "paint-1" });
    expect(await linkPaintToVariant("paint-1", 123 as unknown as string)).toEqual({
      success: false,
      error: "Catalogue item not found",
    });
    expect(prismaMock.productVariant.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.paint.update).not.toHaveBeenCalled();
  });
});

describe("dismissPaintLink", () => {
  it("records the dismissal for the owner's paint", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "paint-1" });
    await dismissPaintLink("paint-1");
    expect(prismaMock.paint.update.mock.calls[0][0]).toMatchObject({
      where: { id: "paint-1" },
      data: { catalogueLinkDismissedAt: expect.any(Date) },
    });
  });

  it("rejects an oversized paint id without touching the database", async () => {
    signedIn("user-1");
    expect(await dismissPaintLink("x".repeat(65))).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.paint.findFirst).not.toHaveBeenCalled();
    expect(prismaMock.paint.update).not.toHaveBeenCalled();
  });
});
