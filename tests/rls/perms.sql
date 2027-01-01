-- Privilege audit, runnable on a fresh install AND on production-like setups. Fails on the first violation.
\set ON_ERROR_STOP on
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    if not has_table_privilege('service_role', 'public.' || t, 'select,insert,update,delete') then raise exception 'service_role lacks privileges on %', t; end if;
    if has_table_privilege('anon', 'public.' || t, 'select') or has_table_privilege('anon', 'public.' || t, 'insert') then raise exception 'anon can reach %', t; end if;
  end loop;
  foreach t in array array['provider_configs','smtp_config','sync_lock','auth_attempts'] loop
    if has_table_privilege('authenticated', 'public.' || t, 'select') or has_table_privilege('authenticated', 'public.' || t, 'insert') then raise exception 'browser can reach secret table %', t; end if;
  end loop;
  foreach t in array array['topics','topic_keywords','news_items','news_topic_matches','rss_feeds','subject_queries'] loop
    if not has_table_privilege('authenticated', 'public.' || t, 'select') then raise exception 'authenticated cannot read % (RLS never gets to run)', t; end if;
  end loop;
  foreach t in array array['api_usage','api_error_logs','sync_runs','email_logs'] loop
    if has_table_privilege('authenticated', 'public.' || t, 'insert') or has_table_privilege('authenticated', 'public.' || t, 'delete') then raise exception 'browser can write %', t; end if;
  end loop;
  if has_table_privilege('authenticated', 'public.profiles', 'insert') or has_table_privilege('authenticated', 'public.profiles', 'delete') then raise exception 'browser can create/delete profiles'; end if;
  if has_column_privilege('authenticated', 'public.profiles', 'role', 'update') then raise exception 'browser can change roles'; end if;
  if not (select bool_and(relrowsecurity) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r') then raise exception 'a public table has RLS disabled'; end if;
  if has_function_privilege('authenticated', 'apply_classification(jsonb)', 'execute') then raise exception 'browser can call apply_classification'; end if;
end $$;
\echo permission audit: ok
