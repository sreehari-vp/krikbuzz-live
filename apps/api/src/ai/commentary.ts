import {
  AiContentSource as StoredSource,
  AiGenerationStatus as StoredStatus,
} from "@prisma/client";
import { z } from "zod";
import type {
  AiContentSource,
  BallCommentaryRecord,
  BallEvent,
  CommentaryHistoryResponse,
} from "@krikbuzz/shared";
import { publishCommentaryUpdated } from "../cricket/events.js";
import { formatOvers } from "../cricket/rules.js";
import { publicDismissal, publicExtra } from "../cricket/serialize.js";
import { MatchNotFound } from "../cricket/service.js";
import { db } from "../lib/db.js";
import type { RedisAiCoordinator } from "../lib/distributedRateLimit.js";
import type { GeminiClient } from "./gemini.js";
import type { AiQuotaManager } from "./quota.js";

export const COMMENTARY_PROMPT_VERSION = "comm-v2";

const batchOutputSchema = z.array(
  z.strictObject({
    ballId: z.string().min(1),
    text: z.string().trim().min(1).max(400),
  }),
);

export interface CommentaryInputBall {
  ballId: string;
  matchId: string;
  cycle: number;
  innings: number;
  seq: number;
  over: number;
  ball: number;
  batterName: string;
  bowlerName: string;
  batterRuns: number;
  extras: number;
  extraType: "wide" | "no_ball" | null;
  runs: number;
  wicket: boolean;
  dismissal: "bowled" | "caught" | "lbw" | "run_out" | null;
  freeHit: boolean;
  scoreRuns: number;
  scoreWickets: number;
  legalBallsAfter: number;
}

export interface CommentaryAiProvider {
  generateBatch(balls: CommentaryInputBall[]): Promise<{
    entries: Array<{ ballId: string; text: string }>;
    model: string;
    tokens?: number;
    latencyMs?: number;
  }>;
}

const COMMENTARY_SYSTEM_INSTRUCTION = [
  "Concise factual cricket commentator.",
  "Input lines: ballId|ov.b|batter|bowler|runs|batRuns|ext:type|W:dismissal|FH|score.",
  "Write 1 crisp factual sentence (max 20 words) per line using ONLY given facts. No invented shot, speed, field, or crowd details.",
  'Output JSON array: [{"ballId":"<exact>","text":"<sentence>"}].',
].join(" ");

export class GeminiCommentaryProvider implements CommentaryAiProvider {
  constructor(
    private readonly client: GeminiClient,
    private readonly model: string,
    private readonly timeoutMs: number,
  ) {}

  async generateBatch(balls: CommentaryInputBall[]) {
    // Compact pipe-delimited rows save ~40% input tokens compared to repeated JSON keys.
    const compact = balls
      .map(
        (b) =>
          `${b.ballId}|${b.over}.${b.ball}|${b.batterName}|${b.bowlerName}|${b.runs}|${b.batterRuns}|${b.extras}:${b.extraType ?? "-"}|${b.wicket ? `W:${b.dismissal ?? "out"}` : "-"}|${b.freeHit ? "FH" : "-"}|${b.scoreRuns}/${b.scoreWickets}(${formatOvers(b.legalBallsAfter)})`,
      )
      .join("\n");
    const res = await this.client.generateWithUsage({
      systemInstruction: COMMENTARY_SYSTEM_INSTRUCTION,
      userContent: compact,
      responseMimeType: "application/json",
      maxOutputTokens: Math.min(900, 96 * balls.length),
      modelOverride: this.model,
      timeoutMsOverride: this.timeoutMs,
    });
    const parsedJson: unknown = JSON.parse(res.text);
    const parsed = batchOutputSchema.safeParse(parsedJson);
    if (!parsed.success) {
      throw new Error("Invalid commentary batch output.");
    }
    return {
      entries: parsed.data,
      model: res.model,
      tokens: res.usage.totalTokens,
      latencyMs: res.latencyMs,
    };
  }
}

