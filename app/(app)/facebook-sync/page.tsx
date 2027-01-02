'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {lastPage} from '@/lib/handle-pagination';
import {isPageAuthorized,pageSyncBlock,FACEBOOK_COOLDOWN_MS,FACEBOOK_WINDOW_CAP_CENTS,FACEBOOK_RUN_CAP_CENTS} from '@/lib/facebook-dashboard';

type PageHistory = {page:string;lastAttemptAt:string|null;lastStatus:string|null;lastMessage:string|null;lastSuccessAt:string|null};
type Handle = { id:string;name:string;page:string|null;active:boolean;history:PageHistory|null };
type Attempt = { id:string;handle_name:string;page_url:string;status:string;trigger_mode:'manual'|'auto';started_at:string;finished_at:string|null;examined:number;relevant:number;inserted:number;duplicates:number;message:string|null };
type Consent = {handleId:string;page:string;authorizedAt:string;valid:boolean};
type Auto = {enabled:boolean;reason:string;confirmedUntil:string|null;lastCheckedAt:string|null;lastStatus:string|null;consents:Consent[];selectedConsents:Consent[];consentCount:number;validCount:number};
type Status = {verified:boolean;handles:Handle[];handleCount:number;attempts:Attempt[];pendingAttempt:Attempt|null;reservedCents:number;auto:Auto};
type Confirmation = {kind:'authorize'|'sync';id:string;page:string};
const endpoint='/api/facebook-sync';
const autoLabels:Record<string,string>={paused:'Paused',ready:'Ready',confirmation_expired:'Free-plan confirmation expired',credential_changed:'Token changed or unverified',awaiting_cron:'Awaiting scheduled sync',daily_wait:'Waiting for the next daily slot',cooldown:'Waiting for a collection interval',budget_reached:'Reservation limit reached',check_previous_run:'Resolve previous run',no_authorized_pages:'No authorized active Pages',not_authorized:'Page not authorized',started:'Actor started',complete:'Import completed',cancelled:'Import cancelled',failed:'Actor failed',poll_error:'Could not check run',reservation_error:'Reservation failed',database_error:'Database unavailable',setup_required:'Setup required',error:'Sync error'};
const autoLabel=(s:string|null)=>s?(autoLabels[s]||s.replace(/_/g,' ')):'Not checked yet';
const money=(cents:number)=>'$'+(cents/100).toFixed(2);
const date=(s:string|null|undefined)=>s?new Date(s).toLocaleString():'Not yet';
const line={borderTop:'1px solid #e2e8f0'};
const checkStyle={width:16,height:16,flexShrink:0};
const checkRow={display:'flex',alignItems:'flex-start',gap:9,margin:'12px 0'} as const;

