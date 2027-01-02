import { NextResponse } from 'next/server';
import { HANDLE_PAGE_SIZE,pageNumber,searchText } from '@/lib/handle-pagination';
import { randomUUID } from 'crypto';
import { requireAdmin, sameOrigin, svc } from '@/lib/admin';
import { handlePage, runIdValid } from '@/lib/facebook-collection';
import { TABLE, facebookConfig, readFacebookToken, startReservedFacebookRun, pollFacebookRun } from '@/lib/facebook-runner';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reply = (status: number, error: string) => NextResponse.json({error},{status});
const deny = () => reply(403,'Configuration access required');

export async function GET(req:Request) {
  if (!(await requireAdmin())) return deny();
  const s=svc();
  const params=new URL(req.url).searchParams;
  const page=pageNumber(params.get('page')),authPage=pageNumber(params.get('authPage'));
  const attemptFields="id,handle_name,page_url,status,started_at,finished_at,run_id,trigger_mode,examined,relevant,inserted,duplicates,message";
  const [c,h,a,n,pending]=await Promise.all([
    facebookConfig(s),
    s.rpc('list_social_handles_v1',{p_platform:'facebook',p_active:null,p_search:searchText(params.get('q')),p_page:page,p_size:HANDLE_PAGE_SIZE}),
    s.from(TABLE).select(attemptFields).order('started_at',{ascending:false}).limit(50),
    s.from(TABLE).select('id',{head:true,count:'exact'}).gte('started_at',new Date(Date.now()-31*86400000).toISOString()),
    s.from(TABLE).select(attemptFields).in('status',['reserved','started','unknown']).order('started_at',{ascending:false}).limit(1).maybeSingle()
  ]);
  if(c.error||h.error||!h.data||a.error||n.error||pending.error) return reply(503,'Facebook setup unavailable. Apply migrations 009 and 013 and refresh.');
  const handles=(h.data.rows||[]).map((x:any)=>({...x,page:handlePage(x)}));
  const [auto,history]=await Promise.all([
    s.rpc('get_facebook_auto_state_page_v1',{p_page:authPage,p_size:HANDLE_PAGE_SIZE,p_handle_ids:handles.map((x:any)=>x.id)}),
    s.rpc('get_facebook_page_status_v1',{p_page_urls:handles.map((x:any)=>x.page),p_handle_ids:handles.map((x:any)=>x.id)})
  ]);
  if(auto.error||!auto.data||history.error||!Array.isArray(history.data))return reply(503,'Facebook dashboard setup unavailable. Apply migrations 013 and 016 and refresh.');
  const byHandle=new Map(history.data.map((x:any)=>[x.handleId,x]));
  return NextResponse.json({verified:c.data?.status==='connected'&&!!c.data.secret_blob,handles:handles.map((x:any)=>({...x,history:byHandle.get(x.id)||null})),handleCount:h.data.matched,attempts:a.data||[],pendingAttempt:pending.data||null,reservedCents:(n.count||0)*10,auto:auto.data});
}

