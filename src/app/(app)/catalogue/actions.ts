"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { CATALOGUE_SYNC_SOURCES, type CatalogueSyncSourceKey } from "@/lib/catalogue/attribution";
import type { ActionResult } from "@/types/api.types";

const SOURCE_KEYS: readonly string[] = CATALOGUE_SYNC_SOURCES.map((s) => s.key);

export async function triggerCatalogueSync(input: { sourceKey: CatalogueSyncSourceKey; dryRun: boolean }): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (session.user.role !== "ADMIN") return { success: false, error: "Admin access required" };

  const sourceKey = input?.sourceKey;
  if (typeof sourceKey !== "string" || !SOURCE_KEYS.includes(sourceKey)) {
    return { success: false, error: "Unknown catalogue source" };
  }

  try {
    await prisma.$executeRawUnsafe(
      "SELECT pg_notify('catalogue_sync', $1)",
      JSON.stringify({ sourceKey, dryRun: input.dryRun === true }),
    );
    revalidatePath("/catalogue");
    return { success: true, data: undefined };
  } catch {
    return { success: false, error: "Could not reach the worker" };
  }
}
