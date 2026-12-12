import { redirect } from 'next/navigation';
import { sb } from '@/lib/supabase-server';

// Server-side identity for pages/layouts. Missing profile => least privilege ('viewer').
export async function getMe() {
  const s = sb();
  const { data: { user } } = await s.auth.getUser();
  if (!user) redirect('/login');
  const { data: p } = await s.from('profiles').select('role,display_name').eq('id', user.id).single();
  return { user, role: (p?.role as string) || 'viewer', name: (p?.display_name as string) || '' };
}

// Pages that only administrators may open. The UI also hides their links, but THIS is the enforcement.
export async function adminOnly() {
  const m = await getMe();
  if (m.role !== 'admin') redirect('/');
  return m;
}
