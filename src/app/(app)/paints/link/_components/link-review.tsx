"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ColorSwatch } from "@/components/shared/color-swatch";
import type { PaintMatchSuggestion } from "@/lib/catalogue/match";
import { linkPaintToVariant, dismissPaintLink } from "../actions";

export function LinkReview({ suggestions }: { suggestions: PaintMatchSuggestion[] }) {
  const [done, setDone] = useState<Set<string>>(new Set());
  const [isPending, startTransition] = useTransition();
  const remaining = suggestions.filter((s) => !done.has(s.paintId));

  function finish(paintId: string) {
    setDone((d) => new Set(d).add(paintId));
  }

  function link(paintId: string, variantId: string) {
    startTransition(async () => {
      const res = await linkPaintToVariant(paintId, variantId);
      if (res.success) finish(paintId);
      else toast.error(res.error);
    });
  }

  function skip(paintId: string) {
    startTransition(async () => {
      const res = await dismissPaintLink(paintId);
      if (res.success) finish(paintId);
      else toast.error(res.error);
    });
  }

  if (remaining.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No suggestions left. New paints you add from the catalogue are linked automatically.
      </p>
    );
  }

  return (
    <ul className="space-y-3">
      {remaining.map((s) => (
        <li key={s.paintId} className="rounded-lg border p-3">
          <div className="mb-2 flex items-center gap-2">
            <ColorSwatch hex={s.paintColorHex} size="md" />
            <span className="font-medium">{s.paintName}</span>
            <span className="text-sm text-muted-foreground">{s.paintBrand}</span>
            <Button variant="ghost" size="sm" className="ml-auto" disabled={isPending} onClick={() => skip(s.paintId)}>
              Skip
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {s.candidates.map((c) => (
              <Button key={c.variantId} variant="outline" size="sm" disabled={isPending} onClick={() => link(s.paintId, c.variantId)}>
                {c.colorHex && <ColorSwatch hex={c.colorHex} size="sm" className="mr-2" />}
                {c.brandName} · {c.rangeName ?? "—"} · {c.productName}
                {c.confidence === "exact" && <Badge className="ml-2 text-[10px]">same brand</Badge>}
              </Button>
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}
