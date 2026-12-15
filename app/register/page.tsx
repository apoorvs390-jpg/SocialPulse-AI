'use client';
import Link from 'next/link';
import { useState } from 'react';
import { supabaseBrowser } from '@/lib/supabase-browser';
import { checkPassword } from '@/lib/password';
import { isEmail } from '@/lib/smtp';
import { isRateLimited, RATE_MSG } from '@/lib/mask';
import PasswordInput from '@/components/PasswordInput';

export default function Register() {
  const [name, setName] = useState(''), [email, setEmail] = useState(''), [pw, setPw] = useState(''), [pw2, setPw2] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false);
  async function submit() {
    const n = name.trim(), e = email.trim().toLowerCase();
    if (!n || n.length > 80 || [...n].some((c) => c.charCodeAt(0) < 32)) return setMsg('Enter your name (up to 80 characters).');
    if (!isEmail(e)) return setMsg('Enter a valid email address.');
    const pe = checkPassword(pw); if (pe) return setMsg(pe);
    if (pw !== pw2) return setMsg('The two passwords do not match.');
    setBusy(true); setMsg('');
    const { data, error } = await supabaseBrowser().auth.signUp({ email: e, password: pw, options: { data: { full_name: n } } });
    setBusy(false);
    // An already-registered address must look exactly like a new one (no account enumeration), so those errors continue to the code screen.
    if (error && error.code !== 'user_already_exists') {
      if (isRateLimited(error)) return setMsg(RATE_MSG);
      if (error.code === 'weak_password') return setMsg(error.message);
      if (error.code === 'email_address_invalid') return setMsg('Enter a valid email address.');
      return setMsg('We could not start your registration. Please try again in a moment.');
    }
    if (data?.session) { window.location.href = '/'; return; }   // only if email confirmation is switched off in Supabase
    try { sessionStorage.setItem('sp_otp', JSON.stringify({ email: e, purpose: 'signup', sentAt: Date.now() })); } catch {}
    window.location.href = '/verify-email';
  }
  return (
    <div style={{ maxWidth: 420, margin: '6vh auto', padding: 16 }}>
      <div className='card'>
        <h3>Create your account</h3>
        <div className='f'>
          <label className='w'>Name<input autoComplete='name' maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className='w'>Email<input type='email' autoComplete='email' value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <PasswordInput label='Password' value={pw} onChange={setPw} autoComplete='new-password' />
          <PasswordInput label='Confirm password' value={pw2} onChange={setPw2} autoComplete='new-password' />
        </div>
        <p className='mu'>At least 8 characters, with a letter and a number. We will email you a 6-digit code to verify your address.</p>
        <p><button className='pb' disabled={busy} onClick={submit}>{busy ? 'Sending code…' : 'Create account'}</button></p>
        {msg && <p role='status' style={{ color: 'var(--err)' }}>{msg}</p>}
        <p>Already registered? <Link href='/login'>Sign in</Link></p>
      </div>
    </div>
  );
}
