-- 013: remove directory cutoffs; bound response size, not saved handles.
-- Requires the existing schema and Instagram migrations 010–012.
begin;
create index if not exists social_handles_directory_v1
  on public.social_handles (name,id);
create index if not exists social_handles_platform_directory_v1
  on public.social_handles (lower(platform),active,name,id);

-- Invoker security preserves the existing social_handles RLS policy.
-- Search treats the user's text literally rather than constructing SQL or filters.
create or replace function public.list_social_handles_v1(
  p_platform text,p_active boolean,p_search text,p_page integer,p_size integer
) returns jsonb language sql stable security invoker set search_path='' as $$
  with args as (
    select greatest(0,coalesce(p_page,0))::bigint as page_no,
      greatest(1,least(100,coalesce(p_size,50))) as page_size,
      lower(left(trim(coalesce(p_search,'')),200)) as query
  ), visible as (
    select h.id,h.platform,h.name,h.username,h.account_id,h.category,h.location,
      h.active,h.last_sync,h.last_error
    from public.social_handles h
  ), filtered as (
    select h.* from visible h cross join args a
    where (p_platform is null or lower(h.platform)=lower(p_platform)
      or (lower(p_platform)='x' and lower(h.platform) in ('twitter','twitter/x','x/twitter')))
      and (p_active is null or h.active=p_active)
      and (a.query='' or strpos(lower(coalesce(h.name,'')),a.query)>0
        or strpos(lower(coalesce(h.username,'')),a.query)>0
        or strpos(lower(coalesce(h.account_id,'')),a.query)>0
        or strpos(lower(coalesce(h.category,'')),a.query)>0
        or strpos(lower(coalesce(h.location,'')),a.query)>0
        or strpos(lower(h.platform),a.query)>0)
  ), slice as (
    select * from filtered order by name,id
    limit (select page_size from args)
    offset (select page_no*page_size from args)
  )
  select jsonb_build_object(
    'rows',(select coalesce(jsonb_agg(to_jsonb(s) order by s.name,s.id),'[]'::jsonb) from slice s),
    'matched',(select count(*) from filtered),
    'total',(select count(*) from visible),
    'active',(select count(*) from visible where active),
    'youtube',(select count(*) from visible where active and lower(platform)='youtube')
  );
$$;
revoke all on function public.list_social_handles_v1(text,boolean,text,integer,integer) from public,anon;
grant execute on function public.list_social_handles_v1(text,boolean,text,integer,integer) to authenticated,service_role;

-- Paginate Instagram authorizations independently; selected directory page
-- does not determine whether a schedule can be enabled.
create or replace function public.get_instagram_authorizations_page_v1(
  p_user uuid,p_page integer,p_size integer,p_handle_ids uuid[]
) returns jsonb language sql stable security invoker set search_path='' as $$
  with entries as (
    select c.handle_id,c.username,c.authorized_at,
      (c.authorized_by=p_user and exists(select 1 from public.profiles u where u.id=c.authorized_by and u.role='admin')
       and h.active and lower(h.platform)='instagram'
       and h.username is not distinct from c.handle_username
       and h.account_id is not distinct from c.handle_account_id) as valid
    from public.socialpulse_instagram_consent_v1 c join public.social_handles h on h.id=c.handle_id
  ), slice as (
    select * from entries order by username,handle_id
    limit greatest(1,least(100,coalesce(p_size,50)))
    offset greatest(0,coalesce(p_page,0))::bigint*greatest(1,least(100,coalesce(p_size,50)))
  )
  select jsonb_build_object(
    'rows',(select coalesce(jsonb_agg(to_jsonb(s) order by s.username,s.handle_id),'[]'::jsonb) from slice s),
    'selected',(select coalesce(jsonb_agg(to_jsonb(e)),'[]'::jsonb) from entries e
      where e.handle_id=any(coalesce(p_handle_ids,'{}'::uuid[]))),
    'total',(select count(*) from entries),
    'validCount',(select count(*) from entries where valid)
  );
