import { NextResponse } from 'next/server';
import { requireAdmin, sameOrigin, svc } from '@/lib/admin';
import { decrypt, redact } from '@/lib/crypto';
import { buildTest, testApifyIdentity } from '@/lib/tests';
import { INSTAGRAM_PROVIDER, testInstagramDiscovery } from '@/lib/instagram-discovery';
import { APIFY_FACEBOOK_PROVIDER } from '@/lib/providers';
import { readWeirBalance } from '@/lib/weir';
import { consume } from '@/lib/usage';
import { safeFetch } from '@/lib/ssrf';

// Real, read-only request to the provider. The reported status is exactly what the provider answered; nothing is simulated.
export async function POST(req: Request) {
  if (!sameOrigin(req) || !(await requireAdmin())) return NextResponse.json({ error: 'Admin only' }, { status: 403 });
  const { provider } = await req.json().catch(() => ({} as any));
  const s = svc();
  const { data: row } = await s.from('provider_configs').select('*').eq('provider', provider).maybeSingle();
  if (!row) return NextResponse.json({ error: 'Save a configuration first' }, { status: 404 });
  let sec: any = {};
  try { sec = row.secret_blob ? decrypt(row.secret_blob) : {}; } catch { return NextResponse.json({ error: 'Cannot decrypt stored credentials' }, { status: 500 }); }
  const fin = async (status: string, err: string | null) => {
    const patch = { status, last_test_at: new Date().toISOString(), last_error: err };
    if (provider === APIFY_FACEBOOK_PROVIDER || provider === INSTAGRAM_PROVIDER || provider === 'weir') {
      // Do not mark a replacement token as verified if it changed during this request.
      const { data: updated, error: writeError } = await s.from('provider_configs')
        .update({ ...patch, enabled: false }).eq('provider', provider)
        .eq('secret_blob', row.secret_blob).select('provider').maybeSingle();
      if (writeError || !updated) {
        return NextResponse.json({ status: 'failed', error: 'Connection test result could not be saved. Reload and test the saved token again.' }, { status: 409 });
      }
    } else {
      await s.from('provider_configs').update(patch).eq('provider', provider);
    }
    if (err && status !== 'not_implemented') await s.from('api_error_logs').insert({ provider, message: err });
    return NextResponse.json({ status, error: err });
  };
  if (provider === APIFY_FACEBOOK_PROVIDER) {
    const result = await testApifyIdentity(sec.token);
    return fin(result.status, result.error);
  }
  if (provider === INSTAGRAM_PROVIDER) {
    const result = await testInstagramDiscovery(row.model, sec.token);
    return fin(result.status, result.error);
  }
  if (provider === 'weir') {
    try { const b = await readWeirBalance(sec.key);
      if (!b.freeOnly || b.paused) return fin('failed', 'Only an unmixed free Weir account is supported. Check your Weir dashboard.');
      return fin('connected', null);
    } catch { return fin('failed', 'Weir credit check failed. Check key, permissions and provider availability.'); }
  }
  const t = buildTest(provider, sec, row);
  if (!t) return fin('not_implemented', 'No connection-test adapter exists for this provider yet.');
  if (provider !== 'ollama' && !(sec.key || sec.token)) return fin('failed', 'Missing credentials.');
  const q = await consume(s, provider, row.daily_limit, row.monthly_limit);
  if (!q.ok) return fin('suspended_quota', q.reason);
  try {
    const r = await safeFetch(t.url, { headers: t.headers, timeout: 8000, max: 200000 });
    if (r.status >= 200 && r.status < 300) return fin('connected', null);
    const body = redact(r.text.slice(0, 200), sec);
    if (r.status === 429) return fin('rate_limited', 'HTTP 429: ' + body);
    if (r.status === 401 || r.status === 403) return fin('failed', `HTTP ${r.status} (credentials rejected or missing permission): ${body}`);
    return fin('failed', `HTTP ${r.status}: ${body}`);
  } catch (e: any) {
    return fin('failed', redact(e.message, sec));
  }
}
