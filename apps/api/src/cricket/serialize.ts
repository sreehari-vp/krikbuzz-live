import { DismissalType, ExtraType, type Ball } from "@prisma/client";
import type {
  BallEvent,
  CricketDismissal,
  CricketExtraType,
  ScoreSnapshot,
} from "@krikbuzz/shared";
import { formatOvers } from "./rules.js";

export function publicDismissal(value: DismissalType | null): CricketDismissal {
  return value === null ? null : (value.toLowerCase() as CricketDismissal);
}

export function storedDismissal(value: CricketDismissal): DismissalType | null {
  return value === null ? null : (value.toUpperCase() as DismissalType);
}

export function publicExtra(value: ExtraType | null): CricketExtraType {
  return value === ExtraType.WIDE
    ? "wide"
    : value === ExtraType.NO_BALL
      ? "no_ball"
      : null;
}

export function storedExtra(value: CricketExtraType): ExtraType | null {
  return value === "wide"
    ? ExtraType.WIDE
    : value === "no_ball"
      ? ExtraType.NO_BALL
      : null;
}

export function scoreSnapshot(
  runs: number,
  wickets: number,
  legalBalls: number,
): ScoreSnapshot {
  return { runs, wickets, legalBalls, overs: formatOvers(legalBalls) };
}

export function serializeBall(
  ball: Ball,
  cycle: number,
  inningsNumber: number,
): BallEvent {
  return {
    type: "ball",
    matchId: ball.matchId,
    cycle,
    seq: ball.seq,
    innings: inningsNumber,
    over: ball.over,
    ball: ball.ball,
    legal: ball.legal,
    batterId: ball.batterId,
    nonStrikerId: ball.nonStrikerId,
    bowlerId: ball.bowlerId,
    batterRuns: ball.batterRuns,
    extras: ball.extras,
    extraType: publicExtra(ball.extraType),
    runs: ball.runs,
    wicket: ball.wicket,
    dismissal: publicDismissal(ball.dismissalType),
    dismissedPlayerId: ball.dismissedId,
    freeHit: ball.freeHit,
    score: scoreSnapshot(
      ball.scoreRuns,
      ball.scoreWickets,
      ball.legalBallsAfter,
    ),
    overComplete: ball.legal && ball.legalBallsAfter % 6 === 0,
    inningsComplete: ball.inningsComplete,
    matchComplete: ball.matchComplete,
    createdAt: ball.createdAt.toISOString(),
  };
}
