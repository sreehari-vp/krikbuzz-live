-- CreateEnum
CREATE TYPE "PredictionBucket" AS ENUM ('0-5', '6-10', '11+');

-- CreateEnum
CREATE TYPE "PredictionStatus" AS ENUM ('PENDING', 'SETTLED', 'VOID');

-- CreateTable
CREATE TABLE "Prediction" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "matchId" VARCHAR(32) NOT NULL,
    "cycleId" UUID NOT NULL,
    "inningsId" UUID NOT NULL,
    "over" INTEGER NOT NULL,
    "bucket" "PredictionBucket" NOT NULL,
    "status" "PredictionStatus" NOT NULL DEFAULT 'PENDING',
    "actualRuns" INTEGER,
    "actualBucket" "PredictionBucket",
    "points" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settledAt" TIMESTAMP(3),

    CONSTRAINT "Prediction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Prediction_inningsId_over_status_idx" ON "Prediction"("inningsId", "over", "status");

-- CreateIndex
CREATE INDEX "Prediction_matchId_status_userId_idx" ON "Prediction"("matchId", "status", "userId");

-- CreateIndex
CREATE INDEX "Prediction_userId_matchId_createdAt_idx" ON "Prediction"("userId", "matchId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Prediction_userId_cycleId_inningsId_over_key" ON "Prediction"("userId", "cycleId", "inningsId", "over");

-- CreateIndex
CREATE INDEX "Ball_inningsId_over_idx" ON "Ball"("inningsId", "over");

-- AddForeignKey
ALTER TABLE "Prediction" ADD CONSTRAINT "Prediction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prediction" ADD CONSTRAINT "Prediction_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prediction" ADD CONSTRAINT "Prediction_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "MatchCycle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prediction" ADD CONSTRAINT "Prediction_inningsId_fkey" FOREIGN KEY ("inningsId") REFERENCES "Innings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Guard persisted prediction values and lifecycle invariants even when a writer bypasses the API.
ALTER TABLE "Prediction" ADD CONSTRAINT "Prediction_over_check" CHECK ("over" BETWEEN 0 AND 19);
ALTER TABLE "Prediction" ADD CONSTRAINT "Prediction_actual_runs_check" CHECK ("actualRuns" IS NULL OR "actualRuns" >= 0);
ALTER TABLE "Prediction" ADD CONSTRAINT "Prediction_points_check" CHECK ("points" IS NULL OR "points" IN (0, 3, 10));
ALTER TABLE "Prediction" ADD CONSTRAINT "Prediction_status_fields_check" CHECK (
  ("status" = 'PENDING' AND "actualRuns" IS NULL AND "actualBucket" IS NULL AND "points" IS NULL AND "settledAt" IS NULL)
  OR ("status" = 'VOID' AND "actualRuns" IS NULL AND "actualBucket" IS NULL AND "points" IS NULL AND "settledAt" IS NOT NULL)
  OR ("status" = 'SETTLED' AND "actualRuns" IS NOT NULL AND "actualBucket" IS NOT NULL AND "points" IS NOT NULL AND "settledAt" IS NOT NULL)
);
