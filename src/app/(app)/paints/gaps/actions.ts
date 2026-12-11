"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isDismissalKey } from "@/lib/colour/dismissal-keys";
import type { ActionResult } from "@/types/api.types";

/** Hide one gap or one suggestion for the session user. Shared by /paints/gaps and /paints/goals. */
export async function dismissColourSuggestion(key: string): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isDismissalKey(key)) return { success: false, error: "Invalid key" };
  const userId = session.user.id;

  try {
    await prisma.colourSuggestionDismissal.upsert({
      where: { userId_key: { userId, key } },
      create: { userId, key },
      update: {},
    });
  } catch {
    return { success: false, error: "Could not dismiss" };
  }
  revalidatePath("/paints/gaps");
  revalidatePath("/paints/goals");
  return { success: true, data: undefined };
}

/** Bring back every dismissed gap and gap suggestion of the session user. */
export async function resetGapDismissals(): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };

  try {
    await prisma.colourSuggestionDismissal.deleteMany({
      where: { userId: session.user.id, OR: [{ key: { startsWith: "gap:" } }, { key: { startsWith: "suggest:gap-" } }] },
    });
  } catch {
    return { success: false, error: "Could not reset" };
  }
  revalidatePath("/paints/gaps");
  return { success: true, data: undefined };
}
