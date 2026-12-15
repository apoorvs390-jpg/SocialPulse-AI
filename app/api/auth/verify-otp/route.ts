import { NextResponse } from 'next/server';
import { sb } from '@/lib/supabase-server';
import { sameOrigin, svc } from '@/lib/admin';
import { isEmail } from '@/lib/smtp';
import { isOtp } from '@/lib/mask';
import { checkLimit, keyHash, recordFailure } from '@/lib/otp';
import { hashEmail, sendMail } from '@/lib/mailer';
import { welcomeEmail } from '@/lib/emailTemplates';

const out = (status: number, error: string) => NextResponse.json({ error }, { status });

// Verifies the emailed 6-digit code with Supabase's own verifyOtp (the code is never generated, stored or compared by this app).
// The session is created in THIS browser, so the email can be read on any other device.
//   signup   -> verifyOtp type 'email'    -> user is signed in
//   recovery -> verifyOtp type 'recovery' -> recovery session + short-lived sp_recovery cookie, required by /reset-password
export async function POST(req: Request) {
  if (!sameOrigin(req)) return out(403, 'bad_origin');
  const b = await req.json().catch(() => null);
  const email = String(b?.email || '').trim().toLowerCase(), token = String(b?.token || '').trim(), purpose = b?.purpose;
  if (!isEmail(email) || !isOtp(token) || (purpose !== 'signup' && purpose !== 'recovery')) return out(400, 'invalid_input');

  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
  const eh = keyHash('e:' + email), ih = keyHash('i:' + ip), s = svc();
  const lim = await checkLimit(s, eh, ih);
  if (lim === 'error') return out(503, 'unavailable');
  if (lim === 'locked') return out(429, 'locked');

  const { data, error } = await sb().auth.verifyOtp({ email, token, type: purpose === 'signup' ? 'email' : 'recovery' });
  if (error) {
    if (error.status === 429) return out(429, 'rate_limited');                 // Supabase's own limiter
    if (!error.status || error.status >= 500) return out(503, 'unavailable');
    await recordFailure(s, eh, ih, purpose);                                   // wrong, expired or already-used code: one answer for all
    return out(400, 'invalid_or_expired');
  }

  const res = NextResponse.json({ ok: true });
  if (purpose === 'recovery') {
    res.cookies.set('sp_recovery', '1', { httpOnly: true, secure: new URL(req.url).protocol === 'https:' || !!process.env.VERCEL, sameSite: 'lax', path: '/', maxAge: 900 });
  } else {
    try { // welcome email: best effort, once per address, never blocks sign-in
      const to = data.user?.email;
      if (to) {
        const { count } = await s.from('email_logs').select('id', { count: 'exact', head: true }).eq('to_hash', hashEmail(to)).eq('type', 'welcome');
        if (!count) await sendMail(s, { to, type: 'welcome', ...welcomeEmail() });
      }
    } catch {}
  }
  return res;
}
