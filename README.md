# SocialPulse AI (Next.js + Supabase)

## Status

**Implemented in code (NOT yet built, type-checked, or run: no tests exist):**
- Login, admin/editor/viewer roles enforced by database rules (first account = admin)
- News add/edit/delete/search/filter, 45 Hindi topics, Topic Manager, database-driven dashboard
- API Integration Center (admin only): save credentials encrypted with AES-256-GCM on the server, masked after saving (only last 4 characters shown), enable/disable, delete, daily/monthly limits, usage view, error logs
- Free-limit guard: when a configured daily or monthly limit is reached the provider is suspended. The app has no code that buys credits or turns on billing.
- RSS collection worker: SSRF-guarded fetch, de-duplicates by URL, keeps the last 24 hours on a feed's first sync, classifies into the topics, logs each run. Triggered by Supabase pg_cron.
- Connection-test adapters (read-only requests, written from public docs, unverified against live accounts): Meta Graph, X (official), YouTube Data, Gemini, Groq, OpenRouter, Cerebras, Mistral, Hugging Face, Ollama, NewsAPI, NewsData.io, GNews, TheNewsAPI.

**Pending:** collection of posts from Facebook/Instagram/X/YouTube handles; collection from NewsAPI-style providers; Hindi summaries with AI; backup-provider failover; connection tests for Instagram Discovery, TwitterAPI.io, Weir, Sorsa, RapidAPI, Bright Data, ScrapeCreators, Mediastack; poster/caption/calendar/publishing/analytics/report screens; role-management screen; audit log. These providers can store credentials, but Test/Sync say so honestly.

## Setup for non-technical users

### A. Supabase (database)
1. Go to supabase.com, sign in, **New project** (free plan). Wait until it is ready.
2. Left menu **SQL Editor** > New query. Paste the contents of `supabase/migrations/001_schema.sql` > Run. Repeat with `002_seed_topics.sql`, then `003_api_config.sql`.
3. **Project Settings > API**. Keep this page open. You need: Project URL, `anon` key, `service_role` key.
4. **Authentication > URL Configuration**: set Site URL to your Vercel site address.

### B. Vercel (website)
1. Open your project > **Settings > Environment Variables**. Add these (all environments):

| Name | Value |
|---|---|
| NEXT_PUBLIC_SUPABASE_URL | Project URL |
| NEXT_PUBLIC_SUPABASE_ANON_KEY | anon key |
| SUPABASE_SERVICE_ROLE_KEY | service_role key (secret: only here) |
| CREDENTIAL_ENCRYPTION_KEY | a long random phrase, 32+ characters. Write it down somewhere safe. If you lose or change it, saved API keys cannot be read and must be re-entered. |
| CRON_SECRET | another long random phrase |

2. **Settings > General**: Framework Preset = Next.js; clear any Output Directory override.
3. **Deployments > Redeploy** (after the pull request is merged).

### C. First login
Open the site > **Create account**. The first account becomes administrator. Others start as viewers; to promote someone run in the SQL Editor: `update profiles set role = 'editor' where email = 'name@example.com';`

### D. Turn on automatic collection
1. Add feeds on **RSS Feeds** and click Sync now to check them.
2. Open `supabase/cron.sql`, replace `YOUR-SITE` and `YOUR_CRON_SECRET`, and run it in the SQL Editor. Supabase then calls your site every 15 minutes. (The secret is stored inside that cron job in your own database.)

### E. API keys
**API Configuration** > open a provider > paste the key > Save > Test connection. Keys are entered only on the deployed site, never in GitHub or Claude. Set daily/monthly limits to match each provider's free plan.

## Local development
`cp .env.example .env.local`, fill the values, `npm install && npm run typecheck && npm run dev`.

Known limits: usage counters are not atomic; DNS rebinding is only partly mitigated; Vercel functions stop after 60 s, so large feed lists may need more frequent runs.
