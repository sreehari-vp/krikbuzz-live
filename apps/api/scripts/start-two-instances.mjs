import { spawn } from "node:child_process";

const children = [];

function startInstance(instanceId, port) {
  const child = spawn(process.execPath, ["apps/api/dist/production.js"], {
    stdio: "inherit",
    env: {
      ...process.env,
      NODE_ENV: "production",
      INSTANCE_ID: instanceId,
      PORT: String(port),
      REDIS_ENABLED: "true",
      REDIS_URL: process.env.REDIS_URL ?? "redis://127.0.0.1:6379",
      REDIS_KEY_PREFIX: process.env.REDIS_KEY_PREFIX ?? "krikbuzz:dev",
    },
  });
  children.push(child);
  child.on("exit", (code) => {
    process.stdout.write(`[${instanceId}] exited with code ${code ?? 0}\n`);
  });
  return child;
}

startInstance("api-1", 4000);
startInstance("api-2", 4001);

function stopAll() {
  for (const child of children) {
    if (!child.killed) child.kill("SIGTERM");
  }
}

process.on("SIGINT", stopAll);
process.on("SIGTERM", stopAll);
