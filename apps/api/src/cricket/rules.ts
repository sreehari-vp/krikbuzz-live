import type { CricketDismissal, CricketExtraType } from "@krikbuzz/shared";

export const MAX_LEGAL_BALLS = 120;
export const MAX_BOWLER_BALLS = 24;
export type RandomSource = () => number;

export interface BatterState {
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  dismissed: boolean;
  dismissal: CricketDismissal;
}
export interface BowlerState {
  legalBalls: number;
  runsConceded: number;
  wickets: number;
}
export interface InningsState {
  number: 1 | 2;
  battingOrder: string[];
  bowlingOrder: string[];
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: number;
  target: number | null;
  strikerId: string | null;
  nonStrikerId: string | null;
  bowlerId: string | null;
  nextBatterIndex: number;
  partnershipRuns: number;
  partnershipBalls: number;
  freeHit: boolean;
  complete: boolean;
  batting: Record<string, BatterState>;
  bowling: Record<string, BowlerState>;
}
export interface DeliveryOutcome {
  batterRuns: 0 | 1 | 2 | 3 | 4 | 6;
  extraType: CricketExtraType;
  dismissal: CricketDismissal;
}
export interface DeliveryFacts {
  over: number;
  ball: number;
  legal: boolean;
  batterId: string;
  nonStrikerId: string;
  bowlerId: string;
  batterRuns: number;
  extras: number;
  extraType: CricketExtraType;
  runs: number;
  wicket: boolean;
  dismissal: CricketDismissal;
  dismissedPlayerId: string | null;
  freeHit: boolean;
  scoreRuns: number;
  scoreWickets: number;
  legalBallsAfter: number;
  overComplete: boolean;
  inningsComplete: boolean;
}

export function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function perOverRate(runs: number, legalBalls: number): number | null {
  return legalBalls === 0 ? null : (runs * 6) / legalBalls;
}

export function perHundredRate(runs: number, balls: number): number | null {
  return balls === 0 ? null : (runs * 100) / balls;
}

export function startInnings(
  number: 1 | 2,
  battingOrder: string[],
  bowlingOrder: string[],
  target: number | null = null,
): InningsState {
  if (battingOrder.length !== 11 || new Set(battingOrder).size !== 11)
    throw new Error("A batting lineup must have eleven distinct players.");
  if (
    bowlingOrder.length < 5 ||
    new Set(bowlingOrder).size !== bowlingOrder.length
  )
    throw new Error(
      "A bowling lineup must have at least five distinct players.",
    );
  return {
    number,
    battingOrder,
    bowlingOrder,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: 0,
    target,
    strikerId: battingOrder[0]!,
    nonStrikerId: battingOrder[1]!,
    bowlerId: bowlingOrder[0]!,
    nextBatterIndex: 2,
    partnershipRuns: 0,
    partnershipBalls: 0,
    freeHit: false,
    complete: false,
    batting: Object.fromEntries(
      battingOrder.map((id) => [
        id,
        {
          runs: 0,
          balls: 0,
          fours: 0,
          sixes: 0,
          dismissed: false,
          dismissal: null,
        },
      ]),
    ),
    bowling: Object.fromEntries(
      bowlingOrder.map((id) => [
        id,
        { legalBalls: 0, runsConceded: 0, wickets: 0 },
      ]),
    ),
  };
}

function nextBowler(state: InningsState, previousId: string): string {
  const candidate = state.bowlingOrder
    .filter(
      (id) =>
        id !== previousId && state.bowling[id]!.legalBalls < MAX_BOWLER_BALLS,
    )
    .sort(
      (a, b) =>
        state.bowling[a]!.legalBalls - state.bowling[b]!.legalBalls ||
        state.bowlingOrder.indexOf(a) - state.bowlingOrder.indexOf(b),
    )[0];
  if (!candidate) throw new Error("No eligible bowler remains.");
  return candidate;
}

