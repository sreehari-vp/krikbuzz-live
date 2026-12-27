# Architecture and API contract

## Current architecture

```mermaid
flowchart LR
  Browser[React + TypeScript SPA] -->|/api via Vite proxy| API[Express API]
  API --> Health[GET /api/health]
  API -->|authentication and cricket transactions| DB[(PostgreSQL via Prisma)]
  Scheduler[Demo scheduler] -->|one delivery per tick| API
  API -. Phase 10 distribution .-> Redis[(Redis)]
  Browser -->|/ws via Vite proxy or same origin| WS[/ws WebSocket/]
  WS -->|bounded replay| DB
  API -->|post-commit ball event| WS
  Shared[Shared TypeScript contracts] -. imported by .-> Browser
  Shared -. imported by .-> API
```

The web and API are separate npm workspaces with independent build configurations and responsibilities. The `shared` package exports health, error, authentication and canonical cricket event contracts, plus the stable demo match ID. In development, Vite forwards `/api` and `/ws` to port 4000. In production, `production.ts` selects production mode before importing the server, and Express serves `apps/web/dist`, REST and WebSocket upgrades on one origin. The backend health endpoint has no database dependency. The frontend match desk reads real match data and subscribes to the selected match.

## Phase 5 live match frontend

```mermaid
sequenceDiagram
  participant Fan as React match page
  participant API as Express REST
  participant Stream as MatchStream
  participant DB as PostgreSQL
  Fan->>API: GET /api/matches/:id
  API->>DB: Repeatable-read detail + latestSeq
  API-->>Fan: MatchDetail snapshot at seq N
  Fan->>Stream: /ws?matchId=id&since=N
  Stream-->>Fan: Persisted N+1.. and live BallEvent
  Fan->>Fan: Apply contiguous ball score and bounded recent feed
  Fan->>API: Coalesced GET detail
  API-->>Fan: Authoritative player stats and lifecycle at same seq
```

`useLiveMatch` owns the selected `MatchDetail`, the last applied cursor, one `MatchStream`, a cancellable detail refresh, and stream status. The homepage fetches a directory through `useMatchDirectory`, prefers `demo`, and gives its selected live state to both `MatchCard` and `MatchCentre`. `/match/:id` initializes from a shareable route and closes its old subscription on route changes or unmount. The REST client checks response shape; `MatchStream` validates ball messages, ignores duplicates and reconnects from the last successfully applied sequence. A ball first applies its authoritative `score` and integer legal-ball count. The event does not contain complete batting, bowling, target or new-cycle team data, so a short detail refresh is coalesced after a burst. One refresh is allowed to finish while later balls queue another. If its snapshot lags, contiguous recent events are reapplied over it without moving the socket cursor backward; an ahead or too-old snapshot is retried. Route changes and unmount abort outstanding requests. The scorecard stays in place with an updating note during ordinary balls. At an innings or cycle handoff, the old score is hidden until the new snapshot supplies team, target and scorecard. The history API is not downloaded on every delivery.

`inningsScores` and current-cycle `result`/`status` are backward-compatible additions to the match summary derived from the existing database records. They let the card show both teams and the actual completed result without inferring the opposing score. Rate displays use the server's values, or the same legal-ball formula for an immediately applied event; `14.2` is overs notation for 86 legal balls, not a decimal number. The visible recent feed is bounded to 12 deliveries and uses factual descriptions; AI commentary remains Phase 8. Player tables are reconciled from the server because the ball event intentionally does not carry full player projections. The selected innings choice stays on a completed innings while new balls arrive and returns to the current innings after a cycle changes.

The client sends no credentials on the public stream. Browser WebSocket Origins are allowed by explicit `CORS_ORIGIN` or matching request Host for a same-origin deployment; a reverse proxy must preserve Host and Origin. The public stream exposes only fictional match data. Cross-origin authentication and richer access rules would need a separate design. Redis fanout and multi-instance scheduler election remain Phase 10. A detail request per ball at the normal two-second cadence is simple and accurate for one demo match, but larger match and fan counts would need a compact authoritative scorecard event or shared client cache to reduce HTTP traffic.

