import Link from "next/link";
import { ColorSwatch } from "@/components/shared/color-swatch";
import { AddToWishlistButton } from "@/components/shared/add-to-wishlist-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { matchLabel } from "@/lib/colour/labels";
import type { CataloguePaintSummary, ColourMatchInfo } from "@/types/colour.types";

interface CataloguePaintRowProps {
  paint: CataloguePaintSummary;
  match?: ColourMatchInfo;
  wishlisted?: boolean;
  isNew?: boolean;
  /** Extra actions after "Add to wishlist" (for example a dismiss button). */
  children?: React.ReactNode;
}

/** One catalogue paint: swatch, name, brand/range, badges, "Similar" and "Add to wishlist". Never shows a price. */
export function CataloguePaintRow({ paint, match, wishlisted, isNew, children }: CataloguePaintRowProps) {
  return (
    <div className="flex items-center gap-3 py-1.5 text-sm">
      {paint.colorHex ? (
        <ColorSwatch hex={paint.colorHex} size="md" className="shrink-0" />
      ) : (
        <div className="h-6 w-6 shrink-0 rounded-sm border border-dashed border-border" title="No colour" />
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{paint.name}</p>
        <p className="truncate text-xs text-muted-foreground">
          {paint.brandName}
          {paint.rangeName ? ` · ${paint.rangeName}` : ""}
        </p>
      </div>
      {match && <Badge variant="secondary" className="shrink-0 text-xs">{matchLabel(match)}</Badge>}
      {paint.owned > 0 && <Badge className="shrink-0 text-xs">Owned{paint.owned > 1 ? ` ×${paint.owned}` : ""}</Badge>}
      {wishlisted && <Badge variant="outline" className="shrink-0 text-xs">Wishlisted</Badge>}
      {isNew && <Badge className="shrink-0 text-xs">New</Badge>}
      {paint.discontinued && <Badge variant="outline" className="shrink-0 text-xs">Discontinued</Badge>}
      {paint.unlisted && <Badge variant="outline" className="shrink-0 text-xs">Unlisted</Badge>}
      {!paint.unlisted && (
        <Button variant="ghost" size="sm" asChild>
          <Link href={`/paints/similar?variant=${encodeURIComponent(paint.variantId)}`}>Similar</Link>
        </Button>
      )}
      {!paint.unlisted && <AddToWishlistButton variantId={paint.variantId} wishlisted={wishlisted} />}
      {children}
    </div>
  );
}
