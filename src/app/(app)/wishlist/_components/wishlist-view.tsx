"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ExternalLink, PackagePlus, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { ColorSwatch } from "@/components/shared/color-swatch";
import { CatalogBrowser } from "@/components/shared/catalog-browser";
import { DeleteDialog } from "@/components/shared/delete-dialog";
import { PaintModal } from "@/app/(app)/paints/_components/paint-modal";
import { FilamentModal } from "@/app/(app)/filaments/_components/filament-modal";
import { ResinModal } from "@/app/(app)/resins/_components/resin-modal";
import { SupplyModal } from "@/app/(app)/supplies/_components/supply-modal";
import { safeHttpUrl } from "@/lib/security/safe-url";
import { toInventoryPrefill } from "@/lib/wishlist/prefill";
import type { CatalogItem } from "@/types/catalog.types";
import type { WishlistEntry } from "@/types/wishlist.types";
import { addCatalogueWishlistItem, createWishlistItem, deleteWishlistItem, setWishlistItemPurchased } from "../actions";
import { WishlistItemDialog } from "./wishlist-item-dialog";

interface Option { id: string; name: string }

export function WishlistView({ entries, vendors, locations }: { entries: WishlistEntry[]; vendors: Option[]; locations: Option[] }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [dialog, setDialog] = useState<{ entry?: WishlistEntry } | null>(null);
  const [browser, setBrowser] = useState<"paint" | "filament" | null>(null);
  const [inventoryFor, setInventoryFor] = useState<WishlistEntry | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  function run(fn: () => Promise<{ success: boolean; error?: string }>, ok: string) {
    startTransition(async () => {
      const res = await fn();
      if (!res.success) {
        toast.error(res.error ?? "Something went wrong");
        return;
      }
      toast.success(ok);
      router.refresh();
    });
  }

  function handleDelete() {
    if (!deleteId) return;
    startTransition(async () => {
      const res = await deleteWishlistItem(deleteId);
      if (!res.success) {
        toast.error(res.error ?? "Something went wrong");
        return;
      }
      toast.success("Removed from wishlist");
      setDeleteId(null);
      router.refresh();
    });
  }

  function onCatalogSelect(item: CatalogItem) {
    const kind = browser === "filament" ? "FILAMENT" : "PAINT";
    setBrowser(null);
    if (item.variantId) {
      const variantId = item.variantId;
      run(() => addCatalogueWishlistItem(variantId), "Added to wishlist");
    } else {
      run(() => createWishlistItem({ kind, name: item.name, brand: item.brand, quantity: 1, priority: "MEDIUM" }), "Added to wishlist");
    }
  }

  const open = entries.filter((e) => !e.purchasedAt);
  const bought = entries.filter((e) => e.purchasedAt);
  const prefill = inventoryFor ? toInventoryPrefill(inventoryFor) : undefined;
  const closeInventory = (o: boolean) => { if (!o) setInventoryFor(null); };

  // A render function, not a nested component (react-hooks/static-components).
  function renderRow(e: WishlistEntry) {
    const href = safeHttpUrl(e.url);
    return (
      <Card key={e.id}>
        <CardContent className="flex flex-wrap items-center gap-3 pt-6">
          {e.colorHex ? <ColorSwatch hex={e.colorHex} size="md" /> : <div className="h-6 w-6 rounded-sm border border-dashed" />}
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{e.quantity > 1 ? `${e.quantity}× ` : ""}{e.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {[e.brand, e.kind ? e.kind.toLowerCase() : "other"].filter(Boolean).join(" · ")}
              {e.note ? ` · ${e.note}` : ""}
            </p>
          </div>
          {e.priority === "HIGH" && <Badge>High</Badge>}
          {e.priority === "LOW" && <Badge variant="outline">Low</Badge>}
          {e.reserved && !e.purchasedAt && <Badge variant="secondary">Reserved</Badge>}
          {e.catalogueStatus === "DISCONTINUED" && <Badge variant="outline">Discontinued</Badge>}
          {href && (
            <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-muted-foreground hover:text-foreground" title="Open link">
              <ExternalLink className="h-4 w-4" />
            </a>
          )}
          <Button size="sm" variant="outline" disabled={isPending}
            onClick={() => run(() => setWishlistItemPurchased(e.id, !e.purchasedAt), e.purchasedAt ? "Moved back to wishlist" : "Marked as bought")}>
            {e.purchasedAt ? "Not bought" : "Bought it"}
          </Button>
          {e.kind && (
            <Button size="sm" variant="ghost" onClick={() => setInventoryFor(e)} title="Add to inventory">
              <PackagePlus className="h-4 w-4" />
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setDialog({ entry: e })} title="Edit"><Pencil className="h-4 w-4" /></Button>
          <Button size="sm" variant="ghost" disabled={isPending} title="Delete"
            onClick={() => setDeleteId(e.id)}>
            <Trash2 className="h-4 w-4" />
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setDialog({})}>Add item</Button>
        <Button variant="outline" onClick={() => setBrowser("paint")}>From paint catalogue</Button>
        <Button variant="outline" onClick={() => setBrowser("filament")}>From filament catalogue</Button>
      </div>

      {open.length === 0 && <p className="text-sm text-muted-foreground">Your wishlist is empty.</p>}
      <div className="space-y-2">{open.map(renderRow)}</div>

      {bought.length > 0 && (
        <>
          <h3 className="pt-4 text-sm font-medium text-muted-foreground">Bought</h3>
          <div className="space-y-2">{bought.map(renderRow)}</div>
        </>
      )}

      {dialog && (
        <WishlistItemDialog
          key={dialog.entry?.id ?? "new"}
          open
          entry={dialog.entry}
          onOpenChange={(o) => { if (!o) { setDialog(null); router.refresh(); } }}
        />
      )}

      {browser && (
        <CatalogBrowser type={browser} open onOpenChange={(o) => { if (!o) setBrowser(null); }} onSelect={onCatalogSelect} />
      )}

      {inventoryFor?.kind === "PAINT" && (
        <PaintModal open onOpenChange={closeInventory} prefill={prefill} vendors={vendors} locations={locations} />
      )}
      {inventoryFor?.kind === "FILAMENT" && (
        <FilamentModal open onOpenChange={closeInventory} prefill={prefill} vendors={vendors} locations={locations} />
      )}
      {inventoryFor?.kind === "RESIN" && (
        <ResinModal open onOpenChange={closeInventory} prefill={prefill} vendors={vendors} locations={locations} />
      )}
      {inventoryFor?.kind === "SUPPLY" && (
        <SupplyModal open onOpenChange={closeInventory} prefill={prefill} vendors={vendors} locations={locations} />
      )}

      <DeleteDialog
        open={!!deleteId}
        onOpenChange={(o) => !o && setDeleteId(null)}
        title="Remove from wishlist"
        description="This will remove this item from your wishlist."
        confirmLabel="Remove"
        onConfirm={handleDelete}
        isLoading={isPending}
      />
    </div>
  );
}
