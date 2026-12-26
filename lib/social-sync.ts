import { randomUUID } from 'crypto';
import { decrypt } from '@/lib/crypto';
import { compileTopics, matchTopics, type Topic } from '@/lib/classify';

const PROVIDER = 'youtube_api';
const API = 'https://www.googleapis.com/youtube/v3/';
const DAY = 86400000;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const HANDLE = new RegExp('^@[\\p{L}\\p{M}\\p{N}._-]{1,100}$', 'u');

type Compiled = ReturnType<typeof compileTopics>;
type Handle = {
  id: string;
  name: string | null;
  username: string | null;
  account_id: string | null;
  last_sync: string | null;
};
type Video = {
  videoId: string;
  title: string;
  body: string;
  source: string;
  url: string;
  platform: 'YouTube';
  published_at: string;
  sentiment: 'unclassified';
};
type Result = {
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
  errors: string[];
  topic?: string;
  handle?: string;
};
type Options = { force?: boolean; budgetMs?: number; handleId?: string };
type Context = {
  s: any;
  lease: string;
  key: string;
  deadline: number;
  result: Result;
};

class QuotaStop extends Error {}
class BudgetStop extends Error {}

function safeMessage(e: unknown): string {
  return String(e instanceof Error ? e.message : e)
    .replace(/https?:\/\/[^\s]+/gi, '[URL]')
    .replace(/AIza[\w-]+/g, '[KEY]')
    .replace(/Bearer\s+[^\s]+/gi, '[TOKEN]')
    .slice(0, 240);
}

function checkTime(c: Context, reserve = 1200) {
  if (Date.now() + reserve >= c.deadline) {
    throw new BudgetStop('YouTube time budget reached');
  }
}

async function logError(s: any, message: string) {
  try {
    await s.from('api_error_logs').insert({
      provider: PROVIDER,
      message: safeMessage(message)
    });
  } catch {
    // A logging failure must not prevent the lease from being released.
  }
}

function decodeText(value: unknown): string {
  const entities: Record<string, string> = {
    amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' '
  };
  return String(value ?? '').replace(
    /&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi,
    (original, entity: string) => {
      const k = entity.toLowerCase();
      if (k[0] !== '#') return entities[k] ?? original;
      const n = k.startsWith('#x')
        ? parseInt(k.slice(2), 16)
        : parseInt(k.slice(1), 10);
      return Number.isInteger(n) && n > 0 && n <= 0x10ffff
        && !(n >= 0xd800 && n <= 0xdfff)
        ? String.fromCodePoint(n)
        : original;
    }
  ).trim();
}

function channelParams(handle: Handle): Record<string, string> {
  for (const candidate of [handle.account_id, handle.username]) {
    let v = String(candidate || '').trim();
    if (!v) continue;

    if (/^https?:\/\//i.test(v)) {
      try {
        const u = new URL(v);
        if (!['youtube.com', 'www.youtube.com', 'm.youtube.com']
          .includes(u.hostname.toLowerCase())) continue;
        const path = u.pathname.split('/').filter(Boolean);
        if (path[0] === 'channel') v = path[1] || '';
        else if (path[0]?.startsWith('@')) v = decodeURIComponent(path[0]);
        else continue;
      } catch { continue; }
    }

    if (CHANNEL_ID.test(v)) return { id: v };
    if (!v.startsWith('@')) v = '@' + v;
    if (HANDLE.test(v)) return { forHandle: v };
  }
  throw new Error('Enter a YouTube UC channel ID or @handle');
}

function topicQuery(t: Compiled[number]): string {
  const terms = [...new Set(t.terms.map(x =>
    x.replace(/[|]/g, ' ').replace(/-/g, ' ').trim()
  ).filter(x => x.length >= 2))];
  return terms.slice(0, 4).map(x => x.slice(0, 45)).join('|');
}

