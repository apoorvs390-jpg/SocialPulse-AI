import { NextResponse } from 'next/server';
import { requireAdmin, sameOrigin, svc } from '@/lib/admin';
import { syncRss } from '@/lib/sync';

export const maxDuration = 60;

// "Sync Now" button: admin only, ignores feed intervals.
export async function POST(req: Request) {
  if (!sameOrigin(req) || !(await requireAdmin())) return NextResponse.json({ error: 'Admin only' }, { status: 403 });
  return NextResponse.json(await syncRss(svc(), true));
}
