'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

type Handle = { id: string; name: string; page: string | null; active: boolean };
type Attempt = { id: string; handle_name: string; page_url: string; status: string; started_at: string; finished_at: string | null; examined: number; relevant: number; inserted: number; duplicates: number; message: string | null };
type Status = { verified: boolean; handles: Handle[]; attempts: Attempt[]; reservedCents: number };
const endpoint = '/api/facebook-sync';
const pending = (a: Attempt) => ['reserved','started','unknown'].includes(a.status);
const money = (cents: number) => '$' + (cents / 100).toFixed(2);

export default function FacebookSync() {
  const [data, setData] = useState<Status | null>(null);
  const [selected, setSelected] = useState('');
  const [authorized, setAuthorized] = useState(false);
  const [freePlan, setFreePlan] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [closeConfirmed, setCloseConfirmed] = useState(false);
  const lock = useRef(false);
  const load = useCallback(async () => {
    try {
      const r = await fetch(endpoint,{cache:'no-store'});
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Could not load status');
      setData(j);
      setError('');
    } catch(e) {
      setData(null);
      setError(e instanceof Error ? e.message : 'Could not load status');
    }
  },[]);
  useEffect(() => { void load(); },[load]);
  const handles = (data?.handles || []).filter(h => h.active && h.page);
  const h = handles.find(h => h.id === selected);
  const unresolved = data?.attempts.find(pending);
  const latest = data?.attempts[0];
  const cooling = !!latest && Date.now() - Date.parse(latest.started_at) < 900000;
  const closeReady = !!unresolved && Date.now() - Date.parse(unresolved.started_at) >= 900000;
  const ready = !!data?.verified && !!h && authorized && freePlan && !unresolved && !cooling && (data?.reservedCents ?? 450) < 450;

  async function request(body: object) {
    if (lock.current) return;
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
        <p>Manual collection from authorized public Facebook Pages. Automatic scheduling is off.</p>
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
          <h3>Start a manual test</h3>
          <div className="f">
            <label className="w">Facebook Page
              <select value={selected} disabled={busy} onChange={e=>{setSelected(e.target.value);setAuthorized(false);setFreePlan(false);}}>
                <option value="">Select an active Facebook Page</option>
                {handles.map(h=><option key={h.id} value={h.id}>{h.name} — {h.page}</option>)}
              </select>
            </label>
          </div>
          {!handles.length&&<p className="mu">Add an active Facebook Page with its official Page URL in Handle Manager first.</p>}
          {h&&<p className="mu">Source: {h.page}</p>}
          <label style={{display:'flex',alignItems:'flex-start',gap:9,margin:'12px 0'}}><input type="checkbox" style={{width:16,height:16,flexShrink:0}} checked={authorized} disabled={busy||!h} onChange={e=>setAuthorized(e.target.checked)} />I have permission to collect posts automatically from this public Facebook Page, including any permission required by Meta, and will use the data in accordance with applicable terms. This is not a personal profile or group.</label>
          <label style={{display:'flex',alignItems:'flex-start',gap:9,margin:'12px 0'}}><input type="checkbox" style={{width:16,height:16,flexShrink:0}} checked={freePlan} disabled={busy||!h} onChange={e=>setFreePlan(e.target.checked)} />I checked that this Apify account is on the free plan with its $5 usage limit and no paid billing.</label>
          <p className="mu">Only text posts from the last 24 hours matching active news topics are saved. No comments, private data or media downloads. Reading a completed run does not start a new Actor.</p>
          {unresolved&&<p>Resolve the pending attempt below before starting another.</p>}
          {!unresolved&&cooling&&<p>Wait 15 minutes after the last attempt, then refresh status.</p>}
          {data.reservedCents>=450&&<p>Reservation limit reached. No new attempts until older reservations expire.</p>}
          <button className="pb" disabled={busy||!ready} onClick={start}>{busy?'Working…':'Start one test run'}</button>{' '}
          <button disabled={busy} onClick={()=>void load()}>Refresh status</button>
        </>}
      </div>
      {unresolved&&<div className="card">
        <h3>Pending attempt — {unresolved.handle_name}</h3>
        <p>Status: {unresolved.status}. {unresolved.message}</p>
        {unresolved.status==='started'&&<button className="pb" disabled={busy} onClick={()=>void request({action:'poll',attemptId:unresolved.id})}>Check result / import</button>}
        <p><a href="https://console.apify.com/actors/runs" target="_blank" rel="noreferrer">Check Apify Runs</a></p>
        {closeReady&&<>
          <p className="mu">If the result cannot be retrieved, you may close this attempt manually after checking that it is not running in Apify. The reserved amount will not be refunded in SocialPulse.</p>
          <label style={{display:'flex',gap:8,alignItems:'center',marginBottom:10}}><input type="checkbox" style={{width:16,height:16}} checked={closeConfirmed} disabled={busy} onChange={e=>setCloseConfirmed(e.target.checked)} />I checked Apify and this attempt is no longer running.</label>
          <button disabled={busy||!closeConfirmed} onClick={()=>void request({action:'close',attemptId:unresolved.id,confirmed:true})}>Close unresolved attempt</button>
        </>}
      </div>}
      {data&&<div className="card" style={{overflowX:'auto'}}>
        <h3>Recent attempts</h3>
        {!data.attempts.length?<p className="mu">No manual attempts yet.</p>:<table style={{width:'100%',minWidth:680,textAlign:'left',borderCollapse:'collapse'}}>
          <thead><tr>{['Page','Started','Status','Examined','Matched','Saved','Duplicates'].map(x=><th key={x} style={{padding:8}}>{x}</th>)}</tr></thead>
          <tbody>{data.attempts.slice(0,15).map(a=><tr key={a.id} style={{borderTop:'1px solid #e2e8f0'}}>
            <td style={{padding:8}}>{a.handle_name}</td><td>{new Date(a.started_at).toLocaleString()}</td><td>{a.status}</td><td>{a.examined}</td><td>{a.relevant}</td><td>{a.inserted}</td><td>{a.duplicates}</td>
          </tr>)}</tbody>
        </table>}
      </div>}
    </div>
  );
}
