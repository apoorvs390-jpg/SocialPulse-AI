import { hasTerm } from '@/lib/relevance';

// Transparent, deterministic lexicon (event words only). It never looks at religion, community, party or person names.
// It is a free fallback, NOT AI: results carry method 'lexicon' and uncertain cases stay 'unclassified'.
const POS_EN = ['inaugurated', 'inaugurates', 'launched', 'launches', 'wins', 'won', 'victory', 'celebrates', 'celebrated', 'success', 'successful', 'award', 'awarded', 'honoured', 'honored', 'growth', 'boost', 'relief', 'rescued', 'milestone', 'approved', 'historic', 'welcomed', 'progress', 'restored', 'donated', 'achievement', 'achieves', 'achieved', 'improves', 'improved', 'celebration'];
const NEG_EN = ['killed', 'kills', 'dead', 'death', 'dies', 'died', 'attack', 'attacked', 'blast', 'explosion', 'terror', 'violence', 'violent', 'riot', 'clash', 'clashes', 'arrested', 'fraud', 'scam', 'corruption', 'crisis', 'accident', 'crash', 'collapse', 'injured', 'threat', 'banned', 'flood', 'shortage', 'decline', 'slump', 'murder', 'lynching', 'stampede'];
const POS_HI = ['उद्घाटन', 'शुभारंभ', 'सम्मानित', 'जीत', 'विजय', 'सफलता', 'उपलब्धि', 'राहत', 'ऐतिहासिक', 'स्वागत', 'प्रगति', 'पुरस्कार', 'महोत्सव', 'लोकार्पण', 'सराहना'];
const NEG_HI = ['हत्या', 'मौत', 'हमला', 'धमाका', 'आतंकी', 'हिंसा', 'दंगा', 'झड़प', 'गिरफ्तार', 'घोटाला', 'भ्रष्टाचार', 'संकट', 'हादसा', 'दुर्घटना', 'घायल', 'बाढ़', 'खतरा', 'प्रतिबंध', 'लिंचिंग', 'भगदड़'];
const NEGATORS = new Set(['no', 'not', 'never', 'without', 'nor', 'zero']);
const isAscii = (t: string) => [...t].every((c) => c.charCodeAt(0) < 128);

export type Sentiment = { label: 'positive' | 'negative' | 'neutral' | 'unclassified'; evidence: string[]; method: 'lexicon' };

function hits(text: string, list: string[]): { term: string; negated: boolean }[] {
  const toks = text.split(/[^a-z0-9]+/).filter(Boolean), out: { term: string; negated: boolean }[] = [];
  for (const t of list) {
    if (isAscii(t)) { const i = toks.indexOf(t); if (i >= 0) out.push({ term: t, negated: toks.slice(Math.max(0, i - 2), i).some((x) => NEGATORS.has(x)) }); }
    else if (hasTerm(text, t)) out.push({ term: t, negated: false });
  }
  return out.filter((h) => !h.negated);   // "no casualties" must not count as negative
}

// Title hits weigh 2, body hits 1. A label needs total weight >= 2 and a margin >= 2; mixed evidence is 'neutral'; no evidence is 'unclassified'.
export function classifySentiment(title: string, body: string): Sentiment {
  const T = title.normalize('NFC').toLowerCase(), B = body.normalize('NFC').toLowerCase();
  let pos = 0, neg = 0; const ev: string[] = [];
  for (const [txt, w] of [[T, 2], [B, 1]] as [string, number][]) {
    for (const h of hits(txt, [...POS_EN, ...POS_HI])) { pos += w; ev.push('+' + h.term); }
    for (const h of hits(txt, [...NEG_EN, ...NEG_HI])) { neg += w; ev.push('-' + h.term); }
  }
  if (pos + neg === 0) return { label: 'unclassified', evidence: [], method: 'lexicon' };
  if (pos + neg < 2) return { label: 'unclassified', evidence: ev, method: 'lexicon' };
  if (pos - neg >= 2) return { label: 'positive', evidence: ev, method: 'lexicon' };
  if (neg - pos >= 2) return { label: 'negative', evidence: ev, method: 'lexicon' };
  return { label: 'neutral', evidence: ev, method: 'lexicon' };
}
