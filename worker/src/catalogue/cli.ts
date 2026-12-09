/** Manual run: `DATABASE_URL=… npx tsx src/catalogue/cli.ts [--dry-run]` */
import { runPaintdexSync } from "./run.js";
import { db, pool } from "../db/client.js";

const dryRun = process.argv.includes("--dry-run");
const result = await runPaintdexSync({ trigger: "manual", dryRun });
console.log(JSON.stringify(result));
await db.$disconnect();
await pool.end();
process.exit(result.status === "FAILED" ? 1 : 0);
