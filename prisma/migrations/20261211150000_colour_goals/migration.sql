-- Round 3: private colour goals and their targets. Additive.

-- CreateTable
CREATE TABLE "colour_goals" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "note" VARCHAR(500),
    "preferredBrandIds" TEXT[] NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "colour_goals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "colour_goal_targets" (
    "id" TEXT NOT NULL,
    "goalId" TEXT NOT NULL,
    "label" VARCHAR(40) NOT NULL,
    "hex" VARCHAR(7) NOT NULL,
    "tolerance" VARCHAR(8) NOT NULL DEFAULT 'near',
    "specialtyClass" VARCHAR(16) NOT NULL DEFAULT 'OPAQUE',
    "position" INTEGER NOT NULL,

    CONSTRAINT "colour_goal_targets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "colour_goals_userId_idx" ON "colour_goals"("userId");

-- CreateIndex
CREATE INDEX "colour_goal_targets_goalId_idx" ON "colour_goal_targets"("goalId");

-- AddForeignKey
ALTER TABLE "colour_goals" ADD CONSTRAINT "colour_goals_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "colour_goal_targets" ADD CONSTRAINT "colour_goal_targets_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "colour_goals"("id") ON DELETE CASCADE ON UPDATE CASCADE;