function videoFrom(item: any, cutoff: number, fallback = ''): Video | null {
  const sn = item?.snippet || {};
  const id = String(item?.id?.videoId
    || item?.contentDetails?.videoId
    || sn?.resourceId?.videoId || '');
  const published = Date.parse(
    item?.contentDetails ? (item.contentDetails.videoPublishedAt || '') : (sn?.publishedAt || '')
  );
  const title = decodeText(sn.title).slice(0, 500);
  if (!VIDEO_ID.test(id) || !title ||
      !Number.isFinite(published) || published < cutoff ||
      published > Date.now() + 300000 ||
      ['private video', 'deleted video'].includes(title.toLowerCase())) {
    return null;
  }
  return {
    videoId: id,
    title,
    body: decodeText(sn.description).slice(0, 3000),
    source: decodeText(
      sn.videoOwnerChannelTitle || sn.channelTitle || fallback || 'YouTube'
    ).slice(0, 200) || 'YouTube',
    url: 'https://www.youtube.com/watch?v=' + id,
    platform: 'YouTube',
    published_at: new Date(published).toISOString(),
    sentiment: 'unclassified'
  };
}

function urlVariants(id: string): string[] {
  return [
    'https://www.youtube.com/watch?v=' + id,
    'https://www.youtube.com/shorts/' + id,
    'https://youtube.com/watch?v=' + id,
    'https://youtube.com/shorts/' + id,
    'https://m.youtube.com/watch?v=' + id,
    'https://m.youtube.com/shorts/' + id,
    'https://youtu.be/' + id
  ];
}

async function youtubeGet(
  c: Context,
  endpoint: 'search' | 'channels' | 'playlistItems' | 'videos',
  params: Record<string, string>
): Promise<any[]> {
  checkTime(c, 2800);
  const { data, error } = await c.s.rpc('reserve_youtube_api_call_v1', {
    p_lease_id: c.lease,
    p_kind: endpoint === 'search' ? 'search' : 'other'
  });
  if (error) throw new Error('Quota reservation failed: ' + error.message);
  if (!data?.allowed) {
    throw new QuotaStop('Request blocked: ' + String(data?.reason || 'quota'));
  }

  c.result.requests++;
  checkTime(c, 2200);
  const url = new URL(API + endpoint);
  for (const [name, value] of Object.entries(params)) {
    url.searchParams.set(name, value);
  }

  let response: Response;
  try {
    response = await fetch(url.toString(), {
      headers: {
        'x-goog-api-key': c.key,
        Accept: 'application/json'
      },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(
        Math.min(6000, Math.max(1000, c.deadline - Date.now() - 1200))
      )
    });
  } catch {
    throw new Error('YouTube network request failed or timed out');
  }

  const body: any = await response.json().catch(() => null);
  if (!response.ok || body?.error) {
    const raw = String(body?.error?.errors?.[0]?.reason || '');
    const reason = /^[a-zA-Z0-9_]{1,60}$/.test(raw) ? raw : '';
    const message = 'YouTube HTTP ' + response.status +
      (reason ? ' (' + reason + ')' : '');
    if (response.status === 429 ||
        /quota|dailyLimit|rateLimit/i.test(reason)) {
      throw new QuotaStop(message);
    }
    throw new Error(message);
  }
  if (!Array.isArray(body?.items)) {
    throw new Error('Invalid YouTube API response');
  }
  return body.items;
}

