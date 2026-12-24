'use client';

import { useCallback, useEffect, useState } from 'react';

type Status = {
  configured: boolean;
  enabled: boolean;
  retentionReady: boolean;
  locked: boolean;
  activeHandles: number;
  searchRequests: number;
  otherRequests: number;
  quotaDay: string;
  syncMinutes: number;
  lastStarted: string | null;
  lastCompleted: string | null;
};
type Report = {
  ok: boolean;
  status: string;
  requests: number;
  examined: number;
  relevant: number;
  inserted: number;
  duplicates: number;
  classified: number;
  refreshed: number;
  redacted: number;
  topic?: string;
  handle?: string;
  errors: string[];
};
const endpoint = '/api/integrations/youtube_api';

function formatTime(value: string | null) {
  return value ? new Date(value).toLocaleString() : 'Not yet';
}
export default function YoutubeSync() {
  const [status, setStatus] = useState<Status | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await fetch(endpoint, { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to read sync status');
      setStatus(data);
      setMessage('');
    } catch (e) {
      setStatus(null);
      setMessage(e instanceof Error ? e.message : 'Unable to read sync status');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function run() {
    if (busy) return;
    setBusy(true);
    setReport(null);
    setMessage('');
    try {
      const response = await fetch(endpoint, { method: 'POST' });
      const data = await response.json();
      if (typeof data.status !== 'string' || !Array.isArray(data.errors)) {
        throw new Error(data.error || 'Unable to start sync');
      }
      setReport(data);
      await load();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Sync request failed');
    } finally {
      setBusy(false);
    }
  }

  const ready = !!status?.configured && !!status.enabled && !!status.retentionReady;
  return (
    <>
      <div className="card">
        <h3>YouTube news monitoring</h3>
        <p className="mu">Collect public videos from active YouTube handles and rotating topic searches. Only videos published in the last 24 hours matching active topics are imported.</p>
        <p><a href="/api-configuration">API Configuration</a>{' · '}
          <a href="/news">Live News Feed</a></p>
        {message && <p role="alert">{message}</p>}
        {!status && !message && <p>Loading status…</p>}
        {status && <>
          <div className="f">
            <div><b>API key</b><p>{status.configured ? 'Saved' : 'Missing'}</p></div>
            <div><b>Provider</b><p>{status.enabled ? 'Enabled' : 'Disabled'}</p></div>
            <div><b>Metadata refresh</b><p>{status.retentionReady ? 'Ready' : 'Setup required'}</p></div>
            <div><b>Active YouTube handles</b><p>{status.activeHandles}</p></div>
            <div><b>Sync interval</b><p>{status.syncMinutes} min</p></div>
            <div><b>Last completed attempt</b><p>{formatTime(status.lastCompleted)}</p></div>
          </div>
          <p className="mu">Quota day: {status.quotaDay} (Pacific Time). Search requests: {status.searchRequests}. Other requests: {status.otherRequests}. Local limits do not include calls made outside SocialPulse.</p>
          {status.locked && <p>Another YouTube sync may be running. Refresh status after it finishes.</p>}
          {!ready && <p>Save and enable your YouTube Data API key and finish metadata setup before syncing.</p>}
          <button className="pb" disabled={busy || !ready || status.locked} onClick={run}>
            {busy ? 'Synchronising…' : 'Sync YouTube now'}
          </button>{' '}
          <button disabled={busy} onClick={load}>Refresh status</button>
        </>}
      </div>
      {report && <div className="card" style={{ marginTop: 16 }} role="status">
        <h3>Sync result: {report.status.replace(/_/g, ' ')}</h3>
        {report.topic && <p>Search topic: {report.topic}</p>}
        {report.handle && <p>Channel: {report.handle}</p>}
        <div className="f">
          {[
            ['API requests reserved', report.requests],
            ['Videos examined', report.examined],
            ['Topic matches', report.relevant],
            ['New videos saved', report.inserted],
            ['Duplicates skipped', report.duplicates],
            ['Articles classified', report.classified],
            ['Metadata refreshed', report.refreshed],
            ['Metadata expired', report.redacted]
          ].map(([label, value]) => <div key={label}><b>{label}</b><p>{value ?? 0}</p></div>)}
        </div>
        {report.errors.length > 0 && <ul>{report.errors.map((error, i) => <li key={i}>{error}</li>)}</ul>}
        <p><a href="/news">Check the Live News Feed</a></p>
      </div>}
    </>
  );
}
