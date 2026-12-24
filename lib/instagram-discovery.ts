// Read-only Instagram Business Discovery connection check. Never send the
// credential to a configurable host or return raw provider data/errors.
export const INSTAGRAM_PROVIDER = 'instagram_discovery';
export const INSTAGRAM_GRAPH_VERSION = 'v27.0';
export const INSTAGRAM_TEST_USERNAME = 'bluebottle'; // Meta's documented sample account.

export function validInstagramToken(token: unknown): token is string {
  return typeof token === 'string' && /^[A-Za-z0-9._~-]{20,2048}$/.test(token);
}

export function validInstagramId(id: unknown): id is string {
  // Keep Meta's numeric IDs as strings; they may exceed JS safe integers.
  return typeof id === 'string' && /^[1-9][0-9]{5,29}$/.test(id);
}

export type InstagramTestResult = {
  status: 'connected' | 'failed' | 'rate_limited';
  error: string | null;
};

export async function testInstagramDiscovery(
  accountId: unknown,
  token: unknown,
  request: typeof fetch = fetch
): Promise<InstagramTestResult> {
  const fail = (error: string): InstagramTestResult => ({ status: 'failed', error });
  if (!validInstagramId(accountId)) return fail('Enter your Instagram professional account ID.');
  if (!validInstagramToken(token)) return fail('Enter a valid Meta user access token.');
  const url = new URL('https://graph.facebook.com/' + INSTAGRAM_GRAPH_VERSION + '/' + accountId);
  url.searchParams.set('fields', 'business_discovery.username(' + INSTAGRAM_TEST_USERNAME + '){id,username,media_count}');
  try {
    const response = await request(url.toString(), {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(8000)
    });
    const body = await response.json().catch(() => null);
    const code = body?.error?.code;
    if (response.status === 429 || [4, 17, 32, 613, 80002].includes(code)) {
      return { status: 'rate_limited', error: 'Meta rate limit reached. Try again later.' };
    }
    if (code === 190 || response.status === 401) {
      return fail('Meta rejected the user token or it expired. Renew it in Meta and save it again.');
    }
    if ([10, 200].includes(code) || response.status === 403) {
      return fail('Meta denied access. Check Instagram account ID, app access, and Business Discovery permissions.');
    }
    if (!response.ok || body?.error) {
      const safeCode = Number.isInteger(code) && code >= 0 && code <= 999999 ? ' (Meta code ' + code + ')' : '';
      return fail('Meta Business Discovery failed: HTTP ' + response.status + safeCode + '.');
    }
    const discovered = body?.business_discovery;
    if (body?.id !== accountId || !validInstagramId(discovered?.id) ||
        discovered.username !== INSTAGRAM_TEST_USERNAME ||
        !Number.isInteger(discovered.media_count) || discovered.media_count < 0) {
      return fail('Meta did not return the expected Business Discovery response.');
    }
    return { status: 'connected', error: null };
  } catch {
    // Raw exceptions can contain credentials or URLs; never expose them.
    return fail('Meta connection failed or timed out. Try again.');
  }
}