export function buildFactualCommentary(ball: CommentaryInputBall): string {
  const delivery = `${ball.over}.${ball.ball}`;
  const score = `${ball.scoreRuns}/${ball.scoreWickets} (${formatOvers(ball.legalBallsAfter)})`;
  const freeHitTag = ball.freeHit ? " [Free Hit]" : "";
  if (ball.wicket) {
    const dismissal = ball.dismissal
      ? ` (${ball.dismissal.replace("_", " ")})`
      : "";
    return `${delivery}${freeHitTag} · ${ball.batterName} facing ${ball.bowlerName} — WICKET${dismissal}! Score ${score}.`;
  }
  if (ball.extraType === "wide") {
    return `${delivery}${freeHitTag} · ${ball.bowlerName} to ${ball.batterName} — Wide, ${ball.runs} run${ball.runs === 1 ? "" : "s"}. Score ${score}.`;
  }
  if (ball.extraType === "no_ball") {
    return `${delivery}${freeHitTag} · ${ball.bowlerName} to ${ball.batterName} — No ball, ${ball.runs} run${ball.runs === 1 ? "" : "s"}. Score ${score}.`;
  }
  if (ball.runs === 4 || ball.runs === 6) {
    return `${delivery}${freeHitTag} · ${ball.batterName} scores ${ball.runs} off ${ball.bowlerName}! Score ${score}.`;
  }
  return `${delivery}${freeHitTag} · ${ball.batterName} vs ${ball.bowlerName} — ${ball.runs} run${ball.runs === 1 ? "" : "s"}. Score ${score}.`;
}

function publicSource(source: StoredSource): AiContentSource {
  if (source === StoredSource.AI) return "ai";
  if (source === StoredSource.FACTUAL) return "factual";
  return "pending";
}

export function mapCommentaryBatchOutput(
  expectedBalls: CommentaryInputBall[],
  entries: Array<{ ballId: string; text: string }>,
): Map<string, string> {
  const allowed = new Set(expectedBalls.map((b) => b.ballId));
  const seen = new Set<string>();
  const result = new Map<string, string>();
  for (const entry of entries) {
    if (!allowed.has(entry.ballId) || seen.has(entry.ballId)) {
      continue;
    }
    seen.add(entry.ballId);
    result.set(entry.ballId, entry.text.trim());
  }
  return result;
}

export interface CommentaryWorkerOptions {
  enabled: boolean;
  batchSize: number;
  batchWaitMs: number;
  queueMax: number;
}

/**
 * Asynchronous batched post-commit commentary worker. Never blocks the cricket
 * simulator or holds match advisory locks. Falls back cleanly to factual
 * commentary when queue is full, AI is disabled, or free-tier quota is reached.
 */
export class CommentaryWorker {
  private readonly queue: BallEvent[] = [];
  private readonly queuedSeqs = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private processing = false;
  private stopped = false;

  constructor(
    private readonly provider: CommentaryAiProvider | null,
    private readonly quota: AiQuotaManager,
    private readonly options: CommentaryWorkerOptions,
    private readonly coordinator: RedisAiCoordinator | null = null,
  ) {}

