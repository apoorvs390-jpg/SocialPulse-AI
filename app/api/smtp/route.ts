import { NextResponse } from 'next/server';
import { requireAdmin, sameOrigin, svc } from '@/lib/admin';
import { decrypt, encrypt } from '@/lib/crypto';
import { validateSmtp, GMAIL } from '@/lib/smtp';
import { mask } from '@/lib/mailer';

const deny = () => NextResponse.json({ error: 'Admin only' }, { status: 403 });
const COLS = 'provider,host,port,tls,sender_name,sender_email,username_hint,enabled,daily_limit,status,last_test_at,last_error,updated_at,secret_blob';

// Never returns the password or ciphertext: only whether a password is stored.
export async function GET() {
  if (!(await requireAdmin())) return deny();
  const s = svc();
  const { data } = await s.from('smtp_config').select(COLS).eq('id', 1).maybeSingle();
  const cnt = (f?: string) => { let q = s.from('email_logs').select('id', { count: 'exact', head: true }); if (f) q = q.eq('status', f); return q; };
  const [t, a, f, logs] = await Promise.all([cnt(), cnt('accepted'), cnt('failed'), s.from('email_logs').select('at,type,status,to_masked,error').order('at', { ascending: false }).limit(50)]);
  const { secret_blob, ...pub } = (data || {}) as any;
  return NextResponse.json({ config: data ? { ...pub, has_password: !!secret_blob } : null, defaults: GMAIL, stats: { total: t.count || 0, accepted: a.count || 0, failed: f.count || 0 }, logs: logs.data || [] });
}

export async function PUT(req: Request) {
  if (!sameOrigin(req) || !(await requireAdmin())) return deny();
  const v = validateSmtp(await req.json().catch(() => null));
  if (v.error) return NextResponse.json({ error: v.error }, { status: 400 });
  const x = v.value, s = svc();
  const { data: old } = await s.from('smtp_config').select('secret_blob,host,enabled').eq('id', 1).maybeSingle();
  let cur: any = {};
  try { cur = old?.secret_blob ? decrypt(old.secret_blob) : {}; } catch { return NextResponse.json({ error: 'Stored credentials cannot be decrypted (was CREDENTIAL_ENCRYPTION_KEY changed?). Delete the SMTP configuration and enter it again.' }, { status: 500 }); }
  const username = x.username || cur.username, password = x.password || cur.password;
  if (!username || !password) return NextResponse.json({ error: 'Username and password (Google App Password) are required.' }, { status: 400 });
  let blob: string;
  try { blob = encrypt({ username, password }); } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 500 }); }
  const changed = !!x.password || !!x.username || old?.host !== x.host;
  const row: any = { id: 1, provider: x.provider, host: x.host, port: x.port, tls: x.tls, sender_name: x.sender_name, sender_email: x.sender_email, secret_blob: blob, username_hint: mask(username), daily_limit: x.daily_limit, updated_at: new Date().toISOString() };
  if (changed) { row.status = 'untested'; row.last_error = null; row.enabled = false; }
  const { error } = await s.from('smtp_config').upsert(row);
  return error ? NextResponse.json({ error: error.message }, { status: 500 }) : NextResponse.json({ ok: true, note: changed ? 'Saved. Run Test connection, then enable SMTP.' : 'Saved.' });
}

export async function PATCH(req: Request) {
  if (!sameOrigin(req) || !(await requireAdmin())) return deny();
  const b = await req.json().catch(() => null), s = svc();
  const { data } = await s.from('smtp_config').select('status').eq('id', 1).maybeSingle();
  if (!data) return NextResponse.json({ error: 'Save a configuration first.' }, { status: 404 });
  if (b?.enabled && data.status !== 'connected') return NextResponse.json({ error: 'Run a successful Test connection before enabling SMTP.' }, { status: 400 });
  const { error } = await s.from('smtp_config').update({ enabled: !!b?.enabled }).eq('id', 1);
  return error ? NextResponse.json({ error: error.message }, { status: 500 }) : NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  if (!sameOrigin(req) || !(await requireAdmin())) return deny();
  const { error } = await svc().from('smtp_config').delete().eq('id', 1);
  return error ? NextResponse.json({ error: error.message }, { status: 500 }) : NextResponse.json({ ok: true });
}
