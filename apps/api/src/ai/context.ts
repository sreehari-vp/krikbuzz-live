import { Prisma } from "@prisma/client";
import { displayOverNumber } from "@krikbuzz/shared";
import { MatchNotFound } from "../cricket/service.js";
import { formatOvers, perHundredRate, perOverRate } from "../cricket/rules.js";
import { publicDismissal, publicExtra } from "../cricket/serialize.js";
import { db } from "../lib/db.js";

export interface MatchFact {
  id: string;
  label: string;
  value: string;
}

export interface GroundedMatchContext {
  matchId: string;
  homeTeam: string;
  awayTeam: string;
  venue: string;
  cycle: number;
  innings: number;
  asOfSeq: number;
  status: "live" | "completed";
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  wicketsRemaining: number;
  legalBalls: number;
  overs: string;
  currentRunRate: number | null;
  target: number | null;
  runsRemaining: number | null;
  legalBallsRemaining: number;
  requiredRunRate: number | null;
  freeHit: boolean;
  partnership: { runs: number; balls: number };
  result: string | null;
  lastResult: string | null;
  firstInningsSummary: {
    team: string;
    runs: number;
    wickets: number;
    overs: string;
  } | null;
  striker: {
    name: string;
    runs: number;
    balls: number;
    strikeRate: number | null;
  } | null;
  nonStriker: {
    name: string;
    runs: number;
    balls: number;
    strikeRate: number | null;
  } | null;
  currentBowler: {
    name: string;
    overs: string;
    runsConceded: number;
    wickets: number;
    economy: number | null;
  } | null;
  topScorer: {
    name: string;
    runs: number;
    balls: number;
    fours: number;
    sixes: number;
    strikeRate: number | null;
  } | null;
  topWicketTaker: {
    name: string;
    wickets: number;
    runsConceded: number;
    overs: string;
    economy: number | null;
  } | null;
  boundaryLeader: {
    name: string;
    fours: number;
    sixes: number;
    total: number;
  } | null;
  lastOverSummary: string | null;
  recentDeliveries: string[];
  facts: Record<string, MatchFact>;
}

/**
 * Builds a consistent RepeatableRead snapshot of authoritative match data using
 * the cricket engine's exact legal-ball arithmetic. Never reads emails, tokens,
 * or private user records.
 */
