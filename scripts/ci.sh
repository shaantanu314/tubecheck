#!/usr/bin/env bash
# What CI runs. Agents: run `bash scripts/ci.sh` from the repo root before opening a PR.
set -euo pipefail
cd "$(dirname "$0")/.."

bash scripts/guard.sh

# Dummy values so builds never depend on real secrets.
# Builds must not connect to the database; DB tests use MONGODB_URI_TEST (set in CI, absent locally → skipped).
export BETTER_AUTH_SECRET="${BETTER_AUTH_SECRET:-ci-dummy-secret-at-least-32-characters-long}"
export NEXT_TELEMETRY_DISABLED=1
[ -n "${MONGODB_URI_TEST:-}" ] || echo "ci: MONGODB_URI_TEST not set — DB tests will be skipped (CI runs them)"

[ -f package-lock.json ] || { echo "ci: package-lock.json is missing — commit it"; exit 1; }
npm ci --no-audit --no-fund
npm run lint --if-present
npm test --if-present
npm run build
echo "ci: all checks passed"
