// Scheduling helpers for the RSS engine. Pure and unit-tested.
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
export const CONCURRENCY = clamp(Number(process.env.SYNC_CONCURRENCY) || 4, 3, 5);
export const BUDGET_MS = clamp(Number(process.env.SYNC_BUDGET_MS) || 42000, 10000, 50000); // soft stop, below the 60 s function limit
export const FEED_TIMEOUT_MS = 10000;
export const LOCK_TTL_S = 90;
export const OVERLAP_MS = 10 * 60 * 1000;   // re-read the last 10 minutes; URL de-duplication makes this safe

export type Feed = { id: string; name: string; url: string; interval_minutes: number; last_sync: string | null; last_attempt_at: string | null; failure_count: number | null };

// Failing feeds back off (x2 per consecutive failure, max x8) so they cannot eat the time budget.
export function isDue(f: Feed, now: number) {
  if (!f.last_attempt_at) return true;
  const mult = Math.min(2 ** (f.failure_count || 0), 8);
  return now - Date.parse(f.last_attempt_at) >= f.interval_minutes * 60000 * mult;
}

// Oldest attempt first (never-attempted feeds first), so pending feeds are always served before feeds already refreshed.
// since != null: a manual "cycle" - every feed not yet attempted since that moment, whatever its interval.
export function pickFeeds(feeds: Feed[], now: number, o: { force?: boolean; since?: number | null }) {
  const at = (f: Feed) => (f.last_attempt_at ? Date.parse(f.last_attempt_at) : 0);
  return [...feeds].sort((a, b) => at(a) - at(b)).filter((f) => (o.since != null ? at(f) < o.since : o.force ? true : isDue(f, now)));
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
