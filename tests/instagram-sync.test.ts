import test from 'node:test';
import assert from 'node:assert/strict';
import { syncInstagram } from '../lib/instagram-sync';
import { encrypt } from '../lib/crypto';

const account='17841400000000001',token='EA_fake_unit_test_token_1234567890';
const env='a-test-encryption-key-of-at-least-32-bytes';

function database(claimStatus='claimed', finishStatus='complete'){
  process.env.CREDENTIAL_ENCRYPTION_KEY=env;
  const calls:{name:string,args:any}[]=[];
  const sdk={
    rpc:async(name:string,args:any)=>{
      calls.push({name,args});
      if(name==='claim_instagram_sync_v1')return {data:{status:claimStatus,username:'example_media',configUpdatedAt:'2026-12-24T00:00:00Z'},error:null};
      if(name==='finish_instagram_sync_v1')return {data:{status:finishStatus,examined:args.p_examined,relevant:args.p_items.length,inserted:args.p_items.length,duplicates:0},error:null};
      return {data:null,error:null};
    },
    from:(table:string)=>{
      const q:any={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:{model:account,secret_blob:encrypt({token})},error:null})};
      if(table==='topics')q.eq=async()=>({data:[{id:'topic',name_hi:'कृषि'}],error:null});
      return q;
    }
  };
  return {sdk,calls};
}

test('worker never fetches when reservation is denied (paused, cooldown, cap or not authorized)',async()=>{
  const original=globalThis.fetch;
  let requests=0;globalThis.fetch=async()=>{requests++;throw new Error('unexpected');};
  try{
    for(const status of ['paused','cooldown','daily_limit','not_authorized','rate_limit_backoff']){
      const {sdk,calls}=database(status);
      assert.equal((await syncInstagram(sdk,'auto')).status,status);
      assert.equal(calls.length,1);
    }
    assert.equal(requests,0);
  }finally{globalThis.fetch=original;}
});
test('worker reserves, makes only one Meta read, then hands only relevant posts to atomic import',async()=>{
  const original=globalThis.fetch;
  const {sdk,calls}=database();let requests=0;
  globalThis.fetch=async()=>{requests++;return Response.json({id:account,business_discovery:{id:'17841400000000002',username:'example_media',media:{data:[
    {id:'17841400000000011',caption:'कृषि समाचार',timestamp:new Date().toISOString(),permalink:'https://www.instagram.com/p/a/'},
    {id:'17841400000000012',caption:'Unrelated',timestamp:new Date().toISOString(),permalink:'https://www.instagram.com/p/b/'}
  ]}}});};
  try{
    const result=await syncInstagram(sdk,'manual','handle','user');
    assert.equal(result.status,'complete');assert.equal(result.inserted,1);assert.equal(requests,1);
    assert.deepEqual(calls.map(x=>x.name),['claim_instagram_sync_v1','finish_instagram_sync_v1']);
    assert.equal(calls[1].args.p_items.length,1);
    assert.ok(!JSON.stringify(calls).includes(token));
  }finally{globalThis.fetch=original;}
});
test('worker records rejected tokens and rate limits without attempting import',async()=>{
  const original=globalThis.fetch;
  try{
    for(const [code,kind] of [[190,'token_invalid'],[4,'rate_limited']] as const){
      const {sdk,calls}=database();
      globalThis.fetch=async()=>Response.json({error:{code,message:token}},{status:400});
      assert.equal((await syncInstagram(sdk,'manual','handle','user')).status,'failed');
      assert.deepEqual(calls.map(x=>x.name),['claim_instagram_sync_v1','fail_instagram_sync_v1']);
      assert.equal(calls[1].args.p_kind,kind);assert.ok(!JSON.stringify(calls).includes(token));
    }
  }finally{globalThis.fetch=original;}
});
