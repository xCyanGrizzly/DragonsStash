"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Input } from "@/components/ui/input";
import { ColorSwatch } from "@/components/shared/color-swatch";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { directSelection, itemForSize, needsSizeStep } from "@/lib/catalogue/filament-sizes";
import type { CatalogItem, CatalogItemType } from "@/types/catalog.types";

const API_PATHS: Record<CatalogItemType, string> = {
  filament: "/api/catalog/filaments",
  paint: "/api/catalog/paints",
};

interface AutocompleteInputProps {
  /** Which catalog to search */
  type: CatalogItemType;
  /** Called when a suggestion is selected — use this to auto-fill the form */
  onSelectItem: (item: CatalogItem) => void;
  /** The current text value of the input */
  value: string;
  /** Standard onChange for the text input */
  onChange: (value: string) => void;
  /** Input placeholder */
  placeholder?: string;
  /** Additional className for the input */
  className?: string;
}

/**
 * A text input with catalog autocomplete suggestions.
 * When the user types ≥ 2 chars, it searches the catalog API and shows
 * a dropdown of matching products. Selecting one calls onSelectItem
 * to auto-fill the entire form. A filament colour with several spool
 * sizes first switches the dropdown to its sizes.
 */
export function AutocompleteInput({
  type,
  onSelectItem,
  value,
  onChange,
  placeholder,
  className,
}: AutocompleteInputProps) {
  const [suggestions, setSuggestions] = useState<CatalogItem[]>([]);
  const [sizeFor, setSizeFor] = useState<CatalogItem | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const suppressRef = useRef(false);

  const options = sizeFor ? (sizeFor.sizes ?? []).map((size) => itemForSize(sizeFor, size)) : suggestions;

  // Fetch suggestions when value changes (debounced)
  const fetchSuggestions = useCallback(
    async (query: string) => {
      setSizeFor(null);
      if (query.length < 2) {
        setSuggestions([]);
        setIsOpen(false);
        return;
      }

      try {
        const params = new URLSearchParams({ search: query });
        const resp = await fetch(`${API_PATHS[type]}?${params.toString()}`);
        if (!resp.ok) return;

        const data = await resp.json();
        const items: CatalogItem[] = (data.items ?? []).slice(0, 8);
        setSuggestions(items);
        setIsOpen(items.length > 0);
        setActiveIndex(-1);
      } catch {
        setSuggestions([]);
        setIsOpen(false);
      }
    },
    [type],
  );

  useEffect(() => {
    // Don't fetch right after selecting an item
    if (suppressRef.current) {
      suppressRef.current = false;
      return;
    }

    const timeout = setTimeout(() => {
      fetchSuggestions(value);
    }, 300);
    return () => clearTimeout(timeout);
  }, [value, fetchSuggestions]);

  // Close on click outside
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  function backToColours() {
    setSizeFor(null);
    setActiveIndex(-1);
  }

  // When this input lives inside a Radix Dialog (e.g. the filament modal), Radix's own
  // useEscapeKeydown listens on document in the capture phase and would close the whole
  // dialog before our own onKeyDown ever sees Escape. A window-capture listener runs
  // before document's, so while the dropdown is open we intercept Escape there, mark it
  // handled (preventDefault + stopPropagation — Radix's DismissableLayer checks
  // defaultPrevented and skips onDismiss when set), and step back instead of closing the
  // dialog. Only registered while open, so a closed dropdown still lets Escape close the
  // dialog as before.
  useEffect(() => {
    if (!isOpen) return;
    function handleEscapeCapture(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      // A click on a non-focusable part of the dropdown leaves focus on body; treat that the
      // same as focus inside the container instead of letting Escape fall through to the dialog.
      if (!containerRef.current?.contains(document.activeElement) && document.activeElement !== document.body) return;
      e.preventDefault();
      e.stopPropagation();
      if (sizeFor) backToColours();
      else setIsOpen(false);
    }
    window.addEventListener("keydown", handleEscapeCapture, { capture: true });
    return () => window.removeEventListener("keydown", handleEscapeCapture, { capture: true });
  }, [isOpen, sizeFor]);

  function handleSelect(item: CatalogItem) {
    const selected = directSelection(item);
    if (!selected) {
      setSizeFor(item);
      setActiveIndex(-1);
      return;
    }
    suppressRef.current = true;
    onSelectItem(selected);
    setIsOpen(false);
    setSuggestions([]);
    setSizeFor(null);
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (!isOpen || options.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % options.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + options.length) % options.length);
    } else if (e.key === "Enter" && activeIndex >= 0) {
      e.preventDefault();
      handleSelect(options[activeIndex]);
    }
    // Escape is handled by the window-capture listener above, ahead of Radix's own
    // document-capture dialog-dismiss listener.
  }

  function getSubLabel(item: CatalogItem): string | null {
    if (item.type === "filament" && item.material) return item.material;
    if (item.type === "paint" && item.line) return item.line;
    return null;
  }

  return (
    <div ref={containerRef} className="relative">
      <Input
        ref={inputRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKeyDown}
        onFocus={() => {
          if (options.length > 0) setIsOpen(true);
        }}
        placeholder={placeholder}
        className={className}
        autoComplete="off"
      />

      {isOpen && options.length > 0 && (
        <div className="absolute top-full left-0 z-50 mt-1 w-full rounded-md border bg-popover shadow-md">
          {sizeFor && (
            <button
              type="button"
              className="flex w-full items-center gap-2 border-b px-3 py-1.5 text-left text-xs text-muted-foreground hover:bg-accent"
              onMouseDown={(e) => {
                e.preventDefault();
                backToColours();
              }}
            >
              <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{sizeFor.name}: pick a spool size</span>
            </button>
          )}
          <div className="max-h-[240px] overflow-y-auto py-1">
            {options.map((item, idx) => {
              const sub = getSubLabel(item);
              return (
                <button
                  key={item.id}
                  type="button"
                  className={cn(
                    "flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-accent",
                    idx === activeIndex && "bg-accent",
                  )}
                  onMouseDown={(e) => {
                    e.preventDefault(); // Prevent blur before click
                    handleSelect(item);
                  }}
                  onMouseEnter={() => setActiveIndex(idx)}
                >
                  {item.colorHex ? (
                    <ColorSwatch hex={item.colorHex} size="sm" className="shrink-0" />
                  ) : (
                    <div className="h-4 w-4 shrink-0 rounded-sm border border-dashed border-border" />
                  )}

                  <span className="min-w-0 flex-1 truncate">{item.name}</span>

                  {needsSizeStep(item) && (
                    <Badge variant="outline" className="shrink-0 text-[10px] px-1 py-0">
                      {item.sizes?.length} sizes
                    </Badge>
                  )}

                  {sub && (
                    <Badge variant="secondary" className="shrink-0 text-[10px] px-1 py-0">
                      {sub}
                    </Badge>
                  )}

                  {item.price != null && (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      ${item.price.toFixed(2)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="border-t px-3 py-1 text-[10px] text-muted-foreground">
            {sizeFor ? "Select a size to auto-fill form" : "Select to auto-fill form"}
          </div>
        </div>
      )}
    </div>
  );
}
