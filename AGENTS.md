# Instructions for future AI sessions

## Project context

Krikbuzz Live is an original cricket match centre for Accio Full Stack Developer Round 2. Work proceeds through 12 phases. Read `PROGRESS.md`, `ARCHITECTURE.md`, and relevant source before making changes. Inspect the existing Git state and code before modifying it. Do not rewrite working modules unnecessarily.

## Stack and conventions

- npm workspaces: React + strict TypeScript + Vite + Tailwind + React Router in `apps/web`; Express + strict TypeScript + Zod + Pino in `apps/api`; shared contracts in `packages/shared`.
- PostgreSQL and Prisma persist users, cricket matches, innings, deliveries and statistics. `ws` streams committed deliveries from one API process; PostgreSQL is the replay source. Redis is reserved for future cross-instance event distribution. Docker Compose is local infrastructure.
- Keep application construction separate from network startup. Validate external input at boundaries, use typed contracts, accessible semantic HTML and design tokens.
- Keep secrets on the server. Never add real credentials or expose them through Vite variables. Do not log credentials or sensitive request data.
- Use clear JSON error responses. Do not expose production stack traces. Avoid fake success responses for planned features.
- Preserve existing behavior and mandatory API compatibility. Demo match ID is `demo`.

## Stable API contract

`GET /api/health`; `POST /api/auth/signup` body `{ email, password, name }`; `POST /api/auth/login` body `{ email, password }`; `GET /api/matches`; `GET /api/matches/:id/balls?since=<seq>`; `WS /ws?matchId=<id>&since=<seq>`; `POST /api/matches/:id/predictions` body `{ innings, over, bucket }`; `GET /api/matches/:id/leaderboard`; `POST /api/matches/:id/chat` body `{ text }`; `POST /api/matches/:id/ask` body `{ question }`; `POST /api/matches/:id/simulate` (admin only). Auth returns `{ token, user }`; protected requests use Bearer tokens; ball history returns `{ balls: [...] }`; WS ball messages carry `type: "ball"` and increasing integer `seq`; buckets are exactly `0-5`, `6-10`, `11+`; Ask returns `{ answer: "..." }`; abusive chat returns 422. Health, auth, match REST, public read-only WS streaming, the live scoreboard frontend, over predictions + realtime leaderboard, realtime fan chat + free-tier Gemini moderation, Phase 8 AI match intelligence (grounded Ask, batched async commentary, innings summaries, shared persistent quota manager), and Phase 9 deterministic cricket analytics (`GET /api/matches/:id/analytics` + zero-dependency SVG charts) are implemented through Phase 9. Phase 10 (scaling/PWA) remains planned.

## Phase boundaries

Do not implement later phase features unless explicitly asked. Current phase is in `PROGRESS.md`. The homepage and match centre display real live data persisted in PostgreSQL and streamed over WebSockets. Routes for future capabilities (chat, AI, analytics) must remain clearly labeled placeholders until implemented.

## Quality and documentation

- Add meaningful tests for behavior changed. Run relevant lint, typecheck, test, format-check and build commands; do not fabricate results or hide failures by weakening strict checks.
- Update README, architecture, walkthrough and progress documentation when implementation changes affect them.
- Explain important code and trade-offs in final reports.
- Keep the Git worktree intact; inspect diffs and secrets before any checkpoint.
- Do not commit or push unless the developer explicitly approves the Git checkpoint.

## Frontend design direction

Krikbuzz Live is a match-first, information-dense cricket platform inspired by ESPNcricinfo and Cricbuzz. Light theme is the default. Avoid marketing landing pages, oversized hero sections and generic SaaS dashboard aesthetics.
