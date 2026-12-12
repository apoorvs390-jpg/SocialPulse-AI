import nodemailer from 'nodemailer';
import { createHash } from 'crypto';
import { decrypt, redact } from '@/lib/crypto';
import { checkUrl } from '@/lib/ssrf';

export const PER_RECIPIENT_PER_HOUR = 5;
export const mask = (e: string) => { const [u, d] = e.split('@'); return `${(u || '')[0] || ''}***@${d || ''}`; };
export const hashEmail = (e: string) => createHash('sha256').update(e.trim().toLowerCase()).digest('hex');

// Turns SMTP errors into short, safe messages. Credentials are redacted before anything is stored or shown.
export function friendlyError(e: any, secrets: any): string {
  const c = e?.code, r = e?.responseCode;
  if (c === 'EAUTH' || r === 535 || r === 534) return 'Authentication failed. Check the username and the Google App Password.';
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'ECONNREFUSED'].includes(c)) return 'Could not connect to the SMTP server. Check host, port and TLS mode.';
  if (c === 'EENVELOPE') return 'The server rejected the sender or recipient address.';
  return redact(String(e?.message || 'Unknown SMTP error'), secrets).slice(0, 200);
}

async function build(cfg: any) {
  const sec = decrypt(cfg.secret_blob);
  await checkUrl('https://' + cfg.host); // blocks private/unresolvable hosts
  const t = nodemailer.createTransport({ host: cfg.host, port: cfg.port, secure: cfg.tls === 'ssl', requireTLS: cfg.tls === 'starttls', auth: { user: sec.username, pass: sec.password }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000 });
  return { t, sec };
}

export async function verifySmtp(cfg: any): Promise<{ ok: boolean; error?: string }> {
  let sec: any = {};
  try { const b = await build(cfg); sec = b.sec; await b.t.verify(); return { ok: true }; } catch (e: any) { return { ok: false, error: friendlyError(e, sec) }; }
}

export async function sendMail(s: any, o: { to: string; type: string; subject: string; html: string; text: string }, ignoreEnabled = false): Promise<{ ok: boolean; error?: string }> {
  const { data: cfg } = await s.from('smtp_config').select('*').eq('id', 1).maybeSingle();
  if (!cfg || (!cfg.enabled && !ignoreEnabled) || !cfg.secret_blob) return { ok: false, error: 'SMTP is not configured or is disabled.' };
  const h = hashEmail(o.to), hourAgo = new Date(Date.now() - 36e5).toISOString(), dayAgo = new Date(Date.now() - 864e5).toISOString();
  const per = await s.from('email_logs').select('id', { count: 'exact', head: true }).eq('to_hash', h).gte('at', hourAgo);
  if ((per.count || 0) >= PER_RECIPIENT_PER_HOUR) return { ok: false, error: 'Rate limit: too many emails to this address in the last hour.' };
  const day = await s.from('email_logs').select('id', { count: 'exact', head: true }).eq('status', 'accepted').gte('at', dayAgo);
  if ((day.count || 0) >= cfg.daily_limit) return { ok: false, error: 'Daily email limit reached. Nothing more will be sent today.' };
  let sec: any = {};
  const log = (status: string, error: string | null) => s.from('email_logs').insert({ type: o.type, status, to_masked: mask(o.to), to_hash: h, error });
  try {
    const b = await build(cfg); sec = b.sec;
    await b.t.sendMail({ from: { name: cfg.sender_name, address: cfg.sender_email }, to: o.to, subject: o.subject, html: o.html, text: o.text });
    await log('accepted', null);
    return { ok: true };
  } catch (e: any) {
    const m = friendlyError(e, sec);
    await log('failed', m);
    return { ok: false, error: m };
  }
}
