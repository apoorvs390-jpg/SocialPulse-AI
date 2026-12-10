import { sb } from '@/lib/supabase-server';

export const dynamic = 'force-dynamic';

export default async function Dashboard() {
  const s = sb();
  const d0 = new Date(); d0.setUTCHours(0, 0, 0, 0);
  const since = new Date(d0.getTime() - 13 * 864e5);
  const h = { count: 'exact' as const, head: true };
  const cnt = (v: string) => s.from('news_items').select('id', h).eq('sentiment', v);
  const [tot, today, pos, neg, neu, hand, sch, recent, week, mt] = await Promise.all([
    s.from('news_items').select('id', h),
    s.from('news_items').select('id', h).gte('published_at', d0.toISOString()),
    cnt('positive'), cnt('negative'), cnt('neutral'),
    s.from('social_handles').select('id', h).eq('active', true),
    s.from('scheduled_posts').select('id', h).eq('status', 'scheduled'),
    s.from('news_items').select('id,title,source,news_topic_matches(is_primary,topics(name_hi))').order('published_at', { ascending: false }).limit(6),
    s.from('news_items').select('published_at').gte('published_at', since.toISOString()).limit(5000),
    s.from('news_topic_matches').select('news_id,topics(name_hi)').limit(10000),
  ]);
  const matched = new Set((mt.data || []).map((m: any) => m.news_id)).size;
  const tc: Record<string, number> = {};
  (mt.data || []).forEach((m: any) => { const n = m.topics?.name_hi; if (n) tc[n] = (tc[n] || 0) + 1; });
  const top = Object.entries(tc).sort((a, b) => b[1] - a[1]).slice(0, 10), mx = top[0]?.[1] || 1;
  const days = [...Array(14)].map((_, i) => new Date(since.getTime() + i * 864e5).toISOString().slice(0, 10));
  const tr = days.map((d) => (week.data || []).filter((n: any) => n.published_at.slice(0, 10) === d).length), m = Math.max(1, ...tr);
  const pts = tr.map((v, i) => `${((i / 13) * 520).toFixed(1)},${(130 - (v / m) * 120).toFixed(1)}`).join(' ');
  const K: [string, number | null][] = [['Total news', tot.count], ['Today (UTC)', today.count], ['Active handles', hand.count], ['Topic-matched', matched], ['Positive', pos.count], ['Negative', neg.count], ['Neutral', neu.count], ['Scheduled', sch.count]];
  return (
    <>
      <div className='card banner'><h1>Your news command center</h1><p>All figures are live from the database.</p></div>
      <div className='grid k'>{K.map(([a, b]) => <div className='card' key={a}><small>{a}</small><b>{b ?? 0}</b></div>)}</div>
      <div className='grid two'>
        <div className='card'><h3>News collection trend <span className='mu'>(14 days)</span></h3>{tot.count ? <svg viewBox='0 0 520 135' width='100%'><polyline fill='none' stroke='#4F46E5' strokeWidth='2.5' points={pts} /></svg> : <div className='em'>No news yet.</div>}</div>
        <div className='card'><h3>Topic ranking <span className='mu'>{top.length} topics with matches</span></h3>{top.length ? top.map(([n, v]) => <div className='bar' key={n}><span>{n}</span><i style={{ width: `${(v / mx) * 50}%` }} />{v}</div>) : <div className='em'>Matches appear once news is added.</div>}</div>
      </div>
      <div className='card' style={{ marginTop: 16 }}><h3>Latest news</h3>{recent.data?.length ? <table><tbody><tr><th>Source</th><th>Headline</th><th>Primary topic</th></tr>{recent.data.map((n: any) => <tr key={n.id}><td>{n.source}</td><td>{n.title}</td><td><span className='tag'>{n.news_topic_matches?.find((x: any) => x.is_primary)?.topics?.name_hi ?? 'Unclassified'}</span></td></tr>)}</tbody></table> : <div className='em'>Nothing collected yet.</div>}</div>
    </>
  );
}
