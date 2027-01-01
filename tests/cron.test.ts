import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { overallStatus } from '../lib/cronstatus';

const SECRET = 'cron-test-secret-0123456789-abcdefghijkl';
const load = () => import('../app/api/cron/sync/route');
const signed = (secret = SECRET, ts = Math.floor(Date.now() / 1000), nonce = randomUUID()) => ({
  'x-socialpulse-timestamp': String(ts), 'x-socialpulse-nonce': nonce,
  'x-socialpulse-signature': createHmac('sha256', secret).update(['socialpulse-cron-v1', 'POST', '/api/cron/sync', String(ts), nonce].join('\n'), 'utf8').digest('hex'),
});
const call = async (headers: Record<string, string> = {}) => (await load()).POST(new Request('https://x.test/api/cron/sync', { method: 'POST', headers }));
const env = (o: Record<string, string | undefined>) => { for (const [k, v] of Object.entries(o)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };

// Requests that pass authentication continue to the database step, which cannot work in a unit test (no Supabase): 500, never 401.
test('cron auth: no credentials, short secret, stale or forged signatures are rejected with 401', async () => {
  env({ CRON_SECRET: SECRET, CRON_ALLOW_BEARER: undefined });
  assert.equal((await call()).status, 401);
  assert.equal((await call(signed(SECRET, Math.floor(Date.now() / 1000) - 600))).status, 401);      // stale timestamp (replay window 120 s)
  assert.equal((await call(signed('another-secret-0123456789-abcdefghijklmnop'))).status, 401);      // wrong key
  assert.equal((await call({ ...signed(), 'x-socialpulse-nonce': 'not-a-uuid' })).status, 401);
  env({ CRON_SECRET: 'short' });
  assert.equal((await call(signed('short'))).status, 401);
  env({ CRON_SECRET: SECRET });
});
test('cron auth: a correctly signed request passes authentication', async () => {
  env({ CRON_SECRET: SECRET, CRON_ALLOW_BEARER: undefined });
  assert.notEqual((await call(signed())).status, 401);
});
test('cron auth: a static Bearer header is REFUSED by default (hardened scheme stays the default)', async () => {
  env({ CRON_SECRET: SECRET, CRON_ALLOW_BEARER: undefined });
  assert.equal((await call({ authorization: `Bearer ${SECRET}` })).status, 401);
  env({ CRON_ALLOW_BEARER: '0' });
  assert.equal((await call({ authorization: `Bearer ${SECRET}` })).status, 401);
});
test('cron auth: with CRON_ALLOW_BEARER=1 only the exact secret is accepted (for cron-job.org)', async () => {
  env({ CRON_SECRET: SECRET, CRON_ALLOW_BEARER: '1' });
  assert.equal((await call({ authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await call({ authorization: `Bearer ${SECRET}x` })).status, 401);
  assert.equal((await call({ authorization: SECRET })).status, 401);
  assert.notEqual((await call({ authorization: `Bearer ${SECRET}` })).status, 401);
  env({ CRON_SECRET: 'short-but-matching', CRON_ALLOW_BEARER: '1' });
  assert.equal((await call({ authorization: 'Bearer short-but-matching' })).status, 401);          // a short secret is never accepted
  env({ CRON_SECRET: SECRET, CRON_ALLOW_BEARER: undefined });
});
test('cron status is honest: success, partial, skipped, failed', () => {
  const ok = { ok: true, locked: false, status: 'success' };
  assert.equal(overallStatus(ok, { ok: true }), 'success');
  assert.equal(overallStatus({ ...ok, status: 'partial' }, { ok: true }), 'partial');
  assert.equal(overallStatus(ok, { ok: false }), 'partial');
  assert.equal(overallStatus({ ...ok, locked: true }, { ok: true }), 'skipped');
  assert.equal(overallStatus({ ...ok, status: 'failed' }, { ok: true }), 'failed');
  assert.equal(overallStatus({ ...ok, ok: false }, { ok: true }), 'failed');
  assert.equal(overallStatus(null, { ok: true }), 'partial');     // RSS deferred for lack of time
  assert.equal(overallStatus(null, { ok: false }), 'failed');
});
