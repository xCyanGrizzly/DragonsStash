import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { PageHeader } from "@/components/shared/page-header";
import { ColorSwatch } from "@/components/shared/color-swatch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  getRangeProgress,
  getNewInFollowedRanges,
  getAllPaintRanges,
  type BrowsableRange,
  type NewRelease,
} from "@/data/range-progress.queries";
import { getAllFilamentRanges, getFilamentRangeProgress } from "@/data/filament-range.queries";
import { FollowButton } from "./_components/follow-button";

export const dynamic = "force-dynamic";

interface RangesPageProps {
  searchParams: Promise<{ kind?: string | string[] }>;
}

function groupByBrand(ranges: BrowsableRange[]): Map<string, BrowsableRange[]> {
  const byBrand = new Map<string, BrowsableRange[]>();
  for (const r of ranges) {
    const list = byBrand.get(r.brandName);
    if (list) list.push(r);
    else byBrand.set(r.brandName, [r]);
  }
  return byBrand;
}

function BrandRanges({ ranges }: { ranges: BrowsableRange[] }) {
  return (
    <div className="space-y-1">
      {ranges.map((r) => (
        <div key={r.rangeId} className="flex items-center justify-between gap-2">
          <Link href={`/ranges/${r.rangeId}`} className="text-sm hover:underline">
            {r.rangeName}{r.discontinued ? " · discontinued" : ""}
          </Link>
          <FollowButton rangeId={r.rangeId} followed={r.followed} />
        </div>
      ))}
    </div>
  );
}

export default async function RangesPage({ searchParams }: RangesPageProps) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;
  const filament = (await searchParams).kind === "filament";

  const [ranges, fresh, allRanges] = filament
    ? await Promise.all([getFilamentRangeProgress(userId), Promise.resolve<NewRelease[]>([]), getAllFilamentRanges(userId)])
    : await Promise.all([getRangeProgress(userId), getNewInFollowedRanges(userId), getAllPaintRanges(userId)]);
  const byBrand = groupByBrand(allRanges);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Ranges"
        description={
          filament
            ? "How complete your filament lines are, counted in colours (not spools or sizes) from filaments linked to the catalogue."
            : "How complete your paint ranges are, counted from paints linked to the catalogue."
        }
      >
        <Button variant={filament ? "outline" : "default"} size="sm" asChild>
          <Link href="/ranges">Paints</Link>
        </Button>
        <Button variant={filament ? "default" : "outline"} size="sm" asChild>
          <Link href="/ranges?kind=filament">Filament</Link>
        </Button>
      </PageHeader>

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
        filament ? (
          <p className="text-sm text-muted-foreground">
            No filament lines yet. Link your filaments to the catalogue on{" "}
            <Link href="/filaments/link" className="underline">Match filaments</Link>, or follow a line below.
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            No ranges yet. Link your paints to the catalogue on{" "}
            <Link href="/paints/link" className="underline">Match paints</Link>, or pick paints from the catalogue when adding them.
          </p>
        )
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
                  <p className="text-xs text-muted-foreground">
                    {r.owned} of {r.total} {filament ? "colours " : ""}owned ({pct}%)
                  </p>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {byBrand.size > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{filament ? "All filament lines" : "All paint ranges"}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {[...byBrand.entries()].map(([brandName, brandRanges]) =>
              filament ? (
                // 167 brands and ~2,100 lines: collapsed per brand.
                <details key={brandName} className="space-y-2">
                  <summary className="cursor-pointer text-sm font-medium">
                    {brandName} <span className="text-muted-foreground">({brandRanges.length})</span>
                  </summary>
                  <BrandRanges ranges={brandRanges} />
                </details>
              ) : (
                <div key={brandName} className="space-y-2">
                  <p className="text-sm font-medium">{brandName}</p>
                  <BrandRanges ranges={brandRanges} />
                </div>
              ),
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
