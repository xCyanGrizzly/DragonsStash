"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Heart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { addCatalogueWishlistItem } from "@/app/(app)/wishlist/actions";

interface AddToWishlistButtonProps {
  variantId: string;
  /** Already on the wishlist; the button starts in (and stays in) its added state. */
  wishlisted?: boolean;
}

export function AddToWishlistButton({ variantId, wishlisted }: AddToWishlistButtonProps) {
  const [isPending, startTransition] = useTransition();
  const [added, setAdded] = useState(!!wishlisted);

  function add() {
    startTransition(async () => {
      const res = await addCatalogueWishlistItem(variantId);
      if (!res.success) {
        // A duplicate means the item is already on the wishlist, not a failure.
        if (res.error === "Already on your wishlist") {
          setAdded(true);
          return;
        }
        toast.error(res.error);
        return;
      }
      toast.success("Added to wishlist");
      setAdded(true);
    });
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={add}
      disabled={isPending || added}
      title={added ? "On your wishlist" : "Add to wishlist"}
    >
      <Heart className={`h-4 w-4 ${added ? "fill-current" : ""}`} />
      <span className="sr-only">{added ? "On your wishlist" : "Add to wishlist"}</span>
    </Button>
  );
}
