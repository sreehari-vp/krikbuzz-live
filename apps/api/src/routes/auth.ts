import { Router, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { Prisma, Role, type User } from "@prisma/client";
import { z } from "zod";
import type { PublicUser } from "@krikbuzz/shared";
import { db } from "../lib/db.js";
import { hashPassword, verifyPassword } from "../lib/password.js";
import { issueToken, readToken } from "../lib/token.js";
import type { AppConfig } from "../config/env.js";
import type { ChatRateLimiter } from "../chat/rateLimit.js";

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const password = z.string().min(12).max(128);
const signup = z.strictObject({
  email,
  password,
  name: z.string().trim().min(1).max(80),
});
const login = z.strictObject({ email, password: z.string().min(1).max(128) });
const publicUser = (user: User): PublicUser => ({
  id: user.id,
  email: user.email,
  name: user.name,
  role: user.role === Role.ADMIN ? "admin" : "fan",
});
const fail = (code: string, message: string) => ({ error: { code, message } });

declare module "express-serve-static-core" {
  interface Request {
    authUser?: User;
  }
}

export function authenticate(secret: string): RequestHandler {
  return async (req, res, next) => {
    const match = /^Bearer ([^\s]+)$/.exec(req.get("authorization") ?? "");
    if (!match?.[1]) {
      res.status(401).json(fail("UNAUTHORIZED", "Authentication required."));
      return;
    }
    try {
      const id = await readToken(match[1], secret);
      const user = await db.user.findUnique({ where: { id } });
      if (!user) {
        res.status(401).json(fail("UNAUTHORIZED", "Authentication required."));
        return;
      }
      req.authUser = user;
      next();
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError ||
        error instanceof Prisma.PrismaClientInitializationError
      ) {
        next(error);
        return;
      }
      res.status(401).json(fail("UNAUTHORIZED", "Authentication required."));
    }
  };
}

export function requireRole(role: Role): RequestHandler {
  return (req, res, next) => {
    if (!req.authUser) {
      res.status(401).json(fail("UNAUTHORIZED", "Authentication required."));
      return;
    }
    if (req.authUser.role !== role) {
      res.status(403).json(fail("FORBIDDEN", "Insufficient privileges."));
      return;
    }
    next();
  };
}

export function authRoutes(
  config: AppConfig,
  distributedLimiter?: ChatRateLimiter,
) {
  const router = Router();
  if (!config.DATABASE_URL || !config.JWT_SECRET) {
    router.use((_req, res) => {
      res
        .status(503)
        .json(fail("AUTH_UNAVAILABLE", "Authentication is not configured."));
    });
    return router;
  }
  const secret = config.JWT_SECRET;
  const fallbackLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => {
      res
        .status(429)
        .json(
          fail(
            "RATE_LIMITED",
            "Too many authentication attempts. Try again later.",
          ),
        );
    },
  });
  const limiter: RequestHandler = distributedLimiter
    ? async (req, res, next) => {
        const subject = `ip:${req.socket.remoteAddress ?? "unknown"}`;
        const decision = await distributedLimiter.consume(subject);
        if (!decision.allowed) {
          res.setHeader("Retry-After", String(decision.retryAfterSeconds));
          res
            .status(429)
            .json(
              fail(
                "RATE_LIMITED",
                "Too many authentication attempts. Try again later.",
              ),
            );
          return;
        }
        next();
      }
    : fallbackLimiter;
  router.post("/signup", limiter, async (req, res, next) => {
    const parsed = signup.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json(fail("VALIDATION_ERROR", "Invalid signup details."));
      return;
    }
    try {
      const { email, name, password } = parsed.data;
      const user = await db.user.create({
        data: {
          email,
          name,
          passwordHash: await hashPassword(password),
          role: Role.FAN,
        },
      });
      res.status(201).json({
        token: await issueToken(user.id, secret),
        user: publicUser(user),
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        res
          .status(409)
          .json(fail("EMAIL_EXISTS", "This email is already registered."));
        return;
      }
      next(error);
    }
  });
  router.post("/login", limiter, async (req, res, next) => {
    const parsed = login.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json(fail("VALIDATION_ERROR", "Invalid login details."));
      return;
    }
    try {
      const user = await db.user.findUnique({
        where: { email: parsed.data.email },
      });
      if (
        !user ||
        !(await verifyPassword(parsed.data.password, user.passwordHash))
      ) {
        res
          .status(401)
          .json(fail("INVALID_CREDENTIALS", "Invalid email or password."));
        return;
      }
      res.json({
        token: await issueToken(user.id, secret),
        user: publicUser(user),
      });
    } catch (error) {
      next(error);
    }
  });
  router.get("/me", authenticate(secret), (req, res) => {
    res.json({ user: publicUser(req.authUser!) });
  });
  router.get(
    "/admin-check",
    authenticate(secret),
    requireRole(Role.ADMIN),
    (_req, res) => {
      res.status(204).end();
    },
  );
  return router;
}
