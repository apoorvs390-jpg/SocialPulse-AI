import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { visibleNav } from '../lib/nav';
import { parseYoutubeSyncRequest } from '../lib/youtube-sync-request';
import { syncYoutube } from '../lib/social-sync';
import { encrypt } from '../lib/crypto';
const id='aabbccdd-1234-4567-89ab-001122334455';
const channel={id,name:'UP Tak',username:null,account_id:'UCskG03x3CoEW9W7s2c3IgbA',last_sync:null};
const key='fake-unit-test-key';
const json=(x:unknown)=>Response.json(x);

function database({found=true,allowed=true,claimed=true}={}){
  process.env.CREDENTIAL_ENCRYPTION_KEY='unit-test-key-material-at-least-32-characters';
  const calls:{name:string;args:any}[]=[];
  const writes:{table:string;operation:string;payload:any;filters:any[]}[]=[];
  const lookups:any[]=[];
  const s={
    rpc:async(name:string,args:any)=>{
      calls.push({name,args});
      if(name==='claim_youtube_sync_v1')return {data:claimed?{status:'claimed',search_due:true,topic_cursor:0,handle_cursor:0}:{status:'busy'},error:null};
      if(name==='reserve_youtube_api_call_v1')return {data:{allowed,reason:'local_quota'},error:null};
      if(name==='pick_youtube_handle_v1')return {data:channel,error:null};
      return {data:null,error:null};
    },
    from:(table:string)=>{
      let operation='select',payload:any;const filters:any[]=[];
      function result(){
        if(operation!=='select'){
          writes.push({table,operation,payload,filters:[...filters]});
          if(table==='news_items'&&operation==='upsert')return {data:payload.map((r:any)=>({...r,id:'news-id'})),error:null};
          return {data:null,error:null};
        }
        if(table==='socialpulse_youtube_state_v1')return {data:{retention_enabled:true},error:null};
        if(table==='provider_configs')return {data:{enabled:true,sync_minutes:60,secret_blob:encrypt({key})},error:null};
        if(table==='topics')return {data:[{id:'topic',name_hi:'कृषि'}],error:null};
        if(table==='social_handles'){lookups.push([...filters]);return {data:found?channel:null,error:null};}
        return {data:[],error:null};
      }
      const q:any={select:()=>q,order:()=>q,lte:()=>q,or:()=>q,limit:()=>q,in:()=>q,
        eq:(k:string,v:any)=>{filters.push([k,v]);return q;},ilike:(k:string,v:any)=>{filters.push([k,v]);return q;},
        update:(v:any)=>{operation='update';payload=v;return q;},
        upsert:(v:any)=>{operation='upsert';payload=v;return q;},
        insert:(v:any)=>{operation='insert';payload=v;return q;},
        maybeSingle:async()=>result(),then:(resolve:any,reject:any)=>Promise.resolve(result()).then(resolve,reject)};
      return q;
    }
  };
  return {s,calls,writes,lookups};
}
test('YouTube Sync navigation and page stay restricted to admins',()=>{
  assert.ok(visibleNav(true).some(([,path])=>path==='/youtube-sync'));
  assert.ok(!visibleNav(false).some(([,path])=>path==='/youtube-sync'));
  assert.match(readFileSync(new URL('../app/(app)/youtube-sync/layout.tsx',import.meta.url),'utf8'),/await adminOnly\(\)/);
});
test('manual request accepts only a stored handle UUID; legacy rotation still works',()=>{
  assert.deepEqual(parseYoutubeSyncRequest('',null),{ok:true});
  assert.deepEqual(parseYoutubeSyncRequest(JSON.stringify({handleId:id}),'application/json'),{ok:true,handleId:id});
  for(const raw of ['null','[]','{','{"handleId":"youtube.com/@uptak"}','{"handleId":12}','{"handleId":null}',JSON.stringify({handleId:id,force:true})])assert.equal(parseYoutubeSyncRequest(raw,'application/json').ok,false);
  assert.equal(parseYoutubeSyncRequest(JSON.stringify({handleId:id}),'text/plain').ok,false);
});
test('selected sync imports only that channel, skips topic search and reserves each API call',async()=>{
  const {s,calls,writes,lookups}=database();
  const old=globalThis.fetch;
  const endpoints:string[]=[];
  globalThis.fetch=async(input:any)=>{
    const u=new URL(String(input));endpoints.push(u.pathname);
    if(u.pathname.endsWith('/channels')){
      assert.equal(u.searchParams.get('id'),channel.account_id);
      return json({items:[{snippet:{title:'UP Tak'},contentDetails:{relatedPlaylists:{uploads:'UUfixture'}}}]});
    }
    if(u.pathname.endsWith('/playlistItems'))return json({items:[
      {contentDetails:{videoId:'a1234567890',videoPublishedAt:new Date().toISOString()},snippet:{title:'कृषि समाचार',description:'कृषि खबर',videoOwnerChannelTitle:'UP Tak'}},
      {contentDetails:{videoId:'b1234567890',videoPublishedAt:new Date(Date.now()-86400000*2).toISOString()},snippet:{title:'कृषि पुरानी खबर'}},
      {contentDetails:{videoId:'c1234567890',videoPublishedAt:new Date().toISOString()},snippet:{title:'Unrelated item'}}
    ]});
    throw new Error('Unexpected request');
  };
  try{
    const r=await syncYoutube(s,{force:true,handleId:id});
    assert.equal(r.status,'complete');assert.equal(r.handle,'UP Tak');assert.equal(r.requests,2);
    assert.equal(r.examined,3);assert.equal(r.relevant,1);assert.equal(r.inserted,1);assert.equal(r.classified,1);
    assert.deepEqual(endpoints,['/youtube/v3/channels','/youtube/v3/playlistItems']);
    assert.deepEqual(lookups[0],[['id',id],['active',true],['platform','youtube']]);
    assert.ok(!calls.some(c=>c.name==='pick_youtube_handle_v1'));
    assert.equal(calls.filter(c=>c.name==='reserve_youtube_api_call_v1').length,2);
    assert.ok(calls.filter(c=>c.name==='reserve_youtube_api_call_v1').every(c=>c.args.p_kind==='other'));
    assert.ok(writes.some(w=>w.table==='socialpulse_youtube_handle_attempt_v1'&&w.payload.handle_id===id));
    assert.ok(writes.some(w=>w.table==='social_handles'&&w.payload.last_sync));
  }finally{globalThis.fetch=old;}
});
test('disabled/missing channel, busy lock and quota stop never make a public request',async()=>{
  const old=globalThis.fetch;let requests=0;globalThis.fetch=async()=>{requests++;throw new Error('unexpected');};
  try{
    for(const [opts,want] of [[{found:false},'handle_unavailable'],[{claimed:false},'busy'],[{allowed:false},'quota_limited']] as const){
      const {s}=database(opts);
      const r=await syncYoutube(s,{force:true,handleId:id});
      assert.equal(r.status,want);
    }
    assert.equal(requests,0);
  }finally{globalThis.fetch=old;}
});
test('ordinary rotation still performs due topic search and selects the next channel',async()=>{
  const {s,calls}=database();
  const old=globalThis.fetch;const endpoints:string[]=[];
  globalThis.fetch=async(input:any)=>{
    const path=new URL(String(input)).pathname;endpoints.push(path);
    return path.endsWith('/channels')?json({items:[{snippet:{title:'UP Tak'},contentDetails:{relatedPlaylists:{uploads:'UUfixture'}}}]}):json({items:[]});
  };
  try{
    const r=await syncYoutube(s,{force:true});
    assert.equal(r.status,'complete');assert.equal(r.handle,'UP Tak');assert.equal(r.requests,3);
    assert.deepEqual(endpoints,['/youtube/v3/search','/youtube/v3/channels','/youtube/v3/playlistItems']);
    assert.ok(calls.some(c=>c.name==='pick_youtube_handle_v1'));
  }finally{globalThis.fetch=old;}
});
