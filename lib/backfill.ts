import type { Compiled } from '@/lib/classify';
import { scoreArticle } from '@/lib/relevance';

// Re-classifies stored articles that were never scored (classified_at is null), newest first, in small resumable batches.
// Nothing is deleted or re-inserted; articles keep their ids. Only the articles' own old subject matches are replaced.
export async function backfill(s: any, compiled: Compiled[], clock: () => number, limit = 300) {
  const { data, error } = await s.from('news_items').select('id,title,body,published_at,sentiment').is('classified_at', null).order('published_at', { ascending: false }).limit(limit);
  if (error) return { skipped: error.message.slice(0, 160) } as const;
  const rows: any[] = data || [];
  if (!rows.length) return { scanned: 0, updated: 0, matched: 0, remaining: 0 } as const;
  const nowIso = new Date(clock()).toISOString(), items: any[] = [], matches: any[] = [];
  for (const r of rows) {
    const sc = scoreArticle(compiled, { title: r.title, body: r.body || '', published_at: r.published_at }, clock());
    items.push({ id: r.id, sentiment: r.sentiment === 'unclassified' ? sc.sentiment.label : r.sentiment, relevance_score: sc.relevance, priority: sc.priority });
    for (const m of sc.matches) matches.push({ news_id: r.id, ...m, classified_at: nowIso });
  }
  const ids = rows.map((r) => r.id);
  for (let i = 0; i < ids.length; i += 100) { const { error: de } = await s.from('news_topic_matches').delete().in('news_id', ids.slice(i, i + 100)); if (de) return { skipped: 'cannot replace matches: ' + de.message.slice(0, 120) } as const; }
  for (let i = 0; i < matches.length; i += 500) { const { error: ie } = await s.from('news_topic_matches').insert(matches.slice(i, i + 500)); if (ie) return { skipped: 'cannot store matches: ' + ie.message.slice(0, 120) } as const; }
  for (let i = 0; i < items.length; i += 200) { const { error: ae } = await s.rpc('apply_classification', { items: items.slice(i, i + 200) }); if (ae) return { skipped: 'cannot apply classification: ' + ae.message.slice(0, 120) } as const; }   // last: a failure leaves the batch unmarked, so it is retried
  const { count } = await s.from('news_items').select('id', { count: 'exact', head: true }).is('classified_at', null);
  return { scanned: rows.length, updated: items.length, matched: new Set(matches.map((m) => m.news_id)).size, remaining: count ?? 0 } as const;
}