export function applyDelivery(
  state: InningsState,
  outcome: DeliveryOutcome,
): { next: InningsState; delivery: DeliveryFacts } {
  if (
    state.complete ||
    !state.strikerId ||
    !state.nonStrikerId ||
    !state.bowlerId
  )
    throw new Error("Innings is complete or has no active players.");
  if (![0, 1, 2, 3, 4, 6].includes(outcome.batterRuns))
    throw new Error("Unsupported batter runs.");
  if (outcome.extraType === "wide" && outcome.batterRuns !== 0)
    throw new Error("Wide runs cannot be credited to the batter.");
  if (outcome.dismissal && (outcome.extraType || outcome.batterRuns !== 0))
    throw new Error("Unsupported dismissal and scoring combination.");
  if (outcome.dismissal && state.freeHit && outcome.dismissal !== "run_out")
    throw new Error("Only run out is supported on a free hit.");

  const strikerId = state.strikerId;
  const nonStrikerId = state.nonStrikerId;
  const bowlerId = state.bowlerId;
  const legal = outcome.extraType === null;
  const extras = outcome.extraType ? 1 : 0;
  const runs = outcome.batterRuns + extras;
  const over = Math.floor(state.legalBalls / 6);
  const ball = (state.legalBalls % 6) + 1;
  const batter = state.batting[strikerId]!;
  const bowler = state.bowling[bowlerId]!;
  const next: InningsState = {
    ...state,
    runs: state.runs + runs,
    wickets: state.wickets + (outcome.dismissal ? 1 : 0),
    legalBalls: state.legalBalls + (legal ? 1 : 0),
    extras: state.extras + extras,
    partnershipRuns: outcome.dismissal ? 0 : state.partnershipRuns + runs,
    partnershipBalls: outcome.dismissal
      ? 0
      : state.partnershipBalls + (legal ? 1 : 0),
    freeHit: outcome.extraType === "no_ball" || (!legal && state.freeHit),
    batting: {
      ...state.batting,
      [strikerId]: {
        ...batter,
        runs: batter.runs + outcome.batterRuns,
        balls: batter.balls + (legal ? 1 : 0),
        fours: batter.fours + (outcome.batterRuns === 4 ? 1 : 0),
        sixes: batter.sixes + (outcome.batterRuns === 6 ? 1 : 0),
        dismissed: Boolean(outcome.dismissal),
        dismissal: outcome.dismissal,
      },
    },
    bowling: {
      ...state.bowling,
      [bowlerId]: {
        legalBalls: bowler.legalBalls + (legal ? 1 : 0),
        runsConceded: bowler.runsConceded + runs,
        wickets:
          bowler.wickets +
          (outcome.dismissal && outcome.dismissal !== "run_out" ? 1 : 0),
      },
    },
  };
  if (legal) next.freeHit = false;
  if (outcome.batterRuns % 2 === 1) {
    next.strikerId = nonStrikerId;
    next.nonStrikerId = strikerId;
  }
  if (outcome.dismissal) {
    // The supported run-out is a striker run-out with no completed runs.
    if (next.nextBatterIndex < 11) {
      next.strikerId = next.battingOrder[next.nextBatterIndex]!;
      next.nextBatterIndex += 1;
    } else {
      next.strikerId = null;
    }
  }
  next.complete =
    next.wickets >= 10 ||
    next.legalBalls >= MAX_LEGAL_BALLS ||
    (next.target !== null && next.runs >= next.target);
  const overComplete = legal && next.legalBalls % 6 === 0;
  if (overComplete && !next.complete) {
    [next.strikerId, next.nonStrikerId] = [next.nonStrikerId, next.strikerId];
    next.bowlerId = nextBowler(next, bowlerId);
  }
  return {
    next,
    delivery: {
      over,
      ball,
      legal,
      batterId: strikerId,
      nonStrikerId,
      bowlerId,
      batterRuns: outcome.batterRuns,
      extras,
      extraType: outcome.extraType,
      runs,
      wicket: Boolean(outcome.dismissal),
      dismissal: outcome.dismissal,
      dismissedPlayerId: outcome.dismissal ? strikerId : null,
      freeHit: state.freeHit,
      scoreRuns: next.runs,
      scoreWickets: next.wickets,
      legalBallsAfter: next.legalBalls,
      overComplete,
      inningsComplete: next.complete,
    },
  };
}

export function matchResult(
  firstRuns: number,
  second: Pick<InningsState, "runs" | "wickets" | "complete">,
  firstTeam: { id: string; name: string },
  chasingTeam: { id: string; name: string },
): { winnerTeamId: string | null; result: string } {
  if (!second.complete) throw new Error("Cannot resolve an unfinished match.");
  if (second.runs > firstRuns)
    return {
      winnerTeamId: chasingTeam.id,
      result: `${chasingTeam.name} won by ${10 - second.wickets} ${10 - second.wickets === 1 ? "wicket" : "wickets"}`,
    };
  if (second.runs < firstRuns)
    return {
      winnerTeamId: firstTeam.id,
      result: `${firstTeam.name} won by ${firstRuns - second.runs} ${firstRuns - second.runs === 1 ? "run" : "runs"}`,
    };
  return { winnerTeamId: null, result: "Match tied" };
}
