'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { supabaseBrowser } from '@/lib/supabase-browser';
import { siteOrigin } from '@/lib/origin';
import { checkPassword } from '@/lib/password';
import PasswordInput from '@/components/PasswordInput';

export default function Login() {
  const [name, setName] = useState(''), [email, setEmail] = useState(''), [password, setPassword] = useState(''), [msg, setMsg] = useState(''), [ok, setOk] = useState(false), [busy, setBusy] = useState(false), [verify, setVerify] = useState(false), [cd, setCd] = useState(0);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search), h = new URLSearchParams(window.location.hash.slice(1));
    if (h.get('error_code')) { setMsg(h.get('error_code') === 'otp_expired' ? 'This link has expired or was already used. Please request a new one.' : (h.get('error_description') || 'This link could not be used.').split('+').join(' ')); window.history.replaceState(null, '', window.location.pathname); return; }
    if (q.get('reset')) { setOk(true); setMsg('Password updated. Please sign in with your new password.'); }
    else if (q.get('error')) setMsg(q.get('error')!);
  }, []);
  useEffect(() => { if (cd > 0) { const t = setTimeout(() => setCd(cd - 1), 1000); return () => clearTimeout(t); } }, [cd]);
  const say = (t: string, good = false) => { setMsg(t); setOk(good); };
  async function go(mode: 'in' | 'up') {
    if (!email.trim() || !password) return say('Enter your email and password.');
    if (mode === 'up') { const e = checkPassword(password); if (e) return say(e); }
    setBusy(true); setVerify(false);
    const s = supabaseBrowser();
    const r = mode === 'in' ? await s.auth.signInWithPassword({ email: email.trim(), password }) : await s.auth.signUp({ email: email.trim(), password, options: { emailRedirectTo: `${siteOrigin()}/auth/callback?next=/`, data: { full_name: name.trim().slice(0, 80) } } });
    setBusy(false);
    if (r.error) { if (/not confirmed/i.test(r.error.message)) setVerify(true); return say(r.error.message); }
    if (mode === 'up' && !r.data.session) { setVerify(true); return say('Account created. Check your email and click the confirmation link, then sign in.', true); }
    window.location.href = '/';
  }
  async function resend() {
    setBusy(true);
    const { error } = await supabaseBrowser().auth.resend({ type: 'signup', email: email.trim(), options: { emailRedirectTo: `${siteOrigin()}/auth/callback?next=/` } });
    setBusy(false);
    if (error) return say(error.status === 429 ? 'Too many requests. Please wait a minute and try again.' : error.message);
    setCd(60); say('Verification email sent again. Check your inbox and spam folder.', true);
  }
  return (
    <div style={{ maxWidth: 400, margin: '10vh auto', padding: 16 }}>
      <div className='card'>
        <h3>SocialPulse AI</h3>
        <div className='f'>
          <label className='w'>Name (for new accounts)<input autoComplete='name' maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className='w'>Email<input type='email' autoComplete='email' value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <PasswordInput label='Password' value={password} onChange={setPassword} autoComplete='current-password' />
        </div>
        <p><button className='pb' disabled={busy} onClick={() => go('in')}>{busy ? 'Please wait\u2026' : 'Sign in'}</button> <button disabled={busy} onClick={() => go('up')}>Create account</button></p>
        <p><Link href='/forgot-password'>Forgot password?</Link></p>
        {verify && <p><button className='sm' disabled={busy || cd > 0 || !email.trim()} onClick={resend}>{cd > 0 ? `Resend verification email (${cd}s)` : 'Resend verification email'}</button></p>}
        {msg && <p role='status' style={{ color: ok ? 'var(--ok)' : 'var(--err)' }}>{msg}</p>}
      </div>
    </div>
  );
}
