# Krikbuzz Live

**Every Ball. Every Fan. Live.**

Krikbuzz Live is an original cricket match centre built for Accio Full Stack Developer Round 2. The approved match-first interface streams the persistent, continuously cycling T20 demo match from PostgreSQL over WebSockets.

- **Live deployment (single-instance, `REDIS_ENABLED=false`):** https://krikbuzz-live-eohu.onrender.com
- **Repository:** https://github.com/sreehari-vp/krikbuzz-live
- **Evaluator fan account:** Provisioned via `/signup` as `Accio Evaluator` (`fan` role only, no admin access). Credentials are stored locally in Git-ignored `.env.evaluator.local` pending developer review before publishing, or evaluators may register any new fan account directly via `/signup`.

## Stack

- React, TypeScript strict mode, Vite, Tailwind CSS, React Router, Lucide, Framer Motion-ready frontend
- Node.js 22 LTS, TypeScript strict mode, Express 5, Zod, Pino, Helmet, ws
- npm workspaces, PostgreSQL, Prisma 6, Redis, Docker Compose, scrypt password hashing, jose JWTs
- Vitest, Supertest, React Testing Library, ESLint, Prettier, GitHub Actions

## Prerequisites

- Node.js 22 LTS (npm is included)
- Docker Desktop or Docker Engine with Compose, only when starting local infrastructure

## Install and run

```bash
npm install
Copy-Item .env.example .env # PowerShell; use cp .env.example .env on macOS/Linux
npm run dev
```

The web app runs at http://127.0.0.1:5173 and the API at http://localhost:4000. The Vite development server proxies `/api` and WebSocket `/ws` to the API. Allow both local browser origins in `CORS_ORIGIN` as shown in `.env.example`. The API health endpoint is `GET /api/health` and responds with exactly `{ "status": "ok" }`. PostgreSQL is required for match simulation, replay and authentication; `JWT_SECRET` of at least 32 characters is required for authentication. Health remains independent of database connectivity.

## Environment

`.env.example` lists local settings. Copy it to `.env`, set `DATABASE_URL` and a random `JWT_SECRET`, and keep it untracked. The API requires both in production. Vite only receives the optional public `VITE_API_BASE_URL`; keep database and JWT settings server-side. If another PostgreSQL server owns port 5432, set `POSTGRES_PORT=5433` and use that port in both database URLs.

## Local infrastructure

```bash
docker compose up -d
docker compose ps
docker compose down
```

Named volumes retain PostgreSQL and Redis data. The User and cricket migrations are committed. Apply them and generate Prisma Client before using database-backed routes:

```bash
npm run db:generate
npm run db:migrate:deploy
npm run db:seed:demo
npm run test:ws:load
npm run test:ws:reconnect
```

`db:seed:demo` is idempotent and also runs automatically during normal API startup. It creates two fictional teams, 22 players and the stable `demo` match without resetting progress or touching users. Use `npm run db:migrate:dev -- --name <new_migration_name>` only when developing a new schema change; deployments run `npm run db:migrate:deploy` with `DATABASE_URL` supplied by the environment. Never reset an existing database. To seed local accounts, fill all four `SEED_*` email/password values in `.env` and run the separate `npm run db:seed`. That seed is disabled in production. A production admin is created deliberately by an authorized database operator changing a registered user's role to `ADMIN` after verifying identity; public signup always creates `FAN`.

Integration tests require a separate `krikbuzz_test` database and `TEST_DATABASE_URL` pointing to it. Apply both committed migrations there by setting `DATABASE_URL` to the test URL for `npm run db:migrate:deploy`, then restore the development URL. Tests insert only into the dedicated test database and never reset the development database. CI creates its own PostgreSQL service, deploys migrations and disables the background scheduler.

## Commands

```bash
npm run dev
npm run build
npm run start
npm run lint
npm run typecheck
npm run test
npm run format
npm run format:check
npm run db:seed:demo
```

