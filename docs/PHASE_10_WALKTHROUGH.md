# Phase 10 walkthrough — Distributed scaling, PWA, Voice Ask, and Wicket Push

## Overview

Phase 10 adds optional **Redis-backed horizontal scaling** (two live backend instances sharing events, leader election with failover, distributed rolling-window rate limits, distributed AI quota coordination, and cross-instance job deduplication), **compact AI commentary batching**, and the three bonus capabilities: **installable offline scorecard PWA**, **Voice Ask the Match**, and **standard VAPID Web Push wicket notifications**. Single-instance mode (`REDIS_ENABLED=false`) remains fully supported.

## Architecture diagrams

### 1. Two-instance distributed architecture

```mermaid
flowchart LR
  FanA[Fan A browser] -->|/ws :4000| API1[API Instance api-1]
  FanB[Fan B browser] -->|/ws :4001| API2[API Instance api-2]
  API1 <-->|Pub/Sub, locks, rate limits, claims| Redis[(Redis 7)]
  API2 <-->|Pub/Sub, locks, rate limits, claims| Redis
  API1 <-->|authoritative state & replay| PG[(PostgreSQL 16)]
  API2 <-->|authoritative state & replay| PG
```

### 2. Simulator leadership and failover

```mermaid
sequenceDiagram
  participant A as api-1 (standby)
  participant B as api-2 (leader)
  participant R as Redis lease lock
  participant PG as PostgreSQL
  B->>R: SET NX PX lock:demo-scheduler (ttl=6000ms)
  R-->>B: OK (leader)
  A->>R: SET NX PX lock:demo-scheduler
  R-->>A: nil (standby)
  B->>PG: simulateOne(demo) + advisory lock
  B->>R: Lua owner-checked PEXPIRE every 2000ms
  Note over B: Process stops or loses lease
  A->>R: SET NX PX lock:demo-scheduler
  R-->>A: OK (takeover)
  A->>PG: Resume from latestSeq without reset
```

### 3. Wicket notification flow

```mermaid
flowchart LR
  Sim[Committed BallEvent wicket=true] --> Claim[Redis claimJob push:match:seq]
  Claim --> DBLog[PushDeliveryLog UNIQUE match,seq,sub]
  DBLog --> Sender[web-push VAPID sender + SSRF allowlist]
  Sender --> SW[Service worker push handler]
  SW --> Click[notificationclick -> safe /match/:id]
```

### 4. Offline scorecard and reconnection

```mermaid
flowchart LR
  Live[useLiveMatch fresh snapshot] --> IDB[IndexedDB public scorecard]
  Offline[Network/5xx error] --> Read[Load cached MatchDetail + savedAt]
  Read --> Banner[Show Offline snapshot — not live]
  Online[Connectivity returns] --> WS[Reconnect /ws?since=lastSeq + REST reconcile]
  WS --> Clear[Update cache & clear offline banner]
```

### 5. Voice Ask the Match flow

```mermaid
flowchart LR
  Mic[Mic button] --> SR[SpeechRecognition en-IN]
  SR --> Input[Populate question input for review]
  Input --> Ask[POST /api/matches/:id/ask]
  Ask --> Ans[Grounded answer + source badge]
  Ans -. optional click .-> TTS[speechSynthesis read aloud]
```

## Key engineering decisions

### Redis event bus & ordering guarantees

