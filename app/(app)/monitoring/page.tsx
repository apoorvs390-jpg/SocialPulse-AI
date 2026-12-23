import Link from 'next/link';
import { sb } from '@/lib/supabase-server';
import { getMe } from '@/lib/guard';
import { PAGE_SIZE, PLATFORMS, SENTIMENTS, parseFilters, rangeFor } from '@/lib/monfilters';
import { BarList, Donut, LineChart } from '@/components/Charts';
import SyncNow from '@/components/SyncNow';

export const dynamic = 'force-dynamic';
const ist = (t: string) => new Date(t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
const PRI: Record<string, string> = { high: '#EF4444', medium: '#F59E0B', low: '#2563EB', general: '#64748B' };
const SENT: Record<string, string> = { positive: '#16A34A', negative: '#EF4444', neutral: '#64748B', unclassified: '#CBD5E1' };

export default async function Monitoring({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  const me = await getMe(), f = parseFilters(searchParams), { from, to } = rangeFor(f.range, Date.now(), f.from, f.to), s = sb(), head = { count: 'exact' as const, head: true };
  const sel = 'id,title,body,source,platform,url,published_at,sentiment,priority,relevance_score,news_topic_matches' + (f.topic ? '!inner' : '') + '(relevance_score,is_primary,topic_id,topics(name_hi))';
  let lq: any = s.from('news_items').select(sel, { count: 'exact' }).gte('published_at', from.toISOString()).lt('published_at', to.toISOString());
  if (f.topic) lq = lq.eq('news_topic_matches.topic_id', f.topic);
  if (f.q) lq = lq.ilike('title', `%${f.q}%`);
  if (f.source) lq = lq.eq('source', f.source);
  if (f.platform) lq = lq.eq('platform', f.platform);
  if (f.sentiment) lq = lq.eq('sentiment', f.sentiment);
  lq = f.priority ? lq.eq('priority', f.priority) : f.general ? lq : lq.in('priority', ['high', 'medium', 'low']);
  lq = f.sort === 'date' ? lq.order('published_at', { ascending: false }) : lq.order('relevance_score', { ascending: false, nullsFirst: false }).order('published_at', { ascending: false });
  lq = lq.range((f.page - 1) * PAGE_SIZE, f.page * PAGE_SIZE - 1);
  const [st, list, topics, feeds, queries, backlog] = await Promise.all([
    s.rpc('monitoring_stats', { p_from: from.toISOString(), p_to: to.toISOString() }), lq,
    s.from('topics').select('id,name_hi,is_active,position').order('position'),
    s.from('rss_feeds').select('id,name,active,last_sync,last_attempt_at,last_error,retry_after_at'),
    s.from('subject_queries').select('id', head).eq('enabled', true), s.from('news_items').select('id', head).is('classified_at', null),
  ]);
  const D: any = st.data || {}, feedRows: any[] = feeds.data || [], active = feedRows.filter((x) => x.active), failed = active.filter((x) => x.last_error);
  const lastSync = active.map((x) => x.last_sync).filter(Boolean).sort().pop(), now = Date.now();
  const pending = active.filter((x) => !x.last_attempt_at).length, waiting = active.filter((x) => x.retry_after_at && Date.parse(x.retry_after_at) > now).length;
  const rows: any[] = list.data || [], total = list.count ?? 0, pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const qs = (o: Record<string, string | number>) => { const p = new URLSearchParams(); Object.entries({ ...Object.fromEntries(Object.entries(f).filter(([, v]) => v !== '' && v !== false)), ...o }).forEach(([k, v]) => v !== '' && v !== undefined && p.set(k, String(v))); return '?' + p.toString(); };
  const sentParts = SENTIMENTS.map((k) => ({ label: k, value: Number(D.by_sentiment?.[k] || 0), color: SENT[k] })), priParts = ['high', 'medium', 'low', 'general'].map((k) => ({ label: k, value: Number(D.by_priority?.[k] || 0), color: PRI[k] }));
  const K: [string, string | number][] = [['Active subjects', (topics.data || []).filter((t: any) => t.is_active).length], ['Subjects with matches', D.topics_matched ?? 0], ['Monitored news', D.total ?? 0], ['Relevant news', D.relevant ?? 0], ['High priority', D.by_priority?.high ?? 0], ['Positive', D.by_sentiment?.positive ?? 0], ['Negative', D.by_sentiment?.negative ?? 0], ['Neutral', D.by_sentiment?.neutral ?? 0], ['Unclassified', D.by_sentiment?.unclassified ?? 0], ['Active sources', active.length + (queries.count ?? 0)], ['Failed sources', failed.length], ['Waiting for classification', backlog.count ?? 0]];
  return (
    <>
      <div className='card banner' style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <div><h1>News Monitoring</h1><p>Subject-focused view of the 45 monitored subjects. All numbers come from stored articles. {from.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })} to {new Date(to.getTime() - 1).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}.</p></div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><Link href='/topics'><button>Topic Manager</button></Link>{me.role === 'admin' && <><Link href='/handles'><button>Handle Manager</button></Link><Link href='/rss-feeds'><button>RSS Feeds</button></Link></>}</div>
      </div>
      <div className='grid k'>{K.map(([a, b]) => <div className='card' key={a}><small>{a}</small><b>{Number(b).toLocaleString()}</b></div>)}</div>
      <div className='grid two'>
        <div className='card'><h3>Synchronization</h3><p className='mu'>Last successful feed sync: {lastSync ? ist(lastSync) : 'never'}<br />Feeds never attempted: {pending} · waiting for retry after an error: {waiting} · subject searches: {queries.count ?? 0}</p>{failed.length > 0 && <details><summary className='mu'>{failed.length} source(s) with errors</summary>{failed.slice(0, 20).map((x) => <div key={x.id} className='mu'><b>{x.name}</b>: {x.last_error}</div>)}</details>}{me.role === 'admin' ? <SyncNow /> : <p className='mu'>Synchronization runs automatically; a Workspace Manager can start it manually.</p>}</div>
        <div className='card'><h3>Priority</h3><Donut parts={priParts} /></div>
      </div>
      <div className='grid two'>
        <div className='card'><h3>Sentiment of relevant news</h3><Donut parts={sentParts} /><p className='mu'>Rule-based (word lexicon), not AI. Uncertain articles stay unclassified.</p></div>
        <div className='card'><h3>Relevant news per day (IST)</h3><LineChart points={(D.by_day || []).map((d: any) => ({ label: d.day, value: d.count }))} /></div>
        <div className='card'><h3>Most discussed subjects</h3><BarList items={(D.by_topic || []).map((t: any) => ({ label: t.topic, value: t.count }))} /></div>
        <div className='card'><h3>Source coverage</h3><BarList color='#0D9488' items={(D.by_source || []).map((t: any) => ({ label: t.source, value: t.count }))} /></div>
      </div>
      <form method='get' className='card' style={{ marginTop: 16 }}>
        <h3>Priority news</h3>
        <div className='f'>
          <label>Search headline<input name='q' defaultValue={f.q} /></label>
          <label>Subject<select name='topic' defaultValue={f.topic}><option value=''>All</option>{(topics.data || []).map((t: any) => <option key={t.id} value={t.id}>{t.name_hi}</option>)}</select></label>
          <label>Source<select name='source' defaultValue={f.source}><option value=''>All</option>{(D.by_source || []).map((x: any) => <option key={x.source}>{x.source}</option>)}</select></label>
          <label>Platform<select name='platform' defaultValue={f.platform}><option value=''>All</option>{PLATFORMS.map((x) => <option key={x}>{x}</option>)}</select></label>
          <label>Sentiment<select name='sentiment' defaultValue={f.sentiment}><option value=''>All</option>{SENTIMENTS.map((x) => <option key={x}>{x}</option>)}</select></label>
          <label>Priority<select name='priority' defaultValue={f.priority}><option value=''>High, medium, low</option>{['high', 'medium', 'low', 'general'].map((x) => <option key={x}>{x}</option>)}</select></label>
          <label>Period<select name='range' defaultValue={f.range}>{[['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['custom', 'Custom range']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label>From (custom)<input type='date' name='from' defaultValue={f.from} /></label>
          <label>To (custom)<input type='date' name='to' defaultValue={f.to} /></label>
          <label>Sort<select name='sort' defaultValue={f.sort}><option value='priority'>Relevance first</option><option value='date'>Newest first</option></select></label>
          <label>Unrelated news<select name='general' defaultValue={f.general ? '1' : ''}><option value=''>Hide</option><option value='1'>Include</option></select></label>
        </div>
        <p><button className='pb' type='submit'>Apply filters</button> <Link href='/monitoring'><button type='button'>Reset</button></Link> <span className='mu'>{total.toLocaleString()} matching articles · page {f.page} of {pages}</span></p>
        {list.error && <p style={{ color: 'var(--err)' }}>Could not load articles: {list.error.message}</p>}
      </form>
      <div className='card' style={{ marginTop: 16 }}>
        {rows.length ? rows.map((n) => (
          <div className='item' key={n.id}>
            <b>{n.title}</b>
            <div className='mu'>{n.source} · {n.platform} · {ist(n.published_at)} · <span style={{ color: PRI[n.priority || 'general'], fontWeight: 700 }}>{n.priority || 'general'}{n.relevance_score != null ? ` ${n.relevance_score}` : ''}</span> · <span style={{ color: SENT[n.sentiment] }}>{n.sentiment}</span></div>
            {n.body && <div>{String(n.body).slice(0, 220)}{String(n.body).length > 220 ? '…' : ''}</div>}
            <div>{(n.news_topic_matches || []).filter((m: any) => (m.relevance_score ?? 40) >= 40).sort((a: any, b: any) => (b.relevance_score ?? 0) - (a.relevance_score ?? 0)).map((m: any) => <span key={m.topic_id} className='tag' style={{ marginRight: 4 }}>{m.is_primary ? '★ ' : ''}{m.topics?.name_hi} {m.relevance_score != null ? m.relevance_score : ''}</span>)} {/^https?:\/\//.test(n.url || '') && <a href={n.url} target='_blank' rel='noopener noreferrer'>original source</a>}</div>
          </div>
        )) : <div className='em'>No articles match these filters. Try a wider period, or include unrelated news.</div>}
        <p style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {f.page > 1 && <Link href={qs({ page: f.page - 1 })}><button type='button'>Previous</button></Link>}
          {f.page < pages && <Link href={qs({ page: f.page + 1 })}><button type='button'>Next</button></Link>}
        </p>
      </div>
    </>
  );
}
