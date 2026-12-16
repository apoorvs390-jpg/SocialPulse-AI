import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFeed, filterItems, canonUrl, MAX_UNDATED } from '../lib/feedparse';
import { pickFeeds, isDue, runPool, withTimeout, Feed } from '../lib/syncplan';
import { compileTopics, matchTopics } from '../lib/classify';
import { syncRss } from '../lib/sync';

const NOW = Date.parse('2026-12-15T12:00:00Z');
const rss = (items: { t: string; l?: string; d?: Date; b?: string }[]) => `<?xml version="1.0"?><rss version="2.0"><channel><title>x</title>${items.map((i) => `<item><title>${i.t}</title>${i.l ? `<link>${i.l}</link>` : ''}${i.d ? `<pubDate>${i.d.toUTCString()}</pubDate>` : ''}<description>${i.b || ''}</description></item>`).join('')}</channel></rss>`;

// ---- parsing -------------------------------------------------------------------------------------------------------
test('RSS 2.0 parsing incl. Hindi text, CDATA and HTML stripping', () => {
  const [a] = parseFeed(`<rss><channel><item><title><![CDATA[योग शिविर का आयोजन]]></title><link>https://e.com/a?utm_source=x</link><pubDate>Mon, 14 Dec 2026 10:00:00 GMT</pubDate><description><![CDATA[<p>स्वास्थ्य  और <b>योग</b></p>]]></description></item></channel></rss>`);
  assert.equal(a.title, 'योग शिविर का आयोजन'); assert.equal(a.body, 'स्वास्थ्य और योग'); assert.equal(a.date?.toISOString(), '2026-12-14T10:00:00.000Z');
  assert.equal(canonUrl(a.link), 'https://e.com/a');
});
test('REGRESSION: Atom entries with several <link> elements are no longer dropped', () => {
  const items = parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>A</title><link rel="self" href="https://e.com/self"/><link rel="enclosure" href="https://e.com/a.mp3"/><link rel="alternate" href="https://e.com/a"/><updated>2026-12-14T08:00:00Z</updated><summary>s</summary></entry><entry><title>B</title><link href="https://e.com/b"/><published>2026-12-14T09:00:00Z</published></entry></feed>`);
  assert.deepEqual(items.map((i) => i.link), ['https://e.com/a', 'https://e.com/b']);
});
test('RSS 1.0 (RDF) feeds and guid fallback', () => {
  assert.equal(parseFeed(`<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><item><title>R</title><link>https://e.com/r</link><dc:date>2026-12-14T08:00:00Z</dc:date></item></rdf:RDF>`)[0].link, 'https://e.com/r');
  assert.equal(parseFeed(`<rss><channel><item><title>G</title><guid isPermaLink="true">https://e.com/g</guid></item></channel></rss>`)[0].link, 'https://e.com/g');
});
test('garbage / empty feeds do not throw', () => { assert.deepEqual(parseFeed('<html>nope</html>'), []); assert.deepEqual(parseFeed('<rss><channel></channel></rss>'), []); });

// ---- freshness / validity / dedupe ----------------------------------------------------------------------------------
test('24-hour window, invalid and duplicate items are counted separately; undated items are capped', () => {
  const h = (n: number) => new Date(NOW - n * 36e5);
  const items = [{ title: 'new', link: 'https://e.com/1', date: h(2), body: '' }, { title: 'old', link: 'https://e.com/2', date: h(30), body: '' }, { title: 'dup', link: 'https://e.com/1?utm_x=1', date: h(1), body: '' }, { title: '', link: 'https://e.com/3', date: h(1), body: '' }, { title: 'nolink', link: '', date: h(1), body: '' }, { title: 'nodate', link: 'https://e.com/4', date: null, body: '' }];
  const r = filterItems(items, NOW - 864e5, NOW);
  assert.deepEqual(r.rows.map((x) => x.url), ['https://e.com/1', 'https://e.com/4']);
  assert.deepEqual([r.stale, r.invalid, r.duplicates], [1, 2, 1]);
  const many = Array.from({ length: 50 }, (_, i) => ({ title: 't' + i, link: `https://e.com/u${i}`, date: null, body: '' }));
  assert.equal(filterItems(many, 0, NOW).rows.length, MAX_UNDATED);
});
test('future dates are clamped to now', () => assert.equal(filterItems([{ title: 'f', link: 'https://e.com/f', date: new Date(NOW + 9e8), body: '' }], 0, NOW).rows[0].published_at, new Date(NOW).toISOString()));

