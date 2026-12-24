-- Optional Facebook scheduling. Apply AFTER migration 008. Starts disabled.
-- Existing attempts, posts, credentials, topics and RSS/YouTube schedules are retained.
begin;
alter table public.socialpulse_facebook_attempts_v1
  add column if not exists trigger_mode text not null default 'manual' check(trigger_mode in ('manual','auto')),
  add column if not exists auto_credential_hash text,
  add column if not exists auto_consent_at timestamptz;

create table if not exists public.socialpulse_facebook_schedule_v1 (
  id integer primary key check(id=1),
  enabled boolean not null default false,
  confirmed_by uuid,
  confirmed_until timestamptz,
  credential_hash text,
  last_checked_at timestamptz,
  last_status text
);
insert into public.socialpulse_facebook_schedule_v1(id) values(1) on conflict do nothing;
create table if not exists public.socialpulse_facebook_consent_v1 (
  handle_id uuid primary key references public.social_handles(id) on delete cascade,
  page_url text not null unique,
  handle_username text,
  handle_account_id text,
  authorized_by uuid not null,
  authorized_at timestamptz not null default now()
);
alter table public.socialpulse_facebook_schedule_v1 enable row level security;
alter table public.socialpulse_facebook_consent_v1 enable row level security;
revoke all on public.socialpulse_facebook_schedule_v1,public.socialpulse_facebook_consent_v1 from public,anon,authenticated;
grant select,insert,update,delete on public.socialpulse_facebook_schedule_v1,public.socialpulse_facebook_consent_v1 to service_role;

-- Consent is keyed to the exact Page identifier. Changes to a handle invalidate it.
create or replace function public.set_facebook_auto_consent_v1(
  p_handle_id uuid,p_user_id uuid,p_allowed boolean,p_page_url text,p_username text,p_account_id text
) returns text language plpgsql security invoker set search_path='' as $$
declare h public.social_handles%rowtype;
begin
  perform pg_catalog.pg_advisory_xact_lock(172961,84);
  if not exists(select 1 from public.profiles where id=p_user_id and role='admin') then return 'forbidden'; end if;
  if p_allowed is distinct from true then
    delete from public.socialpulse_facebook_consent_v1 where handle_id=p_handle_id;
    return 'removed';
  end if;
  select * into h from public.social_handles where id=p_handle_id for share;
  if not found or not h.active or lower(h.platform)<>'facebook'
    or h.username is distinct from p_username or h.account_id is distinct from p_account_id
    or p_page_url is null or p_page_url !~ '^https://www[.]facebook[.]com/[a-z0-9.]{1,100}$' then
    return 'handle_changed';
  end if;
  if exists(select 1 from public.socialpulse_facebook_consent_v1 where page_url=p_page_url and handle_id<>p_handle_id) then return 'duplicate_page'; end if;
  insert into public.socialpulse_facebook_consent_v1(handle_id,page_url,handle_username,handle_account_id,authorized_by,authorized_at)
    values(h.id,p_page_url,h.username,h.account_id,p_user_id,now())
  on conflict(handle_id) do update set page_url=excluded.page_url,handle_username=excluded.handle_username,
    handle_account_id=excluded.handle_account_id,authorized_by=excluded.authorized_by,authorized_at=excluded.authorized_at;
  return 'authorized';
end $$;

-- Never store the token in scheduling tables. A fingerprint of its randomized
-- encrypted blob invalidates approval if the saved credential is replaced.
create or replace function public.set_facebook_auto_schedule_v1(
  p_user_id uuid,p_enabled boolean,p_free_plan boolean
) returns text language plpgsql security invoker set search_path='' as $$
declare blob text;
begin
  perform pg_catalog.pg_advisory_xact_lock(172961,84);
  if not exists(select 1 from public.profiles where id=p_user_id and role='admin') then return 'forbidden'; end if;
  if p_enabled is distinct from true then
    update public.socialpulse_facebook_schedule_v1 set enabled=false,last_status='paused' where id=1;
    return 'paused';
  end if;
  if p_free_plan is distinct from true then return 'confirm_free_plan'; end if;
  select secret_blob into blob from public.provider_configs where provider='apify_facebook' and status='connected' for share;
  if blob is null then return 'token_not_verified'; end if;
  if not exists(select 1 from public.socialpulse_facebook_consent_v1 c
    join public.social_handles h on h.id=c.handle_id
    join public.profiles u on u.id=c.authorized_by and u.role='admin'
    where h.active and lower(h.platform)='facebook' and (h.username is not distinct from c.handle_username) and (h.account_id is not distinct from c.handle_account_id))
    then return 'no_authorized_pages'; end if;
  update public.socialpulse_facebook_schedule_v1 set enabled=true,confirmed_by=p_user_id,
    confirmed_until=now()+interval '30 days',credential_hash=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(blob,'UTF8')),'hex'),
    last_status='awaiting_cron',last_checked_at=null where id=1;
  return 'enabled';
