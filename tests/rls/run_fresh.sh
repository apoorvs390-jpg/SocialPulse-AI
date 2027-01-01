#!/usr/bin/env bash
# Fresh-install check on a THROWAWAY database: no default privileges, then every migration, then the privilege audit.
# Usage: PGURL=postgresql:///rls_fresh bash tests/rls/run_fresh.sh
set -euo pipefail
: "${PGURL:?set PGURL to an empty scratch database (superuser)}"
cd "$(dirname "$0")/../.."
q() { psql "$PGURL" -v ON_ERROR_STOP=1 -q "$@"; }
q -f tests/rls/setup_noprivs.sql
for f in supabase/migrations/*.sql; do q -f "$f" >/dev/null; done
q -f tests/rls/perms.sql
