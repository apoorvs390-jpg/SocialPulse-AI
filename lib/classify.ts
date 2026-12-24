export type KW = {
  keyword: string;
  is_excluded: boolean;
  kind?: string | null;
};

export type Topic = {
  id: string;
  name_hi: string;
  topic_keywords?: KW[] | null;
};

export type Compiled = {
  id: string;
  terms: string[];
  wterms: { t: string; w: number }[];
  excluded: string[];
};

const N = (x: string) =>
  x
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\u200C\u200D\uFEFF]/g, '')
    .replace(/\s+/gu, ' ')
    .trim();

const WORD_START = new RegExp(
  '^[\\p{L}\\p{M}\\p{N}\\p{Pc}]',
  'u'
);

const WORD_END = new RegExp(
  '[\\p{L}\\p{M}\\p{N}\\p{Pc}]$',
  'u'
);

function hasWholeTerm(
  hay: string,
  term: string
): boolean {
  if (!term) return false;

  let from = 0;

  while (from <= hay.length - term.length) {
    const i = hay.indexOf(term, from);

    if (i === -1) return false;

    const end = i + term.length;

    const leftOk =
      i === 0 || !WORD_END.test(hay.slice(0, i));

    const rightOk =
      end === hay.length ||
      !WORD_START.test(hay.slice(end));

    if (leftOk && rightOk) {
      return true;
    }

    from = i + 1;
  }

  return false;
}

export async function loadTopics(
  s: any
): Promise<Topic[]> {
  let r = await s
    .from('topics')
    .select(
      'id,name_hi,topic_keywords(keyword,is_excluded,kind)'
    )
    .eq('is_active', true);

  // Compatible with databases without keyword kind.
  if (r.error) {
    r = await s
      .from('topics')
      .select(
        'id,name_hi,topic_keywords(keyword,is_excluded)'
      )
      .eq('is_active', true);
  }

  if (r.error) {
    console.error(
      '[classify] cannot load topics:',
      r.error.message
    );
    return [];
  }

  return r.data || [];
}

export function compileTopics(
  topics: Topic[]
): Compiled[] {
  return topics.map((t) => {
    const kws = t.topic_keywords || [];
    const weights = new Map<string, number>();

    const add = (raw: string, weight: number) => {
      const k = N(raw);

      if (k.length >= 2) {
        weights.set(
          k,
          Math.max(weights.get(k) ?? 0, weight)
        );
      }
    };

    t.name_hi
      .split('[')[0]
      .split(/[,/()-]+/)
      .map((x) => x.trim())
      .filter((x) => x.length >= 3)
      .forEach((x) => add(x, 0.5));

    kws
      .filter(
        (k) =>
          !k.is_excluded &&
          k.kind !== 'hashtag'
      )
      .forEach((k) =>
        add(
          k.keyword,
          N(k.keyword).includes(' ') ? 1 : 0.7
        )
      );

    const wterms = [...weights].map(
      ([term, weight]) => ({
        t: term,
        w: weight
      })
    );

    const excluded = [
      ...new Set(
        kws
          .filter((k) => k.is_excluded)
          .map((k) => N(k.keyword))
          .filter(Boolean)
      )
    ];

    return {
      id: t.id,
      terms: wterms.map((x) => x.t),
      wterms,
      excluded
    };
  });
}

export function matchTopics(
  compiled: Compiled[],
  text: string
) {
  const hay = N(text);

  const rows: {
    topic_id: string;
    score: number;
    matched_terms: string[];
    is_primary: boolean;
  }[] = [];

  for (const t of compiled) {
    if (
      t.excluded.some((x) =>
        hasWholeTerm(hay, x)
      )
    ) {
      continue;
    }

    const matches = [
      ...new Set(
        t.terms.filter((x) =>
          hasWholeTerm(hay, x)
        )
      )
    ];

    if (matches.length) {
      rows.push({
        topic_id: t.id,
        score: matches.length,
        matched_terms: matches,
        is_primary: false
      });
    }
  }

  rows.sort((a, b) => b.score - a.score);

  if (rows[0]) {
    rows[0].is_primary = true;
  }

  return rows;
}

export async function classifyWith(
  s: any,
  newsId: string,
  text: string
) {
  const rows = matchTopics(
    compileTopics(await loadTopics(s)),
    text
  ).map((r) => ({
    news_id: newsId,
    ...r
  }));

  await s
    .from('news_topic_matches')
    .delete()
    .eq('news_id', newsId);

  if (rows.length) {
    await s
      .from('news_topic_matches')
      .insert(rows);
  }
}