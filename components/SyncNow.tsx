'use client';
import { useState } from 'react';

// Runs the real server sync in time-boxed batches (feeds first, then subject searches and classification) until every feed was tried.
export default function SyncNow() {
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState(''), [pct, setPct] = useState<number | null>(null);
  async function run() {
    setBusy(true); setMsg('Starting…'); setPct(0);
    let since: number | null = null; const t = { processed: 0, inserted: 0, failed: 0, deferred: 0 };
    try {
      for (let i = 0; i < 20; i++) {
        const r = await fetch('/api/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ since, stages: true }) });
        const j = await r.json().catch(() => ({}));
        if (r.status === 409) { setMsg('Another synchronization is already running. Try again in a minute.'); break; }
        if (!r.ok) { setMsg(j.error || 'Synchronization failed.'); break; }
        since = j.cycleStart; t.processed += j.processed; t.inserted += j.inserted; t.failed += j.failed; t.deferred = j.deferred;
        const total = t.processed + j.remaining; setPct(total ? Math.round((t.processed / total) * 100) : 100);
        const st = j.stages || {};
        setMsg(`${t.processed}/${total} feeds · ${t.inserted} new articles · ${t.failed} failed · ${t.deferred} waiting for retry${st.subject?.ran != null ? ` · ${st.subject.ran} subject searches` : ''}${st.backfill?.updated ? ` · ${st.backfill.updated} classified (${st.backfill.remaining} left)` : ''}${j.done ? ' · finished' : ''}`);
        if (j.done || j.processed === 0) break;
      }
    } catch { setMsg('The request was interrupted. Click Sync now to continue.'); }
    setBusy(false);
  }
  return (
    <div>
      <button className='pb' onClick={run} disabled={busy}>{busy ? 'Syncing…' : 'Sync now'}</button>
      {pct !== null && <div aria-hidden style={{ height: 6, background: '#E2E8F0', borderRadius: 4, marginTop: 8, overflow: 'hidden' }}><div style={{ width: `${pct}%`, height: 6, background: '#4F46E5' }} /></div>}
      {msg && <p className='mu' role='status'>{msg}</p>}
    </div>
  );
}
