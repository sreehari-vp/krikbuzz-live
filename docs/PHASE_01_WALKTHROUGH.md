# Phase 1 technical walkthrough

This walkthrough describes the current foundation, not the planned match features. The illustrative homepage card is static preview data. The only implemented API feature is `GET /api/health`.

## How the project is organized

The repository is an npm workspace monorepo. `apps/web` and `apps/api` are separately deployable applications; `packages/shared` is a small TypeScript package imported by both. npm installs dependencies once at the root and links local workspace packages by package name. Root scripts coordinate development and ordered builds.

React is responsible for browser rendering and interaction. Express is a server application with HTTP middleware and endpoints. Keeping them separate lets the frontend use Vite's fast development server while the backend can run and be tested without a browser. They communicate over HTTP with JSON.

TypeScript strict mode makes uncertain values explicit and catches mismatches at compile time. It does not validate network input at runtime, so the API uses Zod for environment validation and future request schemas.

## Important files

| File                                            | Purpose                                                                                |
| ----------------------------------------------- | -------------------------------------------------------------------------------------- |
| `package.json`                                  | Workspace definitions and root developer commands                                      |
| `tsconfig.base.json`                            | Shared strict TypeScript compiler settings                                             |
| `apps/web/src/main.tsx`                         | Browser entry point, theme initialization and stylesheet loading                       |
| `apps/web/src/App.tsx`                          | Route definitions and shared shell placement                                           |
| `apps/web/src/components/layout/Shell.tsx`      | Header, desktop/mobile navigation, footer and route outlet                             |
| `apps/web/src/pages/Home.tsx`                   | Featured innings, fan sidebar and API status                                           |
| `apps/web/src/components/cricket/MatchCard.tsx` | Reusable, explicitly illustrative score preview                                        |
| `apps/web/src/components/ui/index.tsx`          | Small accessible UI primitives                                                         |
| `apps/web/src/lib/api.ts`                       | Typed fetch wrapper, timeout, and normalized API errors                                |
| `apps/web/src/styles/index.css`                 | Semantic theme variables, responsive styling and reduced-motion rules                  |
| `apps/web/vite.config.ts`                       | Development `/api` proxy and test setup                                                |
| `apps/api/src/config/env.ts`                    | Loads root environment file and validates required current settings with Zod           |
| `apps/api/src/app.ts`                           | Express middleware, health route, not-found/error responses and production SPA serving |
| `apps/api/src/server.ts`                        | HTTP listener and SIGINT/SIGTERM shutdown                                              |
| `apps/api/src/app.test.ts`                      | API contract, 404, parser error and environment checks                                 |
| `packages/shared/src/index.ts`                  | Shared foundational contracts and constants                                            |
| `apps/api/prisma/schema.prisma`                 | PostgreSQL Prisma initialization, intentionally without domain models                  |
| `docker-compose.yml`                            | PostgreSQL and Redis local services with named storage and health checks               |
| `.github/workflows/ci.yml`                      | Automated validation on pushes and pull requests                                       |

## One complete request flow

1. `ApiStatus` calls `getHealth()` when the homepage mounts.
2. `getHealth()` uses the shared `requestJson` wrapper and requests `/api/health` with a five-second abort timer.
3. In development, Vite forwards the same-origin path `/api` to `http://localhost:4000`; in production, the browser calls the same public origin.
4. Express applies Helmet, configured CORS, JSON parsing and structured request logging, then matches the health route.
5. The route returns status 200 and exactly `{ "status": "ok" }`.
6. The typed client resolves the JSON. The UI shows “API connected”; a timeout or network error shows “API unavailable” and a retry action.

## Backend and runtime details

The health route deliberately does not query PostgreSQL or Redis. `app.ts` exports `createApp()` and never listens on a port, so Supertest imports the app directly. `server.ts` creates the HTTP server and owns lifecycle behavior. On SIGINT or SIGTERM it closes the listener, with a ten-second forced-connection-close fallback.

The API loads `.env` whether launched from the repository root or API workspace. Zod coerces and bounds the port, restricts `NODE_ENV`, and splits the CORS origin list. Database URLs, JWT and AI keys are not validated because this phase does not need them.

Helmet sets standard security headers. CORS controls which browser origins can read cross-origin responses; local same-origin proxy traffic does not need a browser CORS exception. Pino HTTP records request method/path and response status and redacts authorization/cookie headers. JSON request bodies are capped at 100kb by default.

Unknown routes return a structured JSON 404. The central error handler returns stable error shapes with generic server messages, so parser or internal errors do not expose stack traces. Structured error details can still be logged server-side.

## Frontend, design and production

The shell uses React Router links and a route outlet. Desktop navigation collapses into an accessible disclosure menu and a bottom navigation bar at mobile widths. Theme state is stored locally; CSS custom properties hold the semantic palette, and Tailwind maps semantic names to those variables. Components can use the same `brand`, `surface`, `muted` and `line` concepts in either theme. A reduced-motion media query minimizes animation for users who request it.

Vite serves the frontend during development and proxies `/api` to Express. The root build compiles shared contracts first, then API, then web. In production the API serves the web build and uses a SPA fallback for non-API paths, preserving API routing under `/api`. Future WebSocket connections are reserved for `/ws`.

PostgreSQL is the planned durable data store. Redis is included for future cross-instance WebSocket fanout. Compose can start both with named volumes; neither is needed by the Phase 1 UI/API. Prisma is configured for PostgreSQL without speculative application models.

