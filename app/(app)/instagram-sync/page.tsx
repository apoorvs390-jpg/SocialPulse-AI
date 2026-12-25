'use client';
import {useCallback,useEffect,useState} from 'react';
import {manualRetryAt} from '@/lib/instagram-cooldown';

type Handle={id:string;name:string;target:string|null;active:boolean};
type Consent={handle_id:string;username:string;authorized_at:string;valid:boolean};
type Attempt={id:string;handle_id:string|null;handle_name:string;username:string;mode:string;status:string;started_at:string;examined:number;relevant:number;inserted:number;duplicates:number;message:string|null};
type Data={verified:boolean;handles:Handle[];authorized:Consent[];attempts:Attempt[];requests:number;schedule:{enabled:boolean;lastCheck:string|null;blockedUntil:string|null}};
const fmt=(s:string|null)=>s?new Date(s).toLocaleString():'Not yet';

export default function InstagramSyncPage(){
  const [data,setData]=useState<Data|null>(null),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [busy,setBusy]=useState(false),[selected,setSelected]=useState(''),[consent,setConsent]=useState(false),[scheduleConfirm,setScheduleConfirm]=useState(false);
  const [now,setNow]=useState(()=>Date.now());
  const load=useCallback(async()=>{
    try{
      const r=await fetch('/api/instagram-sync',{cache:'no-store'}),j=await r.json();
      if(!r.ok){setError(j.error||'Could not load Instagram sync.');return;}
      setData(j);setNow(Date.now());setError('');
    }catch{setError('Could not load Instagram sync.');}
  },[]);
  useEffect(()=>{void load();},[load]);
  useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),1000);return ()=>window.clearInterval(timer);},[]);
  async function action(body:Record<string,unknown>){
    if(busy)return;
    setBusy(true);setMessage('');setError('');
    try{
      const r=await fetch('/api/instagram-sync',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
      const j=await r.json().catch(()=>({}));
      await load();
      if(!r.ok)setError(j.error||j.message||'Request failed.');
      else setMessage(j.message||'Updated.');
      setConsent(false);setScheduleConfirm(false);
    }catch{setError('Request failed. Refresh status before retrying.');}
    finally{setBusy(false);}
  }
  const active=data?.handles.filter(h=>h.active&&h.target)||[];
  const chosen=active.find(h=>h.id===selected);
  const authorized=!!data?.authorized.find(c=>c.handle_id===selected&&c.valid);
  const blocked=!!data?.schedule.blockedUntil&&Date.parse(data.schedule.blockedUntil)>now;
  const retryAt=manualRetryAt(data?.attempts||[],chosen?.target,now);
  const cooldown=retryAt!==null;
  return <>
    <div className='card banner'><h1>Instagram news monitoring</h1><p>Official Meta Business Discovery · manual and optional scheduled monitoring</p></div>
    <div className='card'>
      <p><a href='/handles'>Handle Manager</a> · <a href='/api-configuration'>API Configuration</a> · <a href='/news'>Live News Feed</a></p>
      {message&&<p role='status' style={{color:'#15803d'}}>{message}</p>}
      {error&&<p role='alert' style={{color:'#b91c1c'}}>{error}</p>}
      {!data?<button disabled={busy} onClick={()=>void load()}>Refresh status</button>:<>
        <div className='tl'>
          <div><b>Meta connection</b><p style={{color:data.verified?'#15803d':'#b91c1c'}}>{data.verified?'Business Discovery verified':'Test credentials first'}</p></div>
          <div><b>Collection attempts (24h)</b><p>{data.requests} / 24</p></div>
          <div><b>Minimum interval</b><p>15 minutes per account (manual)</p></div>
          <div><b>Per attempt</b><p>Up to 10 posts</p></div>
        </div>
        <p className='mu'>Read-only Meta requests; no paid third-party API, ads, credit purchases or billing actions. Meta access and rate limits still apply. Only caption text, dates, source links and identifiers for posts from the last 24 hours matching active topics are imported. This development-mode pilot keeps imported news private to the approving administrator. Do not redistribute API data or share it with unapproved users.</p>
        {blocked&&<p role='status' style={{color:'#b45309'}}>Rate-limit backoff until {fmt(data.schedule.blockedUntil)}.</p>}
        {data.requests>=24&&<p role='status' style={{color:'#b45309'}}>The shared 24-hour request cap has been reached. Refresh status later.</p>}
        <h3>Authorize an account and run a manual test</h3>
        <label className='w'>Instagram professional account
          <select value={selected} disabled={busy} onChange={e=>{setSelected(e.target.value);setConsent(false);setError('');setMessage('');}}>
            <option value=''>Select an active Instagram account</option>
            {active.map(h=><option key={h.id} value={h.id}>{h.name} — @{h.target}</option>)}
          </select>
        </label>
        {!active.length&&<p className='mu'>Add an active Instagram handle with its username (not its numeric ID) in Handle Manager first.</p>}
        {chosen&&<p className='mu'>Source: <a target='_blank' rel='noreferrer' href={'https://www.instagram.com/'+chosen.target+'/'}>@{chosen.target}</a> · {authorized?'Authorized':'Not authorized'}</p>}
        {retryAt!==null&&<p className='mu' role='status'>@{chosen?.target} can be manually checked again at {fmt(new Date(retryAt).toISOString())}. You can select a different authorized account now.</p>}
        {!authorized&&<>
          <p><label><input type='checkbox' checked={consent} disabled={!chosen||busy} onChange={e=>setConsent(e.target.checked)}/> I confirm I am authorized to use this Meta token and app for the pilot, this is an eligible public professional account, I have any permission required by Meta and applicable terms for this monitoring and storage, and I understand imported news is retained for up to 30 days.</label></p>
          <button disabled={!chosen||!consent||busy} onClick={()=>void action({action:'authorize',handleId:selected,username:chosen?.target,confirmed:true})}>Authorize account</button>
        </>}
        <p style={{display:'flex',gap:8,flexWrap:'wrap'}}>
          <button className='pb' disabled={!data.verified||!authorized||busy||blocked||cooldown||data.requests>=24} onClick={()=>void action({action:'run',handleId:selected})}>{busy?'Working…':'Run manual sync'}</button>
          <button disabled={busy} onClick={()=>void load()}>Refresh status</button>
        </p>
      </>}
    </div>
    {data&&<>
      <div className='card'>
        <h3>Authorized accounts</h3>
        {!data.authorized.length?<p className='mu'>No accounts authorized yet.</p>:data.authorized.map(c=><div key={c.handle_id} style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12,padding:'12px 0',borderBottom:'1px solid #e5e7eb'}}>
          <div><b>@{c.username}</b><p className='mu'>{c.valid?'Authorized':'Handle changed, disabled, or authorized by another administrator'}</p></div>
          <button disabled={busy} onClick={()=>{if(window.confirm('Revoke this authorization and delete this integration’s imported news for @'+c.username+'?'))void action({action:'revoke',handleId:c.handle_id,confirmed:true});}}>Revoke &amp; remove imports</button>
        </div>)}
        <p className='mu'>Revoke authorization before removing the handle. Only this integration’s news is removed, not unrelated news. Scheduled maintenance also removes imported Instagram news older than 30 days.</p>
      </div>
      <div className='card'>
        <h3>Automatic Instagram sync</h3>
        <div className='tl'>
          <div><b>Schedule</b><p style={{color:data.schedule.enabled?'#15803d':'#b45309'}}>{data.schedule.enabled?'Ready':'Paused'}</p></div>
          <div><b>Last scheduled check</b><p>{fmt(data.schedule.lastCheck)}</p></div>
        </div>
        <p className='mu'>Uses the existing signed scheduler. Automatic attempts are globally paced at 15 minutes, and each account is checked at most once every four hours automatically. Manual attempts for different accounts do not share that cooldown; only one request runs at a time. Shared cap: 24 collection attempts per rolling 24 hours; failed attempts count. High-volume accounts or many handles can result in missed posts. Saving a new token pauses scheduled collection until manually tested and enabled again.</p>
        {!data.schedule.enabled&&<p><label><input type='checkbox' disabled={busy} checked={scheduleConfirm} onChange={e=>setScheduleConfirm(e.target.checked)}/> Enable ongoing collection only for authorized professional accounts under applicable Meta permissions and terms.</label></p>}
        <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
          <button className='pb' disabled={busy||data.schedule.enabled||!data.verified||!scheduleConfirm||!data.authorized.some(c=>c.valid)} onClick={()=>void action({action:'schedule',enabled:true,confirmed:true})}>Enable automatic sync</button>
          <button disabled={busy} onClick={()=>void action({action:'schedule',enabled:false})}>Pause automatic sync</button>
          <button disabled={busy} onClick={()=>void load()}>Refresh status</button>
        </div>
      </div>
      <div className='card'><h3>Recent attempts</h3>
        {!data.attempts.length?<p className='mu'>No Instagram attempts yet.</p>:<div style={{overflowX:'auto'}}><table style={{width:'100%'}}><thead><tr>{['Account','Mode','Started','Status','Examined','Matched','Saved','Duplicates'].map(h=><th key={h} style={{textAlign:'left',padding:8}}>{h}</th>)}</tr></thead><tbody>
          {data.attempts.map(a=><tr key={a.id}><td>@{a.username}</td><td>{a.mode}</td><td>{fmt(a.started_at)}</td><td>{a.status}{a.message&&<div className='mu'>{a.message}</div>}</td><td>{a.examined}</td><td>{a.relevant}</td><td>{a.inserted}</td><td>{a.duplicates}</td></tr>)}
        </tbody></table></div>}
      </div>
    </>}
  </>;
}
