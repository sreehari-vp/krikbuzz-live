import { createServer } from "node:http";
import { config } from "./config/env.js";
import { createApp } from "./app.js";
import { createAiRuntime } from "./ai/runtime.js";
import { db } from "./lib/db.js";
import { DemoScheduler } from "./cricket/scheduler.js";
import { RealtimeServer } from "./realtime/server.js";

const aiRuntime = createAiRuntime(config);
const server = createServer(createApp(config, { aiRuntime }));
const realtime = new RealtimeServer(server, config);
const scheduler = new DemoScheduler({
  intervalMs: config.SIMULATION_INTERVAL_MS,
});
let stopAiWorkers: (() => void) | null = null;
let shuttingDown = false;

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  process.stdout.write(`Received ${signal}; closing HTTP server.\n`);
  realtime.stopAccepting();
  await scheduler.stop();
  stopAiWorkers?.();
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
  try {
    await db.$disconnect();
  } catch {
    process.stderr.write("Database disconnect failed.\n");
    process.exitCode = 1;
  }
}

server.listen(config.PORT, () => {
  process.stdout.write(
    `Krikbuzz API listening on http://localhost:${config.PORT}\n`,
  );
  if (config.NODE_ENV !== "test") {
    stopAiWorkers = aiRuntime.startBackgroundWorkers();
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
