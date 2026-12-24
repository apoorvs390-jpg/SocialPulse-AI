import { NextResponse } from 'next/server';
import { requireAdmin, sameOrigin, svc } from '@/lib/admin';
import { syncRss } from '@/lib/sync';

export const maxDuration = 60;

// "Sync now": admin only. Processes feeds in time-boxed batches and reports how many are left.
// The client repeats the call with the returned `cycleStart` until `done` (see the RSS Feeds page), so no call approaches the 60 s limit.
export async function POST(req: Request) {
  if (!sameOrigin(req) || !(await requireAdmin())) return NextResponse.json({ error: 'Admin only' }, { status: 403 });
  const b = await req.json().catch(() => null);
  const since = typeof b?.since === 'number' && Number.isFinite(b.since) ? b.since : null;
  const r = await syncRss(svc(), { force: true, since, trigger: 'manual', stages: b?.stages === true });
  if (r.locked) return NextResponse.json({ ...r, error: 'A synchronization is already running. Please wait a minute and try again.' }, { status: 409 });
  if (!r.ok) return NextResponse.json({ ...r, error: 'Synchronization could not start. Check that migration 007 has been applied.' }, { status: 503 });
  return NextResponse.json(r);
}
