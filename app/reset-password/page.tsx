'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { supabaseBrowser } from '@/lib/supabase-browser';
import { checkPassword } from '@/lib/password';
import PasswordInput from '@/components/PasswordInput';
import { notifyPasswordChanged } from '@/lib/notify';

export default function Reset() {
  const [state, setState] = useState<'checking' | 'ok' | 'none'>('checking'), [pw, setPw] = useState(''), [pw2, setPw2] = useState(''), [msg, setMsg] = useState(''), [ok, setOk] = useState(false), [busy, setBusy] = useState(false);
  useEffect(() => { supabaseBrowser().auth.getUser().then(({ data }) => setState(data.user ? 'ok' : 'none')); }, []);
  async function submit() {
    const e = checkPassword(pw);
    if (e) { setOk(false); return setMsg(e); }
    if (pw !== pw2) { setOk(false); return setMsg('The two passwords do not match.'); }
    setBusy(true);
    const s = supabaseBrowser();
    const { error } = await s.auth.updateUser({ password: pw });
    if (error) { setBusy(false); setOk(false); return setMsg(error.message); }
    await notifyPasswordChanged();
    setOk(true); setMsg('Password updated. Redirecting to sign in…');
    await s.auth.signOut();
    setTimeout(() => { window.location.href = '/login?reset=1'; }, 1200);
  }
  return (
    <div style={{ maxWidth: 400, margin: '10vh auto', padding: 16 }}>
      <div className='card'>
        <h3>Choose a new password</h3>
        {state === 'checking' && <p className='mu'>Checking your reset session…</p>}
        {state === 'none' && <p style={{ color: 'var(--err)' }}>This reset session is missing or expired. <Link href='/forgot-password'>Request a new code</Link>.</p>}
        {state === 'ok' && <>
          <div className='f'>
            <PasswordInput label='New password' value={pw} onChange={setPw} autoComplete='new-password' />
            <PasswordInput label='Confirm new password' value={pw2} onChange={setPw2} autoComplete='new-password' />
          </div>
          <p className='mu'>At least 8 characters, with a letter and a number.</p>
          <p><button className='pb' disabled={busy} onClick={submit}>{busy ? 'Saving…' : 'Update password'}</button></p>
          {msg && <p role='status' style={{ color: ok ? 'var(--ok)' : 'var(--err)' }}>{msg}</p>}
        </>}
      </div>
    </div>
  );
}