  enqueue(event: BallEvent): void {
    if (this.stopped || !this.options.enabled || !this.provider) return;
    const key = `${event.matchId}:${event.seq}`;
    if (this.queuedSeqs.has(key)) return;
    if (this.queue.length >= this.options.queueMax) {
      this.quota.recordCommentary("factual");
      return;
    }
    this.queuedSeqs.add(key);
    this.queue.push(event);
    this.quota.setCommentaryQueueDepth(this.queue.length);

    if (this.queue.length >= this.options.batchSize) {
      void this.flush();
    } else if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.flush();
      }, this.options.batchWaitMs);
      this.timer.unref?.();
    }
  }

  async flush(): Promise<void> {
    if (this.processing || this.queue.length === 0 || !this.provider) return;
    this.processing = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    const batchEvents = this.queue.splice(0, this.options.batchSize);
    for (const ev of batchEvents) {
      this.queuedSeqs.delete(`${ev.matchId}:${ev.seq}`);
    }
    this.quota.setCommentaryQueueDepth(this.queue.length);

    try {
      await this.processEvents(batchEvents);
    } catch {
      // Never throw into the cricket event emitter.
    } finally {
      this.processing = false;
      if (!this.stopped && this.queue.length > 0) {
        if (this.queue.length >= this.options.batchSize) {
          void this.flush();
        } else {
          this.timer = setTimeout(() => {
            this.timer = null;
            void this.flush();
          }, this.options.batchWaitMs);
          this.timer.unref?.();
        }
      }
    }
  }

  async processEvents(events: BallEvent[]): Promise<number> {
    if (events.length === 0 || !this.provider) return 0;

    const dbBalls = await db.ball.findMany({
      where: {
        OR: events.map((ev) => ({ matchId: ev.matchId, seq: ev.seq })),
      },
      include: {
        batter: { select: { name: true } },
        bowler: { select: { name: true } },
        cycle: { select: { number: true } },
        innings: { select: { number: true } },
        commentaries: {
          where: { promptVersion: COMMENTARY_PROMPT_VERSION },
          select: { id: true, status: true },
        },
      },
    });

    const candidateInputs: CommentaryInputBall[] = dbBalls
      .filter(
        (b) => !b.commentaries.some((c) => c.status === StoredStatus.READY),
      )
      .sort((a, b) => a.seq - b.seq)
      .map((b) => ({
        ballId: b.id,
        matchId: b.matchId,
        cycle: b.cycle.number,
        innings: b.innings.number,
        seq: b.seq,
        over: b.over,
        ball: b.ball,
        batterName: b.batter.name,
        bowlerName: b.bowler.name,
        batterRuns: b.batterRuns,
        extras: b.extras,
        extraType: publicExtra(b.extraType),
        runs: b.runs,
        wicket: b.wicket,
        dismissal: publicDismissal(b.dismissalType),
        freeHit: b.freeHit,
        scoreRuns: b.scoreRuns,
        scoreWickets: b.scoreWickets,
        legalBallsAfter: b.legalBallsAfter,
      }));

    if (candidateInputs.length === 0) return 0;

    // Cross-instance atomic job claim prevents duplicate Gemini spend before persistence.
    let pendingInputs = candidateInputs;
    if (this.coordinator) {
      const claimed: CommentaryInputBall[] = [];
      for (const ball of candidateInputs) {
        const ok = await this.coordinator.claimJob(
          `comm:${ball.matchId}:${ball.seq}:${COMMENTARY_PROMPT_VERSION}`,
          120_000,
        );
        if (ok) claimed.push(ball);
      }
      pendingInputs = claimed;
      if (pendingInputs.length === 0) return 0;
    }

    let aiMap = new Map<string, string>();
    let usedModel: string | null = null;
    try {
      const generated = await this.quota.run("commentary", async () => {
        const res = await this.provider!.generateBatch(pendingInputs);
        return {
          result: res,
          ...(res.tokens !== undefined ? { tokens: res.tokens } : {}),
          ...(res.latencyMs !== undefined ? { latencyMs: res.latencyMs } : {}),
        };
      });
      usedModel = generated.model;
      aiMap = mapCommentaryBatchOutput(pendingInputs, generated.entries);
    } catch {
      // Keep factual fallback for every delivery in this batch.
    }

    let persistedCount = 0;
    const now = new Date();
    for (const ball of pendingInputs) {
      const aiText = aiMap.get(ball.ballId);
      const isAi = Boolean(aiText);
      const text = aiText ?? buildFactualCommentary(ball);
      const source = isAi ? StoredSource.AI : StoredSource.FACTUAL;
      const status = isAi ? StoredStatus.READY : StoredStatus.FALLBACK;

      const saved = await db.ballCommentary.upsert({
        where: {
          ballId_promptVersion: {
            ballId: ball.ballId,
            promptVersion: COMMENTARY_PROMPT_VERSION,
          },
        },
        create: {
          ballId: ball.ballId,
          matchId: ball.matchId,
          cycle: ball.cycle,
          innings: ball.innings,
          ballSeq: ball.seq,
          text,
          source,
          status,
          model: isAi ? usedModel : null,
          promptVersion: COMMENTARY_PROMPT_VERSION,
          generatedAt: now,
        },
        update: {
          // Never downgrade an already-persisted AI commentary entry.
          ...(isAi
            ? {
                text,
                source,
                status,
                model: usedModel,
                generatedAt: now,
              }
            : {}),
        },
      });
      persistedCount++;
      this.quota.recordCommentary(isAi ? "ai" : "factual");

      if (isAi) {
        const record: BallCommentaryRecord = {
          id: saved.id,
          matchId: ball.matchId,
          cycle: ball.cycle,
          innings: ball.innings,
          ballSeq: ball.seq,
          over: ball.over,
          ball: ball.ball,
          runs: ball.runs,
          wicket: ball.wicket,
          extraType: ball.extraType,
          text: saved.text,
          source: publicSource(saved.source),
          model: saved.model,
          generatedAt: saved.generatedAt?.toISOString() ?? null,
        };
        publishCommentaryUpdated({
          type: "commentary",
          matchId: ball.matchId,
          ballSeq: ball.seq,
          commentary: record,
        });
      }
    }
    return persistedCount;
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.queue.length = 0;
    this.queuedSeqs.clear();
    this.quota.setCommentaryQueueDepth(0);
  }
}

