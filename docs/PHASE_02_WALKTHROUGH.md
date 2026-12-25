# Phase 2 technical walkthrough: database and authentication

## What is implemented

Phase 2 adds real PostgreSQL users, signup, login, signed Bearer tokens, current-user lookup, and server-enforced fan/admin roles. The match desk still uses illustrative fixtures. The only admin-protected route today is `GET /api/auth/admin-check`, an authorization probe that returns 204 and does not simulate cricket.

```mermaid
sequenceDiagram
  participant Browser
  participant API as Express
  participant DB as PostgreSQL
  Browser->>API: POST /api/auth/signup {email,password,name}
  API->>API: Zod validation, normalize email, scrypt hash
  API->>DB: Insert User with unique email and FAN role
  API-->>Browser: 201 {token,user}
  Browser->>API: GET /api/auth/me, Bearer token
  API->>API: Verify HS256 signature, issuer, audience, expiry
  API->>DB: Read current user and role
  API-->>Browser: 200 {user}
  Browser->>API: POST /api/auth/login {email,password}
  API->>DB: Find normalized email
  API->>API: Verify stored scrypt hash
  API-->>Browser: 200 {token,user}
```

## The important files

| File                                                                   | Responsibility                                                                                                           |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `apps/api/prisma/schema.prisma`                                        | `User` table, unique email, role enum and defaults.                                                                      |
| `apps/api/prisma/migrations/20261225130928_initial_auth/migration.sql` | Reproducible initial SQL schema change.                                                                                  |
| `apps/api/src/lib/db.ts`                                               | One reusable Prisma Client, including across development reloads.                                                        |
| `apps/api/src/config/env.ts`                                           | Zod checks current configuration; production requires database URL and a signing secret of at least 32 characters.       |
| `apps/api/src/lib/password.ts`                                         | Asynchronous Node scrypt with random salt and timing-safe hash comparison.                                               |
| `apps/api/src/lib/token.ts`                                            | Issues and verifies 12-hour HS256 JWTs with issuer, audience and user ID subject.                                        |
| `apps/api/src/routes/auth.ts`                                          | Validates requests, signs users up, logs them in, restores `/me`, applies rate limiting, authentication and role checks. |
| `apps/api/src/app.ts` / `server.ts`                                    | Constructs the testable Express app / starts the listener and disconnects Prisma during shutdown.                        |
| `apps/api/prisma/seed.ts`                                              | Explicit, repeatable local admin and fan seed; refuses production execution.                                             |
| `apps/web/src/features/auth/AuthContext.tsx`                           | Login state, session restoration, logout and authenticated API requests.                                                 |
| `apps/web/src/features/auth/AuthForm.tsx`                              | Accessible real login and signup forms.                                                                                  |
| `.github/workflows/ci.yml`                                             | Clean install, PostgreSQL service, migration, tests and quality gates.                                                   |

## Key ideas and interview answers

