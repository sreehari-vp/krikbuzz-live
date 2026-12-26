import { Prisma, PredictionStatus } from "@prisma/client";
import type {
  LeaderboardEntry,
  LeaderboardResponse,
  PredictionHistoryResponse,
} from "@krikbuzz/shared";
import { MatchNotFound } from "../cricket/service.js";
import { db } from "../lib/db.js";
import { serializePrediction } from "./serialize.js";

interface LeaderboardRow {
  rank: bigint;
  userId: string;
  name: string;
  totalPoints: bigint;
  correctPredictions: bigint;
  adjacentPredictions: bigint;
  settledPredictions: bigint;
}

function toEntry(row: LeaderboardRow): LeaderboardEntry {
  return {
    rank: Number(row.rank),
    userId: row.userId,
    name: row.name,
    totalPoints: Number(row.totalPoints),
    correctPredictions: Number(row.correctPredictions),
    adjacentPredictions: Number(row.adjacentPredictions),
    settledPredictions: Number(row.settledPredictions),
  };
}

/**
 * Returns the cumulative public leaderboard across all cycles of a match.
 * Equal (totalPoints, correctPredictions) share a RANK(), while display order
 * is deterministically broken by name ASC, then userId ASC. Only public display
 * names and aggregate counts are returned; emails and secrets are never read.
 */
export async function getMatchLeaderboard(
  matchId: string,
  limit = 25,
  currentUserId: string | null = null,
): Promise<LeaderboardResponse> {
  const exists = await db.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });
  if (!exists) throw new MatchNotFound();

  const rows = await db.$queryRaw<LeaderboardRow[]>(Prisma.sql`
    WITH aggregated AS (
      SELECT
        p."userId" AS "userId",
        u."name" AS "name",
        COALESCE(SUM(p."points"), 0)::bigint AS "totalPoints",
        COUNT(*) FILTER (WHERE p."points" = 10)::bigint AS "correctPredictions",
        COUNT(*) FILTER (WHERE p."points" = 3)::bigint AS "adjacentPredictions",
        COUNT(*)::bigint AS "settledPredictions"
      FROM "Prediction" p
      INNER JOIN "User" u ON u."id" = p."userId"
      WHERE p."matchId" = ${matchId} AND p."status" = 'SETTLED'
      GROUP BY p."userId", u."name"
    ),
    ranked AS (
      SELECT
        RANK() OVER (ORDER BY "totalPoints" DESC, "correctPredictions" DESC) AS "rank",
        "userId",
        "name",
        "totalPoints",
        "correctPredictions",
        "adjacentPredictions",
        "settledPredictions"
      FROM aggregated
    )
    SELECT
      "rank",
      "userId",
      "name",
      "totalPoints",
      "correctPredictions",
      "adjacentPredictions",
      "settledPredictions"
    FROM ranked
    ORDER BY "rank" ASC, "name" ASC, "userId" ASC
    LIMIT ${limit}
  `);

  const entries = rows.map(toEntry);
  let currentUserEntry: LeaderboardEntry | null = null;
  if (currentUserId) {
    currentUserEntry =
      entries.find((entry) => entry.userId === currentUserId) ?? null;
    if (!currentUserEntry) {
      const ownRows = await db.$queryRaw<LeaderboardRow[]>(Prisma.sql`
        WITH aggregated AS (
          SELECT
            p."userId" AS "userId",
            u."name" AS "name",
            COALESCE(SUM(p."points"), 0)::bigint AS "totalPoints",
            COUNT(*) FILTER (WHERE p."points" = 10)::bigint AS "correctPredictions",
            COUNT(*) FILTER (WHERE p."points" = 3)::bigint AS "adjacentPredictions",
            COUNT(*)::bigint AS "settledPredictions"
          FROM "Prediction" p
          INNER JOIN "User" u ON u."id" = p."userId"
          WHERE p."matchId" = ${matchId} AND p."status" = 'SETTLED'
          GROUP BY p."userId", u."name"
        ),
        ranked AS (
          SELECT
            RANK() OVER (ORDER BY "totalPoints" DESC, "correctPredictions" DESC) AS "rank",
            "userId",
            "name",
            "totalPoints",
            "correctPredictions",
            "adjacentPredictions",
            "settledPredictions"
          FROM aggregated
        )
        SELECT
          "rank",
          "userId",
          "name",
          "totalPoints",
          "correctPredictions",
          "adjacentPredictions",
          "settledPredictions"
        FROM ranked
        WHERE "userId" = ${currentUserId}::uuid
        LIMIT 1
      `);
      if (ownRows[0]) currentUserEntry = toEntry(ownRows[0]);
    }
  }

  return {
    matchId,
    scope: "match_cumulative",
    entries,
    currentUserEntry,
    updatedAt: new Date().toISOString(),
  };
}

export async function getUserPredictionHistory(
  matchId: string,
  userId: string,
  limit = 30,
): Promise<PredictionHistoryResponse> {
  const exists = await db.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });
  if (!exists) throw new MatchNotFound();

  const predictions = await db.prediction.findMany({
    where: { matchId, userId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit,
    include: {
      cycle: { select: { number: true } },
      innings: { select: { number: true } },
    },
  });

  const pendingKeys = predictions
    .filter((entry) => entry.status === PredictionStatus.PENDING)
    .map((entry) => ({ inningsId: entry.inningsId, over: entry.over }));

  const startedSet = new Set<string>();
  if (pendingKeys.length > 0) {
    const startedBalls = await db.ball.findMany({
      where: {
        OR: pendingKeys.map((key) => ({
          inningsId: key.inningsId,
          over: key.over,
        })),
      },
      distinct: ["inningsId", "over"],
      select: { inningsId: true, over: true },
    });
    for (const ball of startedBalls) {
      startedSet.add(`${ball.inningsId}:${ball.over}`);
    }
  }

  return {
    predictions: predictions.map((prediction) =>
      serializePrediction(
        prediction,
        startedSet.has(`${prediction.inningsId}:${prediction.over}`),
      ),
    ),
  };
}
