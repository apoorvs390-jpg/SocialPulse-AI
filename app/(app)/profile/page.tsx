'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabaseBrowser } from '@/lib/supabase-browser';

const sup = supabaseBrowser();
const ZONES = ['Asia/Kolkata', 'UTC', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney'];

export default function Profile() {
  const router = useRouter();
  const [uid, setUid] = useState(''), [email, setEmail] = useState(''), [name, setName] = useState(''), [lang, setLang] = useState('en'), [tz, setTz] = useState('Asia/Kolkata'), [msg, setMsg] = useState(''), [ok, setOk] = useState(false), [busy, setBusy] = useState(false);
  useEffect(() => {
    (async () => {
      const { data: { user } } = await sup.auth.getUser();
      if (!user) return;
      setUid(user.id); setEmail(user.email || '');
      const { data: p } = await sup.from('profiles').select('display_name,language,timezone').eq('id', user.id).single();
      if (p) { setName(p.display_name || ''); setLang(p.language); setTz(p.timezone); }
    })();
  }, []);
  async function save() {
    const n = name.trim();
    if (n.length > 80 || [...n].some((c) => c.charCodeAt(0) < 32)) { setOk(false); return setMsg('Name must be 80 characters or fewer, with no control characters.'); }
    setBusy(true);
    const { error } = await sup.from('profiles').update({ display_name: n || null, language: lang, timezone: tz }).eq('id', uid);
    setBusy(false); setOk(!error); setMsg(error ? 'Could not save your profile.' : 'Profile saved.');
    if (!error) router.refresh();
  }
  return (
    <div className='card' style={{ maxWidth: 520 }}>
      <h3>My Profile</h3>
      <div className='f'>
        <label className='w'>Email<input value={email} readOnly /></label>
        <label className='w'>Display name<input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder='Your name' /></label>
        <label>Language<select value={lang} onChange={(e) => setLang(e.target.value)}><option value='en'>English</option><option value='hi'>{'हिन्दी'}</option></select></label>
        <label>Time zone<select value={tz} onChange={(e) => setTz(e.target.value)}>{(ZONES.includes(tz) ? ZONES : [tz, ...ZONES]).map((z) => <option key={z}>{z}</option>)}</select></label>
      </div>
      <p><button className='pb' disabled={busy || !uid} onClick={save}>{busy ? 'Saving…' : 'Save profile'}</button></p>
      {msg && <p role='status' style={{ color: ok ? 'var(--ok)' : 'var(--err)' }}>{msg}</p>}
      <p className='mu'>Your email and password are managed under Account Settings.</p>
    </div>
  );
}
