import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { supabaseTemplates } from '@/lib/emailTemplates';

// Admin-only: returns the HTML to paste into Supabase > Authentication > Email Templates.
export async function GET(req: Request) {
  if (!(await requireAdmin())) return NextResponse.json({ error: 'Admin only' }, { status: 403 });
  const t = supabaseTemplates[new URL(req.url).searchParams.get('name') || ''];
  return t ? NextResponse.json(t) : NextResponse.json({ error: 'Unknown template' }, { status: 404 });
}
