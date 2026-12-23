import type { Compiled, Topic } from '@/lib/classify';
import { ingest } from '@/lib/ingest';
import { nextRetryAt, runPool } from '@/lib/syncplan';

// Subject-focused Google News RSS searches, generated from each topic's keywords. Bounded on purpose: at most 2 queries per topic
// (Hindi, English) = 90 for 45 topics, and only QUERIES_PER_RUN of them per run, least recently run first (rotating schedule).
// NOTE: Google News RSS search is an unofficial public feed, not a documented API; it can change or rate-limit (429) at any time.
export const QUERIES_PER_RUN = 6;
const isHi = (t: string) => [...t].some((c) => c.charCodeAt(0) >= 0x900 && c.charCodeAt(0) <= 0x97f);

export function deriveQueries(topics: Topic[]) {
  const out: { topic_id: string; lang: 'hi' | 'en'; query: string }[] = [];
  for (const t of topics) {
    const kws = (t.topic_keywords || []).filter((k) => !k.is_excluded && k.kind !== 'hashtag').map((k) => k.keyword.trim());
    for (const lang of ['hi', 'en'] as const) {
      const terms = [...new Set(kws.filter((k) => (lang === 'hi') === isHi(k) && k.length >= (lang === 'hi' ? 5 : 6)))].sort((a, b) => Number(b.includes(' ')) - Number(a.includes(' ')) || b.length - a.length).slice(0, 4);
      if (terms.length) out.push({ topic_id: t.id, lang, query: terms.map((x) => (x.includes(' ') ? `"${x}"` : x)).join(' OR ') + ' when:1d' });
    }
  }
  return out;
}
export const googleNewsUrl = (q: string, lang: 'hi' | 'en') => `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=${lang === 'hi' ? 'hi' : 'en-IN'}&gl=IN&ceid=${lang === 'hi' ? 'IN:hi' : 'IN:en'}`;

export async function runSubjectQueries(s: any, c: { topics: Topic[]; compiled: Compiled[]; clock: () => number; deadline: number; fetchFeed: (url: string) => Promise<string>; perRun?: number }) {
  const { data: existing, error } = await s.from('subject_queries').select('id,topic_id,lang,query,enabled,last_run_at,retry_after_at,failure_count').limit(1000);
  if (error) return { skipped: error.message.slice(0, 160) } as const;
  const derived = deriveQueries(c.topics), have = new Map<string, any>((existing || []).map((q: any) => [q.topic_id + '|' + q.lang, q]));
  const changed = derived.filter((d) => { const h = have.get(d.topic_id + '|' + d.lang); return !h || h.query !== d.query || !h.enabled; });
  if (changed.length) { const { error: ue } = await s.from('subject_queries').upsert(changed.map((d) => ({ ...d, enabled: true, last_error: null })), { onConflict: 'topic_id,lang' }); if (ue) return { skipped: ue.message.slice(0, 160) } as const; }
  const keep = new Set(derived.map((d) => d.topic_id + '|' + d.lang)), stale = [...have.values()].filter((q) => q.enabled && !keep.has(q.topic_id + '|' + q.lang)).map((q) => q.id);
  if (stale.length) await s.from('subject_queries').update({ enabled: false }).in('id', stale);   // topic disabled or keywords removed
  const { data: rows } = changed.length ? await s.from('subject_queries').select('id,topic_id,lang,query,enabled,last_run_at,retry_after_at,failure_count').eq('enabled', true).limit(1000) : { data: [...have.values()].filter((q) => keep.has(q.topic_id + '|' + q.lang) && q.enabled) };
  const now = c.clock(), due = (rows || []).filter((q: any) => !(q.retry_after_at && Date.parse(q.retry_after_at) > now)).sort((a: any, b: any) => (a.last_run_at ? Date.parse(a.last_run_at) : 0) - (b.last_run_at ? Date.parse(b.last_run_at) : 0));
  const batch = due.slice(0, c.perRun ?? QUERIES_PER_RUN), r = { queries: derived.length, ran: 0, inserted: 0, failed: 0, classified: 0, waiting: due.length - batch.length };
  await runPool(batch, 2, c.deadline, async (q: any) => {
    const iso = new Date(c.clock()).toISOString();
    try {
      const xml = await c.fetchFeed(googleNewsUrl(q.query, q.lang));
      const res = await ingest(s, 'Google News', xml, q.last_run_at, c.compiled, c.clock, true);
      r.ran++; r.inserted += res.inserted; r.classified += res.classified;
      await s.from('subject_queries').update({ last_run_at: iso, last_count: res.inserted, failure_count: 0, last_error: null, retry_after_at: null }).eq('id', q.id);
    } catch (e: any) {
      r.failed++;
      const status = e?.status ?? (Number(/HTTP (\d{3})/.exec(e?.message || '')?.[1]) || undefined), at = nextRetryAt({ interval_minutes: 15, failure_count: q.failure_count }, status, e?.retryAfterMs, c.clock());
      console.error(`[subject] query failed (${q.lang}, topic ${q.topic_id}): ${String(e?.message).slice(0, 120)}`);
      await s.from('subject_queries').update({ last_run_at: iso, failure_count: (q.failure_count || 0) + 1, last_error: String(e?.message || 'error').slice(0, 200), retry_after_at: new Date(at).toISOString() }).eq('id', q.id);
    }
  }, c.clock);
  return r;
}
