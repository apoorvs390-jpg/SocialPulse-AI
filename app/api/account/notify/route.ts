import { NextResponse } from 'next/server';
import { sb } from '@/lib/supabase-server';
import { sameOrigin, svc } from '@/lib/admin';
import { sendMail } from '@/lib/mailer';
import { passwordChangedEmail } from '@/lib/emailTemplates';

// Sends a security notice to the signed-in user's OWN address only (recipient is never taken from the request).
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: 'Bad origin' }, { status: 403 });
  const { data: { user } } = await sb().auth.getUser();
  if (!user?.email) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const b = await req.json().catch(() => null);
  if (b?.type !== 'password_changed') return NextResponse.json({ error: 'Unknown notification' }, { status: 400 });
  const r = await sendMail(svc(), { to: user.email, type: 'password_changed', ...passwordChangedEmail(new Date().toISOString()) });
  return NextResponse.json({ sent: r.ok });
}
