import { NextResponse } from 'next/server';
import { svc } from '@/lib/admin';
import { syncRss } from '@/lib/sync';

export const maxDuration = 60;

// Called on a schedule by Supabase pg_cron (see supabase/cron.sql). Protected by CRON_SECRET.
async function run(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json(await syncRss(svc(), false));
}
export { run as GET, run as POST };
