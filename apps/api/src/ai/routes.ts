import { Router, type Request } from "express";
import { z } from "zod";
import { ASK_MAX_LENGTH } from "@krikbuzz/shared";
import type { AppConfig } from "../config/env.js";
import {
  RollingWindowRateLimiter,
  type ChatRateLimiter,
} from "../chat/rateLimit.js";
import { MatchNotFound } from "../cricket/service.js";
import { db } from "../lib/db.js";
import { readToken } from "../lib/token.js";
import type { AskMatchService } from "./ask.js";
import { getCommentaryHistory } from "./commentary.js";
import type { AiQuotaManager } from "./quota.js";
import type { InningsSummaryService } from "./summary.js";

const matchIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/);
const askBodySchema = z.strictObject({
  question: z.string().trim().min(1).max(ASK_MAX_LENGTH),
});
const commentaryQuerySchema = z.strictObject({
  limit: z
    .string()
    .regex(/^[1-9]\d*$/)
    .optional()
    .transform((v) => (v ? Number(v) : 30))
    .refine((v) => Number.isSafeInteger(v) && v <= 100),
  before: z
    .string()
    .regex(/^[1-9]\d*$/)
    .optional()
    .transform((v) => (v ? Number(v) : undefined))
    .refine((v) => v === undefined || Number.isSafeInteger(v)),
});
const summaryParamsSchema = z.object({
  id: matchIdSchema,
  innings: z.enum(["1", "2"]).transform(Number),
});
const summaryQuerySchema = z.strictObject({
  cycle: z
    .string()
    .regex(/^[1-9]\d*$/)
    .optional()
    .transform((v) => (v ? Number(v) : undefined))
    .refine((v) => v === undefined || Number.isSafeInteger(v)),
});
const error = (code: string, message: string) => ({ error: { code, message } });

async function requesterKey(
  req: Request,
  secret: string | undefined,
): Promise<string> {
  if (secret) {
    const match = /^Bearer ([^\s]+)$/.exec(req.get("authorization") ?? "");
    if (match?.[1]) {
      try {
        const sub = await readToken(match[1], secret);
        return `user:${sub}`;
      } catch {
        /* fall back to socket IP */
      }
    }
  }
  return `ip:${req.socket.remoteAddress ?? "unknown"}`;
}

export interface AiRouteDependencies {
  askService: AskMatchService;
  summaryService: InningsSummaryService;
  quota: AiQuotaManager;
  askRateLimiter?: ChatRateLimiter;
}

export function aiRoutes(config: AppConfig, deps: AiRouteDependencies) {
  const router = Router();
  const askUserLimiter: ChatRateLimiter =
    deps.askRateLimiter ??
    new RollingWindowRateLimiter({
      limit: 10,
      windowMs: 60_000,
      maxEntries: 10_000,
    });

  router.post("/:id/ask", async (req, res, next) => {
    const id = matchIdSchema.safeParse(req.params.id);
    const parsed = askBodySchema.safeParse(req.body);
    if (!id.success || !parsed.success) {
      res
        .status(400)
        .json(error("VALIDATION_ERROR", "Invalid Ask the Match question."));
      return;
    }

    const key = await requesterKey(req, config.JWT_SECRET);
    const decision = await askUserLimiter.consume(key);
    if (!decision.allowed) {
      res.setHeader("Retry-After", String(decision.retryAfterSeconds));
      res
        .status(429)
        .json(
          error(
            "RATE_LIMITED",
            `Too many questions. Please wait ${decision.retryAfterSeconds}s and try again.`,
          ),
        );
      return;
    }

    try {
      res.json(await deps.askService.ask(id.data, parsed.data.question));
    } catch (cause) {
      if (cause instanceof MatchNotFound) {
        res.status(404).json(error("NOT_FOUND", "Match not found."));
      } else next(cause);
    }
  });

  router.get("/:id/commentary", async (req, res, next) => {
    const id = matchIdSchema.safeParse(req.params.id);
    const query = commentaryQuerySchema.safeParse(req.query);
    if (!id.success || !query.success) {
      res
        .status(400)
        .json(error("VALIDATION_ERROR", "Invalid commentary request."));
      return;
    }
    try {
      res.json(
        await getCommentaryHistory(id.data, {
          limit: query.data.limit,
          ...(query.data.before !== undefined
            ? { before: query.data.before }
            : {}),
        }),
      );
    } catch (cause) {
      if (cause instanceof MatchNotFound) {
        res.status(404).json(error("NOT_FOUND", "Match not found."));
      } else next(cause);
    }
  });

  router.get("/:id/innings/:innings/summary", async (req, res, next) => {
    const params = summaryParamsSchema.safeParse(req.params);
    const query = summaryQuerySchema.safeParse(req.query);
    if (!params.success || !query.success) {
      res
        .status(400)
        .json(error("VALIDATION_ERROR", "Invalid innings summary request."));
      return;
    }
    try {
      const cycleNumber = query.data.cycle;
      let targetCycle = cycleNumber;
      if (targetCycle === undefined) {
        const match = await db.match.findUnique({
          where: { id: params.data.id },
          select: { currentCycleNumber: true },
        });
        if (!match) {
          res.status(404).json(error("NOT_FOUND", "Match not found."));
          return;
        }
        targetCycle = match.currentCycleNumber;
      }
      const summary = await deps.summaryService.generateForCompletedInnings(
        params.data.id,
        targetCycle,
        params.data.innings,
      );
      res.json({ summary });
    } catch (cause) {
      if (cause instanceof MatchNotFound) {
        res
          .status(404)
          .json(error("NOT_FOUND", "Match, cycle, or innings not found."));
      } else next(cause);
    }
  });

  return router;
}
