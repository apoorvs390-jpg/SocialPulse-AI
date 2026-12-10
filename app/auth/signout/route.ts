import { NextResponse } from 'next/server';
import { sb } from '@/lib/supabase-server';

export async function POST(req: Request) {
  await sb().auth.signOut();
  return NextResponse.redirect(new URL('/login', req.url), 303);
}
