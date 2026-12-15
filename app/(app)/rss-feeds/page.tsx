'use client';
import { useCallback, useEffect, useState } from 'react';
import { supabaseBrowser } from '@/lib/supabase-browser';

const sup = supabaseBrowser();

export default function Feeds() {
  const [rows, setRows] = useState<any[]>([]), [role, setRole] = useState(''), [msg, setMsg] = useState(''), [f, setF] = useState({ name: '', url: '', category: '', interval_minutes: '60' });
  const [prog, setProg] = useState<{ done: number; total: number } | null>(null), [syncing, setSyncing] = useState(false);
  const admin = role === 'admin';
  const load = useCallback(async () => { const { data, error } = await sup.from('rss_feeds').select('*').order('name'); if (error) setMsg(error.message); else setRows(data || []); }, []);
  useEffect(() => { load(); (async () => { const { data: { user } } = await sup.auth.getUser(); if (user) { const { data: p } = await sup.from('profiles').select('role').eq('id', user.id).single(); setRole(p?.role || ''); } })(); }, [load]);
  async function add() {
    if (!f.name.trim() || !/^https:\/\//i.test(f.url.trim())) return setMsg('Name and an https:// feed URL are required.');
    const { error } = await sup.from('rss_feeds').insert({ name: f.name.trim(), url: f.url.trim(), category: f.category || null, interval_minutes: parseInt(f.interval_minutes) || 60 });
    if (error) setMsg(error.code === '23505' ? 'This feed URL already exists.' : error.message); else { setMsg(''); setF({ name: '', url: '', category: '', interval_minutes: '60' }); load(); }
  }
  // Runs the sync in server-side batches (each well under the 60 s limit) and repeats until every feed has been tried once.
  async function sync() {
    setSyncing(true); setMsg('Starting…'); setProg(null);
    let since: number | null = null;
    const t = { processed: 0, inserted: 0, duplicates: 0, stale: 0, failed: 0 };
    try {
      for (let round = 0; round < 30; round++) {
        const r = await fetch('/api/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ since }) });
        const j = await r.json().catch(() => ({}));
        if (r.status === 409) { setMsg('Another synchronization is already running. Please wait a minute and try again.'); break; }
        if (!r.ok) { setMsg(j.error || 'Synchronization failed.'); break; }
        since = j.cycleStart;
        t.processed += j.processed; t.inserted += j.inserted; t.duplicates += j.duplicates; t.stale += j.stale; t.failed += j.failed;
        const total = t.processed + j.remaining;
        setProg({ done: t.processed, total });
        setMsg(`${t.processed} of ${total} feeds checked · ${t.inserted} new articles · ${t.duplicates} duplicates skipped · ${t.stale} older than the window · ${t.failed} feeds failed${j.done ? ' · finished' : ''}`);
        if (j.done || j.processed === 0) break;
      }
    } catch { setMsg('The request was interrupted. Click Sync now again to continue where it stopped.'); }
    setSyncing(false); load();
  }
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const pending = rows.filter((r) => r.active && !r.last_attempt_at).length;
  return (
    <>
      <div className='card'>
        <h3>RSS Feeds</h3>
        <p className='mu'>The background worker reads feeds in small parallel batches, most overdue first. A feed's first sync keeps only the last 24 hours. Duplicates (same URL) are skipped. A feed is marked synchronised only when its articles were actually saved. {admin ? '' : 'Only administrators can change feeds.'}</p>
        {admin && <><div className='f'><label>Name<input value={f.name} onChange={set('name')} /></label><label className='w'>Feed URL (https)<input value={f.url} onChange={set('url')} /></label><label>Category<input value={f.category} onChange={set('category')} /></label><label>Every (min)<input type='number' value={f.interval_minutes} onChange={set('interval_minutes')} /></label></div>
          <p><button className='pb' onClick={add}>Add feed</button> <button onClick={sync} disabled={syncing}>{syncing ? 'Syncing…' : 'Sync now'}</button></p></>}
        {prog && <div aria-hidden style={{ height: 8, background: '#E2E8F0', borderRadius: 4, overflow: 'hidden' }}><div style={{ width: `${prog.total ? (prog.done / prog.total) * 100 : 0}%`, height: 8, background: '#4F46E5' }} /></div>}
        <p className='mu' role='status'>{msg}{!msg && rows.length > 0 ? `${rows.length} feeds · ${pending} never attempted yet` : ''}</p>
      </div>
      <div className='card' style={{ marginTop: 16 }}>{rows.length ? rows.map((r) => (
        <div className='item' key={r.id}><b>{r.name}</b> <span className='mu'>{r.url}</span><div className='mu'>Every {r.interval_minutes} min · last synchronised: {r.last_sync ? new Date(r.last_sync).toLocaleString() : 'never'}{r.last_attempt_at && r.last_attempt_at !== r.last_sync ? ` · last tried: ${new Date(r.last_attempt_at).toLocaleString()}` : ''}{r.failure_count > 0 ? ` · failing (${r.failure_count} in a row, retries back off)` : ''}{r.last_error ? ` · error: ${r.last_error}` : ''}</div>
          {admin && <><button className='sm' onClick={async () => { await sup.from('rss_feeds').update({ active: !r.active }).eq('id', r.id); load(); }}>{r.active ? 'Disable' : 'Enable'}</button> <button className='sm' onClick={async () => { if (confirm('Delete feed?')) { await sup.from('rss_feeds').delete().eq('id', r.id); load(); } }}>Delete</button></>}</div>
      )) : <div className='em'>No feeds yet.</div>}</div>
    </>
  );
}
