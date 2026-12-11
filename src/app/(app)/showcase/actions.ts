"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/types/api.types";

export async function setShowcaseEnabled(enabled: boolean): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (typeof enabled !== "boolean") return { success: false, error: "Validation failed" };
  const userId = session.user.id;

  try {
    await prisma.showcase.upsert({ where: { userId }, create: { userId, enabled }, update: { enabled } });
  } catch {
    return { success: false, error: "Failed to update showcase" };
  }
  revalidatePath("/showcase", "layout");
  return { success: true, data: undefined };
}
