import { describe, expect, it } from "vitest";
import { chooseOutcome, seededRandom } from "../src/cricket/outcomes.js";
import {
  applyDelivery,
  formatOvers,
  matchResult,
  perHundredRate,
  perOverRate,
  startInnings,
  type DeliveryOutcome,
  type InningsState,
} from "../src/cricket/rules.js";

const batters = Array.from({ length: 11 }, (_, index) => `bat-${index + 1}`);
const bowlers = Array.from({ length: 6 }, (_, index) => `bowl-${index + 1}`);
const normal = (
  batterRuns: DeliveryOutcome["batterRuns"],
): DeliveryOutcome => ({
  batterRuns,
  extraType: null,
  dismissal: null,
});
const wicket = (
  dismissal: NonNullable<DeliveryOutcome["dismissal"]>,
): DeliveryOutcome => ({
  batterRuns: 0,
  extraType: null,
  dismissal,
});
const first = () => startInnings(1, batters, bowlers);

describe("pure T20 rules", () => {
  it.each([0, 1, 2, 4, 6] as const)(
    "credits %i batter runs and one legal ball",
    (runs) => {
      const { next, delivery } = applyDelivery(first(), normal(runs));
      expect(next.runs).toBe(runs);
      expect(next.batting[batters[0]!]?.runs).toBe(runs);
      expect(next.batting[batters[0]!]?.balls).toBe(1);
      expect(next.bowling[bowlers[0]!]?.runsConceded).toBe(runs);
      expect(next.legalBalls).toBe(1);
      expect(delivery.scoreRuns).toBe(runs);
      if (runs === 4) expect(next.batting[batters[0]!]?.fours).toBe(1);
      if (runs === 6) expect(next.batting[batters[0]!]?.sixes).toBe(1);
    },
  );

  it("rotates strike on odd runs but not a double", () => {
    const single = applyDelivery(first(), normal(1)).next;
    expect(single.strikerId).toBe(batters[1]);
    const double = applyDelivery(single, normal(2)).next;
    expect(double.strikerId).toBe(batters[1]);
  });

  it("scores wides and no-balls without using a legal delivery", () => {
    const wide = applyDelivery(first(), {
      batterRuns: 0,
      extraType: "wide",
      dismissal: null,
    });
    expect(wide.next.runs).toBe(1);
    expect(wide.next.extras).toBe(1);
    expect(wide.next.legalBalls).toBe(0);
    expect(wide.next.batting[batters[0]!]?.balls).toBe(0);
    const noBall = applyDelivery(wide.next, {
      batterRuns: 4,
      extraType: "no_ball",
      dismissal: null,
    });
    expect(noBall.next.runs).toBe(6);
    expect(noBall.next.extras).toBe(2);
    expect(noBall.next.batting[batters[0]!]?.runs).toBe(4);
    expect(noBall.next.batting[batters[0]!]?.balls).toBe(0);
    expect(noBall.next.bowling[bowlers[0]!]?.runsConceded).toBe(6);
    expect(noBall.next.freeHit).toBe(true);
    expect(noBall.delivery.ball).toBe(1);
  });

  it("carries a free hit across an illegal delivery and clears it on a legal ball", () => {
    const noBall = applyDelivery(first(), {
      batterRuns: 0,
      extraType: "no_ball",
      dismissal: null,
    }).next;
    const wide = applyDelivery(noBall, {
      batterRuns: 0,
      extraType: "wide",
      dismissal: null,
    }).next;
    expect(wide.freeHit).toBe(true);
    expect(() => applyDelivery(wide, wicket("bowled"))).toThrow();
    expect(applyDelivery(wide, normal(0)).next.freeHit).toBe(false);
  });

  it("ends an over after six legal balls, swaps ends and changes bowler", () => {
    let state = applyDelivery(first(), normal(1)).next;
    for (let index = 0; index < 4; index++)
      state = applyDelivery(state, normal(0)).next;
    const final = applyDelivery(state, normal(0));
    expect(final.delivery.overComplete).toBe(true);
    expect(final.delivery.ball).toBe(6);
    expect(final.next.legalBalls).toBe(6);
    expect(final.next.strikerId).toBe(batters[0]);
    expect(final.next.bowlerId).not.toBe(bowlers[0]);
    expect(formatOvers(final.next.legalBalls)).toBe("1.0");
  });

  it("replaces a dismissed striker and excludes run outs from bowler wickets", () => {
    const bowled = applyDelivery(first(), wicket("bowled"));
    expect(bowled.next.strikerId).toBe(batters[2]);
    expect(bowled.next.batting[batters[0]!]?.dismissed).toBe(true);
    expect(bowled.next.bowling[bowlers[0]!]?.wickets).toBe(1);
    const runOut = applyDelivery(bowled.next, wicket("run_out"));
    expect(runOut.next.strikerId).toBe(batters[3]);
    expect(runOut.next.bowling[bowlers[0]!]?.wickets).toBe(1);
  });

  it("finishes after ten wickets with no further delivery", () => {
    let state = first();
    for (let index = 0; index < 10; index++)
      state = applyDelivery(state, wicket("caught")).next;
    expect(state.wickets).toBe(10);
    expect(state.complete).toBe(true);
    expect(state.strikerId).toBeNull();
    expect(() => applyDelivery(state, normal(1))).toThrow();
    expect(
      new Set(
        Object.keys(state.batting).filter((id) => state.batting[id]!.dismissed),
      ).size,
    ).toBe(10);
  });

  it("finishes at 120 legal balls while every bowler stays within four overs", () => {
    let state = first();
    const overBowlers: string[] = [];
    for (let index = 0; index < 120; index++) {
      if (index % 6 === 0) overBowlers.push(state.bowlerId!);
      state = applyDelivery(state, normal(0)).next;
    }
    expect(state.complete).toBe(true);
    expect(state.legalBalls).toBe(120);
    expect(
      Math.max(...Object.values(state.bowling).map((line) => line.legalBalls)),
    ).toBeLessThanOrEqual(24);
    expect(
      overBowlers.every(
        (id, index) => index === 0 || id !== overBowlers[index - 1],
      ),
    ).toBe(true);
    expect(() => applyDelivery(state, normal(0))).toThrow();
  });

  it("calculates targets, chase wins, run wins and ties", () => {
    const chase = startInnings(2, batters, bowlers, 5);
    const achieved = applyDelivery(chase, normal(6)).next;
    expect(achieved.complete).toBe(true);
    expect(
      matchResult(4, achieved, { id: "a", name: "A" }, { id: "b", name: "B" }),
    ).toEqual({
      winnerTeamId: "b",
      result: "B won by 10 wickets",
    });
    const short = { runs: 3, wickets: 10, complete: true };
    expect(
      matchResult(4, short, { id: "a", name: "A" }, { id: "b", name: "B" }),
    ).toEqual({
      winnerTeamId: "a",
      result: "A won by 1 run",
    });
    expect(
      matchResult(
        4,
        { ...short, runs: 4 },
        { id: "a", name: "A" },
        { id: "b", name: "B" },
      ),
    ).toEqual({
      winnerTeamId: null,
      result: "Match tied",
    });
  });

  it("formats overs and rates from integer legal balls", () => {
    expect(formatOvers(14)).toBe("2.2");
    expect(formatOvers(59)).toBe("9.5");
    expect(formatOvers(60)).toBe("10.0");
    expect(perOverRate(95, 59)).toBeCloseTo((95 * 6) / 59);
    expect(perHundredRate(48, 32)).toBe(150);
    expect(perOverRate(0, 0)).toBeNull();
    expect(perHundredRate(0, 0)).toBeNull();
  });

  it("rejects impossible supported-rule combinations", () => {
    expect(() =>
      applyDelivery(first(), {
        batterRuns: 1,
        extraType: "wide",
        dismissal: null,
      }),
    ).toThrow();
    expect(() =>
      applyDelivery(first(), {
        batterRuns: 4,
        extraType: null,
        dismissal: "caught",
      }),
    ).toThrow();
  });
});

