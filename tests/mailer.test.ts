import test from 'node:test';
import assert from 'node:assert/strict';
import { friendlyError, sendMail, mask, hashEmail } from '../lib/mailer';
import { welcomeEmail, passwordChangedEmail, supabaseTemplates } from '../lib/emailTemplates';

// Minimal chainable stand-in for the Supabase client; no network.
function stub(cfg: any, count: number) {
  const inserts: any[] = [];
  return { inserts, from: (t: string) => { const q: any = { select: () => q, eq: () => q, gte: () => q, maybeSingle: async () => ({ data: t === 'smtp_config' ? cfg : null }), insert: async (r: any) => { inserts.push(r); return {}; }, then: (res: any) => res({ count }) }; return q; } };
}
const msg = { to: 'someone@example.com', type: 'test', subject: 's', html: 'h', text: 't' };

test('no config / disabled: refuses without network', async () => {
  assert.equal((await sendMail(stub(null, 0), msg)).ok, false);
  assert.equal((await sendMail(stub({ enabled: false, secret_blob: 'x' }, 0), msg)).ok, false);
});
test('per-recipient hourly rate limit is enforced before any connection', async () => {
  const s = stub({ enabled: true, secret_blob: 'x', daily_limit: 400 }, 5);
  const r = await sendMail(s, msg); assert.equal(r.ok, false); assert.match(r.error!, /Rate limit/); assert.equal(s.inserts.length, 0);
});
test('failures are logged with a sanitized error and masked recipient', async () => {
  process.env.CREDENTIAL_ENCRYPTION_KEY = 'unit-test-passphrase-0123456789-abcdefgh';
  const s = stub({ enabled: true, secret_blob: 'not-valid-ciphertext', daily_limit: 400 }, 0);
  const r = await sendMail(s, msg); assert.equal(r.ok, false);
  assert.equal(s.inserts[0].status, 'failed'); assert.equal(s.inserts[0].to_masked, 's***@example.com'); assert.ok(!JSON.stringify(s.inserts[0]).includes('someone@example.com'));
});
test('friendlyError never leaks credentials', () => {
  assert.match(friendlyError({ code: 'EAUTH' }, {}), /Authentication failed/);
  assert.ok(!friendlyError(new Error('bad login topsecretpass123'), { password: 'topsecretpass123' }).includes('topsecretpass123'));
});
test('mask/hash helpers', () => { assert.equal(mask('abc@x.com'), 'a***@x.com'); assert.equal(hashEmail(' A@x.com '), hashEmail('a@x.com')); });
test('templates: branded, light theme, no localhost, links correct', () => {
  for (const t of [welcomeEmail(), passwordChangedEmail('2026-01-02T03:04:05Z'), ...Object.values(supabaseTemplates)]) { const h = (t as any).html; assert.ok(h.includes('SocialPulse AI') && h.includes('#4F46E5') && h.includes('#F5F7FB')); assert.ok(!h.includes('localhost')); }
  assert.ok(supabaseTemplates['reset-password-link'].html.includes('{{ .TokenHash }}') && supabaseTemplates['reset-password-link'].html.includes('type=recovery'));
  assert.ok(supabaseTemplates['confirm-signup-link'].html.includes('type=email'));
  assert.ok(!supabaseTemplates['reset-password-link'].html.includes('ConfirmationURL'));
});