// ---- scheduling ----------------------------------------------------------------------------------------------------
const feed = (id: string, o: Partial<Feed> = {}): Feed => ({ id, name: 'F' + id, url: 'https://e.com/' + id, interval_minutes: 60, last_sync: null, last_attempt_at: null, failure_count: 0, ...o });
test('never-attempted feeds come first, then the most overdue; pending feeds cannot starve', () => {
  const fs = [feed('recent', { last_attempt_at: new Date(NOW - 61 * 6e4).toISOString() }), feed('never1'), feed('old', { last_attempt_at: new Date(NOW - 5 * 36e5).toISOString() }), feed('never2')];
  assert.deepEqual(pickFeeds(fs, NOW, {}).map((f) => f.id), ['never1', 'never2', 'old', 'recent']);
});
test('due logic: interval respected; failing feeds back off (x2 per failure, max x8)', () => {
  assert.ok(!isDue(feed('a', { last_attempt_at: new Date(NOW - 30 * 6e4).toISOString() }), NOW));
  assert.ok(isDue(feed('a', { last_attempt_at: new Date(NOW - 61 * 6e4).toISOString() }), NOW));
  assert.ok(!isDue(feed('a', { failure_count: 2, last_attempt_at: new Date(NOW - 3 * 36e5).toISOString() }), NOW));   // needs 4 h
  assert.ok(isDue(feed('a', { failure_count: 9, last_attempt_at: new Date(NOW - 8.1 * 36e5).toISOString() }), NOW));  // capped at 8 h
});
test('manual cycle: only feeds not attempted since the cycle start, regardless of interval', () => {
  const fs = [feed('done', { last_attempt_at: new Date(NOW + 1000).toISOString() }), feed('todo', { last_attempt_at: new Date(NOW - 1000).toISOString() }), feed('never')];
  assert.deepEqual(pickFeeds(fs, NOW + 5000, { force: true, since: NOW }).map((f) => f.id), ['never', 'todo']);
});
test('runPool: concurrency never exceeds the limit, all tasks run, one failure does not stop the rest', async () => {
  let active = 0, max = 0, ran = 0;
  const started = await runPool(Array.from({ length: 20 }, (_, i) => i), 4, Date.now() + 5000, async (i) => { active++; max = Math.max(max, active); await new Promise((r) => setTimeout(r, 15)); active--; ran++; if (i === 3) throw new Error('boom'); });
  assert.equal(started, 20); assert.equal(ran, 20); assert.ok(max <= 4 && max >= 3, `max=${max}`);
});
test('runPool: stops starting work after the deadline', async () => {
  const started = await runPool(Array.from({ length: 50 }, (_, i) => i), 3, Date.now() + 60, async () => { await new Promise((r) => setTimeout(r, 30)); });
  assert.ok(started >= 3 && started < 50, `started=${started}`);
});
test('withTimeout rejects a hanging promise and passes results through', async () => {
  await assert.rejects(withTimeout(new Promise(() => {}), 40, 'Feed request'), /timed out/);
  assert.equal(await withTimeout(Promise.resolve(5), 40, 'x'), 5);
});

