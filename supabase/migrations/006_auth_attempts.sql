-- Failed one-time-code attempts, used by /api/auth/verify-otp to stop brute-forcing the 6-digit code.
-- Only HMAC hashes are stored (no email addresses, no IP addresses, no codes). Server (service role) only.
create table auth_attempts (
  id bigint generated always as identity primary key,
  email_hash text not null,
  ip_hash text,
  purpose text not null check (purpose in ('signup','recovery')),
  at timestamptz not null default now()
);
alter table auth_attempts enable row level security;   -- no policies: browsers get nothing
revoke all on auth_attempts from anon, authenticated;
create index on auth_attempts (email_hash, at desc);
create index on auth_attempts (ip_hash, at desc);
