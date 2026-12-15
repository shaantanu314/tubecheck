# PR review guidelines (TubeCheck)

The factory's Reviewer applies this to every PR, and the Builder checks its own diff against it first. Every factory PR
merges into `factory/next`; `main` is production and changes only through the release PR that Shaantanu tests on the preview.
`CLAUDE.md` holds the stack and database rules; this file is the checklist.

## 1. Risk first

Answer these four in the merge comment:

1. **What behaviour changes?** For signed-in creators, for anonymous visitors, and for anything stored.
2. **What could break, and for whom?** Other users' data, sign-in and YouTube access, API callers, pages that read the
   changed data, the Vercel build, cost and quotas.
3. **Does a revert fully undo it?** If not (rewritten or deleted documents, a one-way data change): needs Shaantanu.
4. **What do the tests prove?** The acceptance criteria and the failure path.

Grade it `risk: low` (contained, tested), `medium` (user-visible behaviour or copy), or `high` (auth, sessions, Google
scopes, a query on user data, a shared module, a stored shape). High-risk PRs still merge to `factory/next` when they
pass, and lead the release PR's test list.

## 2. Blocking: request changes

- **Every query on user data filters by the signed-in user's id** (from `auth.api.getSession`). One unfiltered query
  leaks another creator's channel data.
- **Server stays server.** Nothing under `"use client"` imports `mongodb`, `@/lib/db`, `@/lib/auth` or a secret.
  Secrets are never `NEXT_PUBLIC_`.
- **Input is validated** (e.g. `zod`) before it reaches a query, an AI prompt or YouTube.
- **Stored data stays readable.** New fields are optional or defaulted; documents written before the PR still load.
  New indexes are declared in `src/lib/db.ts`.
- **Errors are handled, not hidden.** No floating promises and no silent `.catch(() => {})` (lint enforces both). API
  routes return a clear error status; the UI shows an error state instead of empty data.
- **Google scopes don't change quietly.** Any change to `src/lib/youtubeScopes.ts` or the sign-in scopes is `risk: high`
  and says why in the PR: new scopes re-prompt every user and can need Google's verification.
- **Cost and quota are stated.** New or extra AI calls (OpenRouter) or YouTube API calls per user action are named with
  their rough cost or quota units, are bounded, and go through `src/lib/quota.ts` limits. A new paid service, or a
  higher cost per user, needs Shaantanu.
- **Claims are sourced.** Anything the app tells creators about YouTube or Meta rules (AI labels, originality,
  monetisation, deadlines) matches the source it cites. A wrong rule is a product bug.
- **Vercel-safe.** No network calls at build time; functions finish well under 5 minutes; cron at most daily.
- **Tests:** behaviour, not implementation; DB tests wrapped in `describe.skipIf(!process.env.MONGODB_URI_TEST)` with a
  throwaway database; providers mocked, never called live.
- **CI is green**: `bash scripts/ci.sh` (guard, lint, tests, build).

## 3. Worth a comment, not a block

- Naming, small duplication, copy tone, styling details. List them as nits in the merge comment.

## 4. Merge comment

```
✅ risk: high · changes: agency view lists all channels of the signed-in user
could break: channel list query → filtered by session user id (scans.ts:42), covered by scans.db.test.ts
evidence: CI green; empty and error states tested
nits: column header copy
```
