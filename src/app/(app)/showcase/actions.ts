"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { generateShareToken, hashShareToken } from "@/lib/security/share-token";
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

/** Creates or replaces the share link. The token is returned once; only its hash is stored. */
export async function createShareLink(): Promise<ActionResult<{ path: string }>> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  const userId = session.user.id;

  const token = generateShareToken();
  const shareTokenHash = hashShareToken(token);
  const shareCreatedAt = new Date();
  try {
    await prisma.showcase.upsert({
      where: { userId },
      create: { userId, shareTokenHash, shareCreatedAt },
      update: { shareTokenHash, shareCreatedAt },
    });
  } catch {
    return { success: false, error: "Failed to create share link" };
  }
  revalidatePath("/showcase");
  return { success: true, data: { path: `/share/${token}` } };
}

export async function revokeShareLink(): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };

  try {
    await prisma.showcase.updateMany({
      where: { userId: session.user.id },
      data: { shareTokenHash: null, shareCreatedAt: null },
    });
  } catch {
    return { success: false, error: "Failed to revoke share link" };
  }
  revalidatePath("/showcase");
  return { success: true, data: undefined };
}
