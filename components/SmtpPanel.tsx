'use client';
import { useCallback, useEffect, useState } from 'react';

const GM = { provider: 'gmail', host: 'smtp.gmail.com', port: '587', tls: 'starttls', sender_name: 'SocialPulse AI' };
const TPL = [['confirm-signup', 'Confirm signup'], ['reset-password', 'Reset password']];

export default function SmtpPanel() {
  const [d, setD] = useState<any>(null), [denied, setDenied] = useState(false), [msg, setMsg] = useState(''), [to, setTo] = useState(''), [tpl, setTpl] = useState(''), [busy, setBusy] = useState(false);
  const [f, setF] = useState<any>({ ...GM, username: '', password: '', sender_email: '', daily_limit: '400' });
  const load = useCallback(async (first: boolean) => {
    const r = await fetch('/api/smtp');
    if (r.status === 403) return setDenied(true);
    const j = await r.json(); setD(j);
    if (first && j.config) setF((o: any) => ({ ...o, provider: j.config.provider, host: j.config.host, port: String(j.config.port), tls: j.config.tls, sender_name: j.config.sender_name, sender_email: j.config.sender_email, daily_limit: String(j.config.daily_limit) }));
  }, []);
  useEffect(() => { load(true); }, [load]);
  const set = (k: string, v: string) => setF((o: any) => ({ ...o, [k]: v }));
  async function call(url: string, method: string, body?: any) {
    setBusy(true); setMsg('');
    const r = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({})); setBusy(false);
    return { ok: r.ok, j };
  }
  const say = (r: any, okText: string) => setMsg(r.ok ? (r.j.note || okText) : (r.j.error || 'Failed'));
  if (denied || !d) return null;
  const c = d.config;
  return (
    <div className='card' style={{ marginBottom: 24 }}>
      <h3>Email / SMTP (application emails)</h3>
      <p className='mu'>These settings are used by SocialPulse AI itself (welcome email, password-changed notice, test emails). They do <b>not</b> configure Supabase Auth: verification and password-reset emails are sent by Supabase using the SMTP settings in the Supabase dashboard (see docs/EMAIL_SETUP.md). Credentials are encrypted on the server and never shown again.</p>
      <div className='f'>
        <label>Provider<select value={f.provider} onChange={(e) => { const v = e.target.value; setF((o: any) => v === 'gmail' ? { ...o, ...GM } : { ...o, provider: v }); }}><option value='gmail'>Gmail (free)</option><option value='custom'>Other SMTP server</option></select></label>
        <label>SMTP host<input value={f.host} onChange={(e) => set('host', e.target.value)} /></label>
        <label>Port<input type='number' value={f.port} onChange={(e) => set('port', e.target.value)} /></label>
        <label>TLS<select value={f.tls} onChange={(e) => set('tls', e.target.value)}><option value='starttls'>STARTTLS (587)</option><option value='ssl'>SSL (465)</option></select></label>
        <label>Username{c?.username_hint ? ` (saved: ${c.username_hint})` : ''}<input autoComplete='off' value={f.username} onChange={(e) => set('username', e.target.value)} placeholder='your.address@gmail.com' /></label>
        <label>Password / Google App Password<input type='password' autoComplete='new-password' value={f.password} onChange={(e) => set('password', e.target.value)} placeholder={c?.has_password ? 'saved (leave blank to keep)' : '16-character App Password'} /></label>
        <label>Sender name<input value={f.sender_name} onChange={(e) => set('sender_name', e.target.value)} /></label>
        <label>Sender email<input type='email' value={f.sender_email} onChange={(e) => set('sender_email', e.target.value)} /></label>
        <label>Daily send limit<input type='number' min={1} value={f.daily_limit} onChange={(e) => set('daily_limit', e.target.value)} /></label>
      </div>
      <p style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button className='pb sm' disabled={busy} onClick={async () => { const r = await call('/api/smtp', 'PUT', f); say(r, 'Saved.'); if (r.ok) { set('password', ''); load(false); } }}>Save configuration</button>
        <button className='sm' disabled={busy || !c} onClick={async () => { const r = await call('/api/smtp/test', 'POST', { action: 'verify' }); setMsg(r.ok ? (r.j.error ? `${r.j.status}: ${r.j.error}` : 'Connected: the SMTP server accepted the login.') : r.j.error); load(false); }}>Test connection</button>
        <input style={{ width: 220 }} placeholder='test recipient (default: you)' value={to} onChange={(e) => setTo(e.target.value)} />
        <button className='sm' disabled={busy || !c} onClick={async () => { const r = await call('/api/smtp/test', 'POST', { action: 'send', to }); say(r, 'Sent.'); load(false); }}>Send test email</button>
        <button className='sm' disabled={busy || !c} onClick={async () => { const r = await call('/api/smtp', 'PATCH', { enabled: !c.enabled }); say(r, c.enabled ? 'Disabled.' : 'Enabled.'); load(false); }}>{c?.enabled ? 'Disable SMTP' : 'Enable SMTP'}</button>
        <button className='sm' disabled={busy || !c} onClick={async () => { if (!confirm('Delete the SMTP configuration and stored credentials?')) return; const r = await call('/api/smtp', 'DELETE'); say(r, 'Deleted.'); load(false); }}>Delete</button>
      </p>
      {c && <p className='mu'>Status: <b>{c.status}</b> · {c.enabled ? 'enabled' : 'disabled'}{c.last_test_at ? ` · last test ${new Date(c.last_test_at).toLocaleString()}` : ''}{c.last_error ? ` · ${c.last_error}` : ''}</p>}
      {msg && <p role='status'>{msg}</p>}
      <h3 style={{ marginTop: 16 }}>Email activity (application emails only)</h3>
      <p className='mu'>Requested: {d.stats.total} · Accepted by SMTP server: {d.stats.accepted} · Failed: {d.stats.failed}. “Accepted” means the SMTP server took the message; it does not prove inbox delivery. Supabase Auth emails are not listed here: see Supabase dashboard &gt; Authentication &gt; Logs.</p>
      {d.logs.length ? <div className='tw' style={{ overflowX: 'auto' }}><table><tbody><tr><th>Time</th><th>Type</th><th>Status</th><th>To</th><th>Error</th></tr>{d.logs.map((l: any, i: number) => <tr key={i}><td>{new Date(l.at).toLocaleString()}</td><td>{l.type}</td><td style={{ color: l.status === 'accepted' ? 'var(--ok)' : 'var(--err)' }}>{l.status}</td><td>{l.to_masked}</td><td>{l.error}</td></tr>)}</tbody></table></div> : <div className='em'>No application emails yet.</div>}
      <h3 style={{ marginTop: 16 }}>Supabase Auth email templates</h3>
      <p className='mu'>Open the template, copy it, and paste it into Supabase &gt; Authentication &gt; Email Templates (set the subject too). Saving this page does not change Supabase.</p>
      <p style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{TPL.map(([k, l]) => <button key={k} className='sm' onClick={async () => { const r = await fetch('/api/email/template?name=' + k); const j = await r.json(); setTpl(r.ok ? `Subject: ${j.subject}\n\n${j.html}` : j.error); }}>{l}</button>)}{tpl && <button className='sm' onClick={() => navigator.clipboard.writeText(tpl.split('\n\n').slice(1).join('\n\n'))}>Copy HTML</button>}</p>
      {tpl && <textarea readOnly rows={8} style={{ width: '100%', fontFamily: 'monospace', fontSize: 12 }} value={tpl} />}
    </div>
  );
}
