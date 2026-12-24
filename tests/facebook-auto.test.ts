import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { syncFacebookAuto } from '../lib/facebook-auto';
import { startRequest } from '../lib/facebook-collection';

const page='https://www.facebook.com/newsalive';
function fixture({enabled=true,reason='ready',pending=null,reserved='reserved',badStart=false}:any={}){
  const calls:string[]=[];
  const s={
    rpc:async (name:string,args?:any)=>{
      calls.push(name);
      if(name==='get_facebook_auto_state_v1')return {data:{enabled,reason}};
      assert.equal(name,'reserve_facebook_auto_v1');
      assert.equal(args.p_credential_hash,'hash');
      return {data:{status:reserved,page}};
    },
    from:(name:string)=>{
      const q:any={select:()=>q,in:()=>q,order:()=>q,limit:()=>q,maybeSingle:async()=>({data:pending}),
        update:(data:any)=>{calls.push('record:'+data.last_status);return q;},eq:()=>q};
      return q;
    }
  };
  const deps={
    facebookConfig:async()=>({data:{status:'connected',secret_blob:'ciphertext'}}),
    credentialHash:()=> 'hash',
    readFacebookToken:()=> 'fake_token',
    startReservedFacebookRun:async(_s:any,_token:string,_id:string,url:string)=>{
      calls.push('start');assert.equal(url,page);
      return badStart?{http:502,body:{status:'error'}}:{http:200,body:{status:'started'}};
    },
    pollFacebookRun:async()=>{calls.push('poll');return {http:200,body:{status:'complete'}};}
  };
  return {s,deps,calls};
}
for(const [label,options,expected] of [
  ['disabled',{enabled:false},'paused'],
  ['expired',{reason:'confirmation_expired'},'confirmation_expired'],
  ['changed',{reason:'credential_changed'},'credential_changed'],
  ['manual pending',{pending:{status:'started',trigger_mode:'manual'}},'check_previous_run'],
  ['unknown',{pending:{status:'unknown',trigger_mode:'auto'}},'check_previous_run'],
  ['reserved pending',{pending:{status:'reserved',trigger_mode:'auto'}},'check_previous_run'],
  ['replacement token',{pending:{status:'started',trigger_mode:'auto',auto_credential_hash:'old'}},'check_previous_run'],
  ['budget reached',{reserved:'budget_reached'},'budget_reached'],
  ['daily wait',{reserved:'daily_wait'},'daily_wait'],
  ['no consent',{reserved:'no_authorized_pages'},'no_authorized_pages'],
] as const){
  test('blocks remote operations: '+label,async()=>{
    const f=fixture(options);
    assert.equal((await syncFacebookAuto(f.s,f.deps)).status,expected);
    assert(!f.calls.includes('start'));assert(!f.calls.includes('poll'));
  });
}
test('polls pending auto run only',async()=>{
  const f=fixture({pending:{status:'started',trigger_mode:'auto',auto_credential_hash:'hash'}});
  assert.equal((await syncFacebookAuto(f.s,f.deps)).status,'complete');
  assert(f.calls.includes('poll'));assert(!f.calls.includes('start'));assert(!f.calls.includes('reserve_facebook_auto_v1'));
});
test('one reserved run, no immediate poll',async()=>{
  const f=fixture();
  assert.equal((await syncFacebookAuto(f.s,f.deps)).status,'started');
  assert.equal(f.calls.filter(x=>x==='start').length,1);
  assert(!f.calls.includes('poll'));
});
test('uncertain start does not retry',async()=>{
  const f=fixture({badStart:true});
  assert.equal((await syncFacebookAuto(f.s,f.deps)).status,'check_previous_run');
  assert.equal(f.calls.filter(x=>x==='start').length,1);
});
test('SQL contract: shared lock, cap, cooldown, no browser-accessible scheduling',()=>{
  const sql=readFileSync(new URL('../supabase/migrations/009_facebook_automatic_sync.sql',import.meta.url),'utf8');
  assert.match(sql,/enabled boolean not null default false/);
  assert.match(sql,/pg_advisory_xact_lock\(172961,84\)/);
  assert.match(sql,/31 days'\)>=45/);
  assert.match(sql,/interval '24 hours'/);
  assert.match(sql,/public\.reserve_facebook_attempt_v1\(p_id/);
  assert.match(sql,/revoke all on function public\.reserve_facebook_auto_v1\(uuid,text\) from public,anon,authenticated/);
  assert.match(sql,/not public\.facebook_auto_import_allowed_v1\(p_id\)/);
  assert.match(startRequest(page).path,/maxTotalChargeUsd=0\.10/);
  assert.equal(startRequest(page).body.resultsLimit,5);
});

test('revoked automatic consent prevents dataset read',async()=>{
  const {pollFacebookRun}=await import('../lib/facebook-runner');
  const oldFetch=globalThis.fetch;
  let requests=0;
  const runId='testRun123456789';
  globalThis.fetch=async (input)=>{
    requests++;
    assert.equal(String(input),'https://api.apify.com/v2/actor-runs/'+runId);
    return Response.json({data:{id:runId,actId:'KoJrdxJCTtpon81KY',status:'SUCCEEDED'}});
  };
  try {
    const s={rpc:async(name:string,args:any)=>{
      if(name==='facebook_auto_import_allowed_v1')return {data:false};
      assert.equal(name,'finish_facebook_attempt_v1');
      assert.deepEqual(args.p_items,[]);
      return {data:{status:'cancelled'}};
    }};
    const r=await pollFacebookRun(s,'fake_token',{id:'attempt',status:'started',run_id:runId,trigger_mode:'auto'});
    assert.equal(r.body.status,'cancelled');assert.equal(requests,1);
  }finally{globalThis.fetch=oldFetch;}
});
