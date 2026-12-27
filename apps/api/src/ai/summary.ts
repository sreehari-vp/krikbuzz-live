import {
  AiContentSource as StoredSource,
  AiGenerationStatus as StoredStatus,
} from "@prisma/client";
import { z } from "zod";
import {
  displayOverNumber,
  type AiContentSource,
  type InningsSummaryRecord,
} from "@krikbuzz/shared";
import { publishInningsSummary } from "../cricket/events.js";
import { formatOvers, perHundredRate, perOverRate } from "../cricket/rules.js";
import { scoreSnapshot } from "../cricket/serialize.js";
import { MatchNotFound } from "../cricket/service.js";
import { db } from "../lib/db.js";
import type { RedisAiCoordinator } from "../lib/distributedRateLimit.js";
import type { GeminiClient } from "./gemini.js";
import type { AiQuotaManager } from "./quota.js";

export const SUMMARY_PROMPT_VERSION = "sum-v1";

const summaryOutputSchema = z.strictObject({
  overview: z.string().trim().min(1).max(600),
  highlights: z.array(z.string().trim().min(1).max(200)).min(1).max(3),
});

export interface SummaryAiProvider {
  summarize(input: {
    team: string;
    scoreText: string;
    inningsNumber: number;
    result: string | null;
    factualHighlights: string[];
  }): Promise<{
    overview: string;
    highlights: string[];
    model: string;
    tokens?: number;
    latencyMs?: number;
  }>;
}

const SUMMARY_SYSTEM_INSTRUCTION = [
  "You are a factual cricket innings summarizer.",
  "Rewrite the provided verified innings facts into a crisp 1-2 sentence overview and preserve the EXACT number of highlights provided (max 3).",
  "Do NOT invent any player, wicket, turning point, weather, or number absent from the supplied JSON.",
  'Respond ONLY with JSON: {"overview": string, "highlights": string[]}.',
].join(" ");

export class GeminiSummaryProvider implements SummaryAiProvider {
  constructor(
    private readonly client: GeminiClient,
    private readonly model: string,
    private readonly timeoutMs: number,
  ) {}

  async summarize(input: {
    team: string;
    scoreText: string;
    inningsNumber: number;
    result: string | null;
    factualHighlights: string[];
  }) {
    const res = await this.client.generateWithUsage({
      systemInstruction: SUMMARY_SYSTEM_INSTRUCTION,
      userContent: JSON.stringify(input),
      responseMimeType: "application/json",
      maxOutputTokens: 320,
      modelOverride: this.model,
      timeoutMsOverride: this.timeoutMs,
    });
    const parsedJson: unknown = JSON.parse(res.text);
    const parsed = summaryOutputSchema.safeParse(parsedJson);
    if (
      !parsed.success ||
      parsed.data.highlights.length !== input.factualHighlights.length
    ) {
      throw new Error("Invalid innings summary output.");
    }
    return {
      ...parsed.data,
      model: res.model,
      tokens: res.usage.totalTokens,
      latencyMs: res.latencyMs,
    };
  }
}

function publicSource(source: StoredSource): AiContentSource {
  if (source === StoredSource.AI) return "ai";
  if (source === StoredSource.FACTUAL) return "factual";
  return "pending";
}

export class InningsSummaryService {
  constructor(
    private readonly provider: SummaryAiProvider | null,
    private readonly quota: AiQuotaManager,
    private readonly enabled = true,
    private readonly coordinator: RedisAiCoordinator | null = null,
  ) {}

