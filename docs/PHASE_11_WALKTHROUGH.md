# Phase 11 walkthrough — Final testing, security & Accio compliance audit

## Audit summary

Phase 11 executed an end-to-end compliance, security, reliability, and reproducibility audit on top of clean checkpoint `a1c442a` without changing the stack, redesigning the UI, resetting the development database, enabling paid AI billing, or deploying yet.

- **Real Gemini API calls made during Phase 11:** **`0`** (all live checks ran with `AI_PROVIDER=disabled`).
- **Automated tests:** **24 files, 132/132 passed** after clean `npm ci`.
- **Single-instance `ws-load.mjs`:** 50 clients, 20 deliveries (`seq` 2665–2684), **1,000/1,000**, `0` missing/dup/ooo, latency min `8 ms` / mean `14.218 ms` / median `12 ms` / P95 `26 ms` / P99 `35 ms` / max **`35 ms`**, cadence `2,034–2,059 ms` (mean `2,044.58 ms`).
- **Distributed `ws-distributed-load.mjs`:** 25 clients on `:4000` + 25 on `:4001`, 20 deliveries (`seq` 2630–2649), **1,000/1,000**, `0` missing/dup/ooo, latency min `5 ms` / mean `16.014 ms` / median `12 ms` / P95 `38 ms` / P99 `40 ms` / max **`41 ms`**, cadence `2,033–2,073 ms` (mean `2,044.21 ms`).
- **Single-instance `ws-reconnect.mjs`:** 3 clients, `15` replayed events (`afterRestartLatest: 2698`), `0` errors.
- **Real leader failover:** Killed active leader `api-1` (`:4000`) at `seq 2655` (cycle 12, innings 2); standby `api-2` (`:4001`) became leader in **`87 ms`** and committed `seq 2656` in **`1,344 ms`**.
- **Redis outage fail-closed test:** Verified against unreachable port `127.0.0.1:6399` (zero impact on Docker Redis): `redisReady: false`, `tryAcquire(): false`, `renew(): false`, `rateLimitDecision: { allowed: false, retryAfterSeconds: 5 }` in `8 ms`.

## Findings and severity classification

| ID  | Severity | Finding                                                                                                      | Action taken                                                               |
| --- | -------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| F1  | P1       | `apps/api/src/predictions/routes.ts` used loose `matchIdSchema` (`min(1).max(32)`) vs strict regex           | Tightened to `/^[A-Za-z0-9_-]{1,32}$/`; verified `bad$id` returns `400`    |
| F2  | P2       | `.env.example` had stale comment (`Redis is reserved for later phases`) and duplicate `REDIS_URL` line       | Cleaned comment and removed duplicate entry                                |
| F3  | P2       | 4 high-severity advisories in `prisma@6.19.3 -> @prisma/config@6.19.3 -> deepmerge-ts@7.1.5 / effect@3.21.0` | Documented below; breaking Prisma `8.0.1` upgrade intentionally deferred   |
| F4  | P2       | Offline PWA full reload shows app shell without restoring cached scorecard                                   | Explicitly documented as approved partial implementation                   |
| F5  | P2       | Wicket push actual OS notification delivery unverified                                                       | Explicitly documented as implemented + mock-tested, OS delivery unverified |
| F6  | P2       | Free-tier Gemini quota covers ~1.9% of 24/7 `2 s` per-ball AI commentary                                     | Explicitly disclosed; deterministic `Factual` commentary always available  |
| F7  | P2       | Stateless HS256 JWT has no server-side logout revocation before 12h expiry                                   | Explicitly documented                                                      |
| F8  | P2       | Automated Chrome inspection unavailable (`DevToolsActivePort` missing)                                       | Manual checklist provided below; zero screenshots fabricated               |

## Dependency security analysis

`npm audit --omit=dev` (and full `npm audit`) report the same **4 high-severity** advisories:

- `deepmerge-ts@7.1.5` (`GHSA-ggr8-5vv4-36mx`, stack exhaustion on recursive object graphs)
- `effect@3.21.0` (`GHSA-7589-6fvf-x4pw`, ReDoS in `Schema.TemplateLiteral` compiled regex)
- Propagated through `@prisma/config@6.19.3` → `prisma@6.19.3` (listed as a peer dependency of `@prisma/client@6.19.3`, which is why `--omit=dev` also reports it).
- **Runtime reachability:** HTTP request handlers, WebSocket streaming, authentication, predictions, chat, AI, and analytics do **not** call `@prisma/config`, `deepmerge-ts`, or `effect` on user input. They are invoked by Prisma CLI config/schema tooling during build/migrations.
- **Remediation:** No compatible Prisma 6 patch exists; npm proposes breaking major upgrade `prisma@8.0.1`. Left unforced for Phase 11 stability.

## Scalability bottlenecks for 100,000 concurrent fans

