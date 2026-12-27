import { Role } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import type { AppConfig } from "../config/env.js";
import { authenticate, requireRole } from "../routes/auth.js";
import { getMatchAnalytics } from "./analytics.js";
import { getBallHistory, getMatchDetail, listMatches } from "./read.js";
import { MatchNotFound, simulateOne } from "./service.js";

const matchIdSchema = z.string().min(1).max(32);
const historyQuery = z.strictObject({
  since: z
    .string()
    .regex(/^(0|[1-9]\d*)$/)
    .default("0")
    .transform(Number)
    .refine(Number.isSafeInteger),
});
const emptyBody = z.strictObject({});
const analyticsQuery = z.strictObject({
  cycle: z
    .string()
    .regex(/^[1-9]\d*$/)
    .optional()
    .transform((value) => (value ? Number(value) : undefined))
    .refine((value) => value === undefined || Number.isSafeInteger(value)),
  innings: z
    .enum(["1", "2"])
    .optional()
    .transform((v) => (v ? Number(v) : undefined)),
});
const error = (code: string, message: string) => ({ error: { code, message } });

export function matchRoutes(config: AppConfig) {
  const router = Router();
  router.get("/", async (_req, res, next) => {
    try {
      res.json(await listMatches());
    } catch (cause) {
      next(cause);
    }
  });
  router.get("/:id/balls", async (req, res, next) => {
    const id = matchIdSchema.safeParse(req.params.id);
    const query = historyQuery.safeParse(req.query);
    if (!id.success || !query.success) {
      res
        .status(400)
        .json(error("VALIDATION_ERROR", "Invalid ball history request."));
      return;
    }
    try {
      res.json(await getBallHistory(id.data, query.data.since));
    } catch (cause) {
      if (cause instanceof MatchNotFound) {
        res.status(404).json(error("NOT_FOUND", "Match not found."));
      } else next(cause);
    }
  });
  router.get("/:id/analytics", async (req, res, next) => {
    const id = matchIdSchema.safeParse(req.params.id);
    const query = analyticsQuery.safeParse(req.query);
    if (!id.success || !query.success) {
      res
        .status(400)
        .json(error("VALIDATION_ERROR", "Invalid analytics request."));
      return;
    }
    try {
      res.json(
        await getMatchAnalytics(id.data, {
          ...(query.data.cycle !== undefined
            ? { cycle: query.data.cycle }
            : {}),
          ...(query.data.innings !== undefined
            ? { innings: query.data.innings }
            : {}),
        }),
      );
    } catch (cause) {
      if (cause instanceof MatchNotFound) {
        res.status(404).json(error("NOT_FOUND", "Match or cycle not found."));
      } else next(cause);
    }
  });
  router.get("/:id", async (req, res, next) => {
    const id = matchIdSchema.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json(error("VALIDATION_ERROR", "Invalid match ID."));
      return;
    }
    try {
      res.json({ match: await getMatchDetail(id.data) });
    } catch (cause) {
      if (cause instanceof MatchNotFound) {
        res.status(404).json(error("NOT_FOUND", "Match not found."));
      } else next(cause);
    }
  });
  if (!config.JWT_SECRET) {
    router.post("/:id/simulate", (_req, res) => {
      res
        .status(503)
        .json(error("AUTH_UNAVAILABLE", "Authentication is not configured."));
    });
  } else {
    router.post(
      "/:id/simulate",
      authenticate(config.JWT_SECRET),
      requireRole(Role.ADMIN),
      async (req, res, next) => {
        const id = matchIdSchema.safeParse(req.params.id);
        if (!id.success || !emptyBody.safeParse(req.body ?? {}).success) {
          res
            .status(400)
            .json(error("VALIDATION_ERROR", "Invalid simulation request."));
          return;
        }
        try {
          res.json({ ball: await simulateOne(id.data) });
        } catch (cause) {
          if (cause instanceof MatchNotFound) {
            res.status(404).json(error("NOT_FOUND", "Match not found."));
          } else next(cause);
        }
      },
    );
  }
  return router;
}
