'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

export default function ProfileMenu({ name, email }: { name: string; email: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const label = name || email;
  useEffect(() => {
    const click = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', click); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', click); document.removeEventListener('keydown', key); };
  }, []);
  const item: React.CSSProperties = { display: 'block', width: '100%', textAlign: 'left', padding: '9px 14px', color: '#1E293B', textDecoration: 'none', background: 'none', border: 0, borderRadius: 8, font: 'inherit', fontSize: 13, cursor: 'pointer' };
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button aria-haspopup='menu' aria-expanded={open} onClick={() => setOpen(!open)} style={{ display: 'flex', gap: 8, alignItems: 'center', borderRadius: 99, padding: '4px 12px 4px 4px' }}>
        <span aria-hidden style={{ width: 28, height: 28, borderRadius: 99, background: '#4F46E5', color: '#fff', display: 'grid', placeItems: 'center', fontSize: 13 }}>{(label[0] || '?').toUpperCase()}</span>
        <span style={{ maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
        <span aria-hidden>▾</span>
      </button>
      {open && (
        <div role='menu' style={{ position: 'absolute', right: 0, top: 'calc(100% + 6px)', minWidth: 240, background: '#fff', border: '1px solid #E2E8F0', borderRadius: 12, boxShadow: '0 8px 24px rgba(30,41,59,.12)', padding: 6, zIndex: 20 }}>
          <div style={{ padding: '8px 14px' }}>
            <div style={{ fontWeight: 600 }}>{name || 'Your account'}</div>
            <div className='mu' style={{ wordBreak: 'break-all' }}>{email}</div>
          </div>
          <hr style={{ border: 0, borderTop: '1px solid #E2E8F0', margin: '4px 0' }} />
          <Link role='menuitem' href='/profile' style={item} onClick={() => setOpen(false)}>My Profile</Link>
          <Link role='menuitem' href='/settings' style={item} onClick={() => setOpen(false)}>Account Settings</Link>
          <form action='/auth/signout' method='post'><button role='menuitem' type='submit' style={item}>Sign out</button></form>
        </div>
      )}
    </div>
  );
}
