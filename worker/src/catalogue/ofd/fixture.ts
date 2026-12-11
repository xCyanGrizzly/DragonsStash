/** Minimal valid OFD rows for tests. Every id is a lowercase UUID like the real data. */
export const IDS = {
  brand: "11111111-1111-4111-8111-111111111111",
  filament: "22222222-2222-4222-8222-222222222222",
  filamentUuid: "2a2a2a2a-2222-4222-8222-222222222222",
  variant: "33333333-3333-4333-8333-333333333333",
  size: "44444444-4444-4444-8444-444444444444",
} as const;

export const INDEX = { version: "2026.12.09", commit: "a2e21185bdd177a8f3f99f11a749708b6b271eb2", license: "MIT" };

export function size(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    uuid: IDS.size,
    id: "4a4a4a4a-4444-4444-8444-444444444444",
    variant_id: IDS.variant,
    filament_weight: 1000,
    diameter: 1.75,
    empty_spool_weight: 186,
    gtin: "8594173675193",
    article_number: "PRM-PLA-GB-1000",
    discontinued: false,
    ...over,
  };
}

export function ofdDump(
  over: { version?: unknown; brands?: unknown[]; filaments?: unknown[]; variants?: unknown[]; sizes?: unknown[] } = {},
) {
  return {
    version: over.version ?? INDEX.version,
    license: "MIT",
    brands: over.brands ?? [
      { uuid: "b1b1b1b1-1111-4111-8111-111111111111", id: IDS.brand, name: "Prusament", slug: "prusament", discontinued: false },
    ],
    filaments: over.filaments ?? [
      {
        uuid: IDS.filamentUuid,
        id: IDS.filament,
        brand_id: IDS.brand,
        name: "Prusament PLA",
        slug: "prusament_pla",
        material: "PLA",
        discontinued: false,
      },
    ],
    variants: over.variants ?? [
      { uuid: "c3c3c3c3-3333-4333-8333-333333333333", id: IDS.variant, filament_id: IDS.filament, name: "Galaxy Black", color_hex: "#3d3e3d", discontinued: false },
    ],
    sizes: over.sizes ?? [size()],
    stores: [],
    purchase_links: [],
  };
}
