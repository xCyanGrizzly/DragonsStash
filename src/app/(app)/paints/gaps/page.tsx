import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { PageHeader } from "@/components/shared/page-header";
import { ColourNote } from "@/components/shared/colour-note";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getColourGaps, getExplorerOptions } from "@/data/colour.queries";
import { SPECIALTY_LABELS } from "@/lib/colour/labels";
import { GAP_CLASSES, parseGapFilters } from "@/schemas/colour-gaps.schema";
import { PAINT_TYPES } from "@/schemas/paint-explorer.schema";
import { CataloguePaintRow } from "../_components/catalogue-paint-row";
import { DismissButton, ResetGapDismissalsButton } from "./_components/dismiss-button";

export const dynamic = "force-dynamic";

interface GapsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const selectClass = "rounded-md border border-input bg-background px-2 py-1 text-sm text-foreground";

export default async function GapsPage({ searchParams }: GapsPageProps) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const raw = parseGapFilters(await searchParams);
  const options = await getExplorerOptions();
  // A brand id that isn't (or no longer is) an actual listed-paint brand (stale link, hand-edited
  // query) must not be applied invisibly: drop it rather than silently filtering on a dead id.
  const brandIds = raw.brandIds.filter((id) => options.brands.some((b) => b.id === id));
  const f = { ...raw, brandIds };
  const result = await getColourGaps(session.user.id, f);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Gaps in my collection"
        description="Colour areas where you own no paint of the chosen kind, with catalogue suggestions. Nothing is added unless you choose it."
      >
        <ResetGapDismissalsButton />
        <Button variant="outline" size="sm" asChild>
          <Link href="/paints">Back to paints</Link>
        </Button>
      </PageHeader>
      <ColourNote />

      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Kind
          <select name="specialty" defaultValue={f.specialty} className={`h-9 ${selectClass}`}>
            {GAP_CLASSES.map((c) => (
              <option key={c} value={c}>{SPECIALTY_LABELS[c]}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Preferred brands (none = all)
          <select name="brand" multiple size={5} defaultValue={f.brandIds} className={selectClass}>
            {options.brands.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Paint types (none = all)
          <select name="type" multiple size={5} defaultValue={f.paintTypes} className={selectClass}>
            {PAINT_TYPES.map((t) => (
              <option key={t} value={t}>{capitalise(t)}</option>
            ))}
          </select>
        </label>
        <Button type="submit" size="sm">Apply</Button>
      </form>

      <p className="text-sm text-muted-foreground">
        {result.ownedCount} {SPECIALTY_LABELS[result.specialty].toLowerCase()} {result.ownedCount === 1 ? "paint" : "paints"} with a known colour.
        {result.unknownCount > 0 ? ` ${result.unknownCount} without a colour are not counted.` : ""}
        {result.dismissedCount > 0 ? ` ${result.dismissedCount} dismissed ${result.dismissedCount === 1 ? "gap is" : "gaps are"} hidden.` : ""}
      </p>

      {result.gaps.length === 0 ? (
        <p className="text-sm text-muted-foreground">No gaps: every colour area the catalogue covers has one of your paints in it.</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {result.gaps.map((g) => (
            <Card key={g.key}>
              <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
                <div>
                  <CardTitle className="text-base">{capitalise(g.label)}</CardTitle>
                  <p className="text-xs text-muted-foreground">{g.explanation}</p>
                </div>
                <DismissButton dismissKey={g.key} label={`Dismiss the ${g.label} gap`} />
              </CardHeader>
              <CardContent>
                {g.suggestions.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No more suggestions — the rest are owned or dismissed.</p>
                ) : (
                  g.suggestions.map((s) => (
                    <CataloguePaintRow key={s.variantId} paint={s} wishlisted={s.wishlisted}>
                      <DismissButton dismissKey={s.dismissKey} label={`Dismiss ${s.name}`} />
                    </CataloguePaintRow>
                  ))
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