## Phase 2 authentication

```mermaid
sequenceDiagram
  participant Browser
  participant API as Express API
  participant DB as PostgreSQL
  Browser->>API: POST /api/auth/signup
  API->>API: Validate, normalize, scrypt hash
  API->>DB: Insert FAN with unique email
  API-->>Browser: 201 {token, user}
  Browser->>API: GET /api/auth/me with Bearer token
  API->>API: Verify HS256, expiry, issuer, audience
  API->>DB: Load current user and role
  API-->>Browser: 200 {user}
```

The `User` table has UUID id, unique normalized email, display name, salted password hash, FAN/ADMIN role, and creation/update timestamps. Public responses map the internal role enum to lowercase values and exclude the password hash. The PostgreSQL unique index resolves concurrent signup races. Authentication middleware checks the JWT and loads the user for every protected request. Authorization middleware checks that database role and returns 401 for missing identity or 403 for insufficient privilege. The admin-check route verifies this boundary without implementing a simulator.

## Phase 3 persistent cricket engine

```mermaid
erDiagram
  Team ||--o{ Player : owns
  Team ||--o{ Match : plays
  Match ||--o{ MatchCycle : preserves
  MatchCycle ||--|{ Innings : contains
  Innings ||--o{ Ball : records
  Innings ||--o{ BatterInningsStats : projects
  Innings ||--o{ BowlerInningsStats : projects
  Player ||--o{ Ball : participates
  Player ||--o{ BatterInningsStats : bats
  Player ||--o{ BowlerInningsStats : bowls
```

`Team` and `Player` store the two fictional XIs and skills. `Match` keeps the stable public ID `demo`, current cycle/innings, and the last global sequence. `MatchCycle` preserves each game's toss, batting-first team and final result. `Innings` stores the current legal-ball count, score, active players, target, free-hit flag and partnership. `Ball` is an immutable delivery fact with post-delivery score snapshot; `(matchId, seq)` is unique and indexed. Batter and bowler stats are transactionally updated projections for fast scorecards. The initial auth migration is unchanged; the Phase 3 migration only adds cricket tables, indexes, foreign keys and counter checks.

```mermaid
sequenceDiagram
  participant Timer as Scheduler or admin route
  participant Service as Simulation service
  participant Rules as Pure rules engine
  participant DB as PostgreSQL
  participant Events as In-process publisher
  Timer->>Service: simulateOne(matchId)
  Service->>DB: Begin serializable transaction; advisory lock
  Service->>DB: Read current match, innings, players, statistics
  Service->>Rules: choose weighted outcome; apply delivery
  Rules-->>Service: next state and delivery facts
  Service->>DB: Insert Ball; update stats, innings, cycle and seq
  DB-->>Service: Commit
  Service->>Events: Publish canonical ball event
```

The outcome chooser in `cricket/outcomes.ts` uses injected randomness and weights for batter/bowler skill, powerplay, middle/death overs, aggression and chase pressure. It is an understandable fictional simulator, not a calibrated prediction model. The pure `cricket/rules.ts` applies legal-ball counting, extras, strike rotation, dismissals, free hits, bowling limits and result rules independently of PostgreSQL. Wides and no-balls add one extra and do not consume a legal ball. A no-ball can also credit batter runs. Bowled, caught and LBW count for the bowler; the supported striker run-out does not. Byes, leg-byes, complex run-outs and super overs are outside this phase.

```mermaid
stateDiagram-v2
  [*] --> FirstInnings
  FirstInnings --> SecondInnings: 120 legal balls, 10 wickets or other completion
  SecondInnings --> CompletedCycle: target reached, 120 legal balls or 10 wickets
  CompletedCycle --> FirstInnings: create next cycle immediately
```

