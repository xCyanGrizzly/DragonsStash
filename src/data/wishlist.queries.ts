import { prisma } from "@/lib/prisma";
import type { WishlistEntry } from "@/types/wishlist.types";

export async function getWishlist(userId: string): Promise<WishlistEntry[]> {
  const rows = await prisma.wishlistItem.findMany({
    where: { userId },
    orderBy: [{ purchasedAt: { sort: "asc", nulls: "first" } }, { priority: "desc" }, { createdAt: "desc" }],
    take: 500,
    select: {
      id: true, kind: true, catalogueVariantId: true, name: true, brand: true, url: true,
      quantity: true, priority: true, note: true, purchasedAt: true, createdAt: true,
      catalogueVariant: { select: { colorHex: true, status: true } },
      reservation: { select: { id: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    catalogueVariantId: r.catalogueVariantId,
    name: r.name,
    brand: r.brand,
    url: r.url,
    quantity: r.quantity,
    priority: r.priority,
    note: r.note,
    purchasedAt: r.purchasedAt,
    createdAt: r.createdAt,
    colorHex: r.catalogueVariant?.colorHex ?? null,
    catalogueStatus: r.catalogueVariant?.status ?? null,
    reserved: !!r.reservation,
  }));
}
