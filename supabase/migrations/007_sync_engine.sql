-- RSS sync engine: resumable batches, overlap lock, accurate counters. Existing rows, RLS policies and feeds are kept.
alter table rss_feeds add column if not exists last_attempt_at timestamptz;      -- last time a sync was TRIED (success or not)
alter table rss_feeds add column if not exists failure_count int not null default 0;   -- consecutive failures (drives back-off)
-- last_sync keeps its meaning but is now only set when the feed's articles were really written.

alter table sync_runs add column if not exists status text;
alter table sync_runs add column if not exists trigger text;
alter table sync_runs add column if not exists duplicates int;
alter table sync_runs add column if not exists stale int;
alter table sync_runs add column if not exists invalid int;
alter table sync_runs add column if not exists failed_feeds int;
alter table sync_runs add column if not exists pending int;
alter table sync_runs add column if not exists duration_ms int;

-- One-row lock so cron and "Sync now" never run at the same time. The lock expires by itself (crash-safe).
create table if not exists sync_lock (id int primary key default 1 check (id = 1), holder text, locked_until timestamptz not null default now());
alter table sync_lock enable row level security;        -- no policies: browsers get nothing
revoke all on sync_lock from anon, authenticated;
insert into sync_lock (id) values (1) on conflict do nothing;

create or replace function acquire_sync_lock(p_holder text, p_ttl int) returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update sync_lock set holder = p_holder, locked_until = now() + make_interval(secs => p_ttl) where id = 1 and locked_until < now();
  get diagnostics n = row_count;
  return n = 1;
end $$;
create or replace function release_sync_lock(p_holder text) returns void language sql security definer set search_path = public as $$
  update sync_lock set locked_until = now() where id = 1 and holder = p_holder
$$;

-- Repair: older code stamped last_sync even when every article insert had FAILED, so those feeds would never re-read their
-- older items. A feed that has a last_sync but not a single stored article is reset so its first-sync 24-hour window applies again.
-- Feeds are not deleted or edited otherwise.
create or replace function fix_phantom_syncs() returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update rss_feeds f set last_sync = null where f.last_sync is not null and not exists (select 1 from news_items i where i.source = f.name);
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function acquire_sync_lock(text, int), release_sync_lock(text), fix_phantom_syncs() from public, anon, authenticated;
grant execute on function acquire_sync_lock(text, int), release_sync_lock(text), fix_phantom_syncs() to service_role;
select fix_phantom_syncs();