export async function getCommentaryHistory(
  matchId: string,
  options: { limit?: number; before?: number } = {},
): Promise<CommentaryHistoryResponse> {
  const limit = options.limit ?? 30;
  const match = await db.match.findUnique({
    where: { id: matchId },
    select: { id: true, latestSeq: true },
  });
  if (!match) throw new MatchNotFound();

  const balls = await db.ball.findMany({
    where: {
      matchId,
      ...(options.before !== undefined ? { seq: { lt: options.before } } : {}),
    },
    orderBy: { seq: "desc" },
    take: limit + 1,
    include: {
      batter: { select: { name: true } },
      bowler: { select: { name: true } },
      cycle: { select: { number: true } },
      innings: { select: { number: true } },
      commentaries: {
        where: { promptVersion: COMMENTARY_PROMPT_VERSION },
        take: 1,
      },
    },
  });

  const hasMore = balls.length > limit;
  const sliced = hasMore ? balls.slice(0, limit) : balls;

  const entries: BallCommentaryRecord[] = sliced.map((b) => {
    const input: CommentaryInputBall = {
      ballId: b.id,
      matchId: b.matchId,
      cycle: b.cycle.number,
      innings: b.innings.number,
      seq: b.seq,
      over: b.over,
      ball: b.ball,
      batterName: b.batter.name,
      bowlerName: b.bowler.name,
      batterRuns: b.batterRuns,
      extras: b.extras,
      extraType: publicExtra(b.extraType),
      runs: b.runs,
      wicket: b.wicket,
      dismissal: publicDismissal(b.dismissalType),
      freeHit: b.freeHit,
      scoreRuns: b.scoreRuns,
      scoreWickets: b.scoreWickets,
      legalBallsAfter: b.legalBallsAfter,
    };
    const stored = b.commentaries[0];
    return {
      id: stored?.id ?? b.id,
      matchId: b.matchId,
      cycle: input.cycle,
      innings: input.innings,
      ballSeq: input.seq,
      over: input.over,
      ball: input.ball,
      runs: input.runs,
      wicket: input.wicket,
      extraType: input.extraType,
      text: stored?.text ?? buildFactualCommentary(input),
      source: stored ? publicSource(stored.source) : "factual",
      model: stored?.model ?? null,
      generatedAt:
        stored?.generatedAt?.toISOString() ?? b.createdAt.toISOString(),
    };
  });

  return {
    matchId,
    entries,
    hasMore,
    nextBefore: hasMore && entries.at(-1) ? entries.at(-1)!.ballSeq : null,
    latestBallSeq: match.latestSeq,
  };
}
