# Phase progress

| Phase | Name                        | Status                                         |
| ----- | --------------------------- | ---------------------------------------------- |
| 1     | Project foundation          | Complete; Docker services now verified healthy |
| 2     | Database and authentication | Complete locally; remote CI unverified         |
| 3     | Cricket simulation engine   | Complete locally; remote CI unverified         |
| 4     | Real-time WebSocket engine  | Not started                                    |
| 5     | Live match frontend         | Not started                                    |
| 6     | Predictions and leaderboard | Not started                                    |
| 7     | Fan chat                    | Not started                                    |
| 8     | AI match intelligence       | Not started                                    |
| 9     | Analytics and UI polish     | Not started                                    |
| 10    | Bonus features and scaling  | Not started                                    |
| 11    | Testing and security audit  | Not started                                    |
| 12    | Deployment and walkthrough  | Not started                                    |

## Verification completed on 2026-12-24

- Regenerated `package-lock.json` from a clean npm installation; `npm ci --dry-run` passed.
- Lint, formatting check, typecheck, production build, and all 9 tests passed.
- Development startup reported both servers ready. Direct and Vite-proxied health requests returned HTTP 200 and exactly `{"status":"ok"}` in an in-process HTTP smoke check.
- `npm run start` built and started the API listener; SIGINT triggered its shutdown handler. Production HTTP smoke checks returned health 200, unknown API route 404, and SPA route `/predictions` 200.
- `docker compose config --quiet` passed.
- Full npm audit: 4 high advisories in the development-only Prisma CLI chain. `npm audit --omit=dev`: 0 vulnerabilities.

## Current checkpoint

Phases 1 and 2 were committed before this Phase 3 work. PostgreSQL and Redis are healthy locally. The cricket schema and simulation have passed local verification. Developer review and explicit Git checkpoint approval are still required before commit or push.

## CI TypeScript resolution · 2026-12-25

The clean checkout failure was reproduced by removing generated `dist` directories and the tracked TypeScript cache. Shared package types point to `dist/index.d.ts`, while the old root typecheck used `--noEmit` for shared. Root typecheck now builds shared before checking API and web. Web checks use `tsc -p`, and the tracked build cache was removed and ignored. After `npm ci`, lint, format check, typecheck, all 10 tests, and build passed locally. The updated workflow has not yet run remotely.

## Phase 1.1 match desk

The homepage and matches directory now share filterable illustrative fixtures. The featured panel shows the chase, rates, deliveries and batting figures. Chrome loaded the production page with API connected at 360, 390, 768 and 1440px. Each viewport showed a score above the fold and the document fit its client width. Mobile navigation, completed fixtures, the scorecard deep link and dark theme switching passed. The suite now has 10 passing tests. See [browser captures](screenshots/).

## Phase 2 database and authentication · 2026-12-25

- Implemented a Prisma `User` table with UUID ID, normalized unique email, salted password hash, FAN/ADMIN role, and timestamps. The committed initial migration is applied to both development and isolated test databases.
- Implemented real signup, login, `/api/auth/me`, and a 204-only admin authorization probe. Protected requests verify HS256 tokens and load the current role from PostgreSQL. Signup always creates a fan.
- Added local seed, authenticated web forms, tab-scoped session restoration, account navigation, API/role integration tests, and CI PostgreSQL service with migration deployment.
- Clean `npm ci`, lint, Prettier format check, TypeScript typecheck, 21 tests in three files, and production build passed. A running Windows API process briefly locked Prisma's engine DLL during client regeneration; rerunning after stopping that process passed.
- The development API and Vite proxy returned HTTP 200 with exactly `{"status":"ok"}`. A real HTTP signup returned 201, `/me` 200, wrong password 401, and fan admin-check 403. The migration has no pending changes, Docker PostgreSQL and Redis are healthy, and repeated seeding left one admin among three users, all with scrypt hashes. The temporary smoke-test user was removed afterward, leaving the two seed accounts.
- After stopping the development server and starting `npm run start` with `NODE_ENV=production`, the persisted account logged in (200), `/me` returned 200, an invalid token returned 401, health remained exact, `/login` and `/match/demo` SPA routes returned 200, and an unknown API route returned 404.
- The production signup page was visually inspected at 390px and 1440px browser viewports, with no horizontal document overflow. The login page was also inspected at mobile width.
- A real browser login through the production form showed the fan account, a page reload first showed “Checking session” and then restored the account, and logout returned the header to “Log in”.
- Full and `--omit=dev` npm audit report four high entries in `prisma -> @prisma/config -> deepmerge-ts/effect`. The affected CLI/config modules are not called by HTTP handlers. A Prisma 8 migration would require a separate configuration and adapter change; no forced major upgrade was applied.

