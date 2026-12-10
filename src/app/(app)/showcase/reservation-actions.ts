"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/types/api.types";

function isValidId(v: unknown): v is string {
  return typeof v === "string" && v.length > 0 && v.length <= 64;
}

export async function reserveWishlistItem(itemId: string): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isValidId(itemId)) return { success: false, error: "Not found" };

  const item = await prisma.wishlistItem.findFirst({
    where: { id: itemId, purchasedAt: null, user: { showcase: { is: { enabled: true } } } },
    select: { id: true, userId: true },
  });
  if (!item) return { success: false, error: "Not found" };
  if (item.userId === session.user.id) return { success: false, error: "You cannot reserve your own wishlist item" };

  try {
    await prisma.giftReservation.create({
      data: { wishlistItemId: item.id, reserverId: session.user.id },
      select: { id: true },
    });
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code === "P2002") return { success: false, error: "Already reserved" };
    return { success: false, error: "Failed to reserve" };
  }
  revalidatePath("/showcase", "layout");
  return { success: true, data: undefined };
}

export async function cancelReservation(itemId: string): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isValidId(itemId)) return { success: false, error: "Not found" };

  try {
    const res = await prisma.giftReservation.deleteMany({ where: { wishlistItemId: itemId, reserverId: session.user.id } });
    if (res.count === 0) return { success: false, error: "Not found" };
  } catch {
    return { success: false, error: "Failed to cancel reservation" };
  }
  revalidatePath("/showcase", "layout");
  return { success: true, data: undefined };
}
