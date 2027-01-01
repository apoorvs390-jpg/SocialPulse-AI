import { NextResponse } from 'next/server';
import { requireAdmin,sameOrigin,svc } from '@/lib/admin';
import { decrypt } from '@/lib/crypto';
import { HANDLE_PAGE_SIZE,pageNumber,searchText } from '@/lib/handle-pagination';
import { readWeirBalance,usernameOf } from '@/lib/weir';
import { syncWeir } from '@/lib/weir-sync';
export const dynamic='force-dynamic';
export const maxDuration=60;
export const runtime='nodejs';
const json=(b:any,status=200)=>NextResponse.json(b,{status});
const uuid=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);

export async function GET(req:Request){
  const user=await requireAdmin();if(!user)return json({error:'Admin only'},403);
  const s=svc(),q=new URL(req.url).searchParams;
  try{
    const [cfg,st,list,budget,attempts]=await Promise.all([
      s.from('provider_configs').select('last4,status,updated_at,daily_limit,monthly_limit').eq('provider','weir').maybeSingle(),
      s.from('socialpulse_weir_schedule_v1').select('enabled,enabled_by,config_updated_at,last_check_at,blocked_until').eq('id',1).single(),
      s.rpc('list_social_handles_v1',{p_platform:'x',p_active:null,p_search:searchText(q.get('q')),p_page:pageNumber(q.get('page')),p_size:HANDLE_PAGE_SIZE}),
      s.rpc('weir_credit_budget_v1'),
      s.from('socialpulse_weir_attempts_v1').select('username,mode,status,started_at,examined,relevant,inserted,duplicates,message,reserved_credits').eq('authorized_by',user.id).order('started_at',{ascending:false}).limit(15)
    ]);
    if([cfg,st,list,budget,attempts].some(x=>x.error)||!list.data||!st.data||!budget.data)return json({error:'X setup unavailable. Apply Supabase migration 015.'},503);
    const rows=list.data.rows||[],ids=rows.map((h:any)=>h.id);
    const consents=ids.length?await s.from('socialpulse_weir_consent_v1').select('handle_id,username,authorized_by,handle_username,handle_account_id').in('handle_id',ids):{data:[],error:null};
    if(consents.error)return json({error:'Cannot load X authorizations.'},500);
    let balance=null,balanceError=null;
    if(q.get('balance')==='1'&&cfg.data?.last4){
      const keyRow=await s.from('provider_configs').select('secret_blob').eq('provider','weir').eq('updated_at',cfg.data.updated_at).maybeSingle();
      try{if(keyRow.error||!keyRow.data?.secret_blob)throw new Error();balance=await readWeirBalance(decrypt(keyRow.data.secret_blob).key);}
      catch{balanceError='Could not check Weir free credits. Check the key and provider status.';}
    }
    const enabled=st.data.enabled&&st.data.enabled_by===user.id&&cfg.data?.status==='connected'&&st.data.config_updated_at===cfg.data?.updated_at;
    return json({configured:!!cfg.data?.last4,verified:cfg.data?.status==='connected',enabled,lastCheck:st.data.last_check_at,blockedUntil:st.data.blocked_until,
      ...budget.data,
      rows:rows.map((h:any)=>{const c=consents.data?.find((x:any)=>x.handle_id===h.id);return {id:h.id,name:h.name,username:usernameOf(h.username),active:h.active,last_sync:h.last_sync,last_error:h.last_error,
        authorized:!!c&&c.authorized_by===user.id&&c.handle_username===h.username&&c.handle_account_id===h.account_id&&h.active,
        hasConsent:!!c&&c.authorized_by===user.id,otherConsent:!!c&&c.authorized_by!==user.id};}),
      count:list.data.matched,attempts:attempts.data||[],balance,balanceError});
  }catch{return json({error:'Cannot load X sync status.'},500);}
}
export async function POST(req:Request){
  const user=await requireAdmin();if(!user||!sameOrigin(req))return json({error:'Admin only'},403);
  const b=await req.json().catch(()=>null);if(!b||typeof b.action!=='string')return json({error:'Invalid action.'},400);
  const s=svc();
  if(b.action==='capacity'){
    if(!Number.isInteger(b.dailyLimit)||b.dailyLimit<8||b.dailyLimit>200)return json({error:'Enter a daily limit between 8 and 200 credits.'},400);
    const {data,error}=await s.rpc('set_weir_daily_limit_v1',{p_user:user.id,p_limit:b.dailyLimit});
    if(error)return json({error:'Unable to save capacity. Apply migration 015.'},503);
    return json({status:data,message:data==='saved'?'Daily collection limit saved. Existing credits and authorization are unchanged.':undefined},data==='saved'?200:409);
  }
  if(b.action==='sync'&&uuid(b.handleId)){
    return json(await syncWeir(s,'manual',b.handleId,user.id));
  }
  if((b.action==='authorize'||b.action==='revoke')&&uuid(b.handleId)){
    let username=null,raw_username=null,raw_account=null;
    if(b.action==='authorize'){
      if(b.confirm!==true)return json({error:'Confirm this is permitted organizational news monitoring.'},400);
      const {data:h,error}=await s.from('social_handles').select('id,username,account_id,active,platform').eq('id',b.handleId).maybeSingle();
      if(error||!h?.active||!['x','twitter','twitter/x','x/twitter'].includes(String(h.platform).toLowerCase()))return json({error:'Choose an active X handle.'},400);
      username=usernameOf(h.username);
      if(!username)return json({error:'Enter the public X @username or profile URL in Handle Manager.'},400);
      raw_username=h.username;raw_account=h.account_id;
    }
    const {data,error}=await s.rpc('set_weir_consent_v1',{p_handle:b.handleId,p_user:user.id,p_allowed:b.action==='authorize',p_username:username,p_raw_username:raw_username,p_raw_account:raw_account});
    if(error)return json({error:'Unable to change authorization. Check migration 014.'},503);
    return json({status:data},['authorized','removed'].includes(data)?200:409);
  }
  if(b.action==='enable'||b.action==='pause'){
    if(b.action==='enable'&&b.confirm!==true)return json({error:'Confirm ongoing organizational news monitoring.'},400);
    const {data,error}=await s.rpc('set_weir_schedule_v1',{p_user:user.id,p_enabled:b.action==='enable'});
    if(error)return json({error:'Unable to change schedule. Check migration 014.'},503);
    return json({status:data},['enabled','paused'].includes(data)?200:409);
  }
  return json({error:'Invalid X sync action.'},400);
}
