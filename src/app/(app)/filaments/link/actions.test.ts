import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { linkFilamentToVariant, dismissFilamentLink } from "./actions";

beforeEach(() => vi.clearAllMocks());

describe("linkFilamentToVariant", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await linkFilamentToVariant("f1", "v1")).toEqual({ success: false, error: "Unauthorized" });
  });

  it("refuses another user's filament", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue(null);
    expect(await linkFilamentToVariant("f-other", "v1")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.filament.findFirst).toHaveBeenCalledWith({ where: { id: "f-other", userId: "user-1" }, select: { id: true } });
    expect(prismaMock.productVariant.findFirst).not.toHaveBeenCalled();
    expect(prismaMock.filament.updateMany).not.toHaveBeenCalled();
  });

  it("refuses an UNLISTED variant or product and any non-FILAMENT variant", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue({ id: "f1" });
    prismaMock.productVariant.findFirst.mockResolvedValue(null);
    expect(await linkFilamentToVariant("f1", "v-paint")).toEqual({ success: false, error: "Catalogue item not found" });
    expect(prismaMock.productVariant.findFirst.mock.calls[0][0].where).toEqual({
      id: "v-paint",
      status: { not: "UNLISTED" },
      product: { kind: "FILAMENT", status: { not: "UNLISTED" } },
    });
    expect(prismaMock.filament.updateMany).not.toHaveBeenCalled();
  });

  it("links only the catalogue column, scoped to the owner, and clears a dismissal", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue({ id: "f1" });
    prismaMock.productVariant.findFirst.mockResolvedValue({ id: "v1" });
    prismaMock.filament.updateMany.mockResolvedValue({ count: 1 });
    expect(await linkFilamentToVariant("f1", "v1")).toEqual({ success: true, data: undefined });
    expect(prismaMock.filament.updateMany).toHaveBeenCalledWith({
      where: { id: "f1", userId: "user-1" },
      data: { catalogueVariantId: "v1", catalogueLinkDismissedAt: null },
    });
  });

  it("reports not found when updateMany touches no rows", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue({ id: "f1" });
    prismaMock.productVariant.findFirst.mockResolvedValue({ id: "v1" });
    prismaMock.filament.updateMany.mockResolvedValue({ count: 0 });
    expect(await linkFilamentToVariant("f1", "v1")).toEqual({ success: false, error: "Not found" });
  });

  it("rejects malformed ids without touching the database", async () => {
    signedIn("user-1");
    expect(await linkFilamentToVariant("x".repeat(65), "v1")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.filament.findFirst).not.toHaveBeenCalled();
    prismaMock.filament.findFirst.mockResolvedValue({ id: "f1" });
    expect(await linkFilamentToVariant("f1", 7 as unknown as string)).toEqual({ success: false, error: "Catalogue item not found" });
    expect(prismaMock.productVariant.findFirst).not.toHaveBeenCalled();
  });
});

describe("dismissFilamentLink", () => {
  it("records the dismissal for the owner's filament", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue({ id: "f1" });
    prismaMock.filament.updateMany.mockResolvedValue({ count: 1 });
    expect(await dismissFilamentLink("f1")).toEqual({ success: true, data: undefined });
    expect(prismaMock.filament.updateMany.mock.calls[0][0]).toEqual({
      where: { id: "f1", userId: "user-1" },
      data: { catalogueLinkDismissedAt: expect.any(Date) },
    });
  });

  it("refuses another user's filament", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue(null);
    expect(await dismissFilamentLink("f-other")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.filament.updateMany).not.toHaveBeenCalled();
  });
});
