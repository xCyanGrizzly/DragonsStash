"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DeleteDialog } from "@/components/shared/delete-dialog";
import { MAX_GOALS } from "@/schemas/colour-goal.schema";
import { deleteColourGoal, resetGoalDismissals } from "../actions";
import { GoalFormDialog, type GoalFormGoal } from "./goal-form";

type Brands = { id: string; name: string }[];

export function NewGoalButton({ brands, disabled }: { brands: Brands; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  // Bumped on every open and used as the dialog's key, so the form remounts fresh instead of
  // keeping react-hook-form's state from the last time it was open.
  const [openCount, setOpenCount] = useState(0);
  return (
    <>
      <Button
        size="sm"
        onClick={() => {
          setOpenCount((n) => n + 1);
          setOpen(true);
        }}
        disabled={disabled}
        title={disabled ? `You have ${MAX_GOALS} goals` : undefined}
      >
        <Plus className="mr-2 h-4 w-4" />
        New goal
      </Button>
      <GoalFormDialog key={openCount} open={open} onOpenChange={setOpen} brands={brands} />
    </>
  );
}

export function GoalCardActions({ goal, brands, hasDismissed }: { goal: GoalFormGoal; brands: Brands; hasDismissed: boolean }) {
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [editOpenCount, setEditOpenCount] = useState(0);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  function remove() {
    startTransition(async () => {
      const res = await deleteColourGoal(goal.id);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      toast.success("Goal deleted");
      setDeleteOpen(false);
      router.refresh();
    });
  }

  function reset() {
    startTransition(async () => {
      const res = await resetGoalDismissals(goal.id);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="flex shrink-0 gap-1">
      {hasDismissed && (
        <Button variant="ghost" size="sm" onClick={reset} disabled={isPending} title="Show dismissed suggestions again">
          <RotateCcw className="h-4 w-4" />
          <span className="sr-only">Reset dismissals</span>
        </Button>
      )}
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          setEditOpenCount((n) => n + 1);
          setEditOpen(true);
        }}
        title="Edit goal"
      >
        <Pencil className="h-4 w-4" />
        <span className="sr-only">Edit goal</span>
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setDeleteOpen(true)} title="Delete goal">
        <Trash2 className="h-4 w-4" />
        <span className="sr-only">Delete goal</span>
      </Button>
      <GoalFormDialog key={editOpenCount} open={editOpen} onOpenChange={setEditOpen} brands={brands} goal={goal} />
      <DeleteDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={`Delete "${goal.name}"?`}
        description="The goal and its dismissed suggestions are removed. Your paints and wishlist are not touched."
        onConfirm={remove}
        isLoading={isPending}
      />
    </div>
  );
}