end $$;

-- Safe status payload: no ciphertext, fingerprint, token or user IDs.
create or replace function public.get_facebook_auto_state_v1()
returns jsonb language plpgsql security invoker set search_path='' as $$
declare s public.socialpulse_facebook_schedule_v1%rowtype; reason text; pages jsonb;
begin
  select * into s from public.socialpulse_facebook_schedule_v1 where id=1;
  if not found then raise exception 'Facebook schedule not installed'; end if;
  if not s.enabled then reason:='paused';
  elsif s.confirmed_until is null or s.confirmed_until<=now() then reason:='confirmation_expired';
  elsif not exists(select 1 from public.profiles where id=s.confirmed_by and role='admin') then reason:='confirmation_expired';
  elsif not exists(select 1 from public.provider_configs p where p.provider='apify_facebook' and p.status='connected'
     and p.secret_blob is not null and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.secret_blob,'UTF8')),'hex')=s.credential_hash)
    then reason:='credential_changed';
  else reason:='ready'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('handleId',c.handle_id,'page',c.page_url,'authorizedAt',c.authorized_at,
      'valid',h.active and lower(h.platform)='facebook' and (h.username is not distinct from c.handle_username)
        and (h.account_id is not distinct from c.handle_account_id) and exists(select 1 from public.profiles u where u.id=c.authorized_by and u.role='admin'))),'[]'::jsonb)
    into pages from public.socialpulse_facebook_consent_v1 c join public.social_handles h on h.id=c.handle_id;
  return jsonb_build_object('enabled',s.enabled,'reason',reason,'confirmedUntil',s.confirmed_until,
    'lastCheckedAt',s.last_checked_at,'lastStatus',s.last_status,'consents',pages);
end $$;

-- Reserve ONE automatic attempt, no more often than 24 hours since ANY attempt.
-- All manual and automatic reservations share the original rolling $4.50 cap,
-- pending-attempt gate, cooldown and advisory transaction lock.
create or replace function public.reserve_facebook_auto_v1(p_id uuid,p_credential_hash text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare s public.socialpulse_facebook_schedule_v1%rowtype;
  c public.socialpulse_facebook_consent_v1%rowtype;
  outcome text;
begin
  perform pg_catalog.pg_advisory_xact_lock(172961,84);
  select * into s from public.socialpulse_facebook_schedule_v1 where id=1 for update;
  if not found or not s.enabled then return jsonb_build_object('status','paused'); end if;
  if s.confirmed_until is null or s.confirmed_until<=now() or not exists(select 1 from public.profiles where id=s.confirmed_by and role='admin')
    then return jsonb_build_object('status','confirmation_expired'); end if;
  if p_credential_hash is null or p_credential_hash is distinct from s.credential_hash
    or not exists(select 1 from public.provider_configs p where p.provider='apify_facebook' and p.status='connected' and p.secret_blob is not null
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.secret_blob,'UTF8')),'hex')=p_credential_hash)
    then return jsonb_build_object('status','credential_changed'); end if;
  if exists(select 1 from public.socialpulse_facebook_attempts_v1 where status in ('reserved','started','unknown'))
    then return jsonb_build_object('status','check_previous_run'); end if;
  if (select count(*) from public.socialpulse_facebook_attempts_v1 where started_at>now()-interval '31 days')>=45
    then return jsonb_build_object('status','budget_reached'); end if;
  if exists(select 1 from public.socialpulse_facebook_attempts_v1 where started_at>now()-interval '24 hours')
    then return jsonb_build_object('status','daily_wait'); end if;
  -- Least-recently attempted approved Page; manually tested Pages count as attempts too.
  select a.* into c from public.socialpulse_facebook_consent_v1 a
    join public.social_handles h on h.id=a.handle_id
    join public.profiles u on u.id=a.authorized_by and u.role='admin'
    where h.active and lower(h.platform)='facebook'
      and (h.username is not distinct from a.handle_username) and (h.account_id is not distinct from a.handle_account_id)
    order by (select max(x.started_at) from public.socialpulse_facebook_attempts_v1 x where x.handle_id=h.id) asc nulls first,
      a.authorized_at,h.id limit 1 for share of h;
  if not found then return jsonb_build_object('status','no_authorized_pages'); end if;
  outcome:=public.reserve_facebook_attempt_v1(p_id,c.handle_id,c.handle_username,c.handle_account_id,c.page_url,c.authorized_by);
  if outcome<>'reserved' then return jsonb_build_object('status',outcome); end if;
  update public.socialpulse_facebook_attempts_v1 set trigger_mode='auto',auto_credential_hash=p_credential_hash,
    auto_consent_at=c.authorized_at where id=p_id;
  return jsonb_build_object('status','reserved','page',c.page_url);
