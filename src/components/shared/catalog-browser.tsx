"use client";

import { useCallback, useEffect, useState } from "react";
import type { CatalogItem, CatalogItemType, CatalogBrand } from "@/types/catalog.types";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Badge } from "@/components/ui/badge";
import { ColorSwatch } from "@/components/shared/color-swatch";
import { ArrowLeft, Loader2 } from "lucide-react";
import { OFD_ATTRIBUTION, PAINTDEX_ATTRIBUTION } from "@/lib/catalogue/attribution";
import { catalogCountLabel, CATALOG_DISPLAY_LIMIT } from "@/lib/catalogue/count-label";
import { directSelection, itemForSize, needsSizeStep } from "@/lib/catalogue/filament-sizes";

interface CatalogBrowserProps {
  type: CatalogItemType;
  onSelect: (item: CatalogItem) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const TYPE_LABELS: Record<CatalogItemType, string> = {
  filament: "Filaments",
  paint: "Paints",
};

const API_PATHS: Record<CatalogItemType, string> = {
  filament: "/api/catalog/filaments",
  paint: "/api/catalog/paints",
};

export function CatalogBrowser({
  type,
  onSelect,
  open,
  onOpenChange,
}: CatalogBrowserProps) {
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [total, setTotal] = useState(0);
  const [brands, setBrands] = useState<CatalogBrand[]>([]);
  const [activeBrand, setActiveBrand] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [hasFetched, setHasFetched] = useState(false);
  /** The filament colour whose spool size is being picked, or null for the colour list. */
  const [sizeFor, setSizeFor] = useState<CatalogItem | null>(null);

  // Fetch catalog data when dialog opens
  const fetchData = useCallback(
    async (brandFilter?: string, searchFilter?: string) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (brandFilter) params.set("brand", brandFilter);
        if (searchFilter && searchFilter.length >= 2) params.set("search", searchFilter);

        const resp = await fetch(`${API_PATHS[type]}?${params.toString()}`);
        if (!resp.ok) throw new Error("Failed to fetch catalog");

        const data = await resp.json();
        setItems(data.items ?? []);
        setTotal(typeof data.total === "number" ? data.total : (data.items?.length ?? 0));
        if (data.brands) setBrands(data.brands);
      } catch (err) {
        console.error("Catalog fetch error:", err);
        setItems([]);
        setTotal(0);
      } finally {
        setLoading(false);
      }
    },
    [type],
  );

  // Initial fetch when opening
  useEffect(() => {
    if (open && !hasFetched) {
      setHasFetched(true);
      fetchData();
    }
    if (!open) {
      setHasFetched(false);
      setActiveBrand(null);
      setSearch("");
      setSizeFor(null);
    }
  }, [open, hasFetched, fetchData]);

  // Refetch when brand changes. `search` is read but deliberately left out of the deps: the
  // debounced search effect below owns refetching on typing, so this effect only fires on brand.
  useEffect(() => {
    if (!open || !hasFetched) return;
    fetchData(activeBrand ?? undefined, search || undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBrand, open, hasFetched, fetchData]);

  function handleSelect(item: CatalogItem) {
    const selected = directSelection(item);
    if (!selected) {
      setSizeFor(item);
      return;
    }
    onSelect(selected);
    onOpenChange(false);
  }

  // Debounced search
  useEffect(() => {
    if (!open || !hasFetched) return;
    const timeout = setTimeout(() => {
      fetchData(activeBrand ?? undefined, search || undefined);
    }, 300);
    return () => clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  /** Secondary badge text based on item type */
  function getSubLabel(item: CatalogItem): string | null {
    if (item.type === "filament" && item.material) return item.material;
    if (item.type === "paint" && item.line) return item.line;
    return null;
  }

  /** The server does the filtering (shouldFilter is off). The value only needs to be unique per row for cmdk's keyboard selection. */
  function searchValue(item: CatalogItem): string {
    return `${item.name} ${item.brand} ${item.color ?? ""} ${getSubLabel(item) ?? ""} ${item.id}`;
  }

  const rows = sizeFor
    ? (sizeFor.sizes ?? []).map((size) => itemForSize(sizeFor, size))
    : items.slice(0, CATALOG_DISPLAY_LIMIT);

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Browse ${TYPE_LABELS[type]} Catalog`}
      description={`Search and select a product to auto-fill the form`}
      shouldFilter={false}
    >
      <CommandInput
        placeholder={`Search ${TYPE_LABELS[type].toLowerCase()}...`}
        value={search}
        onValueChange={(value) => {
          setSearch(value);
          setSizeFor(null);
        }}
      />

      {/* Brand filter chips */}
      {!sizeFor && brands.length > 1 && (
        <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto border-b px-3 py-2">
          <Badge
            variant={activeBrand === null ? "default" : "outline"}
            className="cursor-pointer text-xs"
            onClick={() => setActiveBrand(null)}
          >
            All
          </Badge>
          {brands.map((b) => (
            <Badge
              key={b.id}
              variant={activeBrand === b.name ? "default" : "outline"}
              className="cursor-pointer text-xs"
              onClick={() =>
                setActiveBrand(activeBrand === b.name ? null : b.name)
              }
            >
              {b.name}
              <span className="ml-1 opacity-60">{b.itemCount}</span>
            </Badge>
          ))}
        </div>
      )}

      <CommandList className="max-h-[400px]">
        {loading && (
          <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading catalog...
          </div>
        )}

        {!loading && rows.length === 0 && (
          <CommandEmpty>No products found.</CommandEmpty>
        )}

        {!loading && sizeFor && (
          <CommandGroup heading="Pick a spool size">
            <CommandItem
              value={`${searchValue(sizeFor)} back`}
              onSelect={() => setSizeFor(null)}
              className="flex items-center gap-2 text-xs text-muted-foreground"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to colours
            </CommandItem>
          </CommandGroup>
        )}

        {!loading && rows.length > 0 && (
          <CommandGroup
            heading={sizeFor ? `${sizeFor.brand} — ${sizeFor.name}` : catalogCountLabel(Math.min(items.length, CATALOG_DISPLAY_LIMIT), total)}
          >
            {rows.map((item) => {
              const sub = getSubLabel(item);
              return (
                <CommandItem
                  key={item.id}
                  value={sizeFor ? `${searchValue(sizeFor)} ${item.id}` : searchValue(item)}
                  onSelect={() => handleSelect(item)}
                  className="flex items-center gap-3 py-2"
                >
                  {/* Colour swatch */}
                  {item.colorHex ? (
                    <ColorSwatch hex={item.colorHex} size="md" className="shrink-0" />
                  ) : (
                    <div className="h-6 w-6 shrink-0 rounded-sm border border-dashed border-border" />
                  )}

                  {/* Name + brand */}
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-medium text-sm">
                      {item.name}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {item.brand}
                      {item.color && item.color !== item.name
                        ? ` — ${item.color}`
                        : ""}
                    </span>
                  </div>

                  {/* Type / material badge */}
                  {sub && (
                    <Badge variant="secondary" className="shrink-0 text-xs">
                      {sub}
                    </Badge>
                  )}

                  {needsSizeStep(item) && (
                    <Badge variant="outline" className="shrink-0 text-xs">{item.sizes?.length} sizes</Badge>
                  )}

                  {item.owned != null && item.owned > 0 && (
                    <Badge className="shrink-0 text-xs">Owned{item.owned > 1 ? ` ×${item.owned}` : ""}</Badge>
                  )}
                  {item.status === "DISCONTINUED" && (
                    <Badge variant="outline" className="shrink-0 text-xs">Discontinued</Badge>
                  )}

                  {/* Opens in a new tab so the half-filled form survives; stopPropagation keeps cmdk from selecting the row. */}
                  {item.type === "paint" && item.variantId && (
                    <a
                      href={`/paints/similar?variant=${encodeURIComponent(item.variantId)}`}
                      target="_blank"
                      rel="noopener"
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => e.stopPropagation()}
                      className="shrink-0 text-xs text-muted-foreground underline"
                    >
                      Similar
                    </a>
                  )}

                  {/* Finish badge for paints */}
                  {item.finish && item.finish !== "Matte" && (
                    <Badge variant="outline" className="shrink-0 text-xs">
                      {item.finish}
                    </Badge>
                  )}

                  {/* Price */}
                  {item.price != null && (
                    <span className="shrink-0 text-xs text-muted-foreground" title="Retailer list price — not saved as your paid price">
                      list {item.price.toFixed(2)} {item.currency ?? ""}
                    </span>
                  )}
                </CommandItem>
              );
            })}
          </CommandGroup>
        )}
      </CommandList>
      {type === "paint" && (
        <p className="border-t px-3 py-2 text-[10px] leading-snug text-muted-foreground">{PAINTDEX_ATTRIBUTION}</p>
      )}
      {type === "filament" && (
        <p className="border-t px-3 py-2 text-[10px] leading-snug text-muted-foreground">{OFD_ATTRIBUTION}</p>
      )}
    </CommandDialog>
  );
}
