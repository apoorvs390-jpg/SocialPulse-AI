import { XMLParser } from 'fast-xml-parser';
import { cleanText, decodeEntities } from '@/lib/entities';

// processEntities:false => the parser never expands entities, so its entity-expansion limit ("1020 > 1000" on escaped-HTML feeds such as The Guardian)
// cannot trigger and no DTD-defined entity can ever be expanded. Entities are decoded afterwards by lib/entities.ts from a fixed table.
const xp = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', processEntities: false });
export type FeedItem = { title: string; link: string; date: Date | null; body: string; source?: string };
export const MAX_ITEMS = 100;      // newest items read per feed per run
export const MAX_UNDATED = 20;     // items without a usable date: only the newest few, so a dateless feed cannot flood the table

const txt = (v: any): string => (v == null ? '' : Array.isArray(v) ? txt(v[0]) : typeof v === 'object' ? String(v['#text'] ?? '') : String(v));

// Atom entries often carry several <link> elements (rel="self", "alternate", "enclosure"); RSS has one text node.
function pickLink(l: any): string {
  if (l == null) return '';
  if (typeof l === 'string') return l;
  if (Array.isArray(l)) {
    const best = l.find((x) => x && typeof x === 'object' && x['@_href'] && (!x['@_rel'] || x['@_rel'] === 'alternate')) ?? l.find((x) => typeof x === 'string') ?? l.find((x) => x && x['@_href']);
    return pickLink(best);
  }
  return l['@_href'] || String(l['#text'] ?? '');
}

// RSS 2.0, Atom 1.0 and RSS 1.0 (RDF). Pure function: no network.
export function parseFeed(xml: string): FeedItem[] {
  if (/<!ENTITY/i.test(xml)) throw new Error('Feed rejected: XML entity declarations are not allowed');
  const j = xp.parse(xml);
  const raw = j?.rss?.channel?.item ?? j?.feed?.entry ?? j?.['rdf:RDF']?.item ?? [];
  return (Array.isArray(raw) ? raw : [raw]).filter(Boolean).map((it: any) => {
    const d = txt(it.pubDate ?? it.published ?? it.updated ?? it['dc:date']).trim();
    const t = d ? new Date(d) : null;
    const guid = txt(it.guid);
    const source = cleanText(txt(it.source), 200) || undefined;
    let title = cleanText(txt(it.title), 1000);
    if (source && title.endsWith(' - ' + source)) title = title.slice(0, -(source.length + 3));   // Google News appends the publisher
    return {
      title,
      link: decodeEntities((pickLink(it.link) || (guid.startsWith('http') ? guid : '')).trim()),
      date: t && !isNaN(t.getTime()) ? t : null,
      body: cleanText(txt(it.description ?? it['content:encoded'] ?? it.summary ?? it.content)),
      source,
    };
  });
}

export function canonUrl(u: string) {
  try { const x = new URL(u); if (!/^https?:$/.test(x.protocol)) return ''; [...x.searchParams.keys()].forEach((k) => { if (k.startsWith('utm_')) x.searchParams.delete(k); }); x.hash = ''; return x.toString(); } catch { return ''; }
}

// Freshness + validity + in-feed de-duplication. cutoff = epoch ms; older dated items are "stale".
export function filterItems(items: FeedItem[], cutoff: number, now: number) {
  const rows: { title: string; body: string; url: string; published_at: string; source?: string }[] = [], seen = new Set<string>();
  let stale = 0, invalid = 0, duplicates = 0, undated = 0;
  for (const it of items.slice(0, MAX_ITEMS)) {
    const url = canonUrl(it.link);
    if (!url || !it.title) { invalid++; continue; }
    if (seen.has(url)) { duplicates++; continue; }
    seen.add(url);
    if (it.date) { if (it.date.getTime() < cutoff) { stale++; continue; } }
    else if (++undated > MAX_UNDATED) { stale++; continue; }
    const t = it.date && it.date.getTime() <= now + 36e5 ? it.date.getTime() : now;   // clamp future dates
    rows.push({ title: it.title.slice(0, 500), body: it.body.slice(0, 5000), url, published_at: new Date(t).toISOString(), source: it.source?.slice(0, 120) });
  }
  return { rows, stale, invalid, duplicates };
}
