-- Round 2: opt-in showcase with a hashed, revocable share token. Additive only.

-- CreateTable
CREATE TABLE "showcases" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "shareTokenHash" VARCHAR(64),
    "shareCreatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "showcases_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "showcases_userId_key" ON "showcases"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "showcases_shareTokenHash_key" ON "showcases"("shareTokenHash");

-- AddForeignKey
ALTER TABLE "showcases" ADD CONSTRAINT "showcases_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
