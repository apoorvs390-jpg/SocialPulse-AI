import { NextResponse } from 'next/server';
import { svc } from '@/lib/admin';
import { syncRss } from '@/lib/sync';

export const maxDuration = 60;

// Called by cron-job.org (or Supabase pg_cron). Protected by CRON_SECRET (Authorization: Bearer ...).
// Each call is time-boxed: newspaper RSS feeds first (most overdue first), then a few subject searches, then a classification backfill batch.
// HTTP status tells the scheduler the truth: 200 = success, partial or skipped (JSON `status` says which); 500/503 = the run could not work.
async function run(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ status: 'unauthorized', error: 'Unauthorized' }, { status: 401 });
  const r = await syncRss(svc(), { force: false, trigger: 'cron' });
  return NextResponse.json(r, { status: r.status === 'failed' ? (r.error === 'lock_unavailable' ? 503 : 500) : 200 });
}
export { run as GET, run as POST };
