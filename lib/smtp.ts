export const GMAIL = { provider: 'gmail', host: 'smtp.gmail.com', port: 587, tls: 'starttls', sender_name: 'SocialPulse AI' };

const EMAIL = /^[^@<>" ]+@[^@<>" ]+[.][^@<>" ]+$/;
const HOST = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,}$/i;
const ctl = (s: string) => [...s].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);

export const isEmail = (x: any) => typeof x === 'string' && x.length <= 254 && EMAIL.test(x) && !ctl(x);

// Validates the SMTP form. Rejects header-injection characters (CR/LF) and anything that is not a plain hostname.
export function validateSmtp(b: any): { error?: string; value?: any } {
  const provider = b?.provider === 'gmail' || b?.provider === 'custom' ? b.provider : null;
  if (!provider) return { error: 'Choose a provider.' };
  const host = String(b.host || '').trim().toLowerCase();
  if (!HOST.test(host)) return { error: 'Enter a valid SMTP host name (not an IP address or URL).' };
  if (provider === 'gmail' && host !== 'smtp.gmail.com') return { error: 'The Gmail provider must use smtp.gmail.com.' };
  const port = parseInt(b.port, 10);
  if (![465, 587, 2525].includes(port)) return { error: 'Port must be 587 (STARTTLS), 465 (SSL) or 2525.' };
  const tls = b.tls;
  if (tls !== 'starttls' && tls !== 'ssl') return { error: 'Choose STARTTLS or SSL.' };
  if ((port === 465) !== (tls === 'ssl')) return { error: 'Port 465 requires SSL; ports 587 and 2525 require STARTTLS.' };
  const sender_name = String(b.sender_name || '').trim();
  if (!sender_name || sender_name.length > 80 || ctl(sender_name) || /[<>"]/.test(sender_name)) return { error: 'Sender name is required (max 80 characters, no < > or quotes).' };
  const sender_email = String(b.sender_email || '').trim();
  if (!isEmail(sender_email)) return { error: 'Enter a valid sender email address.' };
  const username = String(b.username || '').trim(), password = String(b.password || '');
  if (username.length > 254 || ctl(username)) return { error: 'Invalid username.' };
  if (password.length > 200 || ctl(password)) return { error: 'Invalid password.' };
  const dl = parseInt(b.daily_limit, 10);
  const daily_limit = Number.isFinite(dl) && dl > 0 && dl <= 5000 ? dl : 400;
  return { value: { provider, host, port, tls, sender_name, sender_email, username, password, daily_limit } };
}