The first innings target becomes its score plus one. The chase stops as soon as the target is reached. A completed cycle keeps both innings, every ball and the result. The next cycle is created in the same transaction as the final ball, while `Match.latestSeq` continues increasing. Future predictions must key on `(matchId, cycle, innings, over)` so repeated demo cycles cannot collide. `over` in a ball event is zero-based; `ball` is the next legal position 1–6 and repeats after an illegal delivery. `score.overs` is display notation derived from an integer legal-ball count, never a decimal quantity used for arithmetic.

The server's `DemoScheduler` starts automatically outside tests at a default 2,000 ms interval, schedules the next tick only after the previous one settles, backs off after failures, and stops before database disconnect. It seeds the demo if missing and recovers the persisted score after restart. One process queues manual and automatic requests by match. A PostgreSQL transaction advisory lock serializes match writers across connections; serializable transactions have bounded conflict retries, and the unique match/sequence index is a final guard. This protects stored state, but multiple API replicas would each start a scheduler: leader election or a shared job coordinator remains a Phase 10 scaling task. The in-process event publisher runs only after commit; PostgreSQL history remains the durable recovery source if a process dies before publication.

`GET /api/matches` returns `{ matches: [...] }`, `GET /api/matches/:id` returns `{ match }`, and `GET /api/matches/:id/balls?since=<seq>` returns exactly `{ balls: [...] }` with all events strictly after `since` in ascending order. `POST /api/matches/:id/simulate` is a bodyless admin-only one-delivery command returning `{ ball }`. Unknown matches return 404 and invalid `since` values return 400. A match detail contains current-cycle innings and scorecards, recent balls, fall of wickets, partnership, target and rates. Rates use legal balls, with `null` for undefined zero-denominator values. History is retained without deletion; at a two-second interval one demo can create up to roughly 43,200 ball rows a day. WebSocket replay now uses bounded batches; the unbounded REST history response remains a growth limitation.

## Phase 4 WebSocket transport

```mermaid
sequenceDiagram
  participant Simulator
  participant PG as PostgreSQL
  participant Publisher as Post-commit publisher
  participant WS as WebSocket server
  participant Client
  Simulator->>PG: Commit ball, score and increasing seq
  PG-->>Simulator: Commit successful
  Simulator->>Publisher: Canonical BallEvent
  Publisher->>WS: Publish by matchId
  WS->>Client: JSON ball event
  Client->>WS: Reconnect /ws?matchId=demo&since=lastProcessedSeq
  WS->>PG: Read bounded indexed batches after cursor
  PG-->>WS: Ordered persisted balls
  WS->>Client: Replay balls, then ready, then live balls
```

`RealtimeServer` attaches a no-server `ws` instance to the existing HTTP listener. Upgrade validation checks exact path and query, existing match, non-future cursor and allowed browser Origin (configured or same Host). Missing `since` means zero and replays from the beginning. The public stream needs no JWT and accepts no application messages. A match-keyed registry holds active sessions. The Phase 3 publisher is subscribed once per API process and emits only after the transaction commits; a failed client cannot roll back the simulator.

`ClientSession` is registered before its replay high-water query, so concurrent publications are buffered. It reads rows where `seq > cursor` in bounded indexed batches through that high-water value, deduplicates buffered overlap, and drains live events in order. If a later publication exposes a sequence gap, it reads missing committed rows from PostgreSQL before sending the later event. Missing persisted data closes the stream for reconnect rather than silently skipping a ball. The `ready` control message follows initial replay. The persisted match-detail snapshot now uses a repeatable-read transaction so `latestSeq`, scorecards and recent balls describe one database snapshot for Phase 5's REST-then-WS flow.

Socket output and replay buffers have independent limits; a slow consumer closes with retryable code 1013. A shared 25-second ping/pong interval removes stale sockets. Shutdown stops upgrades and the simulator, closes sessions, clears the timer and publisher subscription, then disconnects PostgreSQL. Metrics stay internal to the process. The browser `MatchStream` uses native WebSocket, last-processed-sequence reconnect, gap detection, bounded jittered backoff and lifecycle cleanup; Phase 5 now mounts it through `useLiveMatch`.