end $$;

-- Revalidate automatic consent immediately before reading/importing a completed
-- run, including exact authorization revision, active handle and credential.
-- Pausing the schedule stops future automatic starts/polls; a permitted pending
-- run can still be explicitly checked by an admin.
create or replace function public.facebook_auto_import_allowed_v1(p_id uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(
    select 1 from public.socialpulse_facebook_attempts_v1 a
    join public.socialpulse_facebook_consent_v1 c on c.handle_id=a.handle_id
    join public.social_handles h on h.id=c.handle_id
    join public.profiles u on u.id=c.authorized_by and u.role='admin'
    join public.provider_configs p on p.provider='apify_facebook'
    where a.id=p_id and a.trigger_mode='auto' and a.status='started'
      and a.auto_consent_at=c.authorized_at and a.page_url=c.page_url
      and (a.handle_username is not distinct from c.handle_username) and (a.handle_account_id is not distinct from c.handle_account_id)
      and h.active and lower(h.platform)='facebook' and (h.username is not distinct from c.handle_username) and (h.account_id is not distinct from c.handle_account_id)
      and p.secret_blob is not null and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.secret_blob,'UTF8')),'hex')=a.auto_credential_hash
  );
$$;

create or replace function public.finish_facebook_attempt_v1(p_id uuid,p_examined integer,p_items jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.socialpulse_facebook_attempts_v1%rowtype;
  h public.social_handles%rowtype;
  item jsonb;
  new_id uuid;
  added integer:=0;
  matched integer:=0;
begin
  perform pg_catalog.pg_advisory_xact_lock(172961,84);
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
  if a.trigger_mode='auto' and not public.facebook_auto_import_allowed_v1(p_id) then
    update public.socialpulse_facebook_attempts_v1 set status='cancelled',finished_at=now(),message='Automatic Page consent or credential changed; import skipped.' where id=p_id;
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

revoke all on function public.set_facebook_auto_consent_v1(uuid,uuid,boolean,text,text,text) from public,anon,authenticated;
grant execute on function public.set_facebook_auto_consent_v1(uuid,uuid,boolean,text,text,text) to service_role;
revoke all on function public.set_facebook_auto_schedule_v1(uuid,boolean,boolean) from public,anon,authenticated;
grant execute on function public.set_facebook_auto_schedule_v1(uuid,boolean,boolean) to service_role;
revoke all on function public.get_facebook_auto_state_v1() from public,anon,authenticated;
grant execute on function public.get_facebook_auto_state_v1() to service_role;
revoke all on function public.reserve_facebook_auto_v1(uuid,text) from public,anon,authenticated;
grant execute on function public.reserve_facebook_auto_v1(uuid,text) to service_role;
revoke all on function public.facebook_auto_import_allowed_v1(uuid) from public,anon,authenticated;
grant execute on function public.facebook_auto_import_allowed_v1(uuid) to service_role;
revoke all on function public.finish_facebook_attempt_v1(uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.finish_facebook_attempt_v1(uuid,integer,jsonb) to service_role;
commit;
