import { Router } from "express";
import { z } from "zod";
import {
  CHAT_DEFAULT_LIMIT,
  CHAT_MAX_LENGTH,
  CHAT_MAX_LIMIT,
} from "@krikbuzz/shared";
import type { AppConfig } from "../config/env.js";
import {
  createModerationProvider,
  ModerationUnavailableError,
  type ModerationProvider,
} from "../ai/moderation.js";
import { MatchNotFound } from "../cricket/service.js";
import { db } from "../lib/db.js";
import { authenticate } from "../routes/auth.js";
import { RollingWindowRateLimiter, type ChatRateLimiter } from "./rateLimit.js";
import { getChatHistory, persistApprovedChatMessage } from "./service.js";

const matchIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/);
const createChatSchema = z.strictObject({
  text: z.string().trim().min(1).max(CHAT_MAX_LENGTH),
});
const historyQuerySchema = z
  .strictObject({
    limit: z
      .string()
      .regex(/^[1-9]\d*$/)
      .optional()
      .transform((value) => (value ? Number(value) : CHAT_DEFAULT_LIMIT))
      .refine(
        (value) => Number.isSafeInteger(value) && value <= CHAT_MAX_LIMIT,
      ),
    before: z
      .string()
      .regex(/^[1-9]\d*$/)
      .optional()
      .transform((value) => (value ? Number(value) : undefined))
      .refine((value) => value === undefined || Number.isSafeInteger(value)),
    since: z
      .string()
      .regex(/^(0|[1-9]\d*)$/)
      .optional()
      .transform((value) => (value ? Number(value) : undefined))
      .refine((value) => value === undefined || Number.isSafeInteger(value)),
  })
  .refine(
    (query) => query.before === undefined || query.since === undefined,
    "Cannot combine before and since cursors.",
  );

const error = (code: string, message: string) => ({ error: { code, message } });

export interface ChatRouteDependencies {
  moderation?: ModerationProvider;
  rateLimiter?: ChatRateLimiter;
  providerQuotaLimiter?: ChatRateLimiter;
}

export function chatRoutes(
  config: AppConfig,
  dependencies: ChatRouteDependencies = {},
) {
  const router = Router();
  const moderation =
    dependencies.moderation ?? createModerationProvider(config);
  const rateLimiter =
    dependencies.rateLimiter ?? new RollingWindowRateLimiter();
  const providerQuotaLimiter =
    dependencies.providerQuotaLimiter ??
    new RollingWindowRateLimiter({
      limit: config.AI_MODERATION_RPM,
      windowMs: 60_000,
      maxEntries: 1,
    });

  router.get("/:id/chat", async (req, res, next) => {
    const id = matchIdSchema.safeParse(req.params.id);
    const query = historyQuerySchema.safeParse(req.query);
    if (!id.success || !query.success) {
      res
        .status(400)
        .json(error("VALIDATION_ERROR", "Invalid chat history request."));
      return;
    }
    try {
      res.json(
        await getChatHistory(id.data, {
          limit: query.data.limit,
          ...(query.data.before !== undefined
            ? { before: query.data.before }
            : {}),
          ...(query.data.since !== undefined
            ? { since: query.data.since }
            : {}),
        }),
      );
    } catch (cause) {
      if (cause instanceof MatchNotFound) {
        res.status(404).json(error("NOT_FOUND", "Match not found."));
      } else next(cause);
    }
  });

  if (!config.JWT_SECRET) {
    router.post("/:id/chat", (_req, res) => {
      res
        .status(503)
        .json(error("AUTH_UNAVAILABLE", "Authentication is not configured."));
    });
    return router;
  }

  router.post(
    "/:id/chat",
    authenticate(config.JWT_SECRET),
    async (req, res, next) => {
      const id = matchIdSchema.safeParse(req.params.id);
      const parsed = createChatSchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        res
          .status(400)
          .json(error("VALIDATION_ERROR", "Invalid chat message."));
        return;
      }

      try {
        // Verify match exists before consuming rate-limit quota or calling AI moderation.
        const match = await db.match.findUnique({
          where: { id: id.data },
          select: { id: true },
        });
        if (!match) {
          res.status(404).json(error("NOT_FOUND", "Match not found."));
          return;
        }

        const userId = req.authUser!.id;
        const limit = await rateLimiter.consume(userId);
        if (!limit.allowed) {
          res.setHeader("Retry-After", String(limit.retryAfterSeconds));
          res
            .status(429)
            .json(
              error(
                "RATE_LIMITED",
                `You can send up to 5 messages every 10 seconds. Try again in ${limit.retryAfterSeconds}s.`,
              ),
            );
          return;
        }

        // Provider-wide free-tier quota guard (shared across all users in this process or Redis).
        const providerQuota =
          await providerQuotaLimiter.consume("global-moderation");
        if (!providerQuota.allowed) {
          res.setHeader("Retry-After", String(providerQuota.retryAfterSeconds));
          res
            .status(503)
            .json(
              error(
                "MODERATION_UNAVAILABLE",
                `Chat moderation quota is temporarily reached. Try again in ${providerQuota.retryAfterSeconds}s.`,
              ),
            );
          return;
        }

        // Run AI moderation outside any database transaction or advisory lock.
        const verdict = await moderation.moderate(parsed.data.text);
        if (!verdict.allowed) {
          res
            .status(422)
            .json(
              error(
                "MESSAGE_REJECTED",
                "Your message was blocked by moderation because it violates community guidelines.",
              ),
            );
          return;
        }

        const message = await persistApprovedChatMessage({
          matchId: id.data,
          userId,
          text: parsed.data.text,
          moderationReason: verdict.reason,
        });
        res.status(201).json({ message });
      } catch (cause) {
        if (cause instanceof MatchNotFound) {
          res.status(404).json(error("NOT_FOUND", "Match not found."));
        } else if (cause instanceof ModerationUnavailableError) {
          res.status(503).json(error("MODERATION_UNAVAILABLE", cause.message));
        } else next(cause);
      }
    },
  );

  return router;
}