export async function buildGroundedMatchContext(
  matchId: string,
): Promise<GroundedMatchContext> {
  return db.$transaction(
    async (tx) => {
      const match = await tx.match.findUnique({
        where: { id: matchId },
        include: {
          homeTeam: true,
          awayTeam: true,
          cycles: {
            orderBy: { number: "desc" },
            take: 2,
            include: {
              innings: {
                orderBy: { number: "asc" },
                include: {
                  battingStats: { include: { player: true } },
                  bowlingStats: { include: { player: true } },
                },
              },
            },
          },
        },
      });
      if (!match) throw new MatchNotFound();

      const currentCycle = match.cycles.find(
        (c) => c.number === match.currentCycleNumber,
      );
      if (!currentCycle) throw new Error("Current match cycle is missing.");
      const previousCycle = match.cycles.find(
        (c) => c.number < match.currentCycleNumber,
      );
      const current = currentCycle.innings.find(
        (i) => i.number === match.currentInningsNumber,
      );
      if (!current) throw new Error("Current match innings is missing.");

      const firstInnings = currentCycle.innings.find((i) => i.number === 1);
      const teamName = (id: string) =>
        id === match.homeTeamId ? match.homeTeam.name : match.awayTeam.name;

      const recentBalls = await tx.ball.findMany({
        where: { inningsId: current.id },
        orderBy: { seq: "desc" },
        take: 18,
        include: {
          batter: { select: { name: true } },
          bowler: { select: { name: true } },
        },
      });
      const chronological = recentBalls.reverse();

      const runsRemaining =
        current.target === null
          ? null
          : Math.max(0, current.target - current.runs);
      const legalBallsRemaining = Math.max(0, 120 - current.legalBalls);
      const crr = perOverRate(current.runs, current.legalBalls);
      const rrr =
        runsRemaining === null
          ? null
          : perOverRate(runsRemaining, legalBallsRemaining);
      const overs = formatOvers(current.legalBalls);
      const wicketsRemaining = Math.max(0, 10 - current.wickets);

      const battingRows = current.battingStats.filter(
        (s) =>
          s.player.battingOrder <= current.nextBatterIndex ||
          s.balls > 0 ||
          s.runs > 0,
      );
      const bowlingRows = current.bowlingStats.filter(
        (s) => s.legalBalls > 0 || s.playerId === current.bowlerId,
      );

      const batterLine = (playerId: string | null) => {
        if (!playerId) return null;
        const row = current.battingStats.find((s) => s.playerId === playerId);
        if (!row) return null;
        return {
          name: row.player.name,
          runs: row.runs,
          balls: row.balls,
          strikeRate: perHundredRate(row.runs, row.balls),
        };
      };

      const striker = batterLine(current.strikerId);
      const nonStriker = batterLine(current.nonStrikerId);
      const currentBowlerRow = current.bowlerId
        ? current.bowlingStats.find((s) => s.playerId === current.bowlerId)
        : null;
      const currentBowler = currentBowlerRow
        ? {
            name: currentBowlerRow.player.name,
            overs: formatOvers(currentBowlerRow.legalBalls),
            runsConceded: currentBowlerRow.runsConceded,
            wickets: currentBowlerRow.wickets,
            economy: perOverRate(
              currentBowlerRow.runsConceded,
              currentBowlerRow.legalBalls,
            ),
          }
        : null;

      const sortedScorers = [...battingRows].sort(
        (a, b) => b.runs - a.runs || a.balls - b.balls,
      );
      const topScorerRow = sortedScorers[0] ?? null;
      const topScorer = topScorerRow
        ? {
            name: topScorerRow.player.name,
            runs: topScorerRow.runs,
            balls: topScorerRow.balls,
            fours: topScorerRow.fours,
            sixes: topScorerRow.sixes,
            strikeRate: perHundredRate(topScorerRow.runs, topScorerRow.balls),
          }
        : null;

      const sortedBowlers = [...bowlingRows].sort(
        (a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded,
      );
      const topBowlerRow =
        sortedBowlers.find((b) => b.wickets > 0) ?? sortedBowlers[0] ?? null;
      const topWicketTaker = topBowlerRow
        ? {
            name: topBowlerRow.player.name,
            wickets: topBowlerRow.wickets,
            runsConceded: topBowlerRow.runsConceded,
            overs: formatOvers(topBowlerRow.legalBalls),
            economy: perOverRate(
              topBowlerRow.runsConceded,
              topBowlerRow.legalBalls,
            ),
          }
        : null;

      const sortedBoundaries = [...battingRows]
        .map((s) => ({
          name: s.player.name,
          fours: s.fours,
          sixes: s.sixes,
          total: s.fours + s.sixes,
        }))
        .sort((a, b) => b.total - a.total || b.sixes - a.sixes);
      const boundaryLeader =
        sortedBoundaries[0] && sortedBoundaries[0].total > 0
          ? sortedBoundaries[0]
          : null;

      const firstInningsSummary =
        current.number === 2 && firstInnings
          ? {
              team: teamName(firstInnings.battingTeamId),
              runs: firstInnings.runs,
              wickets: firstInnings.wickets,
              overs: formatOvers(firstInnings.legalBalls),
            }
          : null;

      const lastBall = chronological.at(-1);
      let lastOverSummary: string | null = null;
      if (lastBall) {
        const lastOverIndex =
          lastBall.legal && lastBall.legalBallsAfter % 6 === 0
            ? lastBall.over
            : Math.max(0, lastBall.over);
        const overBalls = await tx.ball.findMany({
          where: { inningsId: current.id, over: lastOverIndex },
          orderBy: { seq: "asc" },
        });
        const overRuns = overBalls.reduce((sum, b) => sum + b.runs, 0);
        const overWickets = overBalls.filter((b) => b.wicket).length;
        lastOverSummary = `Over ${displayOverNumber(lastOverIndex)}: ${overRuns} run${overRuns === 1 ? "" : "s"}, ${overWickets} wicket${overWickets === 1 ? "" : "s"} (${overBalls.length} deliveries)`;
      }

      const recentDeliveries = chronological.slice(-12).map((b) => {
        const extra = publicExtra(b.extraType);
        const dismissal = publicDismissal(b.dismissalType);
        const outcome = b.wicket
          ? `WICKET (${dismissal?.replace("_", " ") ?? "out"})`
          : extra === "wide"
            ? `wide (+${b.runs})`
            : extra === "no_ball"
              ? `no ball (+${b.runs})`
              : `${b.runs} run${b.runs === 1 ? "" : "s"}`;
        return `Seq ${b.seq} (${b.over}.${b.ball}): ${b.batter.name} vs ${b.bowler.name} — ${outcome}; score ${b.scoreRuns}/${b.scoreWickets} (${formatOvers(b.legalBallsAfter)})`;
      });

      const battingTeam = teamName(current.battingTeamId);
      const bowlingTeam = teamName(current.bowlingTeamId);

      const facts: Record<string, MatchFact> = {
        match: {
          id: "match",
          label: "Fixture",
          value: `${match.homeTeam.name} vs ${match.awayTeam.name} at ${match.venue} (Cycle ${match.currentCycleNumber}, Innings ${current.number})`,
        },
        score: {
          id: "score",
          label: "Current score",
          value: `${battingTeam} ${current.runs}/${current.wickets} in ${overs} overs`,
        },
        wickets_remaining: {
          id: "wickets_remaining",
          label: "Wickets remaining",
          value: `${wicketsRemaining}`,
        },
        crr: {
          id: "crr",
          label: "Current run rate",
          value: crr === null ? "N/A (0 legal balls)" : crr.toFixed(2),
        },
        balls_remaining: {
          id: "balls_remaining",
          label: "Legal balls remaining",
          value: `${legalBallsRemaining}`,
        },
        partnership: {
          id: "partnership",
          label: "Current partnership",
          value: `${current.partnershipRuns} runs (${current.partnershipBalls} balls)`,
        },
      };
      if (current.target !== null) {
        facts.target = {
          id: "target",
          label: "Target",
          value: `${current.target}`,
        };
        facts.runs_remaining = {
          id: "runs_remaining",
          label: "Runs needed",
          value: `${runsRemaining}`,
        };
        facts.rrr = {
          id: "rrr",
          label: "Required run rate",
          value: rrr === null ? "N/A (0 balls remaining)" : rrr.toFixed(2),
        };
      }
      if (striker) {
        facts.striker = {
          id: "striker",
          label: "Striker",
          value: `${striker.name} ${striker.runs} (${striker.balls})`,
        };
      }
      if (nonStriker) {
        facts.non_striker = {
          id: "non_striker",
          label: "Non-striker",
          value: `${nonStriker.name} ${nonStriker.runs} (${nonStriker.balls})`,
        };
      }
      if (currentBowler) {
        facts.bowler = {
          id: "bowler",
          label: "Current bowler",
          value: `${currentBowler.name} ${currentBowler.wickets}/${currentBowler.runsConceded} (${currentBowler.overs})`,
        };
      }
      if (topScorer) {
        facts.top_scorer = {
          id: "top_scorer",
          label: "Top scorer",
          value: `${topScorer.name} ${topScorer.runs} (${topScorer.balls} balls, ${topScorer.fours} fours, ${topScorer.sixes} sixes)`,
        };
      }
      if (topWicketTaker) {
        facts.top_wicket_taker = {
          id: "top_wicket_taker",
          label: "Leading wicket-taker",
          value: `${topWicketTaker.name} ${topWicketTaker.wickets} wicket${topWicketTaker.wickets === 1 ? "" : "s"} for ${topWicketTaker.runsConceded} (${topWicketTaker.overs} overs)`,
        };
      }
      if (boundaryLeader) {
        facts.boundary_leader = {
          id: "boundary_leader",
          label: "Most boundaries",
          value: `${boundaryLeader.name} (${boundaryLeader.total}: ${boundaryLeader.fours} fours, ${boundaryLeader.sixes} sixes)`,
        };
      }
      if (firstInningsSummary) {
        facts.first_innings_score = {
          id: "first_innings_score",
          label: "First innings total",
          value: `${firstInningsSummary.team} ${firstInningsSummary.runs}/${firstInningsSummary.wickets} (${firstInningsSummary.overs})`,
        };
      }
      if (lastOverSummary) {
        facts.last_over = {
          id: "last_over",
          label: "Last over",
          value: lastOverSummary,
        };
      }
      if (currentCycle.result) {
        facts.match_result = {
          id: "match_result",
          label: "Match result",
          value: currentCycle.result,
        };
      }
      if (previousCycle?.result) {
        facts.last_result = {
          id: "last_result",
          label: "Previous match result",
          value: previousCycle.result,
        };
      }

      return {
        matchId,
        homeTeam: match.homeTeam.name,
        awayTeam: match.awayTeam.name,
        venue: match.venue,
        cycle: match.currentCycleNumber,
        innings: current.number,
        asOfSeq: match.latestSeq,
        status: currentCycle.result ? "completed" : "live",
        battingTeam,
        bowlingTeam,
        runs: current.runs,
        wickets: current.wickets,
        wicketsRemaining,
        legalBalls: current.legalBalls,
        overs,
        currentRunRate: crr,
        target: current.target,
        runsRemaining,
        legalBallsRemaining,
        requiredRunRate: rrr,
        freeHit: current.freeHit,
        partnership: {
          runs: current.partnershipRuns,
          balls: current.partnershipBalls,
        },
        result: currentCycle.result,
        lastResult: previousCycle?.result ?? null,
        firstInningsSummary,
        striker,
        nonStriker,
        currentBowler,
        topScorer,
        topWicketTaker,
        boundaryLeader,
        lastOverSummary,
        recentDeliveries,
        facts,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
