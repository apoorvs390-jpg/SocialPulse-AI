'use client';
import { useCallback, useEffect, useState } from 'react';
import { supabaseBrowser } from '@/lib/supabase-browser';

const sup = supabaseBrowser();

export default function Feeds() {
  const [rows, setRows] = useState<any[]>([]), [role, setRole] = useState(''), [msg, setMsg] = useState(''), [f, setF] = useState({ name: '', url: '', category: '', interval_minutes: '60' });
  const admin = role === 'admin';
  const load = useCallback(async () => { const { data, error } = await sup.from('rss_feeds').select('*').order('name'); if (error) setMsg(error.message); else setRows(data || []); }, []);
  useEffect(() => { load(); (async () => { const { data: { user } } = await sup.auth.getUser(); if (user) { const { data: p } = await sup.from('profiles').select('role').eq('id', user.id).single(); setRole(p?.role || ''); } })(); }, [load]);
  async function add() {
    if (!f.name.trim() || !/^https:\/\//i.test(f.url.trim())) return setMsg('Name and an https:// feed URL are required.');
    const { error } = await sup.from('rss_feeds').insert({ name: f.name.trim(), url: f.url.trim(), category: f.category || null, interval_minutes: parseInt(f.interval_minutes) || 60 });
    if (error) setMsg(error.code === '23505' ? 'This feed URL already exists.' : error.message); else { setMsg(''); setF({ name: '', url: '', category: '', interval_minutes: '60' }); load(); }
  }
  async function sync() { setMsg('Syncing\u2026'); const r = await fetch('/api/sync', { method: 'POST' }), j = await r.json(); setMsg(r.ok ? `Feeds: ${j.feeds}, new items: ${j.inserted}, skipped: ${j.skipped}, errors: ${j.errors}` : j.error); load(); }
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (
    <>
      <div className='card'>
        <h3>RSS Feeds</h3>
        <p className='mu'>The background worker reads active feeds on schedule. The first sync of a feed keeps only the last 24 hours. Duplicates (same URL) are skipped. {admin ? '' : 'Only administrators can change feeds.'}</p>
        {admin && <><div className='f'><label>Name<input value={f.name} onChange={set('name')} /></label><label className='w'>Feed URL (https)<input value={f.url} onChange={set('url')} /></label><label>Category<input value={f.category} onChange={set('category')} /></label><label>Every (min)<input type='number' value={f.interval_minutes} onChange={set('interval_minutes')} /></label></div>
          <p><button className='pb' onClick={add}>Add feed</button> <button onClick={sync}>Sync now</button></p></>}
        <p className='mu'>{msg}</p>
      </div>
      <div className='card' style={{ marginTop: 16 }}>{rows.length ? rows.map((r) => (
        <div className='item' key={r.id}><b>{r.name}</b> <span className='mu'>{r.url}</span><div className='mu'>Every {r.interval_minutes} min · last sync: {r.last_sync ? new Date(r.last_sync).toLocaleString() : 'never'}{r.last_error ? ` · error: ${r.last_error}` : ''}</div>
          {admin && <><button className='sm' onClick={async () => { await sup.from('rss_feeds').update({ active: !r.active }).eq('id', r.id); load(); }}>{r.active ? 'Disable' : 'Enable'}</button> <button className='sm' onClick={async () => { if (confirm('Delete feed?')) { await sup.from('rss_feeds').delete().eq('id', r.id); load(); } }}>Delete</button></>}</div>
      )) : <div className='em'>No feeds yet.</div>}</div>
    </>
  );
}
