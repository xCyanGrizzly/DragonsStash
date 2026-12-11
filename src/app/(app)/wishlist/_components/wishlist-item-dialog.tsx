"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { WISHLIST_KINDS, WISHLIST_PRIORITIES } from "@/schemas/wishlist.schema";
import type { WishlistEntry } from "@/types/wishlist.types";
import { createWishlistItem, updateWishlistItem } from "../actions";

const KIND_LABELS: Record<(typeof WISHLIST_KINDS)[number], string> = {
  PAINT: "Paint", FILAMENT: "Filament", RESIN: "Resin", SUPPLY: "Supply",
};
const OTHER = "OTHER";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entry?: WishlistEntry;
}

export function WishlistItemDialog({ open, onOpenChange, entry }: Props) {
  const [isPending, startTransition] = useTransition();
  const [name, setName] = useState(entry?.name ?? "");
  const [brand, setBrand] = useState(entry?.brand ?? "");
  const [kind, setKind] = useState<string>(entry?.kind ?? OTHER);
  const [url, setUrl] = useState(entry?.url ?? "");
  const [quantity, setQuantity] = useState(String(entry?.quantity ?? 1));
  const [priority, setPriority] = useState<string>(entry?.priority ?? "MEDIUM");
  const [note, setNote] = useState(entry?.note ?? "");
  const linked = !!entry?.catalogueVariantId;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const input = { kind: kind === OTHER ? "" : kind, name, brand, url, quantity, priority, note };
    startTransition(async () => {
      const res = entry ? await updateWishlistItem(entry.id, input) : await createWishlistItem(input);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      toast.success(entry ? "Wishlist item updated" : "Added to wishlist");
      onOpenChange(false);
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{entry ? "Edit wishlist item" : "Add to wishlist"}</DialogTitle>
          <DialogDescription>Links are stored as text and never opened by the server.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-2 gap-4">
          <div className="col-span-2 space-y-1">
            <Label htmlFor="wl-name">Name</Label>
            <Input id="wl-name" value={name} maxLength={160} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="space-y-1">
            <Label htmlFor="wl-brand">Brand</Label>
            <Input id="wl-brand" value={brand} maxLength={128} onChange={(e) => setBrand(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>Type</Label>
            <Select value={kind} onValueChange={setKind} disabled={linked}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {WISHLIST_KINDS.map((k) => <SelectItem key={k} value={k}>{KIND_LABELS[k]}</SelectItem>)}
                <SelectItem value={OTHER}>Other</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="col-span-2 space-y-1">
            <Label htmlFor="wl-url">Link (optional)</Label>
            <Input id="wl-url" type="url" value={url} maxLength={2048} placeholder="https://" onChange={(e) => setUrl(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="wl-qty">Quantity</Label>
            <Input id="wl-qty" type="number" min={1} max={999} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>Priority</Label>
            <Select value={priority} onValueChange={setPriority}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {WISHLIST_PRIORITIES.map((p) => <SelectItem key={p} value={p}>{p.charAt(0) + p.slice(1).toLowerCase()}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="col-span-2 space-y-1">
            <Label htmlFor="wl-note">Note (only you see this)</Label>
            <Textarea id="wl-note" value={note} maxLength={1024} onChange={(e) => setNote(e.target.value)} />
          </div>
          <div className="col-span-2 flex justify-end">
            <Button type="submit" disabled={isPending}>{entry ? "Save" : "Add"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
