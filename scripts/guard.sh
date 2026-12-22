#!/usr/bin/env bash
# Security and convention checks. Fails on: committed env files, secret-looking strings,
# secret NEXT_PUBLIC_ names, and database / server keys used from client components.
set -uo pipefail
cd "$(dirname "$0")/.."
fail=0
err() { echo "guard: ✗ $*"; fail=1; }

# Files to scan: tracked + new untracked, minus this script and lockfiles.
files=$( (git ls-files; git ls-files --others --exclude-standard) | sort -u \
  | grep -vE '^scripts/guard\.sh$|package-lock\.json$|^node_modules/|/node_modules/' || true)

# 1. No env files except .env.example
envs=$(echo "$files" | grep -E '(^|/)\.env($|\.)' | grep -vE '\.env\.example$' || true)
[ -n "$envs" ] && err "env files must not be committed: $envs"

# 2. Secret-looking strings
patterns='sk-[A-Za-z0-9_-]{20,}|sk_live_[A-Za-z0-9]{10,}|rk_live_|AKIA[0-9A-Z]{16}|-----BEGIN ([A-Z]+ )?PRIVATE KEY-----|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35}|eyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}|mongodb(\+srv)?://[^:/@<[:space:]]+:[^@[:space:]]+@'
for f in $files; do
  [ -f "$f" ] || continue
  if grep -IEn "$patterns" "$f" >/dev/null 2>&1; then
    err "possible secret in $f: $(grep -IEno "$patterns" "$f" | head -1 | cut -c1-40)…"
  fi
done

# 3. Secret values must not be NEXT_PUBLIC_
for f in $files; do
  [ -f "$f" ] || continue
  hit=$(grep -IEo 'NEXT_PUBLIC_[A-Z0-9_]*(SECRET|SERVICE|PRIVATE|TOKEN|PASSWORD)[A-Z0-9_]*' "$f" 2>/dev/null | head -1)
  [ -n "$hit" ] && err "$f uses $hit — secret values must not be NEXT_PUBLIC_"
done

# 4. Database and server-only keys never in "use client" files
for f in $(echo "$files" | grep -E '\.(t|j)sx?$' || true); do
  [ -f "$f" ] || continue
  if head -5 "$f" | grep -qE "^['\"]use client['\"]"; then
    grep -qE "from ['\"](mongodb|@/lib/db|@/lib/auth|@/lib/tokenCrypto|@/lib/youtubeAccount)['\"]|require\(['\"](mongodb|@/lib/db|@/lib/auth|@/lib/tokenCrypto|@/lib/youtubeAccount)['\"]|import ['\"](mongodb|@/lib/db|@/lib/auth|@/lib/tokenCrypto|@/lib/youtubeAccount)['\"]" "$f" \
      && err "$f is a client component but imports server-only modules (database, auth or token crypto)"
    grep -qE 'MONGODB_URI|BETTER_AUTH_SECRET|GOOGLE_CLIENT_SECRET|RESEND_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|GEMINI_API_KEY|_SECRET' "$f" \
      && err "$f is a client component but references a server-only key"
  fi
done

[ "$fail" = 0 ] && echo "guard: ✓ all checks passed"
exit "$fail"
