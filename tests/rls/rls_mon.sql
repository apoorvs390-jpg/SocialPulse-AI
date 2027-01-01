\set ON_ERROR_STOP on
\o /dev/null
select test.assert('keywords seeded for 45 subjects', (select count(distinct topic_id) from topic_keywords where source = 'generated') = 45);
select test.assert('topic 7 keeps its placeholder name', exists (select 1 from topics where position = 7 and name_hi like '%[अस्पष्ट]%'));
select test.assert('still exactly 45 default topics', (select count(*) from topics where is_default) = 45);
select test.assert('hashtags stored with #', not exists (select 1 from topic_keywords where kind = 'hashtag' and keyword not like '#%'));
select count(*) as kw_before from topic_keywords \gset
insert into topic_keywords (topic_id, keyword, source) select id, 'manual-only keyword', 'manual' from topics where position = 17;
\i supabase/migrations/009_monitoring.sql
select test.assert('re-running the migration adds no duplicate keywords and keeps manual ones', (select count(*) from topic_keywords) = :kw_before + 1 and exists (select 1 from topic_keywords where keyword = 'manual-only keyword' and source = 'manual'));
select (monitoring_stats(now() - interval '1 day', now() + interval '1 day')->>'total')::int as t0, (monitoring_stats(now() - interval '1 day', now() + interval '1 day')->>'relevant')::int as r0 \gset
insert into news_items (title, source, platform, sentiment, priority, relevance_score, published_at) values ('mon-a', 'S1', 'RSS', 'positive', 'high', 90, now()), ('mon-b', 'S1', 'RSS', 'neutral', 'general', 10, now()), ('mon-c', 'S2', 'X', 'negative', 'low', 45, now());
select test.assert('monitoring_stats counts real rows', (monitoring_stats(now() - interval '1 day', now() + interval '1 day')->>'total')::int = :t0 + 3 and (monitoring_stats(now() - interval '1 day', now() + interval '1 day')->>'relevant')::int = :r0 + 2);
select apply_classification((select jsonb_agg(jsonb_build_object('id', id, 'sentiment', 'negative', 'relevance_score', 77, 'priority', 'medium')) from news_items where title in ('mon-a','mon-c'))) as applied \gset
select test.assert('apply_classification updates in bulk and never overrides a set sentiment', :applied = 2 and (select sentiment from news_items where title = 'mon-a') = 'positive' and (select priority from news_items where title = 'mon-a') = 'medium' and (select sentiment from news_items where title = 'mon-c') = 'negative');
select test.run('browser cannot call apply_classification', '00000000-0000-0000-0000-00000000000b'::uuid, 'authenticated', 'select apply_classification(''[]''::jsonb)', 'error');
select test.run('signed-in user can read dashboard stats', '00000000-0000-0000-0000-00000000000b'::uuid, 'authenticated', 'select monitoring_stats(now() - interval ''1 day'', now())', '1');
select test.run('anonymous cannot read dashboard stats', null, 'anon', 'select monitoring_stats(now() - interval ''1 day'', now())', 'error');
select test.run('viewer cannot edit subject queries', '00000000-0000-0000-0000-00000000000b'::uuid, 'authenticated', 'insert into subject_queries(topic_id, lang, query) select id, ''en'', ''x'' from topics limit 1', 'error');
select test.run('viewer can read keywords', '00000000-0000-0000-0000-00000000000b'::uuid, 'authenticated', 'select 1 from topic_keywords limit 1', '1');
select test.run('invalid priority is rejected', null, 'service_role', 'update news_items set priority = ''urgent'' where title = ''mon-a''', 'error');
\o
select count(*) filter (where not pass and (label like 'keywords%' or label like 'topic 7%' or label like 'still%' or label like 'hashtags%' or label like 're-running%' or label like 'monitoring_stats%' or label like 'apply_class%' or label like 'browser cannot call%' or label like 'signed-in user can read dashboard%' or label like 'anonymous cannot read dashboard%' or label like 'viewer cannot edit subject%' or label like 'viewer can read keywords%' or label like 'invalid priority%')) as failures from test.results \gset
\echo monitoring checks, failures: :failures
