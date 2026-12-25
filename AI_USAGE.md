# AI usage log

- **Tool:** OpenAI Codex (GPT-6), used in the Codex desktop workspace.
- **Date:** 2026-12-24 (UTC).
- **Assistance:** Repository inspection, Phase 1 architecture and implementation planning, source and documentation drafting, test creation, and running verification commands.
- **Generated or modified areas:** npm workspace configuration; API and web source; shared types; tests; Docker Compose and Prisma initialization; CI; project, architecture, phase and walkthrough documentation.
- **Checks actually executed:** The earlier registry failure was resolved through approved registry access. The initial lockfile and install were damaged; a clean reinstall regenerated them. `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm run test` (9 passed), and `npm run build` passed. `npm run dev` reported both servers ready; `npm run start` built and started the production listener. An HTTP smoke check returned exact health responses through the API and Vite proxy, and confirmed production API 404 and SPA fallback. `docker compose config --quiet` passed; `docker info` failed because the Docker Desktop Linux engine was unavailable. Full `npm audit` reports 4 high Prisma CLI-chain advisories; `npm audit --omit=dev` reports 0.
- **Human review:** Developer review is pending. This log does not claim manual review or understanding.
- **Known limitations:** Docker service startup remains unverified. Prisma 6 CLI tooling retains four high audit entries through `@prisma/config`, `deepmerge-ts`, and `effect`; the CLI is a development dependency and is not invoked by the running app. The app has no database models or connection, authentication, live match simulation, WebSocket, prediction/chat/AI behavior, or deployment. Preview match values are illustrative only.

## Phase 1.1 · 2026-12-24

Codex revised the React homepage, matches directory, fixture components, navigation, theme defaults, styles and frontend tests. ImageGen produced the fictional cricket photograph in the score panel. Chrome verified the production layout at four widths and exercised mobile navigation, match filtering, scorecard routing and dark mode. All 10 Vitest tests passed. Human design review is pending.

## CI TypeScript fix · 2026-12-25

Codex inspected npm workspace metadata, TypeScript settings, CI order, and generated output. It reproduced TS2307 with shared declarations removed. It changed root and web package scripts, removed the tracked TypeScript build cache, and updated `.gitignore` and the walkthrough. A clean `npm ci` completed. Lint, format check, typecheck, all 10 tests, and build passed locally. Human review and the remote CI run are pending. No commit or push was performed.
