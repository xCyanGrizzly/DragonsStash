"use client";

import { useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { ShowcaseSettings } from "@/types/showcase.types";
import { setShowcaseEnabled } from "../actions";

export function ShowcaseSettingsCard({ settings, userId }: { settings: ShowcaseSettings; userId: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function toggle(enabled: boolean) {
    startTransition(async () => {
      const res = await setShowcaseEnabled(enabled);
      if (!res.success) return void toast.error(res.error);
      router.refresh();
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Your showcase</CardTitle>
        <CardDescription>
          Off by default. When on, signed-in users can see what you own, your open wishlist and your range progress.
          Prices, notes, vendors and locations are never shown.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex items-center gap-3">
          <Switch id="showcase-enabled" checked={settings.enabled} onCheckedChange={toggle} disabled={isPending} />
          <label htmlFor="showcase-enabled" className="text-sm">{settings.enabled ? "Showcase is on" : "Showcase is off"}</label>
          {settings.enabled && <Link href={`/showcase/${userId}`} className="text-sm underline">Preview</Link>}
        </div>
      </CardContent>
    </Card>
  );
}
