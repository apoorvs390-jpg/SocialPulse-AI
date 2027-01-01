// Fixed, documented API origin. Never send the saved key to a configurable URL.
import { matchTopics, type Compiled } from '@/lib/classify';
const API='https://api.weirapp.io/v1';
export const WEIR_PROVIDER='weir';
export const WEIR_PAGE=5;
export const WEIR_RESERVE=8; // first timeline page: 1 call + 2 profile + up to 5 posts
export const WEIR_DAILY=200;
export const WEIR_DAILY_DEFAULT=60;
export const WEIR_MONTHLY=1800;
export type Balance={available:number;freeRemaining:number;granted:number;resetsAt:string;freeOnly:boolean;paused:boolean};
export class WeirError extends Error{
  kind:string;
  constructor(kind:string,message:string){super(message);this.kind=kind;}
}
export function usernameOf(raw:unknown):string|null{
  if(typeof raw!=='string')return null;
  let name=raw.trim();
  if(/^https?:\/\//i.test(name)){
    try{const u=new URL(name);if(!['x.com','www.x.com','twitter.com','www.twitter.com','mobile.twitter.com'].includes(u.hostname.toLowerCase()))return null;
      if(u.username||u.password||u.port)return null;
      const parts=u.pathname.split('/').filter(Boolean);if(parts.length!==1)return null;name=parts[0];
    }catch{return null;}
  }
  name=name.replace(/^@/,'').toLowerCase();
  return /^[a-z0-9_]{1,15}$/.test(name)&&!/^\d+$/.test(name)&&!['home','search','explore','notifications','messages','settings','i','compose','login','intent'].includes(name)?name:null;
}
export function validWeirKey(k:unknown):k is string{return typeof k==='string'&&k.length>=16&&k.length<=512&&/^[A-Za-z0-9_-]+$/.test(k);}
const whole=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
async function request(path:string,key:unknown){
  if(!validWeirKey(key))throw new WeirError('key_invalid','Save a valid Weir API key first.');
  let r:Response;
  try{r=await fetch(API+path,{headers:{Authorization:'Bearer '+key,Accept:'application/json'},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000)});}
  catch{throw new WeirError('rate_limited','Weir did not respond in time. Collection will wait before retrying.');}
  if(r.status===401||r.status===403)throw new WeirError('key_invalid','Weir rejected the key or its permissions. Verify the saved key.');
  if(r.status===402)throw new WeirError('free_balance_low','Weir reports insufficient credits. Wait for the free reset.');
  if(r.status===429||r.status===503||r.status>=500)throw new WeirError('rate_limited','Weir or X is busy. Collection is temporarily paused.');
  if(r.status===404)throw new WeirError('failed','This public X account is unavailable or protected.');
  if(!r.ok)throw new WeirError('failed','Weir returned HTTP '+r.status+'.');
  let json:any;
  try{json=await r.json();}catch{throw new WeirError('failed','Weir returned an unexpected response.');}
  return {json,charged:r.headers.get('x-credits-charged')};
}
export async function readWeirBalance(key:unknown):Promise<Balance>{
  const {json}=await request('/usage',key);
  const b=json?.data,g=b?.freeGrant;
  if(!b||!whole(b.balance)||!whole(b.available)||b.available>b.balance||typeof b.spendingPaused!=='boolean'||typeof b.tier!=='string')
    throw new WeirError('failed','Cannot verify Weir free credit balance.');
  const hasGrant=!!g&&whole(g.remaining)&&whole(g.granted)&&g.remaining<=g.granted&&Number.isFinite(Date.parse(g.resetsAt))&&Date.parse(g.resetsAt)>Date.now();
  return {available:b.available,freeRemaining:hasGrant?g.remaining:0,granted:hasGrant?g.granted:0,resetsAt:hasGrant?g.resetsAt:'',
    freeOnly:hasGrant&&b.tier==='free'&&b.balance===g.remaining,paused:b.spendingPaused};
}
export function assertFreeBalance(b:Balance){
  // Newly purchased credits can be spent before free credits by Weir. Fail closed on any mixed/paid balance.
  if(!b.freeOnly||b.paused||b.freeRemaining<WEIR_RESERVE||b.available<WEIR_RESERVE)
    throw new WeirError('free_balance_low','Free-only collection requires an unmixed free balance of at least 8 available credits. No paid credits will be used intentionally.');
}
export async function fetchWeirPosts(key:unknown,username:string){
  if(usernameOf(username)!==username)throw new WeirError('failed','Invalid X username.');
  const {json,charged}=await request('/x/users/'+encodeURIComponent(username)+'/posts?limit='+WEIR_PAGE,key);
  if(!Array.isArray(json?.data)||json.data.length>WEIR_PAGE||charged===null||!/^\d+$/.test(charged)||Number(charged)>WEIR_RESERVE)
    throw new WeirError('rate_limited','Unexpected Weir response or credit charge. Collection paused for review.');
  return {items:json.data as unknown[],charged:Number(charged)};
}
export function selectWeirPosts(items:unknown[],compiled:Compiled[],username:string,now=Date.now()){
  const seen=new Set<string>();const out=[];
  for(const x of items.slice(0,WEIR_PAGE)){
    const p=x as any;
    if(!p||typeof p.id!=='string'||!(/^[1-9][0-9]{0,24}$/).test(p.id)||seen.has(p.id)||usernameOf(p.author?.username)!==username||p.inReplyToId||typeof p.text!=='string')continue;
    const ms=Date.parse(p.createdAt);
    if(!Number.isFinite(ms)||ms<now-86400000||ms>now+300000)continue;
    const text=p.text.replace(/\s+/gu,' ').trim();
    // Store only a short excerpt and link to the original; no profiles or metrics.
    const body=Array.from(text).slice(0,280).join('');
    const matches=matchTopics(compiled,body);
    if(!body||!matches.length)continue;
    seen.add(p.id);out.push({mediaId:p.id,url:'https://x.com/'+username+'/status/'+p.id,
      title:Array.from(body).slice(0,180).join(''),body,published_at:new Date(ms).toISOString(),matches});
  }
  return out;
}