`npm run start` builds and runs `apps/api/src/production.ts`, which selects production mode before the API imports its configuration. It serves the API, WebSocket stream and built SPA from one origin on `PORT`, even when a local `.env` contains `NODE_ENV=development`. The web development server proxies `/api` and `/ws`. Run the load command with the application already running at normal cadence; the reconnect command starts and restarts its own temporary API on port 4104. Stop other API schedulers before the reconnect command because Phase 4 has no distributed leader election.

## Feature status

Implemented: responsive match desk, theme toggle, live match list and selected scorecard, API connectivity and stream status, health endpoint, PostgreSQL-backed authentication, account pages, persistent T20 demo simulation, match listing/detail/history APIs, admin-only one-delivery control, public read-only WebSocket streaming with ordered replay, over predictions with atomic settlement and history, realtime cumulative fan leaderboard, realtime fan chat with rolling 5/10s rate limiting and free-tier Google Gemini moderation, AI match intelligence (grounded Ask the Match, compact batched async ball-by-ball commentary with factual fallback, completed innings summaries, and persistent shared free-tier quota management), live deterministic cricket analytics (zero-dependency SVG Manhattan, Worm, Run-rate charts, phase breakdown, scoring distribution, batting/bowling leaders, partnerships, and fall of wickets), optional Redis-backed distributed scaling (two-instance event bus, leader lock + failover, atomic distributed rate limiting, AI quota/job coordination), installable offline scorecard PWA, Voice Ask the Match (`SpeechRecognition` + optional `speechSynthesis`), and standard VAPID Web Push wicket alerts.

