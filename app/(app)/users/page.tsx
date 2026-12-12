'use client';
import { useCallback, useEffect, useState } from 'react';

export default function Users() {
  const [rows, setRows] = useState<any[]>([]), [me, setMe] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState('');
  const load = useCallback(async () => {
    const r = await fetch('/api/users'), j = await r.json();
    if (!r.ok) return setMsg(j.error || 'Failed to load users');
    setRows(j.rows); setMe(j.me);
  }, []);
  useEffect(() => { load(); }, [load]);
  async function setRole(id: string, role: string) {
    setBusy(id); setMsg('');
    const r = await fetch('/api/users', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, role }) });
    const j = await r.json().catch(() => ({}));
    setBusy(''); setMsg(r.ok ? 'Role updated.' : j.error || 'Failed'); load();
  }
  return (
    <div className='card'>
      <h3>Users</h3>
      <p className='mu'>People register themselves with their own email and password and start as <b>viewer</b> (regular user: reads shared news; private content stays private to each person). <b>editor</b> can also add and edit shared news and topics. <b>admin</b> manages API settings, SMTP and users. Administrators cannot read other users' private data.</p>
      {msg && <p role='status' className='mu'>{msg}</p>}
      <div style={{ overflowX: 'auto' }}>
        <table><tbody>
          <tr><th>Name</th><th>Email</th><th>Role</th><th>Joined</th></tr>
          {rows.map((u) => (
            <tr key={u.id}>
              <td>{u.display_name || '—'}</td><td>{u.email}</td>
              <td><select aria-label={`Role for ${u.email}`} value={u.role} disabled={u.id === me || busy === u.id} onChange={(e) => setRole(u.id, e.target.value)}>{['viewer', 'editor', 'admin'].map((r) => <option key={r}>{r}</option>)}</select>{u.id === me && <span className='mu'> (you)</span>}</td>
              <td>{new Date(u.created_at).toLocaleDateString()}</td>
            </tr>
          ))}
        </tbody></table>
      </div>
    </div>
  );
}
