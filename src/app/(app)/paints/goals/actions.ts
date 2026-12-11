"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { suggestionKey, targetContext } from "@/lib/colour/dismissal-keys";
import { MAX_GOALS, colourGoalSchema, type ColourGoalInput } from "@/schemas/colour-goal.schema";
import type { ActionResult } from "@/types/api.types";

function isValidId(v: unknown): v is string {
  return typeof v === "string" && v.length > 0 && v.length <= 64;
}

function targetRows(targets: ColourGoalInput["targets"]) {
  return targets.map((t, position) => ({
    label: t.label,
    hex: t.hex.toUpperCase(),
    tolerance: t.tolerance,
    specialtyClass: t.specialtyClass,
    position,
  }));
}

/** Keeps only ids of catalogue brands that have paints, in the submitted order. */
async function paintBrandIds(ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const found = await prisma.catalogueBrand.findMany({
    where: { id: { in: ids }, products: { some: { kind: "PAINT" } } },
    select: { id: true },
  });
  const ok = new Set(found.map((b) => b.id));
  return [...new Set(ids)].filter((id) => ok.has(id));
}

/** The session user's dismissals of suggestions shown under these targets. */
function targetDismissalsWhere(userId: string, targetIds: string[]): Prisma.ColourSuggestionDismissalWhereInput {
  // suggestionKey(context, "") is the shared prefix "suggest:target-<id>:".
  return { userId, OR: targetIds.map((id) => ({ key: { startsWith: suggestionKey(targetContext(id), "") } })) };
}

const OWNED_GOAL_SELECT = { targets: { select: { id: true } } } satisfies Prisma.ColourGoalSelect;

function revalidateGoals() {
  revalidatePath("/paints/goals");
}

export async function createColourGoal(input: unknown): Promise<ActionResult<{ id: string }>> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  const userId = session.user.id;

  const parsed = colourGoalSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: "Validation failed" };
  const d = parsed.data;

  try {
    if ((await prisma.colourGoal.count({ where: { userId } })) >= MAX_GOALS) {
      return { success: false, error: `You can have at most ${MAX_GOALS} goals` };
    }
    const goal = await prisma.colourGoal.create({
      data: {
        userId,
        name: d.name,
        note: d.note || null,
        preferredBrandIds: await paintBrandIds(d.preferredBrandIds),
        targets: { create: targetRows(d.targets) },
      },
      select: { id: true },
    });
    revalidateGoals();
    return { success: true, data: { id: goal.id } };
  } catch {
    return { success: false, error: "Failed to create goal" };
  }
}

/** Replaces name, note, brands and all targets. The old targets' dismissals go with them. */
export async function updateColourGoal(id: string, input: unknown): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isValidId(id)) return { success: false, error: "Not found" };
  const userId = session.user.id;

  const parsed = colourGoalSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: "Validation failed" };
  const d = parsed.data;

  try {
    const preferredBrandIds = await paintBrandIds(d.preferredBrandIds);
    const found = await prisma.$transaction(async (tx) => {
      // The ownership-keyed updateMany is the sole existence/ownership gate. Old target ids are
      // only read after it reports a match, so a concurrent delete can't leak another user's rows.
      const res = await tx.colourGoal.updateMany({
        where: { id, userId },
        data: { name: d.name, note: d.note || null, preferredBrandIds },
      });
      if (res.count === 0) return false;
      const oldTargets = await tx.colourGoalTarget.findMany({ where: { goalId: id }, select: { id: true } });
      await tx.colourGoalTarget.deleteMany({ where: { goalId: id, goal: { userId } } });
      await tx.colourGoalTarget.createMany({ data: targetRows(d.targets).map((t) => ({ ...t, goalId: id })) });
      if (oldTargets.length) {
        await tx.colourSuggestionDismissal.deleteMany({
          where: targetDismissalsWhere(userId, oldTargets.map((t) => t.id)),
        });
      }
      return true;
    });
    if (!found) return { success: false, error: "Not found" };
  } catch {
    return { success: false, error: "Failed to update goal" };
  }
  revalidateGoals();
  return { success: true, data: undefined };
}

export async function deleteColourGoal(id: string): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isValidId(id)) return { success: false, error: "Not found" };
  const userId = session.user.id;

  try {
    const found = await prisma.$transaction(async (tx) => {
      const goal = await tx.colourGoal.findFirst({ where: { id, userId }, select: OWNED_GOAL_SELECT });
      if (!goal) return false;
      const res = await tx.colourGoal.deleteMany({ where: { id, userId } });
      if (res.count === 0) return false;
      if (goal.targets.length) {
        await tx.colourSuggestionDismissal.deleteMany({
          where: targetDismissalsWhere(userId, goal.targets.map((t) => t.id)),
        });
      }
      return true;
    });
    if (!found) return { success: false, error: "Not found" };
  } catch {
    return { success: false, error: "Failed to delete goal" };
  }
  revalidateGoals();
  return { success: true, data: undefined };
}

/** Bring back every dismissed suggestion of one of the session user's goals. */
export async function resetGoalDismissals(goalId: string): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isValidId(goalId)) return { success: false, error: "Not found" };
  const userId = session.user.id;

  try {
    const goal = await prisma.colourGoal.findFirst({ where: { id: goalId, userId }, select: OWNED_GOAL_SELECT });
    if (!goal) return { success: false, error: "Not found" };

    if (goal.targets.length) {
      await prisma.colourSuggestionDismissal.deleteMany({
        where: targetDismissalsWhere(userId, goal.targets.map((t) => t.id)),
      });
    }
  } catch {
    return { success: false, error: "Could not reset" };
  }
  revalidateGoals();
  return { success: true, data: undefined };
}
