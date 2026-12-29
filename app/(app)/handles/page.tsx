'use client';

import { createBrowserClient } from '@supabase/ssr';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { HANDLE_PAGE_SIZE,lastPage } from '@/lib/handle-pagination';

type Handle = {
  id: string;
  platform: string;
  name: string;
  username: string | null;
  account_id: string | null;
  category: string | null;
  location: string | null;
  active: boolean;
  last_sync: string | null;
  last_error: string | null;
};

type Draft = {
  platform: string;
  name: string;
  username: string;
  account_id: string;
  category: string;
  location: string;
  active: boolean;
};

const PLATFORMS = ['YouTube', 'Facebook', 'Instagram', 'X'];
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const YOUTUBE_HANDLE = /^@[\p{L}\p{M}\p{N}._-]{1,100}$/u;
const emptyDraft = (): Draft => ({
  platform: 'YouTube', name: '', username: '', account_id: '',
  category: '', location: '', active: true,
});

function platformName(platform: string) {
  const p = platform.trim().toLowerCase();
  if (p === 'twitter' || p === 'twitter/x' || p === 'x/twitter') return 'X';
  return PLATFORMS.find(x => x.toLowerCase() === p) || platform;
}

function youtubeIdentifier(raw: string): { kind: 'id' | 'handle'; value: string } {
  let value = raw.trim();
  if (/^https?:\/\//i.test(value)) {
    const u = new URL(value);
    if (!['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(u.hostname.toLowerCase()) ||
        u.username || u.password || u.port) {
      throw new Error('Enter an official YouTube channel URL.');
    }
    const path = u.pathname.split('/').filter(Boolean);
    if (path[0] === 'channel' && path[1]) value = decodeURIComponent(path[1]);
    else if (path[0]?.startsWith('@')) value = decodeURIComponent(path[0]);
    else throw new Error('Use a YouTube /channel/UC... or /@handle URL, not a video or playlist URL.');
  }
  if (CHANNEL_ID.test(value)) return { kind: 'id', value };
  if (value.startsWith('UC')) throw new Error('A YouTube channel ID must start with UC and contain 24 characters.');
  if (!value.startsWith('@')) value = '@' + value;
  if (YOUTUBE_HANDLE.test(value)) return { kind: 'handle', value };
  throw new Error('Enter a valid YouTube @handle or UC channel ID.');
}

function normalizeDraft(draft: Draft) {
  const platform = platformName(draft.platform);
  const name = draft.name.trim();
  let username = draft.username.trim();
  let account_id = draft.account_id.trim();
  if (!PLATFORMS.includes(platform)) throw new Error('Select a supported platform.');
  if (!name) throw new Error('Enter the name of the channel or account.');
  if (!username && !account_id) throw new Error('Enter a username, profile URL, or account ID.');
  if (platform === 'YouTube') {
    const ids = [username, account_id].filter(Boolean).map(youtubeIdentifier);
    const channelIds = [...new Set(ids.filter(x => x.kind === 'id').map(x => x.value))];
    const handles = [...new Set(ids.filter(x => x.kind === 'handle').map(x => x.value))];
    if (channelIds.length > 1 || handles.length > 1) throw new Error('Enter only one channel ID and one handle.');
    username = handles[0] || '';
    account_id = channelIds[0] || '';
  }
  return {
    platform, name,
    username: username || null,
    account_id: account_id || null,
    category: draft.category.trim() || null,
    location: draft.location.trim() || null,
    active: draft.active,
  };
}

function syncTime(value: string | null) {
  if (!value) return 'Not yet synced';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? 'Unknown' : d.toLocaleString();
}

export default function HandleManagerPage() {
  const [db] = useState(() => createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  ));
  const [rows, setRows] = useState<Handle[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [page,setPage]=useState(0);
  const [matched,setMatched]=useState(0);
  const [stats,setStats]=useState({total:0,active:0,youtube:0});
  const version=useRef(0);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [search, setSearch] = useState('');
  const [query,setQuery]=useState('');
  const [platform, setPlatform] = useState('All');
  const [status, setStatus] = useState('All');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);

  const load = useCallback(async () => {
    const request=++version.current;
    setLoading(true);
    setError('');
    try {
      const { data: { user }, error: authError } = await db.auth.getUser();
      if(request!==version.current)return;
      if (authError || !user) {
        setCanEdit(false);
        setRows([]);
        throw new Error('Sign in again to view handles.');
      }
      const { data: profile, error: profileError } = await db.from('profiles')
        .select('role').eq('id', user.id).maybeSingle();
      if(request!==version.current)return;
      setCanEdit(!profileError && profile?.role === 'admin');
      const {data, error:queryError}=await db.rpc('list_social_handles_v1',{
        p_platform:platform==='All'?null:platform,
        p_active:status==='All'?null:status==='Active',
        p_search:query,p_page:page,p_size:HANDLE_PAGE_SIZE
      });
      if(request!==version.current)return;
      if(queryError||!data)throw new Error(queryError?.message||'Apply migration 013 to load the handle directory.');
      const total=Number(data.matched)||0;
      setStats({total:Number(data.total)||0,active:Number(data.active)||0,youtube:Number(data.youtube)||0});
      setMatched(total);
      if(page>lastPage(total)){setPage(lastPage(total));return;}
      setRows(data.rows||[]);
      if (profileError) setError('Could not verify editing access. Handles are available in read-only mode.');
    } catch (e) {
      if(request!==version.current)return;
      setRows([]);
      setError(e instanceof Error ? e.message : 'Unable to load handles.');
    } finally {
      if(request===version.current)setLoading(false);
    }
  }, [db,platform,status,query,page]);

  useEffect(() => { void load(); }, [load]);

  useEffect(()=>{const timer=window.setTimeout(()=>{setQuery(search.trim());setPage(0);},250);return ()=>window.clearTimeout(timer);},[search]);
  const disabled = busy || loading;

  function change<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft(d => ({ ...d, [key]: value }));
  }

  function startNew() {
    setDraft(emptyDraft());
    setEditing(null);
    setError('');
    setMessage('');
    setShowForm(true);
  }

  function startEdit(h: Handle) {
    setDraft({
      platform: platformName(h.platform), name: h.name,
      username: h.username || '', account_id: h.account_id || '',
      category: h.category || '', location: h.location || '', active: h.active,
    });
    setEditing(h.id);
    setError('');
    setMessage('');
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canEdit || disabled) return;
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const payload = normalizeDraft(draft);

      // Only the editable fields are written. Sync metadata is backend-owned.
      const result = editing
        ? await db.from('social_handles').update(payload).eq('id', editing).select('id').single()
        : await db.from('social_handles').insert(payload).select('id').single();

      if (result.error || !result.data) throw new Error(result.error?.message || 'The change was not saved.');
      setMessage(editing ? 'Handle updated.' : 'Handle added.');
      setShowForm(false);
      setEditing(null);
      setDraft(emptyDraft());
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save handle.');
    } finally {
      setBusy(false);
    }
  }

  async function toggle(h: Handle) {
    if (!canEdit || disabled) return;
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const { data, error: err } = await db.from('social_handles')
        .update({ active: !h.active }).eq('id', h.id).select('id').single();
      if (err || !data) throw new Error(err?.message || 'The change was not saved.');
      setMessage(h.active ? 'Handle disabled.' : 'Handle enabled.');
      if (editing === h.id) setDraft(d => ({ ...d, active: !h.active }));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not change handle status.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(h: Handle) {
    if (!canEdit || disabled) return;
    if (!window.confirm('Remove "' + h.name + '" from Handle Manager?')) return;
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const { data, error: err } = await db.from('social_handles')
        .delete().eq('id', h.id).select('id').single();
      if (err || !data) throw new Error(err?.message || 'The handle was not removed.');
      if (editing === h.id) {
        setEditing(null);
        setShowForm(false);
        setDraft(emptyDraft());
      }
      setMessage('Handle removed.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not remove handle.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="hm">
      <section className="panel">
        <div className="top">
          <div>
            <h1>Handle Manager</h1>
            <p>Save as many public accounts as your database storage allows. API collection is separately rate-limited.</p>
          </div>
          <div className="actions">
            <button type="button" disabled={disabled} onClick={() => { void load(); }}>Refresh</button>
            {canEdit && <button className="primary" type="button" disabled={disabled} onClick={startNew}>+ Add handle</button>}
          </div>
        </div>
        <div className="stats">
          <div><span>Total handles</span><strong>{stats.total}</strong></div>
          <div><span>Active handles</span><strong>{stats.active}</strong></div>
          <div><span>Active YouTube channels</span><strong>{stats.youtube}</strong></div>
        </div>
        <p>Automatic collection is available for YouTube when configured. Facebook, Instagram and X support manual tests and opt-in automatic collection for eligible authorized public accounts. <a href="/youtube-sync">YouTube sync status</a>{canEdit && <> · <a href="/facebook-sync">Facebook sync</a> · <a href="/instagram-sync">Instagram sync</a> · <a href="/x-sync">X sync</a></>}</p>
        {!loading && !canEdit && <p className="muted">You have read-only access to this page.</p>}
        {error && <div className="error" role="alert">{error}</div>}
        {message && <div className="success" role="status">{message}</div>}
      </section>

      {canEdit && showForm && (
        <form className="panel" onSubmit={save}>
          <h2>{editing ? 'Edit handle' : 'Add a handle'}</h2>
          <div className="form-grid">
            <label>Platform
              <select value={draft.platform} disabled={disabled} onChange={e => change('platform', e.target.value)}>
                {!PLATFORMS.includes(draft.platform) && <option value={draft.platform}>{draft.platform}</option>}
                {PLATFORMS.map(p => <option key={p} value={p}>{p === 'X' ? 'X / Twitter' : p}</option>)}
              </select>
            </label>
            <label>Account or channel name
              <input required maxLength={150} value={draft.name} disabled={disabled} onChange={e => change('name', e.target.value)} placeholder="e.g. DD News" />
            </label>
            <label>{draft.platform === 'Facebook' ? 'Facebook Page URL or username' : 'Username or public profile URL'}
              <input maxLength={500} value={draft.username} disabled={disabled} onChange={e => change('username', e.target.value)}
                placeholder={draft.platform === 'YouTube' ? '@DDNews or channel URL' : draft.platform === 'Facebook' ? 'https://www.facebook.com/PageName' : '@username or profile URL'} />
            </label>
            <label>{draft.platform === 'YouTube' ? 'Channel ID (optional)' : 'Account ID (optional)'}
              <input maxLength={200} value={draft.account_id} disabled={disabled} onChange={e => change('account_id', e.target.value)}
                placeholder={draft.platform === 'YouTube' ? 'UC...' : 'Public account ID'} />
            </label>
            <label>Category (optional)
              <input maxLength={100} value={draft.category} disabled={disabled} onChange={e => change('category', e.target.value)} placeholder="e.g. News media" />
            </label>
            <label>Location (optional)
              <input maxLength={100} value={draft.location} disabled={disabled} onChange={e => change('location', e.target.value)} placeholder="e.g. Uttar Pradesh" />
            </label>
          </div>
          <p className="muted">{draft.platform === 'YouTube'
            ? 'Provide at least one channel identifier. If both a handle and channel ID are entered, the sync worker uses the channel ID first.'
            : 'Provide at least one public account identifier. Saving this handle does not connect or test its API.'}</p>
          <label className="check">
            <input type="checkbox" checked={draft.active} disabled={disabled} onChange={e => change('active', e.target.checked)} />
            Active for monitoring
          </label>
          <div className="actions form-actions">
            <button type="submit" className="primary" disabled={disabled}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Add handle'}</button>
            <button type="button" disabled={disabled} onClick={() => { setShowForm(false); setEditing(null); }}>Cancel</button>
          </div>
        </form>
      )}

      <section className="panel">
        <div className="filters">
          <label>Search
            <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Name, username, category or location" />
          </label>
          <label>Platform
            <select value={platform} onChange={e => {setPlatform(e.target.value);setPage(0);}}>
              <option>All</option>{PLATFORMS.map(p => <option key={p}>{p}</option>)}
            </select>
          </label>
          <label>Status
            <select value={status} onChange={e => {setStatus(e.target.value);setPage(0);}}>
              <option>All</option><option>Active</option><option>Inactive</option>
            </select>
          </label>
        </div>
        <h2>Handles ({matched.toLocaleString()})</h2>
        {loading ? <p>Loading handles…</p> : !rows.length ? <p>No matching handles found.</p> : (
          <div className="table-wrap">
            <table>
              <thead><tr>
                <th>Account</th><th>Platform</th><th>Category / Location</th>
                <th>Status</th><th>Last sync</th>{canEdit && <th>Actions</th>}
              </tr></thead>
              <tbody>
                {rows.map(h => (
                  <tr key={h.id}>
                    <td><strong>{h.name}</strong>{h.username && <div className="detail">{h.username}</div>}
                      {h.account_id && <div className="detail">{h.account_id}</div>}</td>
                    <td>{platformName(h.platform)}<div className="detail">
                      {platformName(h.platform) === 'YouTube' ? 'API collection available' : ['Facebook','Instagram','X'].includes(platformName(h.platform)) ? 'Opt-in sync available' : 'Adapter pending'}
                    </div></td>
                    <td>{h.category || '—'}<div className="detail">{h.location || '—'}</div></td>
                    <td><span className={h.active ? 'pill active' : 'pill inactive'}>{h.active ? 'Active' : 'Inactive'}</span></td>
                    <td>{syncTime(h.last_sync)}
                      {h.last_error && <div className="sync-error">{h.last_error}</div>}
                    </td>
                    {canEdit && <td><div className="actions">
                      <button type="button" disabled={disabled} onClick={() => startEdit(h)}>Edit</button>
                      <button type="button" disabled={disabled} onClick={() => { void toggle(h); }}>{h.active ? 'Disable' : 'Enable'}</button>
                      <button className="danger" type="button" disabled={disabled} onClick={() => { void remove(h); }}>Delete</button>
                    </div></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="actions" style={{justifyContent:'space-between',marginTop:12}}>
          <span className="muted">{matched?'Showing '+(page*HANDLE_PAGE_SIZE+1)+'–'+Math.min(matched,(page+1)*HANDLE_PAGE_SIZE)+' of '+matched.toLocaleString():'No matching handles'}</span>
          <div className="actions">
            <button disabled={disabled||page===0} onClick={()=>setPage(p=>p-1)}>Previous</button>
            <span>Page {page+1} of {lastPage(matched)+1}</span>
            <button disabled={disabled||page>=lastPage(matched)} onClick={()=>setPage(p=>p+1)}>Next</button>
          </div>
        </div>
      </section>

      <style jsx>{`
        .hm{display:grid;gap:16px;color:#172334;min-width:0}
        .panel{background:#fff;border:1px solid #e4e7ef;border-radius:14px;padding:20px;box-shadow:0 1px 2px rgba(15,23,42,.04);min-width:0}
        h1,h2{margin:0 0 12px;font-size:17px;font-weight:700}
        p{margin:8px 0 12px;font-size:13px;color:#64748b;line-height:1.6}
        a{color:#5445dc;text-decoration:underline}
        .top{display:flex;justify-content:space-between;gap:16px;align-items:flex-start;flex-wrap:wrap}
        .actions{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
        button{border:1px solid #dfe3ed;background:#fff;color:#172334;padding:8px 12px;border-radius:8px;font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap;line-height:1.3}
        button:hover:not(:disabled){background:#f5f6fb}
        button:disabled{opacity:.55;cursor:not-allowed}
        .primary{background:#5545df;color:white;border-color:#5545df}
        .primary:hover:not(:disabled){background:#4737c7}
        .danger{color:#b91c1c}
        .stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:12px 0}
        .stats>div{background:#f8f9fc;border:1px solid #e8eaf1;border-radius:10px;padding:13px;display:grid;gap:6px}
        .stats span{font-size:12px;color:#64748b}.stats strong{font-size:25px}
        .form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
        .filters{display:grid;grid-template-columns:2fr 1fr 1fr;gap:12px;margin-bottom:18px}
        label{display:grid;gap:5px;font-size:13px;font-weight:500;min-width:0;color:#475569}
        input:not([type=checkbox]),select{box-sizing:border-box;width:100%;min-width:0;background:#fff;border:1px solid #dfe3ed;border-radius:8px;padding:9px 11px;font-size:14px;color:#172334}
        .check{display:flex;align-items:center;gap:8px;margin:14px 0}
        .check input{width:16px;height:16px;accent-color:#5545df}
        .error,.success{padding:11px 13px;border-radius:8px;font-size:13px;overflow-wrap:anywhere;margin-top:10px}
        .error{background:#fef2f2;border:1px solid #fecaca;color:#991b1b}
        .success{background:#ecfdf5;border:1px solid #bbf7d0;color:#166534}
        .table-wrap{overflow-x:auto;max-width:100%}
        table{border-collapse:collapse;width:100%;min-width:740px;font-size:13px;text-align:left}
        th,td{padding:12px 9px;border-bottom:1px solid #e8eaf1;vertical-align:top}
        th{color:#475569;font-weight:600;background:#f8f9fc}
        td:first-child{min-width:160px;max-width:260px;overflow-wrap:anywhere}
        .detail{color:#64748b;font-size:12px;margin-top:3px;overflow-wrap:anywhere}
        .sync-error{font-size:12px;color:#b91c1c;max-width:240px;overflow-wrap:anywhere;margin-top:5px}
        .pill{display:inline-block;font-size:12px;font-weight:600;border-radius:999px;padding:4px 8px;white-space:nowrap}
        .active{background:#dcfce7;color:#166534}.inactive{background:#f1f5f9;color:#64748b}
        .muted{color:#64748b}.form-actions{margin-top:12px}
        @media(max-width:680px){.panel{padding:14px}.form-grid,.filters{grid-template-columns:1fr}.stats{gap:6px}.stats>div{padding:9px}.stats strong{font-size:21px}.stats span{font-size:11px}}
      `}</style>
    </main>
  );
}
