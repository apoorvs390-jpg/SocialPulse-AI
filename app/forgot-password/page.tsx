'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { supabaseBrowser } from '@/lib/supabase-browser';
import { siteOrigin } from '@/lib/origin';

export default function Forgot() {
  const [email, setEmail] = useState(''), [msg, setMsg] = useState(''), [ok, setOk] = useState(false), [busy, setBusy] = useState(false), [cd, setCd] = useState(0);
  useEffect(() => { if (new URLSearchParams(window.location.search).get('error')) setMsg('Your reset link is missing, invalid or expired. Please request a new one.'); }, []);
  useEffect(() => { if (cd > 0) { const t = setTimeout(() => setCd(cd - 1), 1000); return () => clearTimeout(t); } }, [cd]);
  async function send() {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setOk(false); return setMsg('Enter a valid email address.'); }
    setBusy(true);
    const { error } = await supabaseBrowser().auth.resetPasswordForEmail(email.trim(), { redirectTo: `${siteOrigin()}/auth/callback?next=/reset-password` });
    setBusy(false);
    if (error && error.status === 429) { setOk(false); return setMsg('Too many requests. Please wait a few minutes and try again.'); }
    setCd(60); setOk(true);
    // Same message whether or not the account exists, so this form cannot be used to discover registered emails.
    setMsg('If an account exists for that email, a password reset link has been sent. The link works once and expires soon. Open it in this same browser.');
  }
  return (
    <div style={{ maxWidth: 400, margin: '10vh auto', padding: 16 }}>
      <div className='card'>
        <h3>Reset your password</h3>
        <div className='f'><label className='w'>Email<input type='email' autoComplete='email' value={email} onChange={(e) => setEmail(e.target.value)} /></label></div>
        <p><button className='pb' disabled={busy || cd > 0} onClick={send}>{busy ? 'Sending\u2026' : cd > 0 ? `Send again in ${cd}s` : 'Send reset link'}</button></p>
        {msg && <p role='status' style={{ color: ok ? 'var(--ok)' : 'var(--err)' }}>{msg}</p>}
        <p><Link href='/login'>Back to sign in</Link></p>
      </div>
    </div>
  );
}
