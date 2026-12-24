import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { requireAdmin, sameOrigin, svc } from '@/lib/admin';
import { decrypt } from '@/lib/crypto';
import { validApifyToken } from '@/lib/tests';
import { compileTopics, matchTopics } from '@/lib/classify';
import { handlePage, normalizePost, startRequest, runIdValid, POST_LIMIT, ACTOR_ID } from '@/lib/facebook-collection';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

const TABLE = 'socialpulse_facebook_attempts_v1';
const PROVIDER = 'apify_facebook';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reply = (status: number, error: string) => NextResponse.json({error},{status});
const deny = () => reply(403,'Configuration access required');

// Only fixed Apify paths, with validated run IDs. No redirects or remote error content.
async function api(token: string, path: string, body?: object) {
  const r = await fetch('https://api.apify.com'+path, {
    method: body ? 'POST' : 'GET', headers: {Authorization:'Bearer '+token, Accept:'application/json', ...(body ? {'Content-Type':'application/json'} : {})},
    redirect:'error', cache:'no-store', signal:AbortSignal.timeout(12000), body: body ? JSON.stringify(body) : undefined
  });
  if (!r.ok) throw new Error('Apify HTTP '+r.status);
  const reader=r.body?.getReader();
  if (!reader) throw new Error('Empty response');
  const chunks: Uint8Array[]=[]; let size=0;
  for (;;) {
    const {done,value}=await reader.read();
    if (done) break;
    size+=value.length;
    if(size>2_000_000) {await reader.cancel(); throw new Error('Response too large');}
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
async function config(s:any) {
  return s.from('provider_configs').select('status,secret_blob').eq('provider',PROVIDER).maybeSingle();
}

export async function GET() {
  if (!(await requireAdmin())) return deny();
  const s=svc();
  const [c,h,a,n]=await Promise.all([
    config(s),
    s.from('social_handles').select('id,name,username,account_id,active,last_sync').ilike('platform','facebook').order('name').limit(500),
    s.from(TABLE).select('id,handle_name,page_url,status,started_at,finished_at,run_id,examined,relevant,inserted,duplicates,message').order('started_at',{ascending:false}).limit(50),
    s.from(TABLE).select('id',{head:true,count:'exact'}).gte('started_at',new Date(Date.now()-31*86400000).toISOString())
  ]);
  if(c.error||h.error||a.error||n.error) return reply(503,'Facebook setup unavailable. Apply migration 008 and refresh.');
  return NextResponse.json({verified:c.data?.status==='connected'&&!!c.data.secret_blob,handles:(h.data||[]).map((x:any)=>({...x,page:handlePage(x)})),attempts:a.data||[],reservedCents:(n.count||0)*10});
}

export async function POST(req:Request) {
  if(!req.headers.get('origin')||!sameOrigin(req)||!req.headers.get('content-type')?.startsWith('application/json')) return deny();
  const user=await requireAdmin(); if(!user) return deny();
  const b=await req.json().catch(()=>null);
  if(!b||!['start','poll','close'].includes(b.action)) return reply(400,'Invalid action');
  const s=svc();
  if(b.action==='close'){
    if(b.confirmed!==true||typeof b.attemptId!=='string'||!UUID.test(b.attemptId)) return reply(400,'Confirm the attempt is no longer running in Apify.');
    const {data:closed,error}=await s.from(TABLE).update({status:'cancelled',finished_at:new Date().toISOString(),message:'Closed manually after checking Apify. Reservation retained.'})
      .eq('id',b.attemptId).in('status',['reserved','started','unknown']).lte('started_at',new Date(Date.now()-15*60000).toISOString()).select('id').maybeSingle();
    if(error||!closed) return reply(409,'Run cannot be closed yet. Wait 15 minutes and check Apify Runs.');
    return NextResponse.json({status:'cancelled',message:'Attempt closed. Reservation retained.'});
  }
  const c=await config(s);
  if(c.error||!c.data?.secret_blob) return reply(409,'Save the Apify token first.');
  let token:unknown;
  try{token=decrypt(c.data.secret_blob)?.token;}catch{return reply(409,'Apify token cannot be decrypted.');}
  if(!validApifyToken(token)) return reply(409,'Apify token is invalid.');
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
    if(r.error) return reply(503,'Reservation failed. No Actor was started. Check database setup.');
    if(r.data!=='reserved'){
      const messages:Record<string,string>={budget_reached:'Free-credit reservation limit reached. Wait for older reservations to expire.',cooldown:'Wait 15 minutes after the last attempt.',check_previous_run:'Resolve the previous attempt before starting another.',handle_changed:'Handle changed. Refresh and try again.',token_not_verified:'Test the saved token first.'};
      return reply(409,messages[r.data]||'Collection was not reserved.');
    }
    try{
      const request=startRequest(page);
      const run=await api(token,request.path,request.body);
      if(!runIdValid(run?.data?.id) || run?.data?.actId!==ACTOR_ID) throw new Error('Invalid run ID');
      const {data:record,error:saveError}=await s.from(TABLE).update({status:'started',run_id:run.data.id}).eq('id',id).eq('status','reserved').select('id').maybeSingle();
      if(saveError||!record) throw new Error('Run record unavailable');
      return NextResponse.json({status:'started',message:'Actor started. Check result after it finishes.'});
    }catch{
      // Never retry a possibly billed start; the reservation remains counted.
      await s.from(TABLE).update({status:'unknown',message:'Start outcome uncertain. Check Apify Runs before starting again.'}).eq('id',id).eq('status','reserved');
      return reply(502,'Actor start outcome uncertain. Check Apify Runs; do not retry immediately. The reservation remains counted.');
    }
  }
  if(typeof b.attemptId!=='string'||!UUID.test(b.attemptId)) return reply(400,'Select a run.');
  const {data:a,error}=await s.from(TABLE).select('*').eq('id',b.attemptId).maybeSingle();
  if(error||!a||a.status!=='started'||!runIdValid(a.run_id)) return reply(409,'Run is no longer pending or cannot be checked.');
  try{
    const run=await api(token,'/v2/actor-runs/'+a.run_id);
    if(run?.data?.id!==a.run_id || run?.data?.actId!==ACTOR_ID) throw new Error('Run not verified');
    const status=run.data.status;
    if(['FAILED','ABORTED','TIMED-OUT'].includes(status)){
      const {error:e}=await s.from(TABLE).update({status:'failed',finished_at:new Date().toISOString(),message:'Actor '+status}).eq('id',a.id).eq('status','started');
      if(e) throw new Error('Status save failed');
      return NextResponse.json({status:'failed',message:'Actor '+status+'. Reservation retained.'});
    }
    if(status!=='SUCCEEDED') return NextResponse.json({status:'started',message:'Actor is not finished. Check again later.'});
    const data=await api(token,'/v2/actor-runs/'+a.run_id+'/dataset/items?limit=5&clean=true&fields=inputUrl,postId,url,time,timestamp,text');
    if(!Array.isArray(data)) throw new Error('Invalid dataset');
    const {data:topics,error:topicsError}=await s.from('topics').select('id,name_hi,topic_keywords(keyword,is_excluded)').eq('is_active',true);
    if(topicsError) throw new Error('Topics unavailable');
    const compiled=compileTopics(topics||[]);
    const items: any[]=[]; const ids=new Set<string>();
    for(const raw of data.slice(0,POST_LIMIT)){
      const p=normalizePost(raw,a.page_url);
      if(!p||ids.has(p.postId)) continue;
      ids.add(p.postId);
      const matches=matchTopics(compiled,p.title+' '+p.body);
      if(matches.length) items.push({...p,matches});
    }
    const finished=await s.rpc('finish_facebook_attempt_v1',{p_id:a.id,p_examined:Math.min(data.length,POST_LIMIT),p_items:items});
    if(finished.error) throw new Error('News import failed');
    return NextResponse.json(finished.data);
  }catch{
    return reply(502,'Could not check or import this run. It can be checked again without starting another Actor.');
  }
}
