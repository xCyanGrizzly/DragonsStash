"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/types/api.types";

function isValidId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 64;
}

async function ownPaint(
  paintId: string,
): Promise<{ error: "Unauthorized" | "Not found" } | { paint: { id: string }; userId: string }> {
  const session = await auth();
  if (!session?.user?.id) return { error: "Unauthorized" };
  if (!isValidId(paintId)) return { error: "Not found" };
  const paint = await prisma.paint.findFirst({ where: { id: paintId, userId: session.user.id }, select: { id: true } });
  if (!paint) return { error: "Not found" };
  return { paint, userId: session.user.id };
}

export async function linkPaintToVariant(paintId: string, variantId: string): Promise<ActionResult> {
  const owned = await ownPaint(paintId);
  if ("error" in owned) return { success: false, error: owned.error };
  if (!isValidId(variantId)) return { success: false, error: "Catalogue item not found" };
  const variant = await prisma.productVariant.findFirst({
    where: { id: variantId, status: { not: "UNLISTED" }, product: { kind: "PAINT", status: { not: "UNLISTED" } } },
    select: { id: true },
  });
  if (!variant) return { success: false, error: "Catalogue item not found" };

  const result = await prisma.paint.updateMany({
    where: { id: paintId, userId: owned.userId },
    data: { catalogueVariantId: variant.id, catalogueLinkDismissedAt: null },
  });
  if (result.count === 0) return { success: false, error: "Not found" };
  revalidatePath("/paints/link");
  revalidatePath("/paints");
  return { success: true, data: undefined };
}

export async function dismissPaintLink(paintId: string): Promise<ActionResult> {
  const owned = await ownPaint(paintId);
  if ("error" in owned) return { success: false, error: owned.error };
  const result = await prisma.paint.updateMany({
    where: { id: paintId, userId: owned.userId },
    data: { catalogueLinkDismissedAt: new Date() },
  });
  if (result.count === 0) return { success: false, error: "Not found" };
  revalidatePath("/paints/link");
  return { success: true, data: undefined };
}