$$;
revoke all on function public.get_instagram_authorizations_page_v1(uuid,integer,integer,uuid[]) from public,anon,authenticated;
grant execute on function public.get_instagram_authorizations_page_v1(uuid,integer,integer,uuid[]) to service_role;

-- Keep Facebook's existing schedule conditions and free-credit reservations.
-- Only the authorized Pages response is paged.
create or replace function public.get_facebook_auto_state_page_v1(p_page integer,p_size integer,p_handle_ids uuid[])
returns jsonb language plpgsql stable security invoker set search_path='' as $$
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
  with entries as (
    select c.handle_id,c.page_url,c.authorized_at,
      h.active and lower(h.platform)='facebook' and (h.username is not distinct from c.handle_username)
        and (h.account_id is not distinct from c.handle_account_id) and exists(select 1 from public.profiles u where u.id=c.authorized_by and u.role='admin') as valid
    from public.socialpulse_facebook_consent_v1 c join public.social_handles h on h.id=c.handle_id
  ), slice as (
    select * from entries order by page_url,handle_id
    limit greatest(1,least(100,coalesce(p_size,50)))
    offset greatest(0,coalesce(p_page,0))::bigint*greatest(1,least(100,coalesce(p_size,50)))
  )
  select jsonb_build_object(
    'consents',(select coalesce(jsonb_agg(jsonb_build_object('handleId',e.handle_id,'page',e.page_url,'authorizedAt',e.authorized_at,'valid',e.valid) order by e.page_url,e.handle_id),'[]'::jsonb) from slice e),
    'selectedConsents',(select coalesce(jsonb_agg(jsonb_build_object('handleId',e.handle_id,'page',e.page_url,'authorizedAt',e.authorized_at,'valid',e.valid)),'[]'::jsonb) from entries e where e.handle_id=any(coalesce(p_handle_ids,'{}'::uuid[]))),
    'consentCount',(select count(*) from entries),
    'validCount',(select count(*) from entries where valid)
  ) into pages;
  return jsonb_build_object('enabled',s.enabled,'reason',reason,'confirmedUntil',s.confirmed_until,
    'lastCheckedAt',s.last_checked_at,'lastStatus',s.last_status)||pages;
end $$;
revoke all on function public.get_facebook_auto_state_page_v1(integer,integer,uuid[]) from public,anon,authenticated;
grant execute on function public.get_facebook_auto_state_page_v1(integer,integer,uuid[]) to service_role;

-- YouTube: select the least recently attempted eligible account from ALL
-- active handles, not only the first 1000. Failure still rotates fairly.
-- Separate operational table protects attempt metadata from browser edits.
create table if not exists public.socialpulse_youtube_handle_attempt_v1 (
  handle_id uuid primary key references public.social_handles(id) on delete cascade,
  attempted_at timestamptz not null
);
alter table public.socialpulse_youtube_handle_attempt_v1 enable row level security;
revoke all on public.socialpulse_youtube_handle_attempt_v1 from public,anon,authenticated;
grant select,insert,update,delete on public.socialpulse_youtube_handle_attempt_v1 to service_role;
create or replace function public.pick_youtube_handle_v1(p_force boolean,p_interval_ms bigint)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('id',h.id,'name',h.name,'username',h.username,
    'account_id',h.account_id,'last_sync',h.last_sync)
  from public.social_handles h
  left join public.socialpulse_youtube_handle_attempt_v1 a on a.handle_id=h.id
  where h.active and lower(h.platform)='youtube'
    and (p_force or greatest(h.last_sync,a.attempted_at) is null
      or greatest(h.last_sync,a.attempted_at)<=now()-greatest(600000,p_interval_ms)*interval '1 millisecond')
  order by greatest(h.last_sync,a.attempted_at) asc nulls first,h.id limit 1;
$$;
revoke all on function public.pick_youtube_handle_v1(boolean,bigint) from public,anon,authenticated;
grant execute on function public.pick_youtube_handle_v1(boolean,bigint) to service_role;
commit;
notify pgrst,'reload schema';
