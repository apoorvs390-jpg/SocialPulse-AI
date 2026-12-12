# Multi-user model, security audit and migration 005

## Roles (database enum unchanged: admin, editor, viewer)
| Role | How it is obtained | Can do |
|---|---|---|
| **admin** | The first account ever created (yours). Changed only by an admin on the Users page or in SQL. | Everything, including API Configuration, SMTP, RSS/handle sources and user management. |
| **editor** | Promoted by an admin. | Add/edit shared news and topics. |
| **viewer** | Automatic for every new sign-up (non-privileged "user"). | Read shared news; use their own private content. |

Anyone can register with their own email and password (email confirmation stays on). New accounts are always `viewer`; there is no way to choose a role at sign-up. Existing roles are not modified by migration 005, so your admin account keeps its privileges.

## What each person can see
- **Shared (all signed-in users, read-only unless editor/admin):** news collected by the shared worker, topics and keywords, source list.
- **Private to the owner, enforced by the database (admins included):** generated captions, poster projects, scheduled posts, analytics records, reports, connected social accounts. An admin cannot read another user's private rows.
- **Admin only:** provider credentials (encrypted, server-only), SMTP settings and email log, API usage/error logs, sync history, user list and roles.
- **Never readable from a browser by anyone:** `provider_configs` and `smtp_config` (ciphertext). Only server routes with the service-role key touch them.

## Audit of the previous rules (findings fixed by 005)
1. `generated_captions`, `poster_projects`, `scheduled_posts` were readable by every signed-in user -> now owner-only.
2. `analytics_records` had no owner column -> added `created_by`; owner-only. (Existing rows have no owner and become invisible; none are created by the app yet.)
3. `sync_runs` (error notes) readable by all -> admin-only read.
4. Browser roles could technically write operational tables if a policy were ever added -> INSERT/UPDATE/DELETE revoked on `api_usage`, `api_error_logs`, `sync_runs`, `email_logs`.
5. Credential tables relied on "RLS with no policies" only -> table privileges also revoked from `authenticated`.
6. `anon` held Supabase's default table grants -> revoked on all tables and sequences; default privileges tightened.
7. `my_role()` / `handle_new_user()` executable by `anon` -> revoked (`my_role()` stays executable by signed-in users because policies need it).
8. `profiles`: admins could update any column from a browser; users could not edit their own name -> browsers may now update only `display_name`, `language`, `timezone` of their own row. `role` and `email` can no longer be changed from any browser, including by admins; role changes go through the admin-only `/api/users` route.
9. New `social_accounts` and `reports` tables are owner-only from creation. `social_accounts` has no token columns on purpose.

Known, accepted design points: editors can edit/delete any shared news item and topic; all signed-in users can read the source list (no secrets in it); first-account-is-admin is decided by a table check in the sign-up trigger (fine for a single owner, but make sure you create your account before sharing the sign-up link).

## Apply
1. Back up (Supabase > Database > Backups) if you have data you care about.
2. SQL Editor: run `supabase/migrations/005_multiuser.sql` once. It is additive and does not change existing roles.
3. Check that you are still admin: `select email, role from profiles order by created_at;`
4. Merge/deploy the code. No new environment variables.

## Test
- `npm test`: unit/authorization checks (no database needed).
- `npm run test:rls`: runs migrations 001-005 against a **scratch** PostgreSQL (never your real database) and checks 102 isolation rules (cross-user reads/writes, privilege escalation, anonymous access, credential tables, grants). Example: `createdb rls_scratch && PGURL=postgresql:///rls_scratch npm run test:rls`.
- These use a stand-in for Supabase's `auth` schema and roles; behaviour on the real Supabase project is still worth a manual check (below).

## Manual check on the live site
1. Register a second account in a private window; confirm the email. It should show no Users, API Configuration, RSS Feeds or Handle Manager links, and opening `/users` or `/api-configuration` by URL should bounce to the dashboard.
2. Header shows only the profile menu (name or email, My Profile, Account Settings, Sign out), no role badge.
3. As admin, open Users and promote/demote that account; you cannot change your own role.
