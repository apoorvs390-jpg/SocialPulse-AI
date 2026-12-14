import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isOtp, maskEmail, isRateLimited, OTP_TTL_MS, RESEND_SECONDS } from '../lib/mask';
import { checkLimit, recordFailure, keyHash, LIMITS } from '../lib/otp';
import { supabaseTemplates } from '../lib/emailTemplates';

const src = (p: string) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('isOtp accepts exactly six digits', () => {
  assert.ok(isOtp('123456') && isOtp('000000'));
  for (const bad of ['12345', '1234567', '12345a', ' 123456', '123 456', '', null, undefined, 123456]) assert.ok(!isOtp(bad as any), String(bad));
});
test('maskEmail hides the address but keeps the domain', () => {
  assert.equal(maskEmail('john.doe@gmail.com'), 'j******e@gmail.com');
  assert.equal(maskEmail('ab@x.com'), 'a*@x.com');
  assert.equal(maskEmail('a@x.com'), 'a*@x.com');
  assert.equal(maskEmail('nonsense'), '***');
  assert.ok(!maskEmail('priya.sharma@example.org').includes('riya.sharm'));
});
test('rate-limit detection', () => {
  assert.ok(isRateLimited({ status: 429 }) && isRateLimited({ code: 'over_email_send_rate_limit' }) && !isRateLimited({ status: 400 }));
  assert.equal(OTP_TTL_MS, 600000); assert.equal(RESEND_SECONDS, 60);
});
test('keyHash is stable, keyed and never contains the input', () => {
  process.env.CREDENTIAL_ENCRYPTION_KEY = 'unit-test-passphrase-0123456789-abcdefgh';
  const a = keyHash('e:a@example.com');
  assert.equal(a, keyHash('e:a@example.com')); assert.notEqual(a, keyHash('e:b@example.com')); assert.match(a, /^[0-9a-f]{64}$/);
  assert.ok(!a.includes('example'));
});

// Chainable stand-in for the Supabase client.
function stub(counts: { email?: number; ip?: number }, fail = false) {
  const log: any[] = [];
  return { log, from: () => {
    let col = '';
    const q: any = { select: () => q, delete: () => q, eq: (c: string) => { col = c; return q; }, gte: () => q, lt: () => { log.push('delete'); return Promise.resolve({}); }, insert: (r: any) => { log.push(r); return Promise.resolve({}); },
      then: (res: any) => res(fail ? { error: { message: 'down' } } : { count: col === 'email_hash' ? counts.email ?? 0 : counts.ip ?? 0 }) };
    return q;
  } };
}
test('limiter: allows below the threshold, locks at 5 per email or 20 per IP', async () => {
  assert.equal(await checkLimit(stub({ email: 4, ip: 19 }), 'e', 'i'), 'ok');
  assert.equal(await checkLimit(stub({ email: LIMITS.emailFailures }), 'e', 'i'), 'locked');
  assert.equal(await checkLimit(stub({ ip: LIMITS.ipFailures }), 'e', 'i'), 'locked');
});
test('limiter fails closed when its storage is unavailable', async () => assert.equal(await checkLimit(stub({}, true), 'e', 'i'), 'error'));
test('recordFailure stores only hashes and prunes old rows', async () => {
  const s = stub({}); await recordFailure(s, 'EH', 'IH', 'signup');
  assert.deepEqual(s.log[0], { email_hash: 'EH', ip_hash: 'IH', purpose: 'signup' }); assert.equal(s.log[1], 'delete');
});

test('OTP templates use the Supabase Token variable and contain no link', () => {
  for (const k of ['confirm-signup', 'reset-password']) {
    const h = supabaseTemplates[k].html;
    assert.ok(h.includes('{{ .Token }}'), k);
    assert.ok(!/ConfirmationURL|TokenHash|<a /.test(h), k + ' must not contain a link');
    assert.ok(h.includes('#4F46E5') && h.includes('SocialPulse AI') && h.includes('10 minutes') && !h.includes('localhost'), k);
  }
});

test('verify route: Supabase verifyOtp with the documented types, no manual OTP handling', () => {
  const s = src('app/api/auth/verify-otp/route.ts');
  assert.match(s, /verifyOtp\(\{ email, token, type: purpose === 'signup' \? 'email' : 'recovery' \}\)/);
  assert.match(s, /sameOrigin\(req\)/); assert.match(s, /checkLimit/); assert.match(s, /recordFailure/);
  assert.ok(!/Math\.random|randomInt|generateOtp|createHash\('sha256'\)\.update\(token/.test(s));
  assert.ok(!/NEXT_PUBLIC_[A-Z_]*SERVICE/.test(s));
});
test('auth pages never log or place secrets in URLs', () => {
  for (const f of ['app/register/page.tsx', 'app/verify-email/page.tsx', 'app/forgot-password/page.tsx', 'components/OtpVerify.tsx', 'app/api/auth/verify-otp/route.ts']) {
    const s = src(f); assert.ok(!/console\.(log|error|warn)/.test(s), f + ' logs');
    assert.ok(!/[?&](token|password|code|otp)=/i.test(s), f + ' puts a secret in a URL');
  }
  assert.ok(!/sessionStorage\.setItem\([^)]*password/i.test(src('app/register/page.tsx')), 'password must not be stored');
});
test('registration, recovery and verification pages are public in middleware; reset needs the recovery cookie', () => {
  const m = src('middleware.ts');
  for (const p of ['/login', '/register', '/verify-email', '/forgot-password', '/reset-password']) assert.ok(m.includes(`'${p}'`), p);
  assert.match(m, /sp_recovery/);
});
