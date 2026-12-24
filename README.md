# Krikbuzz Live

**Every Ball. Every Fan. Live.**

Krikbuzz Live is an original cricket match centre being built for Accio Full Stack Developer Round 2. This repository is developed in 12 phases; the current work establishes the app shell, health endpoint, shared contracts, infrastructure configuration, and honest product previews. It does not yet provide live scoring, accounts, or match data.

## Stack

- React, TypeScript strict mode, Vite, Tailwind CSS, React Router, Lucide, Framer Motion-ready frontend
- Node.js 22 LTS, TypeScript strict mode, Express 5, Zod, Pino, Helmet
- npm workspaces, PostgreSQL, Prisma 6, Redis, Docker Compose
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

The web app runs at http://localhost:5173 and the API at http://localhost:4000. The Vite development server proxies `/api` to the API. The API health endpoint is `GET /api/health` and responds with exactly `{ "status": "ok" }`. PostgreSQL, Redis and future provider secrets are not required for Phase 1.

## Environment

`.env.example` lists documented local settings. Copy it to `.env` for local overrides. The API validates only settings needed in this phase (`NODE_ENV`, `PORT`, `CORS_ORIGIN`, `API_BODY_LIMIT`); database, Redis, JWT and AI values are placeholders for later phases. Vite only receives the optional public `VITE_API_BASE_URL`; never put secrets in `VITE_*` variables.

## Local infrastructure

```bash
docker compose up -d
docker compose ps
docker compose down
```

Named volumes retain PostgreSQL and Redis data. Ports and development credentials can be changed in `.env`. This phase does not connect the app to either service. Prisma's PostgreSQL datasource is initialized without application models.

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

Implemented in Phase 1: responsive shell, accessible theme toggle, route placeholders, illustrative (non-live) match preview, real API connectivity indicator, health endpoint, error/404 handling, initial infrastructure configuration, shared health/error contracts, and CI configuration.

Planned: database models and auth, simulator, WebSockets, live scorecards, predictions, leaderboard, chat, AI, analytics, PWA and deployment. Planned pages do not simulate or claim these features work.

### Phase 1 verification status

On 2026-12-24, lint, formatting, typecheck, 9 tests, and the production build passed. Direct and Vite-proxied health requests returned the exact required response; production SPA fallback and API 404 handling were checked. Compose configuration validated, but the Docker daemon was unavailable. The subsequent Phase 1.1 browser pass verified the match desk at four widths. See the [screenshots](docs/screenshots/). The production-only npm audit reports zero vulnerabilities; the full audit retains four high advisories in the development-only Prisma 6 CLI chain. See `PROGRESS.md` for the current checkpoint.

## Planned deployment

Build the shared package, API and web app, then run the API server as the single public origin. Express serves built static assets while keeping `/api` routes intact; a later deployment can attach managed PostgreSQL and Redis without exposing separate browser origins.

## Competition and AI use

This is an Accio Full Stack Developer Round 2 project. See [AI usage log](AI_USAGE.md), [architecture and API contract](ARCHITECTURE.md), and the [Phase 1 walkthrough](docs/PHASE_01_WALKTHROUGH.md).