1. **Why PostgreSQL?** Users require durable records and a database-enforced unique email. PostgreSQL provides transactions and constraints needed by later match events too. Redis is not needed for Phase 2 auth.
2. **What does Prisma do?** `schema.prisma` declares the data model. Prisma generates a typed `PrismaClient`; `db.user.create` and `findUnique` then access PostgreSQL without handwritten SQL in request handlers.
3. **What is a migration?** The committed SQL in `20261225130928_initial_auth` changes an empty database into one containing the role enum and User table. `db:migrate:deploy` applies committed migrations in a deployment; `db:migrate:dev` creates new migrations while developing schema changes.
4. **Why hash instead of encrypt passwords?** Login only needs to compare a candidate password. `hashPassword` uses one-way scrypt, so the original password is not recoverable from the stored value. Encryption would require a reversible key.
5. **What is a salt?** `hashPassword` draws 16 random bytes for every account. Even identical passwords produce different hashes, which defeats simple precomputed hash lookups.
6. **How does JWT authentication work?** `issueToken` signs a token whose subject is the user ID. The browser sends it as `Authorization: Bearer ...`. `readToken` verifies the signature, algorithm, issuer, audience and expiry before `authenticate` loads the current user from PostgreSQL.
7. **How is JWT tampering detected?** A changed payload no longer matches the HS256 signature. `readToken` accepts only HS256 with the server-side secret; malformed or changed tokens produce 401.
8. **Authentication versus authorization?** `authenticate` establishes who the caller is. `requireRole(Role.ADMIN)` then checks what the current database user may do. A token's claimed role is never trusted.
9. **401 versus 403?** Missing, expired, malformed, or invalid Bearer credentials return 401. A valid fan requesting `/api/auth/admin-check` gets 403. An admin gets 204.
10. **How are duplicate signups handled?** The database has a unique index on email. The route converts Prisma's `P2002` unique-constraint error to HTTP 409, including when concurrent requests race.
11. **How is admin escalation prevented?** The signup Zod schema rejects unknown fields such as `role`, and creation explicitly sets `Role.FAN`. The only admin creation path in this phase is the deliberate local seed or an authorized database operation.
12. **How does login survive refresh?** `AuthProvider` stores the token in memory and `sessionStorage` for the current tab. On startup it calls `/api/auth/me` and waits before showing authenticated account UI. A failed validation clears the session.
13. **What happens when a JWT expires?** `/api/auth/me` or another protected request returns 401. The frontend clears its token and user. Client logout also clears the token, but a previously issued JWT is still valid on the server until its 12-hour expiry; there is no revocation list yet.
14. **How are brute-force attempts limited?** Signup and login share an `express-rate-limit` limit of ten attempts per client IP per 15 minutes, returning JSON HTTP 429. It is in memory and counts across those two routes in one API process.
15. **What changes with multiple API instances?** Users and authoritative roles remain shared in PostgreSQL. The in-memory rate limiter would be separate on each instance, so a shared Redis-backed limiter would be needed before horizontal scaling. The signing secret must be the same across replicas.

## One browser-to-database request

On signup, `AuthForm` validates the visible fields and calls `AuthProvider.signup`. That calls the centralized `requestJson` client to `POST /api/auth/signup`. In development Vite proxies `/api` to Express; in production Express serves the SPA and API on one origin. The route validates with Zod, normalizes email, hashes the password, and writes a fan user through Prisma. The database unique index protects against concurrent duplicates. The response contains only `{token,user}`; `publicUser` excludes `passwordHash`. The provider stores the token for the tab and shows the returned user.

## Security and operational trade-offs

- Salted scrypt uses Node's maintained crypto implementation with N=16384, r=8, p=1. Password operations are asynchronous. No plaintext password enters the database or public response.
- Session storage is browser accessible. An XSS bug could steal the token, so this phase retains Helmet, careful rendering and short-lived tokens. The 12-hour JWT has no refresh or immediate revocation mechanism.
- Login returns the same 401 body for a missing account and a wrong password. Rate limits are per process and per client IP; a distributed store is deferred until scaling.
- The `/api/health` response remains exactly `{ "status": "ok" }` even when PostgreSQL is unavailable. It measures API process availability, not database readiness.
- Prisma 6.19.3 was retained for the established schema/client convention. Audit reports four high entries through `prisma -> @prisma/config -> deepmerge-ts/effect`, even with `--omit=dev` because of peer dependency metadata. These modules are not used by HTTP request handlers; migration and build systems still require trusted schema/config inputs. A Prisma 8 migration requires separate adapter/configuration work.

## Local setup and debugging

Copy `.env.example` to ignored `.env`, set a local PostgreSQL URL and a random `JWT_SECRET` of at least 32 characters. Run `docker compose up -d`, `npm ci`, `npm run db:generate`, `npm run db:migrate:deploy`, then `npm run dev`. For integration tests, create a separate database, put its URL in `TEST_DATABASE_URL`, deploy the migration to that database, and run `npm run test`. Never point tests at the development or production database.

If Prisma reports a connection failure, check `docker compose ps`, the PostgreSQL host port, `DATABASE_URL`, and `npm run db:migrate:deploy`. If a clean install cannot import Prisma Client, run `npm run db:generate` and ensure the Prisma engine download is reachable. If signup returns 409, the normalized email already exists. If login returns 401, inspect the entered credentials without logging them. If `/me` returns 401 after a refresh, the token is invalid or expired; sign in again. If the browser cannot reach the API in development, check both dev servers and the Vite `/api` proxy target. CI uses its own PostgreSQL service and applies the committed migration before tests.
