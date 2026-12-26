import { spawn } from "node:child_process";
import WebSocket from "ws";

const port = Number(process.env.WS_RECONNECT_PORT ?? 4104);
const base = `http://127.0.0.1:${port}`;
const wsBase = `ws://127.0.0.1:${port}/ws`;
const sockets = [];
let child;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(predicate, label, timeout = 20_000) {
  const start = Date.now();
  while (!(await predicate())) {
    if (Date.now() - start > timeout)
      throw new Error(`Timed out waiting for ${label}`);
    await sleep(30);
  }
}
async function startServer() {
  child = spawn(process.execPath, ["apps/api/dist/server.js"], {
    cwd: process.cwd(),
    windowsHide: true,
    env: {
      ...process.env,
      NODE_ENV: "development",
      PORT: String(port),
      SIMULATION_INTERVAL_MS: "250",
      SIMULATION_ENABLED: "true",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let tail = "";
  child.stderr.on("data", (data) => {
    tail = (tail + data.toString()).slice(-1000);
  });
  child.on("exit", (code) => {
    if (code && code !== null) console.error(`API exited ${code}: ${tail}`);
  });
  await until(async () => {
    if (child.exitCode !== null)
      throw new Error(`API exited during startup: ${tail}`);
    try {
      return (await fetch(`${base}/api/health`)).ok;
    } catch {
      return false;
    }
  }, "API startup");
}
async function stopServer() {
  if (!child || child.exitCode !== null) return;
  const processToStop = child;
  const exiting = new Promise((resolve) => processToStop.once("exit", resolve));
  processToStop.kill("SIGTERM");
  let timeout;
  await Promise.race([
    exiting,
    new Promise((resolve) => {
      timeout = setTimeout(() => {
        processToStop.kill("SIGKILL");
        resolve();
      }, 5000);
    }),
  ]);
  clearTimeout(timeout);
  child = undefined;
}
async function latest() {
  const response = await fetch(`${base}/api/matches/demo`);
  if (!response.ok) throw new Error(`Match detail returned ${response.status}`);
  return (await response.json()).match.latestSeq;
}
async function history(since) {
  const response = await fetch(`${base}/api/matches/demo/balls?since=${since}`);
  if (!response.ok) throw new Error(`History returned ${response.status}`);
  return (await response.json()).balls;
}
function connect(since) {
  const url = new URL(wsBase);
  url.searchParams.set("matchId", "demo");
  url.searchParams.set("since", String(since));
  const socket = new WebSocket(url);
  sockets.push(socket);
  const state = { socket, since, readySeq: null, balls: [], errors: [] };
  socket.on("message", (data) => {
    try {
      const message = JSON.parse(data.toString());
      if (message.type === "ball") state.balls.push(message);
      if (message.type === "ready") state.readySeq = message.seq;
    } catch {
      state.errors.push("invalid JSON");
    }
  });
  socket.on("error", (error) => state.errors.push(error.name));
  return state;
}
function last(state) {
  return state.balls.at(-1)?.seq ?? state.since;
}
function close(state) {
  state.socket.close();
}
let missing = 0,
  duplicate = 0,
  outOfOrder = 0,
  replayed = 0;
async function checkReplay(state) {
  await until(() => state.readySeq !== null, "replay ready");
  const expected = (await history(state.since))
    .filter((ball) => ball.seq <= state.readySeq)
    .map((ball) => ball.seq);
  const actual = state.balls
    .filter((ball) => ball.seq <= state.readySeq)
    .map((ball) => ball.seq);
  replayed += actual.length;
  const set = new Set(actual);
  missing += expected.filter((seq) => !set.has(seq)).length;
  duplicate += actual.length - set.size;
  outOfOrder += actual.reduce(
    (count, seq, i) => count + (i && seq !== actual[i - 1] + 1 ? 1 : 0),
    0,
  );
  if (JSON.stringify(expected) !== JSON.stringify(actual))
    throw new Error(
      `Replay mismatch since ${state.since}: expected ${expected.length}, got ${actual.length}`,
    );
}

let exitCode = 1;
try {
  await startServer();
  await until(async () => {
    try {
      return (await latest()) >= 1;
    } catch {
      return false;
    }
  }, "demo seed");
  const initial = await latest();
  const first = [connect(initial), connect(initial), connect(initial)];
  await until(
    () => first.every((state) => state.readySeq !== null),
    "initial clients ready",
  );
  await until(
    () => first.every((state) => state.balls.length >= 3),
    "three initial deliveries",
  );
  const firstCursor = last(first[0]);
  close(first[0]);
  await until(() => first[1].balls.length >= 5, "staggered deliveries");
  const secondCursor = last(first[1]);
  close(first[1]);
  await until(
    () => first[2].balls.length >= 7,
    "deliveries while disconnected",
  );
  const rejoined = [connect(firstCursor), connect(secondCursor)];
  await Promise.all(rejoined.map(checkReplay));
  const afterReplay = rejoined.map(last);
  await until(
    () => rejoined.every((state, i) => last(state) > afterReplay[i]),
    "live after replay",
  );
  const active = [...rejoined, first[2]];
  const restartCursors = active.map(last);
  await stopServer();
  await startServer();
  await until(
    async () => (await latest()) >= Math.max(...restartCursors) + 3,
    "post-restart deliveries",
  );
  const restarted = restartCursors.map(connect);
  await Promise.all(restarted.map(checkReplay));
  const atReady = restarted.map(last);
  await until(
    () => restarted.every((state, i) => last(state) > atReady[i]),
    "live after restart replay",
  );
  const errors = [...first, ...rejoined, ...restarted].flatMap(
    (state) => state.errors,
  );
  const result = {
    clients: 3,
    firstDisconnectSeq: firstCursor,
    secondDisconnectSeq: secondCursor,
    restartCursors,
    replayed,
    missing,
    duplicate,
    outOfOrder,
    errors,
    afterRestartLatest: await latest(),
  };
  console.log(JSON.stringify(result, null, 2));
  if (missing || duplicate || outOfOrder || errors.length)
    throw new Error("Reconnect assertions failed");
  exitCode = 0;
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
} finally {
  for (const socket of sockets) socket.terminate();
  await stopServer();
  process.exitCode = exitCode;
}
