/** The catalogue browser never renders more rows than this. */
export const CATALOG_DISPLAY_LIMIT = 200;

export function catalogCountLabel(shown: number, total: number): string {
  if (total > shown) return `Showing ${shown} of ${total} — search or pick a brand to narrow`;
  return `${total} product${total === 1 ? "" : "s"}`;
}