export default function FacebookSync(){
  const [data,setData]=useState<Status|null>(null);
  const [busy,setBusy]=useState(false),[loading,setLoading]=useState(true);
  const [notice,setNotice]=useState<{text:string;error:boolean}|null>(null);
  const [loadError,setLoadError]=useState('');
  const [page,setPage]=useState(0),[authPage,setAuthPage]=useState(0);
  const [search,setSearch]=useState(''),[query,setQuery]=useState('');
  const [confirmation,setConfirmation]=useState<Confirmation|null>(null);
  const [permission,setPermission]=useState(false),[freePlan,setFreePlan]=useState(false);
  const [autoFreePlan,setAutoFreePlan]=useState(false);
  const [closeConfirmed,setCloseConfirmed]=useState(false);
  const [now,setNow]=useState(Date.now);
  const lock=useRef(false),version=useRef(0);
  const disabled=busy||loading;
  function clearConfirmation(){setConfirmation(null);setPermission(false);setFreePlan(false);}
  const load=useCallback(async()=>{
    const request=++version.current;
    setLoading(true);
    try{
      const params=new URLSearchParams({q:query,page:String(page),authPage:String(authPage)});
      const response=await fetch(endpoint+'?'+params,{cache:'no-store'});
      const j=await response.json();
      if(request!==version.current)return;
      if(!response.ok)throw new Error(j.error||'Could not load status');
      setData(j);setLoadError('');setNow(Date.now());
      if(page>lastPage(j.handleCount))setPage(lastPage(j.handleCount));
      if(authPage>lastPage(j.auto.consentCount))setAuthPage(lastPage(j.auto.consentCount));
    }catch(e){
      if(request!==version.current)return;
      setData(null);setLoadError(e instanceof Error?e.message:'Could not load status');
    }finally{if(request===version.current)setLoading(false);}
  },[query,page,authPage]);
  useEffect(()=>{void load();},[load]);
  useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),15_000);return()=>window.clearInterval(timer);},[]);
  const auto=data?.auto;
  const unresolved=data?.pendingAttempt;
  useEffect(()=>{setCloseConfirmed(false);},[unresolved?.id]);
  const closeReady=!!unresolved&&now-Date.parse(unresolved.started_at)>=FACEBOOK_COOLDOWN_MS;
  const consentFor=(h:Handle)=>auto?.selectedConsents.find(c=>c.handleId===h.id);
  const blockFor=(h:Handle)=>pageSyncBlock({active:h.active,page:h.page,authorized:isPageAuthorized(h,consentFor(h)),verified:!!data?.verified,pending:!!unresolved,reservedCents:data?.reservedCents??FACEBOOK_WINDOW_CAP_CENTS,lastAttemptAt:h.history?.lastAttemptAt??null,now});
  const remaining=Math.max(0,Math.floor((FACEBOOK_WINDOW_CAP_CENTS-(data?.reservedCents??FACEBOOK_WINDOW_CAP_CENTS))/FACEBOOK_RUN_CAP_CENTS));
  async function request(body:object){
    if(lock.current||loading)return;
    lock.current=true;setBusy(true);setNotice(null);
    try{
      const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const j=await r.json();
      if(!r.ok)setNotice({error:true,text:j.error||'Request failed. Refresh status before retrying.'});
      else if(j.status==='complete')setNotice({error:false,text:'Completed: '+j.examined+' posts examined, '+j.relevant+' topic matches, '+j.inserted+' saved, '+j.duplicates+' duplicates skipped.'});
      else setNotice({error:false,text:j.message||'Attempt status: '+j.status});
    }catch{setNotice({error:true,text:'Connection interrupted. Refresh status and check Apify Runs before retrying.'});}
    finally{await load();lock.current=false;setBusy(false);setCloseConfirmed(false);}
  }
  function beginConfirmation(h:Handle,kind:Confirmation['kind']){
    if(disabled||!h.active||!h.page||(kind==='sync'&&blockFor(h)))return;
    setPermission(false);setFreePlan(false);setConfirmation({id:h.id,page:h.page,kind});
  }
  function submitConfirmation(h:Handle){
    if(disabled||!permission||!confirmation||confirmation.id!==h.id||confirmation.page!==h.page||!h.active||!h.page)return;
    if(confirmation.kind==='authorize'){
      clearConfirmation();
      void request({action:'auto_consent',handleId:h.id,page:h.page,allowed:true,authorized:true});
    }else if(freePlan&&!blockFor(h)){
      clearConfirmation();
      void request({action:'start',handleId:h.id,page:h.page,authorized:true,freePlan:true});
    }
  }
  function revoke(id:string){
    if(disabled||!window.confirm('Revoke this Page’s authorization? Future collection will stop. Previously-started manual runs may still finish.'))return;
    clearConfirmation();void request({action:'auto_consent',handleId:id,allowed:false});
  }
  return <div style={{display:'grid',gap:16}}>
    <div className="card banner"><h1>Facebook news monitoring</h1><p>Apify API · authorized public Pages · free-plan collection</p></div>
    <div className="card">
      <p><a href="/handles">Handle Manager</a>{' · '}<a href="/api-configuration">API Configuration</a>{' · '}<a href="/news">Live News Feed</a></p>
      {loadError&&<p role="alert" style={{color:'#b91c1c'}}>{loadError}</p>}
      {notice&&<p role={notice.error?'alert':'status'} style={{color:notice.error?'#b91c1c':'#166534',overflowWrap:'anywhere'}}>{notice.text}</p>}
      {!data&&!loadError&&<p>Loading status…</p>}
      {data&&<>
        <div className="f">
          <div><b>Apify connection</b><p style={{color:data.verified?'#166534':'#92400e'}}>{data.verified?'Verified':'Save and test first'}</p></div>
          <div><b>Reserved maximum (31 days)</b><p>{money(data.reservedCents)} / {money(FACEBOOK_WINDOW_CAP_CENTS)}</p></div>
          <div><b>Remaining reservations</b><p>{remaining} full attempts</p></div>
          <div><b>Per attempt</b><p>Up to 5 posts · $0.10 run cap</p></div>
        </div>
        <p className="mu">Save any number of eligible public Pages within database storage. Manual cooldown: 15 minutes per Page. One unresolved Apify run at a time. The $4.50 rolling reservation cap includes failed attempts and is not a live Apify balance. Keep the Apify Free plan with its $5 limit and no paid billing; other usage is excluded.</p>
        {remaining===0&&<p style={{color:'#92400e'}}>Reservation limit reached. Wait for older reservations to expire. You may still add and authorize Pages.</p>}
        {unresolved&&<p style={{color:'#92400e'}}>A run for {unresolved.handle_name} is pending. Check its result before starting another.</p>}
        <div style={{height:8,background:'#e2e8f0',borderRadius:8,overflow:'hidden',margin:'12px 0'}}><div style={{height:'100%',width:Math.min(100,100*data.reservedCents/FACEBOOK_WINDOW_CAP_CENTS)+'%',background:'#5545df'}}/></div>
      </>}
      <button disabled={disabled} onClick={()=>void load()}>Refresh status</button>{' '}<a href="https://console.apify.com/billing/limits" target="_blank" rel="noreferrer">Check Apify limits</a>
    </div>
    {data&&unresolved&&<div className="card">
      <h3>Pending attempt — {unresolved.handle_name}</h3>
      <p>Status: {unresolved.status} ({unresolved.trigger_mode==='auto'?'Automatic':'Manual'}). {unresolved.message}</p>
      {unresolved.status==='started'&&<button className="pb" disabled={disabled} onClick={()=>void request({action:'poll',attemptId:unresolved.id})}>Check result / import</button>}
      <p className="mu">Checking an existing result does not start a new Actor. <a href="https://console.apify.com/actors/runs" target="_blank" rel="noreferrer">Check Apify Runs</a>.</p>
      {closeReady&&<>
        <p className="mu">If the result cannot be retrieved, close the attempt only after verifying the run has stopped. The reservation is retained.</p>
        <label style={checkRow}><input type="checkbox" style={checkStyle} checked={closeConfirmed} disabled={disabled} onChange={e=>setCloseConfirmed(e.target.checked)}/>I checked Apify and this attempt is no longer running.</label>
        <button disabled={disabled||!closeConfirmed} onClick={()=>void request({action:'close',attemptId:unresolved.id,confirmed:true})}>Close unresolved attempt</button>
      </>}
    </div>}
    {data&&<div className="card">
      <h3>Saved Facebook Pages ({data.handleCount.toLocaleString()})</h3>
      <p className="mu">Add or edit public Pages in <a href="/handles">Handle Manager</a>. Authorization is free and does not start collection. Only permitted public Pages, not personal profiles or groups, may be collected.</p>
      <form style={{display:'flex',gap:8,alignItems:'end',flexWrap:'wrap'}} onSubmit={e=>{e.preventDefault();clearConfirmation();setPage(0);setQuery(search.trim());}}>
        <label>Search Pages<input value={search} disabled={disabled} maxLength={200} onChange={e=>setSearch(e.target.value)} placeholder="Name or username"/></label>
        <button type="submit" disabled={disabled}>Search</button>
        <button type="button" disabled={disabled} onClick={()=>{clearConfirmation();setSearch('');setQuery('');setPage(0);}}>Clear</button>
      </form>
      {!data.handles.length?<p className="mu">No matching Facebook Pages.</p>:<div style={{overflowX:'auto'}}>
        <table style={{width:'100%',minWidth:780,textAlign:'left',borderCollapse:'collapse',marginTop:12}}>
          <thead><tr>{['Page','Public Page URL','Status','Last successful sync','Actions'].map(x=><th key={x} style={{padding:8}}>{x}</th>)}</tr></thead>
          <tbody>{data.handles.map(h=>{
            const consent=consentFor(h),authorized=isPageAuthorized(h,consent),block=blockFor(h);
            const chosen=confirmation?.id===h.id&&confirmation.page===h.page;
            const status=!h.active?'Inactive':!h.page?'Invalid URL':authorized?'Authorized':consent?'Re-authorization required':'Not authorized';
            return <tr key={h.id} style={line}>
              <td style={{padding:8}}><b>{h.name}</b></td>
              <td style={{padding:8,maxWidth:260,overflowWrap:'anywhere'}}>{h.page?<a href={h.page} target="_blank" rel="noreferrer">{h.page}</a>:'Edit in Handle Manager'}</td>
              <td style={{padding:8,color:authorized?'#166534':undefined}}>{status}</td>
              <td style={{padding:8}}>{date(h.history?.lastSuccessAt)}
                {h.history?.lastStatus&&h.history.lastStatus!=='complete'&&<div className="mu" style={{color:'#92400e',maxWidth:250}}>{autoLabel(h.history.lastStatus)}{h.history.lastMessage?' — '+h.history.lastMessage:''}</div>}
              </td>
              <td style={{padding:8,minWidth:230}}>
                <div style={{display:'flex',flexWrap:'wrap',gap:6}}>
                  {authorized?<button className="pb" disabled={disabled||!!block} onClick={()=>beginConfirmation(h,'sync')}>Sync Page</button>:<button disabled={disabled||!h.active||!h.page} onClick={()=>beginConfirmation(h,'authorize')}>{consent?'Authorize again':'Authorize'}</button>}
                  {consent&&<button disabled={disabled} onClick={()=>revoke(h.id)}>Revoke</button>}
                  {unresolved?.page_url===h.page&&unresolved?.status==='started'&&<button className="pb" disabled={disabled} onClick={()=>void request({action:'poll',attemptId:unresolved.id})}>Check result / import</button>}
                </div>
                {authorized&&block&&<p className="mu" style={{color:'#92400e'}}>{block==='Page cooldown'?'Next attempt: '+date(new Date(Date.parse(h.history!.lastAttemptAt!)+FACEBOOK_COOLDOWN_MS).toISOString()):block}</p>}
                {chosen&&<div style={{padding:10,marginTop:8,background:'#f8fafc',borderRadius:8,minWidth:220}}>
                  <label style={checkRow}><input type="checkbox" style={checkStyle} disabled={disabled} checked={permission} onChange={e=>setPermission(e.target.checked)}/>I have permission for automated collection from this public Page, including any permission required by Meta. This is not a personal profile or group.</label>
                  {confirmation?.kind==='sync'&&<label style={checkRow}><input type="checkbox" style={checkStyle} disabled={disabled} checked={freePlan} onChange={e=>setFreePlan(e.target.checked)}/>I checked the Apify Free plan ($5 limit) and no paid billing.</label>}
                  <button className="pb" disabled={disabled||!permission||(confirmation?.kind==='sync'&&(!freePlan||!!block))} onClick={()=>submitConfirmation(h)}>{confirmation?.kind==='sync'?'Confirm and sync':'Confirm authorization'}</button>{' '}
                  <button disabled={disabled} onClick={clearConfirmation}>Cancel</button>
                </div>}
              </td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
      <div style={{display:'flex',gap:8,alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',marginTop:12}}>
        <span className="mu">{data.handleCount?data.handles.length+' shown · '+data.handleCount+' matching Pages':'No Pages'}</span>
        <div style={{display:'flex',gap:8,alignItems:'center'}}>
          <button disabled={disabled||page===0} onClick={()=>{clearConfirmation();setPage(p=>p-1);}}>Previous</button><span>Page {page+1} of {lastPage(data.handleCount)+1}</span><button disabled={disabled||page>=lastPage(data.handleCount)} onClick={()=>{clearConfirmation();setPage(p=>p+1);}}>Next</button>
        </div>
      </div>
    </div>}
    {data&&auto&&<div className="card">
      <h3>Automatic Facebook sync</h3>
      <div className="f">
        <div><b>Schedule</b><p style={{color:auto.enabled&&auto.reason==='ready'?'#166534':'#92400e'}}>{auto.enabled?autoLabel(auto.reason):'Paused'}</p></div>
        <div><b>Authorized active Pages</b><p>{auto.validCount.toLocaleString()}</p></div>
        <div><b>Free-plan confirmation valid until</b><p>{date(auto.confirmedUntil)}</p></div>
        <div><b>Last automatic check</b><p>{date(auto.lastCheckedAt)}</p></div>
        <div><b>Last outcome</b><p>{autoLabel(auto.lastStatus)}</p></div>
      </div>
      <p className="mu">One automatic run per 24 hours globally, rotating least-recently attempted authorized Pages. A Page checked manually in the last 24 hours is skipped by automatic rotation; manual sync does not reset the 24-hour global automatic timer. Manual and automatic attempts share the budget and one-run lock. Only matching text posts from the previous 24 hours are imported; some posts may be missed.</p>
      <label style={checkRow}><input type="checkbox" style={checkStyle} checked={autoFreePlan} disabled={disabled} onChange={e=>setAutoFreePlan(e.target.checked)}/>I checked the Apify Free plan with its $5 limit and no paid billing. I will not enable paid billing while automatic collection is active.</label>
      <button className="pb" disabled={disabled||!data.verified||!autoFreePlan||auto.validCount===0} onClick={()=>{setAutoFreePlan(false);void request({action:'auto_schedule',enabled:true,freePlan:true});}}>{auto.enabled?'Renew free-plan confirmation':'Enable automatic sync'}</button>{' '}
      <button disabled={disabled||!auto.enabled} onClick={()=>void request({action:'auto_schedule',enabled:false})}>Pause automatic sync</button>{' '}
      <button disabled={disabled} onClick={()=>void load()}>Refresh status</button>
      <p className="mu">Renew confirmation every 30 days or after changing the token. Pausing prevents future automatic runs; an already started attempt may finish.</p>
      <details>
        <summary>Manage existing authorizations ({auto.consentCount})</summary>
        <p className="mu">Revoke old authorizations if a Page was renamed, deactivated or changed.</p>
        {auto.consents.map(c=><div key={c.handleId} style={{...line,display:'flex',gap:8,justifyContent:'space-between',alignItems:'center',padding:8,flexWrap:'wrap'}}>
          <span style={{overflowWrap:'anywhere'}}>{c.page} — {c.valid?'Authorized':'Inactive or changed'}</span><button disabled={disabled} onClick={()=>revoke(c.handleId)}>Revoke</button>
        </div>)}
        <div style={{display:'flex',gap:8,alignItems:'center',marginTop:10}}><button disabled={disabled||authPage===0} onClick={()=>{clearConfirmation();setAuthPage(p=>p-1);}}>Previous</button><span>Page {authPage+1} of {lastPage(auto.consentCount)+1}</span><button disabled={disabled||authPage>=lastPage(auto.consentCount)} onClick={()=>{clearConfirmation();setAuthPage(p=>p+1);}}>Next</button></div>
      </details>
    </div>}
    {data&&<div className="card" style={{overflowX:'auto'}}>
      <h3>Recent attempts</h3>
      {!data.attempts.length?<p className="mu">No attempts yet.</p>:<table style={{width:'100%',minWidth:680,textAlign:'left',borderCollapse:'collapse'}}>
        <thead><tr>{['Page','Mode','Started','Status','Examined','Matched','Saved','Duplicates'].map(x=><th key={x} style={{padding:8}}>{x}</th>)}</tr></thead>
        <tbody>{data.attempts.slice(0,15).map(a=><tr key={a.id} style={line}>
          <td style={{padding:8}}>{a.handle_name}</td><td>{a.trigger_mode==='auto'?'Automatic':'Manual'}</td><td>{date(a.started_at)}</td><td>{a.status}{a.message&&<div className="mu" style={{maxWidth:240}}>{a.message}</div>}</td><td>{a.examined}</td><td>{a.relevant}</td><td>{a.inserted}</td><td>{a.duplicates}</td>
        </tr>)}</tbody>
      </table>}
    </div>}
  </div>;
}
