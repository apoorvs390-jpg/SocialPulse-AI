import test from 'node:test';
import assert from 'node:assert/strict';
import { testApifyIdentity, validApifyToken } from '../lib/tests';

const token = 'apify_api_fake_unit_test_token';
const validIdentity = () => Response.json({ data: { id: 'fake-account-id' } });

test('Apify identity test sends only an authorized read-only GET to the fixed endpoint', async () => {
  let calls = 0;
  const mock: typeof fetch = async (url, init) => {
    calls++;
    assert.equal(url, 'https://api.apify.com/v2/users/me/identity');
    assert.equal(init?.method, 'GET');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.cache, 'no-store');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer ' + token);
    assert.equal(init?.body, undefined);
    return validIdentity();
  };
  const result = await testApifyIdentity(token, mock);
  assert.deepEqual(result, { status: 'connected', error: null });
  assert.equal(calls, 1);
  assert.ok(!JSON.stringify(result).includes('fake-account-id'));
});

test('invalid tokens do not cause network requests', async () => {
  let calls = 0;
  const mock: typeof fetch = async () => { calls++; return validIdentity(); };
  for (const invalid of ['', null, 'abc', 'apify_api_bad\r\nheader', 'https://example.test/token']) {
    assert.equal(validApifyToken(invalid), false);
    assert.equal((await testApifyIdentity(invalid, mock)).status, 'failed');
  }
  assert.equal(calls, 0);
});

test('rejects authentication errors and never exposes secret-bearing provider responses', async () => {
  for (const status of [401, 403, 404, 500]) {
    const mock: typeof fetch = async () => new Response(token, { status });
    const result = await testApifyIdentity(token, mock);
    assert.equal(result.status, 'failed');
    assert.ok(!JSON.stringify(result).includes(token));
    assert.match(result.error!, new RegExp(String(status)));
  }
});

test('handles rate limits', async () => {
  assert.equal((await testApifyIdentity(token, async () => new Response('', { status: 429 }))).status, 'rate_limited');
});

test('rejects an unexpected successful response instead of falsely verifying token', async () => {
  for (const response of [Response.json({ data: {} }), new Response('not json'), Response.json({ data: { id: '' } })]) {
    assert.equal((await testApifyIdentity(token, async () => response)).status, 'failed');
  }
});

test('network failures are generic and do not leak tokens', async () => {
  const result = await testApifyIdentity(token, async () => { throw new Error('secret: ' + token); });
  assert.equal(result.status, 'failed');
  assert.ok(!JSON.stringify(result).includes(token));
});
