-- SocialPulse Facebook controlled manual sync. Apply once before deploying.
-- Non-destructive: no existing rows are modified.
begin;
alter table public.news_items add column if not exists facebook_post_id text;
create unique index if not exists socialpulse_facebook_post_id_v1
  on public.news_items(facebook_post_id);

create table if not exists public.socialpulse_facebook_attempts_v1 (
  id uuid primary key,
  handle_id uuid references public.social_handles(id) on delete set null,
  handle_name text not null,
  handle_username text,
  handle_account_id text,
  page_url text not null,
  authorized_by uuid not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  run_id text unique,
  status text not null default 'reserved' check (status in ('reserved','started','unknown','failed','complete','cancelled')),
  examined integer not null default 0,
  relevant integer not null default 0,
  inserted integer not null default 0,
  duplicates integer not null default 0,
  message text
);
create index if not exists socialpulse_facebook_attempts_started_v1
  on public.socialpulse_facebook_attempts_v1(started_at desc);
alter table public.socialpulse_facebook_attempts_v1 enable row level security;
revoke all on public.socialpulse_facebook_attempts_v1 from public, anon, authenticated;
grant select, insert, update on public.socialpulse_facebook_attempts_v1 to service_role;

-- A reservation always counts the full $0.10, even for failed/ambiguous starts.
-- Global advisory lock makes the 45-attempt rolling 31-day limit atomic.
create or replace function public.reserve_facebook_attempt_v1(
  p_id uuid, p_handle_id uuid, p_username text, p_account_id text,
  p_page_url text, p_user_id uuid
) returns text
language plpgsql security invoker set search_path = '' as $$
declare h public.social_handles%rowtype;
begin
  perform pg_catalog.pg_advisory_xact_lock(172961,84);
  if not exists(select 1 from public.provider_configs p where p.provider='apify_facebook'
    and p.status='connected' and p.secret_blob is not null) then return 'token_not_verified'; end if;
  select * into h from public.social_handles where id=p_handle_id for share;
  if not found or not h.active or lower(h.platform) <> 'facebook'
    or h.username is distinct from p_username or h.account_id is distinct from p_account_id
    then return 'handle_changed'; end if;
  if (select count(*) from public.socialpulse_facebook_attempts_v1
      where started_at > now() - interval '31 days') >= 45 then return 'budget_reached'; end if;
  if exists(select 1 from public.socialpulse_facebook_attempts_v1
      where status in ('reserved','started','unknown')) then return 'check_previous_run'; end if;
  if exists(select 1 from public.socialpulse_facebook_attempts_v1
      where started_at > now() - interval '15 minutes') then return 'cooldown'; end if;
  insert into public.socialpulse_facebook_attempts_v1(id,handle_id,handle_name,handle_username,handle_account_id,page_url,authorized_by)
    values(p_id,h.id,h.name,h.username,h.account_id,p_page_url,p_user_id);
  return 'reserved';
end $$;

-- Atomic import and topic assignment. Conflicts on either the stable post ID or URL
-- are skipped. A repeated poll returns the already-recorded outcome.
create or replace function public.finish_facebook_attempt_v1(p_id uuid,p_examined integer,p_items jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.socialpulse_facebook_attempts_v1%rowtype;
  h public.social_handles%rowtype;
  item jsonb;
  new_id uuid;
  added integer:=0;
  matched integer:=0;
begin
  select * into a from public.socialpulse_facebook_attempts_v1 where id=p_id for update;
  if not found then raise exception 'Run not found'; end if;
  if a.status <> 'started' then
    return jsonb_build_object('status',a.status,'examined',a.examined,'relevant',a.relevant,'inserted',a.inserted,'duplicates',a.duplicates);
  end if;
  select * into h from public.social_handles where id=a.handle_id for share;
  if not found or not h.active or lower(h.platform)<>'facebook'
      or h.username is distinct from a.handle_username or h.account_id is distinct from a.handle_account_id then
    update public.socialpulse_facebook_attempts_v1 set status='cancelled',finished_at=now(),message='Handle changed or was disabled before import.' where id=p_id;
    return jsonb_build_object('status','cancelled','examined',0,'relevant',0,'inserted',0,'duplicates',0);
  end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)>5 then raise exception 'Invalid import batch'; end if;
  for item in select value from jsonb_array_elements(p_items) loop
    if not exists(select 1 from jsonb_array_elements(item->'matches') m
       join public.topics t on t.id=(m->>'topic_id')::uuid where t.is_active) then continue; end if;
    matched:=matched+1;
    new_id:=null;
    insert into public.news_items(title,body,source,url,platform,sentiment,published_at,facebook_post_id,created_by)
      values(left(item->>'title',180),left(item->>'body',4000),h.name,item->>'url','Facebook','unclassified',
        (item->>'published_at')::timestamptz,item->>'postId',null)
      on conflict do nothing returning id into new_id;
    if new_id is not null then
      added:=added+1;
      insert into public.news_topic_matches(news_id,topic_id,score,matched_terms,is_primary)
      select new_id, q.topic_id, q.score, q.terms, row_number() over(order by q.score desc,q.topic_id)=1
      from (
        select distinct on (t.id) t.id topic_id, (m->>'score')::integer score,
          array(select jsonb_array_elements_text(m->'matched_terms')) terms
        from jsonb_array_elements(item->'matches') m
        join public.topics t on t.id=(m->>'topic_id')::uuid and t.is_active
        order by t.id
      ) q;
    end if;
  end loop;
  update public.social_handles set last_sync=now(),last_error=null where id=h.id;
  update public.socialpulse_facebook_attempts_v1 set status='complete',finished_at=now(),
    examined=greatest(0,least(p_examined,5)),relevant=matched,inserted=added,duplicates=matched-added,message=null where id=p_id;
  return jsonb_build_object('status','complete','examined',greatest(0,least(p_examined,5)),
    'relevant',matched,'inserted',added,'duplicates',matched-added);
end $$;
revoke all on function public.reserve_facebook_attempt_v1(uuid,uuid,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.reserve_facebook_attempt_v1(uuid,uuid,text,text,text,uuid) to service_role;
revoke all on function public.finish_facebook_attempt_v1(uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.finish_facebook_attempt_v1(uuid,integer,jsonb) to service_role;
commit;
