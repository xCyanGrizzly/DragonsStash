"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { wishlistItemSchema } from "@/schemas/wishlist.schema";
import type { ActionResult } from "@/types/api.types";

const NAME_MAX = 160;
const BRAND_MAX = 128;

function isValidId(v: unknown): v is string {
  return typeof v === "string" && v.length > 0 && v.length <= 64;
}

function revalidateWishlist() {
  revalidatePath("/wishlist");
  revalidatePath("/showcase");
}

export async function addCatalogueWishlistItem(variantId: string): Promise<ActionResult<{ id: string }>> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isValidId(variantId)) return { success: false, error: "Catalogue item not found" };
  const userId = session.user.id;

  const variant = await prisma.productVariant.findFirst({
    where: {
      id: variantId,
      status: { not: "UNLISTED" },
      product: { kind: { in: ["PAINT", "FILAMENT"] }, status: { not: "UNLISTED" } },
    },
    select: {
      id: true,
      label: true,
      product: { select: { kind: true, name: true, brand: { select: { name: true } }, range: { select: { name: true } } } },
    },
  });
  if (!variant) return { success: false, error: "Catalogue item not found" };

  const duplicate = await prisma.wishlistItem.findFirst({
    where: { userId, catalogueVariantId: variant.id, purchasedAt: null },
    select: { id: true },
  });
  if (duplicate) return { success: false, error: "Already on your wishlist" };

  const p = variant.product;
  const name =
    p.kind === "FILAMENT"
      ? [p.range?.name, p.name].filter(Boolean).join(" ") + (variant.label ? ` (${variant.label})` : "")
      : p.name;

  try {
    const item = await prisma.wishlistItem.create({
      data: {
        userId,
        kind: p.kind,
        catalogueVariantId: variant.id,
        name: name.slice(0, NAME_MAX),
        brand: p.brand.name.slice(0, BRAND_MAX),
      },
      select: { id: true },
    });
    revalidateWishlist();
    return { success: true, data: { id: item.id } };
  } catch {
    return { success: false, error: "Failed to add to wishlist" };
  }
}

export async function createWishlistItem(input: unknown): Promise<ActionResult<{ id: string }>> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };

  const parsed = wishlistItemSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: "Validation failed" };
  const d = parsed.data;

  try {
    const item = await prisma.wishlistItem.create({
      data: {
        userId: session.user.id,
        kind: d.kind || null,
        catalogueVariantId: null,
        name: d.name,
        brand: d.brand || null,
        url: d.url || null,
        quantity: d.quantity,
        priority: d.priority,
        note: d.note || null,
      },
      select: { id: true },
    });
    revalidateWishlist();
    return { success: true, data: { id: item.id } };
  } catch {
    return { success: false, error: "Failed to add to wishlist" };
  }
}

export async function updateWishlistItem(id: string, input: unknown): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isValidId(id)) return { success: false, error: "Not found" };
  const userId = session.user.id;

  const parsed = wishlistItemSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: "Validation failed" };
  const d = parsed.data;

  const existing = await prisma.wishlistItem.findFirst({ where: { id, userId }, select: { catalogueVariantId: true } });
  if (!existing) return { success: false, error: "Not found" };

  try {
    const res = await prisma.wishlistItem.updateMany({
      where: { id, userId },
      data: {
        name: d.name,
        brand: d.brand || null,
        url: d.url || null,
        quantity: d.quantity,
        priority: d.priority,
        note: d.note || null,
        // A catalogue-linked item keeps the kind of its catalogue product.
        ...(existing.catalogueVariantId ? {} : { kind: d.kind || null }),
      },
    });
    if (res.count === 0) return { success: false, error: "Not found" };
  } catch {
    return { success: false, error: "Failed to update wishlist item" };
  }
  revalidateWishlist();
  return { success: true, data: undefined };
}

export async function deleteWishlistItem(id: string): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isValidId(id)) return { success: false, error: "Not found" };

  try {
    const res = await prisma.wishlistItem.deleteMany({ where: { id, userId: session.user.id } });
    if (res.count === 0) return { success: false, error: "Not found" };
  } catch {
    return { success: false, error: "Failed to delete wishlist item" };
  }
  revalidateWishlist();
  return { success: true, data: undefined };
}

/** Marks an item bought (or not). Never creates inventory: the user adds it explicitly. */
export async function setWishlistItemPurchased(id: string, purchased: boolean): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isValidId(id) || typeof purchased !== "boolean") return { success: false, error: "Not found" };

  try {
    const res = await prisma.wishlistItem.updateMany({
      where: { id, userId: session.user.id },
      data: { purchasedAt: purchased ? new Date() : null },
    });
    if (res.count === 0) return { success: false, error: "Not found" };
  } catch {
    return { success: false, error: "Failed to update wishlist item" };
  }
  revalidateWishlist();
  return { success: true, data: undefined };
}
