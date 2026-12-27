import { Router } from "express";
import { z } from "zod";
import type { AppConfig } from "../config/env.js";
import {
  RollingWindowRateLimiter,
  type ChatRateLimiter,
} from "../chat/rateLimit.js";
import { db } from "../lib/db.js";
import { authenticate } from "../routes/auth.js";
import {
  isAllowedPushEndpoint,
  type PushNotificationService,
} from "./service.js";

const matchIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/);
const subscribeSchema = z.strictObject({
  endpoint: z.string().url().max(1024),
  keys: z.strictObject({
    p256dh: z.string().min(16).max(256),
    auth: z.string().min(8).max(128),
  }),
});
const unsubscribeSchema = z.strictObject({
  endpoint: z.string().url().max(1024).optional(),
});
const error = (code: string, message: string) => ({ error: { code, message } });

export function pushRoutes(
  config: AppConfig,
  service: PushNotificationService,
  rateLimiter?: ChatRateLimiter,
) {
  const router = Router();
  const limiter: ChatRateLimiter =
    rateLimiter ??
    new RollingWindowRateLimiter({
      limit: 20,
      windowMs: 60_000,
      maxEntries: 5_000,
    });

  router.get("/push/public-key", (_req, res) => {
    res.json({
      configured: service.configured,
      publicKey: service.configured ? service.publicKey : null,
    });
  });

  if (!config.JWT_SECRET) {
    router.use("/matches/:id/push", (_req, res) => {
      res
        .status(503)
        .json(error("AUTH_UNAVAILABLE", "Authentication is not configured."));
    });
    return router;
  }

  router.get(
    "/matches/:id/push/status",
    authenticate(config.JWT_SECRET),
    async (req, res, next) => {
      const id = matchIdSchema.safeParse(req.params.id);
      if (!id.success) {
        res.status(400).json(error("VALIDATION_ERROR", "Invalid match ID."));
        return;
      }
      try {
        const count = await db.pushSubscription.count({
          where: {
            userId: req.authUser!.id,
            matchId: id.data,
            active: true,
          },
        });
        res.json({
          configured: service.configured,
          subscribed: count > 0,
        });
      } catch (cause) {
        next(cause);
      }
    },
  );

  router.post(
    "/matches/:id/push/subscribe",
    authenticate(config.JWT_SECRET),
    async (req, res, next) => {
      const id = matchIdSchema.safeParse(req.params.id);
      const parsed = subscribeSchema.safeParse(req.body);
      if (!id.success || !parsed.success) {
        res
          .status(400)
          .json(error("VALIDATION_ERROR", "Invalid push subscription."));
        return;
      }
      if (!isAllowedPushEndpoint(parsed.data.endpoint)) {
        res
          .status(400)
          .json(
            error(
              "UNSUPPORTED_PUSH_ENDPOINT",
              "Push endpoint must use HTTPS on a supported browser push service.",
            ),
          );
        return;
      }
      if (!service.configured) {
        res
          .status(503)
          .json(
            error(
              "PUSH_UNAVAILABLE",
              "Wicket push notifications are not configured on this server.",
            ),
          );
        return;
      }

      const decision = await limiter.consume(`push:${req.authUser!.id}`);
      if (!decision.allowed) {
        res.setHeader("Retry-After", String(decision.retryAfterSeconds));
        res
          .status(429)
          .json(error("RATE_LIMITED", "Too many notification updates."));
        return;
      }

      try {
        const match = await db.match.findUnique({
          where: { id: id.data },
          select: { id: true },
        });
        if (!match) {
          res.status(404).json(error("NOT_FOUND", "Match not found."));
          return;
        }
        await db.pushSubscription.upsert({
          where: {
            userId_matchId_endpoint: {
              userId: req.authUser!.id,
              matchId: id.data,
              endpoint: parsed.data.endpoint,
            },
          },
          create: {
            userId: req.authUser!.id,
            matchId: id.data,
            endpoint: parsed.data.endpoint,
            p256dh: parsed.data.keys.p256dh,
            auth: parsed.data.keys.auth,
            active: true,
          },
          update: {
            p256dh: parsed.data.keys.p256dh,
            auth: parsed.data.keys.auth,
            active: true,
          },
        });
        res.status(201).json({ subscribed: true });
      } catch (cause) {
        next(cause);
      }
    },
  );

  router.delete(
    "/matches/:id/push/subscribe",
    authenticate(config.JWT_SECRET),
    async (req, res, next) => {
      const id = matchIdSchema.safeParse(req.params.id);
      const parsed = unsubscribeSchema.safeParse(req.body ?? {});
      if (!id.success || !parsed.success) {
        res
          .status(400)
          .json(error("VALIDATION_ERROR", "Invalid unsubscribe request."));
        return;
      }
      try {
        await db.pushSubscription.updateMany({
          where: {
            userId: req.authUser!.id,
            matchId: id.data,
            ...(parsed.data.endpoint ? { endpoint: parsed.data.endpoint } : {}),
          },
          data: { active: false },
        });
        res.json({ subscribed: false });
      } catch (cause) {
        next(cause);
      }
    },
  );

  return router;
}
