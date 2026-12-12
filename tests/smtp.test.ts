import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSmtp, isEmail, GMAIL } from '../lib/smtp';

const good = { ...GMAIL, username: 'me@gmail.com', password: 'abcdefghijklmnop', sender_email: 'me@gmail.com', daily_limit: '400' };
test('Gmail defaults are valid', () => { const r = validateSmtp(good); assert.equal(r.error, undefined); assert.equal(r.value.port, 587); assert.equal(r.value.tls, 'starttls'); });
test('rejects IP/URL/odd hosts', () => { for (const h of ['127.0.0.1', 'https://smtp.gmail.com', 'localhost', 'a b.com']) assert.ok(validateSmtp({ ...good, provider: 'custom', host: h }).error, h); });
test('gmail provider must use smtp.gmail.com', () => assert.ok(validateSmtp({ ...good, host: 'smtp.evil.com' }).error));
test('port and TLS must agree', () => { assert.ok(validateSmtp({ ...good, port: 465 }).error); assert.ok(validateSmtp({ ...good, port: 587, tls: 'ssl' }).error); assert.equal(validateSmtp({ ...good, port: 465, tls: 'ssl' }).error, undefined); });
test('rejects disallowed ports', () => assert.ok(validateSmtp({ ...good, port: 25 }).error));
test('blocks header injection', () => { assert.ok(validateSmtp({ ...good, sender_name: 'A\r\nBcc: x@y.com' }).error); assert.ok(validateSmtp({ ...good, sender_email: 'a@b.com\r\nBcc: x@y.com' }).error); assert.ok(validateSmtp({ ...good, password: 'a\nb' }).error); });
test('email validation', () => { assert.ok(isEmail('a@b.co')); for (const e of ['', 'a@b', 'a b@c.com', '<a@b.com>', 'a@b.com\n']) assert.ok(!isEmail(e), e); });
test('daily limit falls back to 400', () => assert.equal(validateSmtp({ ...good, daily_limit: 'abc' }).value.daily_limit, 400));
