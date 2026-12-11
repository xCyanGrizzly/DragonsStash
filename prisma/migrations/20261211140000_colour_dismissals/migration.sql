-- Round 3: dismissed colour gaps and suggestions. Additive.

-- CreateTable
CREATE TABLE "colour_suggestion_dismissals" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "key" VARCHAR(160) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "colour_suggestion_dismissals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "colour_suggestion_dismissals_userId_key_key" ON "colour_suggestion_dismissals"("userId", "key");

-- AddForeignKey
ALTER TABLE "colour_suggestion_dismissals" ADD CONSTRAINT "colour_suggestion_dismissals_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