This is a **single-instance realtime deployment**. PostgreSQL gives durable replay, but the in-process publisher does not broadcast to clients attached to other API replicas. Phase 10 needs Redis fanout, a single scheduler leader and sequence-gap repair after lost Pub/Sub messages. Redis Pub/Sub is not durable replay storage. A reverse proxy must forward WebSocket upgrades and preserve browser Origin; use `wss://` behind HTTPS. See [Phase 4 walkthrough](docs/PHASE_04_WALKTHROUGH.md) for tests and load measurements.

## Phase 6 predictions and realtime leaderboard

- **Model & constraints:** Additive migration `20261226125000_predictions_leaderboard` adds `Prediction`, `PredictionBucket` (`0-5`, `6-10`, `11+`), and `PredictionStatus` (`PENDING`, `SETTLED`, `VOID`), unique per `(userId, cycleId, inningsId, over)`, plus `CHECK` constraints enforcing over `0..19`, non-negative `actualRuns`, points in `(0, 3, 10)`, and status/field invariants. `Ball(inningsId, over)` is indexed for fast locking and settlement.
- **Concurrency & locking:** `submitPrediction`, `simulateOne`, and `settleCompletedOver` share `pg_advisory_xact_lock(hashtext('krikbuzz-live'), hashtext(matchId))`. Any committed `Ball` (legal, wide, or no-ball) locks the over. An optional `cycle` field guards against stale-cycle clicks without becoming mandatory.
- **Settlement:** `settlePredictionsInTx` runs atomically inside `simulateOne` on `overComplete` or `inningsComplete`, using at most three batched `updateMany` calls per over (filtered by `status = 'PENDING'` for strict idempotency). Started partial overs settle on `SUM(Ball.runs)` (batter runs + extras); unstarted future overs are voided.
- **Realtime:** Post-commit `publishLeaderboardUpdated` broadcasts `{ type: "leaderboard", ... }` to live non-replaying sockets only, bypassing `ClientSession`'s ball buffer and `lastSent` cursor. Clients refresh authoritative REST state on invalidation and on reconnect.
- **Leaderboard:** `GET /api/matches/:id/leaderboard` runs a single parameterized SQL aggregation over `SETTLED` predictions joined with `User.name` (`scope: "match_cumulative"`), using `RANK() OVER (ORDER BY totalPoints DESC, correctPredictions DESC)` with alphabetical display tie-breaking and optional `currentUserEntry`.

## Phase 7 realtime fan chat and AI moderation

- **Model & ordering:** Additive migration `20261226133500_fan_chat` adds `Match.latestChatSeq` and `ChatMessage` (unique `(matchId, seq)`, indexed for cursor pagination and user association, with `CHECK` constraints on length, sequence, and optional `cycle`). Chat stays scoped to `matchId` across demo cycles.
- **Separate lock namespace:** `persistApprovedChatMessage` acquires `pg_advisory_xact_lock(hashtext('krikbuzz-chat'), hashtext(matchId))` inside a `Serializable` transaction (with up to 5 retries on `P2034`/`P2002`), independent of `'krikbuzz-live'` ball simulation.
- **Moderation & rate limit:** `RollingWindowRateLimiter` (bounded in-memory single-instance implementation behind replaceable `ChatRateLimiter`) enforces 5 attempts per 10 seconds per user before moderation (counting rejected attempts). `GeminiModerationProvider` calls the free-tier Gemini API outside DB transactions/locks and fails closed (`503`) on missing keys, quota `429`, timeouts, or invalid output. Rejected messages (`422`) are never stored or broadcast.
- **Realtime & recovery:** Post-commit `publishChatMessage` broadcasts non-ball `{ type: "chat", matchId, message }` events only to live matching sockets, bypassing ball replay cursors. `useMatchChat` merges REST history (`GET /api/matches/:id/chat?since=<seq>`) and live WS events by durable `message.id` (bounded to 200 client-side messages).

