-- Round 2: per-user range follows + index for "new in followed ranges".
-- Additive only: one new table, one new index.

-- CreateTable
CREATE TABLE "range_follows" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "rangeId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "range_follows_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "range_follows_rangeId_idx" ON "range_follows"("rangeId");

-- CreateIndex
CREATE UNIQUE INDEX "range_follows_userId_rangeId_key" ON "range_follows"("userId", "rangeId");

-- CreateIndex
CREATE INDEX "catalogue_source_records_firstSeenAt_idx" ON "catalogue_source_records"("firstSeenAt");

-- AddForeignKey
ALTER TABLE "range_follows" ADD CONSTRAINT "range_follows_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "range_follows" ADD CONSTRAINT "range_follows_rangeId_fkey" FOREIGN KEY ("rangeId") REFERENCES "product_ranges"("id") ON DELETE CASCADE ON UPDATE CASCADE;
