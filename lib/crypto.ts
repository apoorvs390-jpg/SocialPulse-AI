import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

// AES-256-GCM. The key is derived from CREDENTIAL_ENCRYPTION_KEY, which exists only in server env vars.
function key() {
  const p = process.env.CREDENTIAL_ENCRYPTION_KEY || '';
  if (p.length < 32) throw new Error('CREDENTIAL_ENCRYPTION_KEY must be set (at least 32 characters)');
  return createHash('sha256').update(p).digest();
}

export function encrypt(o: object): string {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([c.update(JSON.stringify(o), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}

export function decrypt(s: string): any {
  const b = Buffer.from(s, 'base64'), d = createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
}

export function redact(msg: string, secrets: any): string {
  let m = String(msg || '');
  Object.values(secrets || {}).forEach((v: any) => { if (typeof v === 'string' && v.length > 3) m = m.split(v).join('***'); });
  return m.slice(0, 500);
}
