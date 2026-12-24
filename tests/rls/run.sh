#!/usr/bin/env bash
# Runs migrations 001-007 against a THROWAWAY Postgres (never your real Supabase DB) and checks isolation rules.
# Usage: PGURL=postgresql://postgres@localhost:5432/rls_scratch bash tests/rls/run.sh
set -euo pipefail
: "${PGURL:?set PGURL to an empty scratch database (superuser)}"
cd "$(dirname "$0")/../.."
q() { psql "$PGURL" -v ON_ERROR_STOP=1 -q "$@"; }
q -f tests/rls/setup.sql
for f in supabase/migrations/*.sql; do q -f "$f" >/dev/null; done
psql "$PGURL" -q -f tests/rls/rls.sql
psql "$PGURL" -q -f tests/rls/rls_otp.sql
psql "$PGURL" -q -f tests/rls/rls_sync.sql
