-- Weir public organizational X news (read-only, opt-in).
-- No change to existing news or other providers; new imports have their own IDs
-- and 30-day retention. All new tables/functions are inaccessible to browser roles.
begin;
-- Persist the narrow service-role permission previously fixed in production for 009.
grant select (id, role) on public.profiles to service_role;
grant delete on public.news_items to service_role;
alter table public.news_items add column if not exists weir_media_id text;
alter table public.news_items add column if not exists weir_source_username text;
alter table public.news_items add column if not exists weir_owner_id uuid;
-- Private organizational-news pilot: new X rows and their topic matches are
-- visible only to the administrator who authorized the collection.
drop policy if exists socialpulse_weir_news_owner_v1 on public.news_items;
create policy socialpulse_weir_news_owner_v1 on public.news_items
  as restrictive for all to authenticated
  using (weir_media_id is null or (weir_owner_id=auth.uid() and public.my_role()='admin'))
  with check (weir_media_id is null or (weir_owner_id=auth.uid() and public.my_role()='admin'));
drop policy if exists socialpulse_weir_matches_owner_v1 on public.news_topic_matches;
create policy socialpulse_weir_matches_owner_v1 on public.news_topic_matches
  as restrictive for all to authenticated
  using (exists(select 1 from public.news_items n where n.id=news_topic_matches.news_id))
  with check (exists(select 1 from public.news_items n where n.id=news_topic_matches.news_id));
create unique index if not exists socialpulse_weir_media_id_v1 on public.news_items(weir_media_id);
create index if not exists socialpulse_weir_retention_v1 on public.news_items(created_at) where weir_media_id is not null;

create table if not exists public.socialpulse_weir_schedule_v1 (
  id integer primary key check(id=1),
  enabled boolean not null default false,
  enabled_by uuid,
  config_updated_at timestamptz,
  last_check_at timestamptz,
  blocked_until timestamptz
);
insert into public.socialpulse_weir_schedule_v1(id) values(1) on conflict do nothing;

create table if not exists public.socialpulse_weir_consent_v1 (
  handle_id uuid primary key references public.social_handles(id) on delete cascade,
  username text not null unique check(username ~ '^[a-z0-9_]{1,15}$'),
  handle_username text,
  handle_account_id text,
  authorized_by uuid not null,
  authorized_at timestamptz not null default now()
);
create table if not exists public.socialpulse_weir_attempts_v1 (
  id uuid primary key,
  handle_id uuid references public.social_handles(id) on delete set null,
  username text not null,
  handle_name text not null,
  mode text not null check(mode in ('manual','auto')),
  config_updated_at timestamptz not null,
  authorized_by uuid not null,
  consent_at timestamptz not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'started' check(status in ('started','complete','failed','cancelled')),
  examined int not null default 0, relevant int not null default 0,
  inserted int not null default 0, duplicates int not null default 0,
  message text
);
create index if not exists socialpulse_weir_attempts_started_v1 on public.socialpulse_weir_attempts_v1(started_at desc);
create index if not exists socialpulse_weir_attempts_handle_v1 on public.socialpulse_weir_attempts_v1(handle_id,started_at desc);
alter table public.socialpulse_weir_schedule_v1 enable row level security;
alter table public.socialpulse_weir_consent_v1 enable row level security;
alter table public.socialpulse_weir_attempts_v1 enable row level security;
revoke all on public.socialpulse_weir_schedule_v1,public.socialpulse_weir_consent_v1,public.socialpulse_weir_attempts_v1 from public,anon,authenticated;
grant select,insert,update,delete on public.socialpulse_weir_schedule_v1,public.socialpulse_weir_consent_v1,public.socialpulse_weir_attempts_v1 to service_role;

