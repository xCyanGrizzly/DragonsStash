import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { PageHeader } from "@/components/shared/page-header";
import { ColorSwatch } from "@/components/shared/color-swatch";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getRangeProgress, getNewInFollowedRanges, getAllPaintRanges } from "@/data/range-progress.queries";
import { FollowButton } from "./_components/follow-button";

export const dynamic = "force-dynamic";

export default async function RangesPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const [ranges, fresh, allRanges] = await Promise.all([
    getRangeProgress(session.user.id),
    getNewInFollowedRanges(session.user.id),
    getAllPaintRanges(session.user.id),
  ]);

  const byBrand = new Map<string, typeof allRanges>();
  for (const r of allRanges) {
    const list = byBrand.get(r.brandName);
    if (list) list.push(r);
    else byBrand.set(r.brandName, [r]);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Ranges"
        description="How complete your paint ranges are, counted from paints linked to the catalogue."
      />

      {fresh.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">New in ranges you follow</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {fresh.map((n) => (
              <Link key={n.variantId} href={`/ranges/${n.rangeId}`} className="flex items-center gap-3 text-sm hover:underline">
                {n.colorHex ? <ColorSwatch hex={n.colorHex} size="sm" /> : null}
                <span className="font-medium">{n.name}</span>
                <span className="text-muted-foreground">{n.brandName} · {n.rangeName}</span>
                {n.owned && <Badge className="text-xs">Owned</Badge>}
              </Link>
            ))}
          </CardContent>
        </Card>
      )}

      {ranges.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No ranges yet. Link your paints to the catalogue on{" "}
          <Link href="/paints/link" className="underline">Match paints</Link>, or pick paints from the catalogue when adding them.
        </p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {ranges.map((r) => {
            const pct = r.total > 0 ? Math.round((r.owned / r.total) * 100) : 0;
            return (
              <Card key={r.rangeId}>
                <CardContent className="space-y-2 pt-6">
                  <div className="flex items-start justify-between gap-2">
                    <Link href={`/ranges/${r.rangeId}`} className="hover:underline">
                      <p className="font-medium">{r.rangeName}</p>
                      <p className="text-xs text-muted-foreground">{r.brandName}{r.discontinued ? " · discontinued" : ""}</p>
                    </Link>
                    <FollowButton rangeId={r.rangeId} followed={r.followed} />
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded bg-muted" aria-hidden>
                    <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
                  </div>
                  <p className="text-xs text-muted-foreground">{r.owned} of {r.total} owned ({pct}%)</p>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {byBrand.size > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">All paint ranges</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {[...byBrand.entries()].map(([brandName, brandRanges]) => (
              <div key={brandName} className="space-y-2">
                <p className="text-sm font-medium">{brandName}</p>
                <div className="space-y-1">
                  {brandRanges.map((r) => (
                    <div key={r.rangeId} className="flex items-center justify-between gap-2">
                      <Link href={`/ranges/${r.rangeId}`} className="text-sm hover:underline">
                        {r.rangeName}{r.discontinued ? " · discontinued" : ""}
                      </Link>
                      <FollowButton rangeId={r.rangeId} followed={r.followed} />
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
