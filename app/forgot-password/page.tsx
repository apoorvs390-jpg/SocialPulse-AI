'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { supabaseBrowser } from '@/lib/supabase-browser';
import { isEmail } from '@/lib/smtp';
import { isRateLimited, RATE_MSG } from '@/lib/mask';
import OtpVerify from '@/components/OtpVerify';

export default function Forgot() {
  const [email, setEmail] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [step, setStep] = useState<{ email: string; sentAt: number } | null>(null);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('error')) setMsg('Your reset session is missing or expired. Please request a new code.');
    try { const j = JSON.parse(sessionStorage.getItem('sp_otp') || 'null'); if (j?.purpose === 'recovery' && j.email && Date.now() - j.sentAt < 10 * 60 * 1000) setStep({ email: j.email, sentAt: j.sentAt }); } catch {}
  }, []);
  const send = async (e: string) => (await supabaseBrowser().auth.resetPasswordForEmail(e)).error;
  async function submit() {
    const e = email.trim().toLowerCase();
    if (!isEmail(e)) return setMsg('Enter a valid email address.');
    setBusy(true); setMsg('');
    const error = await send(e);
    setBusy(false);
    if (error) return setMsg(isRateLimited(error) ? RATE_MSG : 'We could not send a code right now. Please try again in a moment.');
    // Supabase answers the same way whether or not the address is registered, and so does this screen.
    const s = { email: e, sentAt: Date.now() };
    try { sessionStorage.setItem('sp_otp', JSON.stringify({ ...s, purpose: 'recovery' })); } catch {}
    setStep(s);
  }
  if (step) return (
    <OtpVerify email={step.email} purpose='recovery' sentAt={step.sentAt}
      resend={async () => {
        const error = await send(step.email);
        if (error) return isRateLimited(error) ? RATE_MSG : 'We could not send a new code. Please try again in a moment.';
        try { sessionStorage.setItem('sp_otp', JSON.stringify({ email: step.email, purpose: 'recovery', sentAt: Date.now() })); } catch {}
        return null;
      }}
      onVerified={() => { try { sessionStorage.removeItem('sp_otp'); } catch {} setTimeout(() => { window.location.href = '/reset-password'; }, 700); }}
      onBack={() => { try { sessionStorage.removeItem('sp_otp'); } catch {} setStep(null); }} />
  );
  return (
    <div style={{ maxWidth: 420, margin: '10vh auto', padding: 16 }}>
      <div className='card'>
        <h3>Reset your password</h3>
        <p className='mu'>Enter your email address and we will send a 6-digit code if an account exists for it.</p>
        <div className='f'><label className='w'>Email<input type='email' autoComplete='email' value={email} onChange={(e) => setEmail(e.target.value)} /></label></div>
        <p><button className='pb' disabled={busy} onClick={submit}>{busy ? 'Sending…' : 'Send code'}</button></p>
        {msg && <p role='status' style={{ color: 'var(--err)' }}>{msg}</p>}
        <p><Link href='/login'>Back to sign in</Link></p>
      </div>
    </div>
  );
}
