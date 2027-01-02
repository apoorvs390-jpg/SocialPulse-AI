-- 016: Facebook dashboard and per-Page manual sync.
-- Apply after 008, 009 and 013. Existing attempts, consent, imports, and token remain.
-- Does NOT raise the $4.50 / 31-day reservation budget or start any runs.
begin;
create index if not exists socialpulse_facebook_attempts_page_v1
  on public.socialpulse_facebook_attempts_v1(page_url,started_at desc);
create index if not exists socialpulse_facebook_attempts_handle_v1
  on public.socialpulse_facebook_attempts_v1(handle_id,started_at desc);
create or replace function public.reserve_facebook_attempt_v1(
  p_id uuid, p_handle_id uuid, p_username text, p_account_id text,
  p_page_url text, p_user_id uuid
) returns text
language plpgsql security invoker set search_path = '' as $$
declare h public.social_handles%rowtype;
begin
  perform pg_catalog.pg_advisory_xact_lock(172961,84);
  if not exists(select 1 from public.profiles where id=p_user_id and role='admin') then return 'forbidden'; end if;
  if not exists(select 1 from public.provider_configs p where p.provider='apify_facebook'
    and p.status='connected' and p.secret_blob is not null) then return 'token_not_verified'; end if;
  select * into h from public.social_handles where id=p_handle_id for share;
  if not found or not h.active or lower(h.platform) <> 'facebook'
    or h.username is distinct from p_username or h.account_id is distinct from p_account_id
    then return 'handle_changed'; end if;
  -- Authorize the exact Page and handle revision under the same lock used by revoke.
  if not exists(select 1 from public.socialpulse_facebook_consent_v1 c
      join public.profiles u on u.id=c.authorized_by and u.role='admin'
      where c.handle_id=h.id and c.page_url=p_page_url
        and c.handle_username is not distinct from h.username
        and c.handle_account_id is not distinct from h.account_id)
    then return 'not_authorized'; end if;
  if (select count(*) from public.socialpulse_facebook_attempts_v1
      where started_at > now() - interval '31 days') >= 45 then return 'budget_reached'; end if;
  if exists(select 1 from public.socialpulse_facebook_attempts_v1
      where status in ('reserved','started','unknown')) then return 'check_previous_run'; end if;
  if exists(select 1 from public.socialpulse_facebook_attempts_v1
      where (handle_id=h.id or page_url=p_page_url) and started_at > now() - interval '15 minutes') then return 'cooldown'; end if;
  insert into public.socialpulse_facebook_attempts_v1(id,handle_id,handle_name,handle_username,handle_account_id,page_url,authorized_by)
    values(p_id,h.id,h.name,h.username,h.account_id,p_page_url,p_user_id);
  return 'reserved';
end $$;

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
  if exists(select 1 from public.socialpulse_facebook_attempts_v1 where trigger_mode='auto' and started_at>now()-interval '24 hours')
    then return jsonb_build_object('status','daily_wait'); end if;
  -- A manual sync of one Page does not delay all other Pages for 24h.
  -- Keep automatic pacing at most once per 24h globally, and no more than
  -- one attempt of any kind per Page in the previous 24h for automatic work.
  if exists(select 1 from public.socialpulse_facebook_attempts_v1 where started_at>now()-interval '15 minutes')
    then return jsonb_build_object('status','cooldown'); end if;
  -- Least-recently attempted approved Page; manually tested Pages count as attempts too.
  select a.* into c from public.socialpulse_facebook_consent_v1 a
    join public.social_handles h on h.id=a.handle_id
    join public.profiles u on u.id=a.authorized_by and u.role='admin'
    where h.active and lower(h.platform)='facebook'
      and (h.username is not distinct from a.handle_username) and (h.account_id is not distinct from a.handle_account_id)
      and not exists(select 1 from public.socialpulse_facebook_attempts_v1 x
        where (x.handle_id=h.id or x.page_url=a.page_url) and x.started_at>now()-interval '24 hours')
    order by (select max(x.started_at) from public.socialpulse_facebook_attempts_v1 x where x.handle_id=h.id) asc nulls first,
      a.authorized_at,h.id limit 1 for share of h;
  if not found then
    if exists(select 1 from public.socialpulse_facebook_consent_v1 a
      join public.social_handles h on h.id=a.handle_id
      join public.profiles u on u.id=a.authorized_by and u.role='admin'
      where h.active and lower(h.platform)='facebook'
        and h.username is not distinct from a.handle_username
        and h.account_id is not distinct from a.handle_account_id)
      then return jsonb_build_object('status','daily_wait'); end if;
    return jsonb_build_object('status','no_authorized_pages');
  end if;
  outcome:=public.reserve_facebook_attempt_v1(p_id,c.handle_id,c.handle_username,c.handle_account_id,c.page_url,c.authorized_by);
  if outcome<>'reserved' then return jsonb_build_object('status',outcome); end if;
  update public.socialpulse_facebook_attempts_v1 set trigger_mode='auto',auto_credential_hash=p_credential_hash,
    auto_consent_at=c.authorized_at where id=p_id;
  return jsonb_build_object('status','reserved','page',c.page_url);
end $$;


-- Exact historical status by canonical Page URL, not just the latest 50 attempts.
-- Cooldown also covers the same saved handle when its URL changes.
-- Caller is the administrator-only route. Bound result size independently of directory size.
create or replace function public.get_facebook_page_status_v1(p_page_urls text[],p_handle_ids uuid[])
returns jsonb language sql stable security invoker set search_path='' as $$
  with pages as (
    select distinct p as page,h as handle_id
    from unnest(coalesce(p_page_urls,array[]::text[]),coalesce(p_handle_ids,array[]::uuid[])) as u(p,h)
    where h is not null and p ~ '^https://www[.]facebook[.]com/[a-z0-9.]{1,100}$' limit 100
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'page',p.page,'handleId',p.handle_id,'lastAttemptAt',greatest(a.started_at,c.started_at),'lastStatus',a.status,
    'lastMessage',a.message,'lastSuccessAt',b.finished_at
  ) order by p.page,p.handle_id),'[]'::jsonb)
  from pages p
  left join lateral (
    select started_at,status,message from public.socialpulse_facebook_attempts_v1
    where page_url=p.page order by started_at desc,id desc limit 1
  ) a on true
  left join lateral (
    select started_at from public.socialpulse_facebook_attempts_v1
    where handle_id=p.handle_id order by started_at desc limit 1
  ) c on true
  left join lateral (
    select finished_at from public.socialpulse_facebook_attempts_v1
    where page_url=p.page and status='complete' and finished_at is not null
    order by finished_at desc,id desc limit 1
  ) b on true;
$$;
revoke all on function public.reserve_facebook_attempt_v1(uuid,uuid,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.reserve_facebook_attempt_v1(uuid,uuid,text,text,text,uuid) to service_role;
revoke all on function public.reserve_facebook_auto_v1(uuid,text) from public,anon,authenticated;
grant execute on function public.reserve_facebook_auto_v1(uuid,text) to service_role;
revoke all on function public.get_facebook_page_status_v1(text[],uuid[]) from public,anon,authenticated;
grant execute on function public.get_facebook_page_status_v1(text[],uuid[]) to service_role;
commit;
