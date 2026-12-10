'use client';
import { useState } from 'react';
import { supabaseBrowser } from '@/lib/supabase-browser';

export default function Login() {
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [msg, setMsg] = useState('');
  async function go(mode: 'in' | 'up') {
    setMsg('');
    const s = supabaseBrowser();
    const r = mode === 'in' ? await s.auth.signInWithPassword({ email, password }) : await s.auth.signUp({ email, password });
    if (r.error) return setMsg(r.error.message);
    if (mode === 'up' && !r.data.session) return setMsg('Account created. Confirm your email, then sign in.');
    window.location.href = '/';
  }
  return (
    <div style={{ maxWidth: 380, margin: '10vh auto', padding: 16 }}>
      <div className='card'>
        <h3>SocialPulse AI</h3>
        <div className='f'>
          <label className='w'>Email<input type='email' value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <label className='w'>Password (min 8)<input type='password' value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        </div>
        <p><button className='pb' onClick={() => go('in')}>Sign in</button> <button onClick={() => go('up')}>Create account</button></p>
        <p className='mu'>{msg}</p>
      </div>
    </div>
  );
}
