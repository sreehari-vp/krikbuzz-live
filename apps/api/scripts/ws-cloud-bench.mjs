/**
 * Controlled public WSS benchmark with basic HTTP-midpoint clock-offset
 * estimation. Because HTTP Date headers have 1s resolution and client/server
 * clocks are unsynchronized, this script reports both:
 *   1. offset-adjusted latency (receipt - serverCreatedAt - estimatedOffsetMs)
 *   2. per-ball delivery spread (lastClientReceipt - firstClientReceipt)
 * Delivery spread is clock-independent and reflects true fanout jitter.
 */

const baseUrl = (
  process.env.CLOUD_BASE_URL ?? "https://krikbuzz-live-eohu.onrender.com"
).replace(/\/$/, "");
const wsBaseUrl = baseUrl.replace(/^http/, "ws");
const matchId = process.env.BENCH_MATCH_ID ?? "demo";
const numClients = Number(process.env.BENCH_CLIENTS ?? 50);
const targetDeliveries = Number(process.env.BENCH_DELIVERIES ?? 20);

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  return sorted[
    Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
  ];
}

async function estimateClockOffsetMs() {
  const samples = [];
  for (let i = 0; i < 5; i++) {
    const t0 = Date.now();
    const res = await fetch(`${baseUrl}/api/health`);
    const t1 = Date.now();
    const dateHdr = res.headers.get("date");
    if (!dateHdr) continue;
    const serverSecMs = Date.parse(dateHdr);
    if (!Number.isFinite(serverSecMs)) continue;
    // HTTP Date truncates milliseconds; +500ms centers the 1s bucket.
    const midpoint = (t0 + t1) / 2;
    samples.push(midpoint - (serverSecMs + 500));
    await new Promise((r) => setTimeout(r, 150));
  }
  if (samples.length === 0) return 0;
  samples.sort((a, b) => a - b);
  return Math.round(samples[Math.floor(samples.length / 2)]);
}

const clockOffsetMs = await estimateClockOffsetMs();
const detailRes = await fetch(`${baseUrl}/api/matches/${matchId}`);
if (!detailRes.ok) {
  throw new Error(`Match detail failed: ${detailRes.status}`);
}
const startSeq = (await detailRes.json()).match.latestSeq;

const states = [];
const errors = [];
let unexpectedCloses = 0;
let finishing = false;

function openClient(index) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(
      `${wsBaseUrl}/ws?matchId=${encodeURIComponent(matchId)}&since=${startSeq}`,
    );
    const state = {
      index,
      ws,
      lastSeq: startSeq,
      seen: new Map(),
      serverTs: new Map(),
      duplicates: 0,
      outOfOrder: 0,
      ready: false,
    };
    const timer = setTimeout(
      () => reject(new Error(`c${index} ready timeout`)),
      30_000,
    );
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.type === "ready") {
        state.ready = true;
        clearTimeout(timer);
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
    ws.addEventListener("error", () => {
      errors.push(`c${index}:error`);
      if (!state.ready) {
        clearTimeout(timer);
        reject(new Error(`c${index} ws error`));
      }
    });
    ws.addEventListener("close", () => {
      if (!finishing) unexpectedCloses++;
    });
  });
}

// Connect in gentle waves of 10 to avoid overwhelming free-tier ingress.
for (let i = 0; i < numClients; i += 10) {
  const wave = await Promise.all(
    Array.from({ length: Math.min(10, numClients - i) }, (_, j) =>
      openClient(i + j),
    ),
  );
  states.push(...wave);
}

const stopSeq = startSeq + targetDeliveries;
await new Promise((resolve, reject) => {
  const timeout = setTimeout(
    () => reject(new Error("Timed out waiting for deliveries.")),
    targetDeliveries * 8_000,
  );
  const poll = setInterval(() => {
    if (states.every((s) => s.seen.size >= targetDeliveries)) {
      clearTimeout(timeout);
      clearInterval(poll);
      resolve();
    }
  }, 150);
});

finishing = true;
const expectedSeqs = Array.from(
  { length: targetDeliveries },
  (_, k) => startSeq + 1 + k,
);
let actualObservations = 0;
let missing = 0;
let duplicates = 0;
let outOfOrder = 0;
const adjustedLatencies = [];
const spreadBySeq = [];
const tsBySeq = new Map();

for (const seq of expectedSeqs) {
  const receipts = [];
  for (const s of states) {
    if (!s.seen.has(seq)) continue;
    const recvMs = s.seen.get(seq);
    const serverMs = s.serverTs.get(seq);
    receipts.push(recvMs);
    adjustedLatencies.push(recvMs - serverMs - clockOffsetMs);
    if (!tsBySeq.has(seq)) tsBySeq.set(seq, serverMs);
  }
  if (receipts.length > 0) {
    spreadBySeq.push(Math.max(...receipts) - Math.min(...receipts));
  }
}

for (const s of states) {
  duplicates += s.duplicates;
  outOfOrder += s.outOfOrder;
  for (const seq of expectedSeqs) {
    if (s.seen.has(seq)) actualObservations++;
    else missing++;
  }
  s.ws.close();
}

adjustedLatencies.sort((a, b) => a - b);
spreadBySeq.sort((a, b) => a - b);
const cadence = [];
for (let k = 1; k < expectedSeqs.length; k++) {
  const a = tsBySeq.get(expectedSeqs[k - 1]);
  const b = tsBySeq.get(expectedSeqs[k]);
  if (a !== undefined && b !== undefined) cadence.push(b - a);
}

console.log(
  JSON.stringify(
    {
      endpoint: `${wsBaseUrl}/ws`,
      clients: numClients,
      observedDeliveries: targetDeliveries,
      fromSeq: startSeq + 1,
      throughSeq: stopSeq,
      expectedObservations: numClients * targetDeliveries,
      actualObservations,
      missing,
      duplicates,
      outOfOrder,
      estimatedClockOffsetMs: clockOffsetMs,
      offsetAdjustedLatencyMs: {
        min: adjustedLatencies[0] ?? 0,
        mean: Number(
          (
            adjustedLatencies.reduce((a, b) => a + b, 0) /
            Math.max(1, adjustedLatencies.length)
          ).toFixed(2),
        ),
        median: percentile(adjustedLatencies, 50),
        p95: percentile(adjustedLatencies, 95),
        p99: percentile(adjustedLatencies, 99),
        max: adjustedLatencies.at(-1) ?? 0,
        note: "Approximate: HTTP Date header has 1s resolution.",
      },
      fanoutSpreadMs: {
        min: spreadBySeq[0] ?? 0,
        median: percentile(spreadBySeq, 50),
        p95: percentile(spreadBySeq, 95),
        max: spreadBySeq.at(-1) ?? 0,
        note: "Clock-independent spread between first and last client receipt per ball.",
      },
      cadenceMs: {
        min: Math.min(...cadence),
        max: Math.max(...cadence),
        mean: Number(
          (
            cadence.reduce((a, b) => a + b, 0) / Math.max(1, cadence.length)
          ).toFixed(2),
        ),
      },
      errors,
      unexpectedCloses,
    },
    null,
    2,
  ),
);
process.exit(
  missing > 0 ||
    duplicates > 0 ||
    outOfOrder > 0 ||
    errors.length > 0 ||
    unexpectedCloses > 0
    ? 1
    : 0,
);
