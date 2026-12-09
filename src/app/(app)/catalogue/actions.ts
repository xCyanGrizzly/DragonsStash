"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/types/api.types";

export async function triggerCatalogueSync(input: { dryRun: boolean }): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (session.user.role !== "ADMIN") return { success: false, error: "Admin access required" };

  try {
    await prisma.$executeRawUnsafe(
      "SELECT pg_notify('catalogue_sync', $1)",
      JSON.stringify({ sourceKey: "paintdex", dryRun: input?.dryRun === true }),
    );
    revalidatePath("/catalogue");
    return { success: true, data: undefined };
  } catch {
    return { success: false, error: "Could not reach the worker" };
  }
}
