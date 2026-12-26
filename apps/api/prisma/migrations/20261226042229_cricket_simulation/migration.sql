-- CreateEnum
CREATE TYPE "PlayingRole" AS ENUM ('BATTER', 'KEEPER', 'ALL_ROUNDER', 'BOWLER');

-- CreateEnum
CREATE TYPE "ExtraType" AS ENUM ('WIDE', 'NO_BALL');

-- CreateEnum
CREATE TYPE "DismissalType" AS ENUM ('BOWLED', 'CAUGHT', 'LBW', 'RUN_OUT');

-- CreateTable
CREATE TABLE "Team" (
    "id" VARCHAR(32) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "shortName" VARCHAR(8) NOT NULL,
    "brandColor" VARCHAR(7) NOT NULL,

    CONSTRAINT "Team_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Player" (
    "id" VARCHAR(32) NOT NULL,
    "teamId" VARCHAR(32) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "role" "PlayingRole" NOT NULL,
    "battingOrder" INTEGER NOT NULL,
    "battingSkill" INTEGER NOT NULL,
    "bowlingSkill" INTEGER NOT NULL,
    "aggression" INTEGER NOT NULL,

    CONSTRAINT "Player_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Match" (
    "id" VARCHAR(32) NOT NULL,
    "homeTeamId" VARCHAR(32) NOT NULL,
    "awayTeamId" VARCHAR(32) NOT NULL,
    "venue" VARCHAR(100) NOT NULL,
    "format" VARCHAR(8) NOT NULL,
    "currentCycleNumber" INTEGER NOT NULL DEFAULT 1,
    "currentInningsNumber" INTEGER NOT NULL DEFAULT 1,
    "latestSeq" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Match_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MatchCycle" (
    "id" UUID NOT NULL,
    "matchId" VARCHAR(32) NOT NULL,
    "number" INTEGER NOT NULL,
    "tossWinnerTeamId" VARCHAR(32) NOT NULL,
    "battingFirstTeamId" VARCHAR(32) NOT NULL,
    "winnerTeamId" VARCHAR(32),
    "complete" BOOLEAN NOT NULL DEFAULT false,
    "result" VARCHAR(180),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "MatchCycle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Innings" (
    "id" UUID NOT NULL,
    "cycleId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "battingTeamId" VARCHAR(32) NOT NULL,
    "bowlingTeamId" VARCHAR(32) NOT NULL,
    "runs" INTEGER NOT NULL DEFAULT 0,
    "wickets" INTEGER NOT NULL DEFAULT 0,
    "legalBalls" INTEGER NOT NULL DEFAULT 0,
    "extras" INTEGER NOT NULL DEFAULT 0,
    "target" INTEGER,
    "strikerId" VARCHAR(32),
    "nonStrikerId" VARCHAR(32),
    "bowlerId" VARCHAR(32),
    "nextBatterIndex" INTEGER NOT NULL DEFAULT 2,
    "partnershipRuns" INTEGER NOT NULL DEFAULT 0,
    "partnershipBalls" INTEGER NOT NULL DEFAULT 0,
    "freeHit" BOOLEAN NOT NULL DEFAULT false,
    "complete" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "Innings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BatterInningsStats" (
    "inningsId" UUID NOT NULL,
    "playerId" VARCHAR(32) NOT NULL,
    "runs" INTEGER NOT NULL DEFAULT 0,
    "balls" INTEGER NOT NULL DEFAULT 0,
    "fours" INTEGER NOT NULL DEFAULT 0,
    "sixes" INTEGER NOT NULL DEFAULT 0,
    "dismissed" BOOLEAN NOT NULL DEFAULT false,
    "dismissalType" "DismissalType",

    CONSTRAINT "BatterInningsStats_pkey" PRIMARY KEY ("inningsId","playerId")
);

-- CreateTable
CREATE TABLE "BowlerInningsStats" (
    "inningsId" UUID NOT NULL,
    "playerId" VARCHAR(32) NOT NULL,
    "legalBalls" INTEGER NOT NULL DEFAULT 0,
    "runsConceded" INTEGER NOT NULL DEFAULT 0,
    "wickets" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "BowlerInningsStats_pkey" PRIMARY KEY ("inningsId","playerId")
);

-- CreateTable
CREATE TABLE "Ball" (
    "id" UUID NOT NULL,
    "matchId" VARCHAR(32) NOT NULL,
    "cycleId" UUID NOT NULL,
    "inningsId" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "over" INTEGER NOT NULL,
    "ball" INTEGER NOT NULL,
    "legal" BOOLEAN NOT NULL,
    "batterId" VARCHAR(32) NOT NULL,
    "nonStrikerId" VARCHAR(32) NOT NULL,
    "bowlerId" VARCHAR(32) NOT NULL,
    "batterRuns" INTEGER NOT NULL,
    "extras" INTEGER NOT NULL,
    "extraType" "ExtraType",
    "runs" INTEGER NOT NULL,
    "wicket" BOOLEAN NOT NULL,
    "dismissalType" "DismissalType",
    "dismissedId" VARCHAR(32),
    "scoreRuns" INTEGER NOT NULL,
    "scoreWickets" INTEGER NOT NULL,
    "legalBallsAfter" INTEGER NOT NULL,
    "freeHit" BOOLEAN NOT NULL,
    "inningsComplete" BOOLEAN NOT NULL,
    "matchComplete" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Ball_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Player_teamId_battingOrder_key" ON "Player"("teamId", "battingOrder");

-- CreateIndex
CREATE INDEX "MatchCycle_matchId_complete_idx" ON "MatchCycle"("matchId", "complete");

-- CreateIndex
CREATE UNIQUE INDEX "MatchCycle_matchId_number_key" ON "MatchCycle"("matchId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "Innings_cycleId_number_key" ON "Innings"("cycleId", "number");

-- CreateIndex
CREATE INDEX "Ball_inningsId_seq_idx" ON "Ball"("inningsId", "seq");

-- CreateIndex
CREATE INDEX "Ball_cycleId_seq_idx" ON "Ball"("cycleId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "Ball_matchId_seq_key" ON "Ball"("matchId", "seq");

-- AddForeignKey
ALTER TABLE "Player" ADD CONSTRAINT "Player_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Match" ADD CONSTRAINT "Match_homeTeamId_fkey" FOREIGN KEY ("homeTeamId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Match" ADD CONSTRAINT "Match_awayTeamId_fkey" FOREIGN KEY ("awayTeamId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchCycle" ADD CONSTRAINT "MatchCycle_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchCycle" ADD CONSTRAINT "MatchCycle_tossWinnerTeamId_fkey" FOREIGN KEY ("tossWinnerTeamId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchCycle" ADD CONSTRAINT "MatchCycle_battingFirstTeamId_fkey" FOREIGN KEY ("battingFirstTeamId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchCycle" ADD CONSTRAINT "MatchCycle_winnerTeamId_fkey" FOREIGN KEY ("winnerTeamId") REFERENCES "Team"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Innings" ADD CONSTRAINT "Innings_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "MatchCycle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Innings" ADD CONSTRAINT "Innings_battingTeamId_fkey" FOREIGN KEY ("battingTeamId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Innings" ADD CONSTRAINT "Innings_bowlingTeamId_fkey" FOREIGN KEY ("bowlingTeamId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Innings" ADD CONSTRAINT "Innings_strikerId_fkey" FOREIGN KEY ("strikerId") REFERENCES "Player"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Innings" ADD CONSTRAINT "Innings_nonStrikerId_fkey" FOREIGN KEY ("nonStrikerId") REFERENCES "Player"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Innings" ADD CONSTRAINT "Innings_bowlerId_fkey" FOREIGN KEY ("bowlerId") REFERENCES "Player"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BatterInningsStats" ADD CONSTRAINT "BatterInningsStats_inningsId_fkey" FOREIGN KEY ("inningsId") REFERENCES "Innings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BatterInningsStats" ADD CONSTRAINT "BatterInningsStats_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BowlerInningsStats" ADD CONSTRAINT "BowlerInningsStats_inningsId_fkey" FOREIGN KEY ("inningsId") REFERENCES "Innings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BowlerInningsStats" ADD CONSTRAINT "BowlerInningsStats_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "MatchCycle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_inningsId_fkey" FOREIGN KEY ("inningsId") REFERENCES "Innings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_batterId_fkey" FOREIGN KEY ("batterId") REFERENCES "Player"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_nonStrikerId_fkey" FOREIGN KEY ("nonStrikerId") REFERENCES "Player"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_bowlerId_fkey" FOREIGN KEY ("bowlerId") REFERENCES "Player"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_dismissedId_fkey" FOREIGN KEY ("dismissedId") REFERENCES "Player"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Guard persisted cricket counters even when a writer bypasses the API.
ALTER TABLE "Player" ADD CONSTRAINT "Player_skills_check" CHECK ("battingSkill" BETWEEN 0 AND 100 AND "bowlingSkill" BETWEEN 0 AND 100 AND "aggression" BETWEEN 0 AND 100 AND "battingOrder" BETWEEN 1 AND 11);
ALTER TABLE "Match" ADD CONSTRAINT "Match_counters_check" CHECK ("currentCycleNumber" >= 1 AND "currentInningsNumber" BETWEEN 1 AND 2 AND "latestSeq" >= 0);
ALTER TABLE "MatchCycle" ADD CONSTRAINT "MatchCycle_number_check" CHECK ("number" >= 1);
ALTER TABLE "Innings" ADD CONSTRAINT "Innings_counters_check" CHECK ("number" BETWEEN 1 AND 2 AND "runs" >= 0 AND "wickets" BETWEEN 0 AND 10 AND "legalBalls" BETWEEN 0 AND 120 AND "extras" >= 0 AND "nextBatterIndex" BETWEEN 2 AND 11 AND "partnershipRuns" >= 0 AND "partnershipBalls" >= 0 AND ("target" IS NULL OR "target" > 0));
ALTER TABLE "BatterInningsStats" ADD CONSTRAINT "BatterInningsStats_counters_check" CHECK ("runs" >= 0 AND "balls" >= 0 AND "fours" >= 0 AND "sixes" >= 0);
ALTER TABLE "BowlerInningsStats" ADD CONSTRAINT "BowlerInningsStats_counters_check" CHECK ("legalBalls" BETWEEN 0 AND 24 AND "runsConceded" >= 0 AND "wickets" >= 0);
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_counters_check" CHECK ("seq" > 0 AND "over" BETWEEN 0 AND 19 AND "ball" BETWEEN 1 AND 6 AND "batterRuns" >= 0 AND "extras" >= 0 AND "runs" = "batterRuns" + "extras" AND "scoreRuns" >= 0 AND "scoreWickets" BETWEEN 0 AND 10 AND "legalBallsAfter" BETWEEN 0 AND 120);