## Testing and CI

Vitest runs in non-watch mode from the root. Supertest exercises the Express app without opening a port. React Testing Library checks route content, navigation, theme interaction, match preview, connectivity states and state components. GitHub Actions installs via `npm ci`, then runs lint, format check, typecheck, tests and build. CI does not need database or provider secrets.

## Interview questions and answers

1. **Why use a monorepo?** It keeps related apps and shared contracts together, and gives one install and command surface while retaining clear package boundaries.
2. **Why are React and Express separate apps?** They have different runtime jobs and build tools. A browser UI can evolve independently from HTTP services.
3. **What do npm workspaces do here?** npm discovers the configured packages, installs dependencies at the root and links `@krikbuzz/shared` locally.
4. **What does strict TypeScript help with?** It catches many missing/null/type mismatches during development. Runtime requests still need validation.
5. **Why use Zod?** JavaScript environment variables arrive as strings and can be missing or malformed. Zod parses them into a typed, validated config.
6. **How does the frontend reach Express?** It requests `/api/health`; Vite proxies `/api` to port 4000 in development. Production is designed for one Express origin.
7. **What does the Vite proxy do?** It forwards development requests, so browser code can use a same-origin relative URL without hardcoding a local API host.
8. **Why separate `app.ts` from `server.ts`?** Tests can import and exercise middleware/routes without binding a socket. Only the server module starts a listener.
9. **What does the health endpoint prove?** It proves the API process can answer HTTP. It does not prove database, Redis or AI availability.
10. **What is centralized error handling?** Express routes and parsing failures reach one middleware that chooses a status and consistent JSON error body.
11. **How are internal stack traces handled?** Client responses use generic text for server failures; errors are logged on the server. No stack text is returned by the handler.
12. **What do Helmet and CORS do?** Helmet adds common HTTP security headers. CORS tells browsers which origins can read cross-origin responses; it is not authentication.
13. **Why is JSON size limited?** A request size limit reduces accidental or abusive oversized body processing. The default here is 100kb and can be configured.
14. **Why include PostgreSQL and Redis before using them?** They establish the expected local infrastructure. PostgreSQL will store domain state; Redis is planned for multi-instance event distribution.
15. **How does the design system work?** Semantic CSS variables define colors, Tailwind names map to those variables, and components rely on semantic roles instead of one-off colors.
16. **How is the production SPA served?** The build creates static web assets. Express serves those assets and returns the SPA entry point for non-API routes.
17. **Why is the match card labeled illustrative?** Phase 1 has no simulator or feed, so clear labeling avoids implying static values are live data.
18. **How does graceful shutdown work?** SIGINT/SIGTERM stop accepting new connections and allow active requests to finish, then force-close lingering connections after a timeout.
19. **How will WebSocket reconnect replay work?** The future client sends its last sequence as `since`; the server replays later persisted deliveries and then joins live distribution with an ordering boundary.
20. **How can a developer debug “API unavailable”?** Check API terminal startup and `PORT`, open `/api/health`, check browser network errors, verify Vite proxy target and CORS origin, then retry.

## Trade-offs and failure checks

- The health response remains minimal by contract, so deployment monitoring needs separate dependency/readiness checks later.
- Express serves static assets for one-origin deployment; a separate CDN could improve global asset caching but adds infrastructure.
- The initial shared package stays small to avoid speculative contracts.
- If `npm ci` fails, inspect Node version and lockfile/workspace package consistency. If TypeScript fails, run each workspace typecheck and resolve the first source error. If tests fail in jsdom, check fetch mocks and cleanup. If a production route returns an API 404, confirm the `/api` middleware precedes the SPA fallback. If Docker validation fails, check daemon availability and `.env` substitutions.

## Verification record

On 2026-12-24, `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm run test` (9 tests), and `npm run build` passed. The health endpoint returned HTTP 200 with exactly `{"status":"ok"}` both directly and through Vite's `/api` proxy. The production server returned the built SPA for `/predictions` and a JSON 404 for an unknown API route. The smoke check used in-process HTTP servers because long-lived processes from separate tool commands were not reachable across this environment's process boundary. `docker compose config --quiet` passed; Docker service startup remains unverified. Chrome layout inspection was completed during Phase 1.1. Full npm audit has four high findings in the Prisma 6 CLI chain, while the production-only audit has zero findings. See `PROGRESS.md` for remaining work.

## Clean checkout TypeScript resolution

The web app imports health and error types from `@krikbuzz/shared`. npm workspaces link that package locally, while its `types` and `exports` fields point TypeScript to `packages/shared/dist/index.d.ts`. The previous root `typecheck` command ran shared's `tsc --noEmit`, which checked the source without writing that declaration file. CI starts from a fresh checkout, so the web compiler could not resolve the package. A developer's previous build could leave `dist/index.d.ts` on disk and hide the problem.

The root `typecheck` command now builds shared first, then checks API and web. The normal production build already uses this order. The web scripts use `tsc -p` because the web project has no TypeScript project references. This also avoids creating a build-mode cache. The previously tracked `tsconfig.tsbuildinfo` was removed and future caches are ignored. On 2026-12-25, the failure was reproduced after deleting generated output. A clean `npm ci`, lint, format check, typecheck, 10 tests, and build then passed. Remote GitHub Actions results remain pending.
