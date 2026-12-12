\set ON_ERROR_STOP on
\o /dev/null
create schema test;
create table test.results (label text, pass boolean, detail text);
create function test.assert(label text, ok boolean) returns void language sql as $$ insert into test.results values (label, coalesce(ok, false), '') $$;
-- Runs q as database role r with JWT subject uid. expect: 'error' | '<n>' (rows affected/returned).
create function test.run(label text, uid uuid, r text, q text, expect text) returns void language plpgsql as $$
declare n int; st text;
begin
  perform set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true);
  begin
    execute 'set local role ' || quote_ident(r);
    execute q; get diagnostics n = row_count;
    reset role;
    if expect = 'error' then insert into test.results values (label, false, 'expected an error, got ' || n || ' rows');
    else insert into test.results values (label, n = expect::int, 'rows=' || n || ' expected=' || expect); end if;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    reset role;
    if st in ('42601','42703','42P01','42883','22P02','42804','42P02') then insert into test.results values (label, false, 'TEST BUG: ' || sqlerrm);
    else insert into test.results values (label, expect = 'error', sqlerrm); end if;
  end;
end $$;

-- Users: A signs up first (admin), B and C later (viewer); C is then promoted to editor by the server.
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-00000000000a', 'a@example.com', '{}'),
 ('00000000-0000-0000-0000-00000000000b', 'b@example.com', '{"full_name":"  Bee  "}'),
 ('00000000-0000-0000-0000-00000000000c', 'c@example.com', '{}');
update profiles set role = 'editor' where email = 'c@example.com';
select test.assert('first account is admin', (select role from profiles where email = 'a@example.com') = 'admin');
select test.assert('later account defaults to viewer (non-privileged)', (select role from profiles where email = 'b@example.com') = 'viewer');
select test.assert('sign-up name is stored trimmed', (select display_name from profiles where email = 'b@example.com') = 'Bee');

\set A '''00000000-0000-0000-0000-00000000000a'''
\set B '''00000000-0000-0000-0000-00000000000b'''
\set C '''00000000-0000-0000-0000-00000000000c'''

-- Profiles / privilege escalation
select test.run('viewer cannot promote self', :B, 'authenticated', format('update profiles set role=''admin'' where id=%L', :B), 'error');
select test.run('admin cannot change roles from the browser either', :A, 'authenticated', format('update profiles set role=''viewer'' where id=%L', :A), 'error');
select test.run('user cannot change own email', :B, 'authenticated', format('update profiles set email=''x@y.z'' where id=%L', :B), 'error');
select test.run('user can edit own display name', :B, 'authenticated', format('update profiles set display_name=''Bee 2'' where id=%L', :B), '1');
select test.run('user cannot edit another profile', :B, 'authenticated', format('update profiles set display_name=''hacked'' where id=%L', :A), '0');
select test.run('user cannot insert a profile', :B, 'authenticated', 'insert into profiles(id,email,role) values (gen_random_uuid(),''z@z.z'',''admin'')', 'error');
select test.run('user cannot delete a profile', :B, 'authenticated', format('delete from profiles where id=%L', :B), 'error');
select test.run('user sees only own profile', :B, 'authenticated', 'select * from profiles', '1');
select test.run('admin can read all profiles', :A, 'authenticated', 'select * from profiles', '3');

-- Shared news / topics
select test.run('viewer cannot add news', :B, 'authenticated', 'insert into news_items(title) values (''x'')', 'error');
select test.run('editor can add news', :C, 'authenticated', 'insert into news_items(title) values (''shared'')', '1');
select test.run('viewer can read shared news', :B, 'authenticated', 'select * from news_items', '1');
select test.run('anonymous cannot read news', null, 'anon', 'select * from news_items', 'error');
select test.run('viewer cannot add topics', :B, 'authenticated', 'insert into topics(name_hi) values (''x'')', 'error');

-- Personal data: owner only, admin included
do $$ declare spec text[]; t text; c text; v text;
  ua text := '00000000-0000-0000-0000-00000000000a'; ub text := '00000000-0000-0000-0000-00000000000b'; uc text := '00000000-0000-0000-0000-00000000000c';
