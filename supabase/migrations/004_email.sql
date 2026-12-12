-- Application-level SMTP (separate from Supabase Auth's own SMTP setting) + email activity log.
-- RLS enabled with NO policies on smtp_config: browsers can never read it; only server routes (service role) can.
create table smtp_config (
  id int primary key default 1 check (id = 1),
  provider text not null default 'gmail' check (provider in ('gmail','custom')),
  host text not null,
  port int not null,
  tls text not null default 'starttls' check (tls in ('starttls','ssl')),
  sender_name text not null default 'SocialPulse AI',
  sender_email text not null,
  secret_blob text,            -- AES-256-GCM ciphertext of {username,password}
  username_hint text,          -- masked, for display only
  enabled boolean not null default false,
  daily_limit int not null default 400,
  status text not null default 'untested',
  last_test_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now()
);
alter table smtp_config enable row level security;

create table email_logs (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  type text not null,
  status text not null check (status in ('accepted','failed')),  -- 'accepted' = SMTP server accepted it, NOT inbox delivery
  to_masked text,
  to_hash text,
  error text
);
alter table email_logs enable row level security;
create policy email_logs_admin_read on email_logs for select to authenticated using (my_role() = 'admin');
create index on email_logs (to_hash, at desc);
create index on email_logs (at desc);
