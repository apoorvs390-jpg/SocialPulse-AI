'use client';
import { useCallback, useEffect, useState } from 'react';
import { supabaseBrowser } from '@/lib/supabase-browser';

const sup = supabaseBrowser();

export default function Topics() {
  const [rows, setRows] = useState<any[]>([]), [role, setRole] = useState(''), [q, setQ] = useState(''), [msg, setMsg] = useState(''), [nn, setNn] = useState('');
  const canEdit = role === 'admin' || role === 'editor';
  const load = useCallback(async () => {
    const { data, error } = await sup.from('topics').select('*,topic_keywords(id,keyword,is_excluded)').order('position', { nullsFirst: false });
    if (error) setMsg(error.message); else setRows(data || []);
  }, []);
  useEffect(() => {
    load();
    (async () => { const { data: { user } } = await sup.auth.getUser(); if (user) { const { data: p } = await sup.from('profiles').select('role').eq('id', user.id).single(); setRole(p?.role || ''); } })();
  }, [load]);
  const done = (r: any) => { if (r.error) setMsg(r.error.message); else { setMsg(''); load(); } };
  const shown = rows.filter((t) => !q || (t.name_hi + (t.name_en || '')).toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <div className='card'>
        <h3>Topic Manager</h3>
        <p className='mu'>{rows.length} topics ({rows.filter((t) => t.is_active).length} active). Default topics keep their exact labels; topic 7 keeps the placeholder until an admin supplies wording. {msg}</p>
        <div className='f'><label>Search<input value={q} onChange={(e) => setQ(e.target.value)} /></label>
          {canEdit && <label>New custom topic<input value={nn} onChange={(e) => setNn(e.target.value)} /></label>}</div>
        {canEdit && <p><button className='pb' onClick={async () => { if (nn.trim()) { done(await sup.from('topics').insert({ name_hi: nn.trim(), is_default: false })); setNn(''); } }}>Add topic</button></p>}
      </div>
      <div className='tl' style={{ marginTop: 16 }}>
        {shown.map((t) => (
          <div className={`card ${t.is_active ? '' : 'off'}`} key={t.id}>
            <div style={{ display: 'flex', gap: 8 }}><span className='mu'>{t.position ? String(t.position).padStart(2, '0') : '+'}</span><b style={{ flex: 1 }}>{t.name_hi}</b>
              {canEdit && <button className='sm' onClick={async () => done(await sup.from('topics').update({ is_active: !t.is_active }).eq('id', t.id))}>{t.is_active ? 'Disable' : 'Enable'}</button>}</div>
            <div style={{ marginTop: 6 }}>{t.topic_keywords.map((k: any) => <span className='tag' key={k.id} style={{ marginRight: 4 }}>{k.is_excluded ? '− ' : ''}{k.keyword}</span>)}</div>
            {canEdit && <input placeholder='add keyword + Enter' style={{ width: '100%', marginTop: 8 }} onKeyDown={async (e: any) => { if (e.key === 'Enter' && e.target.value.trim()) { const kw = e.target.value.trim(); e.target.value = ''; done(await sup.from('topic_keywords').insert({ topic_id: t.id, keyword: kw })); } }} />}
          </div>
        ))}
      </div>
    </>
  );
}
