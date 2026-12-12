import test from 'node:test';
import assert from 'node:assert/strict';
import { encrypt, decrypt, redact } from '../lib/crypto';

process.env.CREDENTIAL_ENCRYPTION_KEY = 'unit-test-passphrase-0123456789-abcdefgh';

test('encrypt/decrypt round trip and no plaintext in ciphertext', () => {
  const blob = encrypt({ username: 'me@gmail.com', password: 'abcd efgh ijkl mnop' });
  assert.ok(!blob.includes('abcd') && !Buffer.from(blob, 'base64').toString('latin1').includes('mnop'));
  assert.deepEqual(decrypt(blob), { username: 'me@gmail.com', password: 'abcd efgh ijkl mnop' });
});
test('ciphertext is randomized (fresh IV)', () => assert.notEqual(encrypt({ a: 1 }), encrypt({ a: 1 })));
test('tampered ciphertext is rejected', () => {
  const b = Buffer.from(encrypt({ a: 1 }), 'base64'); b[b.length - 1] ^= 1;
  assert.throws(() => decrypt(b.toString('base64')));
});
test('wrong key cannot decrypt', () => {
  const blob = encrypt({ a: 1 });
  process.env.CREDENTIAL_ENCRYPTION_KEY = 'a-completely-different-passphrase-0123456789';
  assert.throws(() => decrypt(blob));
  process.env.CREDENTIAL_ENCRYPTION_KEY = 'unit-test-passphrase-0123456789-abcdefgh';
});
test('missing or short key refuses to encrypt', () => {
  const k = process.env.CREDENTIAL_ENCRYPTION_KEY; process.env.CREDENTIAL_ENCRYPTION_KEY = 'short';
  assert.throws(() => encrypt({ a: 1 })); process.env.CREDENTIAL_ENCRYPTION_KEY = k;
});
test('redact hides secrets in messages', () => assert.equal(redact('login failed for hunter2pass', { password: 'hunter2pass' }), 'login failed for ***'));
