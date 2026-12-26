'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {HANDLE_PAGE_SIZE,lastPage} from '@/lib/handle-pagination';
import {manualRetryAt} from '@/lib/instagram-cooldown';
import {INSTAGRAM_CAPACITY_OPTIONS,isInstagramCapacity,quotaReached,type InstagramCapacity} from '@/lib/instagram-capacity';

type Handle={id:string;name:string;target:string|null;active:boolean};
type Consent={handle_id:string;username:string;authorized_at:string;valid:boolean};
type Attempt={id:string;handle_id:string|null;handle_name:string;username:string;mode:string;status:string;started_at:string;examined:number;relevant:number;inserted:number;duplicates:number;message:string|null};
type Data={verified:boolean;handles:Handle[];handleCount:number;authorized:Consent[];selectedAuthorizations:Consent[];authorizedCount:number;validAuthorizedCount:number;attempts:Attempt[];requests:number;dailyLimit:InstagramCapacity;nextAvailable:string|null;schedule:{enabled:boolean;lastCheck:string|null;blockedUntil:string|null}};
const fmt=(s:string|null)=>s?new Date(s).toLocaleString():'Not yet';

export default function InstagramSyncPage(){
  const [data,setData]=useState<Data|null>(null),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [busy,setBusy]=useState(false),[selected,setSelected]=useState(''),[consent,setConsent]=useState(false),[scheduleConfirm,setScheduleConfirm]=useState(false);
  const [page,setPage]=useState(0),[authPage,setAuthPage]=useState(0);
  const [search,setSearch]=useState(''),[query,setQuery]=useState('');
  const [loading,setLoading]=useState(true);
  const version=useRef(0);
  const [capacity,setCapacity]=useState<InstagramCapacity|null>(null);
  const [now,setNow]=useState(()=>Date.now());
  const load=useCallback(async()=>{
    const request=++version.current;
    setLoading(true);
    try{
      const params=new URLSearchParams({page:String(page),authPage:String(authPage),q:query});
      const r=await fetch('/api/instagram-sync?'+params,{cache:'no-store'}),j=await r.json();
      if(request!==version.current)return;
      if(!r.ok){setError(j.error||'Could not load Instagram sync.');return;}
      setData(j);setNow(Date.now());setError('');
      if(page>lastPage(j.handleCount))setPage(lastPage(j.handleCount));
      if(authPage>lastPage(j.authorizedCount))setAuthPage(lastPage(j.authorizedCount));
    }catch{if(request===version.current)setError('Could not load Instagram sync.');}
    finally{if(request===version.current)setLoading(false);}
  },[page,authPage,query]);
  useEffect(()=>{void load();},[load]);
  useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),1000);return ()=>window.clearInterval(timer);},[]);
  async function action(body:Record<string,unknown>){
    if(busy||loading)return;
    setBusy(true);setMessage('');setError('');
    try{
      const r=await fetch('/api/instagram-sync',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
      const j=await r.json().catch(()=>({}));
      await load();
      if(!r.ok)setError(j.error||j.message||'Request failed.');
      else {setMessage(j.message||'Updated.');if(body.action==='capacity')setCapacity(null);}
      setConsent(false);setScheduleConfirm(false);
    }catch{setError('Request failed. Refresh status before retrying.');}
    finally{setBusy(false);}
  }
  const active=data?.handles.filter(h=>h.active&&h.target)||[];
  const chosen=active.find(h=>h.id===selected);
  const authorized=!!data?.selectedAuthorizations.find(c=>c.handle_id===selected&&c.valid);
  const blocked=!!data?.schedule.blockedUntil&&Date.parse(data.schedule.blockedUntil)>now;
  const retryAt=manualRetryAt(data?.attempts||[],chosen?.target,now);
  const cooldown=retryAt!==null;
  const capReached=!!data&&quotaReached(data.requests,data.dailyLimit);
  const nextAvailable=data?.nextAvailable;
  useEffect(()=>{
    if(!capReached||!nextAvailable||busy)return;
    const delay=Date.parse(nextAvailable)-Date.now();
    if(!Number.isFinite(delay))return;
    const timer=window.setTimeout(()=>void load(),Math.max(1000,delay+1000));
    return ()=>window.clearTimeout(timer);
  },[capReached,nextAvailable,busy,load]);
  return <>
    <div className='card banner'><h1>Instagram news monitoring</h1><p>Official Meta Business Discovery · manual and optional scheduled monitoring</p></div>
    <div className='card'>
      <p><a href='/handles'>Handle Manager</a> · <a href='/api-configuration'>API Configuration</a> · <a href='/news'>Live News Feed</a></p>
      {message&&<p role='status' style={{color:'#15803d'}}>{message}</p>}
      {error&&<p role='alert' style={{color:'#b91c1c'}}>{error}</p>}
      {!data?<button disabled={busy} onClick={()=>void load()}>Refresh status</button>:<>
        <div className='tl'>
          <div><b>Meta connection</b><p style={{color:data.verified?'#15803d':'#b91c1c'}}>{data.verified?'Business Discovery verified':'Test credentials first'}</p></div>
          <div><b>Collection attempts (24h)</b><p>{data.requests} / {data.dailyLimit}</p></div>
          <div><b>Minimum interval</b><p>15 minutes per account (manual)</p></div>
          <div><b>Per attempt</b><p>Up to 10 posts</p></div>
        </div>
        <p className='mu'>Read-only Meta requests; no paid third-party API, ads, credit purchases or billing actions. Meta access and rate limits still apply. Only caption text, dates, source links and identifiers for posts from the last 24 hours matching active topics are imported. This development-mode pilot keeps imported news private to the approving administrator. Do not redistribute API data or share it with unapproved users.</p>
        {blocked&&<p role='status' style={{color:'#b45309'}}>Rate-limit backoff until {fmt(data.schedule.blockedUntil)}.</p>}
        {capReached&&<p role='status' style={{color:'#b45309'}}>The configured collection cap has been reached. {nextAvailable?'Next slot: '+fmt(nextAvailable)+'.':'Refresh status to check availability.'} Manual and automatic attempts share the rolling 24-hour limit.</p>}
        <h3>Collection capacity</h3>
        <p className='mu'>This is SocialPulse&apos;s local safety limit, not a Meta API quota. Adjust only within your permitted Meta capacity. Failed attempts count, and changing the limit does not clear history or reset provider backoff.</p>
        <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}}>
          <label>Attempts per rolling 24 hours
            <select value={capacity??data.dailyLimit} disabled={busy} onChange={e=>{const value=Number(e.target.value);if(isInstagramCapacity(value))setCapacity(value);}}>
              {INSTAGRAM_CAPACITY_OPTIONS.map(n=><option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <button disabled={busy||loading||capacity===null||capacity===data.dailyLimit} onClick={()=>{if(capacity!==null&&window.confirm('Set the local limit to '+capacity+' attempts per rolling 24 hours? Confirm that this fits your permitted Meta usage. Existing attempts and provider protections are preserved.'))void action({action:'capacity',limit:capacity,confirmed:true});}}>Save limit</button>
        </div>
        <h3>Authorize an account and run a manual test</h3>
        <p className='mu'>Save any number of eligible handles within database storage. Collection capacity limits attempts, not saved or authorized accounts. Automatic sync rotates eligible accounts; when capacity is full, others wait.</p>
        <form style={{display:'flex',gap:8,alignItems:'end',flexWrap:'wrap'}} onSubmit={e=>{e.preventDefault();setSelected('');setConsent(false);setPage(0);setQuery(search.trim());}}>
          <label>Search all active Instagram handles<input value={search} maxLength={200} disabled={busy||loading} onChange={e=>setSearch(e.target.value)} placeholder='Name or username'/></label>
          <button disabled={busy||loading} type='submit'>Search</button>
          <button disabled={busy||loading} type='button' onClick={()=>{setSearch('');setQuery('');setPage(0);setSelected('');setConsent(false);}}>Clear</button>
        </form>
        <p className='mu'>{data.handleCount.toLocaleString()} matching active handles · Page {page+1} of {lastPage(data.handleCount)+1}</p>
        <div style={{display:'flex',gap:8}}>
          <button disabled={busy||loading||page===0} onClick={()=>{setPage(p=>p-1);setSelected('');setConsent(false);}}>Previous accounts</button>
          <button disabled={busy||loading||page>=lastPage(data.handleCount)} onClick={()=>{setPage(p=>p+1);setSelected('');setConsent(false);}}>Next accounts</button>
        </div>
        <label className='w'>Instagram professional account
          <select value={selected} disabled={busy||loading} onChange={e=>{setSelected(e.target.value);setConsent(false);setError('');setMessage('');}}>
            <option value=''>Select an active Instagram account</option>
            {active.map(h=><option key={h.id} value={h.id}>{h.name} — @{h.target}</option>)}
          </select>
        </label>
        {!active.length&&<p className='mu'>No eligible Instagram accounts on this page. Try another search or add an active username in Handle Manager.</p>}
        {chosen&&<p className='mu'>Source: <a target='_blank' rel='noreferrer' href={'https://www.instagram.com/'+chosen.target+'/'}>@{chosen.target}</a> · {authorized?'Authorized':'Not authorized'}</p>}
        {retryAt!==null&&<p className='mu' role='status'>@{chosen?.target} can be manually checked again at {fmt(new Date(retryAt).toISOString())}. You can select a different authorized account if shared capacity and provider status allow it.</p>}
        {!authorized&&<>
          <p><label><input type='checkbox' checked={consent} disabled={!chosen||busy} onChange={e=>setConsent(e.target.checked)}/> I confirm I am authorized to use this Meta token and app for the pilot, this is an eligible public professional account, I have any permission required by Meta and applicable terms for this monitoring and storage, and I understand imported news is retained for up to 30 days.</label></p>
          <button disabled={!chosen||!consent||busy||loading} onClick={()=>void action({action:'authorize',handleId:selected,username:chosen?.target,confirmed:true})}>Authorize account</button>
        </>}
        <p style={{display:'flex',gap:8,flexWrap:'wrap'}}>
          <button className='pb' disabled={!data.verified||!authorized||busy||loading||blocked||cooldown||capReached} onClick={()=>void action({action:'run',handleId:selected})}>{busy?'Working…':'Run manual sync'}</button>
          <button disabled={busy} onClick={()=>void load()}>Refresh status</button>
        </p>
      </>}
    </div>
    {data&&<>
      <div className='card'>
        <h3>Authorized accounts ({data.authorizedCount.toLocaleString()})</h3>
        {!data.authorized.length?<p className='mu'>No authorized accounts on this page.</p>:data.authorized.map(c=><div key={c.handle_id} style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12,padding:'12px 0',borderBottom:'1px solid #e5e7eb'}}>
          <div><b>@{c.username}</b><p className='mu'>{c.valid?'Authorized':'Handle changed, disabled, or authorized by another administrator'}</p></div>
          <button disabled={busy||loading} onClick={()=>{if(window.confirm('Revoke this authorization and delete this integration’s imported news for @'+c.username+'?'))void action({action:'revoke',handleId:c.handle_id,confirmed:true});}}>Revoke &amp; remove imports</button>
        </div>)}
        <div style={{display:'flex',gap:8,alignItems:'center',marginTop:12}}>
          <button disabled={busy||loading||authPage===0} onClick={()=>setAuthPage(p=>p-1)}>Previous</button>
          <span>Page {authPage+1} of {lastPage(data.authorizedCount)+1}</span>
          <button disabled={busy||loading||authPage>=lastPage(data.authorizedCount)} onClick={()=>setAuthPage(p=>p+1)}>Next</button>
        </div>
        <p className='mu'>Revoke authorization before removing the handle. Only this integration’s news is removed, not unrelated news. Scheduled maintenance also removes imported Instagram news older than 30 days.</p>
      </div>
      <div className='card'>
        <h3>Automatic Instagram sync</h3>
        <div className='tl'>
          <div><b>Schedule</b><p style={{color:data.schedule.enabled?'#15803d':'#b45309'}}>{data.schedule.enabled?'Ready':'Paused'}</p></div>
          <div><b>Last scheduled check</b><p>{fmt(data.schedule.lastCheck)}</p></div>
        </div>
        <p className='mu'>Uses the existing signed scheduler. Automatic attempts are globally paced at 15 minutes, and each account is checked at most once every four hours automatically. Manual attempts for different accounts do not share that cooldown; only one request runs at a time. Shared cap: {data.dailyLimit} collection attempts per rolling 24 hours; failed attempts count. High-volume accounts or many handles can result in missed posts. Saving a new token pauses scheduled collection until manually tested and enabled again.</p>
        {!data.schedule.enabled&&<p><label><input type='checkbox' disabled={busy} checked={scheduleConfirm} onChange={e=>setScheduleConfirm(e.target.checked)}/> Enable ongoing collection only for authorized professional accounts under applicable Meta permissions and terms.</label></p>}
        <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
          <button className='pb' disabled={busy||loading||data.schedule.enabled||!data.verified||!scheduleConfirm||data.validAuthorizedCount===0} onClick={()=>void action({action:'schedule',enabled:true,confirmed:true})}>Enable automatic sync</button>
          <button disabled={busy} onClick={()=>void action({action:'schedule',enabled:false})}>Pause automatic sync</button>
          <button disabled={busy} onClick={()=>void load()}>Refresh status</button>
        </div>
      </div>
      <div className='card'><h3>Recent attempts</h3>
        {!data.attempts.length?<p className='mu'>No Instagram attempts yet.</p>:<div style={{overflowX:'auto'}}><table style={{width:'100%'}}><thead><tr>{['Account','Mode','Started','Status','Examined','Matched','Saved','Duplicates'].map(h=><th key={h} style={{textAlign:'left',padding:8}}>{h}</th>)}</tr></thead><tbody>
          {data.attempts.slice(0,50).map(a=><tr key={a.id}><td>@{a.username}</td><td>{a.mode}</td><td>{fmt(a.started_at)}</td><td>{a.status}{a.message&&<div className='mu'>{a.message}</div>}</td><td>{a.examined}</td><td>{a.relevant}</td><td>{a.inserted}</td><td>{a.duplicates}</td></tr>)}
        </tbody></table></div>}
      </div>
    </>}
  </>;
}
