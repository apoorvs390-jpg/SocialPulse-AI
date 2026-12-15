// Browser-safe helpers for the one-time-code screens (no Node imports).
export const OTP_TTL_MS = 10 * 60 * 1000;   // must match "Email OTP expiration" = 600 s in Supabase (docs/OTP_SETUP.md)
export const RESEND_SECONDS = 60;           // Supabase also enforces a 60 s per-user minimum between emails
export const isOtp = (t: any) => typeof t === 'string' && /^[0-9]{6}$/.test(t);

// j***e@gmail.com style: first and last character of the name part, never the whole address.
export function maskEmail(e: string) {
  const [u, d] = String(e).split('@');
  if (!u || !d) return '***';
  const m = u.length <= 2 ? u[0] + '*' : u[0] + '*'.repeat(Math.min(u.length - 2, 6)) + u[u.length - 1];
  return `${m}@${d}`;
}

export const isRateLimited = (err: any) => err?.status === 429 || err?.code === 'over_email_send_rate_limit' || err?.code === 'over_request_rate_limit';
export const RATE_MSG = 'Too many requests. Please wait a minute before asking for another code.';
