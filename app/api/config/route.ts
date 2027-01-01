import { NextResponse } from 'next/server';
import { requireAdmin, sameOrigin, svc } from '@/lib/admin';
import { encrypt, decrypt } from '@/lib/crypto';
import { APIFY_FACEBOOK_PROVIDER, PROVIDERS } from '@/lib/providers';
import { INSTAGRAM_PROVIDER, validInstagramId, validInstagramToken } from '@/lib/instagram-discovery';
import { validApifyToken } from '@/lib/tests';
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
  if (b.provider === APIFY_FACEBOOK_PROVIDER) {
    // Only accept the credential. No configurable URL, billing action, or collection switch.
    const { data: old, error: readError } = await s.from('provider_configs')
      .select('secret_blob').eq('provider', APIFY_FACEBOOK_PROVIDER).maybeSingle();
    if (readError) return NextResponse.json({ error: 'Could not load the Apify configuration.' }, { status: 500 });
    let token = typeof b.token === 'string' ? b.token.trim() : '';
    if (!token && old?.secret_blob) {
      try { token = decrypt(old.secret_blob)?.token || ''; }
      catch { return NextResponse.json({ error: 'Stored Apify token cannot be decrypted. Enter it again.' }, { status: 400 }); }
    }
    if (!validApifyToken(token)) return NextResponse.json({ error: 'Enter a valid Apify API token.' }, { status: 400 });
    let blob: string;
    try { blob = encrypt({ token }); }
    catch { return NextResponse.json({ error: 'Credential encryption is unavailable.' }, { status: 500 }); }
    const { error } = await s.from('provider_configs').upsert({
      provider: APIFY_FACEBOOK_PROVIDER,
      secret_blob: blob,
      last4: token.slice(-4),
      enabled: false,
      status: 'untested',
      base_url: null,
      model: null,
      sync_minutes: 60,
      daily_limit: null,
      monthly_limit: null,
      last_test_at: null,
      last_error: null,
      updated_at: new Date().toISOString()
    });
    return error
      ? NextResponse.json({ error: 'Could not save the Apify configuration.' }, { status: 500 })
      : NextResponse.json({ ok: true });
  }
  if (b.provider === INSTAGRAM_PROVIDER) {
    // Existing provider_configs.model stores this provider's non-secret account ID.
    // No schema change; the generic base URL and enable switches do not apply.
    const accountId = typeof b.instagram_user_id === 'string' ? b.instagram_user_id.trim() : '';
    if (!validInstagramId(accountId)) return NextResponse.json({ error: 'Enter your Instagram professional account ID.' }, { status: 400 });
    const { data: old, error: readError } = await s.from('provider_configs')
      .select('secret_blob').eq('provider', INSTAGRAM_PROVIDER).maybeSingle();
    if (readError) return NextResponse.json({ error: 'Could not read the Instagram configuration.' }, { status: 500 });
    let token = typeof b.token === 'string' ? b.token.trim() : '';
    if (!token && old?.secret_blob) {
      try { token = decrypt(old.secret_blob)?.token || ''; }
      catch { return NextResponse.json({ error: 'Stored Meta token cannot be decrypted. Enter it again.' }, { status: 400 }); }
    }
    if (!validInstagramToken(token)) return NextResponse.json({ error: 'Enter a valid Meta user access token.' }, { status: 400 });
    let blob: string;
    try { blob = encrypt({ token }); }
    catch { return NextResponse.json({ error: 'Credential encryption is unavailable.' }, { status: 500 }); }
    const { error } = await s.from('provider_configs').upsert({
      provider: INSTAGRAM_PROVIDER, secret_blob: blob, last4: token.slice(-4),
      enabled: false, status: 'untested', base_url: null, model: accountId,
      sync_minutes: 60, daily_limit: null, monthly_limit: null,
      last_test_at: null, last_error: null, updated_at: new Date().toISOString()
    });
    return error
      ? NextResponse.json({ error: 'Could not save the Instagram configuration.' }, { status: 500 })
      : NextResponse.json({ ok: true });
  }
  const base = b.provider === 'weir' ? 'https://api.weirapp.io' : String(b.base_url || '').trim();
  if (base && b.provider !== 'weir') { try { await checkUrl(base); } catch (e: any) { return NextResponse.json({ error: 'Base URL rejected: ' + e.message }, { status: 400 }); } }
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
  if (b.provider === 'weir') { row.enabled = false; row.status = 'untested'; row.last_test_at = null; row.last_error = null; row.sync_minutes = 240; row.daily_limit = Math.min(200, Math.max(8, int(b.daily_limit) ?? 60)); row.monthly_limit = Math.min(1800, int(b.monthly_limit) ?? 1800); }
  if (changed) { row.status = 'untested'; row.last_error = null; }
  const { error } = await s.from('provider_configs').upsert(row);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

export async function PATCH(req: Request) {
  if (!sameOrigin(req) || !(await requireAdmin())) return deny();
  const b = await req.json().catch(() => null);
  if (b?.provider === 'weir' && b?.enabled) return NextResponse.json({ error: 'Use X Sync to authorize news accounts and enable the schedule.' }, { status: 409 });
  if (b?.provider === INSTAGRAM_PROVIDER && b?.enabled) {
    return NextResponse.json({ error: 'Use Instagram Sync to authorize accounts and manage the schedule.' }, { status: 409 });
  }
  if (b?.provider === APIFY_FACEBOOK_PROVIDER && b?.enabled) {
    return NextResponse.json({ error: 'Apify collection is not available in this version.' }, { status: 409 });
  }
  const { error } = await svc().from('provider_configs').update({ enabled: !!b?.enabled, ...(b?.enabled ? { status: 'untested' } : {}) }).eq('provider', b?.provider);
  return error ? NextResponse.json({ error: error.message }, { status: 500 }) : NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  if (!sameOrigin(req) || !(await requireAdmin())) return deny();
  const p = new URL(req.url).searchParams.get('provider');
  const { error } = await svc().from('provider_configs').delete().eq('provider', p || '');
  return error ? NextResponse.json({ error: error.message }, { status: 500 }) : NextResponse.json({ ok: true });
}
