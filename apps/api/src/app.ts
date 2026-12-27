import cors from "cors";
import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import { Role } from "@prisma/client";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pino from "pino";
import { pinoHttp } from "pino-http";
import { config, type AppConfig } from "./config/env.js";
import { aiRoutes } from "./ai/routes.js";
import {
  createAiRuntime,
  type AiRuntime,
  type AiRuntimeOverrides,
} from "./ai/runtime.js";
import { authenticate, authRoutes, requireRole } from "./routes/auth.js";
import type { ChatRateLimiter } from "./chat/rateLimit.js";
import { matchRoutes } from "./cricket/routes.js";
import { predictionRoutes } from "./predictions/routes.js";
import { chatRoutes, type ChatRouteDependencies } from "./chat/routes.js";
import { pushRoutes } from "./push/routes.js";
import { PushNotificationService } from "./push/service.js";

const logger = pino({
  level: config.NODE_ENV === "test" ? "silent" : "info",
  redact: ["req.headers.authorization", "req.headers.cookie"],
});

export interface AppDependencies {
  chat?: ChatRouteDependencies;
  ai?: AiRuntimeOverrides;
  aiRuntime?: AiRuntime;
  authRateLimiter?: ChatRateLimiter;
  askRateLimiter?: ChatRateLimiter;
  pushRateLimiter?: ChatRateLimiter;
  pushService?: PushNotificationService;
  getReadiness?: () => {
    mode: "single" | "distributed";
    instanceId: string;
    redisReady: boolean;
    isSimulatorLeader: boolean;
  };
}

export function createApp(
  appConfig: AppConfig = config,
  dependencies: AppDependencies = {},
) {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors({ origin: appConfig.CORS_ORIGIN, credentials: false }));
  app.use(express.json({ limit: appConfig.API_BODY_LIMIT }));
  app.use(
    pinoHttp({
      logger,
      autoLogging: { ignore: (req) => req.url === "/api/health" },
      serializers: {
        req: (req) => ({ method: req.method, path: req.url?.split("?")[0] }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
    }),
  );

  const aiRuntime =
    dependencies.aiRuntime ?? createAiRuntime(appConfig, dependencies.ai);
  const pushService =
    dependencies.pushService ?? new PushNotificationService(appConfig);

  app.get("/api/health", (_req, res) => res.status(200).json({ status: "ok" }));
  app.get("/api/ready", (_req, res) => {
    const info = dependencies.getReadiness?.() ?? {
      mode: appConfig.REDIS_ENABLED === "true" ? "distributed" : "single",
      instanceId: appConfig.INSTANCE_ID,
      redisReady: appConfig.REDIS_ENABLED !== "true",
      isSimulatorLeader: true,
    };
    const ready = info.mode === "single" || info.redisReady;
    res.status(ready ? 200 : 503).json({
      ready,
      mode: info.mode,
      instanceId: info.instanceId,
      isSimulatorLeader: info.isSimulatorLeader,
    });
  });
  if (appConfig.JWT_SECRET) {
    app.get(
      "/api/ai/metrics",
      authenticate(appConfig.JWT_SECRET),
      requireRole(Role.ADMIN),
      async (_req, res, next) => {
        try {
          res.json(await aiRuntime.quota.getMetrics());
        } catch (cause) {
          next(cause);
        }
      },
    );
  }
  app.use("/api/auth", authRoutes(appConfig, dependencies.authRateLimiter));
  app.use("/api/matches", matchRoutes(appConfig));
  app.use("/api/matches", predictionRoutes(appConfig));
  app.use(
    "/api/matches",
    chatRoutes(appConfig, {
      moderation: aiRuntime.moderation,
      ...dependencies.chat,
    }),
  );
  app.use(
    "/api/matches",
    aiRoutes(appConfig, {
      askService: aiRuntime.askService,
      summaryService: aiRuntime.summaryService,
      quota: aiRuntime.quota,
      ...(dependencies.askRateLimiter
        ? { askRateLimiter: dependencies.askRateLimiter }
        : {}),
    }),
  );
  app.use(
    "/api",
    pushRoutes(appConfig, pushService, dependencies.pushRateLimiter),
  );

  app.use("/api", (_req, res) =>
    res
      .status(404)
      .json({ error: { code: "NOT_FOUND", message: "API route not found." } }),
  );
  if (appConfig.NODE_ENV === "production") {
    const webDist = resolve(
      fileURLToPath(new URL("../../web/dist", import.meta.url)),
    );
    app.get("/sw.js", (_req, res) => {
      res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
      res.sendFile(resolve(webDist, "sw.js"));
    });
    app.get("/manifest.webmanifest", (_req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.type("application/manifest+json");
      res.sendFile(resolve(webDist, "manifest.webmanifest"));
    });
    app.use(
      express.static(webDist, { index: false, maxAge: "1y", immutable: true }),
    );
    app.get("/{*path}", (_req, res) =>
      res.sendFile(resolve(webDist, "index.html")),
    );
  } else {
    app.use((_req, res) =>
      res
        .status(404)
        .json({ error: { code: "NOT_FOUND", message: "Route not found." } }),
    );
  }

  const errorHandler: ErrorRequestHandler = (
    error: unknown,
    _req,
    res,
    _next,
  ) => {
    const status =
      typeof error === "object" &&
      error !== null &&
      "status" in error &&
      typeof error.status === "number"
        ? error.status
        : 500;
    const message =
      status >= 500
        ? "An unexpected error occurred."
        : "The request could not be processed.";
    logger.error(
      {
        status,
        errorName: error instanceof Error ? error.name : "UnknownError",
      },
      "Request failed",
    );
    res.status(status).json({
      error: {
        code: status === 413 ? "PAYLOAD_TOO_LARGE" : "REQUEST_ERROR",
        message,
      },
    });
  };
  app.use(errorHandler);
  return app;
}
