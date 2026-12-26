import type { DeliveryOutcome, InningsState, RandomSource } from "./rules.js";
import { MAX_LEGAL_BALLS } from "./rules.js";

export interface PlayerSkill {
  battingSkill: number;
  bowlingSkill: number;
  aggression: number;
}

export function seededRandom(seed: number): RandomSource {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(1664525, value) + 1013904223) >>> 0;
    return value / 0x1_0000_0000;
  };
}

function choose(weights: number[], random: RandomSource): number {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let point = random() * total;
  for (let index = 0; index < weights.length; index++) {
    point -= weights[index]!;
    if (point < 0) return index;
  }
  return weights.length - 1;
}

export function chooseOutcome(
  state: InningsState,
  batter: PlayerSkill,
  bowler: PlayerSkill,
  random: RandomSource,
): DeliveryOutcome {
  const over = Math.floor(state.legalBalls / 6);
  const skillEdge = (batter.battingSkill - bowler.bowlingSkill) / 100;
  const aggression = batter.aggression / 100;
  const requiredRate =
    state.target === null
      ? 0
      : ((state.target - state.runs) * 6) /
        Math.max(1, MAX_LEGAL_BALLS - state.legalBalls);
  const pressure = Math.max(0, requiredRate - 8) / 10;
  const attack = 1 + aggression * 0.25 + pressure * 0.3;
  const boundary = (1 + skillEdge * 0.6) * attack;
  const wicket = (1 - skillEdge * 0.4) * (1 + pressure * 0.35);
  const phaseBoundary = over < 6 ? 1.12 : over >= 16 ? 1.55 : 0.85;
  const phaseWicket = over < 6 ? 1.08 : over >= 16 ? 1.3 : 0.92;
  const protectWickets = state.wickets >= 7 ? 0.78 : 1;
  // Dot, 1, 2, 3, 4, 6, wide, no-ball, wicket.
  const weights = [
    30 / attack,
    34,
    8,
    1,
    11 * boundary * phaseBoundary * protectWickets,
    5 * boundary * phaseBoundary * protectWickets,
    4,
    2,
    5.5 * wicket * phaseWicket,
  ];
  const selected = choose(weights, random);
  if (selected <= 5)
    return {
      batterRuns: [0, 1, 2, 3, 4, 6][selected] as 0 | 1 | 2 | 3 | 4 | 6,
      extraType: null,
      dismissal: null,
    };
  if (selected === 6)
    return { batterRuns: 0, extraType: "wide", dismissal: null };
  if (selected === 7)
    return {
      batterRuns: random() < 0.25 ? 1 : 0,
      extraType: "no_ball",
      dismissal: null,
    };
  if (state.freeHit) {
    // Only a striker run-out without a completed run is modelled on a free hit.
    return random() < 0.08
      ? { batterRuns: 0, extraType: null, dismissal: "run_out" }
      : { batterRuns: 1, extraType: null, dismissal: null };
  }
  const dismissal = choose([35, 35, 20, 10], random);
  return {
    batterRuns: 0,
    extraType: null,
    dismissal: (["bowled", "caught", "lbw", "run_out"] as const)[dismissal]!,
  };
}
