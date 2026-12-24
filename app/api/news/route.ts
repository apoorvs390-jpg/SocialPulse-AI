
import { NextResponse } from 'next/server';
import { sb } from '@/lib/supabase-server';
import { svc, sameOrigin } from '@/lib/admin';
import { compileTopics, matchTopics } from '@/lib/classify';

const SENT = [
  'positive',
  'negative',
  'neutral',
  'unclassified'
];

const PLAT = [
  'Manual',
  'RSS',
  'Facebook',
  'Instagram',
  'X'
];

const BATCH_SIZE = 50;

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(message: string, status = 400) {
  return NextResponse.json(
    { error: message },
    { status }
  );
}

async function guard() {
  const s = sb();

  const {
    data: { user }
  } = await s.auth.getUser();

  if (!user) {
    return { err: fail('Not signed in', 401) };
  }

  const { data: p, error } = await s
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single();

  if (
    error ||
    !p ||
    !['admin', 'editor'].includes(p.role)
  ) {
    return {
      err: fail('Editor or admin role required', 403)
    };
  }

  return {
    s,
    user,
    role: p.role
  };
}

function clean(b: any) {
  const title = String(b?.title ?? '').trim();

  if (!title || title.length > 500) {
    return {
      error: 'Headline is required (max 500 chars)'
    };
  }

  const url = String(b?.url ?? '').trim();

  if (url) {
    try {
      if (
        !['http:', 'https:'].includes(
          new URL(url).protocol
        )
      ) {
        throw new Error('Invalid protocol');
      }
    } catch {
      return {
        error: 'URL must be a valid http(s) link'
      };
    }
  }

  const sentiment = SENT.includes(b?.sentiment)
    ? b.sentiment
    : 'unclassified';

  const platform = PLAT.includes(b?.platform)
    ? b.platform
    : 'Manual';

  return {
    v: {
      title,
      body: String(b?.body ?? '').slice(0, 20000),
      source:
        String(b?.source ?? '').trim().slice(0, 200) ||
        'Manual',
      url: url || null,
      sentiment,
      platform
    }
  };
}

// Load topics with explicit error checking.
// Never erase matches if topic loading fails.
async function getCompiledTopics(service: any) {
  const { data, error } = await service
    .from('topics')
    .select(
      'id,name_hi,topic_keywords(keyword,is_excluded)'
    )
    .eq('is_active', true)
    .order('position', { ascending: true })
    .order('id', { ascending: true });

  if (error) {
    throw new Error('Could not load active topics');
  }

  if (!data?.length) {
    throw new Error('No active topics configured');
  }

  const compiled = compileTopics(data);

  if (!compiled.some((t) => t.terms.length > 0)) {
    throw new Error('No valid matching terms configured');
  }

  return compiled;
}

// Shared classification function for manual edits
// and bulk reclassification.
async function replaceMatches(
  service: any,
  articles: any[],
  compiled: ReturnType<typeof compileTopics>
) {
  if (!articles.length) {
    return {
      processed: 0,
      classified: 0,
      matches: 0
    };
  }

  const payload = articles.map((article) => ({
    news_id: article.id,
    title: article.title,
    body: article.body ?? null,

    matches: matchTopics(
      compiled,
      `${article.title || ''} ${article.body || ''}`
    )
  }));

  const { data, error } = await service.rpc(
    'replace_news_topic_matches_batch_v1',
    {
      p_items: payload
    }
  );

  if (error) {
    console.error(
      '[news classification] database error:',
      error.message
    );

    throw new Error(
      'Topic replacement failed. Existing batch preserved.'
    );
  }

  if (Number(data) !== articles.length) {
    throw new Error(
      'Unexpected classification result'
    );
  }

  return {
    processed: articles.length,

    classified: payload.filter(
      (x) => x.matches.length > 0
    ).length,

    matches: payload.reduce(
      (sum, x) => sum + x.matches.length,
      0
    )
  };
}

