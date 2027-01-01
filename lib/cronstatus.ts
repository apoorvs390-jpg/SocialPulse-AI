export type Overall = 'success' | 'partial' | 'skipped' | 'failed';

// One honest answer for the scheduler. `rss` is null when the RSS stage was deferred because the time budget was already used up.
// success = everything ran and nothing failed | partial = something failed, is waiting, or was deferred | skipped = another run holds the lock
// failed = the run could not do its job (every feed failed, the lock/feeds could not be read, or nothing worked at all).
export function overallStatus(rss: { ok: boolean; locked: boolean; status?: string } | null, youtube: { ok: boolean }): Overall {
  if (rss?.locked) return 'skipped';
  if (!rss) return youtube.ok ? 'partial' : 'failed';
  if (!rss.ok || rss.status === 'failed') return 'failed';
  return rss.status === 'partial' || !youtube.ok ? 'partial' : 'success';
}
