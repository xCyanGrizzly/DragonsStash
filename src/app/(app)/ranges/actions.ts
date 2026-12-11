"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/types/api.types";

function isValidId(v: unknown): v is string {
  return typeof v === "string" && v.length > 0 && v.length <= 64;
}

export async function followRange(rangeId: string): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isValidId(rangeId)) return { success: false, error: "Not found" };

  const range = await prisma.productRange.findFirst({
    where: { id: rangeId, kind: { in: ["PAINT", "FILAMENT"] } },
    select: { id: true },
  });
  if (!range) return { success: false, error: "Not found" };

  try {
    await prisma.rangeFollow.upsert({
      where: { userId_rangeId: { userId: session.user.id, rangeId } },
      create: { userId: session.user.id, rangeId },
      update: {},
    });
  } catch {
    return { success: false, error: "Could not follow range" };
  }
  revalidatePath("/ranges");
  revalidatePath(`/ranges/${rangeId}`);
  return { success: true, data: undefined };
}

export async function unfollowRange(rangeId: string): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isValidId(rangeId)) return { success: false, error: "Not found" };

  try {
    await prisma.rangeFollow.deleteMany({ where: { userId: session.user.id, rangeId } });
  } catch {
    return { success: false, error: "Could not unfollow range" };
  }
  revalidatePath("/ranges");
  revalidatePath(`/ranges/${rangeId}`);
  return { success: true, data: undefined };
}
