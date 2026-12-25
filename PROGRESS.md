# Phase progress

| Phase | Name                        | Status                                         |
| ----- | --------------------------- | ---------------------------------------------- |
| 1     | Project foundation          | Complete; Docker services now verified healthy |
| 2     | Database and authentication | Complete locally; remote CI unverified         |
| 3     | Cricket simulation engine   | Not started                                    |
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

Phase 1 and the match desk were verified previously. Docker PostgreSQL and Redis are now running and healthy locally. Phase 2 adds persisted authentication; the separate test database and initial migration have been exercised. A developer review and explicit Git checkpoint approval remain pending.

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

Remote GitHub Actions for this worktree has not run. Prisma advisories remain. JWT logout has no server-side revocation until token expiry, and the auth rate limiter is local to one API instance. Phase 3 is not started.

### Next action

Review the diff and untracked files with the developer before any commit or push. Plan Phase 3 simulation only after this checkpoint is approved.
