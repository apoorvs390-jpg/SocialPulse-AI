\set ON_ERROR_STOP on
\o /dev/null
select test.assert('lock: first acquire succeeds', acquire_sync_lock('a', 60));
select test.assert('lock: a second run is refused while the lock is held', not acquire_sync_lock('b', 60));
select release_sync_lock('b');
select test.assert('lock: only the holder can release it', not acquire_sync_lock('c', 60));
select release_sync_lock('a');
select test.assert('lock: free again after release', acquire_sync_lock('d', 60));
update sync_lock set locked_until = now() - interval '1 second';
select test.assert('lock: a crashed run cannot block forever (expiry)', acquire_sync_lock('e', 60));
select test.assert('lock functions are not executable from a browser', not has_function_privilege('authenticated', 'acquire_sync_lock(text,int)', 'execute') and not has_function_privilege('anon', 'release_sync_lock(text)', 'execute') and not has_function_privilege('authenticated', 'fix_phantom_syncs()', 'execute'));
select test.assert('lock functions are executable by the server', has_function_privilege('service_role', 'acquire_sync_lock(text,int)', 'execute') and has_function_privilege('service_role', 'release_sync_lock(text)', 'execute'));
select test.run('sync_lock table is unreadable from a browser', '00000000-0000-0000-0000-00000000000a'::uuid, 'authenticated', 'select * from sync_lock', 'error');
select test.run('sync_lock table is unreadable anonymously', null, 'anon', 'select * from sync_lock', 'error');
select test.run('new rss_feeds columns keep admin-only writes', '00000000-0000-0000-0000-00000000000b'::uuid, 'authenticated', 'update rss_feeds set failure_count = 0', '0');

-- Batched upsert semantics the engine relies on: duplicates against stored rows AND inside one batch are ignored, only new rows come back.
insert into news_items(title, url) values ('stored', 'https://x.example/1');
create table test.ins as with ins as (
  insert into news_items(title, url) values ('again', 'https://x.example/1'), ('b', 'https://x.example/2'), ('b-dup', 'https://x.example/2'), ('c', 'https://x.example/3')
  on conflict (url) do nothing returning url) select url from ins;
select test.assert('batch insert: duplicates ignored, only the 2 genuinely new rows returned', (select count(*) from test.ins) = 2 and (select count(*) from news_items where url like 'https://x.example/%') = 3);

-- Repair of feeds stamped as synchronised although no article was ever stored.
insert into rss_feeds(name, url, last_sync) values ('PhantomFeed', 'https://p.example/rss', now()), ('RealFeed', 'https://r.example/rss', now());
insert into news_items(title, url, source) values ('real article', 'https://r.example/1', 'RealFeed');
select test.assert('repair: reports how many feeds it reset', fix_phantom_syncs() = 1);
select test.assert('repair: phantom feed reset, real feed untouched, no feed deleted', (select last_sync is null from rss_feeds where name = 'PhantomFeed') and (select last_sync is not null from rss_feeds where name = 'RealFeed') and (select count(*) from rss_feeds where name in ('PhantomFeed','RealFeed')) = 2);
\o
select count(*) filter (where not pass and (label like 'lock%' or label like 'batch%' or label like 'repair%' or label like 'sync_lock%' or label like 'new rss_feeds%')) as failures, (count(*) filter (where not pass and (label like 'lock%' or label like 'batch%' or label like 'repair%' or label like 'sync_lock%' or label like 'new rss_feeds%')) > 0) as bad from test.results \gset
\echo sync engine checks, failures: :failures
\if :bad
  \quit 3
\endif
