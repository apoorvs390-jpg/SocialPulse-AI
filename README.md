# SocialPulse AI (Phase 2: Next.js + Supabase)

## Implemented
- Next.js 14 (App Router, TypeScript), light UI and sidebar carried over from Phase 1
- Supabase email/password auth; session refresh in middleware
- Roles `admin` / `editor` / `viewer`, enforced by Row Level Security (not only in the UI). The first account created becomes admin.
- Database-backed news: add, edit, delete, search, sentiment and topic filters; keyword classification into the 45 topics (`/api/news`)
- Topic Manager: enable/disable, add custom topics, add keywords
- Dashboard KPIs, 14-day trend, topic ranking and latest news computed from the database
- Tables for handles, RSS feeds, captions, posters, scheduled posts and analytics (schema only)
- `/api/integrations/[provider]`: admin-only placeholder that returns 501

## Not implemented yet
RSS/Meta/X fetching, AI analysis, poster/caption/calendar/publishing/analytics/report screens, user and role management UI (change roles via SQL), exclusion keywords UI, CSV import, audit log, job queue, credential vault, alias keywords for the default topics (matching uses topic-name terms plus keywords you add).

**Status: this code has not been built, type-checked or run against a live Supabase project.** Run the steps below and report errors.

## Setup
1. Create a project at supabase.com.
2. SQL Editor: run `supabase/migrations/001_schema.sql`, then `002_seed_topics.sql`.
3. Authentication > Providers: keep Email enabled. If you disable email confirmation, sign-up logs in immediately. Authentication > URL Configuration: set Site URL to your Vercel URL and add it to Redirect URLs.
4. Project Settings > API: copy the Project URL and the `anon` public key.
5. Local: `cp .env.example .env.local`, fill both values, then `npm install && npm run typecheck && npm run dev`.
6. Vercel: Project > Settings > Environment Variables, add `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Framework preset: Next.js (remove the old Output Directory override). Redeploy.
7. Open the site, click Create account with your email (you become admin).
8. Promote others in the SQL editor: `update profiles set role='editor' where email='someone@example.com';`

The anon key is public by design; data is protected by RLS. Never put the Supabase `service_role` key or any future Meta/X/AI secret in `NEXT_PUBLIC_*` variables or in Git.

The old static app remains at `public/index.html` for reference and can be deleted.
