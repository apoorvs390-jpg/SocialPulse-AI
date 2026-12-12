import { NextResponse } from 'next/server';
import { sb } from '@/lib/supabase-server';

// Fallback for Supabase links that arrive as ?code= (PKCE) or ?token_hash=. The preferred recovery path is /auth/confirm.
export async function GET(req: Request) {
  const u = new URL(req.url);
  const base = (process.env.NEXT_PUBLIC_SITE_URL || u.origin).replace(/\/+$/, '');
  const fail = (m: string, to = '/login') => NextResponse.redirect(`${base}${to}?error=${encodeURIComponent(m)}`);
  const ec = u.searchParams.get('error_code');
  if (ec) return fail(ec === 'otp_expired' ? 'This link has expired or was already used. Please request a new one.' : 'This link could not be used. Please request a new one.');
  let next = '/';
  try { const r = new URL(u.searchParams.get('next') || '/', base); if (r.origin === new URL(base).origin) next = r.pathname + r.search; } catch {}
  const code = u.searchParams.get('code'), th = u.searchParams.get('token_hash'), type = u.searchParams.get('type');
  const s = sb();
  let failed = true;
  if (code) failed = !!(await s.auth.exchangeCodeForSession(code)).error;
  else if (th && type) failed = !!(await s.auth.verifyOtp({ type: type as any, token_hash: th })).error;
  if (failed) return fail('This link is invalid or expired, or it was opened in a different browser than the one that requested it. Please request a new one.');
  const res = NextResponse.redirect(base + next);
  if (next.startsWith('/reset-password')) res.cookies.set('sp_recovery', '1', { httpOnly: true, secure: base.startsWith('https'), sameSite: 'lax', path: '/', maxAge: 900 });
  return res;
}
