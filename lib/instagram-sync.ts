import { randomUUID } from 'crypto';
import { decrypt } from '@/lib/crypto';
import { compileTopics, type Topic } from '@/lib/classify';
import { fetchInstagramPosts, selectInstagramPosts } from '@/lib/instagram-collection';
import { INSTAGRAM_PROVIDER } from '@/lib/instagram-discovery';

type Result = { status:string; message?:string; examined?:number; relevant?:number; inserted?:number; duplicates?:number };
const reasons:Record<string,string> = {
  paused:'Automatic Instagram sync is paused.', token_not_verified:'Save and test your Meta access token first.',
  reconfirm_required:'Credentials changed. Test manually and enable the schedule again.',
  rate_limit_backoff:'Meta rate-limit backoff is active.', busy:'An Instagram request is already in progress.',
  cooldown:'This Instagram account was checked recently. Wait 15 minutes after its last attempt; other authorized accounts can be checked.',
  daily_limit:'The configured shared collection limit has been reached. Check the next available time or review Collection capacity.',
  not_authorized:'Authorize this active Instagram professional account first.',
  no_due_handles:'No authorized account is due for an automatic check.',
  handle_changed:'The handle changed. Reload and authorize it again.', forbidden:'Configuration access required.'
};

export async function syncInstagram(s:any,mode:'manual'|'auto',handleId:string|null=null,userId:string|null=null):Promise<Result> {
  const id=randomUUID();
  const {data:claim,error}=await s.rpc('claim_instagram_sync_v1',{p_id:id,p_mode:mode,p_handle:handleId,p_user:userId});
  if(error) return {status:'setup_error',message:'Instagram setup unavailable. Apply migrations 010–013 and refresh.'};
  if(claim?.status!=='claimed') {
    const status=String(claim?.status||'not_claimed');
    return {status,message:status==='cooldown'&&mode==='auto'
      ? 'Automatic collection waits 15 minutes after the previous Instagram attempt.'
      : reasons[status]||'Instagram collection could not start.'};
  }
  async function fail(kind:string,message:string):Promise<Result>{
    try { await s.rpc('fail_instagram_sync_v1',{p_id:id,p_kind:kind,p_message:message}); } catch {}
    return {status:'failed',message};
  }
  try {
    const {data:cfg,error:cfgError}=await s.from('provider_configs').select('model,secret_blob')
      .eq('provider',INSTAGRAM_PROVIDER).eq('status','connected').eq('updated_at',claim.configUpdatedAt).maybeSingle();
    if(cfgError||!cfg?.secret_blob) return fail('failed','Configuration changed before the request. Test again.');
    let token:unknown;
    try{token=decrypt(cfg.secret_blob)?.token;}catch{return fail('token_invalid','Saved Meta token cannot be decrypted. Save and test it again.');}
    const {data:topics,error:topicsError}=await s.from('topics').select('id,name_hi,topic_keywords(keyword,is_excluded)').eq('is_active',true);
    if(topicsError) return fail('failed','Cannot load active news topics.');
    const compiled=compileTopics((topics||[]) as Topic[]);
    if(!compiled.some(t=>t.terms.length)) return fail('failed','No active news topic keywords. Nothing was collected.');
    const result=await fetchInstagramPosts(cfg.model,token,claim.username);
    if(result.ok===false) return fail(result.kind,result.message);
    const items=selectInstagramPosts(result.items,compiled);
    const {data:finished,error:finishError}=await s.rpc('finish_instagram_sync_v1',{p_id:id,p_examined:result.items.length,p_items:items});
    if(finishError||!finished) return fail('failed','Could not import news. Check the database setup.');
    if(finished.status!=='complete') return {status:finished.status,message:'Collection authorization, handle or configuration changed. No new posts were imported.'};
    return {...finished,message:'Completed: '+finished.examined+' examined, '+finished.relevant+' topic matches, '+finished.inserted+' saved, '+finished.duplicates+' duplicates skipped.'};
  } catch {
    return fail('failed','Instagram collection failed. No raw provider response was logged.');
  }
}
