'use client';
import { useCallback, useEffect, useState } from 'react';
import { supabaseBrowser } from '@/lib/supabase-browser';

const sup = supabaseBrowser();
const blank = { title: '', body: '', source: '', url: '', platform: 'Manual', sentiment: 'unclassified' };

export default function News() {
  const [items, setItems] = useState<any[]>([]), [topics, setTopics] = useState<any[]>([]), [role, setRole] = useState('');
  const [q, setQ] = useState(''), [fs, setFs] = useState(''), [ft, setFt] = useState(''), [ed, setEd] = useState<any>(null), [msg, setMsg] = useState(''), [f, setF] = useState<any>(blank);
  const canEdit = role === 'admin' || role === 'editor';
  const load = useCallback(async () => {
    let r = sup.from('news_items').select('*,news_topic_matches(is_primary,topic_id,matched_terms,topics(name_hi))').order('published_at', { ascending: false }).limit(200);
    const c = q.replace(/[,()%*]/g, ' ').trim();
    if (c) r = r.or(`title.ilike.%${c}%,body.ilike.%${c}%,source.ilike.%${c}%`);
    if (fs) r = r.eq('sentiment', fs);
    const { data, error } = await r;
    if (error) setMsg(error.message); else setItems(data || []);
  }, [q, fs]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    (async () => {
      const { data: { user } } = await sup.auth.getUser();
      if (user) { const { data: p } = await sup.from('profiles').select('role').eq('id', user.id).single(); setRole(p?.role || ''); }
      const { data: t } = await sup.from('topics').select('id,name_hi,position').order('position'); setTopics(t || []);
    })();
  }, []);
  async function save() {
    setMsg('');
    const res = await fetch('/api/news', { method: ed ? 'PATCH' : 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...f, id: ed?.id }) });
    const j = await res.json();
    if (!res.ok) return setMsg(j.error || 'Save failed');
    setEd(null); setF(blank); load();
  }
  async function remove(id: string) {
    if (!confirm('Delete this item?')) return;
    const { error } = await sup.from('news_items').delete().eq('id', id);
    if (error) setMsg(error.message); else load();
  }
  const shown = items.filter((n) => !ft || (ft === '_u' ? !n.news_topic_matches.length : n.news_topic_matches.some((m: any) => m.topic_id === ft)));
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (
    <>
      {canEdit ? (
        <div className='card'>
          <h3>{ed ? 'Edit news item' : 'Add news item'}</h3>
          <div className='f'>
            <label className='w'>Headline<input value={f.title} onChange={set('title')} /></label>
            <label className='w'>Original text<textarea rows={3} value={f.body} onChange={set('body')} /></label>
            <label>Source<input value={f.source} onChange={set('source')} /></label>
            <label>Source URL<input value={f.url} onChange={set('url')} placeholder='https://' /></label>
            <label>Platform<select value={f.platform} onChange={set('platform')}>{['Manual', 'RSS', 'Facebook', 'Instagram', 'X'].map((x) => <option key={x}>{x}</option>)}</select></label>
            <label>Sentiment<select value={f.sentiment} onChange={set('sentiment')}>{['unclassified', 'positive', 'negative', 'neutral'].map((x) => <option key={x}>{x}</option>)}</select></label>
          </div>
          <p><button className='pb' onClick={save}>{ed ? 'Update & reclassify' : 'Save & classify'}</button> {ed && <button onClick={() => { setEd(null); setF(blank); }}>Cancel</button>} <span className='mu'>{msg}</span></p>
        </div>
      ) : <div className='card mu'>Your role ({role || 'unknown'}) is read-only. {msg}</div>}
      <div className='card' style={{ marginTop: 16 }}>
        <div className='f' style={{ marginBottom: 10 }}>
          <label>Search<input value={q} onChange={(e) => setQ(e.target.value)} placeholder='headline, text or source' /></label>
          <label>Sentiment<select value={fs} onChange={(e) => setFs(e.target.value)}><option value=''>All</option>{['positive', 'negative', 'neutral', 'unclassified'].map((x) => <option key={x}>{x}</option>)}</select></label>
          <label>Topic<select value={ft} onChange={(e) => setFt(e.target.value)}><option value=''>All</option><option value='_u'>Unclassified</option>{topics.map((t) => <option key={t.id} value={t.id}>{t.name_hi}</option>)}</select></label>
        </div>
        <h3>News ({shown.length})</h3>
        {shown.length ? shown.map((n) => (
          <div className='item' key={n.id}>
            <b>{n.title}</b> <span className='mu'>{n.source} · {n.platform} · {new Date(n.published_at).toLocaleString()} · {n.sentiment}</span>
            <div>{(n.body || '').slice(0, 240)}</div>
            <div>
              {n.news_topic_matches.length ? n.news_topic_matches.map((m: any) => <span key={m.topic_id} className='tag' title={`matched: ${(m.matched_terms || []).join(', ')}`}>{m.is_primary ? '★ ' : ''}{m.topics?.name_hi}</span>) : <span className='tag'>Unclassified</span>}{' '}
              {/^https?:\/\//.test(n.url || '') && <a href={n.url} target='_blank' rel='noopener noreferrer'>source</a>}{' '}
              {canEdit && <><button className='sm' onClick={() => { setEd(n); setF({ title: n.title, body: n.body || '', source: n.source || '', url: n.url || '', platform: n.platform, sentiment: n.sentiment }); window.scrollTo(0, 0); }}>Edit</button> <button className='sm' onClick={() => remove(n.id)}>Delete</button></>}
            </div>
          </div>
        )) : <div className='em'>No news found.</div>}
      </div>
    </>
  );
}
