import { createServer } from "node:http";
import { config } from "./config/env.js";
import { createApp } from "./app.js";
import { db } from "./lib/db.js";

const server = createServer(createApp());
let shuttingDown = false;

function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  process.stdout.write(`Received ${signal}; closing HTTP server.\n`);
  server.close(async (error) => {
    try {
      await db.$disconnect();
    } catch {
      process.stderr.write("Database disconnect failed.\n");
      process.exitCode = 1;
    }
    if (error) {
      process.stderr.write("HTTP server shutdown failed.\n");
      process.exitCode = 1;
    }
  });
  const timeout = setTimeout(() => server.closeAllConnections(), 10_000);
  timeout.unref();
}

server.listen(config.PORT, () =>
  process.stdout.write(
    `Krikbuzz API listening on http://localhost:${config.PORT}\n`,
  ),
);
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
