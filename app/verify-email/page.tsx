'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { supabaseBrowser } from '@/lib/supabase-browser';
import { isRateLimited, RATE_MSG } from '@/lib/mask';
import OtpVerify from '@/components/OtpVerify';

type St = { email: string; sentAt: number } | null | undefined;

export default function VerifyEmail() {
  const [st, setSt] = useState<St>(undefined);
  useEffect(() => {
    try { const j = JSON.parse(sessionStorage.getItem('sp_otp') || 'null'); setSt(j?.purpose === 'signup' && j.email ? { email: j.email, sentAt: j.sentAt || 0 } : null); } catch { setSt(null); }
  }, []);
  if (st === undefined) return <div style={{ maxWidth: 420, margin: '8vh auto', padding: 16 }}><div className='card mu'>Loading…</div></div>;
  if (st === null) return <div style={{ maxWidth: 420, margin: '8vh auto', padding: 16 }}><div className='card'><h3>No verification in progress</h3><p><Link href='/register'>Create an account</Link> or <Link href='/login'>sign in</Link>.</p></div></div>;
  return (
    <OtpVerify email={st.email} purpose='signup' sentAt={st.sentAt}
      resend={async () => {
        const { error } = await supabaseBrowser().auth.resend({ type: 'signup', email: st.email });
        if (error) return isRateLimited(error) ? RATE_MSG : 'We could not send a new code. Please try again in a moment.';
        try { sessionStorage.setItem('sp_otp', JSON.stringify({ email: st.email, purpose: 'signup', sentAt: Date.now() })); } catch {}
        return null;
      }}
      onVerified={() => { try { sessionStorage.removeItem('sp_otp'); } catch {} setTimeout(() => { window.location.href = '/'; }, 900); }}
      onBack={() => { try { sessionStorage.removeItem('sp_otp'); } catch {} window.location.href = '/register'; }} />
  );
}
