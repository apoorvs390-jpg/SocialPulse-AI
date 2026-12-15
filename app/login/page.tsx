'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { supabaseBrowser } from '@/lib/supabase-browser';
import { isRateLimited, RATE_MSG } from '@/lib/mask';
import PasswordInput from '@/components/PasswordInput';

export default function Login() {
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [msg, setMsg] = useState(''), [ok, setOk] = useState(false), [busy, setBusy] = useState(false), [verify, setVerify] = useState(false);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search), h = new URLSearchParams(window.location.hash.slice(1));
    if (h.get('error_code')) { setMsg(h.get('error_code') === 'otp_expired' ? 'This link has expired or was already used. Please request a new one.' : (h.get('error_description') || 'This link could not be used.').split('+').join(' ')); window.history.replaceState(null, '', window.location.pathname); return; }
    if (q.get('reset')) { setOk(true); setMsg('Password updated. Please sign in with your new password.'); }
    else if (q.get('error')) setMsg(q.get('error')!);
  }, []);
  const say = (t: string, good = false) => { setMsg(t); setOk(good); };
  async function signIn() {
    if (!email.trim() || !password) return say('Enter your email and password.');
    setBusy(true); setVerify(false);
    const { error } = await supabaseBrowser().auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
    setBusy(false);
    if (error) { if (error.code === 'email_not_confirmed' || /not confirmed/i.test(error.message)) { setVerify(true); return say('Your email address is not verified yet.'); } return say(isRateLimited(error) ? RATE_MSG : error.message); }
    window.location.href = '/';
  }
  async function sendCode() {
    setBusy(true);
    const e = email.trim().toLowerCase();
    const { error } = await supabaseBrowser().auth.resend({ type: 'signup', email: e });
    setBusy(false);
    if (error) return say(isRateLimited(error) ? RATE_MSG : 'We could not send a code. Please try again in a moment.');
    try { sessionStorage.setItem('sp_otp', JSON.stringify({ email: e, purpose: 'signup', sentAt: Date.now() })); } catch {}
    window.location.href = '/verify-email';
  }
  return (
    <div style={{ maxWidth: 400, margin: '10vh auto', padding: 16 }}>
      <div className='card'>
        <h3>SocialPulse AI</h3>
        <div className='f'>
          <label className='w'>Email<input type='email' autoComplete='email' value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <PasswordInput label='Password' value={password} onChange={setPassword} autoComplete='current-password' />
        </div>
        <p><button className='pb' disabled={busy} onClick={signIn}>{busy ? 'Please wait…' : 'Sign in'}</button> <Link href='/register'><button type='button'>Create account</button></Link></p>
        <p><Link href='/forgot-password'>Forgot password?</Link></p>
        {verify && <p><button className='sm' disabled={busy || !email.trim()} onClick={sendCode}>Send me a verification code</button></p>}
        {msg && <p role='status' style={{ color: ok ? 'var(--ok)' : 'var(--err)' }}>{msg}</p>}
      </div>
    </div>
  );
}