// ---- engine against an in-memory Supabase stand-in -----------------------------------------------------------------
type Opts = { dbDown?: boolean; dbLatency?: number; topics?: any[]; failRpc?: boolean };
function makeDb(feeds: Feed[], o: Opts = {}) {
  const st = { calls: [] as string[], feeds: feeds.map((f) => ({ ...f, active: true })) as any[], news: new Map<string, any>(), matches: [] as any[], runs: [] as any[], errlogs: [] as any[], lockHeld: false, o };
  const sleep = (ms?: number) => new Promise((r) => setTimeout(r, ms || 0));
  const exec = async (q: any) => {
    st.calls.push(`${q.t}.${q.op}`); await sleep(st.o.dbLatency);
    if (q.t === 'rss_feeds' && q.op === 'select') return { data: st.feeds.map((f) => ({ ...f })) };
    if (q.t === 'rss_feeds' && q.op === 'update') { Object.assign(st.feeds.find((f) => f.id === q.id), q.patch); return { error: null }; }
    if (q.t === 'topics') return { data: st.o.topics || [] };
    if (q.t === 'news_items' && q.op === 'upsert') {
      if (st.o.dbDown) return { error: { message: 'permission denied for table news_items' } };
      const fresh: any[] = [];
      for (const r of q.rows) if (!st.news.has(r.url)) { const row = { ...r, id: 'n' + (st.news.size + 1) }; st.news.set(r.url, row); fresh.push({ id: row.id, url: row.url }); }
      return { data: fresh };
    }
    if (q.t === 'news_topic_matches') { st.matches.push(...q.rows); return { error: null }; }
    if (q.t === 'sync_runs') { st.runs.push(q.rows); return { error: null }; }
    if (q.t === 'api_error_logs') { st.errlogs.push(q.rows); return { error: null }; }
    return { data: [] };
  };
  const from = (t: string) => { const q: any = { t, op: 'select' }; q.select = () => q; q.eq = (c: string, v: any) => { if (c === 'id') q.id = v; return q; }; q.limit = () => q; q.upsert = (r: any) => { q.op = 'upsert'; q.rows = r; return q; }; q.insert = (r: any) => { q.op = 'insert'; q.rows = r; return q; }; q.update = (p: any) => { q.op = 'update'; q.patch = p; return q; }; q.then = (a: any, b: any) => exec(q).then(a, b); return q; };
  const rpc = async (fn: string) => { st.calls.push('rpc:' + fn); if (st.o.failRpc) return { error: { message: 'function does not exist' } }; if (fn === 'acquire_sync_lock') { if (st.lockHeld) return { data: false }; st.lockHeld = true; return { data: true }; } st.lockHeld = false; return { data: null }; };
  return Object.assign(st, { from, rpc });
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const fresh = (n: number, tag: string, now = Date.now()) => rss(Array.from({ length: n }, (_, i) => ({ t: `${tag} खबर ${i} योग`, l: `https://news.example/${tag}/${i}`, d: new Date(now - (i + 1) * 6e4), b: 'स्वास्थ्य' })));
const TOPICS = [{ id: 't-yoga', name_hi: 'स्वास्थ्य चिकित्सा-योग/आयुर्वेद', topic_keywords: [] }];

test('SIMULATION: 27 feeds x 100 articles finish quickly with O(feeds) database calls, bounded parallelism, correct counters', async () => {
  const feeds = Array.from({ length: 27 }, (_, i) => feed('f' + i));
  const db = makeDb(feeds, { dbLatency: 5, topics: TOPICS });
  let active = 0, max = 0;
  const t0 = Date.now();
  const r = await syncRss(db, { force: false, trigger: 'cron' }, { fetchFeed: async (u) => { active++; max = Math.max(max, active); await sleep(60); active--; return fresh(100, u.split('/').pop()!); } });
  const ms = Date.now() - t0;
  assert.equal(r.processed, 27); assert.equal(r.succeeded, 27); assert.equal(r.failed, 0); assert.equal(r.inserted, 2700); assert.equal(r.remaining, 0); assert.ok(r.done && !r.timedOut);
  assert.equal(db.news.size, 2700); assert.equal(r.classified, 2700); assert.equal(db.matches.length, 2700);
  assert.ok(max <= 4 && max >= 3, `parallel fetches=${max}`);
  const upserts = db.calls.filter((c) => c === 'news_items.upsert').length, topicLoads = db.calls.filter((c) => c === 'topics.select').length;
  assert.equal(upserts, 27); assert.equal(topicLoads, 1);                       // one batched write per feed, topics loaded once
  assert.ok(db.calls.length < 27 * 4 + 12, `database calls=${db.calls.length}`); // the old engine needed ~4 calls PER ARTICLE (>10,000 here)
  assert.ok(ms < 27 * 60 * 0.7 + 800, `took ${ms} ms (sequential fetching alone would be ${27 * 60} ms)`);
  assert.ok(db.feeds.every((f) => f.last_sync && f.last_attempt_at && f.failure_count === 0 && f.last_error == null));
  assert.equal(db.runs.length, 1); assert.deepEqual([db.runs[0].feeds, db.runs[0].inserted, db.runs[0].status, db.runs[0].pending, db.runs[0].trigger], [27, 2700, 'complete', 0, 'cron']);
  assert.equal(db.lockHeld, false);
});
test('a failing, hanging or malformed feed never stops the others; errors are recorded, last_sync is not advanced', async () => {
  const feeds = ['ok1', 'fail', 'hang', 'bad', 'ok2'].map((id) => feed(id));
  const db = makeDb(feeds, { topics: TOPICS });
  const r = await syncRss(db, { force: false, trigger: 'cron', feedTimeoutMs: 80 }, { fetchFeed: async (u) => { const id = u.split('/').pop()!; if (id === 'fail') throw new Error('HTTP 503'); if (id === 'hang') return new Promise<string>(() => {}); if (id === 'bad') return '<html>not a feed</html>'; return fresh(3, id); } });
  assert.deepEqual([r.processed, r.succeeded, r.failed, r.inserted], [5, 3, 2, 6]);   // 'bad' parses to zero items = success with 0 new
  const byId = Object.fromEntries(db.feeds.map((f) => [f.id, f]));
  assert.match(byId.fail.last_error, /HTTP 503/); assert.equal(byId.fail.failure_count, 1); assert.equal(byId.fail.last_sync, null); assert.ok(byId.fail.last_attempt_at);
  assert.match(byId.hang.last_error, /timed out/); assert.equal(byId.hang.last_sync, null);
  assert.ok(byId.ok1.last_sync && byId.ok2.last_sync && byId.bad.last_sync);
  assert.equal(db.errlogs.length, 2); assert.ok(db.errlogs.every((e) => e.provider.startsWith('rss:')));
  assert.equal(r.details.filter((d) => !d.ok).length, 2);
});
test('REGRESSION (zero articles despite sync timestamps): a failed database write marks the feed failed, keeps last_sync unchanged, and the articles arrive once writes work again', async () => {
  const db = makeDb([feed('a', { last_sync: new Date(Date.now() - 36e5).toISOString() }), feed('b')], { dbDown: true, topics: TOPICS });
  const f = async (u: string) => fresh(5, u.split('/').pop()!, Date.now());
  const before = db.feeds.map((x) => x.last_sync);
  const r1 = await syncRss(db, { force: true, trigger: 'manual' }, { fetchFeed: f });
  assert.equal(r1.inserted, 0); assert.equal(r1.failed, 2); assert.equal(db.news.size, 0);
  assert.deepEqual(db.feeds.map((x) => x.last_sync), before);                 // NOT advanced (the old engine advanced it)
  assert.ok(db.feeds.every((x) => /permission denied for table news_items/.test(x.last_error)));
  db.o.dbDown = false;
  const r2 = await syncRss(db, { force: true, trigger: 'manual' }, { fetchFeed: f });
  assert.equal(r2.inserted, 10); assert.equal(r2.failed, 0); assert.ok(db.feeds.every((x) => x.last_error == null && x.failure_count === 0));
});
test('duplicate prevention: re-sync inserts nothing; the same URL in two feeds is stored once; counters add up', async () => {
  const db = makeDb([feed('a'), feed('b')], { topics: TOPICS });
  const shared = (tag: string) => rss([{ t: 'shared', l: 'https://news.example/shared?utm_campaign=z', d: new Date(Date.now() - 6e4) }, { t: 'own ' + tag, l: 'https://news.example/own-' + tag, d: new Date(Date.now() - 6e4) }]);
  const f = async (u: string) => shared(u.split('/').pop()!);
  const r1 = await syncRss(db, { force: true, trigger: 'manual', concurrency: 1 }, { fetchFeed: f });
  assert.equal(db.news.size, 3); assert.equal(r1.inserted, 3); assert.equal(r1.duplicates, 1);
  const r2 = await syncRss(db, { force: true, trigger: 'manual' }, { fetchFeed: f });
  assert.equal(r2.inserted, 0); assert.equal(r2.duplicates, 4); assert.equal(db.news.size, 3);
});
test('first sync keeps only the last 24 hours; later syncs only newer items', async () => {
  const db = makeDb([feed('a')], { topics: TOPICS });
  const h = (n: number) => new Date(Date.now() - n * 36e5);
  const xml = rss([{ t: 'two hours', l: 'https://n.example/1', d: h(2) }, { t: 'thirty hours', l: 'https://n.example/2', d: h(30) }]);
  const r = await syncRss(db, { force: true, trigger: 'manual' }, { fetchFeed: async () => xml });
  assert.deepEqual([r.inserted, r.stale], [1, 1]);
  const xml2 = rss([{ t: 'two hours', l: 'https://n.example/1', d: h(2) }, { t: 'thirty hours', l: 'https://n.example/2', d: h(30) }, { t: 'old again', l: 'https://n.example/3', d: h(26) }]);
  const r2 = await syncRss(db, { force: true, trigger: 'manual' }, { fetchFeed: async () => xml2 });
  assert.equal(r2.inserted, 0); assert.equal(db.news.size, 1);
});
test('time budget: partial runs report what is left, untouched feeds stay first in line, and a manual cycle finishes every feed exactly once', async () => {
  const db = makeDb(Array.from({ length: 12 }, (_, i) => feed('f' + i)), { topics: TOPICS });
  const attempts = new Map<string, number>();
  const f = async (u: string) => { const id = u.split('/').pop()!; attempts.set(id, (attempts.get(id) || 0) + 1); await sleep(40); return fresh(1, id); };
  let since: number | null = null, rounds = 0, last: any;
  do { last = await syncRss(db, { force: true, since, trigger: 'manual', budgetMs: 70, concurrency: 3 }, { fetchFeed: f }); since = last.cycleStart; rounds++; if (rounds === 1) { assert.ok(last.processed < 12 && last.remaining > 0 && last.timedOut && !last.done, JSON.stringify([last.processed, last.remaining])); assert.equal(db.feeds.filter((x) => !x.last_attempt_at).length, last.remaining); } } while (!last.done && rounds < 20);
  assert.ok(last.done && rounds > 1); assert.equal(attempts.size, 12); assert.ok([...attempts.values()].every((n) => n === 1), 'no feed fetched twice in one cycle');
});
test('overlap protection: a second run while one is active is refused; the lock is released after success and after errors', async () => {
  const db = makeDb([feed('a')], { topics: TOPICS });
  const slow = async () => { await sleep(80); return fresh(1, 'a'); };
  const [x, y] = await Promise.all([syncRss(db, { force: true, trigger: 'manual' }, { fetchFeed: slow }), (async () => { await sleep(10); return syncRss(db, { force: true, trigger: 'cron' }, { fetchFeed: slow }); })()]);
  assert.ok(x.locked !== y.locked); assert.equal([x, y].find((r) => r.locked)!.processed, 0);
  assert.equal(db.lockHeld, false);
  db.feeds = null as any;                                  // force an exception inside the run
  await assert.doesNotReject(syncRss(db, { force: true, trigger: 'manual' }, { fetchFeed: slow }).catch(() => ({})));
  assert.equal(db.lockHeld, false);
});
test('migration 007 missing: reports lock_unavailable instead of syncing without protection', async () => {
  const r = await syncRss(makeDb([feed('a')], { failRpc: true }), { force: true, trigger: 'manual' }, { fetchFeed: async () => fresh(1, 'a') });
  assert.equal(r.ok, false); assert.equal((r as any).error, 'lock_unavailable'); assert.equal(r.processed, 0);
});
test('topic matching: Hindi article is classified in memory and written in one batch', () => {
  const m = matchTopics(compileTopics(TOPICS as any), 'आज योग शिविर');
  assert.equal(m.length, 1); assert.ok(m[0].is_primary);
});
test('secrets: feed URLs with tokens are scrubbed from stored errors', async () => {
  const db = makeDb([feed('a', { url: 'https://e.com/feed?token=SECRET123' })], { topics: TOPICS });
  await syncRss(db, { force: true, trigger: 'manual' }, { fetchFeed: async (u) => { throw new Error(`fetch failed for ${u}`); } });
  assert.ok(db.feeds[0].last_error && !db.feeds[0].last_error.includes('SECRET123'), db.feeds[0].last_error);
  assert.ok(!JSON.stringify(db.errlogs).includes('SECRET123'));
});
