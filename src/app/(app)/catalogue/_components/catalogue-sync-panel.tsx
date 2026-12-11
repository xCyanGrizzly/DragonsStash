"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { triggerCatalogueSync } from "../actions";
import { CATALOGUE_SYNC_SOURCES, type CatalogueSyncSourceKey } from "@/lib/catalogue/attribution";

interface Run {
  status: string; dryRun: boolean; trigger: string; startedAt: string; finishedAt: string | null;
  created: number; updated: number; unchanged: number; unlisted: number; skipped: number;
  errorMessage: string | null; upstreamRef: string | null;
}
interface Source {
  key: string; name: string; license: string; homepage: string | null;
  productCount: number; lastRun: Run | null; lastSuccessAt: string | null;
}

function fmt(d: string | null) {
  return d ? new Date(d).toLocaleString() : "never";
}

export function CatalogueSyncPanel({ sources }: { sources: Source[] }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function trigger(sourceKey: CatalogueSyncSourceKey, label: string, dryRun: boolean) {
    startTransition(async () => {
      const res = await triggerCatalogueSync({ sourceKey, dryRun });
      if (res.success) toast.success(dryRun ? `${label} dry run requested` : `${label} sync requested — refresh in a minute`);
      else toast.error(res.error);
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {CATALOGUE_SYNC_SOURCES.map((src) => (
          <div key={src.key} className="flex gap-2">
            <Button onClick={() => trigger(src.key, src.label, false)} disabled={isPending}>Sync {src.label} now</Button>
            <Button variant="outline" onClick={() => trigger(src.key, src.label, true)} disabled={isPending}>Dry run</Button>
          </div>
        ))}
        <Button variant="ghost" onClick={() => router.refresh()}>
          <RefreshCw className="mr-2 h-4 w-4" /> Refresh
        </Button>
      </div>

      {sources.length === 0 && (
        <p className="text-sm text-muted-foreground">No sync has run yet. The worker runs the first one within minutes of starting, or use one of the “Sync … now” buttons.</p>
      )}

      {sources.map((s) => (
        <Card key={s.key}>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              {s.name}
              <Badge variant="outline">{s.license}</Badge>
              {s.lastRun && (
                <Badge variant={s.lastRun.status === "FAILED" ? "destructive" : "secondary"}>
                  {s.lastRun.status}{s.lastRun.dryRun ? " (dry run)" : ""}
                </Badge>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            <p>{s.productCount.toLocaleString()} listed items · last successful sync: {fmt(s.lastSuccessAt)}</p>
            {s.lastRun && (
              <>
                <p className="text-muted-foreground">
                  Last run ({s.lastRun.trigger}) {fmt(s.lastRun.startedAt)}: {s.lastRun.created} new, {s.lastRun.updated} updated,{" "}
                  {s.lastRun.unchanged} unchanged, {s.lastRun.unlisted} unlisted, {s.lastRun.skipped} skipped
                </p>
                {s.lastRun.upstreamRef && <p className="text-xs text-muted-foreground">Upstream commit {s.lastRun.upstreamRef.slice(0, 10)}</p>}
                {s.lastRun.errorMessage && <p className="text-destructive">{s.lastRun.errorMessage}</p>}
              </>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
