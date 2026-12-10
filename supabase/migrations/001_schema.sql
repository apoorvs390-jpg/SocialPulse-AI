-- SocialPulse AI Phase 2 schema. Run once in the Supabase SQL editor (or `supabase db push`).
create extension if not exists pgcrypto;

create type app_role as enum ('admin', 'editor', 'viewer');

create table profiles (
  id uuid primary key references auth.users on delete cascade,
  email text,
  role app_role not null default 'viewer',
  created_at timestamptz not null default now()
);

-- First account becomes admin; later accounts start as viewer.
create function handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, email, role)
  values (new.id, new.email, case when exists (select 1 from profiles) then 'viewer'::app_role else 'admin'::app_role end);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function handle_new_user();

create function my_role() returns app_role language sql stable security definer set search_path = public as $$
  select role from profiles where id = auth.uid()
$$;

create table topics (
  id uuid primary key default gen_random_uuid(),
  position int unique,
  name_hi text not null,
  name_en text,
  priority int not null default 0,
  is_default boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create table topic_keywords (
  id uuid primary key default gen_random_uuid(),
  topic_id uuid not null references topics on delete cascade,
  keyword text not null,
  is_excluded boolean not null default false,
  unique (topic_id, keyword)
);
create table news_items (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text,
  source text,
  url text unique,
  platform text not null default 'Manual',
  sentiment text not null default 'unclassified' check (sentiment in ('positive','negative','neutral','unclassified')),
  review_status text not null default 'pending',
  published_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users,
  created_at timestamptz not null default now()
);
create index on news_items (published_at desc);
create table news_topic_matches (
  news_id uuid not null references news_items on delete cascade,
  topic_id uuid not null references topics on delete cascade,
  score int not null default 0,
  matched_terms text[] not null default '{}',
  is_primary boolean not null default false,
  primary key (news_id, topic_id)
);
create unique index one_primary_per_news on news_topic_matches (news_id) where is_primary;
create table social_handles (
  id uuid primary key default gen_random_uuid(),
  platform text not null, name text not null, username text, account_id text, category text, location text,
  active boolean not null default true, last_sync timestamptz, last_error text
);
create table rss_feeds (
  id uuid primary key default gen_random_uuid(),
  name text not null, url text not null unique, category text, interval_minutes int not null default 60,
  active boolean not null default true, last_sync timestamptz, last_error text
);
create table generated_captions (
  id uuid primary key default gen_random_uuid(),
  news_id uuid references news_items on delete set null,
  platform text, language text, tone text, headline text, caption text, hashtags text,
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
create table poster_projects (
  id uuid primary key default gen_random_uuid(),
  name text not null, news_id uuid references news_items on delete set null, aspect text, project jsonb,
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
create table scheduled_posts (
  id uuid primary key default gen_random_uuid(),
  platform text not null, caption text, media_url text, scheduled_at timestamptz,
  status text not null default 'draft' check (status in ('idea','draft','awaiting_approval','approved','scheduled','published','failed')),
  news_id uuid references news_items on delete set null,
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
-- Metrics are nullable: NULL means unknown, never zero.
create table analytics_records (
  id uuid primary key default gen_random_uuid(),
  platform text not null, post_ref text, metric_date date, views int, likes int, comments int, shares int
);

alter table profiles enable row level security;
create policy profiles_read on profiles for select to authenticated using (id = auth.uid() or my_role() = 'admin');
create policy profiles_admin_update on profiles for update to authenticated using (my_role() = 'admin') with check (my_role() = 'admin');

do $$ declare t text; begin
  foreach t in array array['topics','topic_keywords','news_items','news_topic_matches','generated_captions','poster_projects','scheduled_posts','analytics_records'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select to authenticated using (true)', t || '_read', t);
    execute format('create policy %I on %I for all to authenticated using (my_role() in (''admin'',''editor'')) with check (my_role() in (''admin'',''editor''))', t || '_write', t);
  end loop;
  foreach t in array array['social_handles','rss_feeds'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select to authenticated using (true)', t || '_read', t);
    execute format('create policy %I on %I for all to authenticated using (my_role() = ''admin'') with check (my_role() = ''admin'')', t || '_write', t);
  end loop;
end $$;
