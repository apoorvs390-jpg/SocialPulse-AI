// Read-only connection tests. Endpoints are taken from providers' public docs and have NOT been verified against live accounts.
export function buildTest(p: string, s: any, row: any): { url: string; headers?: Record<string, string> } | null {
  const k = s.key || '', t = s.token || '', b = String(row.base_url || '').replace(/\/+$/, '');
  const bearer = { Authorization: 'Bearer ' + k }, e = encodeURIComponent;
  switch (p) {
    case 'gemini': return { url: 'https://generativelanguage.googleapis.com/v1beta/models', headers: { 'x-goog-api-key': k } };
    case 'groq': return { url: 'https://api.groq.com/openai/v1/models', headers: bearer };
    case 'openrouter': return { url: 'https://openrouter.ai/api/v1/auth/key', headers: bearer };
    case 'cerebras': return { url: 'https://api.cerebras.ai/v1/models', headers: bearer };
    case 'mistral': return { url: 'https://api.mistral.ai/v1/models', headers: bearer };
    case 'huggingface': return { url: 'https://huggingface.co/api/whoami-v2', headers: bearer };
    case 'ollama': return b ? { url: b + '/api/tags', headers: k ? bearer : {} } : null;
    case 'newsapi': return { url: 'https://newsapi.org/v2/top-headlines?country=in&pageSize=1', headers: { 'X-Api-Key': k } };
    case 'newsdata': return { url: 'https://newsdata.io/api/1/latest?country=in&apikey=' + e(k) };
    case 'gnews': return { url: 'https://gnews.io/api/v4/top-headlines?country=in&max=1&apikey=' + e(k) };
    case 'thenewsapi': return { url: 'https://api.thenewsapi.com/v1/news/top?locale=in&limit=1&api_token=' + e(k) };
    case 'meta_graph': return { url: (b || 'https://graph.facebook.com/v21.0') + '/me?access_token=' + e(t || k) };
    case 'x_official': return { url: 'https://api.x.com/2/users/by/username/X', headers: { Authorization: 'Bearer ' + (t || k) } };
    case 'youtube_api': return { url: 'https://www.googleapis.com/youtube/v3/videoCategories?part=snippet&regionCode=IN&key=' + e(k) };
    default: return null;
  }
}


export type ApifyIdentityResult = {
  status: 'connected' | 'failed' | 'rate_limited';
  error: string | null;
};

// Accept a single opaque token, never a full URL, header, or value with whitespace/control characters.
export function validApifyToken(token: unknown): token is string {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{10,512}$/.test(token);
}

// Authenticated identity endpoint explicitly supports limited-permission Apify tokens.
// This verifies the token only, not Actor run permissions, billing, or collection authorization.
// https://docs.apify.com/api/v2/users-me-identity-get
export async function testApifyIdentity(
  token: unknown,
  request: typeof fetch = fetch
): Promise<ApifyIdentityResult> {
  const failed = (error: string): ApifyIdentityResult => ({ status: 'failed', error });
  if (!validApifyToken(token)) return failed('Enter a valid Apify API token.');
  try {
    const response = await request('https://api.apify.com/v2/users/me/identity', {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(8000)
    });
    // Never return or log the remote body, account identifier, token, or raw exception.
    if (response.status === 429) return { status: 'rate_limited', error: 'Apify rate limit reached. Try again later.' };
    if (response.status === 401 || response.status === 403) return failed('Apify rejected the token (HTTP ' + response.status + '). Check that it is valid and has not expired.');
    if (!response.ok) return failed('Apify returned HTTP ' + response.status + '.');
    const body = await response.json();
    if (typeof body?.data?.id !== 'string' || !body.data.id.trim()) return failed('Apify returned an unexpected identity response.');
    return { status: 'connected', error: null };
  } catch {
    return failed('Apify connection failed or timed out. Try again.');
  }
}
