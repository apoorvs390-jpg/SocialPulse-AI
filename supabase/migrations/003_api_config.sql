-- Phase 3: encrypted provider credentials, quota counters, logs, sync history.
-- RLS is enabled with NO policies on provider_configs: the browser can never read it. Only server routes (service role) can.
create table provider_configs (
  provider text primary key,
  enabled boolean not null default false,
  secret_blob text,            -- AES-256-GCM ciphertext (iv + tag + data), key lives only in server env
  last4 text,
  base_url text,
  model text,
  sync_minutes int not null default 60,
  daily_limit int,
  monthly_limit int,
  status text not null default 'untested',
  last_test_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now()
);
alter table provider_configs enable row level security;

create table api_usage (provider text not null, day date not null, count int not null default 0, primary key (provider, day));
alter table api_usage enable row level security;
create policy api_usage_admin_read on api_usage for select to authenticated using (my_role() = 'admin');

create table api_error_logs (id bigint generated always as identity primary key, provider text not null, at timestamptz not null default now(), message text not null);
alter table api_error_logs enable row level security;
create policy api_error_logs_admin_read on api_error_logs for select to authenticated using (my_role() = 'admin');
create index on api_error_logs (provider, at desc);

create table sync_runs (id bigint generated always as identity primary key, started_at timestamptz not null default now(), finished_at timestamptz, feeds int, inserted int, skipped int, errors int, notes text);
alter table sync_runs enable row level security;
create policy sync_runs_read on sync_runs for select to authenticated using (true);