Implemented and deployed (single-origin cloud live at https://krikbuzz-live-eohu.onrender.com; local distributed Redis mode verified separately). See known limitations below for disclosed partial items.

### Production deployment verification (2026-12-27)

- **Stack deployed:** Render Free Node.js 22 web service (Singapore) + Supabase PostgreSQL 17.12 Session Pooler (`port 5432`, Tokyo) + Google Gemini free tier (`gemini-3.5-flash-lite`) + single-origin HTTPS/WSS (`REDIS_ENABLED=false` in production; Redis two-instance scaling is verified locally).
- **Verified endpoints:** `GET /api/health` → exact `{"status":"ok"}` (`200`, `813 ms`), `/`, `/match/demo`, `/predictions`, `/leaderboard` (`200`), unknown `/api/does-not-exist` (`404`), `/api/matches/demo` real state, `/api/matches/demo/analytics` (`141 === 141`), `/api/matches/demo/commentary` (`ai: 4`, `factual: 11`).
- **Verified live AI:** Safe chat (`201`, `2,339 ms`), abusive chat (`422`, `1,319 ms`), grounded Ask (`200`, `source: "ai"`, `asOfSeq: 104`), prompt-injection refusal (`200`, `source: "refusal"`).
- **Verified predictions & leaderboard:** Over 17 prediction (`201`), duplicate (`409 DUPLICATE_PREDICTION`), automatic settlement on live cloud leaderboard (`Accio Evaluator` Rank #2, `3` pts adjacent; zero emails/hashes leaked).
- **Initial public 50-client WSS benchmark (`SIMULATION_INTERVAL_MS=2000`, `seq 150–169`):** `20` deliveries, **1,000/1,000** observations, `0` missing/duplicate/out-of-order, `0` errors, reconnect replay verified (`[168, 169]` before `ready`). Latency (local↔Render clock clamped at `0`): min `0 ms`, mean `25.48 ms`, P95 `0 ms`, P99 `790 ms`, max `2,384 ms` (`99%` ≤ `1 s`). Cadence: `3,230–3,457 ms` (mean `3,289.05 ms`).
- **Tuned public 50-client WSS benchmark (`SIMULATION_INTERVAL_MS=1200`, `seq 366–385`):** `20` deliveries, **1,000/1,000** observations, `0` missing, `0` duplicates, `0` out-of-order, `0` errors, `0` unexpected closes.
  - **Cadence (3-second target MET):** min `2,433 ms`, mean **`2,562.42 ms`**, max **`2,914 ms`**.
  - **Offset-adjusted latency (1-second target NOT fully met):** median `699 ms`, mean `1,083.21 ms`, P95 `3,746 ms`, P99 `6,907 ms`, max `8,576 ms` (approximate; HTTP `Date` header has 1-second resolution).
  - **Clock-independent fanout spread** (`last - first` client receipt per ball): median **`14 ms`**, P95 `5,073 ms`, max `6,622 ms`.
- **Local vs cloud benchmarks (kept distinct):** Local single-instance (`50` clients, `1,000/1,000`, max `35 ms`, max cadence `2,059 ms`) and local two-instance Redis (`25+25` clients, `1,000/1,000`, max `41 ms`, max cadence `2,073 ms`, real failover `1,344 ms`) measure loopback performance and do not represent public Render Free internet latency.
- **Cloud DB baseline:** `12 MB` (`149` balls, `148` commentaries, `1` summary, `2` predictions, `2` chats, `2` users, `40` Gemini calls / `10,670` tokens / `$0.00`).
- **Evaluator fan account:** Display name `Accio Evaluator`, email `accio-evaluator-32c98952@example.test` (`fan` role only; password kept locally in Git-ignored `.env.evaluator.local` for developer review before sharing in submission notes, or evaluators can register any new fan account via `/signup`). No privileged admin credentials are exposed.

### Known limitations (disclosed)

- **AI commentary (free-tier quota):** Immediate deterministic `Factual` commentary covers every ball; continuous 24/7 AI commentary for every delivery (~43,200 balls/day) exceeds free-tier Gemini daily quotas (~1.9% theoretical coverage at `AI_COMMENTARY_RPD=200`).
- **Offline PWA (partial bonus):** Service worker registers and serves the app shell offline, and an already-open tab retains its displayed score; a full offline page reload loads the app shell without restoring the cached scorecard.
- **Voice Ask the Match:** Manually verified working in the browser by the developer (`en-IN` default, editable transcript, optional `speechSynthesis`).
- **Wicket push notifications:** API, SSRF allowlist, Redis+DB deduplication, and `410` cleanup are automated-test verified; actual OS notification delivery remains unverified.
- **Prisma CLI advisories:** 4 pre-existing high-severity advisories remain in `prisma@6.19.3 -> @prisma/config@6.19.3 -> deepmerge-ts@7.1.5 / effect@3.21.0` (not invoked by runtime request handlers; breaking Prisma 8 upgrade deferred).

### Cricket simulation and APIs

`GET /api/matches` returns `{ matches: [...] }`; `GET /api/matches/demo` returns `{ match }` with the current scorecard; `GET /api/matches/demo/balls?since=<seq>` returns exactly `{ balls: [...] }` in ascending sequence order and includes all later cycles. `since` defaults to zero and must be a non-negative safe integer. A bodyless `POST /api/matches/demo/simulate` advances one delivery and returns `{ ball }`; a valid admin Bearer token is required. Unknown matches return 404. The health endpoint remains independent of PostgreSQL.

The automatic demo loop defaults to one delivery every 2,000 ms after the previous tick completes. `SIMULATION_ENABLED=false` disables it for maintenance; `SIMULATION_INTERVAL_MS` accepts 50–3,000 ms, with 2,000 ms recommended for normal use. Tests use `NODE_ENV=test`, which disables automatic startup. The loop resumes persisted state after restart and immediately opens a new cycle when a two-innings match completes. The public ID remains `demo`; its `seq` never resets. A ball's `over` is zero-based, `ball` is the next legal position from 1–6, and illegal deliveries can repeat that position. `score.overs` is display notation derived from integer legal balls.

Supported outcomes are 0, 1, 2, 3, 4 and 6 batter runs; one-run wides and no-balls; bowled, caught, LBW and striker run-out with no completed runs; free-hit restrictions; strike rotation; 20-over innings; and a four-over bowler limit. Byes, leg-byes, complex run-outs, super overs and scientifically calibrated probabilities are not implemented. API rates are calculated from legal balls and return `null` when undefined. The simulator uses weighted skill, innings-phase and chase-pressure adjustments; it is illustrative, not a prediction of real cricket.

At a 2-second interval, one match can generate up to about 43,200 ball records per day before database time and outages. History is retained; no automatic deletion runs. WebSocket replay uses bounded indexed batches; the backward-compatible REST `since` response remains unbounded and can become large. PostgreSQL advisory locks and a unique `(matchId, seq)` index protect each delivery transaction; the scheduler is coordinated only within one API process. Multiple API replicas need scheduler leader election in Phase 10.

### Realtime match stream

Connect an ordinary WebSocket client to `ws://localhost:4000/ws?matchId=demo&since=100` (or the Vite proxy on port 5173). `since` defaults to `0`, meaning replay from the beginning. The server sends persisted `type: "ball"` events with strictly increasing `seq`, then a `type: "ready"` control message after initial replay. Subsequent balls arrive live. `ready` has `{ type, matchId, seq }`; ball messages use the same canonical object as REST history. A client reconnects with the last **processed** ball sequence. Unknown match returns HTTP 404 during upgrade; invalid cursor returns 400 and a cursor ahead of the stored match returns 409. A browser Origin must match `CORS_ORIGIN` or the request Host; ordinary clients without Origin are allowed. Inbound application messages close the read-only stream.

The server registers a connection before reading its replay high-water mark, buffers concurrent publications, reads PostgreSQL history in batches of 500 by default, deduplicates by sequence, and recovers a missing sequence from PostgreSQL before sending a later event. Slow clients are closed with retryable code 1013 when buffer limits are reached. A shared ping/pong timer cleans stale sockets. Limits are configurable with the `WS_*` settings in `.env.example`. Browser Origins are accepted when explicitly configured or when their host matches the request Host, so the one-origin production app works without a development CORS entry. For production, a reverse proxy must forward `Upgrade`, `Connection` and the original Host, preserve the browser Origin, and allow an idle timeout longer than the heartbeat interval; HTTPS deployments use `wss://`.

To inspect the stream in a browser console:

```js
const ws = new WebSocket(
  `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/ws?matchId=demo&since=0`,
);
ws.onopen = () => console.log("connected", "demo");
ws.onmessage = (message) => console.log(JSON.parse(message.data));
ws.onclose = (event) => console.log("disconnected", event.code);
```

`npm run test:ws:load` connects 50 real clients and checks 20 common normal-speed deliveries, per-client receipt latency, order and cadence. On 2026-12-26 it observed 1,000/1,000 deliveries, zero missing/duplicates/out-of-order, maximum latency 19 ms and maximum sampled cadence 2,067 ms. Timestamps are captured from each persisted ball's `createdAt` on the same machine as the clients; the measurement includes the remaining transaction, publication and network receipt. `npm run test:ws:reconnect` staggered three clients, verified replay against REST, restarted the API and verified further replay/live handoff: 15 replayed events, zero missing/duplicates/out-of-order. These are local samples, not a global latency guarantee. See [Phase 4 walkthrough](docs/PHASE_04_WALKTHROUGH.md).

### Auth and security

`POST /api/auth/signup` returns HTTP 201 and `{ token, user }`. `POST /api/auth/login` returns HTTP 200 with the same shape. `GET /api/auth/me` uses a Bearer token and returns `{ user }`. The admin authorization probe at `GET /api/auth/admin-check` returns 204 to an admin and 403 to a fan. It performs no simulator action.

Passwords use asynchronous salted scrypt with N=16384, r=8, p=1. JWTs use HS256, issuer `krikbuzz-live`, audience `krikbuzz-live-web`, and a 12-hour expiry. The server loads the current user and role from PostgreSQL on protected requests. Login and signup share a 10-attempt, 15-minute in-memory rate limit per client IP. This limiter is per API instance and needs shared storage when horizontally scaled.

The browser keeps the access token in memory and `sessionStorage` for refresh within the same tab, validates it through `/api/auth/me`, and removes it on logout or HTTP 401. Browser-accessible storage carries XSS risk. Logout does not revoke a previously issued JWT server-side; the token remains valid until expiry unless the user is deleted or the signing secret changes.

Prisma 6 CLI and client versions are aligned at 6.19.3. Full and `--omit=dev` npm audit currently report four high findings in `prisma -> @prisma/config -> deepmerge-ts/effect`. npm marks the Prisma CLI as a peer dependency of the runtime client, so even `--omit=dev` retains that chain in its report. The affected CLI/config modules parse schema and migration inputs and are not invoked by HTTP handlers, but build and migration environments still need protection from untrusted schema/config changes. Prisma 8 is the reported major-version fix and requires a configuration and adapter migration; this upgrade remains open for review.

### Phase 1 verification status

On 2026-12-24, lint, formatting, typecheck, 9 tests, and the production build passed. Direct and Vite-proxied health requests returned the exact required response; production SPA fallback and API 404 handling were checked. The subsequent Phase 1.1 browser pass verified the match desk at four widths. See the [screenshots](docs/screenshots/). The earlier Phase 1 production-only audit reported zero vulnerabilities before the Prisma runtime client was installed. See `PROGRESS.md` for the current checkpoint.

### Phase 2 local verification status

On 2026-12-25, a clean `npm ci`, lint, Prettier check, typecheck, 21 tests against a dedicated PostgreSQL test database, and build passed. Docker PostgreSQL and Redis were healthy; migration deployment and repeated local seed passed. Real HTTP checks verified signup, login after API restart, current-user lookup, role rejection, invalid credentials and token rejection, exact health responses, Vite proxying, and production SPA routes. The login/signup layout was inspected at mobile width and signup at desktop width without horizontal overflow. A real browser login, refresh restoration, and logout also passed. Remote CI for this worktree has not run. The Prisma CLI advisory chain remains open; details are in `PROGRESS.md` and the Phase 2 walkthrough.

### Phase 3 local verification status

On 2026-12-26, both migrations applied without changing the three existing users, and repeat demo seeding did not reset progress. The 47-test suite passed locally. Nine consecutive normal-speed persisted gaps measured 2,045–2,089 ms (mean 2,068 ms). An API restart resumed at sequence 18 after 17; an accelerated completed match advanced from cycle 1 to cycle 2 while all earlier balls remained. A subsequent restart continued producing cycle 2 balls. Running HTTP checks returned 401 for anonymous, 403 for fan and 200 for admin simulation requests. Final clean-install, quality-gate, production-start and audit results are recorded in `PROGRESS.md`; remote CI remains unverified until GitHub Actions runs.

### Phase 4 local verification status

On 2026-12-26, clean `npm ci`, Prisma generation and migration deployment, lint, formatting, strict typecheck, 64 automated tests and production build passed. Direct production and Vite-proxied WebSockets delivered `ready` then canonical balls; health remained exact. The 50-client and restart-reconnect results are above and detailed in the walkthrough. The unchanged production homepage was inspected at desktop and mobile widths. Full and production-only npm audits retain four high Prisma CLI/config findings, with no new `ws` advisory. Remote GitHub Actions for this worktree has not run.

### Phase 5 live frontend

The homepage calls `GET /api/matches`, selects `demo` when present, then fetches `GET /api/matches/demo` and opens `/ws?matchId=demo&since=<snapshot.latestSeq>`. The selected card and main score share one `useLiveMatch` state and one transport. Each ball updates the score immediately; a small coalesced detail request refreshes authoritative batting, bowling, partnership and lifecycle data. The previous score stays visible during ordinary network interruptions and is labeled potentially stale. On a new cycle or innings handoff, the old score is hidden until the new snapshot arrives. The route `/match/:id` supports refresh and shareable links; `/matches` reads the real directory. No fake score updates remain.

On 2026-12-26, a clean `npm ci`, Prisma generation/migration check, lint, formatting, strict typecheck, 78 automated tests and build passed; final quality-gate details are in `PROGRESS.md`. Production health and SPA routing passed. The real browser stream updated the selected card and centre together; the six required viewport widths had no document overflow. An isolated accelerated browser run verified cycle rollover and new innings, then replayed missed balls to sequence 2648 after a server restart without a page refresh. The last score remained visible with a stale indication on disconnect. The brief completed-result moment was not captured live in the browser; its rendering is covered by a component test. Vite-proxied API and stream were connected. The rerun 50-client load check observed 1,000/1,000 deliveries with zero missing, duplicates or order errors and maximum 55 ms local receipt latency; the restart replay check passed with 15 replayed events. The Prisma advisory chain remains open. See [Phase 5 walkthrough](docs/PHASE_05_WALKTHROUGH.md).

### Phase 6 predictions and leaderboard

Fans can predict total runs (including wides and no-balls) for eligible unstarted overs using `POST /api/matches/:id/predictions` with `{ innings, over, bucket }` (`"0-5"`, `"6-10"`, `"11+"`; backend over index is zero-based `0..19`, displayed as Over `1..20`). An optional `cycle` field prevents stale-cycle submissions without altering the mandatory contract. Submissions lock atomically via the match PostgreSQL advisory lock when the first delivery (legal, wide, or no-ball) commits. Overs settle atomically and idempotently (10 exact, 3 adjacent, 0 otherwise); partial innings-ending overs settle on actual runs and unstarted future overs are voided.

`GET /api/matches/:id/leaderboard` returns cumulative `RANK()` standings (`scope: "match_cumulative"`) exposing only public display names and aggregate counts. `GET /api/matches/:id/predictions/eligibility` and authenticated `GET /api/matches/:id/predictions/me` power the sidebar, `/predictions`, and `/leaderboard` pages. After settlement commits, WebSockets emit a non-ball `type: "leaderboard"` invalidation event without advancing the ball sequence. See [Phase 6 walkthrough](docs/PHASE_06_WALKTHROUGH.md).

### Phase 7 realtime fan chat and free-tier AI moderation

Authenticated fans and admins can post messages via `POST /api/matches/:id/chat` with `{ text }` (trimmed `1..500` chars). Rolling per-user rate limiting enforces 5 attempts per 10 seconds (`429` with `Retry-After`) before moderation. Moderation uses a reusable zero-dependency **Google Gemini free-tier** REST client (`gemini-3.5-flash-lite` by default, configurable via `AI_MODERATION_MODEL`, key in `GEMINI_API_KEY` server-side only). Abusive messages return `422` and are never saved or broadcast; missing keys, timeouts, invalid output, or quota exhaustion fail closed with `503`. Approved messages persist with a dedicated `Match.latestChatSeq` cursor and broadcast over existing `/ws` connections as non-ball `type: "chat"` events. `GET /api/matches/:id/chat` serves bounded chronological public history (`limit`, `before`, `since`). See [Phase 7 walkthrough](docs/PHASE_07_WALKTHROUGH.md).

### Phase 8 AI match intelligence

Grounded `POST /api/matches/:id/ask` returns `{ answer, source, matchId, cycle, innings, asOfSeq, generatedAt, grounded, cached, referencedFactIds }` using a `RepeatableRead` PostgreSQL context snapshot, deterministic cricket calculations, Zod fact-ID verification, prompt-injection pre-blocking, bounded caching with in-flight deduplication, and explicit `factual`/`refusal` fallbacks when free-tier quota is unavailable. Asynchronous batched `CommentaryWorker` persists `BallCommentary` post-commit without blocking simulation and upgrades immediate `Factual` entries live via non-ball `type: "commentary"` WS events. Completed innings persist idempotent `InningsSummary` records with up to 3 grounded highlights (`GET /api/matches/:id/innings/:innings/summary?cycle=<cycle>`). All AI workloads share `AiQuotaManager` with persistent PostgreSQL daily counters (`AiQuotaUsage`, Pacific Time reset) reserving headroom for `moderation` and `ask`. See [Phase 8 walkthrough](docs/PHASE_08_WALKTHROUGH.md).

### Phase 9 cricket analytics and UI polish

`GET /api/matches/:id/analytics?cycle=<n>&innings=<1|2>` returns deterministic, PostgreSQL `RepeatableRead` T20 analytics with zero LLM/AI quota consumption. It includes per-over runs/wickets/extras/cumulative/CRR/RRR progression, Powerplay/Middle/Death phase breakdowns, mutually exclusive scoring distribution summing strictly to `totalRuns`, batting & bowling leaders, partnerships, fall of wickets, and explicit-denominator key insights. Completed cycles cache immutably under a bounded 60-entry `Map` with in-flight deduplication. The `Analytics` tab renders zero-dependency accessible SVG charts (`ManhattanChart`, `WormChart`, `RunRateChart`) and breakdown tables synchronized via the single existing `useLiveMatch` WebSocket (fetched only when active, coalesced every 1.5 s). See [Phase 9 walkthrough](docs/PHASE_09_WALKTHROUGH.md).

### Phase 10 distributed scaling, PWA, Voice Ask, and Wicket Push

Set `REDIS_ENABLED=true` and `REDIS_URL=redis://127.0.0.1:6379` to run two API instances (`node apps/api/scripts/start-two-instances.mjs` launches `api-1` on `:4000` and `api-2` on `:4001`) sharing Redis Pub/Sub events, exclusive Lua-backed simulator leadership with automatic failover, atomic distributed rate limits, AI concurrency/cooldown/job-claim coordination (while PostgreSQL keeps durable daily counts), and `GET /api/ready`. Benchmark with `node apps/api/scripts/ws-distributed-load.mjs`. Single-instance mode remains the default (`REDIS_ENABLED=false`).

The frontend includes `manifest.webmanifest`, original PNG icons, a unified production-only service worker (`sw.js`, never caching `/api/*`, `/ws`, or auth responses), IndexedDB offline scorecard persistence with explicit `not live` banner, browser `SpeechRecognition` (`en-IN` default) + optional `speechSynthesis` in Ask the Match, and standard VAPID Web Push wicket notifications (`npx web-push generate-vapid-keys`; private key server-side only). See [Phase 10 walkthrough](docs/PHASE_10_WALKTHROUGH.md).

## Planned deployment

Build the shared package, API and web app, then run the API server as the single public origin. Express serves built static assets and `/api` while the same listener upgrades `/ws`. A later deployment can attach managed PostgreSQL and Redis without exposing separate browser origins. Reverse proxies must forward WebSocket upgrades; cross-instance Redis fanout and scheduler leadership are not implemented yet.

## Competition and AI use

This is an Accio Full Stack Developer Round 2 project. See [Accio compliance audit](docs/ACCIO_COMPLIANCE.md), [AI usage log](AI_USAGE.md), [architecture and API contract](ARCHITECTURE.md), [Phase 1 walkthrough](docs/PHASE_01_WALKTHROUGH.md), [Phase 2 walkthrough](docs/PHASE_02_WALKTHROUGH.md), [Phase 3 walkthrough](docs/PHASE_03_WALKTHROUGH.md), [Phase 4 walkthrough](docs/PHASE_04_WALKTHROUGH.md), [Phase 5 walkthrough](docs/PHASE_05_WALKTHROUGH.md), [Phase 6 walkthrough](docs/PHASE_06_WALKTHROUGH.md), [Phase 7 walkthrough](docs/PHASE_07_WALKTHROUGH.md), [Phase 8 walkthrough](docs/PHASE_08_WALKTHROUGH.md), [Phase 9 walkthrough](docs/PHASE_09_WALKTHROUGH.md), [Phase 10 walkthrough](docs/PHASE_10_WALKTHROUGH.md), and [Phase 11 walkthrough](docs/PHASE_11_WALKTHROUGH.md).
