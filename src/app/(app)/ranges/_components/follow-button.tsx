"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Bell, BellOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { followRange, unfollowRange } from "../actions";

export function FollowButton({ rangeId, followed }: { rangeId: string; followed: boolean }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function toggle() {
    startTransition(async () => {
      const res = followed ? await unfollowRange(rangeId) : await followRange(rangeId);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <Button type="button" size="sm" variant={followed ? "secondary" : "outline"} onClick={toggle} disabled={isPending}>
      {followed ? <BellOff className="mr-2 h-4 w-4" /> : <Bell className="mr-2 h-4 w-4" />}
      {followed ? "Unfollow" : "Follow"}
    </Button>
  );
}