describe("seeded simulation invariants", () => {
  it("keeps score, wickets, bowling and active-player state valid across 40 innings", () => {
    const totals: number[] = [];
    for (let seed = 1; seed <= 40; seed++) {
      const random = seededRandom(seed);
      let state: InningsState = first();
      let deliveries = 0;
      while (!state.complete) {
        const outcome = chooseOutcome(
          state,
          { battingSkill: 76, bowlingSkill: 0, aggression: 70 },
          { battingSkill: 40, bowlingSkill: 76, aggression: 45 },
          random,
        );
        const result = applyDelivery(state, outcome);
        state = result.next;
        deliveries += 1;
        expect(state.runs).toBeGreaterThanOrEqual(0);
        expect(state.wickets).toBeLessThanOrEqual(10);
        expect(state.legalBalls).toBeLessThanOrEqual(120);
        if (!state.complete)
          expect(state.strikerId).not.toBe(state.nonStrikerId);
        expect(deliveries).toBeLessThan(200);
      }
      expect(state.runs).toBe(
        Object.values(state.batting).reduce((sum, line) => sum + line.runs, 0) +
          state.extras,
      );
      expect(
        Object.values(state.bowling).every((line) => line.legalBalls <= 24),
      ).toBe(true);
      totals.push(state.runs);
    }
    const average = totals.reduce((sum, runs) => sum + runs, 0) / totals.length;
    expect(average).toBeGreaterThan(80);
    expect(average).toBeLessThan(230);
  });
});
