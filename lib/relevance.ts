import type { Compiled } from '@/lib/classify';
import { classifySentiment } from '@/lib/sentiment';

// Transparent relevance score, 0-100. Components that have no real data are NOT invented: source quality (10) and independent
// cross-source coverage (5) are unavailable in this deployment, so the score is normalised over the three available components.
export const WEIGHTS = { keyword: 40, context: 25, freshness: 20 };          // available: 85 of the suggested 100
export const UNAVAILABLE = ['source_quality', 'cross_source_coverage'];
export const THRESHOLDS = { high: 80, medium: 60, low: 40 };                   // below 40 = 'general'
export const MIN_STORED = THRESHOLDS.low;                                      // matches below this are not stored as subject matches
export type Priority = 'high' | 'medium' | 'low' | 'general';
export const priorityOf = (score: number): Priority => (score >= THRESHOLDS.high ? 'high' : score >= THRESHOLDS.medium ? 'medium' : score >= THRESHOLDS.low ? 'low' : 'general');

const isAscii = (t: string) => [...t].every((c) => c.charCodeAt(0) < 128);
const alnum = (c: string) => (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9');
// ASCII terms need word boundaries ("rss" must not match "pressure"; "nep" must not match "nepal"). Devanagari has no reliable boundary: substring.
export function hasTerm(hay: string, term: string): boolean {
  let i = hay.indexOf(term);
  if (i < 0) return false;
  if (!isAscii(term)) return true;
  while (i >= 0) {
    const before = i === 0 ? '' : hay[i - 1], after = hay[i + term.length] ?? '';
    if (!(before && alnum(before)) && !(after && alnum(after))) return true;
    i = hay.indexOf(term, i + 1);
  }
  return false;
}
export const freshness = (ageHours: number) => (ageHours <= 6 ? 1 : ageHours >= 72 ? 0 : 1 - (ageHours - 6) / 66);

const N = (x: string) => x.normalize('NFC').toLowerCase();

export function scoreArticle(compiled: Compiled[], a: { title: string; body: string; published_at: string }, now: number) {
  const T = N(a.title), B = N(a.body || ''), age = Math.max(0, (now - Date.parse(a.published_at)) / 36e5), F = freshness(Number.isFinite(age) ? age : 72);
  const all: { topic_id: string; score: number; matched_terms: string[]; is_primary: boolean; relevance_score: number; priority: Priority; evidence: any; method: 'keyword' }[] = [];
  for (const c of compiled) {
    if (c.excluded.some((x) => hasTerm(T, x) || hasTerm(B, x))) continue;
    const ev: { term: string; w: number; in: 'title' | 'body' }[] = [];
    for (const { t, w } of c.wterms) { if (hasTerm(T, t)) ev.push({ term: t, w, in: 'title' }); else if (hasTerm(B, t)) ev.push({ term: t, w, in: 'body' }); }
    if (!ev.length) continue;
    const K = Math.min(1, ev.reduce((s, e) => s + e.w * (e.in === 'title' ? 1 : 0.6), 0) / 1.5);
    const C = Math.min(1, (ev.length >= 2 ? 0.5 : 0) + (ev.some((e) => e.in === 'title') ? 0.3 : 0) + (ev.some((e) => e.term.includes(' ')) ? 0.2 : 0));
    const score = Math.round((100 * (WEIGHTS.keyword * K + WEIGHTS.context * C + WEIGHTS.freshness * F)) / (WEIGHTS.keyword + WEIGHTS.context + WEIGHTS.freshness));
    all.push({ topic_id: c.id, score: ev.length, matched_terms: ev.map((e) => e.term), is_primary: false, relevance_score: score, priority: priorityOf(score), evidence: { components: { keyword: +K.toFixed(2), context: +C.toFixed(2), freshness: +F.toFixed(2) }, unavailable: UNAVAILABLE, terms: ev }, method: 'keyword' });
  }
  all.sort((x, y) => y.relevance_score - x.relevance_score);
  const matches = all.filter((m) => m.relevance_score >= MIN_STORED);
  if (matches[0]) matches[0].is_primary = true;
  const best = all[0]?.relevance_score ?? 0;
  return { matches, relevance: best, priority: priorityOf(best), sentiment: classifySentiment(a.title, a.body || '') };
}
