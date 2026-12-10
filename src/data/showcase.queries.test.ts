import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock } from "@/test/mocks";
import { hashShareToken, generateShareToken } from "@/lib/security/share-token";

const { getRangeProgress } = vi.hoisted(() => ({ getRangeProgress: vi.fn() }));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("@/data/range-progress.queries", () => ({ getRangeProgress }));

import { getShowcaseByToken, getShowcaseByUserId, getShowcaseSettings } from "./showcase.queries";

const FORBIDDEN = ["cost", "purchaseDate", "notes", "note", "vendor", "vendorId", "location", "locationId", "email", "hashedPassword"];

function primeCollection() {
  // The mocks return MORE than the select asks for, to prove the mapping drops it.
  const secret = { cost: 99.5, purchaseDate: new Date(), notes: "SECRET-NOTE", vendorId: "v", locationId: "l" };
  prismaMock.paint.findMany.mockResolvedValue([{ name: "Abaddon Black", brand: "Warhammer", line: "Base", color: "Black", colorHex: "#231F20", finish: "Matte", ...secret }]);
  prismaMock.filament.findMany.mockResolvedValue([{ name: "PLA Basic", brand: "Bambu Lab", material: "PLA", color: "Black", colorHex: "#000000", diameter: 1.75, ...secret }]);
  prismaMock.resin.findMany.mockResolvedValue([{ name: "Grey", brand: "Elegoo", resinType: "Standard", color: "Grey", colorHex: "#888888", ...secret }]);
  prismaMock.supply.findMany.mockResolvedValue([{ name: "Glitter", brand: "X", category: "Glitter", color: null, colorHex: null, ...secret }]);
  prismaMock.wishlistItem.findMany.mockResolvedValue([{
    id: "w1", kind: "PAINT", name: "Dragon Red", brand: "Vallejo", url: null, quantity: 1, priority: "HIGH",
    note: "SECRET-NOTE", catalogueVariant: { colorHex: "#AA0000" },
  }]);
  getRangeProgress.mockResolvedValue([{ rangeId: "r1", rangeName: "Base", brandName: "Warhammer", discontinued: false, owned: 3, total: 40, followed: true }]);
}

beforeEach(() => vi.clearAllMocks());

describe("getShowcaseByToken", () => {
  it("never queries the database for a malformed token", async () => {
    for (const bad of ["", "short", "a".repeat(42) + "!", "../../etc/passwd", "a".repeat(500)]) {
      expect(await getShowcaseByToken(bad)).toBeNull();
    }
    expect(prismaMock.showcase.findFirst).not.toHaveBeenCalled();
  });

  it("looks the token up by hash on enabled showcases only; revoked or disabled → null", async () => {
    const token = generateShareToken();
    prismaMock.showcase.findFirst.mockResolvedValue(null);
    expect(await getShowcaseByToken(token)).toBeNull();
    expect(prismaMock.showcase.findFirst.mock.calls[0][0]).toEqual({
      where: { shareTokenHash: hashShareToken(token), enabled: true },
      select: { user: { select: { id: true, name: true } } },
    });
  });

  it("returns the collection without prices, notes, vendors, locations or e-mail", async () => {
    prismaMock.showcase.findFirst.mockResolvedValue({ user: { id: "owner-1", name: "Sam" } });
    primeCollection();
    const data = await getShowcaseByToken(generateShareToken());

    expect(data).not.toBeNull();
    const json = JSON.stringify(data);
    for (const key of FORBIDDEN) expect(json).not.toContain(`"${key}"`);
    expect(json).not.toContain("SECRET-NOTE");
    expect(data!.paints).toEqual([{ name: "Abaddon Black", brand: "Warhammer", line: "Base", color: "Black", colorHex: "#231F20", finish: "Matte" }]);
    expect(data!.ranges).toEqual([{ rangeName: "Base", brandName: "Warhammer", owned: 3, total: 40 }]);

    for (const d of [prismaMock.paint, prismaMock.filament, prismaMock.resin, prismaMock.supply, prismaMock.wishlistItem]) {
      const args = d.findMany.mock.calls[0][0];
      expect(args.where.userId).toBe("owner-1");
      for (const key of FORBIDDEN) expect(args.select).not.toHaveProperty(key);
    }
    expect(prismaMock.wishlistItem.findMany.mock.calls[0][0].where).toEqual({ userId: "owner-1", purchasedAt: null });
  });
});

describe("getShowcaseByUserId", () => {
  it("returns null unless the owner enabled their showcase", async () => {
    prismaMock.showcase.findFirst.mockResolvedValue(null);
    expect(await getShowcaseByUserId("owner-1", "viewer-1")).toBeNull();
    expect(prismaMock.showcase.findFirst.mock.calls[0][0].where).toEqual({ userId: "owner-1", enabled: true });
    expect(prismaMock.paint.findMany).not.toHaveBeenCalled();
  });
});

describe("getShowcaseSettings", () => {
  it("defaults to off with no link, and never returns the hash", async () => {
    prismaMock.showcase.findUnique.mockResolvedValue(null);
    expect(await getShowcaseSettings("user-1")).toEqual({ enabled: false, hasShareLink: false, shareCreatedAt: null });
    prismaMock.showcase.findUnique.mockResolvedValue({ enabled: true, shareTokenHash: "f".repeat(64), shareCreatedAt: new Date(0) });
    const s = await getShowcaseSettings("user-1");
    expect(s).toEqual({ enabled: true, hasShareLink: true, shareCreatedAt: new Date(0) });
    expect(JSON.stringify(s)).not.toContain("f".repeat(64));
  });
});
