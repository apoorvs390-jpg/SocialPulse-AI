import { NextResponse } from 'next/server';
import { svc } from '@/lib/admin';
import { syncRss } from '@/lib/sync';

export const maxDuration = 60;

// Called on a schedule by Supabase pg_cron (see supabase/cron.sql). Protected by CRON_SECRET.
// Each call is time-boxed and processes the most overdue feeds first; whatever is left is picked up by the next call.
async function run(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json(await syncRss(svc(), { force: false, trigger: 'cron' }));
}
export { run as GET, run as POST };