create or replace function public.set_weir_consent_v1(p_handle uuid,p_user uuid,p_allowed boolean,p_username text,p_raw_username text,p_raw_account text)
returns text language plpgsql security invoker set search_path='' as $$
declare h public.social_handles%rowtype; old_username text;
begin
  perform pg_catalog.pg_advisory_xact_lock(172961,93);
  if not exists(select 1 from public.profiles where id=p_user and role='admin') then return 'forbidden'; end if;
  if not p_allowed then
    delete from public.socialpulse_weir_consent_v1 where handle_id=p_handle and authorized_by=p_user returning username into old_username;
    if old_username is not null then
      delete from public.news_items where weir_media_id is not null and weir_source_username=old_username;
    end if;
    return 'removed';
  end if;
  select * into h from public.social_handles where id=p_handle for share;
  if not found or not h.active or lower(h.platform) not in ('x','twitter','twitter/x','x/twitter')
     or h.username is distinct from p_raw_username or h.account_id is distinct from p_raw_account
     or p_username is null or p_username !~ '^[a-z0-9_]{1,15}$' then return 'handle_changed'; end if;
  if exists(select 1 from public.socialpulse_weir_consent_v1 where username=p_username and handle_id<>p_handle) then return 'duplicate_handle'; end if;
  -- If the identity changed, explicitly revoke the former authorization first.
  if exists(select 1 from public.socialpulse_weir_consent_v1 where handle_id=p_handle and (username<>p_username or authorized_by<>p_user)) then return 'revoke_first'; end if;
  insert into public.socialpulse_weir_consent_v1(handle_id,username,handle_username,handle_account_id,authorized_by,authorized_at)
  values(h.id,p_username,h.username,h.account_id,p_user,now())
  on conflict(handle_id) do update set username=excluded.username,handle_username=excluded.handle_username,
    handle_account_id=excluded.handle_account_id,authorized_by=excluded.authorized_by,authorized_at=excluded.authorized_at;
  return 'authorized';
end $$;

create or replace function public.set_weir_schedule_v1(p_user uuid,p_enabled boolean)
returns text language plpgsql security invoker set search_path='' as $$
declare cfg public.provider_configs%rowtype;
begin
  perform pg_catalog.pg_advisory_xact_lock(172961,93);
  if not exists(select 1 from public.profiles where id=p_user and role='admin') then return 'forbidden'; end if;
  if not p_enabled then
    update public.socialpulse_weir_schedule_v1 set enabled=false where id=1;
    return 'paused';
  end if;
  select * into cfg from public.provider_configs where provider='weir' for share;
  if not found or cfg.status<>'connected' or cfg.secret_blob is null or cfg.last4 is null then return 'key_not_verified'; end if;
  if not exists(select 1 from public.socialpulse_weir_consent_v1 c
    join public.social_handles h on h.id=c.handle_id
    join public.profiles u on u.id=c.authorized_by and u.role='admin'
    where h.active and lower(h.platform) in ('x','twitter','twitter/x','x/twitter') and c.authorized_by=p_user
    and h.username is not distinct from c.handle_username and h.account_id is not distinct from c.handle_account_id) then
    return 'no_authorized_handles';
  end if;
  if not exists(select 1 from public.socialpulse_weir_attempts_v1 a join public.socialpulse_weir_consent_v1 c on c.handle_id=a.handle_id
    join public.social_handles h on h.id=c.handle_id
    where a.mode='manual' and a.status='complete' and a.authorized_by=p_user and c.authorized_by=p_user and a.config_updated_at=cfg.updated_at and a.consent_at=c.authorized_at
    and h.active and lower(h.platform) in ('x','twitter','twitter/x','x/twitter') and h.username is not distinct from c.handle_username
    and h.account_id is not distinct from c.handle_account_id) then return 'manual_test_required'; end if;
  update public.socialpulse_weir_schedule_v1 set enabled=true,enabled_by=p_user,config_updated_at=cfg.updated_at where id=1;
  return 'enabled';
end $$;