### Remaining checks and limits

This was the Phase 2 checkpoint. Prisma advisories remain. JWT logout has no server-side revocation until token expiry, and the auth rate limiter is local to one API instance.

### Next action

The developer subsequently committed Phase 2 as `2ce60ca`; Phase 3 work began on a clean worktree.

## Phase 3 cricket simulation · 2026-12-26

- Added additive Team, Player, Match, MatchCycle, Innings, Ball and batting/bowling statistics tables with foreign keys, counter checks and a unique indexed `(matchId, seq)`. Both development and isolated test databases applied the new migration. The development User count was three before and after migration.
- Seeded fictional Mumbai Mariners and Chennai Comets XIs (22 distinct players) and stable match `demo`. Repeated demo seeding did not reset progress or touch user accounts.
- Added weighted, seedable outcome generation; a pure T20 rules engine; transactional delivery and scorecard updates; a post-commit event hook; match list/detail/history routes; admin-only one-delivery control; and a self-scheduling loop. The existing frontend remains labeled as illustrative preview data.
- Local tests passed: 47 across six files, including 40 deterministic simulated innings, persisted score reconciliation, rollback, concurrent admin requests, auth, cycle transition and scheduler behavior.
- Normal two-second scheduler: nine persisted gaps measured 2,045–2,089 ms, mean 2,068 ms; all were under three seconds. Direct and Vite-proxied health remained exactly `{"status":"ok"}`. API history was ordered.
- API restart resumed after stored sequence 17 with sequence 18. A controlled accelerated match finished cycle 1, produced a result, created cycle 2 and preserved all 47 balls present at that checkpoint. On the next restart, automatic cycle 2 balls continued from sequence 48.
- Running HTTP calls to the simulate endpoint returned 401 anonymously, 403 for a fan and 200 for an admin; the admin request persisted a new cycle 2 delivery. No JWT or database credential was printed.
- Clean `npm ci` passed (491 packages installed). Prisma client generation and migration deployment passed with no pending migration. `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm run test` (47 passed) and `npm run build` all passed after the clean install.
- Production `npm run start` served exact health 200, demo match list/detail, and `/match/demo` and `/login` SPA routes (200). An unknown API route returned 404. A synthetic signup returned 201, login 200 and `/me` 200; the synthetic user was removed afterward. The production scheduler advanced the stored sequence from 79 to 81 while the app was running.
- The production homepage was inspected in the browser at 1440×900 and 390×844. Both showed the API-connected indicator and labeled illustrative match previews; neither document overflowed horizontally. The mobile header, bottom navigation and horizontally scrollable fixture strip were visible.
- Full and production-only `npm audit` both report four high findings in `prisma -> @prisma/config -> deepmerge-ts/effect`. npm proposes Prisma 8.0.1, a major upgrade requiring separate migration work. These CLI/config modules are not invoked by HTTP request handlers; no forced upgrade was made. Docker PostgreSQL and Redis were healthy locally.

### Phase 3 remaining checks and limits

Remote CI has not yet run on this worktree. Prisma 6 CLI advisories remain. The current history API returns all newer records without pagination, and multi-instance scheduler leader election is not implemented. WebSockets and live frontend data integration remain later phases.

### Next action

Review the implementation and local verification results, then explicitly approve the Git checkpoint before any commit or push. Phase 4 WebSocket work can follow that review.
