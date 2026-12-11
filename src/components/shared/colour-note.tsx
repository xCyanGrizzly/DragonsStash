import { cn } from "@/lib/utils";

/** Spec §1.7: swatches are approximate screen colours. Shown on every colour page. */
export function ColourNote({ className }: { className?: string }) {
  return (
    <p className={cn("text-xs text-muted-foreground", className)}>
      Swatches are approximate screen colours. Check a real swatch or colour chart before you buy.
    </p>
  );
}
