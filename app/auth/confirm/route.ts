import { NextResponse } from 'next/server';
import { sb } from '@/lib/supabase-server';
import { sameOrigin, svc } from '@/lib/admin';
import { sendMail, hashEmail } from '@/lib/mailer';
import { welcomeEmail } from '@/lib/emailTemplates';

const TYPES = ['recovery', 'email', 'signup', 'email_change'];
const esc = (x: string) => x.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const origin = (u: URL) => (process.env.NEXT_PUBLIC_SITE_URL || u.origin).replace(/\/+$/, '');
const bad = (base: string, type: string | null) => NextResponse.redirect(type === 'recovery' ? `${base}/forgot-password?error=expired` : `${base}/login?error=${encodeURIComponent('This link is invalid, expired or was already used. Please request a new one.')}`, 303);
const okHash = (t: string | null) => !!t && t.length >= 10 && t.length <= 300 && /^[A-Za-z0-9_-]+$/.test(t);

// Step 1 (GET): show a button only. Email link scanners that pre-open links cannot consume the one-time token, because nothing is verified on GET.
export async function GET(req: Request) {
  const u = new URL(req.url), base = origin(u), th = u.searchParams.get('token_hash'), type = u.searchParams.get('type');
  if (!okHash(th) || !type || !TYPES.includes(type)) return bad(base, type);
  const rec = type === 'recovery';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>SocialPulse AI</title></head><body style="margin:0;background:#F5F7FB;font-family:Inter,Arial,sans-serif;color:#1E293B"><div style="max-width:400px;margin:12vh auto;padding:16px"><div style="background:#fff;border:1px solid #E2E8F0;border-radius:14px;padding:24px;box-shadow:0 1px 3px rgba(30,41,59,.06)"><h2 style="margin:0 0 8px;color:#4F46E5">SocialPulse AI</h2><p>${rec ? 'Continue to choose a new password.' : 'Confirm your email address to activate your account.'}</p><form method="post" action="/auth/confirm"><input type="hidden" name="token_hash" value="${esc(th!)}"><input type="hidden" name="type" value="${esc(type)}"><button type="submit" style="background:#4F46E5;color:#fff;border:0;border-radius:10px;padding:12px 20px;font-weight:600;font-size:15px;cursor:pointer">${rec ? 'Continue' : 'Confirm email'}</button></form></div></div></body></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex', 'content-security-policy': "frame-ancestors 'none'" } });
}

// Step 2 (POST): verify the token server-side. Works in any browser (no PKCE verifier needed) and the token is single-use.
export async function POST(req: Request) {
  const u = new URL(req.url), base = origin(u);
  if (!sameOrigin(req)) return NextResponse.json({ error: 'Bad origin' }, { status: 403 });
  const f = await req.formData().catch(() => null);
  const th = String(f?.get('token_hash') || ''), type = String(f?.get('type') || '');
  if (!okHash(th) || !TYPES.includes(type)) return bad(base, type);
  const { data, error } = await sb().auth.verifyOtp({ type: type as any, token_hash: th });
  if (error) return bad(base, type);
  if (type === 'recovery') {
    const res = NextResponse.redirect(`${base}/reset-password`, 303);
    res.cookies.set('sp_recovery', '1', { httpOnly: true, secure: base.startsWith('https'), sameSite: 'lax', path: '/', maxAge: 900 });
    return res;
  }
  try { // welcome email: best effort, once per address, never blocks sign-in
    const to = data.user?.email;
    if (to && type !== 'email_change') {
      const s = svc();
      const { count } = await s.from('email_logs').select('id', { count: 'exact', head: true }).eq('to_hash', hashEmail(to)).eq('type', 'welcome');
      if (!count) await sendMail(s, { to, type: 'welcome', ...welcomeEmail() });
    }
  } catch {}
  return NextResponse.redirect(`${base}/`, 303);
}
