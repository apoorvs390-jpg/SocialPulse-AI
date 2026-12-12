import { NextResponse } from 'next/server';
import { sb } from '@/lib/supabase-server';

// Placeholder for future Meta / X / AI adapters. Admin only. Secrets will be read from server env vars only.
async function handler(_: Request, { params }: { params: { provider: string } }) {
  const s = sb();
  const { data: { user } } = await s.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const { data: p } = await s.from('profiles').select('role').eq('id', user.id).single();
  if (p?.role !== 'admin') return NextResponse.json({ error: 'Admin role required' }, { status: 403 });
  return NextResponse.json({ provider: params.provider, status: 'not_implemented', message: 'No live adapter exists yet; nothing was contacted.' }, { status: 501 });
}

export { handler as GET, handler as POST };
