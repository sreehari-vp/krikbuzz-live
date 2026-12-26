# Krikbuzz Live

**Every Ball. Every Fan. Live.**

Krikbuzz Live is an original cricket match centre being built for Accio Full Stack Developer Round 2. The backend now includes a persistent, continuously cycling T20 demo match, alongside PostgreSQL-backed authentication. The existing frontend scores and fixtures remain clearly labeled illustrative previews until Phase 5 integration.

## Stack

- React, TypeScript strict mode, Vite, Tailwind CSS, React Router, Lucide, Framer Motion-ready frontend
- Node.js 22 LTS, TypeScript strict mode, Express 5, Zod, Pino, Helmet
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

The web app runs at http://localhost:5173 and the API at http://localhost:4000. The Vite development server proxies `/api` to the API. The API health endpoint is `GET /api/health` and responds with exactly `{ "status": "ok" }`. PostgreSQL is required for match simulation and authentication; `JWT_SECRET` of at least 32 characters is required for authentication. Health remains independent of database connectivity.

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

`npm run start` serves the production API and built SPA from one origin on `PORT`. The web development server uses `/api` proxying. Future WebSocket traffic is reserved for same-origin `/ws?matchId=<id>&since=<seq>`.

## Feature status

Implemented: responsive match desk, theme toggle, illustrative score previews, API connectivity indicator, health endpoint, PostgreSQL-backed authentication, account pages, persistent T20 demo simulation, match listing/detail/history APIs, and admin-only one-delivery control.

Planned: WebSockets, live frontend scorecards, predictions, leaderboard, chat, AI, analytics, PWA and deployment. The frontend preview does not consume simulated scores yet.

### Cricket simulation and APIs

`GET /api/matches` returns `{ matches: [...] }`; `GET /api/matches/demo` returns `{ match }` with the current scorecard; `GET /api/matches/demo/balls?since=<seq>` returns exactly `{ balls: [...] }` in ascending sequence order and includes all later cycles. `since` defaults to zero and must be a non-negative safe integer. A bodyless `POST /api/matches/demo/simulate` advances one delivery and returns `{ ball }`; a valid admin Bearer token is required. Unknown matches return 404. The health endpoint remains independent of PostgreSQL.

The automatic demo loop defaults to one delivery every 2,000 ms after the previous tick completes. `SIMULATION_ENABLED=false` disables it for maintenance; `SIMULATION_INTERVAL_MS` accepts 50–3,000 ms, with 2,000 ms recommended for normal use. Tests use `NODE_ENV=test`, which disables automatic startup. The loop resumes persisted state after restart and immediately opens a new cycle when a two-innings match completes. The public ID remains `demo`; its `seq` never resets. A ball's `over` is zero-based, `ball` is the next legal position from 1–6, and illegal deliveries can repeat that position. `score.overs` is display notation derived from integer legal balls.

Supported outcomes are 0, 1, 2, 3, 4 and 6 batter runs; one-run wides and no-balls; bowled, caught, LBW and striker run-out with no completed runs; free-hit restrictions; strike rotation; 20-over innings; and a four-over bowler limit. Byes, leg-byes, complex run-outs, super overs and scientifically calibrated probabilities are not implemented. API rates are calculated from legal balls and return `null` when undefined. The simulator uses weighted skill, innings-phase and chase-pressure adjustments; it is illustrative, not a prediction of real cricket.

At a 2-second interval, one match can generate up to about 43,200 ball records per day before database time and outages. History is retained; no automatic deletion runs. The current unbounded `since` response may become large, so Phase 4 replay should read it in explicit chunks without silently dropping events. PostgreSQL advisory locks and a unique `(matchId, seq)` index protect each delivery transaction; the scheduler is coordinated only within one API process. Multiple API replicas need scheduler leader election in Phase 10.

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

## Planned deployment

Build the shared package, API and web app, then run the API server as the single public origin. Express serves built static assets while keeping `/api` routes intact; a later deployment can attach managed PostgreSQL and Redis without exposing separate browser origins.

## Competition and AI use

This is an Accio Full Stack Developer Round 2 project. See [AI usage log](AI_USAGE.md), [architecture and API contract](ARCHITECTURE.md), [Phase 1 walkthrough](docs/PHASE_01_WALKTHROUGH.md), [Phase 2 walkthrough](docs/PHASE_02_WALKTHROUGH.md), and [Phase 3 walkthrough](docs/PHASE_03_WALKTHROUGH.md).