  async generateForCompletedInnings(
    matchId: string,
    cycleNumber: number,
    inningsNumber: number,
    options: { allowAi?: boolean } = {},
  ): Promise<InningsSummaryRecord> {
    const match = await db.match.findUnique({ where: { id: matchId } });
    if (!match) throw new MatchNotFound();

    const cycle = await db.matchCycle.findUnique({
      where: { matchId_number: { matchId, number: cycleNumber } },
    });
    if (!cycle) throw new MatchNotFound();

    const innings = await db.innings.findUnique({
      where: {
        cycleId_number: { cycleId: cycle.id, number: inningsNumber },
      },
      include: {
        battingTeam: true,
        bowlingTeam: true,
        battingStats: { include: { player: true } },
        bowlingStats: { include: { player: true } },
        summaries: {
          where: { promptVersion: SUMMARY_PROMPT_VERSION },
          take: 1,
        },
      },
    });
    if (!innings) throw new MatchNotFound();

    const existing = innings.summaries[0];
    if (existing && existing.status === StoredStatus.READY) {
      return {
        id: existing.id,
        matchId,
        cycle: cycleNumber,
        innings: inningsNumber,
        battingTeamName: innings.battingTeam.name,
        score: scoreSnapshot(innings.runs, innings.wickets, innings.legalBalls),
        status: "ready",
        source: publicSource(existing.source),
        overview: existing.overview,
        highlights: existing.highlights,
        limitation: existing.limitation,
        model: existing.model,
        generatedAt: existing.generatedAt?.toISOString() ?? null,
      };
    }

    const balls = await db.ball.findMany({
      where: { inningsId: innings.id },
      orderBy: { seq: "asc" },
    });
    const overTotals = new Map<number, number>();
    for (const ball of balls) {
      overTotals.set(ball.over, (overTotals.get(ball.over) ?? 0) + ball.runs);
    }
    let bestOver: { over: number; runs: number } | null = null;
    for (const [over, runs] of overTotals) {
      if (!bestOver || runs > bestOver.runs) bestOver = { over, runs };
    }

    const topBatter = [...innings.battingStats]
      .filter((s) => s.balls > 0 || s.runs > 0)
      .sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
    const topBowler = [...innings.bowlingStats]
      .filter((s) => s.legalBalls > 0)
      .sort(
        (a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded,
      )[0];

    const totalFours = innings.battingStats.reduce((s, b) => s + b.fours, 0);
    const totalSixes = innings.battingStats.reduce((s, b) => s + b.sixes, 0);

    const factualHighlights: string[] = [];
    if (topBatter) {
      const sr = perHundredRate(topBatter.runs, topBatter.balls);
      factualHighlights.push(
        `Top scorer: ${topBatter.player.name} scored ${topBatter.runs} off ${topBatter.balls} balls${sr !== null ? ` (SR ${sr.toFixed(1)})` : ""}.`,
      );
    }
    if (topBowler) {
      const econ = perOverRate(topBowler.runsConceded, topBowler.legalBalls);
      factualHighlights.push(
        `Leading bowler: ${topBowler.player.name} took ${topBowler.wickets}/${topBowler.runsConceded} in ${formatOvers(topBowler.legalBalls)} overs${econ !== null ? ` (Econ ${econ.toFixed(2)})` : ""}.`,
      );
    }
    if (bestOver && bestOver.runs > 0) {
      factualHighlights.push(
        `Highest-scoring over: Over ${displayOverNumber(bestOver.over)} yielded ${bestOver.runs} runs (${totalFours} fours, ${totalSixes} sixes in innings).`,
      );
    } else if (totalFours + totalSixes > 0) {
      factualHighlights.push(
        `Boundary tally: ${totalFours} fours and ${totalSixes} sixes recorded.`,
      );
    } else if (cycle.result && inningsNumber === 2) {
      factualHighlights.push(`Final result: ${cycle.result}.`);
    }

    const limitation =
      factualHighlights.length < 3
        ? "Insufficient recorded match events to produce three distinct highlights."
        : null;

    const scoreText = `${innings.runs}/${innings.wickets} in ${formatOvers(innings.legalBalls)} overs`;
    const factualOverview = `${innings.battingTeam.name} posted ${scoreText}${innings.target ? ` chasing ${innings.target}` : ""}${cycle.result && inningsNumber === 2 ? ` — ${cycle.result}` : ""}.`;

    let overview = factualOverview;
    let highlights = factualHighlights.slice(0, 3);
    let source: StoredSource = StoredSource.FACTUAL;
    let status: StoredStatus = StoredStatus.FALLBACK;
    let model: string | null = null;

    const tryAi =
      innings.complete &&
      this.enabled &&
      options.allowAi !== false &&
      this.provider !== null &&
      highlights.length > 0 &&
      (!this.coordinator ||
        (await this.coordinator.claimJob(
          `sum:${matchId}:${cycleNumber}:${inningsNumber}:${SUMMARY_PROMPT_VERSION}`,
          120_000,
        )));

    if (tryAi) {
      try {
        const ai = await this.quota.run("summary", async () => {
          const out = await this.provider!.summarize({
            team: innings.battingTeam.name,
            scoreText,
            inningsNumber,
            result: inningsNumber === 2 ? cycle.result : null,
            factualHighlights: highlights,
          });
          return {
            result: out,
            ...(out.tokens !== undefined ? { tokens: out.tokens } : {}),
            ...(out.latencyMs !== undefined
              ? { latencyMs: out.latencyMs }
              : {}),
          };
        });
        overview = ai.overview;
        highlights = ai.highlights;
        source = StoredSource.AI;
        status = StoredStatus.READY;
        model = ai.model;
      } catch {
        // Retain deterministic factual summary when quota is exhausted or AI fails.
      }
    }

    const now = new Date();
    const saved = await db.inningsSummary.upsert({
      where: {
        inningsId_promptVersion: {
          inningsId: innings.id,
          promptVersion: SUMMARY_PROMPT_VERSION,
        },
      },
      create: {
        matchId,
        cycleId: cycle.id,
        inningsId: innings.id,
        cycle: cycleNumber,
        inningsNumber,
        overview,
        highlights,
        limitation,
        source,
        status,
        model,
        promptVersion: SUMMARY_PROMPT_VERSION,
        generatedAt: now,
      },
      update: {
        // Never overwrite an already-persisted AI summary with fallback content.
        ...(source === StoredSource.AI
          ? {
              overview,
              highlights,
              limitation,
              source,
              status,
              model,
              generatedAt: now,
            }
          : {}),
      },
    });

    this.quota.recordSummary(source === StoredSource.AI ? "ai" : "factual");

    const record: InningsSummaryRecord = {
      id: saved.id,
      matchId,
      cycle: cycleNumber,
      innings: inningsNumber,
      battingTeamName: innings.battingTeam.name,
      score: scoreSnapshot(innings.runs, innings.wickets, innings.legalBalls),
      status: saved.status === StoredStatus.READY ? "ready" : "fallback",
      source: publicSource(saved.source),
      overview: saved.overview,
      highlights: saved.highlights,
      limitation: saved.limitation,
      model: saved.model,
      generatedAt: saved.generatedAt?.toISOString() ?? null,
    };

    if (innings.complete) {
      publishInningsSummary({ type: "summary", matchId, summary: record });
    }
    return record;
  }
}
