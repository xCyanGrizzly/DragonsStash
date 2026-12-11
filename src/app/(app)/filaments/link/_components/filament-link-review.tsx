"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ColorSwatch } from "@/components/shared/color-swatch";
import type { FilamentMatchSuggestion } from "@/lib/catalogue/filament-match";
import { linkFilamentToVariant, dismissFilamentLink } from "../actions";

export function FilamentLinkReview({ suggestions }: { suggestions: FilamentMatchSuggestion[] }) {
  const [done, setDone] = useState<Set<string>>(new Set());
  const [isPending, startTransition] = useTransition();
  const remaining = suggestions.filter((s) => !done.has(s.filamentId));

  function finish(filamentId: string) {
    setDone((d) => new Set(d).add(filamentId));
  }

  function link(filamentId: string, variantId: string) {
    startTransition(async () => {
      const res = await linkFilamentToVariant(filamentId, variantId);
      if (res.success) finish(filamentId);
      else toast.error(res.error);
    });
  }

  function skip(filamentId: string) {
    startTransition(async () => {
      const res = await dismissFilamentLink(filamentId);
      if (res.success) finish(filamentId);
      else toast.error(res.error);
    });
  }

  if (remaining.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No suggestions left. Filaments you add from the catalogue are linked automatically.
      </p>
    );
  }

  return (
    <ul className="space-y-3">
      {remaining.map((s) => (
        <li key={s.filamentId} className="rounded-lg border p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <ColorSwatch hex={s.filamentColorHex} size="md" />
            <span className="font-medium">{s.filamentName}</span>
            <span className="text-sm text-muted-foreground">
              {s.filamentBrand} · {s.filamentMaterial}
            </span>
            <Button variant="ghost" size="sm" className="ml-auto" disabled={isPending} onClick={() => skip(s.filamentId)}>
              Skip
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {s.candidates.map((c) => (
              <Button key={c.variantId} variant="outline" size="sm" disabled={isPending} onClick={() => link(s.filamentId, c.variantId)}>
                {c.colorHex && <ColorSwatch hex={c.colorHex} size="sm" className="mr-2" />}
                {c.brandName} · {c.rangeName ?? "—"} · {c.productName}
                {c.label && <span className="ml-1 text-muted-foreground">({c.label})</span>}
                {c.material && c.material.toUpperCase() !== s.filamentMaterial.toUpperCase() && (
                  <Badge variant="secondary" className="ml-2 text-[10px]">{c.material}</Badge>
                )}
              </Button>
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}
