"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { Heart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { addCatalogueWishlistItem } from "@/app/(app)/wishlist/actions";

export function AddToWishlistButton({ variantId }: { variantId: string }) {
  const [isPending, startTransition] = useTransition();

  function add() {
    startTransition(async () => {
      const res = await addCatalogueWishlistItem(variantId);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      toast.success("Added to wishlist");
    });
  }

  return (
    <Button type="button" variant="ghost" size="sm" onClick={add} disabled={isPending} title="Add to wishlist">
      <Heart className="h-4 w-4" />
      <span className="sr-only">Add to wishlist</span>
    </Button>
  );
}
