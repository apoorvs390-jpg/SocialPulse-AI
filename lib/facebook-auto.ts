import { randomUUID } from 'crypto';
import { TABLE, facebookConfig, credentialHash, readFacebookToken, startReservedFacebookRun, pollFacebookRun } from './facebook-runner';

const SCHEDULE = 'socialpulse_facebook_schedule_v1';
const defaults = {facebookConfig,credentialHash,readFacebookToken,startReservedFacebookRun,pollFacebookRun};

// Called only after the existing cron signature and one-use nonce pass.
// One operation per tick: either poll an automatic run, or reserve and start one.
export async function syncFacebookAuto(s:any, deps=defaults):Promise<{status:string}> {
  let enabled=false;
  async function record(status:string){
    if(enabled) await s.from(SCHEDULE).update({last_checked_at:new Date().toISOString(),last_status:status}).eq('id',1).eq('enabled',true);
    return {status};
  }
  try {
    const state=await s.rpc('get_facebook_auto_state_v1');
    if(state.error||!state.data) return {status:'setup_required'};
    if(!state.data.enabled) return {status:'paused'};
    enabled=true;
    if(state.data.reason!=='ready') return await record(state.data.reason || 'unavailable');
    const c=await deps.facebookConfig(s);
    if(c.error||c.data?.status!=='connected'||!c.data.secret_blob) return await record('credential_changed');
    const token=deps.readFacebookToken(c.data.secret_blob);
    if(!token) return await record('credential_changed');
    const hash=deps.credentialHash(c.data.secret_blob);
    const pending=await s.from(TABLE).select('*').in('status',['reserved','started','unknown']).order('started_at',{ascending:false}).limit(1).maybeSingle();
    if(pending.error) return await record('database_error');
    if(pending.data){
      if(pending.data.trigger_mode!=='auto'||pending.data.status!=='started') return await record('check_previous_run');
      // Never use a replacement credential to read an old automatic run.
      if(pending.data.auto_credential_hash!==hash) return await record('check_previous_run');
      const checked=await deps.pollFacebookRun(s,token,pending.data);
      return await record(checked.http===200?checked.body.status:'poll_error');
    }
    const id=randomUUID();
    const r=await s.rpc('reserve_facebook_auto_v1',{p_id:id,p_credential_hash:hash});
    if(r.error||!r.data) return await record('reservation_error');
    if(r.data.status!=='reserved') return await record(r.data.status || 'reservation_error');
    const started=await deps.startReservedFacebookRun(s,token,id,r.data.page);
    return await record(started.http===200?started.body.status:'check_previous_run');
  }catch{
    // Never retry a start after an uncertain result. The ledger blocks new starts.
    try{return await record('error');}catch{return {status:'error'};}
  }
}