export async function POST(req:Request) {
  if(!req.headers.get('origin')||!sameOrigin(req)||!req.headers.get('content-type')?.startsWith('application/json')) return deny();
  const user=await requireAdmin(); if(!user) return deny();
  const b=await req.json().catch(()=>null);
  if(!b||!['start','poll','close','auto_consent','auto_schedule'].includes(b.action)) return reply(400,'Invalid action');
  const s=svc();
  if(b.action==='close'){
    if(b.confirmed!==true||typeof b.attemptId!=='string'||!UUID.test(b.attemptId)) return reply(400,'Confirm the attempt is no longer running in Apify.');
    const {data:closed,error}=await s.from(TABLE).update({status:'cancelled',finished_at:new Date().toISOString(),message:'Closed manually after checking Apify. Reservation retained.'})
      .eq('id',b.attemptId).in('status',['reserved','started','unknown']).lte('started_at',new Date(Date.now()-15*60000).toISOString()).select('id').maybeSingle();
    if(error||!closed) return reply(409,'Run cannot be closed yet. Wait 15 minutes and check Apify Runs.');
    return NextResponse.json({status:'cancelled',message:'Attempt closed. Reservation retained.'});
  }
  if(b.action==='auto_consent'){
    if(typeof b.handleId!=='string'||!UUID.test(b.handleId)||typeof b.allowed!=='boolean') return reply(400,'Select a Page and consent action.');
    let page:string|null=null, username:string|null=null, account_id:string|null=null;
    if(b.allowed){
      if(b.authorized!==true) return reply(400,'Confirm your permission for scheduled collection.');
      const {data:h,error}=await s.from('social_handles').select('id,name,username,account_id,platform,active').eq('id',b.handleId).maybeSingle();
      if(error||!h||!h.active||String(h.platform).toLowerCase()!=='facebook') return reply(409,'Select an active Facebook Page.');
      page=handlePage(h); username=h.username; account_id=h.account_id;
      if(!page||page!==b.page) return reply(409,'Page URL changed or invalid.');
    }
    const r=await s.rpc('set_facebook_auto_consent_v1',{p_handle_id:b.handleId,p_user_id:user.id,p_allowed:b.allowed,p_page_url:page,p_username:username,p_account_id:account_id});
    if(r.error) return reply(503,'Could not save Page authorization. Apply migration 009.');
    if(!['authorized','removed'].includes(r.data)) return reply(409,r.data==='duplicate_page'?'This Page is already authorized under another handle.':'Permission or Page changed. Refresh and try again.');
    return NextResponse.json({status:r.data,message:r.data==='authorized'?'Page authorized for manual and automatic collection.':'Page authorization removed. No further sync starts under this authorization. A previously started manual run may still finish.'});
  }
  if(b.action==='auto_schedule'){
    if(typeof b.enabled!=='boolean'||(b.enabled&&b.freePlan!==true)) return reply(400,'Confirm the Free plan and no paid billing before enabling.');
    const r=await s.rpc('set_facebook_auto_schedule_v1',{p_user_id:user.id,p_enabled:b.enabled,p_free_plan:b.enabled&&b.freePlan===true});
    if(r.error) return reply(503,'Could not update the schedule. Apply migration 009.');
    if(!['enabled','paused'].includes(r.data)){
      const messages:Record<string,string>={token_not_verified:'Save and test your Apify token first.',no_authorized_pages:'Authorize at least one active public Facebook Page.',confirm_free_plan:'Confirm the Free plan first.'};
      return reply(409,messages[r.data]||'Schedule not changed.');
    }
    return NextResponse.json({status:r.data,message:r.data==='enabled'?'Automatic sync enabled. Wait for the existing scheduled sync; no Actor started by this request.':'Automatic sync paused. An already reserved or running Actor may still finish.'});
  }
  const c=await facebookConfig(s);
  if(c.error||!c.data?.secret_blob) return reply(409,'Save the Apify token first.');
  const token=readFacebookToken(c.data.secret_blob);
  if(!token) return reply(409,'Apify token is invalid or cannot be decrypted.');
  if(b.action==='start'){
    if(c.data.status!=='connected') return reply(409,'Test the Apify token first.');
    if(b.authorized!==true||b.freePlan!==true) return reply(400,'Confirm collection authorization and free-plan status first.');
    if(typeof b.handleId!=='string'||!UUID.test(b.handleId)) return reply(400,'Select a Facebook Page.');
    const {data:h,error}=await s.from('social_handles').select('id,name,username,account_id,platform,active').eq('id',b.handleId).maybeSingle();
    if(error||!h||!h.active||String(h.platform).toLowerCase()!=='facebook') return reply(409,'Select an active Facebook Page from Handle Manager.');
    const page=handlePage(h);
    if(!page||page!==b.page) return reply(409,'Page URL changed or is invalid. Refresh and confirm again.');
    const id=randomUUID();
    const r=await s.rpc('reserve_facebook_attempt_v1',{p_id:id,p_handle_id:h.id,p_username:h.username,p_account_id:h.account_id,p_page_url:page,p_user_id:user.id});
    if(r.error) return reply(503,'Reservation failed. No Actor was started. Check database setup and migration 016.');
    if(r.data!=='reserved'){
      const messages:Record<string,string>={budget_reached:'Free-credit reservation limit reached. Wait for older reservations to expire.',cooldown:'Wait 15 minutes after the last attempt for this Page.',check_previous_run:'Resolve the previous attempt before starting another.',not_authorized:'Authorize this Page before syncing.',handle_changed:'Handle changed. Refresh and try again.',token_not_verified:'Test the saved token first.'};
      return reply(409,messages[r.data]||'Collection was not reserved.');
    }
    const result=await startReservedFacebookRun(s,token,id,page);
    return NextResponse.json(result.body,{status:result.http});
  }
  if(typeof b.attemptId!=='string'||!UUID.test(b.attemptId)) return reply(400,'Select a run.');
  const {data:a,error}=await s.from(TABLE).select('*').eq('id',b.attemptId).maybeSingle();
  if(error||!a||a.status!=='started'||!runIdValid(a.run_id)) return reply(409,'Run is no longer pending or cannot be checked.');
  const result=await pollFacebookRun(s,token,a);
  return NextResponse.json(result.body,{status:result.http});
}
