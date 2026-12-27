import { createServer } from "node:http";
import {
  CHAT_RATE_LIMIT_MAX,
  CHAT_RATE_LIMIT_WINDOW_MS,
} from "@krikbuzz/shared";
import { config } from "./config/env.js";
import { createApp } from "./app.js";
import { createAiRuntime } from "./ai/runtime.js";
import { quotaLimitsFromConfig } from "./ai/quota.js";
import { DistributedEventBus } from "./cricket/distributedBus.js";
import { subscribeToBalls } from "./cricket/events.js";
import { LocalLeaderLock, RedisLeaderLock } from "./cricket/leaderLock.js";
import { DemoScheduler } from "./cricket/scheduler.js";
import { db } from "./lib/db.js";
import {
  RedisAiCoordinator,
  RedisRollingRateLimiter,
} from "./lib/distributedRateLimit.js";
import { createRedisClients, type RedisClients } from "./lib/redis.js";
import { PushNotificationService } from "./push/service.js";
import { RealtimeServer } from "./realtime/server.js";

let redis: RedisClients | null = null;
let bus: DistributedEventBus | null = null;
let stopAiWorkers: (() => void) | null = null;
let stopPushListener: (() => void) | null = null;
let shuttingDown = false;

async function bootstrap() {
  redis = await createRedisClients(config);
  const distributed = redis !== null;
  const coordinator = redis
    ? new RedisAiCoordinator(redis, quotaLimitsFromConfig(config))
    : null;

  const leaderLock = redis
    ? new RedisLeaderLock(
        redis,
        "demo-scheduler",
        config.INSTANCE_ID,
        config.SIMULATOR_LOCK_TTL_MS,
      )
    : new LocalLeaderLock();

  const scheduler = new DemoScheduler({
    intervalMs: config.SIMULATION_INTERVAL_MS,
    lock: leaderLock,
    renewMs: config.SIMULATOR_LOCK_RENEW_MS,
  });

  const aiRuntime = createAiRuntime(config, { coordinator });
  const pushService = new PushNotificationService(config, coordinator);

  const authRateLimiter = redis
    ? new RedisRollingRateLimiter(redis, "auth", 10, 15 * 60_000)
    : undefined;
  const chatRateLimiter = redis
    ? new RedisRollingRateLimiter(
        redis,
        "chat:user",
        CHAT_RATE_LIMIT_MAX,
        CHAT_RATE_LIMIT_WINDOW_MS,
      )
    : undefined;
  const chatProviderLimiter = redis
    ? new RedisRollingRateLimiter(
        redis,
        "chat:provider",
        config.AI_MODERATION_RPM,
        60_000,
      )
    : undefined;
  const askRateLimiter = redis
    ? new RedisRollingRateLimiter(redis, "ask", 10, 60_000)
    : undefined;
  const pushRateLimiter = redis
    ? new RedisRollingRateLimiter(redis, "push", 20, 60_000)
    : undefined;

  const server = createServer(
    createApp(config, {
      aiRuntime,
      pushService,
      ...(authRateLimiter ? { authRateLimiter } : {}),
      ...(askRateLimiter ? { askRateLimiter } : {}),
      ...(pushRateLimiter ? { pushRateLimiter } : {}),
      ...(chatRateLimiter || chatProviderLimiter
        ? {
            chat: {
              ...(chatRateLimiter ? { rateLimiter: chatRateLimiter } : {}),
              ...(chatProviderLimiter
                ? { providerQuotaLimiter: chatProviderLimiter }
                : {}),
            },
          }
        : {}),
      getReadiness: () => ({
        mode: distributed ? "distributed" : "single",
        instanceId: config.INSTANCE_ID,
        redisReady: redis ? redis.isReady() : true,
        isSimulatorLeader: scheduler.isLeader,
      }),
    }),
  );

  const realtime = new RealtimeServer(server, config);

  if (redis) {
    bus = new DistributedEventBus(redis, config.INSTANCE_ID);
    await bus.start();
  }

  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    process.stdout.write(
      `Received ${signal} (${config.INSTANCE_ID}); closing HTTP server.\n`,
    );
    realtime.stopAccepting();
    await scheduler.stop();
    stopPushListener?.();
    stopAiWorkers?.();
    await bus?.stop();
    await realtime.close();
    const timeout = setTimeout(() => server.closeAllConnections(), 10_000);
    timeout.unref();
    await new Promise<void>((resolve) => {
      server.close((error) => {
        if (error) {
          process.stderr.write("HTTP server shutdown failed.\n");
          process.exitCode = 1;
        }
        resolve();
      });
    });
    clearTimeout(timeout);
    await redis?.close();
    try {
      await db.$disconnect();
    } catch {
      process.stderr.write("Database disconnect failed.\n");
      process.exitCode = 1;
    }
  };

  server.listen(config.PORT, "0.0.0.0", () => {
    process.stdout.write(
      `Krikbuzz API (${config.INSTANCE_ID}, mode=${distributed ? "distributed" : "single"}) listening on http://0.0.0.0:${config.PORT}\n`,
    );
    if (config.NODE_ENV !== "test") {
      stopAiWorkers = aiRuntime.startBackgroundWorkers();
      stopPushListener = subscribeToBalls((event) => {
        if (event.wicket) {
          void pushService.handleBallEvent(event).catch(() => {
            process.stderr.write("Push notification dispatch failed.\n");
          });
        }
      });
      if (config.SIMULATION_ENABLED === "true") scheduler.start();
    }
  });

  process.on("SIGINT", () => {
    void shutdown("SIGINT").catch(() => {
      process.stderr.write("Shutdown failed.\n");
      process.exitCode = 1;
    });
  });
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM").catch(() => {
      process.stderr.write("Shutdown failed.\n");
      process.exitCode = 1;
    });
  });
}

void bootstrap().catch((error) => {
  process.stderr.write(
    `Server bootstrap failed: ${error instanceof Error ? error.name : "UnknownError"}\n`,
  );
  process.exit(1);
});
