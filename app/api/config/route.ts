import { NextResponse } from 'next/server';
import { requireAdmin, sameOrigin, svc } from '@/lib/admin';
import { encrypt, decrypt } from '@/lib/crypto';
import { PROVIDERS } from '@/lib/providers';
import { checkUrl } from '@/lib/ssrf';

const deny = () => NextResponse.json({ error: 'Admin only' }, { status: 403 });
const SECRETS = ['key', 'secret', 'token', 'header_name', 'header_value'];
const PUBLIC = 'provider,enabled,status,last4,base_url,model,sync_minutes,daily_limit,monthly_limit,last_test_at,last_error,updated_at';

// Secrets are never returned: the list exposes only the last 4 characters.
export async function GET(req: Request) {
  if (!(await requireAdmin())) return deny();
  const u = new URL(req.url), v = u.searchParams.get('view'), p = u.searchParams.get('provider') || '';
  const s = svc();
  if (v === 'usage') { const { data } = await s.from('api_usage').select('day,count').eq('provider', p).order('day', { ascending: false }).limit(31); return NextResponse.json({ rows: data || [] }); }
  if (v === 'errors') { const { data } = await s.from('api_error_logs').select('at,message').eq('provider', p).order('at', { ascending: false }).limit(30); return NextResponse.json({ rows: data || [] }); }
  const { data, error } = await s.from('provider_configs').select(PUBLIC);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ rows: data });
}

export async function PUT(req: Request) {
  if (!sameOrigin(req) || !(await requireAdmin())) return deny();
  const b = await req.json().catch(() => null);
  if (!b || !PROVIDERS.some((x) => x.id === b.provider)) return NextResponse.json({ error: 'Unknown provider' }, { status: 400 });
  const s = svc();
  const base = String(b.base_url || '').trim();
  if (base) { try { await checkUrl(base); } catch (e: any) { return NextResponse.json({ error: 'Base URL rejected: ' + e.message }, { status: 400 }); } }
  const int = (x: any) => { const n = parseInt(x, 10); return Number.isFinite(n) && n > 0 ? n : null; };
  const { data: old } = await s.from('provider_configs').select('secret_blob,last4').eq('provider', b.provider).maybeSingle();
  let cur: any = {};
  try { cur = old?.secret_blob ? decrypt(old.secret_blob) : {}; } catch { return NextResponse.json({ error: 'Stored credentials cannot be decrypted. Was CREDENTIAL_ENCRYPTION_KEY changed? Delete and re-enter them.' }, { status: 500 }); }
  let changed = false;
  SECRETS.forEach((k) => { const v = typeof b[k] === 'string' ? b[k].trim() : ''; if (v) { cur[k] = v; changed = true; } });
  let blob: string;
  try { blob = encrypt(cur); } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 500 }); }
  const main = cur.key || cur.token || cur.secret || '';
  const row: any = { provider: b.provider, secret_blob: blob, last4: main ? main.slice(-4) : null, base_url: base || null, model: String(b.model || '').trim().slice(0, 100) || null, sync_minutes: int(b.sync_minutes) ?? 60, daily_limit: int(b.daily_limit), monthly_limit: int(b.monthly_limit), updated_at: new Date().toISOString() };
  if (changed) { row.status = 'untested'; row.last_error = null; }
  const { error } = await s.from('provider_configs').upsert(row);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

export async function PATCH(req: Request) {
  if (!sameOrigin(req) || !(await requireAdmin())) return deny();
  const b = await req.json().catch(() => null);
  const { error } = await svc().from('provider_configs').update({ enabled: !!b?.enabled, ...(b?.enabled ? { status: 'untested' } : {}) }).eq('provider', b?.provider);
  return error ? NextResponse.json({ error: error.message }, { status: 500 }) : NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  if (!sameOrigin(req) || !(await requireAdmin())) return deny();
  const p = new URL(req.url).searchParams.get('provider');
  const { error } = await svc().from('provider_configs').delete().eq('provider', p || '');
  return error ? NextResponse.json({ error: error.message }, { status: 500 }) : NextResponse.json({ ok: true });
}
