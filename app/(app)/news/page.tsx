
'use client';

import { useEffect, useState } from 'react';
import { supabaseBrowser } from '@/lib/supabase-browser';

const sup = supabaseBrowser();
const PAGE_SIZE = 50;

const blank = {
  title: '',
  body: '',
  source: '',
  url: '',
  platform: 'Manual',
  sentiment: 'unclassified'
};

export default function News() {
  const [items, setItems] = useState<any[]>([]);
  const [topics, setTopics] = useState<any[]>([]);
  const [role, setRole] = useState('');

  const [q, setQ] = useState('');
  const [fs, setFs] = useState('');
  const [ft, setFt] = useState('');
  const [fp, setFp] = useState('');
  const [fpr, setFpr] = useState('');
  // The older development branch added priority metadata. Do not query an
  // optional database column until its presence has been verified.
  const [priorityAvailable, setPriorityAvailable] = useState(false);

  const [ed, setEd] = useState<any>(null);
  const [msg, setMsg] = useState('');
  const [f, setF] = useState<any>(blank);

  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [refresh, setRefresh] = useState(0);

  const [repairBusy, setRepairBusy] = useState(false);
  const [repairMsg, setRepairMsg] = useState('');

  const [repairProgress, setRepairProgress] = useState({
    processed: 0,
    classified: 0,
    matches: 0,
    total: null as number | null
  });

  const canEdit = role === 'admin' || role === 'editor';

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setLoadError('');

      try {
        const baseColumns =
          '*,news_topic_matches(is_primary,topic_id,matched_terms,topics(name_hi))';

        const columns =
          ft && ft !== '_u'
            ? `${baseColumns},topic_filter:news_topic_matches!inner(topic_id)`
            : baseColumns;

        let r = sup
          .from('news_items')
          .select(columns, { count: 'exact' });

        const c = q.replace(/[,()%*]/g, ' ').trim();

        if (c) {
          r = r.or(
            `title.ilike.%${c}%,body.ilike.%${c}%,source.ilike.%${c}%`
          );
        }

        if (fs) {
          r = r.eq('sentiment', fs);
        }

        if (fp) {
          r = r.eq('platform', fp);
        }

        if (priorityAvailable && fpr) {
          r = r.eq('priority', fpr);
        }

        if (ft === '_u') {
          r = r.is('news_topic_matches', null);
        } else if (ft) {
          r = r.eq('topic_filter.topic_id', ft);
        }

        const from = page * PAGE_SIZE;

        const { data, error, count } = await r
          .order('published_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, from + PAGE_SIZE - 1);

        if (cancelled) return;

        if (error) {
          setLoadError(error.message);
          setItems([]);
          setTotal(0);
        } else {
          setItems(data || []);
          setTotal(count ?? (data || []).length);
        }
      } catch (error: any) {
        if (!cancelled) {
          setLoadError(
            error?.message || 'Unable to load news.'
          );
          setItems([]);
          setTotal(0);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    load();

    return () => {
      cancelled = true;
    };
  }, [q, fs, ft, fp, fpr, priorityAvailable, page, refresh]);

  useEffect(() => {
    (async () => {
      const {
        data: { user }
      } = await sup.auth.getUser();

      if (user) {
        const { data: p } = await sup
          .from('profiles')
          .select('role')
          .eq('id', user.id)
          .single();

        setRole(p?.role || '');
      }

      const { data: t } = await sup
        .from('topics')
        .select('id,name_hi,position')
        .order('position');

      setTopics(t || []);

      try {
        const { error: priorityError } = await sup
          .from('news_items')
          .select('priority')
          .limit(1);
        setPriorityAvailable(!priorityError);
      } catch {
        setPriorityAvailable(false);
      }
    })();
  }, []);

  // Save or update an individual news item.
  async function save() {
    if (repairBusy) return;

    setMsg('');

    try {
      const res = await fetch('/api/news', {
        method: ed ? 'PATCH' : 'POST',
        headers: {
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          ...f,
          id: ed?.id
        })
      });

      const j = await res.json().catch(() => null);

      if (!res.ok) {
        if (j?.saved) {
          setEd(null);
          setF(blank);
          setPage(0);
          setRefresh((v) => v + 1);
        }

        setMsg(
          j?.error || 'Save failed'
        );

        return;
      }

      setEd(null);
      setF(blank);
      setPage(0);
      setRefresh((v) => v + 1);
    } catch (error: any) {
      setMsg(
        error?.message || 'Unable to save news'
      );
    }
  }

  // Delete an individual news item.
  async function remove(id: string) {
    if (repairBusy) return;

    if (!confirm('Delete this item?')) return;

    const { error } = await sup
      .from('news_items')
      .delete()
      .eq('id', id);

    if (error) {
      setMsg(error.message);
    } else {
      setPage(0);
      setRefresh((v) => v + 1);
    }
  }

  // Admin-only bulk reclassification.
  async function reclassifyAll() {
    if (repairBusy || role !== 'admin') return;

    if (
      !confirm(
        'Reclassify all existing news? Topic associations will be recalculated. News articles will not be deleted.'
      )
    ) {
      return;
    }

    setRepairBusy(true);
    setRepairMsg('Starting reclassification...');

    let cursor: string | null = null;
    let processed = 0;
    let classified = 0;
    let matches = 0;
    let totalNews: number | null = null;

    setRepairProgress({
      processed: 0,
      classified: 0,
      matches: 0,
      total: null
    });

    try {
      while (true) {
        const res = await fetch('/api/news', {
          method: 'POST',
          headers: {
            'content-type': 'application/json'
          },
          body: JSON.stringify({
            action: 'reclassify_batch',
            cursor
          })
        });

        const j = await res.json().catch(() => null);

        if (!res.ok || !j?.ok) {
          throw new Error(
            j?.error || 'Reclassification failed'
          );
        }

        if (
          !Number.isInteger(j.processed) ||
          j.processed < 0
        ) {
          throw new Error(
            'Invalid batch result'
          );
        }

        if (typeof j.total === 'number') {
          totalNews = j.total;
        }

        processed += j.processed;

        classified += Number(
          j.classified || 0
        );

        matches += Number(
          j.matches || 0
        );

        setRepairProgress({
          processed,
          classified,
          matches,
          total: totalNews
        });

        setRepairMsg(
          `Processed ${processed} news articles...`
        );

        if (j.done === true) {
          break;
        }

        if (
          typeof j.nextCursor !== 'string' ||
          !j.nextCursor ||
          j.nextCursor === cursor ||
          j.processed === 0
        ) {
          throw new Error(
            'Reclassification pagination stopped unexpectedly'
          );
        }

        cursor = j.nextCursor;
      }

      setRepairMsg(
        `Completed: ${processed} articles checked, ` +
        `${classified} articles classified, ` +
        `${matches} topic matches created.`
      );
    } catch (error: any) {
      setRepairMsg(
        `Stopped after ${processed} articles. ` +
        (
          error?.message ||
          'Reclassification failed'
        )
      );
    } finally {
      setRepairBusy(false);
      setPage(0);
      setRefresh((v) => v + 1);
    }
  }

  const set = (k: string) => (e: any) =>
    setF({
      ...f,
      [k]: e.target.value
    });

  const pages = Math.max(
    1,
    Math.ceil(total / PAGE_SIZE)
  );

  return (
    <>
      {canEdit ? (
        <div className='card'>
          <h3>
            {ed ? 'Edit news item' : 'Add news item'}
          </h3>

          <div className='f'>
            <label className='w'>
              Headline

              <input
                value={f.title}
                onChange={set('title')}
              />
            </label>

            <label className='w'>
              Original text

              <textarea
                rows={3}
                value={f.body}
                onChange={set('body')}
              />
            </label>

            <label>
              Source

              <input
                value={f.source}
                onChange={set('source')}
              />
            </label>

            <label>
              Source URL

              <input
                value={f.url}
                onChange={set('url')}
                placeholder='https://'
              />
            </label>

            <label>
              Platform

              <select
                value={f.platform}
                onChange={set('platform')}
              >
                {[
                  'Manual',
                  'RSS',
                  'Facebook',
                  'Instagram',
                  'X',
                  'YouTube'
                ].map((x) => (
                  <option key={x}>
                    {x}
                  </option>
                ))}
              </select>
            </label>

            <label>
              Sentiment

              <select
                value={f.sentiment}
                onChange={set('sentiment')}
              >
                {[
                  'unclassified',
                  'positive',
                  'negative',
                  'neutral'
                ].map((x) => (
                  <option key={x}>
                    {x}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <p>
            <button
              className='pb'
              onClick={save}
              disabled={repairBusy}
            >
              {ed
                ? 'Update & reclassify'
                : 'Save & classify'}
            </button>{' '}

            {ed && (
              <button
                onClick={() => {
                  setEd(null);
                  setF(blank);
                }}
              >
                Cancel
              </button>
            )}

            <span className='mu'>
              {msg}
            </span>
          </p>
        </div>
      ) : (
        <div className='card mu'>
          Your role ({role || 'unknown'}) is read-only.
          {' '}{msg}
        </div>
      )}

      <div
        className='card'
        style={{ marginTop: 16 }}
      >
        <div
          className='f'
          style={{ marginBottom: 10 }}
        >
          <label>
            Search

            <input
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(0);
              }}
              placeholder='headline, text or source'
            />
          </label>

          <label>
            Sentiment

            <select
              value={fs}
              onChange={(e) => {
                setFs(e.target.value);
                setPage(0);
              }}
            >
              <option value=''>
                All
              </option>

              {[
                'positive',
                'negative',
                'neutral',
                'unclassified'
              ].map((x) => (
                <option key={x}>
                  {x}
                </option>
              ))}
            </select>
          </label>

          <label>
            Topic

            <select
              value={ft}
              onChange={(e) => {
                setFt(e.target.value);
                setPage(0);
              }}
            >
              <option value=''>
                All
              </option>

              <option value='_u'>
                Unclassified
              </option>

              {topics.map((t) => (
                <option
                  key={t.id}
                  value={t.id}
                >
                  {t.name_hi}
                </option>
              ))}
            </select>
          </label>

          <label>
            Platform
            <select value={fp} onChange={(e) => {
              setFp(e.target.value);
              setPage(0);
            }}>
              <option value=''>All</option>
              {['Manual', 'RSS', 'Facebook', 'Instagram', 'X', 'YouTube'].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>

          {priorityAvailable && (
            <label>
              Priority
              <select value={fpr} onChange={(e) => {
                setFpr(e.target.value);
                setPage(0);
              }}>
                <option value=''>All</option>
                {['high', 'medium', 'low', 'general'].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
          )}
        </div>

        <h3>
          News ({loading ? 'Loading...' : total})
        </h3>

        {/* Admin-only reclassification controls */}

        {role === 'admin' && (
          <div
            style={{
              margin: '12px 0',
              padding: '12px 0'
            }}
          >
            <button
              className='pb'
              onClick={reclassifyAll}
              disabled={repairBusy}
            >
              {repairBusy
                ? 'Reclassifying news...'
                : 'Reclassify Existing News'}
            </button>

            {repairBusy && (
              <div
                style={{
                  marginTop: 12
                }}
              >
                <progress
                  value={
                    repairProgress.total === null
                      ? undefined
                      : Math.min(
                          repairProgress.processed,
                          repairProgress.total
                        )
                  }
                  max={Math.max(
                    1,
                    repairProgress.total ?? 1
                  )}
                  style={{
                    width: '100%',
                    height: 12
                  }}
                />

                <p className='mu'>
                  Processed:
                  {' '}
                  {repairProgress.processed}
                  {repairProgress.total !== null
                    ? ` of ${repairProgress.total}`
                    : ''}
                  {' · '}
                  Classified:
                  {' '}
                  {repairProgress.classified}
                  {' · '}
                  Topic matches:
                  {' '}
                  {repairProgress.matches}
                </p>
              </div>
            )}

            {repairMsg && (
              <p className='mu'>
                {repairMsg}
              </p>
            )}
          </div>
        )}

        {loading ? (
          <div className='em'>
            Loading news...
          </div>
        ) : loadError ? (
          <div className='em'>
            Unable to load news: {loadError}
          </div>
        ) : items.length ? (
          items.map((n) => {
            const matches =
              n.news_topic_matches || [];

            return (
              <div
                className='item'
                key={n.id}
              >
                <b>{n.title}</b>{' '}

                <span className='mu'>
                  {n.source} · {n.platform} ·{' '}
                  {new Date(
                    n.published_at
                  ).toLocaleString()} ·{' '}
                  {n.sentiment}
                  {priorityAvailable && n.priority
                    ? ` · ${n.priority}${n.relevance_score != null ? ' ' + n.relevance_score : ''}`
                    : ''} 
                </span>

                <div>
                  {(n.body || '').slice(0, 240)}
                </div>

                <div>
                  {matches.length ? (
                    matches.map((m: any) => (
                      <span
                        key={m.topic_id}
                        className='tag'
                        title={`matched: ${
                          (m.matched_terms || []).join(', ')
                        }`}
                      >
                        {m.is_primary ? '★ ' : ''}
                        {m.topics?.name_hi}
                      </span>
                    ))
                  ) : (
                    <span className='tag'>
                      Unclassified
                    </span>
                  )}{' '}

                  {/^https?:\/\//.test(
                    n.url || ''
                  ) && (
                    <a
                      href={n.url}
                      target='_blank'
                      rel='noopener noreferrer'
                    >
                      source
                    </a>
                  )}{' '}

                  {canEdit && (
                    <>
                      <button
                        className='sm'
                        disabled={repairBusy}
                        onClick={() => {
                          setEd(n);

                          setF({
                            title: n.title,
                            body: n.body || '',
                            source: n.source || '',
                            url: n.url || '',
                            platform: n.platform,
                            sentiment: n.sentiment
                          });

                          window.scrollTo(0, 0);
                        }}
                      >
                        Edit
                      </button>{' '}

                      <button
                        className='sm'
                        disabled={repairBusy}
                        onClick={() => remove(n.id)}
                      >
                        Delete
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })
        ) : (
          <div className='em'>
            No news found.
          </div>
        )}

        {/* Database pagination */}

        {!loading && !loadError && total > 0 && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              marginTop: 16
            }}
          >
            <span className='mu'>
              Showing
              {' '}
              {page * PAGE_SIZE + 1}
              –
              {Math.min(
                (page + 1) * PAGE_SIZE,
                total
              )}
              {' '}
              of {total}
            </span>

            <div>
              <button
                disabled={page === 0}
                onClick={() =>
                  setPage((p) =>
                    Math.max(0, p - 1)
                  )
                }
              >
                Previous
              </button>{' '}

              <span className='mu'>
                Page {page + 1} of {pages}
              </span>{' '}

              <button
                disabled={page + 1 >= pages}
                onClick={() =>
                  setPage((p) => p + 1)
                }
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
