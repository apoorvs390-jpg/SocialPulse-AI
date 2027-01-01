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

test('confirmed provider charge settles the reserved credits before database import',async()=>{
  const old=fetch;
  try{
    globalThis.fetch=async(u:any)=>String(u).endsWith('/usage')?data(free):data([],'3');
    const a=mocked();
    assert.equal((await syncWeir(a.s,'manual','handle','user')).status,'complete');
    const settle=a.calls.findIndex(([n])=>n==='settle_weir_attempt_v1');
    const finish=a.calls.findIndex(([n])=>n==='finish_weir_sync_v1');
    assert.ok(settle>0&&settle<finish);
    assert.equal(a.calls[settle][1].p_credits,3);
  }finally{globalThis.fetch=old;}
});
test('preflight refusal releases the local reservation without sending a timeline request',async()=>{
  const old=fetch;let requests=0;
  try{
    globalThis.fetch=async(u:any)=>{requests++;assert.ok(String(u).endsWith('/usage'));return data({...free,available:0});};
    const a=mocked();
    assert.equal((await syncWeir(a.s,'manual')).status,'free_balance_low');
    assert.equal(requests,1);
    const settle=a.calls.find(([n])=>n==='settle_weir_attempt_v1');
    assert.equal(settle?.[1].p_credits,0);
  }finally{globalThis.fetch=old;}
});
test('unknown charge or failed timeline retains its full local reservation',async()=>{
  const old=fetch;
  try{
    for(const response of [()=>data([],'9'),()=>data([]),()=>new Response(null,{status:503})]){
      globalThis.fetch=async(u:any)=>String(u).endsWith('/usage')?data(free):response();
      const a=mocked();
      assert.notEqual((await syncWeir(a.s,'manual')).status,'complete');
      assert.ok(!a.calls.some(([n])=>n==='settle_weir_attempt_v1'));
      assert.ok(a.calls.some(([n])=>n==='fail_weir_sync_v1'));
    }
  }finally{globalThis.fetch=old;}
});
test('daily and monthly budget refusals and automatic pacing never send provider requests',async()=>{
  const old=fetch;let requests=0;
  try{
    globalThis.fetch=async()=>{requests++;throw new Error('unexpected request');};
    for(const code of ['daily_limit','monthly_limit','auto_paced','cooldown','not_authorized']){
      const a=mocked(code);
      assert.equal((await syncWeir(a.s,'auto')).status,code);
      assert.ok(!a.calls.some(([n])=>n==='settle_weir_attempt_v1'));
    }
    assert.equal(requests,0);
  }finally{globalThis.fetch=old;}
});
test('capacity migration keeps legacy reservations, enforces caps under lock and paces an oldest-first queue',()=>{
 const sql=readFileSync(new URL('../supabase/migrations/015_weir_collection_capacity.sql',import.meta.url),'utf8');
 assert.match(sql,/reserved_credits smallint not null default 8/);
 assert.match(sql,/sum\(a\.reserved_credits\)/);
 assert.match(sql,/least\(200,coalesce\(daily_limit,60\)\)/);
 assert.match(sql,/least\(1800,coalesce\(monthly_limit,1800\)\)/);
 assert.match(sql,/p_limit<8 or p_limit>200/);
 assert.match(sql,/reserved_credits=8/);
 assert.match(sql,/where id=p_id and status='started'/);
 assert.match(sql,/pg_catalog\.pg_advisory_xact_lock\(172961,93\)/);
 assert.match(sql,/v_days_left/);
 assert.match(sql,/order by recent\.last_attempt nulls first,sh\.id/);
 assert.match(sql,/interval '24 hours'/);
 assert.match(sql,/interval '15 minutes'/);
 assert.match(sql,/from public,anon,authenticated/);
 assert.match(sql,/to service_role/);
 const limit=sql.slice(sql.indexOf('create or replace function public.set_weir_daily_limit_v1'),sql.indexOf('create or replace function public.settle_weir_attempt_v1'));
 assert.match(limit,/update public\.provider_configs set daily_limit=p_limit where provider='weir'/);
 assert.doesNotMatch(limit,/set[^;]*updated_at\s*=/);
});
