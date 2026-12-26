'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {lastPage} from '@/lib/handle-pagination';

type Handle = { id: string; name: string; page: string | null; active: boolean };
type Attempt = { id: string; handle_name: string; page_url: string; status: string; trigger_mode: 'manual'|'auto'; started_at: string; finished_at: string | null; examined: number; relevant: number; inserted: number; duplicates: number; message: string | null };
type Consent = {handleId:string;page:string;authorizedAt:string;valid:boolean};
type Auto = {enabled:boolean;reason:string;confirmedUntil:string|null;lastCheckedAt:string|null;lastStatus:string|null;consents:Consent[];selectedConsents:Consent[];consentCount:number;validCount:number};
type Status = { verified: boolean; handles: Handle[];handleCount:number; attempts: Attempt[]; reservedCents: number; auto:Auto };
const endpoint = '/api/facebook-sync';
const pending = (a: Attempt) => ['reserved','started','unknown'].includes(a.status);
const autoLabels:Record<string,string>={paused:'Paused',ready:'Ready',confirmation_expired:'Free-plan confirmation expired',credential_changed:'Token changed or unverified',awaiting_cron:'Awaiting scheduled sync',daily_wait:'Waiting for the next daily slot',budget_reached:'Reservation limit reached',check_previous_run:'Resolve previous run',no_authorized_pages:'No authorized active Pages',started:'Actor started',complete:'Import completed',cancelled:'Import cancelled',failed:'Actor failed',poll_error:'Could not check run',reservation_error:'Reservation failed',database_error:'Database unavailable',error:'Sync error'};
const autoLabel=(s:string|null)=>s?(autoLabels[s]||s.replace(/_/g,' ')):'Not checked yet';
const money = (cents: number) => '$' + (cents / 100).toFixed(2);

