import { NextResponse } from 'next/server';
import { sb } from '@/lib/supabase-server';

const N = (x: string) => x.normalize('NFC').toLowerCase();
const SENT = ['positive', 'negative', 'neutral', 'unclassified'];
const PLAT = ['Manual', 'RSS', 'Facebook', 'Instagram', 'X'];

async function guard() {
  const s = sb();
  const { data: { user } } = await s.auth.getUser();
  if (!user) return { err: NextResponse.json({ error: 'Not signed in' }, { status: 401 }) };
  const { data: p } = await s.from('profiles').select('role').eq('id', user.id).single();
  if (!p || !['admin', 'editor'].includes(p.role)) return { err: NextResponse.json({ error: 'Editor or admin role required' }, { status: 403 }) };
  return { s, user };
}

function clean(b: any) {
  const title = String(b?.title ?? '').trim();
  if (!title || title.length > 500) return { error: 'Headline is required (max 500 chars)' };
  const url = String(b?.url ?? '').trim();
  if (url) { try { if (!['http:', 'https:'].includes(new URL(url).protocol)) throw 0; } catch { return { error: 'URL must be a valid http(s) link' }; } }
  const sentiment = SENT.includes(b?.sentiment) ? b.sentiment : 'unclassified';
  const platform = PLAT.includes(b?.platform) ? b.platform : 'Manual';
  return { v: { title, body: String(b?.body ?? '').slice(0, 20000), source: String(b?.source ?? '').trim().slice(0, 200) || 'Manual', url: url || null, sentiment, platform } };
}

async function classify(s: any, newsId: string, text: string) {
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

export async function POST(req: Request) {
  const g: any = await guard(); if (g.err) return g.err;
  const c: any = clean(await req.json().catch(() => null)); if (c.error) return NextResponse.json({ error: c.error }, { status: 400 });
  const { data, error } = await g.s.from('news_items').insert(c.v).select('id').single();
  if (error) return NextResponse.json({ error: error.code === '23505' ? 'Duplicate URL: already saved' : error.message }, { status: error.code === '23505' ? 409 : 400 });
  await classify(g.s, data.id, `${c.v.title} ${c.v.body}`);
  return NextResponse.json({ id: data.id });
}

export async function PATCH(req: Request) {
  const g: any = await guard(); if (g.err) return g.err;
  const b = await req.json().catch(() => null);
  const c: any = clean(b); if (c.error) return NextResponse.json({ error: c.error }, { status: 400 });
  if (!b?.id) return NextResponse.json({ error: 'id required' }, { status: 400 });
  const { error } = await g.s.from('news_items').update(c.v).eq('id', b.id);
  if (error) return NextResponse.json({ error: error.code === '23505' ? 'Duplicate URL: already saved' : error.message }, { status: 400 });
  await classify(g.s, b.id, `${c.v.title} ${c.v.body}`);
  return NextResponse.json({ id: b.id });
}
