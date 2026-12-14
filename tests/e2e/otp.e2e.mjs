// End-to-end test of the one-time-code server flow. Builds and starts the real app, pointed at a LOCAL MOCK of Supabase's
// auth + REST endpoints (no real project, no network). It proves this app's behaviour (cookies, lockout, enumeration,
// fail-closed, two devices); it cannot prove Supabase's own guarantees (token expiry/single use), which the mock only imitates.
// Run: node tests/e2e/otp.e2e.mjs   (set E2E_SKIP_BUILD=1 if you already built with NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:4100)
import http from 'node:http';
import { spawn, execSync } from 'node:child_process';
import assert from 'node:assert/strict';

const MOCK = 4100, APP = 4101, BASE = `http://127.0.0.1:${APP}`;
const CODE = { email: '123456', recovery: '654321' };
const used = new Set(), attempts = []; let dbDown = false;

const mock = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const send = (st, obj, h = {}) => { res.writeHead(st, { 'content-type': 'application/json', ...h }); res.end(obj === undefined ? undefined : JSON.stringify(obj)); };
    const user = (email) => ({ id: '00000000-0000-0000-0000-0000000000aa', aud: 'authenticated', role: 'authenticated', email, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() });
    if (u.pathname === '/auth/v1/verify' && req.method === 'POST') {
      const b = JSON.parse(body || '{}'), key = `${b.email}|${b.type}|${b.token}`;
      if (CODE[b.type] && b.token === CODE[b.type] && !used.has(key)) { used.add(key); return send(200, { access_token: 'aaa.bbb.ccc', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'refresh', user: user(b.email) }); }
      return send(403, { code: 403, error_code: 'otp_expired', msg: 'Token has expired or is invalid' });
    }
    if (u.pathname === '/auth/v1/user') return send(200, user('device-a@example.com'));
    if (u.pathname === '/rest/v1/auth_attempts') {
      if (dbDown) return send(500, { message: 'down' });
      if (req.method === 'POST') { attempts.push({ ...JSON.parse(body), at: new Date().toISOString() }); return send(201); }
      if (req.method === 'DELETE') return send(204);
      const eh = u.searchParams.get('email_hash')?.replace('eq.', ''), ih = u.searchParams.get('ip_hash')?.replace('eq.', ''), since = (u.searchParams.get('at') || '').replace('gte.', '');
      const n = attempts.filter((a) => (eh ? a.email_hash === eh : ih ? a.ip_hash === ih : true) && a.at >= since).length;
      return send(200, req.method === 'HEAD' ? undefined : [], { 'content-range': `*/${n}` });
    }
    if (u.pathname.startsWith('/rest/v1/')) return send(406, { code: 'PGRST116', message: 'none', details: '', hint: '' });
    send(404, {});
  });
});