## Phase 8 AI match intelligence

- **Schema:** Additive migration `20261226141000_ai_match_intelligence` adds `AiQuotaUsage` (daily persistent counters keyed by Pacific-time `dateKey` + `workload`), `BallCommentary` (unique `(ballId, promptVersion)` and `(matchId, ballSeq, promptVersion)`), and `InningsSummary` (unique `(inningsId, promptVersion)`).
- **Shared quota manager:** `AiQuotaManager` coordinates `moderation > ask > summary > commentary`, enforcing concurrency, global/workload RPM, persistent RPD, cooldown on HTTP `429`, and 85% global daily reservation for interactive features.
- **Grounded Ask:** `buildGroundedMatchContext` reads a `RepeatableRead` snapshot reusing existing cricket helpers. `AskMatchService` validates Zod `referencedFactIds` against `context.facts`, blocks prompt injection and secret leaks, caches by `(matchId, cycle, innings, asOfSeq, promptVersion, model, normalizedQuestion)` with in-flight deduplication, and falls back to explicit `factual`/`refusal` responses.
- **Async commentary & summaries:** `CommentaryWorker` batches post-commit balls (`AI_COMMENTARY_BATCH_SIZE=4`), validates exact `ballId` mapping, preserves immediate factual commentary, persists `BallCommentary`, and emits non-ball `type: "commentary"` WS events. `InningsSummaryService` generates idempotent completed-innings summaries with up to 3 deterministic highlights and emits non-ball `type: "summary"` events.

## Phase 9 deterministic cricket analytics

- **Pure engine & snapshot API:** `apps/api/src/cricket/analytics.ts` computes per-over Manhattan/Worm/CRR/RRR progression, Powerplay/Middle/Death phases, mutually exclusive scoring distributions, batting/bowling leaders (preserving authoritative bowler wickets), partnerships, fall of wickets, and explicit-denominator key insights inside a single `RepeatableRead` PostgreSQL transaction. Zero AI/LLM calls; no extra Prisma migration required (reuses existing `Ball` indexes).
- **Caching:** Bounded 60-entry `Map` plus `inFlightAnalytics` deduplication. Completed cycles cache immutably under a `done` key and report that cycle's final `latestSeq`; live cycles key by `match.latestSeq`.
- **Frontend:** Zero-dependency accessible React SVG charts (`ManhattanChart`, `WormChart`, `RunRateChart`) and breakdown panels under `apps/web/src/components/analytics/`, styled with existing semantic light/dark CSS tokens. `useMatchAnalytics` fetches only while the `Analytics` tab is visible, coalescing updates every `1.5 s` from the single existing `useLiveMatch` WebSocket stream.

## Phase 10 distributed scaling and bonus features

