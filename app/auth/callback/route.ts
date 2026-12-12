import { NextResponse } from 'next/server';
import { sb } from '@/lib/supabase-server';

// Handles Supabase email links: PKCE `code` exchange (sign-up confirmation, password recovery) and `token_hash` verification.
export async function GET(req: Request) {
  const u = new URL(req.url);
  const base = (process.env.NEXT_PUBLIC_SITE_URL || u.origin).replace(/\/+$/, '');
  let next = '/';
  try { const r = new URL(u.searchParams.get('next') || '/', base); if (r.origin === new URL(base).origin) next = r.pathname + r.search; } catch {}
  const code = u.searchParams.get('code'), th = u.searchParams.get('token_hash'), type = u.searchParams.get('type');
  const s = sb();
  let failed = true;
  if (code) failed = !!(await s.auth.exchangeCodeForSession(code)).error;
  else if (th && type) failed = !!(await s.auth.verifyOtp({ type: type as any, token_hash: th })).error;
  if (failed) {
    const m = 'This link is invalid or expired, or it was opened in a different browser than the one that requested it. Please request a new one.';
    return NextResponse.redirect(`${base}/login?error=${encodeURIComponent(m)}`);
  }
  const res = NextResponse.redirect(base + next);
  if (next.startsWith('/reset-password')) res.cookies.set('sp_recovery', '1', { httpOnly: true, secure: base.startsWith('https'), sameSite: 'lax', path: '/', maxAge: 900 });
  return res;
}