create or replace function public.claim_weir_sync_v1(p_id uuid,p_mode text,p_handle uuid,p_user uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare cfg public.provider_configs%rowtype; st public.socialpulse_weir_schedule_v1%rowtype;
  c public.socialpulse_weir_consent_v1%rowtype; h public.social_handles%rowtype;
begin
  perform pg_catalog.pg_advisory_xact_lock(172961,93);
  -- Retention maintenance is independent of whether collection is enabled.
  -- Delete ONLY rows imported/tagged by this integration.
  if p_mode='auto' then
    delete from public.news_items n where n.weir_media_id is not null and
      (n.created_at<now()-interval '30 days' or not exists(
       select 1 from public.socialpulse_weir_consent_v1 consent
       join public.social_handles sh on sh.id=consent.handle_id
       join public.profiles u on u.id=consent.authorized_by and u.role='admin'
       where consent.username=n.weir_source_username and consent.authorized_by=n.weir_owner_id
       and sh.active and lower(sh.platform) in ('x','twitter','twitter/x','x/twitter')
       and sh.username is not distinct from consent.handle_username and sh.account_id is not distinct from consent.handle_account_id));
    delete from public.socialpulse_weir_attempts_v1 where started_at<now()-interval '35 days';
  end if;
  if p_mode not in ('manual','auto') or p_mode is null then return jsonb_build_object('status','invalid'); end if;
  select * into st from public.socialpulse_weir_schedule_v1 where id=1;
  if p_mode='auto' and not st.enabled then return jsonb_build_object('status','paused'); end if;
  if p_mode='auto' then update public.socialpulse_weir_schedule_v1 set last_check_at=now() where id=1; end if;
  if p_mode='manual' and not exists(select 1 from public.profiles where id=p_user and role='admin') then return jsonb_build_object('status','forbidden'); end if;
  select * into cfg from public.provider_configs where provider='weir' for share;
  if not found or cfg.status<>'connected' or cfg.secret_blob is null or cfg.last4 is null then return jsonb_build_object('status','key_not_verified'); end if;
  if p_mode='auto' and (st.config_updated_at is distinct from cfg.updated_at or
    not exists(select 1 from public.profiles where id=st.enabled_by and role='admin')) then
    update public.socialpulse_weir_schedule_v1 set enabled=false where id=1;
    return jsonb_build_object('status','reconfirm_required');
  end if;
  if st.blocked_until>now() then return jsonb_build_object('status','rate_limit_backoff'); end if;
  update public.socialpulse_weir_attempts_v1 set status='failed',finished_at=now(),message='Previous request timed out.'
    where status='started' and started_at<now()-interval '2 minutes';
  if exists(select 1 from public.socialpulse_weir_attempts_v1 where status='started') then return jsonb_build_object('status','busy'); end if;
  -- Reserve a worst-case eight credits for each started attempt; do not refund
  -- ambiguous/failed attempts. UTC month matches the provider grant.
  if (select count(*)*8 from public.socialpulse_weir_attempts_v1 where started_at>=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC')+8>least(60,coalesce(cfg.daily_limit,60)) then return jsonb_build_object('status','daily_limit'); end if;
  if (select count(*)*8 from public.socialpulse_weir_attempts_v1 where started_at>=date_trunc('month',now() at time zone 'UTC') at time zone 'UTC')+8>least(1800,coalesce(cfg.monthly_limit,1800)) then return jsonb_build_object('status','monthly_limit'); end if;
  if p_mode='auto' and exists(select 1 from public.socialpulse_weir_attempts_v1 where mode='auto' and started_at>now()-interval '4 hours') then return jsonb_build_object('status','cooldown'); end if;
  if p_mode='manual' and exists(select 1 from public.socialpulse_weir_attempts_v1 where handle_id=p_handle and started_at>now()-interval '15 minutes') then return jsonb_build_object('status','cooldown'); end if;
  -- Rotate authorized, active accounts. For automatic sync, no account more than once per 4 hours.
  select consent.* into c from public.socialpulse_weir_consent_v1 consent
    join public.social_handles sh on sh.id=consent.handle_id
    join public.profiles u on u.id=consent.authorized_by and u.role='admin'
    left join lateral (select max(a.started_at) as last_attempt from public.socialpulse_weir_attempts_v1 a where a.handle_id=sh.id) recent on true
    where sh.active and lower(sh.platform) in ('x','twitter','twitter/x','x/twitter')
    and sh.username is not distinct from consent.handle_username and sh.account_id is not distinct from consent.handle_account_id
    and ((p_mode='manual' and sh.id=p_handle and consent.authorized_by=p_user) or (p_mode='auto' and consent.authorized_by=st.enabled_by and (recent.last_attempt is null or recent.last_attempt<=now()-interval '24 hours')))
    order by recent.last_attempt nulls first,sh.id limit 1;
  if not found then return jsonb_build_object('status',case when p_mode='manual' then 'not_authorized' else 'no_due_handles' end); end if;
  select * into h from public.social_handles where id=c.handle_id for share;
  if not found or not h.active or lower(h.platform) not in ('x','twitter','twitter/x','x/twitter') or h.username is distinct from c.handle_username or h.account_id is distinct from c.handle_account_id
    then return jsonb_build_object('status','handle_changed'); end if;
  insert into public.socialpulse_weir_attempts_v1(id,handle_id,username,handle_name,mode,config_updated_at,authorized_by,consent_at)
    values(p_id,h.id,c.username,h.name,p_mode,cfg.updated_at,c.authorized_by,c.authorized_at);
  return jsonb_build_object('status','claimed','id',p_id,'username',c.username,'configUpdatedAt',cfg.updated_at);
end $$;

create or replace function public.finish_weir_sync_v1(p_id uuid,p_examined int,p_items jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.socialpulse_weir_attempts_v1%rowtype; h public.social_handles%rowtype;
  item jsonb; new_id uuid; added int:=0; matched int:=0;
begin
  perform pg_catalog.pg_advisory_xact_lock(172961,93);
  select * into a from public.socialpulse_weir_attempts_v1 where id=p_id for update;
  if not found then return jsonb_build_object('status','not_found'); end if;
  if a.status<>'started' then return jsonb_build_object('status',a.status,'examined',a.examined,'relevant',a.relevant,'inserted',a.inserted,'duplicates',a.duplicates); end if;
  perform 1 from public.provider_configs where provider='weir' for share;
  select * into h from public.social_handles where id=a.handle_id for share;
  if not found or not h.active or lower(h.platform) not in ('x','twitter','twitter/x','x/twitter')
    or not exists(select 1 from public.socialpulse_weir_consent_v1 c join public.profiles u on u.id=c.authorized_by and u.role='admin'
      where c.handle_id=h.id and c.username=a.username and c.authorized_at=a.consent_at and c.authorized_by=a.authorized_by
      and h.username is not distinct from c.handle_username and h.account_id is not distinct from c.handle_account_id)
    or not exists(select 1 from public.provider_configs p where p.provider='weir' and p.status='connected' and p.updated_at=a.config_updated_at)
    or (a.mode='auto' and not exists(select 1 from public.socialpulse_weir_schedule_v1 s join public.profiles u on u.id=s.enabled_by and u.role='admin'
      where s.id=1 and s.enabled and s.enabled_by=a.authorized_by and s.config_updated_at=a.config_updated_at)) then
    update public.socialpulse_weir_attempts_v1 set status='cancelled',finished_at=now(),message='Authorization, handle, schedule or key changed before import.' where id=p_id;
    return jsonb_build_object('status','cancelled');
  end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)>5 then raise exception 'Invalid X import batch'; end if;
  for item in select value from jsonb_array_elements(p_items) loop
    if coalesce(item->>'mediaId','') !~ '^[1-9][0-9]{0,24}$' or
       coalesce(item->>'url','') !~ '^https://x[.]com/[A-Za-z0-9_]{1,15}/status/[1-9][0-9]{0,24}$'
       or coalesce(item->>'body','')='' or (item->>'published_at')::timestamptz<now()-interval '24 hours'
       or (item->>'published_at')::timestamptz>now()+interval '5 minutes'
       or not exists(select 1 from jsonb_array_elements(item->'matches') m join public.topics t on t.id=(m->>'topic_id')::uuid where t.is_active) then continue; end if;
    matched:=matched+1;
    new_id:=null;
    insert into public.news_items(title,body,source,url,platform,sentiment,published_at,weir_media_id,weir_source_username,weir_owner_id,created_by)
      values(left(item->>'title',180),left(item->>'body',280),h.name,item->>'url','X','unclassified',
        (item->>'published_at')::timestamptz,item->>'mediaId',a.username,a.authorized_by,null)
      on conflict do nothing returning id into new_id;
    if new_id is not null then
      added:=added+1;
      insert into public.news_topic_matches(news_id,topic_id,score,matched_terms,is_primary)
      select new_id,q.topic_id,q.score,q.terms,row_number() over(order by q.score desc,q.topic_id)=1
      from (select distinct on (t.id) t.id topic_id,(m->>'score')::int score,
        array(select jsonb_array_elements_text(m->'matched_terms')) terms
        from jsonb_array_elements(item->'matches') m join public.topics t on t.id=(m->>'topic_id')::uuid and t.is_active order by t.id) q;
    end if;
  end loop;
  update public.social_handles set last_sync=now(),last_error=null where id=h.id;
  update public.socialpulse_weir_attempts_v1 set status='complete',finished_at=now(),examined=greatest(0,least(5,p_examined)),
    relevant=matched,inserted=added,duplicates=matched-added,message=null where id=p_id;
  return jsonb_build_object('status','complete','examined',greatest(0,least(5,p_examined)),'relevant',matched,'inserted',added,'duplicates',matched-added);
end $$;

create or replace function public.fail_weir_sync_v1(p_id uuid,p_kind text,p_message text)
returns void language plpgsql security invoker set search_path='' as $$
declare a public.socialpulse_weir_attempts_v1%rowtype;
begin
  perform pg_catalog.pg_advisory_xact_lock(172961,93);
  select * into a from public.socialpulse_weir_attempts_v1 where id=p_id for update;
  if not found or a.status<>'started' then return; end if;
  update public.socialpulse_weir_attempts_v1 set status='failed',finished_at=now(),message=left(p_message,240) where id=p_id;
  update public.social_handles set last_error=left(p_message,240) where id=a.handle_id;
  if p_kind in ('rate_limited','free_balance_low') then
    update public.socialpulse_weir_schedule_v1 set blocked_until=now()+interval '4 hours' where id=1;
  elsif p_kind='key_invalid' then
    update public.provider_configs set status='failed',last_error='Weir API key expired or was rejected. Renew and test it again.' where provider='weir' and updated_at=a.config_updated_at;
    update public.socialpulse_weir_schedule_v1 set enabled=false where id=1 and config_updated_at=a.config_updated_at;
  end if;
end $$;

revoke all on function public.set_weir_consent_v1(uuid,uuid,boolean,text,text,text),public.set_weir_schedule_v1(uuid,boolean),
  public.claim_weir_sync_v1(uuid,text,uuid,uuid),public.finish_weir_sync_v1(uuid,integer,jsonb),
  public.fail_weir_sync_v1(uuid,text,text) from public,anon,authenticated;
grant execute on function public.set_weir_consent_v1(uuid,uuid,boolean,text,text,text),public.set_weir_schedule_v1(uuid,boolean),
  public.claim_weir_sync_v1(uuid,text,uuid,uuid),public.finish_weir_sync_v1(uuid,integer,jsonb),
  public.fail_weir_sync_v1(uuid,text,text) to service_role;
commit;
notify pgrst, 'reload schema';
