// Public-page-only URL normalization and bounded Apify requests. No Facebook credentials.
export const POST_LIMIT = 5;
export const RUN_CAP_CENTS = 10;
export const WINDOW_CAP_CENTS = 450;
export const ACTOR_ID = 'KoJrdxJCTtpon81KY';

const hosts = new Set(['facebook.com','www.facebook.com','m.facebook.com']);
const reserved = new Set(['groups','events','marketplace','reel','reels','watch','videos','posts','photo','photos','stories','share','login','help','settings','profile.php','story.php','permalink.php','pages','people','search','gaming','ads','business','notifications','messages']);

export function pageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 500) return null;
  let value = raw.trim();
  if (!/^https?:\/\//i.test(value)) {
    if (/^(?:www\.|m\.)?facebook\.com\//i.test(value)) value = 'https://' + value;
    else value = 'https://www.facebook.com/' + value.replace(/^@/,'');
  }
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || !hosts.has(u.hostname.toLowerCase()) || u.username || u.password || u.port || u.hash) return null;
    const path = u.pathname.replace(/\/$/,'').slice(1);
    if (!/^[A-Za-z0-9.]{1,100}$/.test(path) || reserved.has(path.toLowerCase()) || !/[A-Za-z0-9]/.test(path)) return null;
    // Accept harmless tracking on a Page URL but never pass it through to the Actor.
    for (const key of u.searchParams.keys()) if (!['fbclid','mibextid','ref','refsrc'].includes(key)) return null;
    return 'https://www.facebook.com/' + path.toLowerCase();
  } catch { return null; }
}

export function handlePage(handle: {username?: string|null; account_id?: string|null}) {
  return pageUrl(handle.username || handle.account_id);
}

export function postLink(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || !hosts.has(u.hostname.toLowerCase()) || u.username || u.password || u.port) return null;
    const path = u.pathname.replace(/\/$/,'');
    const prefix = 'https://www.facebook.com';
    if (/^\/[A-Za-z0-9.]+\/(?:posts|videos)\/[A-Za-z0-9_-]+$/.test(path) || /^\/reel\/\d+$/.test(path)) return prefix + path;
    if (path === '/watch' && /^\d+$/.test(u.searchParams.get('v') || '')) return prefix + '/watch?v=' + u.searchParams.get('v');
    if (['/story.php','/permalink.php'].includes(path)) {
      const post = u.searchParams.get('story_fbid') || '', id = u.searchParams.get('id') || '';
      if (/^[A-Za-z0-9_-]+$/.test(post) && /^\d+$/.test(id)) return prefix + '/story.php?story_fbid=' + post + '&id=' + id;
    }
  } catch {}
  return null;
}

export function normalizePost(item: any, sourcePage: string, now = Date.now()) {
  if (!item || pageUrl(item.inputUrl) !== sourcePage) return null;
  const postId = typeof item.postId === 'string' ? item.postId : '';
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(postId)) return null;
  const url = postLink(item.url);
  const date = typeof item.time === 'string' ? Date.parse(item.time) :
    typeof item.timestamp === 'number' ? item.timestamp * 1000 : NaN;
  if (!url || !Number.isFinite(date) || date < now - 86400000 || date > now + 300000) return null;
  const body = typeof item.text === 'string' ? item.text.replace(/\u0000/g,'').trim().slice(0,4000) : '';
  if (!body) return null;
  const title = (body.split(/\r?\n/).find((line: string) => line.trim()) || body).trim().slice(0,180);
  return { postId, url, title, body, published_at: new Date(date).toISOString() };
}

export function startRequest(sourcePage: string) {
  if (pageUrl(sourcePage) !== sourcePage) throw new Error('Invalid Facebook Page URL');
  return {
    path: '/v2/acts/' + ACTOR_ID + '/runs?timeout=120&maxTotalChargeUsd=0.10&restartOnError=false&waitForFinish=0',
    body: { startUrls: [{url: sourcePage}], resultsLimit: POST_LIMIT, captionText: false }
  };
}

export const runIdValid = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9]{10,64}$/.test(id);