- `apps/api/src/lib/redis.ts` creates dedicated `cmd`, `pub`, and `sub` `ioredis` connections with bounded reconnect backoff (capped at `5 s`), namespaced keys (`REDIS_KEY_PREFIX`), and **four atomic Lua scripts**: `RENEW_LOCK_LUA`, `RELEASE_LOCK_LUA`, `ROLLING_RATE_LIMIT_LUA`, and `ACQUIRE_SLOT_LUA`.
- `apps/api/src/cricket/distributedBus.ts` publishes post-commit `ball`, `chat`, `leaderboard`, `commentary`, and `summary` envelopes over Redis Pub/Sub. Origin instances skip their own broadcasts; remote instances deduplicate by bounded `eventId` cache (`MAX_SEEN_IDS = 4,000`). Remote origin tracking uses a `WeakSet<object>` so JSON wire payloads never leak internal metadata (such as `__fromRedis`).
- **PostgreSQL remains authoritative:** Redis Pub/Sub is intentionally treated as non-durable fanout. Reconnecting clients always replay committed deliveries from PostgreSQL via `/ws?matchId=<id>&since=<seq>`.

### Simulator leadership, failover, and distributed safety

- `apps/api/src/cricket/leaderLock.ts` provides `RedisLeaderLock` (`SET NX PX`, owner-checked Lua renew/release, fail-closed on Redis errors) and `LocalLeaderLock` for single-instance mode.
- Existing PostgreSQL advisory locks (`krikbuzz-live`) and unique `(matchId, seq)` remain active as fencing/correctness safeguards beneath the Redis lease.
- `GET /api/health` stays exact `{"status":"ok"}`. `GET /api/ready` returns non-sensitive `{ ready, mode, instanceId, isSimulatorLeader }`.

### Distributed rate limiting & AI coordination

- `RedisRollingRateLimiter` enforces atomic sorted-set rolling windows across all instances for auth (`10 / 15m`), chat user (`5 / 10s`), chat provider RPM, Ask (`10 / 60s`), and push (`20 / 60s`), failing closed when Redis is unreachable.
- `RedisAiCoordinator` shares global/workload RPM, `429` cooldown, expiring concurrency slots (`ACQUIRE_SLOT_LUA`), and atomic `claimJob` locks (`comm:*`, `sum:*`, `push:*`) across instances while PostgreSQL `AiQuotaUsage` remains the durable daily counter store (Pacific Time reset).

### AI commentary optimization & honest coverage math

- Switched `GeminiCommentaryProvider` (`comm-v2`) from verbose per-ball JSON objects to compact pipe-delimited rows (`ballId|ov.b|batter|bowler|runs|batRuns|ext:type|W:dismissal|FH|score`) and capped `maxOutputTokens` at `min(900, 96 * batchSize)`.
- This cuts repeated JSON key overhead (~40% fewer prompt input tokens per delivery).
- **Theoretical vs observed coverage:** At `2 s` cadence (~`43,200` balls/day) with `batchSize=4` (`10,800` batches/day) and conservative free-tier `AI_COMMENTARY_RPD=200` (`AI_GLOBAL_RPD=800`), continuous 24/7 AI commentary covers **~1.9%** of a full 24-hour day (roughly **800 deliveries/day**, ~27 minutes of live ball coverage) before cleanly retaining immediate deterministic `Factual` commentary. Actual provider limits depend on your Google AI Studio project quota.

### PWA, offline scorecard, Voice Ask, and Web Push

- **PWA:** Zero-dependency `apps/web/public/manifest.webmanifest`, three original PNG icons generated programmatically (`icon-192.png`, `icon-512.png`, `icon-512-maskable.png`), and unified `apps/web/public/sw.js` (registered only in production via `import.meta.env.PROD`).
  - API (`/api/*`), WebSocket (`/ws`), and auth responses are **never cached**.
  - Express serves `/sw.js` with `Cache-Control: no-cache, no-store, must-revalidate` so updates propagate cleanly.
