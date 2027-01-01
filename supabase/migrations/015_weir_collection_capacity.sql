-- SocialPulse AI X capacity v2. Apply after migration 014.
-- Existing attempts keep eight credits. Only newly confirmed settlements reduce
-- reservations. The database, not the browser, enforces all limits.
begin;
alter table public.socialpulse_weir_attempts_v1
  add column if not exists reserved_credits smallint not null default 8
  check (reserved_credits between 0 and 8);

create or replace function public.weir_credit_budget_v1()
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_now timestamptz:=now();
  v_day timestamptz:=date_trunc('day',v_now at time zone 'UTC') at time zone 'UTC';
  v_month timestamptz:=date_trunc('month',v_now at time zone 'UTC') at time zone 'UTC';
  v_next_month timestamptz:=(date_trunc('month',v_now at time zone 'UTC')+interval '1 month') at time zone 'UTC';
  v_days_left integer;
  v_day_used integer; v_month_used integer;
  v_daily integer:=60; v_monthly integer:=1800;
  v_avg numeric; v_auto_daily integer; v_interval integer; v_last_auto timestamptz;
begin
  select coalesce(sum(a.reserved_credits) filter (where a.started_at>=v_day),0)::integer,
         coalesce(sum(a.reserved_credits),0)::integer
    into v_day_used,v_month_used
    from public.socialpulse_weir_attempts_v1 a where a.started_at>=v_month;
  select greatest(0,least(200,coalesce(daily_limit,60))),
         greatest(0,least(1800,coalesce(monthly_limit,1800)))
    into v_daily,v_monthly from public.provider_configs where provider='weir';
  v_daily:=coalesce(v_daily,60); v_monthly:=coalesce(v_monthly,1800);
  v_days_left:=greatest(1,(v_next_month at time zone 'UTC')::date-(v_now at time zone 'UTC')::date);
  -- Recalculate a sustainable share after each manual burst. Today's usage
  -- counts against the share; preceding days are already subtracted.
  v_avg:=greatest(0,v_monthly-(v_month_used-v_day_used))::numeric/v_days_left;
  v_auto_daily:=least(v_daily,greatest(8,floor(v_avg)::integer));
  -- Even at a very small remaining average, the cadence spreads attempts.
  -- At most one auto attempt per hour; manual cooldown is unchanged.
  v_interval:=greatest(60,ceil(1440.0*8/greatest(1,least(v_avg,v_daily)))::integer);
  select max(started_at) into v_last_auto from public.socialpulse_weir_attempts_v1
    where mode='auto';
  return jsonb_build_object(
    'dailyReserved',v_day_used,'monthlyReserved',v_month_used,
    'dailyLimit',v_daily,'monthlyLimit',v_monthly,
    'autoDailyLimit',v_auto_daily,'autoIntervalMinutes',v_interval,
    'nextAutoAt',v_last_auto+v_interval*interval '1 minute',
    'dailyResetAt',v_day+interval '24 hours','monthlyResetAt',v_next_month
  );
end $$;

-- Limit changes are administrative and do not re-encrypt the key, invalidate
-- the verified credential version, reset counters, or re-enable a paused job.
create or replace function public.set_weir_daily_limit_v1(p_user uuid,p_limit integer)
returns text language plpgsql security invoker set search_path='' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(172961,93);
  if not exists(select 1 from public.profiles where id=p_user and role='admin') then return 'forbidden'; end if;
  if p_limit is null or p_limit<8 or p_limit>200 then return 'invalid_limit'; end if;
  update public.provider_configs set daily_limit=p_limit where provider='weir';
  if not found then return 'key_not_verified'; end if;
  return 'saved';
end $$;

-- Called only by the server after it knows no timeline was requested, or
-- after the provider returns a valid <=8 credit charge. Uncertain requests
-- keep their full reservation. Settlement cannot increase or repeat a refund.
create or replace function public.settle_weir_attempt_v1(p_id uuid,p_credits integer)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(172961,93);
  if p_credits is null or p_credits<0 or p_credits>8 then return false; end if;
  update public.socialpulse_weir_attempts_v1
    set reserved_credits=p_credits
    where id=p_id and status='started' and reserved_credits=8;
  return found;
end $$;

create or replace function public.claim_weir_sync_v1(p_id uuid,p_mode text,p_handle uuid,p_user uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare cfg public.provider_configs%rowtype; st public.socialpulse_weir_schedule_v1%rowtype;
  c public.socialpulse_weir_consent_v1%rowtype; h public.social_handles%rowtype; budget jsonb;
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
  -- Serialize every reservation against the shared UTC budget.
  budget:=public.weir_credit_budget_v1();
  if (budget->>'dailyReserved')::integer+8>(budget->>'dailyLimit')::integer then return jsonb_build_object('status','daily_limit'); end if;
  if (budget->>'monthlyReserved')::integer+8>(budget->>'monthlyLimit')::integer then return jsonb_build_object('status','monthly_limit'); end if;
  if p_mode='auto' then
    -- Manual bursts are permitted, but do not cause automatic collection to
    -- exhaust the monthly free allowance early. Resume on later UTC days.
    if (budget->>'dailyReserved')::integer+8>(budget->>'autoDailyLimit')::integer then return jsonb_build_object('status','auto_paced'); end if;
    if (budget->>'nextAutoAt')::timestamptz>now() then return jsonb_build_object('status','cooldown'); end if;
  end if;
  if p_mode='manual' and exists(select 1 from public.socialpulse_weir_attempts_v1 where handle_id=p_handle and started_at>now()-interval '15 minutes') then return jsonb_build_object('status','cooldown'); end if;
  -- Oldest-attempt-first queue, including never-checked accounts. Automatic checks are at most once per handle per 24 hours.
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

revoke all on function public.weir_credit_budget_v1(),public.set_weir_daily_limit_v1(uuid,integer),public.settle_weir_attempt_v1(uuid,integer),
  public.claim_weir_sync_v1(uuid,text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.weir_credit_budget_v1(),public.set_weir_daily_limit_v1(uuid,integer),public.settle_weir_attempt_v1(uuid,integer),
  public.claim_weir_sync_v1(uuid,text,uuid,uuid) to service_role;
commit;
notify pgrst, 'reload schema';