async function saveRelevant(
  c: Context,
  compiled: Compiled,
  items: any[],
  cutoff: number,
  fallback = ''
) {
  c.result.examined += items.length;
  const candidates = new Map<string, Video>();
  for (const item of items) {
    const video = videoFrom(item, cutoff, fallback);
    if (video && matchTopics(
      compiled, video.title + ' ' + video.body
    ).length) candidates.set(video.videoId, video);
  }
  c.result.relevant += candidates.size;

  const videos = [...candidates.values()];
  for (let i = 0; i < videos.length; i += 8) {
    checkTime(c, 1800);
    const batch = videos.slice(i, i + 8);
    const variants = batch.flatMap(v => urlVariants(v.videoId));

    const { data: existing, error: existingError } = await c.s
      .from('news_items')
      .select('id,url,title,body,platform,news_topic_matches(topic_id)')
      .in('url', variants);
    if (existingError) {
      throw new Error('Duplicate lookup failed: ' + existingError.message);
    }

    const known = new Map<string, any>(
      (existing || []).map((n: any) => [n.url, n])
    );
    const fresh: Omit<Video, 'videoId'>[] = [];
    const repair = new Map<string, any>();

    for (const v of batch) {
      const duplicates = urlVariants(v.videoId)
        .map(url => known.get(url)).filter(Boolean);
      if (duplicates.length) {
        c.result.duplicates++;
        // Repair a prior interrupted classification, but do not overwrite
        // an existing article's topic tags or change its source platform.
        for (const old of duplicates) {
          if (old.platform === 'YouTube' &&
              Array.isArray(old.news_topic_matches) &&
              !old.news_topic_matches.length) {
            repair.set(old.id, old);
          }
        }
      } else {
        const { videoId, ...row } = v;
        fresh.push(row);
      }
    }

    if (fresh.length) {
      const { data: inserted, error } = await c.s.from('news_items')
        .upsert(fresh, { onConflict: 'url', ignoreDuplicates: true })
        .select('id,title,body,url');
      if (error) throw new Error('YouTube article save failed: ' + error.message);
      c.result.inserted += (inserted || []).length;
      c.result.duplicates += fresh.length - (inserted || []).length;
      for (const n of inserted || []) repair.set(n.id, n);
    }

    const work = [...repair.values()].map(n => ({
      news_id: n.id,
      title: n.title,
      body: n.body,
      matches: matchTopics(compiled, n.title + ' ' + (n.body || ''))
    })).filter(n => n.matches.length);

    for (let j = 0; j < work.length; j += 50) {
      const group = work.slice(j, j + 50);
      const { error } = await c.s.rpc(
        'replace_news_topic_matches_batch_v1', { p_items: group }
      );
      if (error) {
        throw new Error('Articles saved; topic matching failed: ' + error.message);
      }
      c.result.classified += group.length;
    }
  }
}


async function refreshDueMetadata(c: Context, compiled: Compiled) {
  checkTime(c, 3000);
  const cutoff = new Date(Date.now() - 25 * DAY).toISOString();
  const retryBefore = new Date(Date.now() - 6 * 60 * 60000).toISOString();
  const { data: due, error } = await c.s
    .from('socialpulse_youtube_imports_v1')
    .select('news_id,video_id')
    .lte('refreshed_at', cutoff)
    .or('last_attempt_at.is.null,last_attempt_at.lt.' + retryBefore)
    .order('refreshed_at').limit(50);
  if (error) throw new Error('Cannot read due YouTube metadata: ' + error.message);
  if (!due?.length) return;

  let items: any[];
  try {
    items = await youtubeGet(c, 'videos', {
      part: 'snippet,status',
      id: due.map((r: any) => r.video_id).join(',')
    });
  } catch (e) {
    if (!(e instanceof QuotaStop) && !(e instanceof BudgetStop)) {
      await c.s.from('socialpulse_youtube_imports_v1')
        .update({ last_attempt_at: new Date().toISOString(), last_error: safeMessage(e) })
        .in('news_id', due.map((r: any) => r.news_id));
    }
    throw e;
  }

  const byId = new Map<string, any>(items.map((item: any) => [String(item.id), item]));
  const payload = due.map((r: any) => {
    const item = byId.get(r.video_id);
    const privacy = item?.status?.privacyStatus;
    if (!item || privacy === 'private' || privacy === 'unlisted') {
      return { news_id: r.news_id, video_id: r.video_id, available: false };
    }
    const sn = item.snippet;
    const title = decodeText(sn?.title).slice(0, 500);
    const body = decodeText(sn?.description).slice(0, 3000);
    const source = decodeText(sn?.channelTitle).slice(0, 200);
    const published = Date.parse(sn?.publishedAt || '');
    if (!title || !source || !Number.isFinite(published)) {
      throw new Error('Incomplete refreshed metadata; will retry');
    }
    return {
      news_id: r.news_id,
      video_id: r.video_id,
      available: true,
      title, body, source,
      published_at: new Date(published).toISOString(),
      matches: matchTopics(compiled, title + ' ' + body)
    };
  });
  const { data, error: applyError } = await c.s.rpc('apply_youtube_refresh_v1', {
    p_items: payload
  });
  if (applyError) throw new Error('Cannot apply refreshed metadata: ' + applyError.message);
  c.result.refreshed += Number(data?.refreshed || 0);
  c.result.redacted += Number(data?.redacted || 0);
}

