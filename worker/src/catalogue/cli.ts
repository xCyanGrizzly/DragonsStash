/** Manual run: `DATABASE_URL=… npx tsx src/catalogue/cli.ts [--source=paintdex|ofd] [--dry-run]` */
import { runCatalogueSync } from "./run.js";
import { CATALOGUE_SOURCE_KEYS, isCatalogueSourceKey } from "./payload.js";
import { db, pool } from "../db/client.js";

const dryRun = process.argv.includes("--dry-run");
const sourceArg = process.argv.find((a) => a.startsWith("--source="))?.slice("--source=".length) ?? "paintdex";
if (!isCatalogueSourceKey(sourceArg)) {
  console.error(`Unknown source ${JSON.stringify(sourceArg.slice(0, 32))}; expected one of ${CATALOGUE_SOURCE_KEYS.join(", ")}`);
  process.exit(2);
}
const result = await runCatalogueSync(sourceArg, { trigger: "manual", dryRun });
console.log(JSON.stringify(result));
await db.$disconnect();
await pool.end();
process.exit(result.status === "FAILED" ? 1 : 0);
