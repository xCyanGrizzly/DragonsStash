"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { ShowcaseSettings } from "@/types/showcase.types";
import { createShareLink, revokeShareLink, setShowcaseEnabled } from "../actions";

export function ShowcaseSettingsCard({ settings, userId }: { settings: ShowcaseSettings; userId: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [freshLink, setFreshLink] = useState<string | null>(null);

  function toggle(enabled: boolean) {
    startTransition(async () => {
      const res = await setShowcaseEnabled(enabled);
      if (!res.success) return void toast.error(res.error);
      router.refresh();
    });
  }

  function makeLink() {
    startTransition(async () => {
      const res = await createShareLink();
      if (!res.success) return void toast.error(res.error);
      setFreshLink(`${window.location.origin}${res.data.path}`);
      router.refresh();
    });
  }

  function copyLink() {
    if (!freshLink) return;
    if (!navigator.clipboard) {
      toast.error("Could not copy — select the link and copy it manually");
      return;
    }
    navigator.clipboard
      .writeText(freshLink)
      .then(() => toast.success("Copied"))
      .catch(() => toast.error("Could not copy — select the link and copy it manually"));
  }

  function revoke() {
    startTransition(async () => {
      const res = await revokeShareLink();
      if (!res.success) return void toast.error(res.error);
      setFreshLink(null);
      toast.success("Share link revoked");
      router.refresh();
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Your showcase</CardTitle>
        <CardDescription>
          Off by default. When on, signed-in users and anyone with your share link can see what you own, your open
          wishlist and your range progress. Prices, notes, vendors and locations are never shown.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center gap-3">
          <Switch id="showcase-enabled" checked={settings.enabled} onCheckedChange={toggle} disabled={isPending} />
          <label htmlFor="showcase-enabled" className="text-sm">{settings.enabled ? "Showcase is on" : "Showcase is off"}</label>
          {settings.enabled && <Link href={`/showcase/${userId}`} className="text-sm underline">Preview</Link>}
        </div>

        <div className="space-y-2">
          <p className="text-sm">
            {settings.hasShareLink
              ? `A share link exists (created ${settings.shareCreatedAt ? new Date(settings.shareCreatedAt).toLocaleDateString() : "earlier"}).`
              : "No share link."}{" "}
            Links only work while the showcase is on.
          </p>
          {freshLink && (
            <div className="flex gap-2">
              <Input readOnly value={freshLink} onFocus={(e) => e.currentTarget.select()} />
              <Button type="button" variant="outline" onClick={copyLink}>Copy</Button>
            </div>
          )}
          {freshLink && <p className="text-xs text-muted-foreground">Copy it now: it is shown only once. Replacing it stops the old link working.</p>}
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={makeLink} disabled={isPending}>
              {settings.hasShareLink ? "Replace share link" : "Create share link"}
            </Button>
            {settings.hasShareLink && (
              <Button type="button" variant="destructive" onClick={revoke} disabled={isPending}>Revoke link</Button>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
