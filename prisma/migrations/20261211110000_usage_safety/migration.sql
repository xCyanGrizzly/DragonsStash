-- Round 3: usage safety.
-- NOT purely additive: the four item foreign keys are dropped and re-created with ON DELETE SET NULL
-- (was CASCADE). No row is changed or removed by the swap. New nullable columns, a unique index that
-- ignores old rows (NULL keys are distinct), and a backfill of the item name from the linked item.

-- DropForeignKey
ALTER TABLE "UsageLog" DROP CONSTRAINT "UsageLog_filamentId_fkey";

-- DropForeignKey
ALTER TABLE "UsageLog" DROP CONSTRAINT "UsageLog_resinId_fkey";

-- DropForeignKey
ALTER TABLE "UsageLog" DROP CONSTRAINT "UsageLog_paintId_fkey";

-- DropForeignKey
ALTER TABLE "UsageLog" DROP CONSTRAINT "UsageLog_supplyId_fkey";

-- AlterTable
ALTER TABLE "UsageLog" ADD COLUMN     "idempotencyKey" VARCHAR(64),
ADD COLUMN     "itemName" VARCHAR(128);

-- CreateIndex
CREATE UNIQUE INDEX "UsageLog_userId_idempotencyKey_key" ON "UsageLog"("userId", "idempotencyKey");

-- AddForeignKey
ALTER TABLE "UsageLog" ADD CONSTRAINT "UsageLog_filamentId_fkey" FOREIGN KEY ("filamentId") REFERENCES "Filament"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UsageLog" ADD CONSTRAINT "UsageLog_resinId_fkey" FOREIGN KEY ("resinId") REFERENCES "Resin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UsageLog" ADD CONSTRAINT "UsageLog_paintId_fkey" FOREIGN KEY ("paintId") REFERENCES "Paint"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UsageLog" ADD CONSTRAINT "UsageLog_supplyId_fkey" FOREIGN KEY ("supplyId") REFERENCES "Supply"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill: snapshot the current item name on existing logs.
UPDATE "UsageLog" u SET "itemName" = LEFT(f."name", 128) FROM "Filament" f WHERE u."filamentId" = f."id" AND u."itemName" IS NULL;
UPDATE "UsageLog" u SET "itemName" = LEFT(r."name", 128) FROM "Resin" r WHERE u."resinId" = r."id" AND u."itemName" IS NULL;
UPDATE "UsageLog" u SET "itemName" = LEFT(p."name", 128) FROM "Paint" p WHERE u."paintId" = p."id" AND u."itemName" IS NULL;
UPDATE "UsageLog" u SET "itemName" = LEFT(s."name", 128) FROM "Supply" s WHERE u."supplyId" = s."id" AND u."itemName" IS NULL;
