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
      catalogueVariant: {
        select: {
          colorHex: true, status: true, netWeightG: true, diameterMm: true, emptySpoolWeightG: true, volumeMl: true,
          product: { select: { name: true, material: true, range: { select: { name: true } } } },
        },
      },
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
    catalogueProductName: r.catalogueVariant?.product.name ?? null,
    material: r.catalogueVariant?.product.material ?? null,
    diameter: r.catalogueVariant?.diameterMm ?? null,
    spoolWeight: r.catalogueVariant?.netWeightG ?? null,
    emptySpoolWeight: r.catalogueVariant?.emptySpoolWeightG ?? null,
    line: r.catalogueVariant?.product.range?.name ?? null,
    volume: r.catalogueVariant?.volumeMl ?? null,
  }));
}
