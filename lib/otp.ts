import { createHmac } from 'crypto';

// Server-side brute-force protection for 6-digit codes (1,000,000 possibilities): 5 wrong tries per email and 20 per IP per 15 minutes.
export const LIMITS = { emailFailures: 5, ipFailures: 20, windowMs: 15 * 60 * 1000 };

// Keyed hash so the table never holds a readable email or IP.
export const keyHash = (v: string) => createHmac('sha256', process.env.CREDENTIAL_ENCRYPTION_KEY || 'socialpulse').update(v).digest('hex');

export async function checkLimit(s: any, eh: string, ih: string): Promise<'ok' | 'locked' | 'error'> {
  const since = new Date(Date.now() - LIMITS.windowMs).toISOString();
  const q = (col: string, v: string) => s.from('auth_attempts').select('id', { count: 'exact', head: true }).eq(col, v).gte('at', since);
  const [a, b] = await Promise.all([q('email_hash', eh), q('ip_hash', ih)]);
  if (a.error || b.error) return 'error';   // fail closed: no limiter, no verification
  return (a.count || 0) >= LIMITS.emailFailures || (b.count || 0) >= LIMITS.ipFailures ? 'locked' : 'ok';
}

export async function recordFailure(s: any, eh: string, ih: string, purpose: string) {
  await s.from('auth_attempts').insert({ email_hash: eh, ip_hash: ih, purpose });
  await s.from('auth_attempts').delete().lt('at', new Date(Date.now() - 864e5).toISOString());
}
