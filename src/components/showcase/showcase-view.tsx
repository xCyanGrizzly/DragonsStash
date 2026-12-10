import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ColorSwatch } from "@/components/shared/color-swatch";
import type { ShowcaseData, ShowcaseWishlistItem } from "@/types/showcase.types";

interface Entry { key: string; hex: string | null; title: string; subtitle: string }

function Section({ title, entries }: { title: string; entries: Entry[] }) {
  if (entries.length === 0) return null;
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{title} ({entries.length})</CardTitle></CardHeader>
      <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {entries.map((e) => (
          <div key={e.key} className="flex items-center gap-2 text-sm">
            {e.hex ? <ColorSwatch hex={e.hex} size="sm" /> : <div className="h-4 w-4 rounded-sm border border-dashed" />}
            <div className="min-w-0">
              <p className="truncate">{e.title}</p>
              <p className="truncate text-xs text-muted-foreground">{e.subtitle}</p>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

/** Read-only. No prices, notes, vendors or locations exist in ShowcaseData. */
export function ShowcaseView({ data, wishlistAction }: { data: ShowcaseData; wishlistAction?: (item: ShowcaseWishlistItem) => ReactNode }) {
  return (
    <div className="space-y-6">
      <h2 className="text-2xl font-bold tracking-tight">{data.ownerName}&apos;s collection</h2>

      {data.ranges.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Range progress</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {data.ranges.map((r) => {
              const pct = r.total > 0 ? Math.round((r.owned / r.total) * 100) : 0;
              return (
                <div key={`${r.brandName}/${r.rangeName}`} className="text-sm">
                  <div className="flex justify-between"><span>{r.brandName} · {r.rangeName}</span><span>{r.owned}/{r.total}</span></div>
                  <div className="h-1.5 w-full overflow-hidden rounded bg-muted" aria-hidden>
                    <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {data.wishlist.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Wishlist ({data.wishlist.length})</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {data.wishlist.map((w) => (
              <div key={w.id} className="flex flex-wrap items-center gap-2 text-sm">
                {w.colorHex ? <ColorSwatch hex={w.colorHex} size="sm" /> : <div className="h-4 w-4 rounded-sm border border-dashed" />}
                <span className="flex-1 truncate">
                  {w.quantity > 1 ? `${w.quantity}× ` : ""}{w.name}
                  {w.brand ? <span className="text-muted-foreground"> · {w.brand}</span> : null}
                </span>
                {w.url && (
                  <a href={w.url} target="_blank" rel="noopener noreferrer nofollow" className="text-xs underline">link</a>
                )}
                {w.priority === "HIGH" && <Badge>High</Badge>}
                {w.reservedByViewer ? <Badge variant="secondary">Reserved by you</Badge> : w.reserved ? <Badge variant="secondary">Reserved</Badge> : null}
                {wishlistAction?.(w)}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Section title="Paints" entries={data.paints.map((p, i) => ({ key: `p${i}`, hex: p.colorHex, title: p.name, subtitle: [p.brand, p.line, p.finish].filter(Boolean).join(" · ") }))} />
      <Section title="Filaments" entries={data.filaments.map((f, i) => ({ key: `f${i}`, hex: f.colorHex, title: f.name, subtitle: `${f.brand} · ${f.material} · ${f.diameter} mm` }))} />
      <Section title="Resins" entries={data.resins.map((r, i) => ({ key: `r${i}`, hex: r.colorHex, title: r.name, subtitle: `${r.brand} · ${r.resinType}` }))} />
      <Section title="Supplies" entries={data.supplies.map((s, i) => ({ key: `s${i}`, hex: s.colorHex, title: s.name, subtitle: `${s.brand} · ${s.category}` }))} />
    </div>
  );
}
