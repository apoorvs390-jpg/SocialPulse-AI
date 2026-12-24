import { randomUUID } from 'crypto';
import { safeFetch } from '@/lib/ssrf';
import { compileTopics, loadTopics } from '@/lib/classify';
import { ingest } from '@/lib/ingest';
import { backfill } from '@/lib/backfill';
import { runSubjectQueries } from '@/lib/subjectqueries';
import { BUDGET_MS, CONCURRENCY, FEED_TIMEOUT_MS, Feed, LOCK_TTL_S, isDeferred, makeThrottle, nextRetryAt, parseRetryAfter, pickFeeds, runPool, withTimeout } from '@/lib/syncplan';

export type SyncOpts = { force?: boolean; since?: number | null; trigger: 'cron' | 'manual'; stages?: boolean; budgetMs?: number; feedTimeoutMs?: number; concurrency?: number };
export type SyncDeps = { fetchFeed?: (url: string) => Promise<string>; clock?: () => number };
type Detail = { id: string; name: string; ok: boolean; inserted: number; duplicates: number; stale: number; invalid: number; error?: string };

export class FetchError extends Error { constructor(m: string, public status?: number, public retryAfterMs?: number) { super(m); } }
const httpText = (st: number) => (st === 429 ? 'Rate limited by the publisher (HTTP 429)' : st === 401 || st === 403 ? `Access refused by the publisher (HTTP ${st})` : st >= 500 ? `Publisher server error (HTTP ${st})` : `HTTP ${st}`);
const defaultFetch = async (url: string) => {
  const r = await safeFetch(url, { timeout: FEED_TIMEOUT_MS, max: 2e6, headers: { accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.5', 'user-agent': 'SocialPulseBot/1.0' } });
  if (r.status !== 200) throw new FetchError(httpText(r.status), r.status, parseRetryAfter(r.retryAfter, Date.now()));
  return r.text;
};
const host = (u: string) => { try { return new URL(u).host; } catch { return 'invalid-url'; } };
const scrub = (m: string) => String(m || 'Unknown error').replace(/https?:[^ ]+/g, (u) => host(u)).slice(0, 300);   // feed URLs may embed tokens
const empty = () => ({ total: 0, eligible: 0, deferred: 0, processed: 0, succeeded: 0, failed: 0, inserted: 0, duplicates: 0, stale: 0, invalid: 0, classified: 0, remaining: 0 });

// success: all done, nothing failed | partial: work left or some sources failed (HTTP 200: cron-job.org must not alarm on publisher errors)
// skipped: another run holds the lock | failed: the run could not work at all (HTTP 5xx)
export function statusOf(r: { ok: boolean; locked: boolean; eligible: number; processed: number; failed: number; succeeded: number; remaining: number }): 'success' | 'partial' | 'skipped' | 'failed' {
  if (r.locked) return 'skipped';
  if (!r.ok || (r.processed > 0 && r.succeeded === 0 && r.failed === r.processed)) return 'failed';
  return r.failed > 0 || r.remaining > 0 ? 'partial' : 'success';
}

async function syncOne(s: any, f: Feed, topics: ReturnType<typeof compileTopics>, o: SyncOpts, d: Required<SyncDeps>, fetchFeed: (u: string) => Promise<string>): Promise<Detail & { classified: number }> {
  const nowIso = new Date(d.clock()).toISOString(), base: Detail = { id: f.id, name: f.name, ok: false, inserted: 0, duplicates: 0, stale: 0, invalid: 0 };
  try {
    const xml = await withTimeout(fetchFeed(f.url), (o.feedTimeoutMs ?? FEED_TIMEOUT_MS) + 2000, 'Feed request');
    const r = await ingest(s, f.name, xml, f.last_sync, topics, d.clock);
    Object.assign(base, { inserted: r.inserted, duplicates: r.duplicates, stale: r.stale, invalid: r.invalid });
    const { error: ue } = await s.from('rss_feeds').update({ last_sync: nowIso, last_attempt_at: nowIso, failure_count: 0, retry_after_at: null, last_http_status: 200, last_error: r.matchErr ? scrub(`Articles saved, topic matching failed: ${r.matchErr}`) : null }).eq('id', f.id);
    if (ue) console.error(`[sync] could not update feed row for ${f.name}: ${ue.message}`);
    return { ...base, ok: true, classified: r.classified };
  } catch (e: any) {
    const status: number | undefined = e instanceof FetchError ? e.status : Number(/HTTP (\d{3})/.exec(e?.message || '')?.[1]) || undefined;
    const ours = /^Database write failed/.test(e?.message || '');   // our own database problem: no publisher to protect, so no back-off - retry on the next normal run
    const at = nextRetryAt(f, status, e instanceof FetchError ? e.retryAfterMs : undefined, d.clock());
    const msg = scrub(e?.message) + (!ours && (status === 429 || status === 503 || at - d.clock() > 36e5) ? `; will retry after ${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC` : '');
    console.error(`[sync] feed failed: ${f.name} (${host(f.url)}): ${msg}`);
    const { error: ue } = await s.from('rss_feeds').update({ last_attempt_at: nowIso, last_error: msg.slice(0, 300), failure_count: (f.failure_count || 0) + 1, retry_after_at: ours ? null : new Date(at).toISOString(), last_http_status: status ?? null }).eq('id', f.id);
    if (ue) console.error(`[sync] could not record failure for ${f.name}: ${ue.message}`);
    await s.from('api_error_logs').insert({ provider: 'rss:' + f.name, message: msg.slice(0, 300) });
    return { ...base, ok: false, error: msg, classified: 0 };
  }
}

export async function syncRss(s: any, o: SyncOpts, deps: SyncDeps = {}) {
  const d: Required<SyncDeps> = { fetchFeed: deps.fetchFeed || defaultFetch, clock: deps.clock || Date.now };
  const t0 = d.clock(), deadline = t0 + (o.budgetMs ?? BUDGET_MS), cycleStart = o.since ?? t0, holder = randomUUID(), throttle = makeThrottle(d.clock);
  const fetchFeed = async (url: string) => { await throttle(host(url)); return d.fetchFeed(url); };
  const out = (extra: object) => ({ ok: true, locked: false, done: false, timedOut: false, status: 'success' as string, durationMs: d.clock() - t0, cycleStart, error: undefined as string | undefined, details: [] as Detail[], stages: {} as Record<string, any>, ...empty(), feeds: 0, skipped: 0, errors: 0, ...extra });
  const finish = (r: ReturnType<typeof out>) => ({ ...r, status: statusOf(r) });

  const { data: got, error: le } = await s.rpc('acquire_sync_lock', { p_holder: holder, p_ttl: LOCK_TTL_S });
  if (le) { console.error('[sync] cannot take the sync lock (is migration 007 applied?):', le.message); return finish(out({ ok: false, error: 'lock_unavailable' })); }
  if (!got) { console.log('[sync] another synchronization is running; skipped'); return finish(out({ locked: true })); }
  try {
    const { data: all, error } = await s.from('rss_feeds').select('id,name,url,interval_minutes,last_sync,last_attempt_at,failure_count,retry_after_at').eq('active', true).limit(1000);
    if (error) { console.error('[sync] cannot read rss_feeds:', error.message); return finish(out({ ok: false, error: 'cannot_read_feeds' })); }
    const eligible: Feed[] = pickFeeds(all || [], t0, o);
    const rawTopics = await loadTopics(s), topics = compileTopics(rawTopics);          // once per run
    const details: Detail[] = [], c = empty();
    c.total = (all || []).length; c.eligible = eligible.length; c.deferred = (all || []).filter((f: Feed) => isDeferred(f, t0)).length;
    await runPool(eligible, o.concurrency ?? CONCURRENCY, deadline, async (f) => {
      const r = await syncOne(s, f, topics, o, d, fetchFeed);
      details.push({ id: r.id, name: r.name, ok: r.ok, inserted: r.inserted, duplicates: r.duplicates, stale: r.stale, invalid: r.invalid, error: r.error });
      c.processed++; r.ok ? c.succeeded++ : c.failed++;
      c.inserted += r.inserted; c.duplicates += r.duplicates; c.stale += r.stale; c.invalid += r.invalid; c.classified += r.classified;
    }, d.clock);
    c.remaining = eligible.length - c.processed;
    const stages: Record<string, any> = {};
    if (o.stages !== false && (o.trigger === 'cron' || o.stages)) {
      try { if (d.clock() < deadline - 4000) stages.subject = await runSubjectQueries(s, { topics: rawTopics, compiled: topics, clock: d.clock, deadline, fetchFeed }); } catch (e: any) { stages.subject = { skipped: String(e?.message).slice(0, 120) }; console.error('[sync] subject stage:', e?.message); }
      try { if (d.clock() < deadline - 2000) stages.backfill = await backfill(s, topics, d.clock); } catch (e: any) { stages.backfill = { skipped: String(e?.message).slice(0, 120) }; console.error('[sync] backfill stage:', e?.message); }
    }
    const done = c.remaining === 0, timedOut = !done && d.clock() >= deadline, durationMs = d.clock() - t0, failed = details.filter((x) => !x.ok);
    const stageNote = Object.entries(stages).map(([k, v]: any) => `${k}: ${v.skipped ? 'skipped (' + v.skipped + ')' : JSON.stringify(v)}`).join('; ');
    const { error: re } = await s.from('sync_runs').insert({ feeds: c.processed, inserted: c.inserted, skipped: c.duplicates + c.stale + c.invalid, errors: c.failed, duplicates: c.duplicates, stale: c.stale, invalid: c.invalid, failed_feeds: c.failed, pending: c.remaining, duration_ms: durationMs, status: done ? 'complete' : 'partial', trigger: o.trigger, notes: [failed.slice(0, 3).map((x) => `${x.name}: ${x.error}`).join('; '), stageNote].filter(Boolean).join(' | ').slice(0, 500) || null, finished_at: new Date().toISOString() });
    if (re) console.error('[sync] could not write sync_runs:', re.message);
    console.log(`[sync] ${o.trigger} processed=${c.processed}/${c.eligible} ok=${c.succeeded} failed=${c.failed} deferred=${c.deferred} new=${c.inserted} dup=${c.duplicates} stale=${c.stale} remaining=${c.remaining} ${durationMs}ms`);
    return finish(out({ ...c, done, timedOut, durationMs, details: details.slice(0, 60), stages, feeds: c.processed, skipped: c.duplicates + c.stale + c.invalid, errors: c.failed }));
  } finally {
    const { error: rl } = await s.rpc('release_sync_lock', { p_holder: holder });
    if (rl) console.error('[sync] could not release lock (it expires on its own):', rl.message);
  }
}