- **Redis integration (`apps/api/src/lib/redis.ts`):** Dedicated `cmd`, `pub`, and `sub` `ioredis` connections with bounded reconnect backoff, namespaced keys, and atomic Lua scripts (`RENEW_LOCK_LUA`, `RELEASE_LOCK_LUA`, `ROLLING_RATE_LIMIT_LUA`, `ACQUIRE_SLOT_LUA`). Single-instance mode stays available via `REDIS_ENABLED=false`.
- **Event bus (`apps/api/src/cricket/distributedBus.ts`):** Post-commit Redis Pub/Sub distribution for `ball`, `chat`, `leaderboard`, `commentary`, and `summary`. Origin filtering + bounded `eventId` dedup + `WeakSet` tracking keep wire JSON clean. PostgreSQL remains the durable replay source.
- **Simulator leadership (`apps/api/src/cricket/leaderLock.ts`):** `RedisLeaderLock` (`SET NX PX` + owner-checked Lua renew/release) ensures one automatic simulator leader across replicas while PostgreSQL advisory locks and unique `(matchId, seq)` remain active. `GET /api/ready` reports non-sensitive readiness/leader status while `GET /api/health` remains exact `{"status":"ok"}`.
- **Distributed limits & AI coordination (`apps/api/src/lib/distributedRateLimit.ts`):** Atomic Redis rolling-window limits for auth, chat (5/10s combined across instances), chat provider RPM, Ask, and push; fail-closed on Redis errors. `RedisAiCoordinator` coordinates RPM, cooldown, expiring concurrency slots, and `claimJob` deduplication while PostgreSQL `AiQuotaUsage` persists daily counters.
- **Compact commentary (`comm-v2`):** Pipe-delimited input rows reduce redundant JSON key tokens (~40% smaller prompt per delivery) while preserving immediate `Factual` fallback.
- **PWA, offline scorecard, Voice Ask, Web Push:** Zero-dependency `manifest.webmanifest`, generated PNG icons, unified production-only `sw.js` (never caches `/api/*`, `/ws`, or auth; safe `/match/:id` push click routing), bounded IndexedDB public scorecard cache (`offlineScorecard.ts`), browser `SpeechRecognition` (`en-IN`) + optional `speechSynthesis` (`useVoiceAsk.ts`), and VAPID Web Push (`PushSubscription` + `PushDeliveryLog` migration, strict SSRF host allowlist, Redis+DB dedup, `404`/`410` auto-deactivation).

## Implemented choices

- Root npm workspaces coordinate install, scripts and shared dependency linking.
- Strict TypeScript settings are shared for Node packages; Vite uses strict browser-specific settings.
- `app.ts` constructs middleware and routes for test imports. `server.ts` owns the listener and signal shutdown.
- Zod validates phase-required environment settings at startup. Future secrets are optional.
- Helmet sets standard response security headers. CORS permits configured origins; credentials are disabled. Pino HTTP logs method/path and status while redacting authorization and cookie headers.
- JSON input is limited to 100kb by default. JSON errors are consistently shaped as `{ error: { code, message } }`; internal errors get generic client text.
- PostgreSQL 16 and Redis 7 are local Compose services with named volumes and health checks. Prisma 6 manages User and cricket models with two additive migrations. Redis is reserved for later phases.
- Design tokens use semantic CSS variables, which Tailwind exposes as named colors. The light theme overrides those variables.

## Planned data and delivery architecture

`User`, `Match`, `MatchCycle`, `Innings`, `Ball`, `Team`, `Player` and scorecard projections are implemented. Future entities include `Prediction` and `ChatMessage`. A user will own predictions and chat messages; a prediction will reference a match and cycle. Their exact fields and constraints remain undecided.

Clients reconnect to `/ws?matchId=<id>&since=<seq>`. Phase 4 implements persisted replay and in-process broadcast as described below. Redis Pub/Sub remains planned for fanout across API instances; PostgreSQL remains the durable event source.

Prediction submissions use innings, over and one of `0-5`, `6-10`, `11+`. The server will close each prediction window before the over begins and enforce uniqueness/locking transactionally, using server time and persisted match state as authority.

AI answers will be grounded in current match state and selected delivery history, with explicit context limits and safe fallbacks. The AI provider will not be treated as an authoritative score source. User chat content will be validated and moderated before storage/broadcast.

## Security and scaling

Phase 2 hashes passwords with salted asynchronous scrypt, validates auth bodies, limits auth attempts per IP, verifies JWT signatures and current database roles, and redacts sensitive headers from request logs. Phase 3 validates cricket route inputs, checks admin role on manual simulation, uses database constraints and transactions, and exposes no secrets in ball events. Phase 4 validates WebSocket upgrades, checks browser Origins, limits connections, upgrade rate, replay memory and socket output queues, and treats the public stream as read-only. Source limits use the socket's remote address, not untrusted `X-Forwarded-For`; a trusted reverse proxy deployment must revisit that policy. JWT secrets remain server-only. The auth rate limiter is in memory, so horizontal API replicas will need a shared rate-limit store. Future replicas can share PostgreSQL persistence and Redis event fanout. Sticky sessions are not a substitute for cross-instance message distribution.

