import { lookup } from 'dns/promises';
import net from 'net';

function priv(ip: string) {
  if (net.isIPv6(ip)) { const l = ip.toLowerCase(); return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || l.startsWith('::ffff:'); }
  const p = ip.split('.').map(Number);
  return p[0] === 10 || p[0] === 127 || p[0] === 0 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168) || (p[0] === 169 && p[1] === 254) || (p[0] === 100 && p[1] >= 64 && p[1] <= 127) || p[0] >= 224;
}

export async function checkUrl(u: string) {
  const x = new URL(u);
  if (x.protocol !== 'https:') throw new Error('Only https URLs are allowed');
  if (x.username || x.password) throw new Error('Credentials inside URLs are not allowed');
  const a = net.isIP(x.hostname) ? [{ address: x.hostname }] : await lookup(x.hostname, { all: true });
  if (!a.length || a.some((e) => priv(e.address))) throw new Error('Private or unresolvable address blocked');
  return x;
}

// SSRF-guarded fetch: https only, blocked private ranges, manual redirects (re-checked), timeout and size cap. Also returns Retry-After.
export async function safeFetch(u: string, o: { headers?: Record<string, string>; timeout?: number; max?: number } = {}) {
  let url = u;
  for (let i = 0; i < 4; i++) {
    await checkUrl(url);
    const r = await fetch(url, { headers: o.headers, redirect: 'manual', signal: AbortSignal.timeout(o.timeout || 10000) });
    const loc = r.headers.get('location');
    if (r.status >= 300 && r.status < 400 && loc) { url = new URL(loc, url).toString(); continue; }
    const rd = r.body?.getReader(), ch: Uint8Array[] = [];
    let n = 0;
    if (rd) for (;;) { const { done, value } = await rd.read(); if (done) break; n += value.length; if (n > (o.max || 2e6)) { await rd.cancel(); break; } ch.push(value); }
    return { status: r.status, text: Buffer.concat(ch).toString('utf8'), retryAfter: r.headers.get('retry-after') };
  }
  throw new Error('Too many redirects');
}
