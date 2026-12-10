import type { WishlistKind, WishlistPriority } from "@/types/wishlist.types";

export interface ShowcasePaint { name: string; brand: string; line: string | null; color: string; colorHex: string; finish: string }
export interface ShowcaseFilament { name: string; brand: string; material: string; color: string; colorHex: string; diameter: number }
export interface ShowcaseResin { name: string; brand: string; resinType: string; color: string; colorHex: string }
export interface ShowcaseSupply { name: string; brand: string; category: string; color: string | null; colorHex: string | null }

export interface ShowcaseWishlistItem {
  id: string;
  kind: WishlistKind | null;
  name: string;
  brand: string | null;
  url: string | null;
  quantity: number;
  priority: WishlistPriority;
  colorHex: string | null;
  /** Someone reserved it. Never says who. */
  reserved: boolean;
  /** The current viewer is the one who reserved it (false for the owner and for share-link visitors). */
  reservedByViewer: boolean;
}

export interface ShowcaseRange { rangeName: string; brandName: string; owned: number; total: number }

export interface ShowcaseData {
  ownerId: string;
  ownerName: string;
  paints: ShowcasePaint[];
  filaments: ShowcaseFilament[];
  resins: ShowcaseResin[];
  supplies: ShowcaseSupply[];
  wishlist: ShowcaseWishlistItem[];
  ranges: ShowcaseRange[];
}

export interface ShowcaseSettings { enabled: boolean; hasShareLink: boolean; shareCreatedAt: Date | null }

export interface ShowcaseDirectoryEntry { userId: string; name: string; isSelf: boolean }
