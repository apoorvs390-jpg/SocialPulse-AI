import { NextResponse } from 'next/server';
import { requireAdmin, sameOrigin, svc } from '@/lib/admin';

const ROLES = ['admin', 'editor', 'viewer'];
const deny = () => NextResponse.json({ error: 'Admin only' }, { status: 403 });

// Admin-only user management. Runs with the service role on the server; the browser can never change roles itself.
export async function GET() {
  const me = await requireAdmin();
  if (!me) return deny();
  const { data, error } = await svc().from('profiles').select('id,email,display_name,role,created_at').order('created_at');
  return error ? NextResponse.json({ error: error.message }, { status: 500 }) : NextResponse.json({ rows: data, me: me.id });
}

export async function PATCH(req: Request) {
  const me = sameOrigin(req) ? await requireAdmin() : null;
  if (!me) return deny();
  const b = await req.json().catch(() => null);
  if (!b || typeof b.id !== 'string' || !ROLES.includes(b.role)) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  if (b.id === me.id) return NextResponse.json({ error: 'You cannot change your own role (this prevents locking yourself out).' }, { status: 400 });
  const { data, error } = await svc().from('profiles').update({ role: b.role }).eq('id', b.id).select('id');
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return data?.length ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'User not found' }, { status: 404 });
}