- **WebSocket connection memory & single-node fanout:** 100k TLS sockets exceed one Node process; requires horizontal WS gateway fleet behind L4/L7 load balancers.
- **Per-ball REST detail reconciliation:** Each ball triggers coalesced `GET /api/matches/:id` per viewer; would need compact authoritative scorecard delta WS events or edge/CDN caching.
- **Database write contention & unbounded `Ball` history:** At `2 s` cadence (~43,200 rows/day per match), long-lived deployments need retention/partitioning and read replicas for REST/analytics.
- **Redis single node:** Needs Redis Cluster or managed HA with Streams/transactional outbox if durable cross-instance transport is required.
- **Free-tier AI quotas:** External Gemini RPM/RPD cannot sustain 24/7 per-ball commentary or high chat volume without paid tiers/dedicated moderation queues.
- **Push fanout:** Needs background queue workers (e.g., BullMQ) for large subscriber lists.

## Deployment readiness checklist (for Phase 12)

- **Build command:** `npm ci && npm run build`
- **Migrate command:** `npm run db:migrate:deploy` (requires `DATABASE_URL`)
- **Start command:** `node apps/api/dist/production.js` (serves API, `/ws`, `sw.js`, `manifest.webmanifest`, and SPA from one origin on `PORT`)
- **Required production env vars:** `NODE_ENV=production`, `PORT`, `DATABASE_URL`, `JWT_SECRET` (≥32 random chars), `CORS_ORIGIN`
- **Optional single-instance vs distributed:** Keep `REDIS_ENABLED=false` for single-instance cloud deploy, or set `REDIS_ENABLED=true`, `REDIS_URL`, `REDIS_KEY_PREFIX`, and unique `INSTANCE_ID` with managed Redis.
- **Optional AI / Push:** `AI_PROVIDER=gemini`, `GEMINI_API_KEY`, `AI_*` budget caps; `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.
- **Reverse proxy:** Forward `Upgrade` / `Connection` headers, preserve original `Host` and `Origin`, use HTTPS/`wss://`, and keep proxy idle timeout > `WS_HEARTBEAT_MS` (`25 s`).

## Manual browser verification checklist

1. Load `http://127.0.0.1:4000` at `360px`, `390px`, `768px`, `1280px`, `1440px` — confirm zero horizontal overflow, light/dark toggle, keyboard focus rings, and readable charts.
2. Confirm Voice Ask the Match microphone flow (already manually confirmed by developer) and `Read aloud` / `Stop` controls.
3. Confirm DevTools Application tab lists `Krikbuzz Live` manifest and `sw.js`; note full offline reload shows app shell without restored scorecard (documented partial feature).
4. Optional: configure VAPID keys locally to test real OS wicket notifications.

## 30-question technical walkthrough Q&A

