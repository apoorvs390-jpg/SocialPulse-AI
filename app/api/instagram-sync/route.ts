import { NextResponse } from 'next/server';
import { requireAdmin, sameOrigin, svc } from '@/lib/admin';
import { handleInstagram } from '@/lib/instagram-collection';
import { syncInstagram } from '@/lib/instagram-sync';
import { HANDLE_PAGE_SIZE,pageNumber,searchText } from '@/lib/handle-pagination';
import { isInstagramCapacity } from '@/lib/instagram-capacity';

export const dynamic='force-dynamic';
export const runtime='nodejs';
export const maxDuration=60;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reply=(status:number,error:string)=>NextResponse.json({error},{status});
const deny=()=>reply(403,'Configuration access required.');
const setup=()=>reply(503,'Instagram setup unavailable. Apply migrations 010–013 and refresh.');

export async function GET(req:Request){
  const user=await requireAdmin();if(!user)return deny();
  const s=svc();
  const params=new URL(req.url).searchParams;
  const page=pageNumber(params.get('page')),authPage=pageNumber(params.get('authPage'));
  const [cfg,handles,state,attempts,quota]=await Promise.all([
    s.from('provider_configs').select('status,model,updated_at,last_test_at').eq('provider','instagram_discovery').maybeSingle(),
    s.rpc('list_social_handles_v1',{p_platform:'instagram',p_active:true,p_search:searchText(params.get('q')),p_page:page,p_size:HANDLE_PAGE_SIZE}),
    s.from('socialpulse_instagram_schedule_v1').select('enabled,config_updated_at,last_check_at,blocked_until').eq('id',1).single(),
    s.from('socialpulse_instagram_attempts_v1').select('id,handle_id,handle_name,username,mode,status,started_at,finished_at,examined,relevant,inserted,duplicates,message').order('started_at',{ascending:false}).limit(120),
    s.rpc('get_instagram_quota_v1')
  ]);
  if(cfg.error||handles.error||!handles.data||state.error||attempts.error||quota.error||!quota.data||!isInstagramCapacity(quota.data.limit)||typeof quota.data.used!=='number')return setup();
  const verified=cfg.data?.status==='connected'&&!!cfg.data.model;
  const mapped=(handles.data.rows||[]).map((h:any)=>({...h,target:handleInstagram(h)}));
  const {data:consent,error:consentError}=await s.rpc('get_instagram_authorizations_page_v1',{
    p_user:user.id,p_page:authPage,p_size:HANDLE_PAGE_SIZE,p_handle_ids:mapped.map((h:any)=>h.id)
  });
  if(consentError||!consent)return setup();
  return NextResponse.json({verified,handles:mapped,handleCount:handles.data.matched,authorized:consent.rows,
    selectedAuthorizations:consent.selected,authorizedCount:consent.total,validAuthorizedCount:consent.validCount,
    attempts:attempts.data||[],requests:quota.data.used,dailyLimit:quota.data.limit,nextAvailable:quota.data.nextAvailable,
    schedule:{enabled:!!(verified&&state.data.enabled&&state.data.config_updated_at===cfg.data?.updated_at),
      lastCheck:state.data.last_check_at,blockedUntil:state.data.blocked_until}});
}

export async function POST(req:Request){
  if(!req.headers.get('origin')||!sameOrigin(req)||!req.headers.get('content-type')?.startsWith('application/json'))return deny();
  const user=await requireAdmin();if(!user)return deny();
  const b=await req.json().catch(()=>null);
  if(!b||!['authorize','revoke','schedule','run','capacity'].includes(b.action))return reply(400,'Invalid action.');
  const s=svc();
  if(b.action==='capacity'){
    if(b.confirmed!==true||!isInstagramCapacity(b.limit))return reply(400,'Select a supported capacity and confirm the change.');
    const {data,error}=await s.rpc('set_instagram_capacity_v1',{p_user:user.id,p_limit:b.limit});
    if(error||data==='setup_error')return setup();
    if(data==='forbidden')return deny();
    if(data!=='updated')return reply(409,'Collection capacity was not changed.');
    return NextResponse.json({status:data,message:'Daily collection limit updated to '+b.limit+'. Meta rate limits still apply.'});
  }
  if(b.action==='schedule'){
    if(typeof b.enabled!=='boolean'||(b.enabled&&b.confirmed!==true))return reply(400,'Confirm scheduled collection first.');
    const {data,error}=await s.rpc('set_instagram_schedule_v1',{p_user:user.id,p_enabled:b.enabled});
    if(error)return setup();
    const errors:Record<string,string>={token_not_verified:'Save and test the Meta token.',no_authorized_handles:'Authorize an active Instagram account first.',manual_test_required:'Complete one manual test using the current token first.'};
    if(!['enabled','paused'].includes(data))return reply(409,errors[data]||'Schedule was not changed.');
    return NextResponse.json({status:data,message:data==='enabled'?'Automatic Instagram sync enabled. The existing scheduler will check for due accounts.':'Automatic Instagram sync paused.'});
  }
  if(typeof b.handleId!=='string'||!UUID.test(b.handleId))return reply(400,'Select an Instagram account.');
  if(b.action==='run'){
    const r=await syncInstagram(s,'manual',b.handleId,user.id);
    return NextResponse.json(r,{status:r.status==='complete'?200:r.status==='setup_error'?503:409});
  }
  if(b.confirmed!==true)return reply(400,'Confirm this action first.');
  let username:string|null=null,rawUsername:string|null=null,rawAccount:string|null=null;
  if(b.action==='authorize'){
    const {data:h,error}=await s.from('social_handles').select('id,platform,username,account_id,active').eq('id',b.handleId).maybeSingle();
    if(error||!h||!h.active||String(h.platform).toLowerCase()!=='instagram')return reply(409,'Select an active Instagram handle.');
    username=handleInstagram(h);rawUsername=h.username;rawAccount=h.account_id;
    if(!username||username!==b.username)return reply(409,'Instagram username changed or is invalid. Refresh and try again.');
  }
  const {data,error}=await s.rpc('set_instagram_consent_v1',{p_handle:b.handleId,p_user:user.id,p_allowed:b.action==='authorize',
    p_username:username,p_raw_username:rawUsername,p_raw_account:rawAccount});
  if(error)return setup();
  if(!['authorized','removed'].includes(data)){
    const errors:Record<string,string>={duplicate_handle:'This Instagram username is already authorized under another handle.',revoke_first:'Revoke the existing authorization before changing its username or approving operator.'};
    return reply(409,errors[data]||'Account authorization changed. Refresh and try again.');
  }
  return NextResponse.json({status:data,message:data==='authorized'?'Account authorized for Instagram monitoring.':'Authorization revoked and this integration’s imported news for the username removed.'});
}
