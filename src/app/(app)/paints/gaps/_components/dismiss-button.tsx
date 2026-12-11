"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { dismissColourSuggestion, resetGapDismissals } from "../actions";

export function DismissButton({ dismissKey, label }: { dismissKey: string; label: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function dismiss() {
    startTransition(async () => {
      const res = await dismissColourSuggestion(dismissKey);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <Button type="button" variant="ghost" size="sm" onClick={dismiss} disabled={isPending} title={label}>
      <X className="h-4 w-4" />
      <span className="sr-only">{label}</span>
    </Button>
  );
}

export function ResetGapDismissalsButton() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function reset() {
    startTransition(async () => {
      const res = await resetGapDismissals();
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      toast.success("Dismissed gaps and suggestions are back");
      router.refresh();
    });
  }

  return (
    <Button type="button" variant="outline" size="sm" onClick={reset} disabled={isPending}>
      <RotateCcw className="mr-2 h-4 w-4" />
      Reset dismissals
    </Button>
  );
}
