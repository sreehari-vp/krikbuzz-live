import WebSocket from "ws";

const portA = Number(process.env.BENCH_PORT_A ?? 4000);
const portB = Number(process.env.BENCH_PORT_B ?? 4001);
const perInstance = Number(process.env.BENCH_CLIENTS_PER_INSTANCE ?? 25);
const targetDeliveries = Number(process.env.BENCH_DELIVERIES ?? 20);
const matchId = process.env.BENCH_MATCH_ID ?? "demo";

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.ceil((p / 100) * sorted.length) - 1,
  );
  return sorted[idx];
}

const detailRes = await fetch(
  `http://127.0.0.1:${portA}/api/matches/${matchId}`,
);
if (!detailRes.ok) throw new Error(`Match detail failed on :${portA}`);
const { match } = await detailRes.json();
const startSeq = match.latestSeq;

const clients = [];
const allErrors = [];
let closedUnexpectedly = 0;
let finishing = false;

function connectClient(index, port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/ws?matchId=${matchId}&since=${startSeq}`,
    );
    const state = {
      index,
      port,
      ws,
      lastSeq: startSeq,
      seen: new Map(), // seq -> receiptMs
      duplicates: 0,
      outOfOrder: 0,
      serverTs: new Map(),
      ready: false,
    };
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "ready") {
        state.ready = true;
        resolve(state);
        return;
      }
      if (msg.type !== "ball") return;
      const now = Date.now();
      if (state.seen.has(msg.seq)) {
        state.duplicates++;
        return;
      }
      if (msg.seq <= state.lastSeq) state.outOfOrder++;
      state.lastSeq = Math.max(state.lastSeq, msg.seq);
      state.seen.set(msg.seq, now);
      state.serverTs.set(msg.seq, Date.parse(msg.createdAt));
    });
    ws.on("error", (err) => {
      allErrors.push(`c${index}:${port}:${err.message}`);
      if (!state.ready) reject(err);
    });
    ws.on("close", () => {
      if (!finishing) closedUnexpectedly++;
    });
  });
}

for (let i = 0; i < perInstance; i++) {
  clients.push(connectClient(i, portA));
  clients.push(connectClient(perInstance + i, portB));
}
const states = await Promise.all(clients);

const stopSeq = startSeq + targetDeliveries;
await new Promise((resolve, reject) => {
  const timeout = setTimeout(
    () => reject(new Error("Timed out waiting for distributed deliveries.")),
    targetDeliveries * 5_000,
  );
  const poll = setInterval(() => {
    if (states.every((s) => s.seen.size >= targetDeliveries)) {
      clearTimeout(timeout);
      clearInterval(poll);
      resolve();
    }
  }, 100);
});

finishing = true;
const seqSets = states.map(
  (s) =>
    new Set([...s.seen.keys()].filter((k) => k > startSeq && k <= stopSeq)),
);
const expectedSeqs = Array.from(
  { length: targetDeliveries },
  (_, i) => startSeq + 1 + i,
);

let actualObservations = 0;
let missing = 0;
let duplicates = 0;
let outOfOrder = 0;
const latencies = [];
const tsBySeq = new Map();

for (let i = 0; i < states.length; i++) {
  const s = states[i];
  const set = seqSets[i];
  duplicates += s.duplicates;
  outOfOrder += s.outOfOrder;
  for (const seq of expectedSeqs) {
    if (!set.has(seq)) {
      missing++;
      continue;
    }
    actualObservations++;
    const serverMs = s.serverTs.get(seq);
    const recvMs = s.seen.get(seq);
    latencies.push(Math.max(0, recvMs - serverMs));
    if (!tsBySeq.has(seq)) tsBySeq.set(seq, serverMs);
  }
}

latencies.sort((a, b) => a - b);
const cadence = [];
for (let i = 1; i < expectedSeqs.length; i++) {
  const a = tsBySeq.get(expectedSeqs[i - 1]);
  const b = tsBySeq.get(expectedSeqs[i]);
  if (a !== undefined && b !== undefined) cadence.push(b - a);
}

for (const s of states) s.ws.close();

const summary = {
  instances: [
    `127.0.0.1:${portA} (${perInstance})`,
    `127.0.0.1:${portB} (${perInstance})`,
  ],
  totalClients: states.length,
  observedDeliveries: targetDeliveries,
  fromSeq: startSeq + 1,
  throughSeq: stopSeq,
  expectedObservations: states.length * targetDeliveries,
  actualObservations,
  missing,
  duplicates,
  outOfOrder,
  latencyMs: {
    min: latencies[0] ?? 0,
    mean: Number(
      (latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(3),
    ),
    median: percentile(latencies, 50),
    p95: percentile(latencies, 95),
    p99: percentile(latencies, 99),
    max: latencies.at(-1) ?? 0,
    within1000Percent: Number(
      (
        (latencies.filter((l) => l <= 1000).length / latencies.length) *
        100
      ).toFixed(2),
    ),
  },
  cadenceMs: {
    min: Math.min(...cadence),
    max: Math.max(...cadence),
    mean: Number(
      (cadence.reduce((a, b) => a + b, 0) / cadence.length).toFixed(2),
    ),
  },
  clientErrors: allErrors,
  unexpectedlyClosed: closedUnexpectedly,
};

console.log(JSON.stringify(summary, null, 2));
if (
  missing > 0 ||
  duplicates > 0 ||
  outOfOrder > 0 ||
  allErrors.length > 0 ||
  closedUnexpectedly > 0
) {
  process.exit(1);
}
