import type { Compiled } from '@/lib/classify';
import { filterItems, parseFeed } from '@/lib/feedparse';
import { scoreArticle } from '@/lib/relevance';
import { OVERLAP_MS } from '@/lib/syncplan';

export type IngestResult = { inserted: number; duplicates: number; stale: number; invalid: number; classified: number; matchErr: string | null };

// Shared by newspaper feeds and subject searches: parse -> freshness/validity -> score + sentiment in memory -> ONE batched upsert
// (duplicates ignored by the unique URL) -> ONE batched insert of subject matches. Database errors are thrown, never swallowed.
export async function ingest(s: any, sourceName: string, xml: string, lastSync: string | null, topics: Compiled[], clock: () => number, usePublisher = false): Promise<IngestResult> {
  const { rows, stale, invalid, duplicates } = filterItems(parseFeed(xml), lastSync ? Date.parse(lastSync) - OVERLAP_MS : clock() - 864e5, clock());
  const out: IngestResult = { inserted: 0, duplicates, stale, invalid, classified: 0, matchErr: null };
  const nowIso = new Date(clock()).toISOString();
  for (let i = 0; i < rows.length; i += 100) {
    const scored = rows.slice(i, i + 100).map((r) => ({ r, sc: scoreArticle(topics, r, clock()) }));
    const chunk = scored.map(({ r, sc }) => ({ title: r.title, body: r.body, url: r.url, published_at: r.published_at, source: (usePublisher && r.source) || sourceName, platform: 'RSS', sentiment: sc.sentiment.label, relevance_score: sc.relevance, priority: sc.priority, classified_at: nowIso }));
    const { data, error } = await s.from('news_items').upsert(chunk, { onConflict: 'url', ignoreDuplicates: true }).select('id,url');
    if (error) throw new Error('Database write failed: ' + error.message);
    const fresh = data || [];
    out.inserted += fresh.length; out.duplicates += chunk.length - fresh.length;
    const byUrl = new Map(scored.map((x) => [x.r.url, x.sc]));
    const matches = fresh.flatMap((n: any) => (byUrl.get(n.url)?.matches || []).map((m) => ({ news_id: n.id, ...m, classified_at: nowIso })));
    if (matches.length) {
      const { error: e2 } = await s.from('news_topic_matches').insert(matches);
      if (e2) out.matchErr = e2.message; else out.classified += new Set(matches.map((m: any) => m.news_id)).size;
    }
  }
  return out;
}
