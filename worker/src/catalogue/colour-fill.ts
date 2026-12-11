import { db } from "../db/client.js";
import { computeVariantColour } from "./colour.js";

type FillClient = Pick<typeof db, "$queryRaw" | "productVariant">;

/**
 * Brings every variant's stored colour in line with its colorHex: selects rows where
 * colorHex IS DISTINCT FROM colourComputedFrom in id order (keyset cursor, so a row that
 * cannot be updated never loops), and writes each one guarded on the hex it read.
 * Catalogue table only. Returns the number of rows updated.
 */
export async function fillVariantColours(client: FillClient = db, opts: { batchSize?: number } = {}): Promise<number> {
  const batchSize = opts.batchSize ?? 500;
  let cursor = "";
  let filled = 0;
  for (;;) {
    const rows = await client.$queryRaw<Array<{ id: string; colorHex: string | null }>>`
      SELECT "id", "colorHex" FROM "product_variants"
      WHERE "colorHex" IS DISTINCT FROM "colourComputedFrom" AND "id" > ${cursor}
      ORDER BY "id" LIMIT ${batchSize}`;
    for (const row of rows) {
      const res = await client.productVariant.updateMany({
        where: { id: row.id, colorHex: row.colorHex },
        data: computeVariantColour(row.colorHex),
      });
      filled += res.count;
    }
    if (rows.length < batchSize) return filled;
    cursor = rows[rows.length - 1].id;
  }
}
