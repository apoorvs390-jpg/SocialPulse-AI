import { createHash } from 'crypto';
import { decrypt } from './crypto';
import { validApifyToken } from './tests';
import { compileTopics, matchTopics } from './classify';
import { normalizePost, startRequest, runIdValid, POST_LIMIT, ACTOR_ID } from './facebook-collection';

export const TABLE = 'socialpulse_facebook_attempts_v1';
const PROVIDER = 'apify_facebook';
const result = (http: number, body: any) => ({http,body});
const failure = (http: number, error: string) => result(http,{status:'error',error});
export function credentialHash(blob:string){return createHash('sha256').update(blob,'utf8').digest('hex');}
export function readFacebookToken(blob:string):string|null{
  try {const t=decrypt(blob)?.token; return validApifyToken(t)?t:null;} catch {return null;}
}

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
export async function facebookConfig(s:any) {
  return s.from('provider_configs').select('status,secret_blob').eq('provider',PROVIDER).maybeSingle();
}

export async function startReservedFacebookRun(s:any,token:string,id:string,page:string){
    try{
      const request=startRequest(page);
      const run=await api(token,request.path,request.body);
      if(!runIdValid(run?.data?.id) || run?.data?.actId!==ACTOR_ID) throw new Error('Invalid run ID');
      const cap=run?.data?.options?.maxTotalChargeUsd;
      if(typeof cap==='number' && cap>0.10) throw new Error('Unexpected run cap');
      const {data:record,error:saveError}=await s.from(TABLE).update({status:'started',run_id:run.data.id}).eq('id',id).eq('status','reserved').select('id').maybeSingle();
      if(saveError||!record) throw new Error('Run record unavailable');
      return result(200,{status:'started',message:'Actor started. Check result after it finishes.'});
    }catch{
      // Never retry a possibly billed start; the reservation remains counted.
      await s.from(TABLE).update({status:'unknown',message:'Start outcome uncertain. Check Apify Runs before starting again.'}).eq('id',id).eq('status','reserved');
      return failure(502,'Actor start outcome uncertain. Check Apify Runs; do not retry immediately. The reservation remains counted.');
    }
}

export async function pollFacebookRun(s:any,token:string,a:any){
  if(a.status!=='started'||!runIdValid(a.run_id)) return failure(409,'Run cannot be checked.');
  try{
    const run=await api(token,'/v2/actor-runs/'+a.run_id);
    if(run?.data?.id!==a.run_id || run?.data?.actId!==ACTOR_ID) throw new Error('Run not verified');
    const status=run.data.status;
    if(['FAILED','ABORTED','TIMED-OUT'].includes(status)){
      const {error:e}=await s.from(TABLE).update({status:'failed',finished_at:new Date().toISOString(),message:'Actor '+status}).eq('id',a.id).eq('status','started');
      if(e) throw new Error('Status save failed');
      return result(200,{status:'failed',message:'Actor '+status+'. Reservation retained.'});
    }
    if(status!=='SUCCEEDED') return result(200,{status:'started',message:'Actor is not finished. Check again later.'});
    if(a.trigger_mode==='auto'){
      const allowed=await s.rpc('facebook_auto_import_allowed_v1',{p_id:a.id});
      if(allowed.error) throw new Error('Consent verification unavailable');
      if(allowed.data!==true){
        const finished=await s.rpc('finish_facebook_attempt_v1',{p_id:a.id,p_examined:0,p_items:[]});
        if(finished.error) throw new Error('Status save failed');
        return result(200,finished.data);
      }
    }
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
    return result(200,finished.data);
  }catch{
    return failure(502,'Could not check or import this run. It can be checked again without starting another Actor.');
  }
}
