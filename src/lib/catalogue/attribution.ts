export const PAINTDEX_ATTRIBUTION =
  "Paint data from Paintdex (MIT), originally imported from Arcturus5404/miniature-paints (MIT, © 2022 Rick Fleuren / the Miniature Painter Pro team). Brand and product names are trademarks of their owners.";

/** Same text as OFD_SOURCE.attribution in worker/src/catalogue/run.ts. */
export const OFD_ATTRIBUTION =
  "Filament data from the Open Filament Database (https://openfilamentdatabase.org), MIT licence, maintained by SimplyPrint. Missing or wrong filament? Add it at https://openfilamentdatabase.org. Brand logos are not imported. Brand and product names are trademarks of their owners.";

/** Sources the admin can sync by hand. Keys must match CATALOGUE_SOURCE_KEYS in worker/src/catalogue/payload.ts. */
export const CATALOGUE_SYNC_SOURCES = [
  { key: "paintdex", label: "Paintdex", attribution: PAINTDEX_ATTRIBUTION },
  { key: "ofd", label: "Open Filament Database", attribution: OFD_ATTRIBUTION },
] as const;

export type CatalogueSyncSourceKey = (typeof CATALOGUE_SYNC_SOURCES)[number]["key"];
