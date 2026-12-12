'use client';
import { useEffect, useState } from 'react';
import { supabaseBrowser } from '@/lib/supabase-browser';
import { siteOrigin } from '@/lib/origin';
import { checkPassword } from '@/lib/password';
import PasswordInput from '@/components/PasswordInput';
import { notifyPasswordChanged } from '@/lib/notify';

const sup = supabaseBrowser();

export default function Settings() {
  const [user, setUser] = useState<any>(null), [cur, setCur] = useState(''), [pw, setPw] = useState(''), [pw2, setPw2] = useState(''), [msg, setMsg] = useState(''), [ok, setOk] = useState(false), [busy, setBusy] = useState(false), [vmsg, setVmsg] = useState('');
  useEffect(() => { sup.auth.getUser().then(({ data }) => setUser(data.user)); }, []);
  const say = (t: string, good = false) => { setMsg(t); setOk(good); };
  async function change() {
    if (!cur) return say('Enter your current password.');
    const e = checkPassword(pw, cur);
    if (e) return say(e);
    if (pw !== pw2) return say('The two new passwords do not match.');
    setBusy(true);
    const v = await sup.auth.signInWithPassword({ email: user.email, password: cur }); // verifies the current password
    if (v.error) { setBusy(false); return say('Current password is incorrect.'); }
    const { error } = await sup.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) return say(error.message);
    notifyPasswordChanged();
    setCur(''); setPw(''); setPw2(''); say('Password changed.', true);
  }
  async function resend() {
    const { error } = await sup.auth.resend({ type: 'signup', email: user.email, options: { emailRedirectTo: `${siteOrigin()}/auth/callback?next=/` } });
    setVmsg(error ? (error.status === 429 ? 'Too many requests. Wait a minute and try again.' : error.message) : 'Verification email sent.');
  }
  async function everywhere() { await sup.auth.signOut({ scope: 'global' }); window.location.href = '/login'; }
  return (
    <>
      <div className='card'>
        <h3>Account</h3>
        <p>{user?.email ?? '…'} · {user ? (user.email_confirmed_at ? <span style={{ color: 'var(--ok)' }}>email verified</span> : <span style={{ color: 'var(--err)' }}>email not verified</span>) : ''}</p>
        {user && !user.email_confirmed_at && <p><button className='sm' onClick={resend}>Resend verification email</button> <span className='mu'>{vmsg}</span></p>}
        <div style={{ display: 'flex', gap: 8 }}><form action='/auth/signout' method='post'><button>Sign out</button></form><button onClick={everywhere}>Sign out of all devices</button></div>
      </div>
      <div className='card' style={{ marginTop: 16, maxWidth: 480 }}>
        <h3>Change password</h3>
        <div className='f'>
          <PasswordInput label='Current password' value={cur} onChange={setCur} autoComplete='current-password' />
          <PasswordInput label='New password' value={pw} onChange={setPw} autoComplete='new-password' />
          <PasswordInput label='Confirm new password' value={pw2} onChange={setPw2} autoComplete='new-password' />
        </div>
        <p><button className='pb' disabled={busy || !user} onClick={change}>{busy ? 'Saving…' : 'Change password'}</button></p>
        {msg && <p role='status' style={{ color: ok ? 'var(--ok)' : 'var(--err)' }}>{msg}</p>}
      </div>
    </>
  );
}
