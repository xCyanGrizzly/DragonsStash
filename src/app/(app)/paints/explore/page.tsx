import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { PageHeader } from "@/components/shared/page-header";
import { ColourNote } from "@/components/shared/colour-note";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { getExplorerOptions, getPaintExplorer } from "@/data/colour.queries";
import { COLOUR_FAMILIES, LIGHTNESS_BANDS } from "@/lib/colour/classify";
import { SPECIALTY_CLASSES } from "@/lib/colour/specialty";
import { SPECIALTY_LABELS } from "@/lib/colour/labels";
import { EXPLORER_OWNERSHIP, PAINT_TYPES, explorerQuery, parseExplorerFilters, sanitiseExplorerFilters } from "@/schemas/paint-explorer.schema";
import { CataloguePaintRow } from "../_components/catalogue-paint-row";

export const dynamic = "force-dynamic";

interface ExplorePageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function FilterSelect({
  name, label, value, options, anyLabel = "Any",
}: {
  name: string; label: string; value?: string; options: readonly (readonly [string, string])[]; anyLabel?: string | null;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      {label}
      <select
        name={name}
        defaultValue={value ?? ""}
        className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground"
      >
        {anyLabel !== null && <option value="">{anyLabel}</option>}
        {options.map(([v, l]) => (
          <option key={v} value={v}>{l}</option>
        ))}
      </select>
    </label>
  );
}

export default async function ExplorePaintsPage({ searchParams }: ExplorePageProps) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const raw = parseExplorerFilters(await searchParams);
  let options = await getExplorerOptions(raw.brandId);
  let f = sanitiseExplorerFilters(raw, options);
  if (f.brandId !== raw.brandId) {
    // The brand itself was dropped (unknown id, or one with no listed paints): re-fetch with no
    // brand so the range list reflects that, then sanitise again — a range left over from the
    // dropped brand's (now stale) range list must not slip through as "valid".
    options = await getExplorerOptions(f.brandId);
    f = sanitiseExplorerFilters(f, options);
  }
  const result = await getPaintExplorer(session.user.id, f);
  const pageHref = (page: number) => {
    const q = explorerQuery({ ...f, page });
    return q ? `/paints/explore?${q}` : "/paints/explore";
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Explore paints" description="Browse the paint catalogue by brand, range, type and colour.">
        <Button variant="outline" size="sm" asChild>
          <Link href="/paints">Back to paints</Link>
        </Button>
      </PageHeader>
      <ColourNote />

      <form method="get" className="flex flex-wrap items-end gap-3">
        <FilterSelect name="brand" label="Brand" value={f.brandId} options={options.brands.map((b) => [b.id, b.name] as const)} />
        {options.ranges.length > 0 && (
          <FilterSelect name="range" label="Range" value={f.rangeId} options={options.ranges.map((r) => [r.id, r.name] as const)} />
        )}
        <FilterSelect name="type" label="Paint type" value={f.paintType} options={PAINT_TYPES.map((t) => [t, capitalise(t)] as const)} />
        <FilterSelect name="specialty" label="Kind" value={f.specialty} options={SPECIALTY_CLASSES.map((c) => [c, SPECIALTY_LABELS[c]] as const)} />
        <FilterSelect name="family" label="Colour" value={f.family} options={COLOUR_FAMILIES.map((c) => [c, capitalise(c)] as const)} />
        <FilterSelect name="band" label="Lightness" value={f.band} options={LIGHTNESS_BANDS.map((b) => [b, capitalise(b)] as const)} />
        <FilterSelect name="own" label="Ownership" value={f.ownership} options={EXPLORER_OWNERSHIP.map((o) => [o, capitalise(o)] as const)} />
        <FilterSelect name="sort" label="Sort" value={f.sort} anyLabel={null} options={[["name", "Name"], ["hue", "Hue, then lightness"]] as const} />
        <label className="flex h-9 items-center gap-2 text-sm">
          <input type="checkbox" name="fresh" value="1" defaultChecked={f.fresh} />
          New in followed ranges
        </label>
        <label className="flex h-9 items-center gap-2 text-sm">
          <input type="checkbox" name="unlisted" value="1" defaultChecked={f.includeUnlisted} />
          Include unlisted
        </label>
        <Button type="submit" size="sm">Apply</Button>
        <Button variant="ghost" size="sm" asChild>
          <Link href="/paints/explore">Reset</Link>
        </Button>
      </form>

      <p className="text-sm text-muted-foreground">
        {result.total} {result.total === 1 ? "paint" : "paints"}
        {result.pageCount > 1 ? ` · page ${result.page} of ${result.pageCount}` : ""}
      </p>

      <Card>
        <CardContent className="pt-6">
          {result.rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">No catalogue paints match these filters.</p>
          ) : (
            result.rows.map((r) => (
              <CataloguePaintRow key={r.variantId} paint={r} wishlisted={r.wishlisted} isNew={r.isNew} />
            ))
          )}
        </CardContent>
      </Card>

      {result.pageCount > 1 && (
        <div className="flex items-center justify-between">
          {result.page > 1 ? (
            <Button variant="outline" size="sm" asChild>
              <Link href={pageHref(result.page - 1)}>Previous</Link>
            </Button>
          ) : <span />}
          {result.page < result.pageCount ? (
            <Button variant="outline" size="sm" asChild>
              <Link href={pageHref(result.page + 1)}>Next</Link>
            </Button>
          ) : <span />}
        </div>
      )}
    </div>
  );
}
