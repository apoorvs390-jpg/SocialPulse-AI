import { validInstagramId, validInstagramToken, INSTAGRAM_GRAPH_VERSION } from './instagram-discovery';
import { matchTopics, type Compiled } from './classify';

export const INSTAGRAM_POST_LIMIT = 10;
const DAY = 86400000;
const reserved = new Set(['p','reel','reels','tv','stories','explore','accounts','direct','about','legal','developer','challenge','web','api']);
const usernamePattern = /^[a-z0-9._]{1,30}$/;

export function instagramUsername(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 500) return null;
  let value = raw.trim();
  if (/^(?:www\.)?instagram\.com\//i.test(value)) value = 'https://' + value;
  if (/^https?:\/\//i.test(value)) {
    try {
      const u = new URL(value);
      if (u.protocol !== 'https:' || !['www.instagram.com','instagram.com'].includes(u.hostname.toLowerCase()) ||
          u.username || u.password || u.port || u.hash) return null;
      const path = u.pathname.replace(/\/$/,'').slice(1);
      if (path.includes('/')) return null;
      value = path;
    } catch { return null; }
  } else value = value.replace(/^@/,'');
  value = value.toLowerCase();
  return usernamePattern.test(value) && /[a-z0-9]/.test(value) && !reserved.has(value) && !value.includes('..') && !value.startsWith('.') && !value.endsWith('.') ? value : null;
}

export function handleInstagram(h: {username?: string|null; account_id?: string|null}) {
  // Numeric account IDs alone do not identify a Business Discovery username.
  if (h.username?.trim()) return instagramUsername(h.username);
  const v = h.account_id?.trim() || '';
  return v && !/^\d+$/.test(v) ? instagramUsername(v) : null;
}

export function instagramPostUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || !['www.instagram.com','instagram.com'].includes(u.hostname.toLowerCase()) ||
        u.username || u.password || u.port) return null;
    const path = u.pathname.replace(/\/$/,'');
    if (!/^\/(p|reel|tv)\/[A-Za-z0-9_-]{1,80}$/.test(path)) return null;
    return 'https://www.instagram.com' + path + '/';
  } catch { return null; }
}

export function selectInstagramPosts(items: unknown[], compiled: Compiled[], now = Date.now()) {
  const result = new Map<string, {
    mediaId:string;url:string;title:string;body:string;published_at:string;matches:ReturnType<typeof matchTopics>
  }>();
  for (const item of items.slice(0, INSTAGRAM_POST_LIMIT) as any[]) {
    if (!validInstagramId(item?.id)) continue;
    const url = instagramPostUrl(item.permalink);
    const date = typeof item.timestamp === 'string' ? Date.parse(item.timestamp) : NaN;
    if (!url || !Number.isFinite(date) || date < now-DAY || date > now+300000) continue;
    const body = typeof item.caption === 'string' ? item.caption.replace(/\u0000/g,'').trim().slice(0,2200) : '';
    if (!body) continue;
    const matches = matchTopics(compiled, body);
    if (!matches.length) continue;
    const title = (body.split(/\r?\n/).find((line:string)=>line.trim()) || body).trim().slice(0,180);
    result.set(item.id, {mediaId:item.id,url,title,body,published_at:new Date(date).toISOString(),matches});
  }
  const seen = new Set<string>();
  return [...result.values()].filter(x=>{ if(seen.has(x.url)) return false; seen.add(x.url); return true; });
}

export type InstagramFailure = 'token_invalid' | 'rate_limited' | 'failed';
export type InstagramFetchResult = { ok: true; items: unknown[] } | { ok:false; kind:InstagramFailure; message:string };

export async function fetchInstagramPosts(account:unknown,token:unknown,username:unknown,request:typeof fetch=fetch):Promise<InstagramFetchResult> {
  const bad = (kind:InstagramFailure,message:string):InstagramFetchResult => ({ok:false,kind,message});
  if(!validInstagramId(account)||!validInstagramToken(token)) return bad('token_invalid','Invalid saved Instagram account ID or Meta token.');
  if(typeof username!=='string'||instagramUsername(username)!==username) return bad('failed','Invalid Instagram professional username.');
  const url=new URL('https://graph.facebook.com/'+INSTAGRAM_GRAPH_VERSION+'/'+account);
  url.searchParams.set('fields','business_discovery.username('+username+'){id,username,media.limit('+INSTAGRAM_POST_LIMIT+'){id,caption,timestamp,permalink}}');
  try {
    const response=await request(url.toString(),{method:'GET',headers:{Authorization:'Bearer '+token,Accept:'application/json'},
      cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
    const body=await response.json().catch(()=>null), code=body?.error?.code;
    if(response.status===429||[4,17,32,613,80002].includes(code)) return bad('rate_limited','Meta rate limit reached. Collection waits one hour.');
    if(response.status===401||code===190) return bad('token_invalid','Meta token expired or was rejected. Renew and test the token.');
    if(response.status===403||[10,200].includes(code)) return bad('failed','Meta denied access to this account. Confirm it is eligible and the app has access.');
    if(!response.ok||body?.error) {
      const suffix=Number.isInteger(code)&&code>=0&&code<=999999?' (Meta code '+code+')':'';
      return bad('failed','Meta Business Discovery returned HTTP '+response.status+suffix+'. Check the professional username and access.');
    }
    const accountData=body?.business_discovery;
    if(body?.id!==account||!validInstagramId(accountData?.id)||typeof accountData?.username!=='string'||
      accountData.username.toLowerCase()!==username||!Array.isArray(accountData?.media?.data)) {
      return bad('failed','Meta returned an unexpected or incomplete Business Discovery response.');
    }
    return {ok:true,items:accountData.media.data.slice(0,INSTAGRAM_POST_LIMIT)};
  } catch {
    return bad('failed','Meta request failed or timed out. No response was imported.');
  }
}
