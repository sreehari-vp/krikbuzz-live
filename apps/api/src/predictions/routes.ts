import { Role } from "@prisma/client";
import { Router, type Request } from "express";
import { z } from "zod";
import { PREDICTION_BUCKETS } from "@krikbuzz/shared";
import type { AppConfig } from "../config/env.js";
import { MatchNotFound } from "../cricket/service.js";
import { db } from "../lib/db.js";
import { readToken } from "../lib/token.js";
import { authenticate, requireRole } from "../routes/auth.js";
import { getMatchLeaderboard, getUserPredictionHistory } from "./read.js";
import {
  PredictionError,
  getPredictionEligibility,
  submitPrediction,
} from "./service.js";

const matchIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/);
const createPredictionSchema = z.strictObject({
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().min(0).max(19),
  bucket: z.enum(PREDICTION_BUCKETS),
  // Optional optimistic concurrency guard; never mandatory for competition callers.
  cycle: z.number().int().min(1).optional(),
});
const limitQuerySchema = (defaultLimit: number) =>
  z.strictObject({
    limit: z
      .string()
      .regex(/^[1-9]\d*$/)
      .optional()
      .transform((value) => (value ? Number(value) : defaultLimit))
      .refine((value) => Number.isSafeInteger(value) && value <= 100),
  });
const error = (code: string, message: string) => ({ error: { code, message } });

async function optionalUserId(
  req: Request,
  secret: string | undefined,
): Promise<string | null> {
  if (!secret) return null;
  const match = /^Bearer ([^\s]+)$/.exec(req.get("authorization") ?? "");
  if (!match?.[1]) return null;
  try {
    const id = await readToken(match[1], secret);
    const user = await db.user.findUnique({
      where: { id },
      select: { id: true },
    });
    return user?.id ?? null;
  } catch {
    return null;
  }
}

export function predictionRoutes(config: AppConfig) {
  const router = Router();

  router.get("/:id/leaderboard", async (req, res, next) => {
    const id = matchIdSchema.safeParse(req.params.id);
    const query = limitQuerySchema(25).safeParse(req.query);
    if (!id.success || !query.success) {
      res
        .status(400)
        .json(error("VALIDATION_ERROR", "Invalid leaderboard request."));
      return;
    }
    try {
      const userId = await optionalUserId(req, config.JWT_SECRET);
      res.json(await getMatchLeaderboard(id.data, query.data.limit, userId));
    } catch (cause) {
      if (cause instanceof MatchNotFound) {
        res.status(404).json(error("NOT_FOUND", "Match not found."));
      } else next(cause);
    }
  });

  router.get("/:id/predictions/eligibility", async (req, res, next) => {
    const id = matchIdSchema.safeParse(req.params.id);
    if (!id.success) {
      res
        .status(400)
        .json(error("VALIDATION_ERROR", "Invalid match identifier."));
      return;
    }
    try {
      const userId = await optionalUserId(req, config.JWT_SECRET);
      res.json({
        eligibility: await getPredictionEligibility(id.data, userId),
      });
    } catch (cause) {
      if (cause instanceof MatchNotFound) {
        res.status(404).json(error("NOT_FOUND", "Match not found."));
      } else next(cause);
    }
  });

  if (!config.JWT_SECRET) {
    router.get("/:id/predictions/me", (_req, res) => {
      res
        .status(503)
        .json(error("AUTH_UNAVAILABLE", "Authentication is not configured."));
    });
    router.post("/:id/predictions", (_req, res) => {
      res
        .status(503)
        .json(error("AUTH_UNAVAILABLE", "Authentication is not configured."));
    });
    return router;
  }

  router.get(
    "/:id/predictions/me",
    authenticate(config.JWT_SECRET),
    async (req, res, next) => {
      const id = matchIdSchema.safeParse(req.params.id);
      const query = limitQuerySchema(30).safeParse(req.query);
      if (!id.success || !query.success) {
        res
          .status(400)
          .json(
            error("VALIDATION_ERROR", "Invalid prediction history request."),
          );
        return;
      }
      try {
        res.json(
          await getUserPredictionHistory(
            id.data,
            req.authUser!.id,
            query.data.limit,
          ),
        );
      } catch (cause) {
        if (cause instanceof MatchNotFound) {
          res.status(404).json(error("NOT_FOUND", "Match not found."));
        } else next(cause);
      }
    },
  );

  router.post(
    "/:id/predictions",
    authenticate(config.JWT_SECRET),
    requireRole(Role.FAN),
    async (req, res, next) => {
      const id = matchIdSchema.safeParse(req.params.id);
      const parsed = createPredictionSchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        res
          .status(400)
          .json(error("VALIDATION_ERROR", "Invalid prediction request."));
        return;
      }
      try {
        const prediction = await submitPrediction({
          matchId: id.data,
          userId: req.authUser!.id,
          innings: parsed.data.innings,
          over: parsed.data.over,
          bucket: parsed.data.bucket,
          ...(parsed.data.cycle !== undefined
            ? { cycle: parsed.data.cycle }
            : {}),
        });
        res.status(201).json({ prediction });
      } catch (cause) {
        if (cause instanceof MatchNotFound) {
          res.status(404).json(error("NOT_FOUND", "Match not found."));
        } else if (cause instanceof PredictionError) {
          res.status(cause.status).json(error(cause.code, cause.message));
        } else next(cause);
      }
    },
  );

  return router;
}
