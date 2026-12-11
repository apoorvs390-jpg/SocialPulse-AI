import { XMLParser } from 'fast-xml-parser';
import { safeFetch } from '@/lib/ssrf';
import { classifyWith } from '@/lib/classify';

const xp = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });
const txt = (v: any): string => (v == null ? '' : typeof v === 'object' ? String(v['#text'] ?? '') : String(v));

function canon(u: string) {
  try { const x = new URL(u); [...x.searchParams.keys()].forEach((k) => { if (k.startsWith('utm_')) x.searchParams.delete(k); }); x.hash = ''; return x.toString(); } catch { return ''; }
}

// Collects RSS/Atom feeds. First sync of a feed keeps only items from the last 24 hours; later syncs keep items newer than last_sync.
// Hindi summaries and social/API collection are NOT implemented.
export async function syncRss(s: any, force: boolean) {
  const { data: feeds } = await s.from('rss_feeds').select('*').eq('active', true);
  const stat = { feeds: 0, inserted: 0, skipped: 0, errors: 0 }, notes: string[] = [];
  for (const f of feeds || []) {
    const due = !f.last_sync || Date.now() - new Date(f.last_sync).getTime() >= f.interval_minutes * 60000;
    if (!force && !due) continue;
    stat.feeds++;
    try {
      const r = await safeFetch(f.url, { timeout: 10000, max: 2e6 });
      if (r.status !== 200) throw new Error('HTTP ' + r.status);
      const j = xp.parse(r.text), raw = j?.rss?.channel?.item ?? j?.feed?.entry ?? [];
      const items = Array.isArray(raw) ? raw : [raw];
      const cutoff = f.last_sync ? new Date(f.last_sync).getTime() : Date.now() - 864e5;
      for (const it of items.slice(0, 100)) {
        const link = canon(txt(it.link?.['@_href'] ?? it.link)), title = txt(it.title).trim();
        if (!link || !title) { stat.skipped++; continue; }
        const when = new Date(txt(it.pubDate ?? it.published ?? it.updated) || Date.now());
        if (isNaN(when.getTime()) || when.getTime() < cutoff) { stat.skipped++; continue; }
        const body = txt(it.description ?? it.summary ?? it.content).replace(/<[^>]*>/g, ' ').slice(0, 5000);
        const { data: ins, error } = await s.from('news_items').upsert({ title: title.slice(0, 500), body, source: f.name, url: link, platform: 'RSS', published_at: when.toISOString() }, { onConflict: 'url', ignoreDuplicates: true }).select('id');
        if (error) { stat.errors++; notes.push(error.message); continue; }
        if (!ins?.length) { stat.skipped++; continue; }
        stat.inserted++;
        await classifyWith(s, ins[0].id, title + ' ' + body);
      }
      await s.from('rss_feeds').update({ last_sync: new Date().toISOString(), last_error: null }).eq('id', f.id);
    } catch (e: any) {
      stat.errors++;
      await s.from('rss_feeds').update({ last_error: String(e.message).slice(0, 300) }).eq('id', f.id);
      await s.from('api_error_logs').insert({ provider: 'rss:' + f.name, message: String(e.message).slice(0, 300) });
    }
  }
  await s.from('sync_runs').insert({ ...stat, notes: notes.slice(0, 5).join('; ') || null, finished_at: new Date().toISOString() });
  return stat;
}
