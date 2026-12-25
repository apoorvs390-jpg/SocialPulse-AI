-- 011: Manual Instagram cooldown per account, not across all accounts.
-- Requires 010. Keep the shared 24/24h cap, exclusive in-flight claim,
-- scheduler's 15-minute global pacing, four-hour rotation, backoff, and
-- authorization checks. No data is imported or removed by this migration.
begin;
-- Record the production permission fix for the existing retention cleanup.
grant delete on table public.news_items to service_role;
create index if not exists socialpulse_instagram_attempts_username_v1
  on public.socialpulse_instagram_attempts_v1(username,started_at desc);

create or replace function public.claim_instagram_sync_v1(p_id uuid,p_mode text,p_handle uuid,p_user uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare cfg public.provider_configs%rowtype; st public.socialpulse_instagram_schedule_v1%rowtype;
  c public.socialpulse_instagram_consent_v1%rowtype; h public.social_handles%rowtype;
begin
  perform pg_catalog.pg_advisory_xact_lock(172961,85);
  -- Retention maintenance is independent of whether collection is enabled.
  -- Delete ONLY rows imported/tagged by this integration.
  if p_mode='auto' then
    delete from public.news_items n where n.instagram_media_id is not null and
      (n.created_at<now()-interval '30 days' or not exists(
       select 1 from public.socialpulse_instagram_consent_v1 consent
       join public.social_handles sh on sh.id=consent.handle_id
       join public.profiles u on u.id=consent.authorized_by and u.role='admin'
       where consent.username=n.instagram_source_username and consent.authorized_by=n.instagram_owner_id
       and sh.active and lower(sh.platform)='instagram'
       and sh.username is not distinct from consent.handle_username and sh.account_id is not distinct from consent.handle_account_id));
    delete from public.socialpulse_instagram_attempts_v1 where started_at<now()-interval '31 days';
  end if;
  if p_mode not in ('manual','auto') or p_mode is null then return jsonb_build_object('status','invalid'); end if;
  select * into st from public.socialpulse_instagram_schedule_v1 where id=1;
  if p_mode='auto' and not st.enabled then return jsonb_build_object('status','paused'); end if;
  if p_mode='auto' then update public.socialpulse_instagram_schedule_v1 set last_check_at=now() where id=1; end if;
  if p_mode='manual' and not exists(select 1 from public.profiles where id=p_user and role='admin') then return jsonb_build_object('status','forbidden'); end if;
  select * into cfg from public.provider_configs where provider='instagram_discovery' for share;
  if not found or cfg.status<>'connected' or cfg.secret_blob is null or cfg.model is null then return jsonb_build_object('status','token_not_verified'); end if;
  if p_mode='auto' and (st.config_updated_at is distinct from cfg.updated_at or
    not exists(select 1 from public.profiles where id=st.enabled_by and role='admin')) then
    update public.socialpulse_instagram_schedule_v1 set enabled=false where id=1;
    return jsonb_build_object('status','reconfirm_required');
  end if;
  if st.blocked_until>now() then return jsonb_build_object('status','rate_limit_backoff'); end if;
  update public.socialpulse_instagram_attempts_v1 set status='failed',finished_at=now(),message='Previous request timed out.'
    where status='started' and started_at<now()-interval '2 minutes';
  if exists(select 1 from public.socialpulse_instagram_attempts_v1 where status='started') then return jsonb_build_object('status','busy'); end if;
  -- Preserve the global pacing for background automation. A manual request for
  -- a different account does not have to wait for the previous account's slot.
  if p_mode='auto' and exists(select 1 from public.socialpulse_instagram_attempts_v1 where started_at>now()-interval '15 minutes') then
    return jsonb_build_object('status','cooldown');
  end if;
  if (select count(*) from public.socialpulse_instagram_attempts_v1 where started_at>now()-interval '24 hours')>=24 then return jsonb_build_object('status','daily_limit'); end if;
  -- Rotate authorized, active accounts. For automatic sync, no account more than once per 4 hours.
  select consent.* into c from public.socialpulse_instagram_consent_v1 consent
    join public.social_handles sh on sh.id=consent.handle_id
    join public.profiles u on u.id=consent.authorized_by and u.role='admin'
    left join lateral (select max(a.started_at) as last_attempt from public.socialpulse_instagram_attempts_v1 a where a.handle_id=sh.id) recent on true
    where sh.active and lower(sh.platform)='instagram'
    and sh.username is not distinct from consent.handle_username and sh.account_id is not distinct from consent.handle_account_id
    and ((p_mode='manual' and sh.id=p_handle and consent.authorized_by=p_user) or (p_mode='auto' and consent.authorized_by=st.enabled_by and (recent.last_attempt is null or recent.last_attempt<=now()-interval '4 hours')))
    order by recent.last_attempt nulls first,sh.id limit 1;
  if not found then return jsonb_build_object('status',case when p_mode='manual' then 'not_authorized' else 'no_due_handles' end); end if;
  select * into h from public.social_handles where id=c.handle_id for share;
  if not found or not h.active or lower(h.platform)<>'instagram' or h.username is distinct from c.handle_username or h.account_id is distinct from c.handle_account_id
    then return jsonb_build_object('status','handle_changed'); end if;
  -- Match canonical username, not handle ID, so re-adding the same account
  -- cannot bypass its cooldown. Both manual and automatic attempts count.
  if p_mode='manual' and exists(
    select 1 from public.socialpulse_instagram_attempts_v1 a
    where a.username=c.username and a.started_at>now()-interval '15 minutes'
  ) then
    return jsonb_build_object('status','cooldown');
  end if;
  insert into public.socialpulse_instagram_attempts_v1(id,handle_id,username,handle_name,mode,config_updated_at,authorized_by,consent_at)
    values(p_id,h.id,c.username,h.name,p_mode,cfg.updated_at,c.authorized_by,c.authorized_at);
  return jsonb_build_object('status','claimed','id',p_id,'username',c.username,'configUpdatedAt',cfg.updated_at);
end $$;

revoke all on function public.claim_instagram_sync_v1(uuid,text,uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.claim_instagram_sync_v1(uuid,text,uuid,uuid)
  to service_role;
commit;
notify pgrst, 'reload schema';