begin
  foreach spec slice 1 in array array[['generated_captions','platform','''X'''],['poster_projects','name','''p'''],['scheduled_posts','platform','''X'''],['analytics_records','platform','''X'''],['reports','title','''r'''],['social_accounts','platform,display_name','''X'',''acct''']] loop
    t := spec[1]; c := spec[2]; v := spec[3];
    perform test.run(t || ': B inserts own row', ub::uuid, 'authenticated', format('insert into %I(%s) values (%s)', t, c, v), '1');
    perform test.run(t || ': admin A inserts own row', ua::uuid, 'authenticated', format('insert into %I(%s) values (%s)', t, c, v), '1');
    perform test.run(t || ': B sees only own rows', ub::uuid, 'authenticated', format('select * from %I', t), '1');
    perform test.run(t || ': admin sees only own rows (no cross-user read)', ua::uuid, 'authenticated', format('select * from %I', t), '1');
    perform test.run(t || ': editor C sees none', uc::uuid, 'authenticated', format('select * from %I', t), '0');
    perform test.run(t || ': B cannot spoof owner on insert', ub::uuid, 'authenticated', format('insert into %I(%s,created_by) values (%s,%L)', t, c, v, ua), 'error');
    perform test.run(t || ': B cannot update A rows', ub::uuid, 'authenticated', format('update %I set %s where created_by=%L', t, split_part(c, ',', 1) || '=' || split_part(v, ',', 1), ua), '0');
    perform test.run(t || ': B cannot delete A rows', ub::uuid, 'authenticated', format('delete from %I where created_by=%L', t, ua), '0');
    perform test.run(t || ': B cannot reassign own row to A', ub::uuid, 'authenticated', format('update %I set created_by=%L where created_by=%L', t, ua, ub), 'error');
    perform test.run(t || ': anonymous denied', null, 'anon', format('select * from %I', t), 'error');
  end loop;
end $$;

-- Credential tables: unreadable from the browser for everyone, including admins and anonymous
insert into provider_configs(provider, secret_blob) values ('gemini', 'ciphertext');
insert into smtp_config(host, port, sender_email, secret_blob) values ('smtp.gmail.com', 587, 'a@example.com', 'ciphertext');
select test.run('admin cannot read provider_configs from browser', :A, 'authenticated', 'select * from provider_configs', 'error');
select test.run('admin cannot read smtp_config from browser', :A, 'authenticated', 'select * from smtp_config', 'error');
select test.run('viewer cannot write smtp_config', :B, 'authenticated', 'update smtp_config set enabled=true', 'error');
select test.run('anonymous cannot read provider_configs', null, 'anon', 'select * from provider_configs', 'error');
select test.run('server (service role) can read provider_configs', null, 'service_role', 'select * from provider_configs', '1');

-- Admin-only operational data
insert into email_logs(type, status) values ('test', 'accepted');
insert into api_usage(provider, day, count) values ('gemini', current_date, 1);
insert into api_error_logs(provider, message) values ('gemini', 'm');
insert into sync_runs(feeds) values (1);
do $$ declare t text; begin foreach t in array array['email_logs','api_usage','api_error_logs','sync_runs'] loop
  perform test.run(t || ': admin can read', '00000000-0000-0000-0000-00000000000a'::uuid, 'authenticated', format('select * from %I', t), '1');
  perform test.run(t || ': viewer sees nothing', '00000000-0000-0000-0000-00000000000b'::uuid, 'authenticated', format('select * from %I', t), '0');
  perform test.run(t || ': nobody writes from the browser', '00000000-0000-0000-0000-00000000000a'::uuid, 'authenticated', format('delete from %I', t), 'error');
end loop; end $$;

-- Global source configuration: admin writes
select test.run('viewer cannot add RSS feed', :B, 'authenticated', 'insert into rss_feeds(name,url) values (''n'',''https://e.com/f'')', 'error');
select test.run('editor cannot add RSS feed', :C, 'authenticated', 'insert into rss_feeds(name,url) values (''n'',''https://e.com/f'')', 'error');
select test.run('admin can add RSS feed', :A, 'authenticated', 'insert into rss_feeds(name,url) values (''n'',''https://e.com/f'')', '1');
select test.run('viewer cannot add social handle', :B, 'authenticated', 'insert into social_handles(platform,name) values (''X'',''n'')', 'error');

-- Function grants
select test.assert('anon cannot execute my_role()', not has_function_privilege('anon', 'my_role()', 'execute'));
select test.assert('authenticated can execute my_role() (needed by policies)', has_function_privilege('authenticated', 'my_role()', 'execute'));
select test.assert('nobody in the browser can execute handle_new_user()', not has_function_privilege('authenticated', 'handle_new_user()', 'execute') and not has_function_privilege('anon', 'handle_new_user()', 'execute'));
select test.assert('existing admin role preserved by migration 005', (select role from profiles where email = 'a@example.com') = 'admin');

\o
\echo
select case when pass then 'PASS' else 'FAIL' end as result, label, detail from test.results where not pass order by label;
select count(*) filter (where not pass) as failures, count(*) as total, (count(*) filter (where not pass) > 0) as bad from test.results \gset
\echo Total :total, failures :failures
\if :bad
  \quit 3
\endif
