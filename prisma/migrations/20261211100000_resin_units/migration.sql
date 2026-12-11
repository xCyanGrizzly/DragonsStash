-- Round 3: explicit resin unit, opened/expiry dates and batch. Additive only; existing rows become ML.

-- CreateEnum
CREATE TYPE "AmountUnit" AS ENUM ('ML', 'G');

-- AlterTable
ALTER TABLE "Resin" ADD COLUMN     "batch" VARCHAR(64),
ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "openedAt" TIMESTAMP(3),
ADD COLUMN     "unit" "AmountUnit" NOT NULL DEFAULT 'ML';
