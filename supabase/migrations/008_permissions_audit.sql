-- Table-privilege audit. Idempotent and non-destructive. RLS POLICIES ARE NOT TOUCHED and RLS is never disabled:
-- privileges only decide whether RLS gets the chance to run. This makes a fresh install behave like production
-- (earlier runs failed with "permission denied for table topics / topic_keywords / news_topic_matches").
grant usage on schema public to anon, authenticated, service_role;

-- Server (service role, never in a browser): full access, including future tables, sequences and functions.
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant execute on functions to service_role;

-- Signed-in users: only what the existing RLS policies are written around.
grant select on topics, topic_keywords, news_items, news_topic_matches, rss_feeds, social_handles, profiles to authenticated;
grant insert, update, delete on topics, topic_keywords, news_items, news_topic_matches to authenticated;   -- policies: editor / admin
grant insert, update, delete on rss_feeds, social_handles to authenticated;                                -- policy: admin
grant select, insert, update, delete on generated_captions, poster_projects, scheduled_posts, analytics_records, social_accounts, reports to authenticated;  -- owner-only policies
grant select on sync_runs, api_usage, api_error_logs, email_logs to authenticated;                         -- admin-read policies

-- Never reachable from a browser (ciphertext, locks, security counters):
revoke all on provider_configs, smtp_config, sync_lock, auth_attempts from anon, authenticated;
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;

-- Missing profiles (accounts created before the sign-up trigger existed) made the Users page empty. Least privilege: 'viewer'.
-- Existing profiles and roles are never modified.
insert into profiles (id, email, role, display_name)
select u.id, u.email, 'viewer'::app_role, nullif(left(trim(coalesce(u.raw_user_meta_data->>'full_name', '')), 80), '')
from auth.users u where not exists (select 1 from profiles p where p.id = u.id);
