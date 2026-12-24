import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { XMLParser } from 'fast-xml-parser';
import { cleanText, decodeEntities } from '../lib/entities';
import { parseFeed } from '../lib/feedparse';
import { compileTopics, Topic } from '../lib/classify';
import { freshness, priorityOf, scoreArticle, UNAVAILABLE, WEIGHTS } from '../lib/relevance';
import { classifySentiment } from '../lib/sentiment';
import { deriveQueries, googleNewsUrl, runSubjectQueries } from '../lib/subjectqueries';
import { backfill } from '../lib/backfill';
import { makeThrottle, nextRetryAt, parseRetryAfter } from '../lib/syncplan';
import { FetchError, statusOf, syncRss } from '../lib/sync';
import { PAGE_SIZE, parseFilters, rangeFor } from '../lib/monfilters';
import { fakeDb } from './helpers/fakedb';

const SQL = readFileSync(new URL('../supabase/migrations/009_monitoring.sql', import.meta.url), 'utf8');
const NOW = Date.parse('2026-12-20T10:00:00Z'), hAgo = (h: number) => new Date(NOW - h * 36e5).toISOString();

// ---- parse the real keyword seed from the migration so the tests exercise exactly what production will get ------------------------
function seed(): Topic[] {
  const names = readFileSync(new URL('../supabase/migrations/002_seed_topics.sql', import.meta.url), 'utf8');
  const nm = new Map<number, string>(); for (const m of names.matchAll(/\((\d+),'((?:[^']|'')*)',true\)/g)) nm.set(+m[1], m[2].replace(/''/g, "'"));
  const rows = [...SQL.matchAll(/^\((\d+),'((?:[^']|'')*)',(?:'((?:[^']|'')*)'|null),(?:'((?:[^']|'')*)'|null)\)/gm)];
  return rows.map((m) => {
    const un = (x?: string) => (x ? x.replace(/''/g, "'").split('|').map((t) => t.trim()).filter(Boolean) : []);
    return { id: 't' + m[1], name_hi: nm.get(+m[1])!, topic_keywords: [...un(m[2]).map((k) => ({ keyword: k, is_excluded: false, kind: 'keyword' })), ...un(m[3]).map((k) => ({ keyword: '#' + k, is_excluded: false, kind: 'hashtag' })), ...un(m[4]).map((k) => ({ keyword: k, is_excluded: true, kind: 'keyword' }))] };
  });
}
const TOPICS = seed(), COMPILED = compileTopics(TOPICS);
const topicsFor = (title: string, body = '', ageH = 1) => scoreArticle(COMPILED, { title, body, published_at: hAgo(ageH) }, NOW).matches.map((m) => +m.topic_id.slice(1));

// ---- Guardian regression / XML security -----------------------------------------------------------------------------------------
const rss = (desc: string, title = 'T') => `<rss><channel><item><title>${title}</title><link>https://e.com/a</link><description>${desc}</description></item></channel></rss>`;
test('REGRESSION: a Guardian-style description with >1000 escaped entities used to throw "Entity expansion limit exceeded: 1020 > 1000"', () => {
  const xml = rss('&lt;p&gt;'.repeat(170) + '&lt;a href=&quot;x&quot;&gt;y&lt;/a&gt;'.repeat(170));
  assert.throws(() => new XMLParser({ ignoreAttributes: false }).parse(xml), /Entity expansion limit exceeded/);   // the old configuration
  const [it] = parseFeed(xml);                                                                                       // the new one
  assert.equal(it.body, Array(170).fill('y').join(' '));
});
test('XML security: entity declarations are rejected, nothing from a DTD is ever expanded', () => {
  assert.throws(() => parseFeed('<!DOCTYPE r [<!ENTITY a "boom">]><rss><channel><item><title>&a;</title></item></channel></rss>'), /entity declarations/);
  assert.equal(parseFeed(rss('x', '&a;'))[0].title, '&a;');   // unknown entity stays literal text
});
test('entity decoding is bounded to a fixed table and valid code points', () => {
  assert.equal(decodeEntities('&amp; &lt;b&gt; &quot;x&quot; &#8377; &#x20B9; &nbsp;&hellip;'), '& <b> "x" \u20b9 \u20b9  \u2026');
  assert.equal(decodeEntities('&#0; &#55296; &#1114112; &bogus;'), '      &bogus;');   // NUL, surrogate and out-of-range code points are dropped; unknown names stay literal
});
test('cleanText: decode, strip tags/scripts, keep Hindi and collapse whitespace', () => {
  assert.equal(cleanText('&lt;p&gt;स्वास्थ्य   <b>खबर</b>&lt;script&gt;x()&lt;/script&gt;&lt;/p&gt;'), 'स्वास्थ्य खबर');
});
test('links: entities in URLs are decoded; Google News publisher is split from the title', () => {
  const [a] = parseFeed(`<rss><channel><item><title>Big story - The Hindu</title><link>https://n.example/a?x=1&amp;y=2</link><source url="https://thehindu.com">The Hindu</source></item></channel></rss>`);
  assert.equal(a.link, 'https://n.example/a?x=1&y=2'); assert.equal(a.title, 'Big story'); assert.equal(a.source, 'The Hindu');
});

