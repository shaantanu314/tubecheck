# TubeCheck: rules for agents working in this repo

TubeCheck finds which of a creator's videos will trip YouTube's inauthentic / reused-content review, before they apply
or appeal. This repo is a target of Shaantanu's factory (`shaantanu314/factory`, config `targets/tubecheck.yml`): its PM,
Researcher, Architect, Builder and Reviewer follow the factory's `CLAUDE.md` for process and **this file for code**.
It was moved here from `shaantanu314/saas-lab/apps/tubecheck`; older issue and commit references point at saas-lab.

## Layout

```
src/                  Next.js App Router app (TypeScript, Tailwind)
src/lib/db.ts         the ONLY place that creates the MongoDB client; also ensures indexes
scripts/ci.sh         what CI runs; run `bash scripts/ci.sh` before opening a PR
scripts/guard.sh      security checks (secrets, env names, DB access from client code)
```

## Stack (don't deviate without a `needs-shaantanu` issue)

- Next.js (App Router, TypeScript, Tailwind), npm. Frontend and API routes deploy on Vercel.
- MongoDB Atlas via the official `mongodb` driver, database named by `MONGODB_DB`.
- Auth: Better Auth with **email + password** and **Google** sign-in. Google sign-in also carries the YouTube access.
- Tests: Vitest (`npm test`). Every feature PR adds or updates tests.
- AI features call provider APIs (OpenRouter) from **server-side** route handlers only, with a credit limit on the key.
- Vercel functions must finish well under 5 minutes; Vercel cron runs at most once a day on this plan.

## Database rules

- Never hard-code a database name; production is `tubecheck`, previews `tubecheck_preview`.
- **The database is only touched from server code** through `src/lib/db.ts`. Nothing under a `"use client"` file may import
  `mongodb`, `@/lib/db` or `@/lib/auth`. There is no row-level security: **every query on user data filters by the
  signed-in user's id** (from `auth.api.getSession`). The Reviewer rejects any query that doesn't.
- Validate all input (e.g. with `zod`) before it reaches a query; never pass request bodies straight into a filter.
- Indexes are declared in `src/lib/db.ts` and created idempotently on first connection. No migration tool: schema changes
  stay backward-compatible with existing documents. Cache the client across invocations (module-level promise).
- Agents can't reach Atlas. **DB tests run in GitHub Actions** against `MONGODB_URI_TEST`, use a throwaway database
  `tubecheck_ci_<random>` and drop it in `afterAll`. Wrap them in `describe.skipIf(!process.env.MONGODB_URI_TEST)`.

## Secrets and env vars

- Agents never see real secret values. They live in **Vercel project settings** (runtime) and **GitHub Actions secrets** (CI).
- A new variable: add its name (no value) to `.env.example`, read it via `process.env`, and open a `needs-shaantanu` issue
  saying which variable, what it is for, and where to put it.
- `NEXT_PUBLIC_*` is visible in the browser; nothing secret is ever `NEXT_PUBLIC_`. DB URIs, auth secrets and AI keys are
  server-only. Never commit `.env` files, keys, tokens or connection strings with passwords: `scripts/guard.sh` fails CI.

## Hard limits: open a `needs-shaantanu` issue and wait

- Anything that costs money: paid plans, paid APIs beyond the existing keys, domains. Payments and billing (Stripe,
  Razorpay…): only a pricing page or waitlist.
- Public launches or posting anywhere (Product Hunt, Reddit, X, emails to people), new external services or accounts,
  collecting personal data beyond email, anything legal (ToS, privacy policy wording).
- Deleting databases or collections with real data, force-pushing `main`.
- Merging any change to a protected path: `CLAUDE.md`, `REVIEW.md`, `eslint.config.mjs`, `scripts/`, `.github/`.

## Style and review

- **`REVIEW.md` is the review checklist**: every PR is checked against it, so check your own diff first.
  Lint has a warnings cap in `package.json` (a ratchet): never raise it; lower it when you fix old warnings.
- Factory PRs target `factory/next`; `main` is production and changes only through the release PR Shaantanu tests.
- Branches `factory/<issue>-<short>`; squash-merge only; PR body starts `Closes #<issue>`.
- The Reviewer checks: acceptance criteria truly met, tests that test behaviour, no secrets or DB/auth reachable from client
  code, every user-data query filtered by user id, input validated, new indexes in `src/lib/db.ts`, no unrelated changes,
  and that it builds on Vercel (no build-time network calls, no long-running functions).
- A gap is "small" (merge, then open a follow-up) only if CI is green, the app behaves correctly without the fix, and it
  touches no security, auth, query, secret or env value. Everything else blocks. When unsure, block.