export async function syncYoutube(s: any, opts: Options = {}): Promise<Result> {
  const result: Result = {
    ok: true, status: 'idle',
    requests: 0, examined: 0, relevant: 0, inserted: 0,
    duplicates: 0, classified: 0, refreshed: 0, redacted: 0, errors: []
  };
  const lease = randomUUID();
  const started = Date.now();
  const deadline = started + Math.min(30000, Math.max(5000, opts.budgetMs ?? 22000));
  let claimed = false, topicCursor = 0, handleCursor = 0;

  try {
    const { data: readiness, error: readinessError } = await s
      .from('socialpulse_youtube_state_v1').select('retention_enabled')
      .eq('id', 1).maybeSingle();
    if (readinessError || readiness?.retention_enabled !== true) {
      result.ok = false;
      result.status = 'retention_not_ready';
      result.errors.push('Complete the YouTube metadata retention setup first');
      return result;
    }

    const { data: claim, error: claimError } = await s.rpc(
      'claim_youtube_sync_v1',
      { p_lease_id: lease, p_force: !!opts.force }
    );
    if (claimError) throw new Error('Cannot start YouTube sync: ' + claimError.message);
    if (claim?.status !== 'claimed') {
      result.status = String(claim?.status || 'not_claimed');
      return result;
    }

    claimed = true;
    topicCursor = Number(claim.topic_cursor) || 0;
    handleCursor = Number(claim.handle_cursor) || 0;
    result.status = 'running';

    const { data: config, error: configError } = await s
      .from('provider_configs')
      .select('enabled,secret_blob,sync_minutes')
      .eq('provider', PROVIDER).maybeSingle();
    if (configError) throw new Error('Cannot read YouTube configuration');
    if (!config?.enabled || !config.secret_blob) {
      result.status = 'disabled_or_missing_key';
      return result;
    }

    let key: string;
    try {
      const credentials: any = decrypt(config.secret_blob);
      key = String(credentials?.key || '').trim();
    } catch {
      throw new Error('YouTube key cannot be decrypted');
    }
    if (!key) throw new Error('YouTube API key is missing');

    // Manual channel selection is restricted to an existing active YouTube
    // handle. Validate before any provider request, including maintenance.
    let selected: Handle | null = null;
    if (opts.handleId !== undefined) {
      const { data, error } = await s.from('social_handles')
        .select('id,name,username,account_id,last_sync')
        .eq('id', opts.handleId).eq('active', true)
        .ilike('platform', 'youtube').maybeSingle();
      if (error) throw new Error('Cannot find selected YouTube handle: ' + error.message);
      if (!data) {
        result.ok = false;
        result.status = 'handle_unavailable';
        result.errors.push('Select an active YouTube handle in Handle Manager.');
        return result;
      }
      selected = data as Handle;
      result.handle = selected.name || selected.username || selected.account_id || 'YouTube';
    }
    const c: Context = { s, lease, key, deadline, result };
    const cutoff = started - DAY;
    const { data: rows, error: topicsError } = await s.from('topics')
      .select('id,name_hi,topic_keywords(keyword,is_excluded)')
      .eq('is_active', true).order('position').order('id');
    if (topicsError) throw new Error('Cannot load topics: ' + topicsError.message);
    const topics = (rows || []) as Topic[];
    const compiled = compileTopics(topics);

    // Refresh API-imported metadata before collecting more. Database Cron
    // separately erases stale API metadata even if this worker is disabled.
    try {
      await refreshDueMetadata(c, compiled);
    } catch (e) {
      if (e instanceof QuotaStop || e instanceof BudgetStop) throw e;
      const message = safeMessage(e);
      result.errors.push(message);
      await logError(s, message);
    }

    if (!compiled.some(t => t.terms.length)) {
      result.status = 'no_active_topics';
      return result;
    }

    if (!selected && claim.search_due && compiled.length) {
      const ix = topicCursor % compiled.length;
      const topic = compiled[ix];
      const query = topicQuery(topic);
      result.topic = topics.find(t => t.id === topic.id)?.name_hi || topic.id;
      topicCursor = (ix + 1) % compiled.length;

      if (query) {
        try {
          const items = await youtubeGet(c, 'search', {
            part: 'snippet',
            type: 'video',
            q: query,
            maxResults: '25',
            order: 'date',
            regionCode: 'IN',
            relevanceLanguage: 'hi',
            publishedAfter: new Date(cutoff).toISOString()
          });
          await saveRelevant(c, compiled, items, cutoff);
        } catch (e) {
          if (e instanceof QuotaStop || e instanceof BudgetStop) {
            topicCursor = ix;
            throw e;
          }
          const message = safeMessage(e);
          result.errors.push(message);
          await logError(s, message);
        }
      }
    }

    checkTime(c, 5500);
    const interval = Math.max(10, Number(config.sync_minutes) || 60) * 60000;
    let h = selected;
    if (!h) {
      const {data:due,error:handleError}=await s.rpc('pick_youtube_handle_v1',{
        p_force:!!opts.force,p_interval_ms:Math.floor(interval)
      });
      if(handleError)throw new Error('Cannot load YouTube handles: '+handleError.message);
      h=due as Handle|null;
    }
    if(h){
      result.handle = h.name || h.username || h.account_id || 'YouTube';
      try {
        checkTime(c, 5500);
        // Record the attempt before any provider call so failed accounts rotate too.
        const {error:attemptError}=await s.from('socialpulse_youtube_handle_attempt_v1')
          .upsert({handle_id:h.id,attempted_at:new Date().toISOString()},{onConflict:'handle_id'});
        if(attemptError)throw new Error('Cannot record handle attempt: '+attemptError.message);
        const channels = await youtubeGet(c, 'channels', {
          part: 'snippet,contentDetails',
          ...channelParams(h),
          maxResults: '1'
        });
        const channel = channels[0];
        const playlist = String(
          channel?.contentDetails?.relatedPlaylists?.uploads || ''
        );
        if (!playlist) throw new Error('Public uploads playlist not found');
        const items = await youtubeGet(c, 'playlistItems', {
          part: 'snippet,contentDetails',
          playlistId: playlist,
          maxResults: '50'
        });
        await saveRelevant(
          c, compiled, items, cutoff,
          channel?.snippet?.title || h.name || ''
        );
        const { error } = await s.from('social_handles')
          .update({ last_sync: new Date().toISOString(), last_error: null })
          .eq('id', h.id);
        if (error) throw new Error('Handle status update failed: ' + error.message);
      } catch (e) {
        if (e instanceof QuotaStop || e instanceof BudgetStop) {
          throw e;
        }
        const message = safeMessage(e);
        result.errors.push(message);
        await s.from('social_handles')
          .update({ last_error: message }).eq('id', h.id);
        await logError(s, message);
      }
      // One due handle per invocation to keep the worker bounded.
    }

    result.status = result.errors.length ? 'partial' : 'complete';
    result.ok = !result.errors.length;
  } catch (e) {
    if (e instanceof QuotaStop || e instanceof BudgetStop) {
      result.status = e instanceof QuotaStop ? 'quota_limited' : 'time_budget';
      result.ok = result.errors.length === 0;
      result.errors.push(safeMessage(e));
      if (e instanceof QuotaStop) await logError(s, safeMessage(e));
    } else {
      result.ok = false;
      result.status = 'error';
      const message = safeMessage(e);
      result.errors.push(message);
      await logError(s, message);
    }
  } finally {
    if (claimed) {
      try {
        const { error } = await s.from('socialpulse_youtube_state_v1')
          .update({
            lease_id: null,
            lease_until: null,
            last_completed_at: new Date().toISOString(),
            topic_cursor: topicCursor,
            handle_cursor: handleCursor
          })
          .eq('id', 1).eq('lease_id', lease);
        if (error) throw new Error('Lease release failed: ' + error.message);
      } catch (e) {
        result.ok = false;
        result.errors.push(safeMessage(e));
      }
    }
  }
  return result;
}
