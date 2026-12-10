"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cancelReservation, reserveWishlistItem } from "../reservation-actions";

export function ReserveButton({ itemId, reserved, reservedByViewer }: { itemId: string; reserved: boolean; reservedByViewer: boolean }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  if (reserved && !reservedByViewer) return null;

  function act() {
    startTransition(async () => {
      const res = reservedByViewer ? await cancelReservation(itemId) : await reserveWishlistItem(itemId);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      toast.success(reservedByViewer ? "Reservation cancelled" : "Reserved. The owner will only see that it is reserved.");
      router.refresh();
    });
  }

  return (
    <Button type="button" size="sm" variant={reservedByViewer ? "ghost" : "outline"} onClick={act} disabled={isPending}>
      {reservedByViewer ? "Cancel reservation" : "Reserve as gift"}
    </Button>
  );
}
