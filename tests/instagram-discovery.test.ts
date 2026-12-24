import test from 'node:test';
import assert from 'node:assert/strict';
import { testInstagramDiscovery, validInstagramId, validInstagramToken } from '../lib/instagram-discovery';

const id = '17841400000000001';
const token = 'EA_fake_unit_test_token_1234567890';
const good = () => Response.json({
  id, business_discovery: { id: '17841400000000002', username: 'bluebottle', media_count: 123 }
});
test('connects using an HTTPS GET to the fixed official endpoint and never puts token in URL', async () => {
  let calls = 0;
  const mock: typeof fetch = async (input, init) => {
    calls++;
    const u = new URL(String(input));
    assert.equal(u.origin, 'https://graph.facebook.com');
    assert.equal(u.pathname, '/v27.0/' + id);
    assert.equal(u.searchParams.get('fields'), 'business_discovery.username(bluebottle){id,username,media_count}');
    assert.equal(u.searchParams.has('access_token'), false);
    assert.equal(init?.method, 'GET');
    assert.equal(init?.cache, 'no-store');
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer ' + token);
    return good();
  };
  assert.deepEqual(await testInstagramDiscovery(id, token, mock), { status: 'connected', error: null });
  assert.equal(calls, 1);
});
test('validates account ID as a decimal string, not a number or URL, and refuses malformed tokens', async () => {
  let calls = 0;
  const mock: typeof fetch = async () => { calls++; return good(); };
  assert.equal(validInstagramId(id), true);
  assert.equal(validInstagramToken(token), true);
  for (const bad of ['', Number(id), '../me', 'https://example.test/', '123?access_token=x', '0123456']) {
    assert.equal((await testInstagramDiscovery(bad, token, mock)).status, 'failed');
  }
  for (const bad of ['', null, 'Bearer ' + token, token + '\r\nInjected: test', 'https://example.test/']) {
    assert.equal((await testInstagramDiscovery(id, bad, mock)).status, 'failed');
  }
  assert.equal(calls, 0);
});
test('recognizes Graph rate limit errors even when HTTP is 400', async () => {
  for (const code of [4, 17, 32, 613, 80002]) {
    const mock: typeof fetch = async () => Response.json({ error: { code, message: token } }, { status: 400 });
    assert.equal((await testInstagramDiscovery(id, token, mock)).status, 'rate_limited');
  }
});
test('reports permission and expired-token errors without leaking raw provider messages', async () => {
  for (const code of [190, 10, 200, 100]) {
    const mock: typeof fetch = async () => Response.json({ error: { code, message: token } }, { status: 400 });
    const result = await testInstagramDiscovery(id, token, mock);
    assert.equal(result.status, 'failed');
    assert.ok(!JSON.stringify(result).includes(token));
  }
});
test('rejects incomplete, wrong-account and malformed successful responses', async () => {
  for (const body of [{}, { id }, { id: '999999', business_discovery: { id, username: 'bluebottle', media_count: 123 } },
    { id, business_discovery: { id, username: 'wrong', media_count: 123 } }, { id, business_discovery: { id, username: 'bluebottle' } },
    { id, business_discovery: { id, username: 'bluebottle', media_count: -1 } }]) {
    assert.equal((await testInstagramDiscovery(id, token, async () => Response.json(body))).status, 'failed');
  }
  assert.equal((await testInstagramDiscovery(id, token, async () => new Response('not JSON'))).status, 'failed');
});
test('redacts network failures and accepts an account with no posts', async () => {
  const failure = await testInstagramDiscovery(id, token, async () => { throw new Error(token); });
  assert.equal(failure.status, 'failed');
  assert.ok(!JSON.stringify(failure).includes(token));
  assert.equal((await testInstagramDiscovery(id, token, async () => Response.json({
    id, business_discovery: { id: '17841400000000002', username: 'bluebottle', media_count: 0 }
  }))).status, 'connected');
});
