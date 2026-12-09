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
): Promise<{ error: "Unauthorized" | "Not found" } | { paint: { id: string } }> {
  const session = await auth();
  if (!session?.user?.id) return { error: "Unauthorized" };
  if (!isValidId(paintId)) return { error: "Not found" };
  const paint = await prisma.paint.findFirst({ where: { id: paintId, userId: session.user.id }, select: { id: true } });
  if (!paint) return { error: "Not found" };
  return { paint };
}

export async function linkPaintToVariant(paintId: string, variantId: string): Promise<ActionResult> {
  const owned = await ownPaint(paintId);
  if ("error" in owned) return { success: false, error: owned.error };
  if (!isValidId(variantId)) return { success: false, error: "Catalogue item not found" };
  const variant = await prisma.productVariant.findUnique({ where: { id: variantId }, select: { id: true } });
  if (!variant) return { success: false, error: "Catalogue item not found" };

  await prisma.paint.update({
    where: { id: paintId },
    data: { catalogueVariantId: variant.id, catalogueLinkDismissedAt: null },
  });
  revalidatePath("/paints/link");
  revalidatePath("/paints");
  return { success: true, data: undefined };
}

export async function dismissPaintLink(paintId: string): Promise<ActionResult> {
  const owned = await ownPaint(paintId);
  if ("error" in owned) return { success: false, error: owned.error };
  await prisma.paint.update({ where: { id: paintId }, data: { catalogueLinkDismissedAt: new Date() } });
  revalidatePath("/paints/link");
  return { success: true, data: undefined };
}
