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
