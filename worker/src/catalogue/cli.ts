/**
 * Manual run: `DATABASE_URL=… npx tsx src/catalogue/cli.ts [--source=paintdex|ofd] [--dry-run]`
 * Colour fill only (no network): `DATABASE_URL=… npx tsx src/catalogue/cli.ts --fill-colours`
 * Note: --fill-colours cannot be combined with --source or --dry-run.
 */
import { runCatalogueSync, withApplyLock } from "./run.js";
import { fillVariantColours } from "./colour-fill.js";
import { CATALOGUE_SOURCE_KEYS, isCatalogueSourceKey } from "./payload.js";
import { db, pool } from "../db/client.js";

async function shutdown(code: number): Promise<never> {
  await db.$disconnect();
  await pool.end();
  process.exit(code);
}

if (process.argv.includes("--fill-colours")) {
  if (process.argv.includes("--dry-run") || process.argv.some((a) => a.startsWith("--source="))) {
    console.error("Error: --fill-colours cannot be combined with --source or --dry-run");
    await shutdown(2);
  }
  const filled = await withApplyLock(() => fillVariantColours());
  console.log(JSON.stringify({ filled }));
  await shutdown(0);
}

const dryRun = process.argv.includes("--dry-run");
const sourceArg = process.argv.find((a) => a.startsWith("--source="))?.slice("--source=".length) ?? "paintdex";
if (!isCatalogueSourceKey(sourceArg)) {
  console.error(`Unknown source ${JSON.stringify(sourceArg.slice(0, 32))}; expected one of ${CATALOGUE_SOURCE_KEYS.join(", ")}`);
  process.exit(2);
}
const result = await runCatalogueSync(sourceArg, { trigger: "manual", dryRun });
console.log(JSON.stringify(result));
await shutdown(result.status === "FAILED" ? 1 : 0);
