-- CreateEnum
CREATE TYPE "AiWorkload" AS ENUM ('MODERATION', 'ASK', 'SUMMARY', 'COMMENTARY');

-- CreateEnum
CREATE TYPE "AiContentSource" AS ENUM ('AI', 'FACTUAL', 'PENDING');

-- CreateEnum
CREATE TYPE "AiGenerationStatus" AS ENUM ('PENDING', 'READY', 'FALLBACK', 'FAILED');

-- CreateTable
CREATE TABLE "AiQuotaUsage" (
    "dateKey" VARCHAR(10) NOT NULL,
    "workload" "AiWorkload" NOT NULL,
    "requests" INTEGER NOT NULL DEFAULT 0,
    "tokens" INTEGER NOT NULL DEFAULT 0,
    "errors" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiQuotaUsage_pkey" PRIMARY KEY ("dateKey","workload")
);

-- CreateTable
CREATE TABLE "BallCommentary" (
    "id" UUID NOT NULL,
    "ballId" UUID NOT NULL,
    "matchId" VARCHAR(32) NOT NULL,
    "cycle" INTEGER NOT NULL,
    "innings" INTEGER NOT NULL,
    "ballSeq" INTEGER NOT NULL,
    "text" VARCHAR(600) NOT NULL,
    "source" "AiContentSource" NOT NULL DEFAULT 'PENDING',
    "status" "AiGenerationStatus" NOT NULL DEFAULT 'PENDING',
    "model" VARCHAR(80),
    "promptVersion" VARCHAR(24) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "generatedAt" TIMESTAMP(3),

    CONSTRAINT "BallCommentary_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InningsSummary" (
    "id" UUID NOT NULL,
    "matchId" VARCHAR(32) NOT NULL,
    "cycleId" UUID NOT NULL,
    "inningsId" UUID NOT NULL,
    "cycle" INTEGER NOT NULL,
    "inningsNumber" INTEGER NOT NULL,
    "overview" VARCHAR(800) NOT NULL,
    "highlights" TEXT[],
    "limitation" VARCHAR(240),
    "source" "AiContentSource" NOT NULL DEFAULT 'PENDING',
    "status" "AiGenerationStatus" NOT NULL DEFAULT 'PENDING',
    "model" VARCHAR(80),
    "promptVersion" VARCHAR(24) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "generatedAt" TIMESTAMP(3),

    CONSTRAINT "InningsSummary_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BallCommentary_matchId_ballSeq_idx" ON "BallCommentary"("matchId", "ballSeq");

-- CreateIndex
CREATE INDEX "BallCommentary_status_createdAt_idx" ON "BallCommentary"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "BallCommentary_ballId_promptVersion_key" ON "BallCommentary"("ballId", "promptVersion");

-- CreateIndex
CREATE UNIQUE INDEX "BallCommentary_matchId_ballSeq_promptVersion_key" ON "BallCommentary"("matchId", "ballSeq", "promptVersion");

-- CreateIndex
CREATE INDEX "InningsSummary_matchId_cycle_inningsNumber_idx" ON "InningsSummary"("matchId", "cycle", "inningsNumber");

-- CreateIndex
CREATE UNIQUE INDEX "InningsSummary_inningsId_promptVersion_key" ON "InningsSummary"("inningsId", "promptVersion");

-- AddForeignKey
ALTER TABLE "BallCommentary" ADD CONSTRAINT "BallCommentary_ballId_fkey" FOREIGN KEY ("ballId") REFERENCES "Ball"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BallCommentary" ADD CONSTRAINT "BallCommentary_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InningsSummary" ADD CONSTRAINT "InningsSummary_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InningsSummary" ADD CONSTRAINT "InningsSummary_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "MatchCycle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InningsSummary" ADD CONSTRAINT "InningsSummary_inningsId_fkey" FOREIGN KEY ("inningsId") REFERENCES "Innings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Guard AI persistence invariants.
ALTER TABLE "AiQuotaUsage" ADD CONSTRAINT "AiQuotaUsage_counters_check" CHECK ("requests" >= 0 AND "tokens" >= 0 AND "errors" >= 0);
ALTER TABLE "BallCommentary" ADD CONSTRAINT "BallCommentary_seq_check" CHECK ("cycle" >= 1 AND "innings" BETWEEN 1 AND 2 AND "ballSeq" > 0);
ALTER TABLE "InningsSummary" ADD CONSTRAINT "InningsSummary_identity_check" CHECK ("cycle" >= 1 AND "inningsNumber" BETWEEN 1 AND 2 AND array_length("highlights", 1) IS NULL OR array_length("highlights", 1) <= 3);
