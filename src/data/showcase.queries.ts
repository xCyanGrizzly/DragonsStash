import { prisma } from "@/lib/prisma";
import { getRangeProgress } from "@/data/range-progress.queries";
import { hashShareToken, isWellFormedShareToken } from "@/lib/security/share-token";
import { toShowcaseWishlist } from "@/lib/showcase/wishlist";
import type { ShowcaseData, ShowcaseDirectoryEntry, ShowcaseSettings } from "@/types/showcase.types";

const SHOWCASE_TAKE = 2000;
const FALLBACK_NAME = "A Dragon's Stash collector";
const OWNER_SELECT = { user: { select: { id: true, name: true } } } as const;

function displayName(name: string | null): string {
  return name?.trim() || FALLBACK_NAME;
}

/** Explicit selects AND explicit mapping: nothing outside these columns can reach a viewer. */
async function loadShowcase(ownerId: string, ownerName: string | null, viewerId: string | null): Promise<ShowcaseData> {
  const owned = { userId: ownerId, archived: false };
  const order = [{ brand: "asc" as const }, { name: "asc" as const }];
  const [paints, filaments, resins, supplies, wishlist, ranges] = await Promise.all([
    prisma.paint.findMany({
      where: owned, orderBy: order, take: SHOWCASE_TAKE,
      select: { name: true, brand: true, line: true, color: true, colorHex: true, finish: true },
    }),
    prisma.filament.findMany({
      where: owned, orderBy: order, take: SHOWCASE_TAKE,
      select: { name: true, brand: true, material: true, color: true, colorHex: true, diameter: true },
    }),
    prisma.resin.findMany({
      where: owned, orderBy: order, take: SHOWCASE_TAKE,
      select: { name: true, brand: true, resinType: true, color: true, colorHex: true },
    }),
    prisma.supply.findMany({
      where: owned, orderBy: order, take: SHOWCASE_TAKE,
      select: { name: true, brand: true, category: true, color: true, colorHex: true },
    }),
    prisma.wishlistItem.findMany({
      where: { userId: ownerId, purchasedAt: null },
      orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
      take: 500,
      select: {
        id: true, kind: true, name: true, brand: true, url: true, quantity: true, priority: true,
        catalogueVariant: { select: { colorHex: true } },
        // Read only to compute reserved / reservedByViewer; toShowcaseWishlist never outputs it.
        // The owner and anonymous share-link visitors (viewerId null or the owner) must NEVER have
        // reserverId selected — only existence. Only a different logged-in viewer gets reserverId,
        // to tell them apart from other reservers.
        reservation: viewerId && viewerId !== ownerId ? { select: { reserverId: true } } : { select: { id: true } },
      },
    }),
    getRangeProgress(ownerId),
  ]);

  return {
    ownerId,
    ownerName: displayName(ownerName),
    paints: paints.map((p) => ({ name: p.name, brand: p.brand, line: p.line, color: p.color, colorHex: p.colorHex, finish: p.finish })),
    filaments: filaments.map((f) => ({ name: f.name, brand: f.brand, material: f.material, color: f.color, colorHex: f.colorHex, diameter: f.diameter })),
    resins: resins.map((r) => ({ name: r.name, brand: r.brand, resinType: r.resinType, color: r.color, colorHex: r.colorHex })),
    supplies: supplies.map((s) => ({ name: s.name, brand: s.brand, category: s.category, color: s.color, colorHex: s.colorHex })),
    wishlist: toShowcaseWishlist(wishlist, viewerId),
    ranges: ranges.map((r) => ({ rangeName: r.rangeName, brandName: r.brandName, owned: r.owned, total: r.total })),
  };
}

export async function getShowcaseSettings(userId: string): Promise<ShowcaseSettings> {
  const row = await prisma.showcase.findUnique({
    where: { userId },
    select: { enabled: true, shareTokenHash: true, shareCreatedAt: true },
  });
  return {
    enabled: row?.enabled ?? false,
    hasShareLink: !!row?.shareTokenHash,
    shareCreatedAt: row?.shareCreatedAt ?? null,
  };
}

/** In-app view for a logged-in viewer. */
export async function getShowcaseByUserId(ownerId: string, viewerId: string): Promise<ShowcaseData | null> {
  if (typeof ownerId !== "string" || ownerId.length === 0 || ownerId.length > 64) return null;
  const row = await prisma.showcase.findFirst({ where: { userId: ownerId, enabled: true }, select: OWNER_SELECT });
  if (!row) return null;
  return loadShowcase(row.user.id, row.user.name, viewerId);
}

/** Public share link. A malformed token never reaches the database. */
export async function getShowcaseByToken(token: string): Promise<ShowcaseData | null> {
  if (!isWellFormedShareToken(token)) return null;
  const row = await prisma.showcase.findFirst({
    where: { shareTokenHash: hashShareToken(token), enabled: true },
    select: OWNER_SELECT,
  });
  if (!row) return null;
  return loadShowcase(row.user.id, row.user.name, null);
}

export async function getShowcaseDirectory(viewerId: string): Promise<ShowcaseDirectoryEntry[]> {
  const rows = await prisma.showcase.findMany({
    where: { enabled: true },
    orderBy: { updatedAt: "desc" },
    take: 200,
    select: OWNER_SELECT,
  });
  return rows.map((r) => ({ userId: r.user.id, name: displayName(r.user.name), isSelf: r.user.id === viewerId }));
}

export interface MyReservation {
  wishlistItemId: string;
  name: string;
  brand: string | null;
  ownerId: string;
  ownerName: string;
}

/** The reserver's own list. Fine to carry the owner's display name here — this is the reserver's view, not the owner's. */
export async function getMyReservations(reserverId: string): Promise<MyReservation[]> {
  const rows = await prisma.giftReservation.findMany({
    where: { reserverId, wishlistItem: { purchasedAt: null, user: { showcase: { is: { enabled: true } } } } },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { wishlistItem: { select: { id: true, name: true, brand: true, user: { select: { id: true, name: true } } } } },
  });
  return rows.map((r) => ({
    wishlistItemId: r.wishlistItem.id,
    name: r.wishlistItem.name,
    brand: r.wishlistItem.brand,
    ownerId: r.wishlistItem.user.id,
    ownerName: displayName(r.wishlistItem.user.name),
  }));
}