## Trade-offs

Express is intentionally small and familiar for a solo developer walkthrough. A single API serves static production assets to support one public URL, at the cost of tying frontend static delivery to API deployment. The cricket schema stores both immutable ball facts and current score/stat projections so each tick and scorecard avoid scanning all historical balls. Health checks report process availability only, not dependency readiness, so they remain available when infrastructure is down. Session storage restores login in one browser tab, but browser-accessible tokens carry XSS risk; client logout clears local state without revoking an issued JWT before its 12-hour expiry.

## Mandatory API contract

The routes below are the stable competition contract. Health, signup/login, match REST, WebSocket streaming, live scoreboard, over predictions, realtime leaderboard, fan chat with AI moderation, and AI Ask/commentary/summaries are implemented through Phase 8.

| Method | Path                                 | Phase 3 status / contract                                                            |
| ------ | ------------------------------------ | ------------------------------------------------------------------------------------ |
| GET    | `/api/health`                        | Implemented; exact body `{ "status": "ok" }`                                         |
| POST   | `/api/auth/signup`                   | Implemented; body `{ email, password, name }`; 201 `{ token, user }`                 |
| POST   | `/api/auth/login`                    | Implemented; body `{ email, password }`; 200 `{ token, user }`                       |
| GET    | `/api/matches`                       | Implemented; `{ matches: [...] }`                                                    |
| GET    | `/api/matches/:id/balls?since=<seq>` | Implemented; history `{ balls: [...] }`                                              |
| WS     | `/ws?matchId=<id>&since=<seq>`       | Implemented; canonical `type: "ball"` and increasing integer `seq`                   |
| POST   | `/api/matches/:id/predictions`       | Implemented (fan Bearer token); body `{ innings, over, bucket }`; optional `cycle`   |
| GET    | `/api/matches/:id/leaderboard`       | Implemented (public); cumulative `RANK()` leaderboard                                |
| POST   | `/api/matches/:id/chat`              | Implemented (authenticated); body `{ text }`; 5/10s rate limit; abusive returns 422  |
| POST   | `/api/matches/:id/ask`               | Implemented (public, 10/min rate limit); grounded `{ answer, source, asOfSeq, ... }` |
| POST   | `/api/matches/:id/simulate`          | Implemented; admin only, one delivery, `{ ball }`                                    |

Protected requests use `Authorization: Bearer <token>`. The permanent demo match ID is `demo`.

Phase 2 also implements `GET /api/auth/me` returning `{ user }` for a valid Bearer token and `GET /api/auth/admin-check` returning 204 for admins, 403 for fans. The latter verifies role middleware without adding simulator behavior.

Phase 3 also implements `GET /api/matches/:id` returning `{ match }` for detailed current state. Phase 4 adds the public read-only `WS /ws` stream. It sends canonical persisted ball events and a distinct `{ type: "ready", matchId, seq }` control message after the initial replay boundary. Phase 6 adds `GET /api/matches/:id/predictions/eligibility`, authenticated `GET /api/matches/:id/predictions/me`, and the non-ball `type: "leaderboard"` WebSocket invalidation notification. Phase 7 adds public `GET /api/matches/:id/chat` and the non-ball `type: "chat"` WebSocket event. Phase 8 adds `GET /api/matches/:id/commentary`, `GET /api/matches/:id/innings/:innings/summary`, admin-only `GET /api/ai/metrics`, and non-ball `type: "commentary"` / `type: "summary"` WebSocket events.

## Frontend design direction

Krikbuzz Live is a match-first, information-dense cricket platform inspired by ESPNcricinfo and Cricbuzz. Light theme is the default. Avoid marketing landing pages, oversized hero sections and generic SaaS dashboard aesthetics.
