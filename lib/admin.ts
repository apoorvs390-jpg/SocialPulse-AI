import { createClient } from '@supabase/supabase-js';
import { sb } from '@/lib/supabase-server';

// Service-role client: server only, bypasses RLS. Never import from client components.
export const svc = () =>
  createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

export async function requireAdmin() {
  const s = sb();
  const { data: { user } } = await s.auth.getUser();
  if (!user) return null;
  const { data: p } = await s.from('profiles').select('role').eq('id', user.id).single();
  return p?.role === 'admin' ? user : null;
}

// Basic CSRF guard for state-changing requests.
export function sameOrigin(req: Request) {
  const o = req.headers.get('origin');
  if (!o) return true;
  try { return new URL(o).host === req.headers.get('host'); } catch { return false; }
}
