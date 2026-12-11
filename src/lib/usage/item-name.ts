export interface UsageLogNames {
  itemName: string | null;
  filament?: { name: string } | null;
  resin?: { name: string } | null;
  paint?: { name: string } | null;
  supply?: { name: string } | null;
}

/** Live item name, or the stored snapshot marked "(deleted)" once the item link is gone. */
export function usageItemName(log: UsageLogNames): string {
  const live = log.filament?.name ?? log.resin?.name ?? log.paint?.name ?? log.supply?.name;
  if (live) return live;
  return `${log.itemName ?? "Unknown item"} (deleted)`;
}
