# RSS synchronization engine

## What was wrong (root causes found in the previous code)
1. **Timeout.** Feeds were fetched strictly one after another, and every article cost 4+ database round-trips (one upsert, then per article: load all topics, delete old matches, insert matches). 27 feeds x up to 100 articles = about 10,000 sequential calls. Measured with the old code on a simulated run (27 feeds x 100 articles, an unrealistically fast 5 ms per database call): still running after 25 s with 4,635 calls made and 1,156 of 2,700 articles stored; at a realistic 40 ms per call it needs about 7 minutes. Vercel stops it at 60 s.
2. **Only 5 feeds ever got a timestamp / 22 never.** The feed list had no ordering, so every run started at the same feeds, ran out of time at the same place and killed the function mid-way. The same early feeds were always served; the rest were never reached.
3. **Timestamps but zero articles.** A failed article insert was only counted (`errors++`); the feed was still stamped `last_sync` and its `last_error` cleared. While the table permissions were missing, every insert failed, yet 5 feeds looked synchronised. Because later runs only read items newer than `last_sync`, articles published before that false timestamp were never fetched again.
4. **Silent drops** that also give zero articles: Atom entries with more than one `<link>` (very common) produced no link and were skipped; items with an unparseable date were skipped; RSS 1.0 (RDF) feeds were not read at all.
5. **No overlap protection** between the 5/15-minute cron and "Sync now".

The code cannot tell which of causes 3 and 4 hit your 5 feeds; both were real and both are fixed. After applying the migration the first sync will show per feed what happens (`last_error` is now always meaningful).

## What changed
- **Bounded parallelism**: 4 feeds at a time (3-5, `SYNC_CONCURRENCY`), each with its own 10 s request timeout plus an overall guard, so a hanging site can neither block a lane nor stop the run.
- **Time budget**: no new feed is started after 42 s (`SYNC_BUDGET_MS`, 10-50 s), so a call always ends before the 60 s limit. The run reports `remaining` and returns normally (`partial`).
- **Resumable, nobody starves**: feeds are processed oldest-attempt first, never-attempted feeds first. `Sync now` repeats server batches from the RSS Feeds page (progress bar) until every feed was tried once in that cycle; cron simply continues next time.
- **Batched writes**: per feed one upsert (`ON CONFLICT (url) DO NOTHING`), one topic-match insert, one feed update. Topics are loaded once per run. 27 x 100 articles now need about 100 database calls instead of more than 10,000; the same simulation completes in ~0.7 s.
- **Honest status**: `last_sync` is set only after articles were really written; any database error makes the feed *failed* (`last_error`, `failure_count`, entry in the error log, server log) and the same items are retried. Failing feeds back off (x2 per failure, max x8 of their interval).
- **Duplicates**: URL unique constraint (tracking parameters removed), duplicates inside a batch and across feeds ignored. **Freshness**: first sync of a feed keeps 24 hours; later syncs read from the last success minus 10 minutes (overlap is harmless because of URL de-duplication). Undated items: only the newest 20 per run.
- **Overlap lock**: `acquire_sync_lock` (database, atomic, expires after 90 s if a run dies). A second request gets HTTP 409 (manual) or an immediate no-op (cron).
- **Counters**: every call returns processed / succeeded / failed / inserted / duplicates / older-than-window / invalid / classified / remaining; each run is stored in `sync_runs` (status complete or partial, duration, pending).
- **Cron**: `supabase/cron.sql` now calls every 5 minutes; only due feeds are fetched, so it is cheap and clears a backlog quickly.
- Unchanged: RLS, the dashboard theme, feeds (none deleted), the service-role key stays server-side (checked: not present in any client bundle).

## Apply
1. Supabase SQL Editor: run `supabase/migrations/007_sync_engine.sql`. It adds columns, the lock and a repair that resets `last_sync` only for feeds that claim a sync but have no stored article (your 5 feeds), so their first-sync 24-hour window applies again. No feed is deleted.
2. Deploy (merge the pull request, or use the Vercel preview of `development`).
3. Sign in as admin > **RSS Feeds** > **Sync now**. Watch the progress bar and the counters. Then check in SQL:
   - `select count(*) from news_items;`
   - `select name, last_sync, last_attempt_at, failure_count, last_error from rss_feeds order by name;`
   - `select started_at, status, feeds, inserted, duplicates, stale, failed_feeds, pending, duration_ms from sync_runs order by id desc limit 10;`
4. Re-run `supabase/cron.sql` (with your site address and `CRON_SECRET`) to switch the schedule to every 5 minutes.

Optional tuning (Vercel environment variables): `SYNC_CONCURRENCY` (3-5, default 4), `SYNC_BUDGET_MS` (10000-50000, default 42000).

## Free-tier notes
Everything runs on Vercel Hobby (60 s function limit) and Supabase Free. Each call stays under the limit by design; a large backlog is cleared over several calls instead of one long one. Supabase Free pauses projects after a week of inactivity, which also pauses cron.

## Testing performed
- `tsc --noEmit` clean; `next build` OK.
- `npm test`: 62 tests, including `tests/sync.test.ts` (parsing incl. Atom/RDF regression, 24 h filter, scheduling and back-off, bounded concurrency, deadline, per-feed timeout, failure isolation, the zero-articles regression, duplicates, resumable cycle, overlap lock, scrubbed secrets, a 27 x 100 simulation).
- `npm run test:rls`: lock behaviour, batched `ON CONFLICT DO NOTHING` semantics and the repair function on PostgreSQL 16.
- Route checks on `next start`: `/api/sync` 403 unauthenticated / foreign origin, `/api/cron/sync` 401 without the secret.

## Not verified
Real feeds (some sites block datacenter IPs and will show 403 in `last_error`), real Supabase/PostgREST latency, the live Vercel run, and PostgREST's `ignoreDuplicates` response (it is documented to return only inserted rows; this was tested only at the SQL level and in the stand-in). Hindi AI summaries are still not implemented.
