\set ON_ERROR_STOP on
\o /dev/null
\set A '''00000000-0000-0000-0000-00000000000a'''
\set B '''00000000-0000-0000-0000-00000000000b'''
select test.run('auth_attempts: admin cannot read from a browser', :A, 'authenticated', 'select * from auth_attempts', 'error');
select test.run('auth_attempts: viewer cannot insert', :B, 'authenticated', 'insert into auth_attempts(email_hash,purpose) values (''h'',''signup'')', 'error');
select test.run('auth_attempts: anonymous denied', null, 'anon', 'select * from auth_attempts', 'error');
select test.run('auth_attempts: server can record a failure', null, 'service_role', 'insert into auth_attempts(email_hash,ip_hash,purpose) values (''h'',''i'',''signup'')', '1');
select test.run('auth_attempts: server can count failures', null, 'service_role', 'select * from auth_attempts where email_hash=''h''', '1');
select test.run('auth_attempts: purpose is validated', null, 'service_role', 'insert into auth_attempts(email_hash,purpose) values (''h'',''other'')', 'error');
\o
select count(*) filter (where not pass and label like 'auth_attempts%') as failures, (count(*) filter (where not pass and label like 'auth_attempts%') > 0) as bad from test.results \gset
\echo auth_attempts checks, failures: :failures
\if :bad
  \quit 3
\endif
