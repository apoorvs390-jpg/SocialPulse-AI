'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { HANDLE_PAGE_SIZE,lastPage } from '@/lib/handle-pagination';

type Channel = {
  id:string; name:string; username:string|null; account_id:string|null;
  active:boolean; last_sync:string|null; last_error:string|null;
};
type Status = {
  configured:boolean; enabled:boolean; retentionReady:boolean; locked:boolean;
  activeHandles:number; searchRequests:number; otherRequests:number; quotaDay:string;
  syncMinutes:number; lastStarted:string|null; lastCompleted:string|null;
  directoryRows:Channel[]; directoryCount:number;
};
type Report = {
  ok:boolean; status:string; requests:number; examined:number; relevant:number;
  inserted:number; duplicates:number; classified:number; refreshed:number; redacted:number;
  topic?:string; handle?:string; errors:string[];
};
const endpoint='/api/integrations/youtube_api';
const formatTime=(value:string|null)=>value?new Date(value).toLocaleString():'Not yet';

export default function YoutubeSync(){
  const [status,setStatus]=useState<Status|null>(null);
  const [report,setReport]=useState<Report|null>(null);
  const [busy,setBusy]=useState(false),[loading,setLoading]=useState(true);
  const [running,setRunning]=useState<string|null>(null);
  const [message,setMessage]=useState('');
  const [search,setSearch]=useState(''),[query,setQuery]=useState('');
  const [page,setPage]=useState(0);
  const version=useRef(0),lock=useRef(false);
  const resultRef=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(report)resultRef.current?.scrollIntoView({behavior:'smooth',block:'nearest'});},[report]);
  const load=useCallback(async()=>{
    const request=++version.current;
    setLoading(true);
    try{
      const params=new URLSearchParams({directory:'1',page:String(page),q:query});
      const response=await fetch(endpoint+'?'+params,{cache:'no-store'});
      const data=await response.json();
      if(!response.ok)throw new Error(data.error||'Unable to read sync status');
      if(request!==version.current)return;
      setStatus(data);setMessage('');
      if(page>lastPage(data.directoryCount))setPage(lastPage(data.directoryCount));
    }catch(e){
      if(request!==version.current)return;
      setStatus(null);setMessage(e instanceof Error?e.message:'Unable to read sync status');
    }finally{if(request===version.current)setLoading(false);}
  },[page,query]);
  useEffect(()=>{void load();},[load]);

  const ready=!!status?.configured&&!!status.enabled&&!!status.retentionReady;
  const disabled=busy||loading||!ready||!!status?.locked;

  async function run(channel?:Channel){
    if(lock.current||disabled||(channel&&!channel.active))return;
    lock.current=true;setBusy(true);setRunning(channel?.id??'rotation');
    setReport(null);setMessage('');
    try{
      const response=await fetch(endpoint,channel?{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({handleId:channel.id})
      }:{method:'POST'});
      const data=await response.json();
      if(typeof data.status!=='string'||!Array.isArray(data.errors))throw new Error(data.error||'Unable to start sync');
      setReport(data);
      await load();
    }catch(e){setMessage(e instanceof Error?e.message:'Sync request failed');}
    finally{setRunning(null);setBusy(false);lock.current=false;}
  }

  return <>
    <div className="card banner"><h1>YouTube news monitoring</h1><p>Monitor saved YouTube channels and collect relevant news using the official YouTube API.</p></div>
    <div className="card">
      <p><a href="/handles">Handle Manager</a>{' · '}<a href="/api-configuration">API Configuration</a>{' · '}<a href="/news">Live News Feed</a></p>
      {message&&<p role="alert" style={{color:'#b91c1c'}}>{message}</p>}
      {!status&&!message&&<p>Loading status…</p>}
      {status&&<>
        <div className="f">
          <div><b>API key</b><p>{status.configured?'Saved':'Missing'}</p></div>
          <div><b>Provider</b><p>{status.enabled?'Enabled':'Disabled'}</p></div>
          <div><b>Metadata refresh</b><p>{status.retentionReady?'Ready':'Setup required'}</p></div>
          <div><b>Active YouTube handles</b><p>{status.activeHandles.toLocaleString()}</p></div>
          <div><b>Sync interval</b><p>{status.syncMinutes} min</p></div>
          <div><b>Last completed attempt</b><p>{formatTime(status.lastCompleted)}</p></div>
        </div>
        <p className="mu">Quota day: {status.quotaDay} (Pacific Time). Search requests: {status.searchRequests}. Other requests: {status.otherRequests}. Local limits do not include calls outside SocialPulse.</p>
        {status.locked&&<p>Another YouTube sync may be running. Refresh status after it finishes.</p>}
        {!ready&&<p>Save and enable your YouTube Data API key and finish metadata setup before syncing.</p>}
        <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
          <button className="pb" disabled={disabled} onClick={()=>void run()}>{running==='rotation'?'Synchronising…':'Sync YouTube now (rotate)'}</button>
          <button disabled={busy||loading} onClick={()=>void load()}>Refresh status</button>
        </div>
        <p className="mu">Rotating sync checks one due channel plus a topic search when due. To check a particular channel, use its Sync button below. Manual checks still respect API quotas, job locking, topic filters and metadata maintenance.</p>
      </>}
      {!status&&message&&<button disabled={busy||loading} onClick={()=>void load()}>Refresh status</button>}
    </div>
    {status&&<div className="card">
      <h3>Saved YouTube channels ({status.directoryCount.toLocaleString()})</h3>
      <p className="mu">All saved channels can be found here, including inactive ones. Add or edit channels in <a href="/handles">Handle Manager</a>.</p>
      <form style={{display:'flex',gap:8,alignItems:'end',flexWrap:'wrap',marginBottom:12}} onSubmit={e=>{e.preventDefault();setPage(0);setQuery(search.trim());}}>
        <label>Search channels<input value={search} disabled={busy||loading} maxLength={200} placeholder="Name, username or channel ID" onChange={e=>setSearch(e.target.value)}/></label>
        <button type="submit" disabled={busy||loading}>Search</button>
        <button type="button" disabled={busy||loading} onClick={()=>{setSearch('');setQuery('');setPage(0);}}>Clear</button>
      </form>
      {loading?<p>Loading channels…</p>:!status.directoryRows.length?<p>No matching YouTube channels. Add a channel or try another search.</p>:<div style={{overflowX:'auto'}}>
        <table style={{width:'100%',minWidth:640,textAlign:'left'}}>
          <thead><tr>{['Channel','Identifier','Status','Last successful sync','Actions'].map(t=><th key={t} style={{padding:8}}>{t}</th>)}</tr></thead>
          <tbody>{status.directoryRows.map(h=><tr key={h.id} style={{borderTop:'1px solid #e5e7eb'}}>
            <td style={{padding:8}}><b>{h.name}</b></td>
            <td style={{padding:8,overflowWrap:'anywhere'}}>{h.account_id||h.username||'Missing identifier'}</td>
            <td style={{padding:8,color:h.active?'#15803d':'#64748b'}}>{h.active?'Active':'Inactive'}</td>
            <td style={{padding:8}}>{formatTime(h.last_sync)}{h.last_error&&<div className="mu" style={{color:'#b91c1c',maxWidth:300,overflowWrap:'anywhere'}}>{h.last_error}</div>}</td>
            <td style={{padding:8}}><button className="pb" disabled={disabled||!h.active} onClick={()=>void run(h)}>{running===h.id?'Synchronising…':'Sync channel'}</button></td>
          </tr>)}</tbody>
        </table>
      </div>}
      <div style={{display:'flex',justifyContent:'space-between',gap:8,flexWrap:'wrap',marginTop:12}}>
        <span className="mu">{status.directoryCount?'Showing '+(page*HANDLE_PAGE_SIZE+1)+'–'+Math.min(status.directoryCount,(page+1)*HANDLE_PAGE_SIZE)+' of '+status.directoryCount.toLocaleString():'No channels'}</span>
        <div style={{display:'flex',gap:8,alignItems:'center'}}>
          <button disabled={busy||loading||page===0} onClick={()=>setPage(p=>p-1)}>Previous</button>
          <span>Page {page+1} of {lastPage(status.directoryCount)+1}</span>
          <button disabled={busy||loading||page>=lastPage(status.directoryCount)} onClick={()=>setPage(p=>p+1)}>Next</button>
        </div>
      </div>
    </div>}
    {report&&<div ref={resultRef} className="card" role="status">
      <h3>Sync result: {report.status.replace(/_/g,' ')}</h3>
      {report.topic&&<p>Search topic: {report.topic}</p>}
      {report.handle&&<p>Channel: {report.handle}</p>}
      <div className="f">
        {[
          ['API requests reserved',report.requests],['Videos examined',report.examined],
          ['Topic matches',report.relevant],['New videos saved',report.inserted],
          ['Duplicates skipped',report.duplicates],['Articles classified',report.classified],
          ['Metadata refreshed',report.refreshed],['Metadata expired',report.redacted]
        ].map(([label,value])=><div key={label}><b>{label}</b><p>{value??0}</p></div>)}
      </div>
      {report.errors.length>0&&<ul>{report.errors.map((error,i)=><li key={i}>{error}</li>)}</ul>}
      <p><a href="/news">Check the Live News Feed</a></p>
    </div>}
  </>;
}
