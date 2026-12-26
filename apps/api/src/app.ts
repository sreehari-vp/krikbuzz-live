import cors from "cors";
import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pino from "pino";
import { pinoHttp } from "pino-http";
import { config, type AppConfig } from "./config/env.js";
import { authRoutes } from "./routes/auth.js";
import { matchRoutes } from "./cricket/routes.js";
import { predictionRoutes } from "./predictions/routes.js";
import { chatRoutes, type ChatRouteDependencies } from "./chat/routes.js";

const logger = pino({
  level: config.NODE_ENV === "test" ? "silent" : "info",
  redact: ["req.headers.authorization", "req.headers.cookie"],
});

export interface AppDependencies {
  chat?: ChatRouteDependencies;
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

  app.get("/api/health", (_req, res) => res.status(200).json({ status: "ok" }));
  app.use("/api/auth", authRoutes(appConfig));
  app.use("/api/matches", matchRoutes(appConfig));
  app.use("/api/matches", predictionRoutes(appConfig));
  app.use("/api/matches", chatRoutes(appConfig, dependencies.chat));

  app.use("/api", (_req, res) =>
    res
      .status(404)
      .json({ error: { code: "NOT_FOUND", message: "API route not found." } }),
  );
  if (appConfig.NODE_ENV === "production") {
    const webDist = resolve(
      fileURLToPath(new URL("../../web/dist", import.meta.url)),
    );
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
