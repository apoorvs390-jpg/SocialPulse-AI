// Scheduling helpers for the RSS engine. Pure and unit-tested.
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
export const CONCURRENCY = clamp(Number(process.env.SYNC_CONCURRENCY) || 4, 3, 5);
export const BUDGET_MS = clamp(Number(process.env.SYNC_BUDGET_MS) || 42000, 10000, 50000); // soft stop, below the 60 s function limit
export const FEED_TIMEOUT_MS = 10000;
export const LOCK_TTL_S = 90;
export const OVERLAP_MS = 10 * 60 * 1000;   // re-read the last 10 minutes; URL de-duplication makes this safe

export type Feed = { id: string; name: string; url: string; interval_minutes: number; last_sync: string | null; last_attempt_at: string | null; failure_count: number | null; retry_after_at?: string | null };

// A source that failed carries retry_after_at (back-off / Retry-After): it is skipped until then, in every mode, so a publisher that
// answered 429 is never hammered by cron or by "Sync now".
export const isDeferred = (f: Feed, now: number) => !!f.retry_after_at && Date.parse(f.retry_after_at) > now;
export function isDue(f: Feed, now: number) {
  if (f.retry_after_at) return now >= Date.parse(f.retry_after_at);
  if (!f.last_attempt_at) return true;
  // Rows that failed before retry_after_at existed keep the original back-off (x2 per consecutive failure, max x8).
  const mult = Math.min(2 ** (f.failure_count || 0), 8);
  return now - Date.parse(f.last_attempt_at) >= f.interval_minutes * 60000 * mult;
}

// Oldest attempt first (never-attempted feeds first), so pending feeds are always served before feeds already refreshed.
// since != null: a manual "cycle" - every feed not yet attempted since that moment, whatever its interval.
export function pickFeeds(feeds: Feed[], now: number, o: { force?: boolean; since?: number | null }) {
  const at = (f: Feed) => (f.last_attempt_at ? Date.parse(f.last_attempt_at) : 0);
  return [...feeds].sort((a, b) => at(a) - at(b)).filter((f) => !isDeferred(f, now) && (o.since != null ? at(f) < o.since : o.force ? true : isDue(f, now)));
}

// Bounded parallelism with a deadline: no new work starts after the deadline; one task failing never stops the others.
export async function runPool<T>(items: T[], limit: number, deadline: number, fn: (x: T) => Promise<void>, clock: () => number = Date.now): Promise<number> {
  let next = 0, started = 0;
  const lane = async () => {
    for (;;) {
      if (clock() >= deadline) return;
      const i = next++;
      if (i >= items.length) return;
      started++;
      try { await fn(items[i]); } catch { /* fn reports its own errors */ }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return started;
}

export const withTimeout = <T,>(p: Promise<T>, ms: number, label: string) =>
  new Promise<T>((res, rej) => {
    const t = setTimeout(() => rej(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms);
    p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); });
  });

// ---- politeness: Retry-After, back-off with jitter, per-host spacing -------------------------------------------------------
export function parseRetryAfter(v: string | null | undefined, now: number): number | undefined {
  if (!v) return undefined;
  const sec = Number(v);
  if (Number.isFinite(sec) && sec >= 0) return Math.min(sec * 1000, 24 * 36e5);
  const t = Date.parse(v);
  return Number.isNaN(t) ? undefined : Math.min(Math.max(0, t - now), 24 * 36e5);
}

// When may this source be tried again? Exponential from its own interval (max 6 h) with +-20% jitter, never earlier than the
// publisher's Retry-After, and at least 5 minutes after a 429/503. Capped at 24 h.
export function nextRetryAt(f: { interval_minutes: number; failure_count: number | null }, status: number | undefined, retryAfterMs: number | undefined, now: number, rnd: () => number = Math.random) {
  const fails = (f.failure_count || 0) + 1;
  let wait = Math.min(6 * 36e5, f.interval_minutes * 60000 * 2 ** (fails - 1)) * (0.8 + rnd() * 0.4);
  if (retryAfterMs != null) wait = Math.max(wait, retryAfterMs);
  if (status === 429 || status === 503) wait = Math.max(wait, 5 * 60000);
  return now + Math.min(wait, 24 * 36e5);
}

// Minimum gap between two requests to the same host. SYNC_HOST_GAP_MS overrides it; the node test runner sets NODE_TEST_CONTEXT, where spacing is off.
export const hostGap = (host: string) => { const e = process.env.SYNC_HOST_GAP_MS; if (e !== undefined && e !== '') return Number(e) || 0; if (process.env.NODE_TEST_CONTEXT) return 0; return host.endsWith('news.google.com') ? 2000 : 1200; };
// Spaces requests to the same host so parallel lanes cannot burst one publisher.
export function makeThrottle(clock: () => number = Date.now) {
  const next = new Map<string, number>();
  return async (host: string) => {
    const now = clock(), at = Math.max(now, next.get(host) ?? 0);
    next.set(host, at + hostGap(host));
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  };
}
