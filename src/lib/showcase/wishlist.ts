import { safeHttpUrl } from "@/lib/security/safe-url";
import type { ShowcaseWishlistItem } from "@/types/showcase.types";
import type { WishlistKind, WishlistPriority } from "@/types/wishlist.types";

export interface ShowcaseWishlistRow {
  id: string;
  kind: WishlistKind | null;
  name: string;
  brand: string | null;
  url: string | null;
  quantity: number;
  priority: WishlistPriority;
  catalogueVariant: { colorHex: string | null } | null;
  /** Only used to compute the two booleans below; never copied to the output. Owner-facing / anonymous
   *  callers select only `id` (existence); `reserverId` is selected only for a logged-in non-owner viewer. */
  reservation?: { id?: string; reserverId?: string } | null;
}

export function toShowcaseWishlist(rows: ShowcaseWishlistRow[], viewerId: string | null): ShowcaseWishlistItem[] {
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    name: r.name,
    brand: r.brand,
    url: safeHttpUrl(r.url),
    quantity: r.quantity,
    priority: r.priority,
    colorHex: r.catalogueVariant?.colorHex ?? null,
    reserved: !!r.reservation,
    reservedByViewer: !!r.reservation && viewerId !== null && r.reservation.reserverId === viewerId,
  }));
}