- **Offline scorecard:** `apps/web/src/lib/offlineScorecard.ts` stores only public `MatchDetail` snapshots in bounded IndexedDB (`MAX_ENTRIES = 10`, with memory fallback). HTTP 4xx errors (like `404 Match not found`) never trigger offline fallback; network/5xx failures display `Offline snapshot · cached <time> (not live)`.
- **Voice Ask:** `apps/web/src/hooks/useVoiceAsk.ts` wraps browser `SpeechRecognition` / `webkitSpeechRecognition` (`en-IN` default) with review-before-submit transcript population, permission/no-speech errors, cleanup on unmount, text-input fallback, and optional click-triggered `speechSynthesis` playback (no raw audio stored, no paid API).
- **Wicket push:** Additive migration `20261227043000_push_subscriptions` adds `PushSubscription` and `PushDeliveryLog`. `apps/api/src/push/service.ts` uses `import * as webpush from "web-push"` (Node 22 ESM compatible), strict SSRF allowlisting (HTTPS only, legitimate browser push domains only, blocks localhost/private IPs/metadata endpoints), Redis + DB unique deduplication, and `404`/`410` auto-deactivation. Service worker `notificationclick` restricts navigation strictly to `/match/:id` or `/`.

## Windows commands for two-instance local run

```powershell
# 1. Start PostgreSQL and Redis
docker compose up -d
docker compose ps

# 2. Generate VAPID keys (store privately in .env; never commit private key)
cmd /c "npx web-push generate-vapid-keys"

# 3. Apply migrations and build
cmd /c "npm run db:generate && npm run db:migrate:deploy && npm run build"

# 4. Run two backend instances sharing PostgreSQL + Redis (api-1 on :4000, api-2 on :4001)
node apps/api/scripts/start-two-instances.mjs

# 5. Run distributed 50-client benchmark (25 on :4000 + 25 on :4001)
node apps/api/scripts/ws-distributed-load.mjs
```

## Actual verification results (2026-12-27)

- **Quality gates:** `npm run format`, `npm run lint` (`0` errors, `0` warnings), `npm run format:check`, `npm run typecheck`, `npm run test` (**24 files, 132/132 tests passed**), `npm run build` (`index-Dk-NfTnd.js` 380.28 kB / 115.55 kB gzip; `index-BEU7s9bu.css` 39.33 kB / 8.73 kB gzip), and `npm run db:migrate:deploy` (**6 migrations** applied to both `krikbuzz_live` and `krikbuzz_test`).
- **Node 22 ESM fix caught live:** Real production boot caught `import webpush from "web-push"` failing under Node 22 ESM (`SyntaxError`); fixed to `import * as webpush from "web-push"`.
- **Two-instance live smoke check (`api-1` `:4000` + `api-2` `:4001`, zero Gemini calls):**
  - Exact `GET /api/health` → `{"status":"ok"}` on both ports.
  - `GET /api/ready` → `api-1` `isSimulatorLeader: false`, `api-2` `isSimulatorLeader: true` (exclusivity confirmed).
  - `GET /sw.js` → `200`, `Cache-Control: no-cache, no-store, must-revalidate`.
  - `GET /manifest.webmanifest` → `200 application/manifest+json; charset=utf-8`.
  - Cross-instance JWT: signup on `:4000`, `GET /api/auth/me` on `:4001` → `200 true` (synthetic user deleted afterward).
  - Cross-instance reconnect (A → B): disconnected at `seq 2207`, reconnected to `:4001` → `beforeReady: [2208, 2209]`, `afterReady: [2210]`.
