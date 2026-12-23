import { NextResponse } from 'next/server';
import { svc } from '@/lib/admin';
import { syncRss } from '@/lib/sync';
import { syncYoutube } from '@/lib/social-sync';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

async function run(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const started = Date.now();
  const s = svc();
  // Isolate YouTube errors so the existing RSS worker keeps operating.
  const youtube = await syncYoutube(s, { force: false, budgetMs: 16000 })
    .catch(() => ({ ok: false, status: 'error', errors: ['YouTube sync failed'] }));

  const remaining = 46000 - (Date.now() - started);
  if (remaining < 3000) {
    return NextResponse.json({
      ok: true, locked: false, done: false, timedOut: true,
      durationMs: Date.now() - started, cycleStart: started, details: [],
      total: 0, eligible: 0, processed: 0, succeeded: 0, failed: 0,
      inserted: 0, duplicates: 0, stale: 0, invalid: 0,
      classified: 0, remaining: 0, feeds: 0, skipped: 0, errors: 0,
      rssDeferred: true, youtube
    });
  }
  const rss = await syncRss(s, {
    force: false, trigger: 'cron', budgetMs: remaining
  });
  return NextResponse.json({ ...rss, youtube });
}
export { run as GET, run as POST };
