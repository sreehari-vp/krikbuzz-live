import type { BallEvent } from "@krikbuzz/shared";
import { db } from "../lib/db.js";
import { serializeBall } from "../cricket/serialize.js";

/** PostgreSQL is the replay source, including after an API restart. */
export interface ReplayStore {
  latest(matchId: string): Promise<number | null>;
  batch(
    matchId: string,
    after: number,
    through: number,
    limit: number,
  ): Promise<BallEvent[]>;
}

export const postgresReplayStore: ReplayStore = {
  async latest(matchId) {
    const match = await db.match.findUnique({
      where: { id: matchId },
      select: { latestSeq: true },
    });
    return match?.latestSeq ?? null;
  },
  async batch(matchId, after, through, limit) {
    const balls = await db.ball.findMany({
      where: { matchId, seq: { gt: after, lte: through } },
      orderBy: { seq: "asc" },
      take: limit,
      include: {
        cycle: { select: { number: true } },
        innings: { select: { number: true } },
      },
    });
    return balls.map((ball) =>
      serializeBall(ball, ball.cycle.number, ball.innings.number),
    );
  },
};