- **Two-instance 50-client benchmark (`ws-distributed-load.mjs`):** `25` on `:4000` + `25` on `:4001`, `20` deliveries (`seq` 2238–2257), **1,000/1,000** observations, `0` missing/duplicates/out-of-order, `0` errors, `0` unexpected closes; latency min `13 ms` / mean `27.057 ms` / median `20 ms` / P95 `57 ms` / P99 `62 ms` / max **`62 ms`** (100% ≤ 1,000 ms); cadence min `2,034 ms` / max **`2,095 ms`** / mean `2,064.16 ms`.
- **Real leader failover test:** Terminated active leader `api-2` (`:4001`) at `seq 2264` (cycle 11, innings 1). Standby `api-1` (`:4000`) became leader in **`133 ms`** and committed `seq 2265` in **`1,676 ms`** with zero gaps, duplicates, or score resets.
- **Single-instance reconnect regression (`ws-reconnect.mjs`):** `3` clients, `15` replayed events (`restartCursors: [2275, 2275, 2275]`, `afterRestartLatest: 2279`), `0` missing/duplicates/out-of-order, `0` errors.
- **Secret scan:** `0` matches in `apps/web/dist/assets/*.js` and `apps/web/dist/sw.js`.
- **Dependency audits:** `npm audit` and `npm audit --omit=dev` both report the same **4 high** pre-existing advisories in `prisma -> @prisma/config -> deepmerge-ts/effect`. Zero new advisories from `ioredis` or `web-push`.
- **Status breakdown:**
  - Automated-test verified: Redis bus, locks, distributed rate limits, AI coordinator, push SSRF/dedup/410 cleanup, PWA manifest, offline scorecard cache helper, voice Ask (mocked APIs), spoken playback.
  - Integration-test verified: Two live Node processes, cross-instance WS fanout (1,000/1,000), cross-instance JWT, A→B reconnect, real leader failover, `sw.js` & manifest headers.
  - Blocked (not visually verified): Automated Chrome browser inspection (`DevToolsActivePort` missing). Real microphone recognition and real OS push delivery remain manual browser checks.

## Manual browser verification checklist

1. Open `http://127.0.0.1:4000` (production build) in Chrome/Edge → verify DevTools Application tab shows Manifest (`Krikbuzz Live`) and active Service Worker (`sw.js`).
2. DevTools Network → toggle **Offline** → reload → verify cached scorecard displays with `Offline snapshot · cached <time> (not live)`. Re-enable Online → verify live stream reconnects.
3. Click the **Mic** icon in Ask the Match → allow microphone → speak `"What is the current score?"` → review transcript → press Send → test **Read aloud** / **Stop**.
4. Sign in with VAPID keys configured in `.env` → click **Wicket alerts** → allow permission → wait for a wicket → verify OS notification & click navigation to `/match/demo`.

## Interview preparation Q&A (30 questions)

