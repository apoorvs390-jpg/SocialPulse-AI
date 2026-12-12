import { NextResponse } from 'next/server';
import { sb } from '@/lib/supabase-server';
import { sameOrigin } from '@/lib/admin';

export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: 'Bad origin' }, { status: 403 });
  await sb().auth.signOut();
  return NextResponse.redirect(new URL('/login', req.url), 303);
}
