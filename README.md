# Krikbuzz Live

**Every Ball. Every Fan. Live.**

Krikbuzz Live is an original cricket match centre being built for Accio Full Stack Developer Round 2. The current implementation includes the match desk, health endpoint, and PostgreSQL-backed fan and admin authentication. Scores and fixtures remain illustrative previews.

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

The web app runs at http://localhost:5173 and the API at http://localhost:4000. The Vite development server proxies `/api` to the API. The API health endpoint is `GET /api/health` and responds with exactly `{ "status": "ok" }`. PostgreSQL and a `JWT_SECRET` of at least 32 characters are needed for authentication. The health endpoint remains independent of database connectivity.

## Environment

`.env.example` lists local settings. Copy it to `.env`, set `DATABASE_URL` and a random `JWT_SECRET`, and keep it untracked. The API requires both in production. Vite only receives the optional public `VITE_API_BASE_URL`; keep database and JWT settings server-side. If another PostgreSQL server owns port 5432, set `POSTGRES_PORT=5433` and use that port in both database URLs.

## Local infrastructure

```bash
docker compose up -d
docker compose ps
docker compose down
```

Named volumes retain PostgreSQL and Redis data. The initial User migration is committed. Apply it and generate Prisma Client before using authentication:

```bash
npm run db:generate
npm run db:migrate:deploy
```

Use `npm run db:migrate:dev -- --name <new_migration_name>` only when developing a new schema change; deployment runs `npm run db:migrate:deploy` with `DATABASE_URL` supplied by the environment. Never run a development reset against existing data. To seed local accounts, fill all four `SEED_*` email/password values in `.env` and run `npm run db:seed`. The seed is repeatable and disabled in production. A production admin is created deliberately by an authorized database operator changing a registered user's role to `ADMIN` after verifying the account identity; public signup always creates `FAN`.

Integration tests require a separate `krikbuzz_test` database and `TEST_DATABASE_URL` pointing to it. Apply migrations there by setting `DATABASE_URL` to the test URL for `npm run db:migrate:deploy`, then restore the development URL. Tests insert only into the dedicated test database and never reset the development database.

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
```

`npm run start` serves the production API and built SPA from one origin on `PORT`. The web development server uses `/api` proxying. Future WebSocket traffic is reserved for same-origin `/ws?matchId=<id>&since=<seq>`.

## Feature status

Implemented: responsive match desk, theme toggle, illustrative score previews, API connectivity indicator, health endpoint, PostgreSQL-backed signup/login/current-user APIs, fan/admin authorization middleware, local development seed, account pages, and CI database service.

Planned: simulator, WebSockets, live scorecards, predictions, leaderboard, chat, AI, analytics, PWA and deployment. Preview pages do not simulate these features.

### Auth and security

`POST /api/auth/signup` returns HTTP 201 and `{ token, user }`. `POST /api/auth/login` returns HTTP 200 with the same shape. `GET /api/auth/me` uses a Bearer token and returns `{ user }`. The admin authorization probe at `GET /api/auth/admin-check` returns 204 to an admin and 403 to a fan. It performs no simulator action.

Passwords use asynchronous salted scrypt with N=16384, r=8, p=1. JWTs use HS256, issuer `krikbuzz-live`, audience `krikbuzz-live-web`, and a 12-hour expiry. The server loads the current user and role from PostgreSQL on protected requests. Login and signup share a 10-attempt, 15-minute in-memory rate limit per client IP. This limiter is per API instance and needs shared storage when horizontally scaled.

The browser keeps the access token in memory and `sessionStorage` for refresh within the same tab, validates it through `/api/auth/me`, and removes it on logout or HTTP 401. Browser-accessible storage carries XSS risk. Logout does not revoke a previously issued JWT server-side; the token remains valid until expiry unless the user is deleted or the signing secret changes.

Prisma 6 CLI and client versions are aligned at 6.19.3. Full and `--omit=dev` npm audit currently report four high findings in `prisma -> @prisma/config -> deepmerge-ts/effect`. npm marks the Prisma CLI as a peer dependency of the runtime client, so even `--omit=dev` retains that chain in its report. The affected CLI/config modules parse schema and migration inputs and are not invoked by HTTP handlers, but build and migration environments still need protection from untrusted schema/config changes. Prisma 8 is the reported major-version fix and requires a configuration and adapter migration; this upgrade remains open for review.

### Phase 1 verification status

On 2026-12-24, lint, formatting, typecheck, 9 tests, and the production build passed. Direct and Vite-proxied health requests returned the exact required response; production SPA fallback and API 404 handling were checked. The subsequent Phase 1.1 browser pass verified the match desk at four widths. See the [screenshots](docs/screenshots/). The earlier Phase 1 production-only audit reported zero vulnerabilities before the Prisma runtime client was installed. See `PROGRESS.md` for the current checkpoint.

### Phase 2 local verification status

On 2026-12-25, a clean `npm ci`, lint, Prettier check, typecheck, 21 tests against a dedicated PostgreSQL test database, and build passed. Docker PostgreSQL and Redis were healthy; migration deployment and repeated local seed passed. Real HTTP checks verified signup, login after API restart, current-user lookup, role rejection, invalid credentials and token rejection, exact health responses, Vite proxying, and production SPA routes. The login/signup layout was inspected at mobile width and signup at desktop width without horizontal overflow. A real browser login, refresh restoration, and logout also passed. Remote CI for this worktree has not run. The Prisma CLI advisory chain remains open; details are in `PROGRESS.md` and the Phase 2 walkthrough.

## Planned deployment

Build the shared package, API and web app, then run the API server as the single public origin. Express serves built static assets while keeping `/api` routes intact; a later deployment can attach managed PostgreSQL and Redis without exposing separate browser origins.

## Competition and AI use

This is an Accio Full Stack Developer Round 2 project. See [AI usage log](AI_USAGE.md), [architecture and API contract](ARCHITECTURE.md), [Phase 1 walkthrough](docs/PHASE_01_WALKTHROUGH.md), and [Phase 2 walkthrough](docs/PHASE_02_WALKTHROUGH.md).