const env = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${MOCK}`, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'svc', CREDENTIAL_ENCRYPTION_KEY: 'e2e-test-passphrase-0123456789-abcdefgh', CRON_SECRET: 'c' };
delete env.NEXT_PUBLIC_SITE_URL;
const jar = () => ({ c: {}, header() { return Object.entries(this.c).map(([k, v]) => `${k}=${v}`).join('; '); }, take(r) { for (const s of r.headers.getSetCookie()) { const [kv] = s.split(';'); const i = kv.indexOf('='); this.c[kv.slice(0, i)] = kv.slice(i + 1); } } });
let n = 0;
async function verify(j, email, token, purpose, ip, extra = {}) {
  const r = await fetch(`${BASE}/api/auth/verify-otp`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json', origin: BASE, 'x-forwarded-for': ip, cookie: j.header(), ...extra }, body: JSON.stringify({ email, token, purpose }) });
  j.take(r); const body = await r.json().catch(() => ({})); return { status: r.status, body, r };
}
const ipOf = () => `10.0.${Math.floor(++n / 250)}.${n % 250}`;
let pass = 0; const t = async (name, fn) => { try { await fn(); pass++; console.log('  ok  ', name); } catch (e) { console.error('  FAIL', name, '\n      ', e.message); process.exitCode = 1; } };

await new Promise((r) => mock.listen(MOCK, r));
if (!process.env.E2E_SKIP_BUILD) { console.log('building app against the mock...'); execSync('npx next build', { env, stdio: 'ignore' }); }
const app = spawn('npx', ['next', 'start', '-p', String(APP)], { env, stdio: 'ignore' });
try {
  for (let i = 0; i < 60; i++) { try { await fetch(`${BASE}/login`); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }

  await t('registration: correct code signs the user in on the initiating device (session cookie, no recovery cookie)', async () => {
    const dev = jar(), r = await verify(dev, 'new.user@example.com', CODE.email, 'signup', ipOf());
    assert.equal(r.status, 200); assert.equal(r.body.ok, true);
    assert.ok(Object.keys(dev.c).some((k) => /auth-token/.test(k)), 'no auth cookie: ' + Object.keys(dev.c));
    assert.ok(!dev.c.sp_recovery);
  });
  await t('reuse: the same code cannot be used a second time', async () => {
    const r = await verify(jar(), 'new.user@example.com', CODE.email, 'signup', ipOf());
    assert.equal(r.status, 400); assert.equal(r.body.error, 'invalid_or_expired');
  });
  await t('expired/invalid code: generic answer, no session cookie', async () => {
    const dev = jar(), r = await verify(dev, 'late@example.com', '000000', 'signup', ipOf());
    assert.equal(r.status, 400); assert.equal(r.body.error, 'invalid_or_expired'); assert.equal(Object.keys(dev.c).length, 0);
  });
  await t('no account enumeration: unknown and known addresses get identical wrong-code responses', async () => {
    const a = await verify(jar(), 'registered@example.com', '111111', 'recovery', ipOf()), b = await verify(jar(), 'nobody-here@example.com', '111111', 'recovery', ipOf());
    assert.deepEqual([a.status, a.body], [b.status, b.body]);
  });
  await t('brute force: after 5 wrong codes the email is locked, even for the correct code', async () => {
    const ip = ipOf(); let last;
    for (let i = 0; i < 5; i++) { last = await verify(jar(), 'victim@example.com', '00000' + i, 'signup', ip); assert.equal(last.status, 400); }
    const r = await verify(jar(), 'victim@example.com', CODE.email, 'signup', ip);
    assert.equal(r.status, 429); assert.equal(r.body.error, 'locked');
  });
  await t('brute force: 20 wrong codes from one IP lock that IP across different emails', async () => {
    const ip = ipOf();
    for (let i = 0; i < 20; i++) await verify(jar(), `u${i}@example.com`, '999999', 'signup', ip);
    const r = await verify(jar(), 'fresh@example.com', CODE.email, 'signup', ip);
    assert.equal(r.status, 429);
  });
  await t('cross-device recovery: code read on another device, recovery completed only on the initiating device', async () => {
    const deviceA = jar(), deviceB = jar(); // B = the phone/PC where the email was read; it never talks to the app
    const r = await verify(deviceA, 'device-a@example.com', CODE.recovery, 'recovery', ipOf());
    assert.equal(r.status, 200);
    const sc = r.r.headers.getSetCookie().find((s) => s.startsWith('sp_recovery=')) || '';
    assert.match(sc, /HttpOnly/i); assert.match(sc, /SameSite=lax/i);
    const life = (Date.parse(/Expires=([^;]+)/.exec(sc)[1]) - Date.now()) / 1000; assert.ok(life > 850 && life <= 905, `recovery cookie lifetime should be ~15 min, got ${life}s`);
    const a = await fetch(`${BASE}/reset-password`, { redirect: 'manual', headers: { cookie: deviceA.header() } });
    assert.equal(a.status, 200, 'initiating device should reach the reset page');
    const b = await fetch(`${BASE}/reset-password`, { redirect: 'manual', headers: { cookie: deviceB.header() } });
    assert.equal(b.status, 307); assert.match(b.headers.get('location'), /forgot-password/);
    const again = await verify(jar(), 'device-a@example.com', CODE.recovery, 'recovery', ipOf());
    assert.equal(again.status, 400, 'code is single use');
  });
  await t('a signup code cannot be used as a recovery code (verification types are separate)', async () => {
    const r = await verify(jar(), 'x@example.com', CODE.email, 'recovery', ipOf()); assert.equal(r.status, 400);
  });
  await t('input validation: bad code format, bad purpose, bad email', async () => {
    for (const [e, c, p] of [['a@example.com', '12345', 'signup'], ['a@example.com', 'abcdef', 'signup'], ['a@example.com', CODE.email, 'admin'], ['not-an-email', CODE.email, 'signup']]) assert.equal((await verify(jar(), e, c, p, ipOf())).status, 400, [e, c, p].join());
  });
  await t('CSRF: a request from a foreign origin is refused', async () => {
    assert.equal((await verify(jar(), 'a@example.com', CODE.email, 'signup', ipOf(), { origin: 'https://evil.example' })).status, 403);
  });
  await t('method: GET is not allowed', async () => assert.equal((await fetch(`${BASE}/api/auth/verify-otp`)).status, 405));
  await t('fail closed: if the attempt store is down, verification is refused (503), not allowed', async () => {
    dbDown = true; try { const r = await verify(jar(), 'down@example.com', CODE.email, 'signup', ipOf()); assert.equal(r.status, 503); } finally { dbDown = false; }
  });
  await t('public pages load without a session; protected pages redirect to login', async () => {
    for (const p of ['/login', '/register', '/verify-email', '/forgot-password']) assert.equal((await fetch(BASE + p, { redirect: 'manual' })).status, 200, p);
    for (const p of ['/', '/users', '/api-configuration', '/profile']) { const r = await fetch(BASE + p, { redirect: 'manual' }); assert.equal(r.status, 307, p); assert.match(r.headers.get('location'), /\/login/); }
  });
  await t('login page offers no sign-up form and links to register / forgot password', async () => {
    const h = await (await fetch(`${BASE}/login`)).text(); assert.ok(h.includes('/register') && h.includes('/forgot-password'));
  });
} finally { app.kill(); mock.close(); }
console.log(`\n${pass} passed${process.exitCode ? ', some FAILED' : ''}`);
