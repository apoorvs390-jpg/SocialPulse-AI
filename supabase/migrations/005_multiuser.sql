-- Multi-user isolation + least privilege. Safe to run on the existing database:
-- it does NOT change any existing profile role (your admin account is untouched) and renames no enum value.
-- Role meaning: admin = full control; editor = may edit shared news/topics; viewer = regular user (default for new sign-ups).

-- 1. Profile fields users may edit about themselves ------------------------------------------------
alter table profiles add column if not exists display_name text check (display_name is null or char_length(display_name) <= 80);
alter table profiles add column if not exists language text not null default 'en' check (language in ('en','hi'));
alter table profiles add column if not exists timezone text not null default 'Asia/Kolkata' check (char_length(timezone) <= 64);

-- The browser may update ONLY these three columns of its OWN row. role/email/id are not writable from the browser,
-- so nobody can promote themselves. Role changes are made by the admin-only server route (service role).
revoke insert, update, delete on profiles from authenticated;
grant update (display_name, language, timezone) on profiles to authenticated;
drop policy if exists profiles_admin_update on profiles;
drop policy if exists profiles_self_update on profiles;
create policy profiles_self_update on profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- New accounts: unchanged rule (first account = admin, every later account = viewer), plus display name from sign-up.
create or replace function handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, email, role, display_name)
  values (new.id, new.email,
          case when exists (select 1 from profiles) then 'viewer'::app_role else 'admin'::app_role end,
          nullif(left(trim(coalesce(new.raw_user_meta_data->>'full_name', '')), 80), ''));
  return new;
end $$;

-- 2. Per-user private data: only the owner can read or write it (admins included) -----------------------
alter table analytics_records add column if not exists created_by uuid default auth.uid() references auth.users on delete cascade;

create table if not exists social_accounts (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null default auth.uid() references auth.users on delete cascade,
  platform text not null check (platform in ('Facebook','Instagram','X','YouTube')),
  display_name text not null check (char_length(display_name) <= 120),
  external_id text,
  status text not null default 'not_connected',
  created_at timestamptz not null default now()
);  -- deliberately has no token/secret columns; credentials for personal accounts need their own encrypted design
create table if not exists reports (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null default auth.uid() references auth.users on delete cascade,
  title text not null check (char_length(title) <= 200),
  params jsonb,
  created_at timestamptz not null default now()
);

do $$ declare t text; begin
  foreach t in array array['generated_captions','poster_projects','scheduled_posts','analytics_records','social_accounts','reports'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I on %I', t || '_read', t);
    execute format('drop policy if exists %I on %I', t || '_write', t);
    execute format('drop policy if exists %I on %I', t || '_owner', t);
    execute format('create policy %I on %I for all to authenticated using (created_by = auth.uid()) with check (created_by = auth.uid())', t || '_owner', t);
  end loop;
end $$;

-- 3. Operational tables become admin-only to read, server-only to write ---------------------------------
drop policy if exists sync_runs_read on sync_runs;
create policy sync_runs_admin_read on sync_runs for select to authenticated using (my_role() = 'admin');
revoke insert, update, delete on api_usage, api_error_logs, sync_runs, email_logs from authenticated;

-- 4. Grants: defense in depth (RLS stays the primary control) ---------------------------------------------
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
revoke all on provider_configs, smtp_config from authenticated;   -- ciphertext tables: server (service role) only
revoke execute on function my_role() from public, anon;
grant execute on function my_role() to authenticated, service_role;
revoke execute on function handle_new_user() from public, anon, authenticated;