1. **Why this stack?** React 19 + strict TypeScript + Vite give fast typed UI builds; Express 5 + Zod + Pino keep the API minimal and auditable; PostgreSQL + Prisma ensure ACID cricket state; Redis 7 enables multi-instance fanout and locks.
2. **Repository structure?** npm workspaces: `apps/web` (React SPA/PWA), `apps/api` (Express/WS/Prisma/Redis/AI), `packages/shared` (canonical TypeScript contracts).
3. **Database schema?** 13 Prisma models across 6 additive migrations: `User`, `Team`, `Player`, `Match`, `MatchCycle`, `Innings`, `BatterInningsStats`, `BowlerInningsStats`, `Ball`, `Prediction`, `ChatMessage`, `AiQuotaUsage`, `BallCommentary`, `InningsSummary`, `PushSubscription`, `PushDeliveryLog`.
4. **How does authentication work?** `apps/api/src/lib/password.ts` hashes passwords with salted async `scrypt` (`N=16384`); `token.ts` issues HS256 JWTs (`12h`, `issuer`/`audience` checked) via `jose`.
5. **Why is role enforcement server-side?** `requireRole()` in `apps/api/src/routes/auth.ts` reloads `User.role` from PostgreSQL on every protected request so forged client tokens or stale claims cannot escalate privilege.
6. **How does the simulator generate legal deliveries?** `cricket/outcomes.ts` picks weighted outcomes; pure `cricket/rules.ts` applies legal-ball counts, wides, no-balls, free hits, rotation, wickets, and 4-over caps.
7. **How are balls persisted?** `simulateOne()` in `cricket/service.ts` runs a `Serializable` transaction under `pg_advisory_xact_lock('krikbuzz-live', matchId)`, writes immutable `Ball`, updates score/stat projections, and commits before publishing.
8. **How does WebSocket broadcasting work?** `RealtimeServer` (`realtime/server.ts`) subscribes once per process to post-commit publishers (`cricket/events.ts`) and writes canonical JSON frames to match-scoped `ClientSession` sets.
9. **How does reconnect replay work?** Clients connect `/ws?matchId=demo&since=<lastSeq>`. `ClientSession` buffers live events, reads missing committed rows from PostgreSQL in bounded batches, emits `ready`, and drains live events in order.
10. **How are missing/duplicate balls prevented?** Unique `(matchId, seq)`, advisory locks, `ClientSession` high-water + gap repair from PostgreSQL, and client-side sequence checks in `matchStream.ts`.
11. **How are predictions locked?** `submitPrediction()` (`predictions/service.ts`) shares the `'krikbuzz-live'` advisory lock and rejects with `409 OVER_LOCKED` if **any** `Ball` row (legal, wide, or no-ball) exists for that over.
12. **How does prediction settlement work?** `settlePredictionsInTx()` runs atomically inside `simulateOne` on over/innings completion using `PENDING`-filtered `updateMany` calls (`10` exact, `3` adjacent, `0` miss, void unstarted future overs).
13. **How does the leaderboard update?** Post-commit `type: "leaderboard"` WS invalidation triggers clients to refresh `GET /api/matches/:id/leaderboard` (`Prisma.sql` `RANK()` aggregation in `predictions/read.ts`).
14. **How does AI chat moderation work?** `chat/routes.ts` checks auth, match existence, `5 / 10s` rolling rate limit, and provider RPM before calling `GeminiModerationProvider` outside any DB lock (`422` rejected, `503` fail-closed).
15. **How are AI hallucinations prevented?** `ai/context.ts` builds a `RepeatableRead` factual snapshot; `ai/ask.ts` uses pre-provider injection blocking, Zod `referencedFactIds` validation, secret-leak checks, and explicit refusal/factual fallbacks. (Cannot guarantee 0% hallucination, so limitations are documented.)
16. **How is commentary generated asynchronously?** `CommentaryWorker` (`ai/commentary.ts`) queues committed ball events post-commit and batches compact pipe-delimited `comm-v2` prompts outside simulation locks; immediate `Factual` commentary always renders first.
17. **How is the free-tier AI budget protected?** `AiQuotaManager` (`ai/quota.ts`) enforces global/workload RPM, `429` cooldown, concurrency limits, 85% interactive reservation, and persistent PostgreSQL Pacific-time `AiQuotaUsage` counters.
18. **Why use Redis?** Ephemeral cross-instance Pub/Sub fanout, fast TTL lease locks, atomic rolling-window rate limits, and pre-call job claim deduplication — without burdening PostgreSQL.
19. **How do multiple backend instances communicate?** `DistributedEventBus` (`cricket/distributedBus.ts`) publishes envelopes to Redis channel `<prefix>:events`; peers filter origin self-echo and deduplicate by `eventId` using a `WeakSet` to keep wire JSON clean.
20. **How does simulator failover work?** `RedisLeaderLock` (`cricket/leaderLock.ts`) acquires via `SET NX PX` and renews/releases via owner-checked Lua. Measured failover: `87 ms` takeover, `1,344 ms` next committed ball.
21. **What happens if Redis fails?** Verified fail-closed behavior (`p11-redis-outage.mjs`): leader lock stops simulating, distributed rate limits deny (`retryAfterSeconds: 5`), PostgreSQL stays intact, and reconnect backoff restores Pub/Sub.
22. **How do analytics calculations work?** Pure `computeInningsAnalytics()` (`cricket/analytics.ts`) derives Manhattan, Worm, CRR/RRR, phases, scoring distribution, leaders, partnerships, and FOW from a single `RepeatableRead` snapshot with zero LLM calls.
23. **How does voice recognition work?** `useVoiceAsk.ts` wraps browser `SpeechRecognition` (`en-IN` default) to populate the editable Ask input before calling the grounded endpoint, with optional `speechSynthesis` playback.
24. **Current PWA limitations?** Manifest, icons, and `sw.js` app-shell caching work and an open tab keeps its score offline, but a full offline reload does not yet restore the cached IndexedDB scorecard.
25. **Current security limitations?** Stateless JWTs lack server-side logout revocation before 12h expiry; 4 pre-existing high Prisma 6 CLI-chain advisories remain unpatched pending a breaking Prisma 8 migration.
26. **What happens at 100,000 concurrent fans?** Single local nodes would saturate memory, sockets, and REST refresh traffic; scaling requires WS gateway fleets, compact delta events, read replicas/CDN, Redis Cluster, and queued push/AI workers.
27. **Main performance bottlenecks?** Per-ball `GET /api/matches/:id` reconciliation across viewers, single-node Redis/Postgres, and free-tier Gemini RPM/RPD caps.
28. **How was it tested?** 24 Vitest files (132 tests), clean `npm ci`, single & distributed 50-client WS load benchmarks, real process failover, Redis outage fail-closed probe, HTTP/security audit script, and manual voice Ask test.
29. **Notable bugs caught during development?** Serializable `P2034` retry exhaustion in chat burst, refresh starvation during cycle rollover, Node 22 ESM `import * as webpush` crash, missing Redis 7 service in CI, brittle 50 ms `BEGIN`-timestamp flake in `predictions-api.test.ts`, and loose `matchIdSchema` in `predictions/routes.ts`.
30. **Future improvements?** Authoritative compact scorecard delta WS events, full offline reload scorecard restoration, Playwright E2E/PWA tests, server-side JWT blocklist, Redis Streams outbox, and Prisma 8 migration.
