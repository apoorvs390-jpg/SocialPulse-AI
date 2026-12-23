// Filter parsing for the monitoring dashboard. Pure; every value is whitelisted or sanitised before it reaches a query.
export const PAGE_SIZE = 25;
export const PRIORITIES = ['high', 'medium', 'low', 'general'], SENTIMENTS = ['positive', 'negative', 'neutral', 'unclassified'], PLATFORMS = ['Manual', 'RSS', 'Facebook', 'Instagram', 'X', 'YouTube'], RANGES = ['today', 'yesterday', '7d', '30d', 'custom'] as const;
export type Filters = { q: string; topic: string; source: string; platform: string; sentiment: string; priority: string; range: (typeof RANGES)[number]; from: string; to: string; sort: 'priority' | 'date'; page: number; general: boolean };
const IST = 5.5 * 36e5, DAY = 864e5;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
const clean = (v: string, n: number) => v.replace(/[,()%*]/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, n);

export function parseFilters(sp: Record<string, string | string[] | undefined>): Filters {
  const pick = (v: string, list: readonly string[]) => (list.includes(v) ? v : '');
  const range = (pick(one(sp.range), RANGES) || '7d') as Filters['range'];
  const page = parseInt(one(sp.page), 10);
  return { q: clean(one(sp.q), 100), topic: /^[0-9a-f-]{36}$/i.test(one(sp.topic)) ? one(sp.topic) : '', source: clean(one(sp.source), 120), platform: pick(one(sp.platform), PLATFORMS), sentiment: pick(one(sp.sentiment), SENTIMENTS), priority: pick(one(sp.priority), PRIORITIES), range, from: one(sp.from).slice(0, 10), to: one(sp.to).slice(0, 10), sort: one(sp.sort) === 'date' ? 'date' : 'priority', page: Number.isFinite(page) ? Math.min(Math.max(page, 1), 10000) : 1, general: one(sp.general) === '1' };
}

// Day boundaries are Asia/Kolkata days. Returns [from, to) as dates.
export function rangeFor(range: Filters['range'], now: number, from?: string, to?: string) {
  const day = (t: number) => Math.floor((t + IST) / DAY) * DAY - IST, d0 = day(now);
  const span = (back: number) => ({ from: new Date(d0 - back * DAY), to: new Date(d0 + DAY) });
  if (range === 'today') return span(0);
  if (range === 'yesterday') return { from: new Date(d0 - DAY), to: new Date(d0) };
  if (range === '30d') return span(29);
  if (range === 'custom' && /^\d{4}-\d{2}-\d{2}$/.test(from || '') && /^\d{4}-\d{2}-\d{2}$/.test(to || '')) {
    const a = Date.parse(from + 'T00:00:00+05:30'), b = Date.parse(to + 'T00:00:00+05:30') + DAY;
    if (!isNaN(a) && !isNaN(b) && b > a && b - a <= 366 * DAY) return { from: new Date(a), to: new Date(b) };
  }
  return span(6);
}
