export type Field = 'key' | 'secret' | 'token' | 'base' | 'header' | 'model';
export type Provider = { id: string; group: string; label: string; fields: Field[]; note?: string };

const P = (id: string, group: string, label: string, fields: Field[], note?: string): Provider => ({ id, group, label, fields, note });

export const APIFY_FACEBOOK_PROVIDER = 'apify_facebook';
export const APIFY_FACEBOOK_ACTOR_ID = 'KoJrdxJCTtpon81KY';

export const PROVIDERS: Provider[] = [
  P('meta_graph', 'Facebook', 'Meta Graph API', ['token', 'base'], 'Access token. Base URL optional (default https://graph.facebook.com/v21.0).'),
  P(APIFY_FACEBOOK_PROVIDER, 'Facebook', 'Apify – Facebook Posts', ['token'], 'Save and verify a scoped Apify API token. Facebook collection is not enabled.'),
  P('instagram_discovery', 'Instagram', 'Instagram Business Discovery', ['token'], 'Official Meta API for eligible professional accounts. Read-only verification and opt-in monitoring via Instagram Sync.'),
  P('x_official', 'Twitter/X', 'Official X API', ['key', 'secret', 'token'], 'Bearer token goes in Access token. Free tier may not allow reads; the test shows the real response.'),
  P('twitterapi_io', 'Twitter/X', 'TwitterAPI.io', ['key']),
  P('weir', 'Twitter/X', 'Weir', ['key'], 'Free-only public organizational news pilot. Test your credit balance, then use X Sync.'),
  P('sorsa', 'Twitter/X', 'Sorsa API', ['key']),
  P('rapidapi', 'Twitter/X', 'RapidAPI', ['key', 'header']),
  P('brightdata', 'Twitter/X', 'Bright Data', ['key']),
  P('scrapecreators', 'Twitter/X', 'ScrapeCreators', ['key']),
  P('youtube_api', 'YouTube', 'YouTube Data API v3', ['key']),
  P('youtube_rss', 'YouTube', 'YouTube RSS', [], 'No key needed. Add channel feed URLs on the RSS Feeds page.'),
  P('gemini', 'AI providers', 'Google Gemini', ['key', 'model']),
  P('groq', 'AI providers', 'Groq', ['key', 'model']),
  P('openrouter', 'AI providers', 'OpenRouter', ['key', 'model']),
  P('cerebras', 'AI providers', 'Cerebras', ['key', 'model']),
  P('mistral', 'AI providers', 'Mistral AI', ['key', 'model']),
  P('huggingface', 'AI providers', 'Hugging Face', ['key', 'model']),
  P('ollama', 'AI providers', 'Ollama', ['base', 'key', 'model'], 'Must be a public https URL the server can reach. localhost and private addresses are blocked.'),
  P('newsapi', 'News providers', 'NewsAPI', ['key']),
  P('newsdata', 'News providers', 'NewsData.io', ['key']),
  P('gnews', 'News providers', 'GNews', ['key']),
  P('mediastack', 'News providers', 'Mediastack', ['key'], 'Free plan is http-only, which this app refuses to send keys over. Testing not implemented.'),
  P('thenewsapi', 'News providers', 'TheNewsAPI', ['key']),
  P('google_news_rss', 'News providers', 'Google News RSS', [], 'No key needed. Add feed URLs on the RSS Feeds page.'),
  P('website_rss', 'News providers', 'Website RSS', [], 'No key needed. Add feed URLs on the RSS Feeds page.'),
];

// Providers with a connection-test adapter (Apify uses the authenticated identity endpoint).
export const TESTABLE = new Set(['meta_graph', APIFY_FACEBOOK_PROVIDER, 'instagram_discovery', 'x_official', 'weir', 'youtube_api', 'gemini', 'groq', 'openrouter', 'cerebras', 'mistral', 'huggingface', 'ollama', 'newsapi', 'newsdata', 'gnews', 'thenewsapi']);
export const RSS_PROVIDERS = new Set(['youtube_rss', 'google_news_rss', 'website_rss']);