export default function FacebookSync() {
  const [data, setData] = useState<Status | null>(null);
  const [selected, setSelected] = useState('');
  const [authorized, setAuthorized] = useState(false);
  const [freePlan, setFreePlan] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [autoSelected,setAutoSelected]=useState('');
  const [autoAuthorized,setAutoAuthorized]=useState(false);
  const [autoFreePlan,setAutoFreePlan]=useState(false);
  const [closeConfirmed, setCloseConfirmed] = useState(false);
  const lock = useRef(false);
  const version=useRef(0);
  const [loading,setLoading]=useState(true);
  const [page,setPage]=useState(0),[authPage,setAuthPage]=useState(0);
  const [search,setSearch]=useState(''),[query,setQuery]=useState('');
  function clearSelections(){setSelected('');setAutoSelected('');setAuthorized(false);setFreePlan(false);setAutoAuthorized(false);}

  const load = useCallback(async () => {
    const request=++version.current;
    setLoading(true);
    try {
      const params=new URLSearchParams({q:query,page:String(page),authPage:String(authPage)});
      const r = await fetch(endpoint+'?'+params,{cache:'no-store'});
      const j = await r.json();
      if(request!==version.current)return;
      if (!r.ok) throw new Error(j.error || 'Could not load status');
      setData(j);
      if(page>lastPage(j.handleCount))setPage(lastPage(j.handleCount));
      if(authPage>lastPage(j.auto.consentCount))setAuthPage(lastPage(j.auto.consentCount));
      setError('');
    } catch(e) {
      if(request!==version.current)return;
      setData(null);
      setError(e instanceof Error ? e.message : 'Could not load status');
    } finally {if(request===version.current)setLoading(false);}
  },[query,page,authPage]);
  useEffect(() => { void load(); },[load]);
  const handles = (data?.handles || []).filter(h => h.active && h.page);
  const h = handles.find(h => h.id === selected);
  const autoHandle=handles.find(x=>x.id===autoSelected);
  const auto=data?.auto;
  const unresolved = data?.attempts.find(pending);
  const latest = data?.attempts[0];
  const cooling = !!latest && Date.now() - Date.parse(latest.started_at) < 900000;
  const closeReady = !!unresolved && Date.now() - Date.parse(unresolved.started_at) >= 900000;
  const ready = !!data?.verified && !!h && authorized && freePlan && !unresolved && !cooling && (data?.reservedCents ?? 450) < 450;

  async function request(body: object) {
    if (lock.current||loading) return;
    lock.current = true;
    setBusy(true); setMessage(''); setError('');
    try {
      const r = await fetch(endpoint,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
      });
      const j = await r.json();
      if (!r.ok) setMessage(j.error || 'Request failed. Check run status before retrying.');
      else if (j.status === 'complete') setMessage('Completed: ' + j.examined + ' posts examined, ' + j.relevant + ' topic matches, ' + j.inserted + ' saved, ' + j.duplicates + ' duplicates skipped.');
      else setMessage(j.message || 'Attempt status: ' + j.status);
    } catch {
      setMessage('Connection interrupted. Refresh status and check Apify Runs before starting another attempt.');
    } finally {
      await load();
      lock.current = false; setBusy(false); setCloseConfirmed(false);
    }
  }
  function start() {
    if (!ready || !h || busy) return;
    setAuthorized(false); setFreePlan(false);
    void request({action:'start',handleId:h.id,page:h.page,authorized:true,freePlan:true});
  }

  return (
    <div style={{display:'grid',gap:16}}>
      <div className="card banner">
        <h1>Facebook news monitoring</h1>
        <p>Collect news from authorized public Facebook Pages. Manual and optional automatic sync.</p>
      </div>
      <div className="card">
        <p><a href="/handles">Handle Manager</a>{' · '}<a href="/api-configuration">API Configuration</a>{' · '}<a href="/news">Live News Feed</a></p>
        {error && <p role="alert" style={{color:'#b91c1c'}}>{error}</p>}
        {message && <p role="status" style={{padding:12,background:'#f1f5f9',borderRadius:8}}>{message}</p>}
        {!data && !error && <p>Loading status…</p>}
        {data && <>
          <div className="f">
            <div><b>Apify token</b><p style={{color:data.verified?'#166534':'#92400e'}}>{data.verified?'Verified':'Save and test first'}</p></div>
            <div><b>Reserved maximum (31 days)</b><p>{money(data.reservedCents)} / $4.50</p></div>
            <div><b>One manual attempt</b><p>Up to 5 posts · $0.10 run cap</p></div>
            <div><b>Minimum interval</b><p>15 minutes</p></div>
          </div>
          <p className="mu">The reservation is a conservative maximum for runs initiated by SocialPulse, not your actual Apify balance. Failed attempts still count. Keep your Apify account on its free plan with the $5 monthly platform limit. Other Apify usage is not included here. <a href="https://console.apify.com/billing/limits" target="_blank" rel="noreferrer">Check Apify limits</a>.</p>
          <div style={{height:8,background:'#e2e8f0',borderRadius:8,overflow:'hidden',margin:'12px 0 20px'}}><div style={{height:'100%',width:Math.min(100,100*data.reservedCents/450)+'%',background:'#5545df'}} /></div>
          <h3>Find any saved Facebook Page</h3>
          <form style={{display:'flex',gap:8,alignItems:'end',flexWrap:'wrap'}} onSubmit={e=>{e.preventDefault();clearSelections();setPage(0);setQuery(search.trim());}}>
            <label>Search active Pages<input value={search} disabled={busy||loading} maxLength={200} onChange={e=>setSearch(e.target.value)} placeholder='Name or username'/></label>
            <button type='submit' disabled={busy||loading}>Search</button>
            <button type='button' disabled={busy||loading} onClick={()=>{clearSelections();setSearch('');setQuery('');setPage(0);}}>Clear</button>
          </form>
          <p className='mu'>{data.handleCount.toLocaleString()} matching active Pages · Page {page+1} of {lastPage(data.handleCount)+1}. The same page and search apply to both selectors below.</p>
          <div style={{display:'flex',gap:8}}>
            <button disabled={busy||loading||page===0} onClick={()=>{clearSelections();setPage(p=>p-1);}}>Previous Pages</button>
            <button disabled={busy||loading||page>=lastPage(data.handleCount)} onClick={()=>{clearSelections();setPage(p=>p+1);}}>Next Pages</button>
          </div>
          <h3>Start a manual test</h3>
          <div className="f">
            <label className="w">Facebook Page
              <select value={selected} disabled={busy||loading} onChange={e=>{setSelected(e.target.value);setAuthorized(false);setFreePlan(false);}}>
                <option value="">Select an active Facebook Page</option>
                {handles.map(h=><option key={h.id} value={h.id}>{h.name} — {h.page}</option>)}
              </select>
            </label>
          </div>
          {!handles.length&&<p className="mu">No eligible Facebook Pages on this page. Try another search or add an official Page URL in Handle Manager.</p>}
          {h&&<p className="mu">Source: {h.page}</p>}
          <label style={{display:'flex',alignItems:'flex-start',gap:9,margin:'12px 0'}}><input type="checkbox" style={{width:16,height:16,flexShrink:0}} checked={authorized} disabled={busy||loading||!h} onChange={e=>setAuthorized(e.target.checked)} />I have permission to collect posts automatically from this public Facebook Page, including any permission required by Meta, and will use the data in accordance with applicable terms. This is not a personal profile or group.</label>
          <label style={{display:'flex',alignItems:'flex-start',gap:9,margin:'12px 0'}}><input type="checkbox" style={{width:16,height:16,flexShrink:0}} checked={freePlan} disabled={busy||loading||!h} onChange={e=>setFreePlan(e.target.checked)} />I checked that this Apify account is on the free plan with its $5 usage limit and no paid billing.</label>
          <p className="mu">Only text posts from the last 24 hours matching active news topics are saved. No comments, private data or media downloads. Reading a completed run does not start a new Actor.</p>
          {unresolved&&<p>Resolve the pending attempt below before starting another.</p>}
          {!unresolved&&cooling&&<p>Wait 15 minutes after the last attempt, then refresh status.</p>}
          {data.reservedCents>=450&&<p>Reservation limit reached. No new attempts until older reservations expire.</p>}
          <button className="pb" disabled={busy||loading||!ready} onClick={start}>{busy?'Working…':'Start one test run'}</button>{' '}
          <button disabled={busy||loading} onClick={()=>void load()}>Refresh status</button>
        </>}
      </div>
      {data&&auto&&<div className="card">
        <h3>Automatic Facebook sync</h3>
        <div className="f">
          <div><b>Schedule</b><p style={{color:auto.enabled&&auto.reason==='ready'?'#166534':'#92400e'}}>{auto.enabled?autoLabel(auto.reason):'Paused'}</p></div>
          <div><b>Free-plan confirmation valid until</b><p>{auto.confirmedUntil?new Date(auto.confirmedUntil).toLocaleString():'Not confirmed'}</p></div>
          <div><b>Last automatic check</b><p>{auto.lastCheckedAt?new Date(auto.lastCheckedAt).toLocaleString():'Not checked yet'}</p></div>
          <div><b>Last outcome</b><p>{autoLabel(auto.lastStatus)}</p></div>
        </div>
        <p className="mu">At most one automatic run every 24 hours across all authorized Pages, using the existing scheduled sync. Pages rotate by least recent attempt. Manual attempts delay the next automatic run. Up to 5 text posts from the previous 24 hours are examined per run, so some posts may be missed, especially with multiple Pages.</p>
        <h4>Authorize a Page</h4>
        <label className="w">Facebook Page
          <select value={autoSelected} disabled={busy||loading} onChange={e=>{setAutoSelected(e.target.value);setAutoAuthorized(false);}}>
            <option value="">Select an active Facebook Page</option>
            {handles.map(x=><option key={x.id} value={x.id}>{x.name} — {x.page}</option>)}
          </select>
        </label>
        <label style={{display:'flex',alignItems:'flex-start',gap:9,margin:'12px 0'}}>
          <input type="checkbox" style={{width:16,height:16,flexShrink:0}} checked={autoAuthorized} disabled={busy||loading||!autoHandle} onChange={e=>setAutoAuthorized(e.target.checked)} />
          I have permission for automated collection from this public Facebook Page, including any permission required by Meta. This is not a personal profile or group.
        </label>
        <button disabled={busy||loading||!autoHandle||!autoAuthorized||!!auto.selectedConsents.find(c=>c.handleId===autoHandle?.id&&c.valid)} onClick={()=>{if(autoHandle&&autoAuthorized){setAutoAuthorized(false);void request({action:'auto_consent',handleId:autoHandle.id,page:autoHandle.page,allowed:true,authorized:true});}}}>Authorize for automatic sync</button>
        <h4>Authorized Pages ({auto.consentCount.toLocaleString()})</h4>
        {!auto.consents.length?<p className="mu">No authorized Pages on this page.</p>:auto.consents.map(c=><div key={c.handleId} style={{display:'flex',gap:12,flexWrap:'wrap',alignItems:'center',padding:'8px 0',borderBottom:'1px solid #e2e8f0'}}>
          <div style={{flex:1}}>{data.handles.find(x=>x.id===c.handleId)?.name||c.page} — {c.valid?'Authorized':'Inactive or changed; authorize again'}<p className="mu">{c.page}</p></div>
          <button disabled={busy||loading} onClick={()=>void request({action:'auto_consent',handleId:c.handleId,allowed:false})}>Revoke</button>
        </div>)}
        <div style={{display:'flex',gap:8,alignItems:'center',marginTop:12}}>
          <button disabled={busy||loading||authPage===0} onClick={()=>setAuthPage(p=>p-1)}>Previous</button>
          <span>Page {authPage+1} of {lastPage(auto.consentCount)+1}</span>
          <button disabled={busy||loading||authPage>=lastPage(auto.consentCount)} onClick={()=>setAuthPage(p=>p+1)}>Next</button>
        </div>
        <h4>Enable or pause</h4>
        <label style={{display:'flex',alignItems:'flex-start',gap:9,margin:'12px 0'}}>
          <input type="checkbox" style={{width:16,height:16,flexShrink:0}} checked={autoFreePlan} disabled={busy||loading} onChange={e=>setAutoFreePlan(e.target.checked)} />
          I checked my Apify account is on the Free plan with its $5 limit and no paid billing. I will not upgrade or enable paid billing while automatic collection is active.
        </label>
        <p className="mu"><a href="https://console.apify.com/billing/limits" target="_blank" rel="noreferrer">Check Apify limits</a>. Confirm again every 30 days or after replacing the token. The shared $4.50 reservation cap is not a live Apify balance; other account usage is not included.</p>
        <button className="pb" disabled={busy||loading||!data.verified||!autoFreePlan||auto.validCount===0} onClick={()=>{setAutoFreePlan(false);void request({action:'auto_schedule',enabled:true,freePlan:true});}}>{auto.enabled?'Renew free-plan confirmation':'Enable automatic sync'}</button>{' '}
        <button disabled={busy||loading||!auto.enabled} onClick={()=>void request({action:'auto_schedule',enabled:false})}>Pause automatic sync</button>{' '}
        <button disabled={busy||loading} onClick={()=>void load()}>Refresh status</button>
        <p className="mu">Pausing prevents future automatic reservations. A run already reserved or started may finish. Check pending attempts below.</p>
      </div>}
      {unresolved&&<div className="card">
        <h3>Pending attempt — {unresolved.handle_name}</h3>
        <p>Status: {unresolved.status} ({unresolved.trigger_mode==='auto'?'Automatic':'Manual'}). {unresolved.message}</p>
        {unresolved.status==='started'&&<button className="pb" disabled={busy||loading} onClick={()=>void request({action:'poll',attemptId:unresolved.id})}>Check result / import</button>}
        <p><a href="https://console.apify.com/actors/runs" target="_blank" rel="noreferrer">Check Apify Runs</a></p>
        {closeReady&&<>
          <p className="mu">If the result cannot be retrieved, you may close this attempt manually after checking that it is not running in Apify. The reserved amount will not be refunded in SocialPulse.</p>
          <label style={{display:'flex',gap:8,alignItems:'center',marginBottom:10}}><input type="checkbox" style={{width:16,height:16}} checked={closeConfirmed} disabled={busy||loading} onChange={e=>setCloseConfirmed(e.target.checked)} />I checked Apify and this attempt is no longer running.</label>
          <button disabled={busy||loading||!closeConfirmed} onClick={()=>void request({action:'close',attemptId:unresolved.id,confirmed:true})}>Close unresolved attempt</button>
        </>}
      </div>}
      {data&&<div className="card" style={{overflowX:'auto'}}>
        <h3>Recent attempts</h3>
        {!data.attempts.length?<p className="mu">No attempts yet.</p>:<table style={{width:'100%',minWidth:680,textAlign:'left',borderCollapse:'collapse'}}>
          <thead><tr>{['Page','Mode','Started','Status','Examined','Matched','Saved','Duplicates'].map(x=><th key={x} style={{padding:8}}>{x}</th>)}</tr></thead>
          <tbody>{data.attempts.slice(0,15).map(a=><tr key={a.id} style={{borderTop:'1px solid #e2e8f0'}}>
            <td style={{padding:8}}>{a.handle_name}</td><td>{a.trigger_mode==='auto'?'Automatic':'Manual'}</td><td>{new Date(a.started_at).toLocaleString()}</td><td>{a.status}</td><td>{a.examined}</td><td>{a.relevant}</td><td>{a.inserted}</td><td>{a.duplicates}</td>
          </tr>)}</tbody>
        </table>}
      </div>}
    </div>
  );
}