async function classifySavedArticle(article: any) {
  const service = svc();
  const compiled = await getCompiledTopics(service);

  return replaceMatches(
    service,
    [article],
    compiled
  );
}

// Admin-only bulk reclassification.
async function reclassifyBatch(b: any) {
  const cursor = b?.cursor ?? null;

  if (
    cursor !== null &&
    (typeof cursor !== 'string' ||
      !UUID.test(cursor))
  ) {
    return fail('Invalid pagination cursor');
  }

  try {
    const service = svc();

    const compiled =
      await getCompiledTopics(service);

    let query = service
      .from('news_items')
      .select('id,title,body', {
        count: 'exact'
      })
      .order('id', { ascending: true })
      .limit(BATCH_SIZE + 1);

    if (cursor) {
      query = query.gt('id', cursor);
    }

    const { data, error, count } = await query;

    if (error) {
      throw new Error(
        'Unable to retrieve news for classification'
      );
    }

    const rows = data || [];

    const articles = rows.slice(0, BATCH_SIZE);

    const result = await replaceMatches(
      service,
      articles,
      compiled
    );

    const done = rows.length <= BATCH_SIZE;

    return NextResponse.json({
      ok: true,
      processed: result.processed,
      classified: result.classified,
      matches: result.matches,
      total: cursor ? null : count,
      done,

      nextCursor:
        !done && articles.length
          ? articles[articles.length - 1].id
          : null
    });
  } catch (error: any) {
    console.error(
      '[bulk reclassification]',
      error?.message
    );

    return fail(
      'Reclassification stopped. Successfully completed batches are preserved.',
      500
    );
  }
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) {
    return fail('Invalid request origin', 403);
  }

  const g: any = await guard();

  if (g.err) return g.err;

  const b = await req.json().catch(() => null);

  if (b?.action === 'reclassify_batch') {
    if (g.role !== 'admin') {
      return fail('Admin role required', 403);
    }

    return reclassifyBatch(b);
  }

  if (b?.action) {
    return fail('Unsupported action');
  }

  const c: any = clean(b);

  if (c.error) {
    return fail(c.error);
  }

  const { data, error } = await g.s
    .from('news_items')
    .insert(c.v)
    .select('id,title,body')
    .single();

  if (error) {
    return fail(
      error.code === '23505'
        ? 'Duplicate URL: already saved'
        : error.message,
      error.code === '23505' ? 409 : 400
    );
  }

  try {
    await classifySavedArticle(data);

    return NextResponse.json({
      id: data.id,
      classified: true
    });
  } catch {
    return NextResponse.json(
      {
        id: data.id,
        saved: true,
        error:
          'News was saved, but topic classification failed. Do not create another copy; use reclassification.'
      },
      { status: 500 }
    );
  }
}

export async function PATCH(req: Request) {
  if (!sameOrigin(req)) {
    return fail('Invalid request origin', 403);
  }

  const g: any = await guard();

  if (g.err) return g.err;

  const b = await req.json().catch(() => null);

  if (
    typeof b?.id !== 'string' ||
    !UUID.test(b.id)
  ) {
    return fail('Valid news ID required');
  }

  const c: any = clean(b);

  if (c.error) {
    return fail(c.error);
  }

  const { data, error } = await g.s
    .from('news_items')
    .update(c.v)
    .eq('id', b.id)
    .select('id,title,body')
    .single();

  if (error) {
    return fail(
      error.code === '23505'
        ? 'Duplicate URL: already saved'
        : error.message,
      error.code === '23505' ? 409 : 400
    );
  }

  try {
    await classifySavedArticle(data);

    return NextResponse.json({
      id: data.id,
      classified: true
    });
  } catch {
    return NextResponse.json(
      {
        id: data.id,
        saved: true,
        error:
          'News was updated, but topic classification failed. Use reclassification.'
      },
      { status: 500 }
    );
  }
}