// ---- keyword seed: all 45 subjects -----------------------------------------------------------------------------------------------
test('keyword seed covers all 45 subjects exactly once with clean data', () => {
  assert.deepEqual(TOPICS.map((t) => +t.id.slice(1)), Array.from({ length: 45 }, (_, i) => i + 1));
  for (const t of TOPICS) {
    const kws = t.topic_keywords!.filter((k) => !k.is_excluded && k.kind !== 'hashtag'), all = t.topic_keywords!.map((k) => k.keyword.toLowerCase());
    assert.ok(kws.length >= 3, `${t.id} has ${kws.length} keywords`);
    assert.equal(new Set(all).size, all.length, `${t.id} has duplicate keywords`);
    for (const k of t.topic_keywords!) { assert.ok(k.keyword.length >= 3, `${t.id}: "${k.keyword}" too short`); if (k.kind === 'hashtag') assert.ok(/^#[^# ]+$/.test(k.keyword), k.keyword); }
  }
  assert.equal((SQL.match(/on conflict \(topic_id, keyword\) do nothing/g) || []).length, 1);   // never overwrites manual keywords
});
test('subject 7 only uses its confirmed wording; its missing text is not invented', () => {
  const t7 = TOPICS.find((t) => t.id === 't7')!;
  for (const k of t7.topic_keywords!) assert.match(k.keyword, /एकता|एक भारत|unity|integration|Ekta|Shres/i, k.keyword);
  assert.ok(!SQL.includes('अस्पष्ट'));
});
test('SQL seed is idempotent and non-destructive', () => { assert.ok(!/delete from|truncate|drop table/i.test(SQL)); assert.ok(/add column if not exists/.test(SQL) && /create or replace function/.test(SQL)); });

// ---- relevance calibration and false-positive prevention --------------------------------------------------------------------------
test('score components: documented weights, honest about unavailable signals', () => {
  assert.deepEqual(WEIGHTS, { keyword: 40, context: 25, freshness: 20 }); assert.deepEqual(UNAVAILABLE, ['source_quality', 'cross_source_coverage']);
  assert.equal(freshness(0), 1); assert.equal(freshness(6), 1); assert.equal(freshness(72), 0); assert.ok(freshness(40) > 0 && freshness(40) < 1);
  assert.deepEqual([priorityOf(100), priorityOf(80), priorityOf(79), priorityOf(60), priorityOf(59), priorityOf(40), priorityOf(39)], ['high', 'high', 'medium', 'medium', 'low', 'low', 'general']);
});
test('calibration: strong fresh match is high, a single phrase a day old is medium, weak/old is general and not stored', () => {
  const strong = scoreArticle(COMPILED, { title: 'Ram Mandir trust: Ram Lalla darshan timings and Ayodhya temple corridor update', body: '', published_at: hAgo(1) }, NOW);
  assert.equal(strong.priority, 'high'); assert.equal(strong.matches[0].topic_id, 't17'); assert.ok(strong.matches[0].is_primary);
  const medium = scoreArticle(COMPILED, { title: 'Ram Mandir queue management reviewed', body: '', published_at: hAgo(24) }, NOW);
  assert.equal(medium.priority, 'medium');
  const weak = scoreArticle(COMPILED, { title: 'Local news roundup', body: 'a mention of yoga in passing', published_at: hAgo(50) }, NOW);
  assert.equal(weak.priority, 'general'); assert.equal(weak.matches.length, 0);
  assert.ok(strong.relevance > medium.relevance && medium.relevance > weak.relevance);
  assert.deepEqual(Object.keys(strong.matches[0].evidence.components), ['keyword', 'context', 'freshness']);
});
test('Hindi and English matching across subjects', () => {
  const cases: [string, number][] = [['राम मंदिर में रामलला के दर्शन', 17], ['Citizenship Amendment Act rules notified', 37], ['Emergency of 1975 remembered on Samvidhan Hatya Diwas', 40], ['NEP 2020 three-language formula debated', 13], ['Sri Aurobindo birth anniversary at Auroville', 24], ['OBC reservation debate in Parliament', 45], ['नमामि गंगे के तहत गंगा सफाई अभियान', 2], ['Mohan Bhagwat addresses swayamsevaks in Nagpur', 1], ['Operation Sindoor: Indian Army briefing', 39]];
  for (const [t, pos] of cases) assert.ok(topicsFor(t).includes(pos), `"${t}" should match subject ${pos}, got ${topicsFor(t)}`);
});
test('false positives are prevented (exclusions, whole-word English, Hindi look-alikes)', () => {
  const no: [string, number][] = [['Subscribe to our RSS feed for updates', 33], ['Railway reservation counter opens at 8', 45], ['Aurobindo Pharma shares rally 5%', 24], ['CAA tournament final tonight', 37], ['Chhatrapati Shivaji Maharaj International Airport delays flights', 38], ['आपातकालीन सेवाएं तैयार', 40], ['Nepal earthquake relief', 13], ['Mughlai biryani festival', 3], ['Ram Charan new film', 19], ['yoga pants sale', 8], ['Church Road traffic jam', 10], ['currency conversion rate today', 10]];
  for (const [t, pos] of no) assert.ok(!topicsFor(t, '', 1).includes(pos), `"${t}" must NOT match subject ${pos}`);
});
test('multiple subjects can match one article; matches below 40 are not stored', () => {
  const r = scoreArticle(COMPILED, { title: 'Ram Mandir Ayodhya Deepotsav and Ramayana Ramlila celebrated', body: '', published_at: hAgo(2) }, NOW);
  assert.ok(r.matches.length >= 2 && r.matches.every((m) => m.relevance_score >= 40) && r.matches.filter((m) => m.is_primary).length === 1);
});

// ---- sentiment -------------------------------------------------------------------------------------------------------------------
test('sentiment: lexicon on events only, uncertainty preserved, negation respected, identity words ignored', () => {
  assert.equal(classifySentiment('New hospital inaugurated, celebrated by residents', '').label, 'positive');
  assert.equal(classifySentiment('Blast kills three, many injured', '').label, 'negative');
  assert.equal(classifySentiment('Hospital opened', 'Launched with milestone but also a fraud complaint').label, 'neutral');
  assert.equal(classifySentiment('Meeting held on schedule', '').label, 'unclassified');
  assert.equal(classifySentiment('No casualties reported, not violent', '').label, 'unclassified');
  for (const t of ['Muslim leaders meet', 'Hindu festival begins', 'BJP and Congress workers gather', 'मुस्लिम समाज की बैठक']) assert.equal(classifySentiment(t, t).label, 'unclassified', t);
  assert.equal(classifySentiment('अस्पताल का उद्घाटन, लोगों ने सराहना की', '').label, 'positive');
  assert.equal(classifySentiment('x', '').method, 'lexicon');
});

// ---- subject queries ---------------------------------------------------------------------------------------------------------------
test('subject queries: bounded (<= 2 per subject), language-pure, phrase-quoted, no exclusions or hashtags', () => {
  const qs = deriveQueries(TOPICS);
  assert.ok(qs.length <= 90 && qs.length >= 45, String(qs.length));
  for (const q of qs) { assert.ok(q.query.endsWith(' when:1d') && q.query.length < 400); if (q.lang === 'en') assert.ok(![...q.query].some((c) => c.charCodeAt(0) >= 0x900 && c.charCodeAt(0) <= 0x97f)); }
  const rss33 = qs.filter((q) => q.topic_id === 't33').map((q) => q.query).join(' '); assert.ok(!/RSS feed|RSS reader/.test(rss33)); assert.ok(!qs.some((q) => /#/.test(q.query)));
  const u = googleNewsUrl('"Ram Mandir" OR Ayodhya when:1d', 'en'); assert.match(u, /^https:\/\/news\.google\.com\/rss\/search\?q=.*&hl=en-IN&gl=IN&ceid=IN:en$/); assert.ok(!u.includes(' '));
  assert.match(googleNewsUrl('राम मंदिर', 'hi'), /hl=hi&gl=IN&ceid=IN:hi/);
});
test('subject query rotation: oldest first, per-run cap, waiting queries skipped, 429 schedules a retry, disabled subjects stop', async () => {
  const topics: Topic[] = TOPICS.slice(0, 4), derived = deriveQueries(topics);
  const rows = derived.map((d, i) => ({ id: 'q' + i, ...d, enabled: true, last_run_at: i === 2 ? null : hAgo(10 - i), retry_after_at: i === 0 ? new Date(NOW + 36e5).toISOString() : null, failure_count: 0 }));
  const db: any = fakeDb({ subject_queries: rows, news_items: [], news_topic_matches: [] });
  const urls: string[] = [];
  const fetchFeed = async (u: string) => { urls.push(u); if (urls.length === 2) throw new FetchError('Rate limited by the publisher (HTTP 429)', 429, 1800000); return rss('x'); };
  const r: any = await runSubjectQueries(db, { topics, compiled: compileTopics(topics), clock: () => NOW, deadline: NOW + 1e5, fetchFeed, perRun: 3 });
  assert.equal(urls.length, 3); assert.equal(r.ran + r.failed, 3); assert.equal(r.failed, 1);
  assert.ok(!urls.some((u) => u.includes(encodeURIComponent(derived[0].query))), 'the query waiting for retry must be skipped');
  const failed = db.tables.subject_queries.find((q: any) => q.failure_count === 1); assert.ok(failed.last_error && Date.parse(failed.retry_after_at) >= NOW + 1800000);
  const db2: any = fakeDb({ subject_queries: [...rows], news_items: [], news_topic_matches: [] });
  await runSubjectQueries(db2, { topics: [], compiled: [], clock: () => NOW, deadline: NOW + 1e5, fetchFeed: async () => rss('x') });
  assert.ok(db2.tables.subject_queries.every((q: any) => q.enabled === false));
  const db3: any = fakeDb({}); db3.errors.subject_queries = 'relation "subject_queries" does not exist';
  assert.ok('skipped' in (await runSubjectQueries(db3, { topics, compiled: [], clock: () => NOW, deadline: NOW + 1e5, fetchFeed: async () => '' })));
});

// ---- Retry-After / back-off / throttling ---------------------------------------------------------------------------------------------
test('Retry-After (seconds and HTTP date) and back-off with jitter', () => {
  assert.equal(parseRetryAfter('120', NOW), 120000); assert.equal(parseRetryAfter(new Date(NOW + 90000).toUTCString(), NOW), 90000); assert.equal(parseRetryAfter('garbage', NOW), undefined); assert.equal(parseRetryAfter('999999999', NOW), 24 * 36e5);
  const f = { interval_minutes: 30, failure_count: 0 };
  assert.ok(nextRetryAt(f, 429, undefined, NOW, () => 0) - NOW >= 5 * 60000);                                   // never sooner than 5 min after a 429
  assert.ok(nextRetryAt(f, 429, 3 * 36e5, NOW, () => 0) - NOW >= 3 * 36e5);                                      // never before the publisher's Retry-After
  assert.ok(nextRetryAt({ ...f, failure_count: 3 }, 500, undefined, NOW, () => 0) > nextRetryAt(f, 500, undefined, NOW, () => 0));   // exponential
  const lo = nextRetryAt(f, 500, undefined, NOW, () => 0) - NOW, hi = nextRetryAt(f, 500, undefined, NOW, () => 1) - NOW; assert.ok(hi > lo && hi / lo < 1.6);   // jitter +-20%
  assert.ok(nextRetryAt({ ...f, failure_count: 30 }, 429, 9e9, NOW) - NOW <= 24 * 36e5);                        // capped
});
test('per-host throttle spaces requests to one publisher and leaves other hosts alone', async () => {
  process.env.SYNC_HOST_GAP_MS = '60'; const th = makeThrottle(); const t0 = Date.now();
  await Promise.all([th('a.example'), th('a.example'), th('b.example')]); const ms = Date.now() - t0; delete process.env.SYNC_HOST_GAP_MS;
  assert.ok(ms >= 55 && ms < 200, `took ${ms}`);
});
test('engine: a 429 source is deferred with a clear message and is NOT retried by cron or "Sync now"; other sources still sync', async () => {
  const mk = (id: string) => ({ id, name: 'F' + id, url: `https://${id}.example/rss`, interval_minutes: 30, last_sync: null, last_attempt_at: null, failure_count: 0, retry_after_at: null, active: true });
  const feeds = [mk('sun'), mk('ok')];
  const db: any = fakeDb({ rss_feeds: feeds, topics: [], news_items: [], news_topic_matches: [], api_error_logs: [], sync_runs: [] }, { acquire_sync_lock: () => ({ data: true }), release_sync_lock: () => ({ data: null }) });
  const fetchFeed = async (u: string) => { if (u.includes('sun')) throw new FetchError('Rate limited by the publisher (HTTP 429)', 429, 3600000); return rss('x'); };
  const r1 = await syncRss(db, { force: true, trigger: 'manual', stages: false }, { fetchFeed, clock: () => NOW });
  const sun = feeds[0] as any; assert.deepEqual([r1.processed, r1.succeeded, r1.failed, r1.status], [2, 1, 1, 'partial']);
  assert.match(sun.last_error, /Rate limited by the publisher \(HTTP 429\); will retry after/); assert.equal(sun.last_http_status, 429); assert.ok(Date.parse(sun.retry_after_at) >= NOW + 3600000);
  let hits = 0; const r2 = await syncRss(db, { force: true, trigger: 'manual', stages: false }, { fetchFeed: async (u) => { hits++; return fetchFeed(u); }, clock: () => NOW + 60000 });
  assert.equal(r2.deferred, 1); assert.equal(r2.processed, 1); assert.equal(hits, 1);
  const r3 = await syncRss(db, { force: false, trigger: 'cron', stages: false }, { fetchFeed: async () => rss('x'), clock: () => NOW + 2 * 36e5 });
  assert.equal(r3.processed >= 1, true); assert.equal(sun.failure_count, 0, 'recovers after retry time'); assert.equal(sun.retry_after_at, null);
});
test('statusOf distinguishes success, partial, skipped and failed (cron HTTP mapping)', () => {
  const b = { ok: true, locked: false, eligible: 5, processed: 5, failed: 0, succeeded: 5, remaining: 0 };
  assert.equal(statusOf(b), 'success'); assert.equal(statusOf({ ...b, failed: 2, succeeded: 3 }), 'partial'); assert.equal(statusOf({ ...b, remaining: 3, processed: 2, succeeded: 2 }), 'partial');
  assert.equal(statusOf({ ...b, locked: true }), 'skipped'); assert.equal(statusOf({ ...b, ok: false }), 'failed'); assert.equal(statusOf({ ...b, failed: 5, succeeded: 0 }), 'failed');
  assert.equal(statusOf({ ...b, eligible: 0, processed: 0, succeeded: 0 }), 'success');
  const route = readFileSync(new URL('../app/api/cron/sync/route.ts', import.meta.url), 'utf8'); assert.match(route, /status === 'failed'/); assert.match(route, /401/);
});

// ---- backfill ---------------------------------------------------------------------------------------------------------------------
test('backfill: classifies unscored articles in batches, keeps manual sentiment, replaces only their own matches, is resumable', async () => {
  const items = [{ id: 'a', title: 'Ram Mandir Ayodhya Ram Lalla darshan', body: '', published_at: hAgo(2), sentiment: 'unclassified', classified_at: null }, { id: 'b', title: 'Blast kills two', body: '', published_at: hAgo(3), sentiment: 'neutral', classified_at: null }, { id: 'c', title: 'Old news', body: '', published_at: hAgo(5), sentiment: 'unclassified', classified_at: '2026-01-01' }];
  const applied: any[] = [], db: any = fakeDb({ news_items: items, news_topic_matches: [{ news_id: 'a', topic_id: 'old', score: 1 }, { news_id: 'zzz', topic_id: 'keep', score: 1 }] }, { apply_classification: (a: any) => { applied.push(...a.items); for (const i of a.items) Object.assign(items.find((x) => x.id === i.id)!, { classified_at: 'now' }); return { data: a.items.length }; } });
  const r: any = await backfill(db, COMPILED, () => NOW, 300);
  assert.deepEqual([r.scanned, r.updated, r.remaining], [2, 2, 0]);
  assert.equal(applied.find((i) => i.id === 'b').sentiment, 'neutral');                       // manual value preserved
  assert.equal(applied.find((i) => i.id === 'a').priority !== 'general', true);
  const m = db.tables.news_topic_matches; assert.ok(!m.some((x: any) => x.topic_id === 'old') && m.some((x: any) => x.topic_id === 'keep') && m.some((x: any) => x.news_id === 'a' && x.topic_id === 't17'));
  assert.equal(items.length, 3, 'no article deleted or re-inserted');
  assert.deepEqual(((await backfill(db, COMPILED, () => NOW)) as any).scanned, 0);              // nothing left: resumable/idempotent
  const bad: any = fakeDb({}); bad.errors.news_items = 'column "classified_at" does not exist'; assert.ok('skipped' in (await backfill(bad, COMPILED, () => NOW)));
});

// ---- dashboard filters ---------------------------------------------------------------------------------------------------------------
test('date ranges use Asia/Kolkata day boundaries', () => {
  const now = Date.parse('2026-12-20T20:00:00Z');   // 01:30 IST on 21 December
  assert.equal(rangeFor('today', now).from.toISOString(), '2026-12-20T18:30:00.000Z'); assert.equal(rangeFor('today', now).to.toISOString(), '2026-12-21T18:30:00.000Z');
  assert.equal(rangeFor('yesterday', now).from.toISOString(), '2026-12-19T18:30:00.000Z'); assert.equal(rangeFor('7d', now).from.toISOString(), '2026-12-14T18:30:00.000Z'); assert.equal(rangeFor('30d', now).from.toISOString(), '2026-11-21T18:30:00.000Z');
  const c = rangeFor('custom', now, '2026-12-01', '2026-12-03'); assert.equal(c.from.toISOString(), '2026-11-30T18:30:00.000Z'); assert.equal(c.to.toISOString(), '2026-12-03T18:30:00.000Z');
  assert.equal(rangeFor('custom', now, '2026-12-05', '2026-12-01').from.toISOString(), rangeFor('7d', now).from.toISOString());   // invalid custom falls back
  assert.equal(rangeFor('custom', now, '2020-01-01', '2026-12-01').from.toISOString(), rangeFor('7d', now).from.toISOString());   // > 1 year refused
});
test('filter parsing whitelists and sanitises every value', () => {
  const f = parseFilters({ q: 'a,b(c)%*d', topic: 'not-a-uuid', platform: 'Myspace', sentiment: 'positive', priority: 'high', range: 'bogus', sort: 'date', page: '-4', source: 'X,Y' });
  assert.deepEqual([f.q, f.topic, f.platform, f.sentiment, f.priority, f.range, f.sort, f.page, f.source], ['a b c d', '', '', 'positive', 'high', '7d', 'date', 1, 'X Y']);
  assert.equal(parseFilters({ topic: '123e4567-e89b-12d3-a456-426614174000', page: '99999999' }).page, 10000); assert.equal(PAGE_SIZE, 25);
});
test('monitoring page and live feed filter in the database before paging; no demo data', () => {
  const page = readFileSync(new URL('../app/(app)/monitoring/page.tsx', import.meta.url), 'utf8'), live = readFileSync(new URL('../app/(app)/news/page.tsx', import.meta.url), 'utf8');
  assert.match(page, /\.range\(/); assert.match(page, /count: 'exact'/); assert.match(page, /monitoring_stats/); assert.ok(!/demo|lorem|fake/i.test(page));
  assert.ok(!/\.limit\(200\)/.test(live)); assert.match(live, /\.range\(/); assert.match(live, /count: 'exact'/); assert.ok(!/const shown = items\.filter/.test(live));
});