1. **What is Redis?** An in-memory key-value data store supporting fast atomic commands, TTL expirations, sorted sets, Lua scripts, and Pub/Sub messaging.
2. **Why do we need Redis when PostgreSQL already exists?** PostgreSQL excels at durable transactional storage; Redis excels at ephemeral cross-instance fanout, fast TTL lease locks, and high-frequency shared rate limits.
3. **What is Pub/Sub?** A publish-subscribe messaging pattern where publishers send messages to a channel and all currently subscribed instances receive them immediately without polling.
4. **How do two backend instances share events?** `DistributedEventBus` publishes committed events to Redis channel `<prefix>:events`; the sibling instance skips origin self-echo, deduplicates via `eventId`, and rebroadcasts to its local WebSocket clients.
5. **Why is Redis Pub/Sub not durable?** Messages sent while a subscriber is disconnected are dropped.
6. **How do we recover missing ball events?** Clients always reconnect with `since=<lastProcessedSeq>`, and `ClientSession` replays committed rows straight from PostgreSQL before draining live events.
7. **What is horizontal scaling?** Running multiple stateless API processes behind a load balancer so WebSocket connections and HTTP traffic spread across processes/machines.
8. **What is simulator leadership?** Ensuring only one backend instance runs the automatic cricket demo loop at a time so instances don't fight on every tick.
9. **How does a distributed lock work?** `SET lockKey uniqueToken NX PX ttlMs` acquires atomically; Lua scripts renew or delete the key **only if the stored token matches**.
10. **What happens when the leader crashes?** Without renewal, the lease expires (or releases on graceful `SIGTERM`), and the standby instance acquires leadership and resumes from `Match.latestSeq`.
11. **How do we prevent duplicate ball generation?** Both the Redis lease lock AND PostgreSQL advisory lock (`krikbuzz-live`) + unique `(matchId, seq)` constraint enforce serialization.
12. **How do we prevent duplicate AI expenditure?** `RedisAiCoordinator.claimJob()` uses `SET NX PX` before calling Gemini so two instances don't process the same ball or innings summary twice.
13. **How does distributed rate limiting work?** `ROLLING_RATE_LIMIT_LUA` atomically prunes old timestamps, checks `ZCARD`, and adds the new request inside a Redis sorted set shared by all instances.
14. **How does our shared AI quota manager work?** `AiQuotaManager` checks distributed RPM, cooldown, and concurrency slots in Redis while persisting durable daily request/token totals in PostgreSQL (`AiQuotaUsage`, Pacific Time reset).
15. **What is a Progressive Web App?** A web app with a manifest and service worker enabling installation, standalone display mode, app-shell caching, and offline resilience.
16. **What is a service worker?** A background browser script intercepting network requests, managing offline caches, and receiving Web Push notifications even when tabs are closed.
17. **How does offline scorecard caching work?** `useLiveMatch` saves every fresh public `MatchDetail` to bounded IndexedDB (`offlineScorecard.ts`) and loads it with an explicit `not live` banner on network/5xx failure.
18. **Why should authentication responses never be cached?** Caching `/api/auth/*`, JWTs, or user-specific responses risks leaking private accounts on shared devices and serving stale auth states.
19. **How do we reconnect after offline usage?** `MatchStream` reconnects `/ws?matchId=<id>&since=<lastSeq>`, replays missed balls from PostgreSQL, refreshes authoritative player stats, and clears the offline banner.
20. **What is Web Push?** A W3C standard allowing servers to deliver encrypted push payloads to browser vendor push services (FCM, Mozilla, Apple, WNS) that wake a registered service worker.
21. **What are VAPID keys?** An asymmetric ECDSA keypair identifying your application server to push services without vendor lock-in. Public key goes to the browser; private key stays strictly server-side.
22. **How do wicket notifications reach a closed application?** The browser vendor push service wakes the registered `sw.js` `push` event listener in the background and calls `showNotification()`.
23. **How do we prevent duplicate notifications?** Three layers: Redis `claimJob`, PostgreSQL `PushDeliveryLog` unique `(matchId, ballSeq, subscriptionId)`, and browser notification `tag`.
24. **How does voice recognition work?** `useVoiceAsk` invokes the browser's `SpeechRecognition` / `webkitSpeechRecognition` API (`en-IN` default) and populates the editable input before calling the grounded Ask endpoint.
25. **What happens if voice recognition is unsupported?** The mic button disables cleanly with an accessible tooltip/label while text input remains fully usable.
26. **What are the limitations of our free-tier AI implementation?** Free-tier daily quotas cover ~1.9% of 24/7 per-ball commentary at 2 s cadence; the system gracefully preserves factual commentary and reserves quota for moderation and Ask.
27. **What happens if Redis fails?** Distributed rate limits and leader lock fail closed (simulation pauses rather than running duplicate leaders), PostgreSQL data stays intact, and event bus reconnects with bounded backoff while WS replay recovers missed balls.
28. **How would we support 100,000 concurrent fans?** Multiple horizontally scaled WS gateways behind TLS load balancers, Redis Cluster or sharded channels, read replicas/CDN caching for REST snapshots, connection-level batching, and dedicated worker queues for AI/push.
29. **What are our current scalability bottlenecks?** Single local Redis/PostgreSQL nodes, per-ball detail REST refresh traffic on many viewers, in-process broadcast serialization, and free-tier Gemini RPM/RPD limits.
30. **What would we improve with more development time?** Compact authoritative scorecard delta WS events (eliminating per-ball detail GETs), Redis Streams / transactional outbox for durable cross-instance delivery, automated Playwright E2E/PWA tests, and cloud HTTPS deployment with monitoring.
