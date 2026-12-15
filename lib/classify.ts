const N = (x: string) => x.normalize('NFC').toLowerCase();

export type Topic = { id: string; name_hi: string; topic_keywords?: { keyword: string; is_excluded: boolean }[] | null };
export type Compiled = { id: string; terms: string[]; excluded: string[] };

// Loaded ONCE per sync run (not once per article).
export async function loadTopics(s: any): Promise<Topic[]> {
  const { data, error } = await s.from('topics').select('id,name_hi,topic_keywords(keyword,is_excluded)').eq('is_active', true);
  if (error) { console.error('[classify] cannot load topics:', error.message); return []; }
  return data || [];
}

export function compileTopics(topics: Topic[]): Compiled[] {
  return topics.map((t) => {
    const kws = t.topic_keywords || [];
    const terms = [...t.name_hi.split('[')[0].split(/[,/()-]+/).map((x) => x.trim()).filter((x) => x.length >= 3), ...kws.filter((k) => !k.is_excluded).map((k) => k.keyword)].map(N).filter((x) => x.length >= 2);
    return { id: t.id, terms, excluded: kws.filter((k) => k.is_excluded).map((k) => N(k.keyword)) };
  });
}

// Pure: same matching rules as before (name terms + keywords, exclusions, highest score = primary).
export function matchTopics(compiled: Compiled[], text: string) {
  const hay = N(text), rows: { topic_id: string; score: number; matched_terms: string[]; is_primary: boolean }[] = [];
  for (const t of compiled) {
    if (t.excluded.some((x) => hay.includes(x))) continue;
    const m = [...new Set(t.terms.filter((x) => hay.includes(x)))];
    if (m.length) rows.push({ topic_id: t.id, score: m.length, matched_terms: m, is_primary: false });
  }
  rows.sort((a, b) => b.score - a.score);
  if (rows[0]) rows[0].is_primary = true;
  return rows;
}

// Single-article helper (kept for callers outside the sync engine).
export async function classifyWith(s: any, newsId: string, text: string) {
  const rows = matchTopics(compileTopics(await loadTopics(s)), text).map((r) => ({ news_id: newsId, ...r }));
  await s.from('news_topic_matches').delete().eq('news_id', newsId);
  if (rows.length) await s.from('news_topic_matches').insert(rows);
}
