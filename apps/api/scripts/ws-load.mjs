import WebSocket from "ws";

const apiBase = process.env.WS_TEST_API_URL ?? "http://127.0.0.1:4000";
const wsBase = process.env.WS_TEST_URL ?? "ws://127.0.0.1:4000/ws";
const clientCount = Math.max(50, Number(process.env.WS_LOAD_CLIENTS ?? 50));
const sampleCount = Math.max(20, Number(process.env.WS_LOAD_EVENTS ?? 20));
const timeoutMs = Number(process.env.WS_LOAD_TIMEOUT_MS ?? 90_000);
const sockets = [];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
async function until(predicate, label, timeout = timeoutMs) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeout)
      throw new Error(`Timed out waiting for ${label}`);
    await sleep(20);
  }
}
async function latest() {
  const response = await fetch(`${apiBase}/api/matches/demo`);
  if (!response.ok) throw new Error(`Match detail returned ${response.status}`);
  return (await response.json()).match.latestSeq;
}
function percentile(sorted, fraction) {
  return sorted[Math.ceil(sorted.length * fraction) - 1];
}
function connect(since) {
  const url = new URL(wsBase);
  url.searchParams.set("matchId", "demo");
  url.searchParams.set("since", String(since));
  const socket = new WebSocket(url);
  sockets.push(socket);
  const state = { ready: false, balls: [], errors: [], closed: false };
  socket.on("message", (bytes) => {
    const receivedAt = Date.now();
    try {
      const message = JSON.parse(bytes.toString());
      if (message.type === "ready") state.ready = true;
      if (message.type === "ball")
        state.balls.push({ event: message, receivedAt });
    } catch {
      state.errors.push("invalid JSON");
    }
  });
  socket.on("error", (error) => state.errors.push(error.name));
  socket.on("close", () => {
    state.closed = true;
  });
  return state;
}

let exitCode = 1;
try {
  const initial = await latest();
  const clients = Array.from({ length: clientCount }, () => connect(initial));
  await until(
    () => clients.every((client) => client.ready),
    "all clients ready",
    20_000,
  );
  const start = await latest();
  const end = start + sampleCount;
  await until(
    () =>
      clients.every((client) =>
        client.balls.some(({ event }) => event.seq >= end),
      ),
    `${sampleCount} common deliveries`,
  );
  const expected = clientCount * sampleCount;
  let actual = 0,
    missing = 0,
    duplicates = 0,
    outOfOrder = 0;
  const latencies = [];
  for (const client of clients) {
    const sample = client.balls.filter(
      ({ event }) => event.seq > start && event.seq <= end,
    );
    actual += sample.length;
    const seen = new Set();
    let previous = start;
    for (const { event, receivedAt } of sample) {
      if (seen.has(event.seq)) duplicates++;
      if (event.seq <= previous || event.seq > previous + 1) outOfOrder++;
      seen.add(event.seq);
      previous = event.seq;
      latencies.push(receivedAt - Date.parse(event.createdAt));
    }
    for (let seq = start + 1; seq <= end; seq++) if (!seen.has(seq)) missing++;
  }
  latencies.sort((a, b) => a - b);
  const cadence = [];
  const first = clients[0].balls.filter(
    ({ event }) => event.seq > start && event.seq <= end,
  );
  for (let i = 1; i < first.length; i++)
    cadence.push(
      Date.parse(first[i].event.createdAt) -
        Date.parse(first[i - 1].event.createdAt),
    );
  const result = {
    clients: clientCount,
    observedDeliveries: sampleCount,
    fromSeq: start + 1,
    throughSeq: end,
    expectedObservations: expected,
    actualObservations: actual,
    missing,
    duplicates,
    outOfOrder,
    latencyMs: {
      min: latencies[0],
      mean: latencies.reduce((a, b) => a + b, 0) / latencies.length,
      median: percentile(latencies, 0.5),
      p95: percentile(latencies, 0.95),
      p99: percentile(latencies, 0.99),
      max: latencies.at(-1),
      within1000Percent:
        (latencies.filter((value) => value <= 1000 && value >= 0).length /
          latencies.length) *
        100,
    },
    cadenceMs: {
      min: Math.min(...cadence),
      max: Math.max(...cadence),
      mean: cadence.reduce((a, b) => a + b, 0) / cadence.length,
    },
    clientErrors: clients.flatMap((client) => client.errors),
    unexpectedlyClosed: clients.filter((client) => client.closed).length,
  };
  console.log(JSON.stringify(result, null, 2));
  if (
    actual !== expected ||
    missing ||
    duplicates ||
    outOfOrder ||
    result.clientErrors.length ||
    result.unexpectedlyClosed ||
    result.latencyMs.max > 1000 ||
    result.latencyMs.min < 0 ||
    result.cadenceMs.max > 3000
  )
    throw new Error("WebSocket load assertions failed");
  exitCode = 0;
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
} finally {
  for (const socket of sockets) socket.terminate();
  process.exitCode = exitCode;
}
