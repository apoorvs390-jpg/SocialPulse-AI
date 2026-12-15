import { randomUUID } from 'crypto';
import { safeFetch } from '@/lib/ssrf';
import { compileTopics, loadTopics, matchTopics } from '@/lib/classify';
import { filterItems, parseFeed } from '@/lib/feedparse';
import { BUDGET_MS, CONCURRENCY, FEED_TIMEOUT_MS, Feed, LOCK_TTL_S, OVERLAP_MS, pickFeeds, runPool, withTimeout } from '@/lib/syncplan';

export type SyncOpts = { force?: boolean; since?: number | null; trigger: 'cron' | 'manual'; budgetMs?: number; feedTimeoutMs?: number; concurrency?: number };
export type SyncDeps = { fetchFeed?: (url: string) => Promise<string>; clock?: () => number };
type Detail = { id: string; name: string; ok: boolean; inserted: number; duplicates: number; stale: number; invalid: number; error?: string };

const defaultFetch = async (url: string) => {
  const r = await safeFetch(url, { timeout: FEED_TIMEOUT_MS, max: 2e6, headers: { accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.5', 'user-agent': 'SocialPulseBot/1.0' } });
  if (r.status !== 200) throw new Error('HTTP ' + r.status);
  return r.text;
};
const host = (u: string) => { try { return new URL(u).host; } catch { return 'invalid-url'; } };
// Feed URLs can embed tokens: never store or log them in full.
const scrub = (m: string) => String(m || 'Unknown error').replace(/https?:[^ ]+/g, (u) => host(u)).slice(0, 300);
const empty = () => ({ total: 0, eligible: 0, processed: 0, succeeded: 0, failed: 0, inserted: 0, duplicates: 0, stale: 0, invalid: 0, classified: 0, remaining: 0 });

// One feed: fetch -> parse -> filter -> ONE batched upsert -> ONE batched topic insert -> ONE feed update.
// A feed only counts as synchronised (last_sync) when its articles were actually written.
async function syncOne(s: any, f: Feed, topics: ReturnType<typeof compileTopics>, o: SyncOpts, d: Required<SyncDeps>): Promise<Detail & { classified: number }> {
  const nowIso = new Date(d.clock()).toISOString();
  const base: Detail = { id: f.id, name: f.name, ok: false, inserted: 0, duplicates: 0, stale: 0, invalid: 0 };
  try {
    const timeout = o.feedTimeoutMs ?? FEED_TIMEOUT_MS;
    const xml = await withTimeout(d.fetchFeed(f.url), timeout + 2000, 'Feed request');
    const { rows, stale, invalid, duplicates } = filterItems(parseFeed(xml), f.last_sync ? Date.parse(f.last_sync) - OVERLAP_MS : d.clock() - 864e5, d.clock());
    base.stale = stale; base.invalid = invalid; base.duplicates = duplicates;
    let classified = 0, matchErr: string | null = null;
    for (let i = 0; i < rows.length; i += 100) {
      const chunk = rows.slice(i, i + 100).map((r) => ({ ...r, source: f.name, platform: 'RSS' }));
      const { data, error } = await s.from('news_items').upsert(chunk, { onConflict: 'url', ignoreDuplicates: true }).select('id,url');
      if (error) throw new Error('Database write failed: ' + error.message);   // NOT swallowed: the feed stays "not synchronised"
      const fresh = data || [];
      base.inserted += fresh.length; base.duplicates += chunk.length - fresh.length;
      const text = new Map(chunk.map((r) => [r.url, r.title + ' ' + r.body]));
      const matches = fresh.flatMap((n: any) => matchTopics(topics, text.get(n.url) || '').map((m) => ({ news_id: n.id, ...m })));
      if (matches.length) {
        const { error: e2 } = await s.from('news_topic_matches').insert(matches);
        if (e2) matchErr = e2.message; else classified += new Set(matches.map((m: any) => m.news_id)).size;
      }
    }
    const { error: ue } = await s.from('rss_feeds').update({ last_sync: nowIso, last_attempt_at: nowIso, failure_count: 0, last_error: matchErr ? scrub(`Articles saved, topic matching failed: ${matchErr}`) : null }).eq('id', f.id);
    if (ue) console.error(`[sync] could not update feed row for ${f.name}: ${ue.message}`);
    return { ...base, ok: true, classified };
  } catch (e: any) {
    const msg = scrub(e?.message);
    console.error(`[sync] feed failed: ${f.name} (${host(f.url)}): ${msg}`);
    const { error: ue } = await s.from('rss_feeds').update({ last_attempt_at: nowIso, last_error: msg, failure_count: (f.failure_count || 0) + 1 }).eq('id', f.id);
    if (ue) console.error(`[sync] could not record failure for ${f.name}: ${ue.message}`);
    await s.from('api_error_logs').insert({ provider: 'rss:' + f.name, message: msg });
    return { ...base, ok: false, error: msg, classified: 0 };
  }
}

export async function syncRss(s: any, o: SyncOpts, deps: SyncDeps = {}) {
  const d: Required<SyncDeps> = { fetchFeed: deps.fetchFeed || defaultFetch, clock: deps.clock || Date.now };
  const t0 = d.clock(), deadline = t0 + (o.budgetMs ?? BUDGET_MS), cycleStart = o.since ?? t0, holder = randomUUID();
  const out = (extra: object) => ({ ok: true, locked: false, done: false, timedOut: false, durationMs: d.clock() - t0, cycleStart, details: [] as Detail[], ...empty(), feeds: 0, skipped: 0, errors: 0, ...extra });

  const { data: got, error: le } = await s.rpc('acquire_sync_lock', { p_holder: holder, p_ttl: LOCK_TTL_S });
  if (le) { console.error('[sync] cannot take the sync lock (is migration 007 applied?):', le.message); return out({ ok: false, error: 'lock_unavailable' }); }
  if (!got) { console.log('[sync] another synchronization is running; skipped'); return out({ locked: true }); }
  try {
    const { data: all, error } = await s.from('rss_feeds').select('id,name,url,interval_minutes,last_sync,last_attempt_at,failure_count').eq('active', true).limit(1000);
    if (error) { console.error('[sync] cannot read rss_feeds:', error.message); return out({ ok: false, error: 'cannot_read_feeds' }); }
    const eligible: Feed[] = pickFeeds(all || [], t0, o);
    const topics = compileTopics(await loadTopics(s));          // once per run
    const details: Detail[] = [], c = empty();
    c.total = (all || []).length; c.eligible = eligible.length;
    await runPool(eligible, o.concurrency ?? CONCURRENCY, deadline, async (f) => {
      const r = await syncOne(s, f, topics, o, d);
      details.push({ id: r.id, name: r.name, ok: r.ok, inserted: r.inserted, duplicates: r.duplicates, stale: r.stale, invalid: r.invalid, error: r.error });
      c.processed++; r.ok ? c.succeeded++ : c.failed++;
      c.inserted += r.inserted; c.duplicates += r.duplicates; c.stale += r.stale; c.invalid += r.invalid; c.classified += r.classified;
    }, d.clock);
    c.remaining = eligible.length - c.processed;
    const done = c.remaining === 0, timedOut = !done && d.clock() >= deadline, durationMs = d.clock() - t0;
    const failed = details.filter((x) => !x.ok);
    const { error: re } = await s.from('sync_runs').insert({ feeds: c.processed, inserted: c.inserted, skipped: c.duplicates + c.stale + c.invalid, errors: c.failed, duplicates: c.duplicates, stale: c.stale, invalid: c.invalid, failed_feeds: c.failed, pending: c.remaining, duration_ms: durationMs, status: done ? 'complete' : 'partial', trigger: o.trigger, notes: failed.slice(0, 3).map((x) => `${x.name}: ${x.error}`).join('; ').slice(0, 500) || null, finished_at: new Date().toISOString() });
    if (re) console.error('[sync] could not write sync_runs:', re.message);
    console.log(`[sync] ${o.trigger} processed=${c.processed}/${c.eligible} ok=${c.succeeded} failed=${c.failed} new=${c.inserted} dup=${c.duplicates} stale=${c.stale} remaining=${c.remaining} ${durationMs}ms`);
    return out({ ...c, done, timedOut, durationMs, details: details.slice(0, 60), feeds: c.processed, skipped: c.duplicates + c.stale + c.invalid, errors: c.failed });
  } finally {
    const { error: rl } = await s.rpc('release_sync_lock', { p_holder: holder });
    if (rl) console.error('[sync] could not release lock (it expires on its own):', rl.message);
  }
}
