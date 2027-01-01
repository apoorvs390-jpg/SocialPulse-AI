'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {HANDLE_PAGE_SIZE,lastPage} from '@/lib/handle-pagination';
type Row={id:string;name:string;username:string|null;active:boolean;last_sync:string|null;last_error:string|null;authorized:boolean;hasConsent:boolean;otherConsent:boolean};
type Attempt={username:string;mode:string;status:string;started_at:string;examined:number;relevant:number;inserted:number;duplicates:number;message:string|null;reserved_credits:number};
type Balance={available:number;freeRemaining:number;granted:number;resetsAt:string;freeOnly:boolean;paused:boolean};
type Status={configured:boolean;verified:boolean;enabled:boolean;lastCheck:string|null;blockedUntil:string|null;dailyReserved:number;monthlyReserved:number;dailyLimit:number;monthlyLimit:number;autoDailyLimit:number;autoIntervalMinutes:number;nextAutoAt:string|null;dailyResetAt:string;monthlyResetAt:string;rows:Row[];count:number;attempts:Attempt[];balance:Balance|null;balanceError:string|null};
const endpoint='/api/weir-sync';
const time=(v:string|null)=>v?new Date(v).toLocaleString():'Not yet';
const pretty=(s:string)=>s.replace(/_/g,' ');
const messages:Record<string,string>={manual_test_required:'Complete a manual sync of an authorized handle before enabling automation.',no_authorized_handles:'Authorize at least one active organizational news account.',key_not_verified:'Test the saved key in API Configuration first.',duplicate_handle:'This username already has an authorization.',revoke_first:'Revoke the old authorization before authorizing this changed handle.',handle_changed:'The saved handle changed. Refresh and try again.'};
export default function XSync(){
  const [status,setStatus]=useState<Status|null>(null),[balance,setBalance]=useState<Balance|null>(null);
  const [page,setPage]=useState(0),[search,setSearch]=useState(''),[query,setQuery]=useState('');
  const [busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[feedback,setFeedback]=useState(''),[error,setError]=useState('');
  const [confirmId,setConfirmId]=useState<string|null>(null),[confirm,setConfirm]=useState(false),[autoConfirm,setAutoConfirm]=useState(false);
  const [report,setReport]=useState<any>(null);
  const [capacity,setCapacity]=useState('60');
  const lock=useRef(false),version=useRef(0);
  const load=useCallback(async(checkBalance=false)=>{
    const current=++version.current;setLoading(true);
    try{
      const params=new URLSearchParams({page:String(page),q:query,...(checkBalance?{balance:'1'}:{})});
      const r=await fetch(endpoint+'?'+params,{cache:'no-store'}),j=await r.json();
      if(current!==version.current)return;
      if(!r.ok)throw new Error(j.error||'Unable to load X sync');
      setStatus(j);setCapacity(String(j.dailyLimit));
      if(checkBalance){setBalance(j.balance);setError(j.balanceError||'');}else setError('');
      if(page>lastPage(j.count))setPage(lastPage(j.count));
    }catch(e){if(current===version.current){setError(e instanceof Error?e.message:'Unable to load X status');setStatus(null);}}
    finally {if(current===version.current)setLoading(false);}
  },[page,query]);
  useEffect(()=>{void load();},[load]);
  async function act(action:string,id?:string,confirmation?:boolean,dailyLimit?:number){
    if(lock.current)return;
    lock.current=true;setBusy(true);setFeedback('');setError('');setReport(null);
    try{
      const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,handleId:id,confirm:confirmation,dailyLimit})}),j=await r.json();
      if(action==='sync')setReport(j);
      if(!r.ok)throw new Error(j.error||messages[j.status]||pretty(j.status||'Unable to complete action'));
      setFeedback(j.message||messages[j.status]||pretty(j.status||'Complete'));
      setConfirmId(null);setConfirm(false);setAutoConfirm(false);
      await load(action==='sync');
    }catch(e){setError(e instanceof Error?e.message:'X request failed');}
    finally{lock.current=false;setBusy(false);}
  }
  const blocked=!!status?.blockedUntil&&Date.parse(status.blockedUntil)>Date.now();
  const budget=!!status&&status.dailyReserved+8<=status.dailyLimit&&status.monthlyReserved+8<=status.monthlyLimit;
  const disabled=busy||loading;
  const canSync=!!status?.verified&&!disabled&&!blocked&&budget;
  const capNumber=Number(capacity);
  const validCapacity=Number.isInteger(capNumber)&&capNumber>=8&&capNumber<=200;
  return <>
    <div className="card banner"><h1>X news monitoring</h1><p>Weir API · public organizational news · free-only collection</p></div>
    <div className="card">
      <p><a href="/handles">Handle Manager</a>{' · '}<a href="/api-configuration">API Configuration</a>{' · '}<a href="/news">Live News Feed</a></p>
      {error&&<p role="alert" style={{color:'#b91c1c'}}>{error}</p>}
      {feedback&&<p role="status" style={{color:'#15803d'}}>{feedback}</p>}
      {status?<><div className="f">
        <div><b>Weir connection</b><p>{status.verified?'Verified':status.configured?'Key saved; test required':'Not configured'}</p></div>
        <div><b>Daily reserved credits (UTC)</b><p>{status.dailyReserved} / {status.dailyLimit}</p></div>
        <div><b>Monthly reserved credits (UTC)</b><p>{status.monthlyReserved} / {status.monthlyLimit}</p></div>
        <div><b>Full attempts left (local budget)</b><p>{Math.max(0,Math.floor(Math.min(status.dailyLimit-status.dailyReserved,status.monthlyLimit-status.monthlyReserved)/8))}</p><p className="mu">Up to 5 posts · reserve 8 credits</p></div>
      </div>
      <p className="mu">Limits apply to collection, not saved handles. Confirmed charges and failures before a timeline request release unused reservations; uncertain requests keep all eight credits. Only permitted organizational news posts from the last 24 hours matching active topics are imported. Imports stay private to the approving administrator and expire after 30 days.</p>
      {blocked&&<p style={{color:'#b45309'}}>Collection backoff until {time(status.blockedUntil)}.</p>}
      {status.dailyReserved+8>status.dailyLimit&&<p style={{color:'#b45309'}}>Daily capacity reached. Increase your limit below, or wait until {time(status.dailyResetAt)}.</p>}
      {status.monthlyReserved+8>status.monthlyLimit&&<p style={{color:'#b45309'}}>Monthly capacity reached. Collection resumes after {time(status.monthlyResetAt)} if free credits are available.</p>}
      <h3>Collection capacity</h3>
      <div style={{display:'flex',gap:8,alignItems:'end',flexWrap:'wrap'}}>
        <label>Daily reserved-credit limit (8–200)<input type="number" min={8} max={200} step={1} value={capacity} disabled={disabled} onChange={e=>setCapacity(e.target.value)}/></label>
        <button className="pb" disabled={disabled||!validCapacity||capNumber===status.dailyLimit} onClick={()=>void act('capacity',undefined,undefined,capNumber)}>Save daily limit</button>
      </div>
      <p className="mu">Up to 25 full eight-credit attempts at a 200-credit daily limit. The monthly safety cap stays at {status.monthlyLimit.toLocaleString()} credits. A higher daily limit allows manual bursts, not more monthly credits.</p>
      {balance&&<div className="f">
        <div><b>Weir free credits remaining</b><p>{balance.freeRemaining.toLocaleString()} / {balance.granted.toLocaleString()}</p></div>
        <div><b>Available credits</b><p>{balance.available.toLocaleString()}</p></div>
        <div><b>Free grant resets</b><p>{time(balance.resetsAt)}</p></div>
        <div><b>Free-only account</b><p>{balance.freeOnly&&!balance.paused?'Ready':'Not eligible'}</p></div>
      </div>}
      <div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button disabled={disabled} className="pb" onClick={()=>void load(true)}>Check free credits</button><button disabled={disabled} onClick={()=>void load()}>Refresh status</button></div>
      <p className="mu">Credit check is free. A mixed or paid balance, insufficient free credits or provider refusal stops collection. This app never buys credits or turns on automatic top-up.</p>
      </>:<><p>{loading?'Loading…':'Status unavailable'}</p><button disabled={loading} onClick={()=>void load()}>Refresh status</button></>}
    </div>
    {status&&<>
      <div className="card"><h3>Saved X handles ({status.count})</h3>
      <p className="mu">Add public news organization usernames in <a href="/handles">Handle Manager</a>. Individual people, protected accounts, targeting and unauthorized redistribution are not supported. See <a href="https://weirapp.io/acceptable-use" target="_blank" rel="noreferrer">Weir acceptable use</a>.</p>
      <form style={{display:'flex',gap:8,alignItems:'end',flexWrap:'wrap',marginBottom:12}} onSubmit={e=>{e.preventDefault();setPage(0);setQuery(search.trim());}}>
        <label>Search handles<input value={search} maxLength={200} disabled={disabled} onChange={e=>setSearch(e.target.value)}/></label>
        <button type="submit" disabled={disabled}>Search</button><button type="button" disabled={disabled} onClick={()=>{setPage(0);setSearch('');setQuery('');}}>Clear</button>
      </form>
      {loading?<p>Loading handles…</p>:status.rows.length===0?<p>No matching X handles.</p>:<div style={{overflowX:'auto'}}><table style={{width:'100%',textAlign:'left',minWidth:680}}>
        <thead><tr>{['Account','Username','Status','Last successful sync','Actions'].map(t=><th key={t} style={{padding:8}}>{t}</th>)}</tr></thead>
        <tbody>{status.rows.map(h=><tr key={h.id} style={{borderTop:'1px solid #e5e7eb'}}>
          <td style={{padding:8}}><b>{h.name}</b></td><td style={{padding:8}}>{h.username?'@'+h.username:'Enter @username'}</td>
          <td style={{padding:8}}>{h.authorized?'Authorized':h.otherConsent?'Other administrator':h.active?'Not authorized':'Inactive'}</td>
          <td style={{padding:8}}>{time(h.last_sync)}{h.last_error&&<div className="mu" style={{color:'#b91c1c'}}>{h.last_error}</div>}</td>
          <td style={{padding:8}}>{h.authorized?<button className="pb" disabled={!canSync} onClick={()=>void act('sync',h.id)}>Sync handle</button>:!h.hasConsent&&!h.otherConsent?<button disabled={disabled||!h.active||!h.username} onClick={()=>{setConfirmId(h.id);setConfirm(false);}}>Authorize</button>:null}
          {h.hasConsent&&<button disabled={disabled} style={{marginLeft:6}} onClick={()=>{if(window.confirm('Revoke authorization and remove news imported for this handle?'))void act('revoke',h.id);}}>Revoke & remove imports</button>}
          {confirmId===h.id&&<div style={{maxWidth:360,marginTop:10}}><label><input type="checkbox" checked={confirm} disabled={disabled} onChange={e=>setConfirm(e.target.checked)}/> I confirm this is a public organizational news account and I may collect and store these excerpts for internal monitoring under applicable terms.</label>
            <div><button className="pb" disabled={!confirm||disabled} onClick={()=>void act('authorize',h.id,true)}>Confirm authorization</button> <button disabled={disabled} onClick={()=>setConfirmId(null)}>Cancel</button></div></div>}
          </td></tr>)}</tbody></table></div>}
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginTop:12}}><span className="mu">{status.count?'Showing '+(page*HANDLE_PAGE_SIZE+1)+'–'+Math.min(status.count,(page+1)*HANDLE_PAGE_SIZE)+' of '+status.count:'No handles'}</span><div><button disabled={disabled||page===0} onClick={()=>setPage(p=>p-1)}>Previous</button> Page {page+1} of {lastPage(status.count)+1} <button disabled={disabled||page>=lastPage(status.count)} onClick={()=>setPage(p=>p+1)}>Next</button></div></div>
      </div>
      <div className="card"><h3>Automatic X sync</h3><div className="f"><div><b>Schedule</b><p>{status.enabled?'Enabled':'Paused'}</p></div><div><b>Last scheduled check</b><p>{time(status.lastCheck)}</p></div></div>
      <div className="f"><div><b>Automatic daily budget (incl. manual usage)</b><p>{status.autoDailyLimit} credits</p></div><div><b>Current minimum automatic interval</b><p>{status.autoIntervalMinutes} minutes</p></div><div><b>Next automatic cadence slot</b><p>{status.nextAutoAt?time(status.nextAutoAt):'Next eligible scheduler check'}</p></div></div>
      <p className="mu">The queue checks never-synced and oldest-checked authorized organizational accounts first, no more than once per account per 24 hours automatically. The monthly budget is spread across remaining UTC days; checks resume when capacity returns. Manual bursts use the same budget. High-volume accounts or many handles may lead to missed posts.</p>
      {!status.enabled&&<label><input type="checkbox" checked={autoConfirm} disabled={disabled} onChange={e=>setAutoConfirm(e.target.checked)}/> Enable ongoing collection only for previously authorized organizational news accounts.</label>}
      <p><button className="pb" disabled={disabled||status.enabled||!autoConfirm||!status.verified} onClick={()=>void act('enable',undefined,true)}>Enable automatic sync</button> <button disabled={disabled||!status.enabled} onClick={()=>void act('pause')}>Pause automatic sync</button></p></div>
      {report&&<div className="card" role="status"><h3>Sync result: {pretty(report.status||'error')}</h3><p>{report.message||report.error}</p>{report.charged!==undefined&&<p>Weir credits charged: {report.charged}</p>}<p><a href="/news">Check the Live News Feed</a></p></div>}
      <div className="card"><h3>Recent attempts</h3>{status.attempts.length?<div style={{overflowX:'auto'}}><table style={{width:'100%',textAlign:'left',minWidth:650}}><thead><tr>{['Account','Mode','Started','Status','Examined','Matched','Saved','Duplicates','Credits counted'].map(v=><th key={v} style={{padding:7}}>{v}</th>)}</tr></thead><tbody>{status.attempts.map((a,i)=><tr key={a.started_at+i} style={{borderTop:'1px solid #e5e7eb'}}>{['@'+a.username,a.mode,time(a.started_at),a.message?pretty(a.status)+': '+a.message:pretty(a.status),a.examined,a.relevant,a.inserted,a.duplicates,a.reserved_credits].map((v,j)=><td key={j} style={{padding:7}}>{v}</td>)}</tr>)}</tbody></table></div>:<p>No X attempts yet.</p>}</div>
    </>}
  </>;
}
