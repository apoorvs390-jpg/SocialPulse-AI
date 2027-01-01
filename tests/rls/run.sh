#!/usr/bin/env bash
# Runs ALL migrations (in file-name order) against a THROWAWAY Postgres (never your real Supabase DB) and checks isolation, permissions and monitoring rules.
# Usage: PGURL=postgresql://postgres@localhost:5432/rls_scratch bash tests/rls/run.sh
set -euo pipefail
: "${PGURL:?set PGURL to an empty scratch database (superuser)}"
cd "$(dirname "$0")/../.."
q() { psql "$PGURL" -v ON_ERROR_STOP=1 -q "$@"; }
q -f tests/rls/setup.sql
for f in supabase/migrations/*.sql; do q -f "$f" >/dev/null; done
out=$(mktemp); trap 'rm -f "$out"' EXIT
for f in rls rls_otp rls_sync perms rls_mon; do psql "$PGURL" -q -f "tests/rls/$f.sql" | tee -a "$out"; done
# psql's \quit cannot set an exit status, so every suite prints its failure count and we fail on any non-zero one.
if grep -Eq 'failures:? [1-9]' "$out"; then echo 'DATABASE TESTS FAILED'; exit 1; fi
echo 'database tests: all passed'
