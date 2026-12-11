"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/types/api.types";

function isValidId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 64;
}

async function ownFilament(
  filamentId: string,
): Promise<{ error: "Unauthorized" | "Not found" } | { filament: { id: string }; userId: string }> {
  const session = await auth();
  if (!session?.user?.id) return { error: "Unauthorized" };
  if (!isValidId(filamentId)) return { error: "Not found" };
  const filament = await prisma.filament.findFirst({ where: { id: filamentId, userId: session.user.id }, select: { id: true } });
  if (!filament) return { error: "Not found" };
  return { filament, userId: session.user.id };
}

export async function linkFilamentToVariant(filamentId: string, variantId: string): Promise<ActionResult> {
  const owned = await ownFilament(filamentId);
  if ("error" in owned) return { success: false, error: owned.error };
  if (!isValidId(variantId)) return { success: false, error: "Catalogue item not found" };
  const variant = await prisma.productVariant.findFirst({
    where: { id: variantId, status: { not: "UNLISTED" }, product: { kind: "FILAMENT", status: { not: "UNLISTED" } } },
    select: { id: true },
  });
  if (!variant) return { success: false, error: "Catalogue item not found" };

  const result = await prisma.filament.updateMany({
    where: { id: filamentId, userId: owned.userId },
    data: { catalogueVariantId: variant.id, catalogueLinkDismissedAt: null },
  });
  if (result.count === 0) return { success: false, error: "Not found" };
  revalidatePath("/filaments/link");
  revalidatePath("/filaments");
  return { success: true, data: undefined };
}

export async function dismissFilamentLink(filamentId: string): Promise<ActionResult> {
  const owned = await ownFilament(filamentId);
  if ("error" in owned) return { success: false, error: owned.error };
  const result = await prisma.filament.updateMany({
    where: { id: filamentId, userId: owned.userId },
    data: { catalogueLinkDismissedAt: new Date() },
  });
  if (result.count === 0) return { success: false, error: "Not found" };
  revalidatePath("/filaments/link");
  return { success: true, data: undefined };
}
