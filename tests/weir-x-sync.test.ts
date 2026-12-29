import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileTopics} from '../lib/classify';
import {visibleNav} from '../lib/nav';
import {assertFreeBalance,fetchWeirPosts,readWeirBalance,selectWeirPosts,usernameOf} from '../lib/weir';
import {syncWeir} from '../lib/weir-sync';
import {encrypt} from '../lib/crypto';

const key='weir_live_test_fake_key_1234';
const now=Date.now();
const free={freeGrant:{granted:2000,remaining:1984,resetsAt:new Date(now+86400000).toISOString()},available:1984,balance:1984,tier:'free',spendingPaused:false};
const data=(ok:any,charged?:string)=>Response.json({data:ok},{headers:charged===undefined?{}:{'X-Credits-Charged':charged}});
test('admin-only X navigation and URL normalization',()=>{
  assert.ok(visibleNav(true).some(([,url])=>url==='/x-sync'));assert.ok(!visibleNav(false).some(([,url])=>url==='/x-sync'));
  assert.equal(usernameOf('@UP_Tak'),'up_tak');assert.equal(usernameOf('https://x.com/News_Test?foo=a'),'news_test');
  for(const v of ['https://evil.example/news','https://x.com/news/status/1','@123456','@home','abc/def'])assert.equal(usernameOf(v),null);
});
test('free balance check is fixed origin and rejects mixed balances or insufficient free credits',async()=>{
 const old=fetch;
 try{
  for(const [body,ok] of [[free,true],[{...free,balance:2000},false],[{...free,tier:'t1'},false],[{...free,available:7},false],[{...free,spendingPaused:true},false],[{...free,freeGrant:null},false]] as const){
    globalThis.fetch=async(url:any,opts:any)=>{assert.equal(url,'https://api.weirapp.io/v1/usage');assert.equal(opts.headers.Authorization,'Bearer '+key);assert.equal(opts.redirect,'error');return data(body);};
    const b=await readWeirBalance(key);
    if(ok)assert.doesNotThrow(()=>assertFreeBalance(b));else assert.throws(()=>assertFreeBalance(b));
  }
 }finally{globalThis.fetch=old;}
});
test('single timeline request reserves at most five posts; provider busy and pricing anomalies fail closed',async()=>{
 const old=fetch;
 try{
  globalThis.fetch=async(url:any)=>{assert.equal(url,'https://api.weirapp.io/v1/x/users/news/posts?limit=5');return data([], '3');};
  assert.equal((await fetchWeirPosts(key,'news')).charged,3);
  globalThis.fetch=async()=>data([], '9');await assert.rejects(()=>fetchWeirPosts(key,'news'),/Unexpected Weir/);
  globalThis.fetch=async()=>new Response(null,{status:503});await assert.rejects(()=>fetchWeirPosts(key,'news'),/busy/);
 }finally{globalThis.fetch=old;}
});
test('fresh matching organizational posts only; no reposts, replies or duplicates',()=>{
 const t=compileTopics([{id:'topic',name_hi:'कृषि'}]),post={id:'1001',text:'कृषि समाचार',createdAt:new Date(now).toISOString(),author:{username:'news'}};
 const result=selectWeirPosts([post,{...post},{...post,id:'1002',author:{username:'other'}},{...post,id:'1003',createdAt:new Date(now-2*86400000).toISOString()},{...post,id:'1004',inReplyToId:'1'}],t,'news',now);
 assert.equal(result.length,1);assert.equal(result[0].url,'https://x.com/news/status/1001');assert.equal(result[0].matches[0].topic_id,'topic');
});
function mocked(claimStatus='claimed'){
 process.env.CREDENTIAL_ENCRYPTION_KEY='test-secret-at-least-thirty-two-characters';
 const calls:any[]=[];
 const s={rpc:async(name:string,args:any)=>{calls.push([name,args]);if(name==='claim_weir_sync_v1')return {data:{status:claimStatus,username:'news',configUpdatedAt:'old'},error:null};if(name==='finish_weir_sync_v1')return {data:{status:'complete',examined:1,relevant:1,inserted:1,duplicates:0},error:null};return {data:null,error:null};},
 from:(table:string)=>{const q:any={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:{secret_blob:encrypt({key})},error:null}),then:(resolve:any)=>Promise.resolve({data:[{id:'topic',name_hi:'कृषि'}],error:null}).then(resolve),insert:async()=>({error:null})};return q;}};
 return {s,calls};
}
test('worker honors DB claim and free balance before any paid timeline request',async()=>{
 const old=fetch;let count=0;
 try{
  globalThis.fetch=async()=>{count++;return data({...free,available:0});};
  const a=mocked('daily_limit');assert.equal((await syncWeir(a.s,'manual')).status,'daily_limit');assert.equal(count,0);
  const b=mocked();assert.equal((await syncWeir(b.s,'manual')).status,'free_balance_low');assert.equal(count,1);
  assert.ok(b.calls.some(([n])=>n==='fail_weir_sync_v1'));assert.ok(!b.calls.some(([n])=>n==='finish_weir_sync_v1'));
 }finally{globalThis.fetch=old;}
});
test('worker only saves filtered results after successful preflight and reports real charge',async()=>{
 const old=fetch;const endpoints:string[]=[];
 try{
  globalThis.fetch=async(u:any)=>{endpoints.push(String(u));return String(u).endsWith('/usage')?data(free):data([{id:'1001',text:'कृषि समाचार',createdAt:new Date().toISOString(),author:{username:'news'}}],'4');};
  const a=mocked();const result=await syncWeir(a.s,'manual','handle','user');
  assert.equal(result.status,'complete');assert.equal(result.charged,4);assert.equal(endpoints.length,2);
  const f=a.calls.find(([n])=>n==='finish_weir_sync_v1');assert.equal(f[1].p_items.length,1);
 }finally{globalThis.fetch=old;}
});
test('migration has private RLS, locked credit reservations and service-only RPCs',()=>{
 const s=readFileSync(new URL('../supabase/migrations/014_weir_x_news_sync.sql',import.meta.url),'utf8');
 assert.match(s,/as restrictive for all to authenticated/);assert.match(s,/pg_advisory_xact_lock/);
 assert.match(s,/count\(\*\)\*8/);assert.match(s,/least\(1800/);assert.match(s,/from public,anon,authenticated/);
 assert.match(s,/interval '30 days'/);
});
