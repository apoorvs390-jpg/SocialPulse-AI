'use client';
import { useEffect, useState } from 'react';
import OtpInput from '@/components/OtpInput';
import { RESEND_SECONDS, OTP_TTL_MS, isOtp, maskEmail } from '@/lib/mask';

type Props = { email: string; purpose: 'signup' | 'recovery'; sentAt: number; onVerified: () => void; resend: () => Promise<string | null>; onBack: () => void };

export default function OtpVerify({ email, purpose, sentAt, onVerified, resend, onBack }: Props) {
  const [code, setCode] = useState(''), [busy, setBusy] = useState(false), [msg, setMsg] = useState(''), [ok, setOk] = useState(false), [sent, setSent] = useState(sentAt);
  const [cd, setCd] = useState(Math.max(0, RESEND_SECONDS - Math.floor((Date.now() - sentAt) / 1000)));
  useEffect(() => { if (cd > 0) { const t = setTimeout(() => setCd(cd - 1), 1000); return () => clearTimeout(t); } }, [cd]);
  useEffect(() => { if (isOtp(code)) verify(code); }, [code]); // auto-submit when all six digits are in (typed or pasted)

  async function verify(c: string) {
    if (busy || ok) return;
    setBusy(true); setMsg('');
    let r: Response | null = null, j: any = {};
    try { r = await fetch('/api/auth/verify-otp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, token: c, purpose }) }); j = await r.json().catch(() => ({})); } catch {}
    setBusy(false);
    if (r?.ok) { setOk(true); setMsg(purpose === 'signup' ? 'Email verified. Taking you to your dashboard…' : 'Code verified. Now choose a new password…'); return onVerified(); }
    setCode('');
    if (r?.status === 429 && j.error === 'locked') return setMsg('Too many incorrect attempts. Wait 15 minutes, then request a new code.');
    if (r?.status === 429) return setMsg('Too many requests. Please wait a moment and try again.');
    if (!r || r.status >= 500) return setMsg('Something went wrong. Please try again in a moment.');
    setMsg(Date.now() - sent > OTP_TTL_MS ? 'This code has expired. Request a new one below.' : 'That code is incorrect or has expired. Check the newest email and try again.');
  }
  async function again() {
    setBusy(true); const e = await resend(); setBusy(false);
    if (e) return setMsg(e);
    setSent(Date.now()); setCd(RESEND_SECONDS); setCode(''); setOk(false); setMsg('A new code was sent. Use the newest email: older codes stop working.');
  }
  return (
    <div style={{ maxWidth: 420, margin: '8vh auto', padding: 16 }}>
      <div className='card'>
        <h3>{purpose === 'signup' ? 'Verify your email' : 'Enter your recovery code'}</h3>
        <p className='mu'>We sent a 6-digit code to <b>{maskEmail(email)}</b>. You can read that email on any device, then type or paste the code here.</p>
        <OtpInput value={code} onChange={setCode} disabled={busy || ok} autoFocus />
        <p role='status' aria-live='polite' style={{ minHeight: 22, textAlign: 'center', color: ok ? 'var(--ok)' : 'var(--err)' }}>{busy ? 'Verifying…' : msg}</p>
        <p style={{ textAlign: 'center' }}><button className='pb' disabled={busy || ok || !isOtp(code)} onClick={() => verify(code)}>Verify</button></p>
        <p style={{ textAlign: 'center', display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
          <button className='sm' disabled={busy || ok || cd > 0} onClick={again}>{cd > 0 ? `Resend code in ${cd}s` : 'Resend code'}</button>
          <button className='sm' disabled={busy || ok} onClick={onBack}>Use a different email</button>
        </p>
        <p className='mu' style={{ textAlign: 'center' }}>Nothing arrived? Check your spam folder. For your safety, never share this code with anyone.</p>
      </div>
    </div>
  );
}
