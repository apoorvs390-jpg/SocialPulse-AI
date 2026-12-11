const N = (x: string) => x.normalize('NFC').toLowerCase();

// Keyword classification against topics + topic_keywords (same rules as /api/news).
export async function classifyWith(s: any, newsId: string, text: string) {
  const { data: ts } = await s.from('topics').select('id,name_hi,topic_keywords(keyword,is_excluded)').eq('is_active', true);
  const hay = N(text), rows: any[] = [];
  for (const t of ts || []) {
    const kws = t.topic_keywords || [];
    if (kws.some((k: any) => k.is_excluded && hay.includes(N(k.keyword)))) continue;
    const terms = [...t.name_hi.split('[')[0].split(/[,/()-]+/).map((x: string) => x.trim()).filter((x: string) => x.length >= 3), ...kws.filter((k: any) => !k.is_excluded).map((k: any) => k.keyword)].map(N).filter((x: string) => x.length >= 2);
    const m = [...new Set(terms.filter((x: string) => hay.includes(x)))];
    if (m.length) rows.push({ news_id: newsId, topic_id: t.id, score: m.length, matched_terms: m, is_primary: false });
  }
  rows.sort((a, b) => b.score - a.score);
  if (rows[0]) rows[0].is_primary = true;
  await s.from('news_topic_matches').delete().eq('news_id', newsId);
  if (rows.length) await s.from('news_topic_matches').insert(rows);
}
