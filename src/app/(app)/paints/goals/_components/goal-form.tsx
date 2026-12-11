"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { useFieldArray, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { SPECIALTY_LABELS } from "@/lib/colour/labels";
import {
  GOAL_CLASSES,
  GOAL_TOLERANCES,
  MAX_TARGETS,
  colourGoalSchema,
  type ColourGoalInput,
} from "@/schemas/colour-goal.schema";
import { createColourGoal, updateColourGoal } from "../actions";

export interface GoalFormGoal extends ColourGoalInput {
  id: string;
}

interface GoalFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  brands: { id: string; name: string }[];
  goal?: GoalFormGoal;
}

const selectClass = "h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground";
const NEW_TARGET = { label: "", hex: "#808080", tolerance: "near", specialtyClass: "OPAQUE" } as const;

export function GoalFormDialog({ open, onOpenChange, brands, goal }: GoalFormDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{goal ? "Edit goal" : "New colour goal"}</DialogTitle>
          <DialogDescription>
            Up to {MAX_TARGETS} target colours. Suggestions only appear for targets none of your paints cover.
          </DialogDescription>
        </DialogHeader>
        <GoalForm brands={brands} goal={goal} onSuccess={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function GoalForm({ brands, goal, onSuccess }: { brands: { id: string; name: string }[]; goal?: GoalFormGoal; onSuccess: () => void }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const form = useForm<ColourGoalInput>({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    resolver: zodResolver(colourGoalSchema) as any,
    defaultValues: {
      name: goal?.name ?? "",
      note: goal?.note ?? "",
      preferredBrandIds: goal?.preferredBrandIds ?? [],
      targets: goal?.targets ?? [{ ...NEW_TARGET }],
    },
  });
  const targets = useFieldArray({ control: form.control, name: "targets" });

  function onSubmit(values: ColourGoalInput) {
    startTransition(async () => {
      const res = goal ? await updateColourGoal(goal.id, values) : await createColourGoal(values);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      toast.success(goal ? "Goal updated" : "Goal created");
      onSuccess();
      router.refresh();
    });
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
        <FormField
          control={form.control}
          name="name"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Name</FormLabel>
              <FormControl>
                <Input placeholder="e.g. Ultramarine armour" maxLength={80} {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="note"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Note</FormLabel>
              <FormControl>
                <Textarea rows={2} maxLength={500} placeholder="Optional" {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="preferredBrandIds"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Preferred brands (none = any)</FormLabel>
              <FormControl>
                <select
                  multiple
                  size={5}
                  className="w-full rounded-md border border-input bg-background px-2 py-1 text-sm text-foreground"
                  value={field.value}
                  onChange={(e) => field.onChange(Array.from(e.target.selectedOptions, (o) => o.value))}
                >
                  {brands.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <div className="space-y-3">
          <p className="text-sm font-medium">Targets</p>
          {targets.fields.map((t, i) => (
            <div key={t.id} className="grid grid-cols-[auto_1fr_auto] items-start gap-2 rounded-md border p-2 sm:grid-cols-[auto_1fr_auto_auto_auto]">
              <FormField
                control={form.control}
                name={`targets.${i}.hex`}
                render={({ field }) => (
                  <FormItem>
                    <FormControl>
                      <input type="color" aria-label="Target colour" className="h-9 w-12 cursor-pointer rounded border" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name={`targets.${i}.label`}
                render={({ field }) => (
                  <FormItem>
                    <FormControl>
                      <Input placeholder="e.g. shadow" maxLength={40} {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="sm:order-last"
                onClick={() => targets.remove(i)}
                disabled={targets.fields.length <= 1}
                title="Remove target"
              >
                <Trash2 className="h-4 w-4" />
                <span className="sr-only">Remove target</span>
              </Button>
              <FormField
                control={form.control}
                name={`targets.${i}.tolerance`}
                render={({ field }) => (
                  <FormItem>
                    <FormControl>
                      <select aria-label="Tolerance" className={selectClass} {...field}>
                        {GOAL_TOLERANCES.map((t) => (
                          <option key={t} value={t}>{t}</option>
                        ))}
                      </select>
                    </FormControl>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name={`targets.${i}.specialtyClass`}
                render={({ field }) => (
                  <FormItem>
                    <FormControl>
                      <select aria-label="Kind" className={selectClass} {...field}>
                        {GOAL_CLASSES.map((c) => (
                          <option key={c} value={c}>{SPECIALTY_LABELS[c]}</option>
                        ))}
                      </select>
                    </FormControl>
                  </FormItem>
                )}
              />
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => targets.append({ ...NEW_TARGET })}
            disabled={targets.fields.length >= MAX_TARGETS}
          >
            <Plus className="mr-2 h-4 w-4" />
            Add target
          </Button>
          {(form.formState.errors.targets?.root?.message ?? form.formState.errors.targets?.message) && (
            <p className="text-sm text-destructive">
              {form.formState.errors.targets?.root?.message ?? form.formState.errors.targets?.message}
            </p>
          )}
        </div>

        <div className="flex justify-end gap-2">
          <Button type="submit" disabled={isPending}>
            {isPending ? "Saving..." : goal ? "Update" : "Create"}
          </Button>
        </div>
      </form>
    </Form>
  );
}
