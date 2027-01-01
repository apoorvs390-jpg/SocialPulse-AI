'use client';
import { useCallback, useEffect, useState } from 'react';
import { APIFY_FACEBOOK_ACTOR_ID, APIFY_FACEBOOK_PROVIDER, PROVIDERS, TESTABLE, RSS_PROVIDERS } from '@/lib/providers';

const LBL: any = { key: 'API key', secret: 'API secret', token: 'Access token', base: 'Base URL', model: 'Model' };
const COL: any = { connected: '#16A34A', failed: '#EF4444', rate_limited: '#F59E0B', suspended_quota: '#F59E0B', untested: '#64748B', not_implemented: '#64748B' };

export default function ApiConfig() {
  const [rows, setRows] = useState<any>({}), [f, setF] = useState<any>({}), [msg, setMsg] = useState<any>({}), [panel, setPanel] = useState<any>({}), [err, setErr] = useState('');
  const [apifyBusy, setApifyBusy] = useState(false);
  const [instagramBusy, setInstagramBusy] = useState(false);
  const load = useCallback(async () => {
    const r = await fetch('/api/config'), j = await r.json();
    if (!r.ok) return setErr(r.status === 403 ? 'This page is for administrators only.' : j.error || 'Failed to load');
    const m: any = {}; j.rows.forEach((x: any) => (m[x.provider] = x)); setRows(m);
  }, []);
  useEffect(() => { load(); }, [load]);
  const say = (p: string, t: string) => setMsg((m: any) => ({ ...m, [p]: t }));
  const set = (p: string, k: string, v: any) => setF((o: any) => ({ ...o, [p]: { ...o[p], [k]: v } }));
  const val = (p: string, k: string) => f[p]?.[k] ?? rows[p]?.[k] ?? '';
  async function call(url: string, method: string, body?: any) {
    const r = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { ok: r.ok, j: await r.json().catch(() => ({})) };
  }
  async function save(p: string) {
    const x = f[p] || {};
    const { ok, j } = await call('/api/config', 'PUT', { provider: p, key: x.key, secret: x.secret, token: x.token, instagram_user_id: p === 'instagram_discovery' ? val(p, 'model') : undefined, header_name: x.header_name, header_value: x.header_value, base_url: val(p, 'base_url'), model: val(p, 'model'), sync_minutes: val(p, 'sync_minutes'), daily_limit: val(p, 'daily_limit'), monthly_limit: val(p, 'monthly_limit') });
    say(p, ok ? 'Saved (encrypted on the server).' : j.error); if (ok) { setF((o: any) => ({ ...o, [p]: {} })); await load(); }
  }
  async function test(p: string) { say(p, 'Testing…'); const { j } = await call('/api/config/test', 'POST', { provider: p }); say(p, j.error ? `${j.status || 'error'}: ${j.error}` : j.status); await load(); }
  async function toggle(p: string) { const { ok, j } = await call('/api/config', 'PATCH', { provider: p, enabled: !rows[p]?.enabled }); if (!ok) say(p, j.error); load(); }
  async function remove(p: string) { if (!confirm('Delete this configuration and its stored credentials?')) return; const { ok, j } = await call('/api/config?provider=' + p, 'DELETE'); say(p, ok ? 'Deleted.' : j.error); if (ok && (p === APIFY_FACEBOOK_PROVIDER || p === 'instagram_discovery')) { setF((o: any) => ({ ...o, [p]: {} })); setPanel((o: any) => ({ ...o, [p]: undefined })); } await load(); }
  async function sync(p: string) { say(p, 'Syncing…'); const { ok, j } = await call('/api/sync', 'POST'); say(p, ok ? `Feeds: ${j.feeds}, new: ${j.inserted}, skipped: ${j.skipped}, errors: ${j.errors}` : j.error); }
  async function view(p: string, v: string) { const r = await fetch(`/api/config?view=${v}&provider=${p}`), j = await r.json(); setPanel((o: any) => ({ ...o, [p]: { v, rows: j.rows || [] } })); }
  async function apifyAction(action: () => Promise<void>) {
    if (apifyBusy) return;
    setApifyBusy(true);
    try { await action(); }
    catch { say(APIFY_FACEBOOK_PROVIDER, 'Request failed. Please try again.'); }
    finally { setApifyBusy(false); }
  }
  async function instagramAction(action: () => Promise<void>) {
    if (instagramBusy) return;
    setInstagramBusy(true);
    try { await action(); }
    catch { say('instagram_discovery', 'Request failed. Please try again.'); }
    finally { setInstagramBusy(false); }
  }
  if (err) return <div className='card'>{err}</div>;
  const groups = [...new Set(PROVIDERS.map((p) => p.group))];
  return (
    <>
      <div className='card banner'><h1>API Integration Center</h1><p>Credentials are encrypted on the server and never shown again after saving. Nothing here can buy credits or enable billing.</p></div>
      {groups.map((g) => (
        <div key={g}><h3 style={{ marginTop: 24 }}>{g}</h3>
          <div className='tl'>{PROVIDERS.filter((p) => p.group === g).map((p) => {
            const r = rows[p.id], pn = panel[p.id], rss = RSS_PROVIDERS.has(p.id);
            if (p.id === 'instagram_discovery') {
              const pendingToken = f[p.id]?.token || '';
              const accountId = val(p.id, 'model');
              const dirty = accountId !== (r?.model ?? '') || !!pendingToken.trim();
              const validId = /^[1-9][0-9]{5,29}$/.test(String(accountId).trim());
              const status = r?.status === 'connected' ? 'Business Discovery verified' : r?.status || 'not configured';
              return (
                <details className='card' key={p.id}>
                  <summary style={{ cursor: 'pointer' }}>
                    <b>{p.label}</b> <span className='pill' style={{ background: '#F1F5F9', color: COL[r?.status] || '#64748B' }}>{status}</span>
                  </summary>
                  <p className='mu'>Save your long-lived Meta user access token and Instagram professional account ID. A read-only Business Discovery test uses Meta’s documented sample account.</p>
                  <div className='f' style={{ marginTop: 8 }}>
                    <label className='w'>Meta user access token
                      <input type='password' autoComplete='new-password' spellCheck={false} disabled={instagramBusy}
                        placeholder={r?.last4 ? 'Saved token (leave blank to keep)' : 'Enter your long-lived Meta token'}
                        value={pendingToken} onChange={(e) => set(p.id, 'token', e.target.value)} />
                    </label>
                    <label className='w'>Instagram professional account ID
                      <input inputMode='numeric' spellCheck={false} disabled={instagramBusy} value={accountId}
                        placeholder='Enter the Instagram account ID, not the Facebook Page ID'
                        onChange={(e) => set(p.id, 'model', e.target.value)} />
                    </label>
                  </div>
                  <p style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button className='pb sm' disabled={instagramBusy || !validId || (!pendingToken.trim() && !r?.last4) || !dirty} onClick={() => instagramAction(() => save(p.id))}>Save</button>
                    <button className='sm' disabled={instagramBusy || !r?.last4 || !validId || dirty} onClick={() => instagramAction(() => test(p.id))}>Test connection</button>
                    <button className='sm' disabled={instagramBusy || !r} onClick={() => instagramAction(() => view(p.id, 'errors'))}>Error logs</button>
                    <button className='sm' disabled={instagramBusy || !r} onClick={() => instagramAction(() => remove(p.id))}>Delete</button>
                  </p>
                  {r?.last_test_at && <p className='mu'>Last test: {new Date(r.last_test_at).toLocaleString()}{r.last_error ? ' — ' + r.last_error : ''}</p>}
                  {msg[p.id] && <p role='status' className='mu'>{msg[p.id] === 'connected' ? 'Business Discovery verified. No posts were imported.' : msg[p.id]}</p>}
                  {pn && <div className='mu'>Recent errors{pn.rows.length ? pn.rows.map((x: any, i: number) => <div key={i}>{new Date(x.at).toLocaleString()}: {x.message}</div>) : <div>None.</div>}</div>}
                  <p className='mu'><b>Collection is opt-in.</b> Use <a href='/instagram-sync'>Instagram Sync</a> to authorize accounts, run a test and optionally enable scheduling. This connection test does not use a paid third-party provider, purchase credits, or change billing. Meta access rules, rate limits and token expiration still apply.</p>
                  <p className='mu'><a href='https://developers.facebook.com/tools/debug/accesstoken/' target='_blank' rel='noreferrer'>Check or renew token in Meta</a></p>
                </details>
              );
            }
            if (p.id === APIFY_FACEBOOK_PROVIDER) {
              const pendingToken = f[p.id]?.token || '';
              const status = r?.status === 'connected' ? 'token verified' : r?.status || 'not configured';
              return (
                <details className='card' key={p.id}>
                  <summary style={{ cursor: 'pointer' }}>
                    <b>{p.label}</b> <span className='pill' style={{ background: '#F1F5F9', color: COL[r?.status] || '#64748B' }}>{status}</span>
                  </summary>
                  <p className='mu'>Save a limited-permission Apify token, then test whether Apify accepts it. Testing the token does not start an Actor.</p>
                  <div className='f' style={{ marginTop: 8 }}>
                    <label className='w'>Apify API token
                      <input type='password' autoComplete='new-password' spellCheck={false} disabled={apifyBusy}
                        placeholder={r?.last4 ? `saved ••••${r.last4} (leave blank to keep)` : 'Enter your Apify API token'}
                        value={pendingToken} onChange={(e) => set(p.id, 'token', e.target.value)} />
                    </label>
                    <label className='w'>Facebook Posts Scraper Actor ID
                      <input readOnly value={APIFY_FACEBOOK_ACTOR_ID} />
                    </label>
                  </div>
                  <p style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button className='pb sm' disabled={apifyBusy || !pendingToken.trim()} onClick={() => apifyAction(() => save(p.id))}>Save</button>
                    <button className='sm' disabled={apifyBusy || !r?.last4 || !!pendingToken.trim()} onClick={() => apifyAction(() => test(p.id))}>Test connection</button>
                    <button className='sm' disabled={apifyBusy || !r} onClick={() => apifyAction(() => view(p.id, 'errors'))}>Error logs</button>
                    <button className='sm' disabled={apifyBusy || !r} onClick={() => apifyAction(() => remove(p.id))}>Delete</button>
                  </p>
                  {r?.last_test_at && <p className='mu'>Last test: {new Date(r.last_test_at).toLocaleString()}{r.last_error ? ` — ${r.last_error}` : ''}</p>}
                  {msg[p.id] && <p role='status' className='mu'>{msg[p.id] === 'connected' ? 'Apify token verified. No Actor was started.' : msg[p.id]}</p>}
                  {pn && <div className='mu'>Recent errors{pn.rows.length ? pn.rows.map((x: any, i: number) => <div key={i}>{new Date(x.at).toLocaleString()}: {x.message}</div>) : <div>None.</div>}</div>}
                  <p className='mu'><b>Collection is opt-in.</b> Use <a href="/facebook-sync">Facebook sync</a> for manual tests or to enable automatic collection for authorized Pages, with shared caps and free-plan confirmation.</p>
                </details>
              );
            }
            return (
              <details className='card' key={p.id}>
                <summary style={{ cursor: 'pointer' }}><b>{p.label}</b> <span className='pill' style={{ background: '#F1F5F9', color: COL[r?.status] || '#64748B' }}>{r ? r.status : rss ? 'no key needed' : 'not configured'}</span>{r && !r.enabled && p.id !== 'weir' && <span className='mu'> · disabled</span>}{!TESTABLE.has(p.id) && !rss && <span className='mu'> · test adapter pending</span>}</summary>
                {p.note && <p className='mu'>{p.note}</p>}
                {p.fields.length > 0 && <div className='f' style={{ marginTop: 8 }}>
                  {p.fields.map((k) => k === 'header' ? <label key={k}>Auth header name<input autoComplete='off' value={f[p.id]?.header_name ?? ''} onChange={(e) => set(p.id, 'header_name', e.target.value)} /></label> : null)}
                  {p.fields.map((k) => k === 'header' ? <label key={k + 'v'}>Auth header value<input type='password' autoComplete='new-password' value={f[p.id]?.header_value ?? ''} onChange={(e) => set(p.id, 'header_value', e.target.value)} /></label> : ['key', 'secret', 'token'].includes(k) ? <label key={k}>{LBL[k]}<input type='password' autoComplete='new-password' placeholder={r?.last4 ? `saved ••••${r.last4} (leave blank to keep)` : ''} value={f[p.id]?.[k] ?? ''} onChange={(e) => set(p.id, k, e.target.value)} /></label> : <label key={k}>{LBL[k]}<input value={val(p.id, k === 'base' ? 'base_url' : k)} onChange={(e) => set(p.id, k === 'base' ? 'base_url' : k, e.target.value)} /></label>)}
                </div>}
                <div className='f' style={{ marginTop: 8 }}>
                  {p.id === 'weir' ? <p className='mu'>Automatic collection: budget-paced rotation. Change the daily limit in X Sync without re-verifying the saved key.</p> : <label>Sync every (min)<input type='number' min={1} value={val(p.id, 'sync_minutes') || 60} onChange={(e) => set(p.id, 'sync_minutes', e.target.value)} /></label>}
                  <label>{p.id === 'weir' ? 'Daily reserved credits (max 200)' : 'Daily limit'}<input type='number' min={1} max={p.id === 'weir' ? 200 : undefined} value={val(p.id, 'daily_limit')} onChange={(e) => set(p.id, 'daily_limit', e.target.value)} /></label>
                  <label>{p.id === 'weir' ? 'Monthly reserved credits (max 1800)' : 'Monthly limit'}<input type='number' min={1} max={p.id === 'weir' ? 1800 : undefined} value={val(p.id, 'monthly_limit')} onChange={(e) => set(p.id, 'monthly_limit', e.target.value)} /></label>
                </div>
                <p style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button className='pb sm' onClick={() => save(p.id)}>Save</button>
                  <button className='sm' disabled={!r} onClick={() => test(p.id)}>Test connection</button>
                  {p.id === 'weir' ? <a href='/x-sync'>Open X Sync</a> : <>
                    <button className='sm' disabled={!r} onClick={() => toggle(p.id)}>{r?.enabled ? 'Disable' : 'Enable'}</button>
                    <button className='sm' disabled={!r && !rss} onClick={() => sync(p.id)}>Sync now</button>
                  </>}
                  {p.id !== 'weir' && <button className='sm' disabled={!r} onClick={() => view(p.id, 'usage')}>Usage</button>}
                  <button className='sm' disabled={!r} onClick={() => view(p.id, 'errors')}>Error logs</button>
                  <button className='sm' disabled={!r} onClick={() => remove(p.id)}>Delete</button>
                </p>
                {r?.last_test_at && <p className='mu'>Last test: {new Date(r.last_test_at).toLocaleString()}{r.last_error ? ` — ${r.last_error}` : ''}</p>}
                {msg[p.id] && <p className='mu'>{msg[p.id]}</p>}
                {p.id === 'weir' ? <p className='mu'>Connection test checks the free balance without collecting posts. Collection uses X Sync, with up to 200 daily and 1,800 monthly reserved credits. No purchases or automatic top-ups.</p> : !rss && <p className='mu'>Sync now: collection from this provider is not built yet.</p>}
                {pn && <div className='mu'>{pn.v === 'usage' ? 'Daily requests (last 31 days)' : 'Recent errors'}{pn.rows.length ? pn.rows.map((x: any, i: number) => <div key={i}>{pn.v === 'usage' ? `${x.day}: ${x.count}` : `${new Date(x.at).toLocaleString()}: ${x.message}`}</div>) : <div>None.</div>}</div>}
              </details>
            );
          })}</div></div>
      ))}
    </>
  );
}
