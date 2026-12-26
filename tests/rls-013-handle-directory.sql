-- ONLY run in a disposable test database with migrations 001–013 applied.
-- Do not run this fixture against production. All fixtures roll back.
begin;
insert into public.social_handles(platform,name,username,active)
select 'Instagram','__sp_directory_fixture_'||lpad(i::text,6,'0'),'fixture_'||i,true
from generate_series(1,5101) i;
do $$
declare result jsonb;
begin
  result:=public.list_social_handles_v1('instagram',true,'__sp_directory_fixture_',102,50);
  if (result->>'matched')::int<>5101 or jsonb_array_length(result->'rows')<>1
     or result#>>'{rows,0,username}' is distinct from 'fixture_5101'
  then raise exception 'Directory failed above previous 5000 cutoff'; end if;
  result:=public.list_social_handles_v1('instagram',true,'fixture_5101',0,50);
  if (result->>'matched')::int<>1 then raise exception 'Search failed for later account'; end if;
  result:=public.list_social_handles_v1('instagram',true,'__sp_directory_fixture_',0,10000);
  if jsonb_array_length(result->'rows')<>100 then raise exception 'Response page bound not enforced'; end if;
end $$;
rollback;
