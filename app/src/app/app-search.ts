import type { AppEntry } from './protocol';

export type AppMatch = { app: AppEntry; ranges: [number, number][] };

/** A name made easy to compare. `text[i]` came from the original letters `from[i]`..`to[i]`; `words` are the places in `text` where a word starts. */
type Folded = { text: string; from: number[]; to: number[]; words: number[] };

const letters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const byName = new Intl.Collator(undefined, { sensitivity: 'base' });
const ALNUM = /[\p{L}\p{N}]/u;
// Letters that stay apart after Unicode decomposition but count as the same here: ى ي, ة ه, Persian ک ی, and a few Latin ones.
const SAME: Record<string, string> = { ى: 'ي', ی: 'ي', ة: 'ه', ک: 'ك', ٱ: 'ا', ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ł: 'l', ı: 'i', ς: 'σ' };

/** One visible letter without case, accents, vowel marks or stretching: "É" gives "e", "آ" gives "ا", "ﬁ" gives "fi". */
function foldLetter(s: string): string {
  let out = '';
  for (const c of s.normalize('NFKD').toLowerCase().replace(/[\p{M}\p{Cf}ـ]/gu, '')) out += SAME[c] ?? c;
  return out;
}

function fold(s: string, symbols: boolean): Folded {
  const out: Folded = { text: '', from: [], to: [], words: [] };
  let start = true; // the next letter starts a word
  for (const { segment, index } of letters.segment(s)) {
    const all = foldLetter(segment);
    const kept = symbols ? all.replace(/\s/g, '') : all.replace(/[^\p{L}\p{N}]/gu, '');
    if (!kept) {
      if (all && !/^['’]$/.test(all)) start = true; // a space or a skipped symbol, but not the ' in "Let's"
      continue;
    }
    if (start || !ALNUM.test(out.text.slice(-1)) && ALNUM.test(kept)) out.words.push(out.text.length);
    start = false;
    out.text += kept;
    for (let i = 0; i < kept.length; i++) { out.from.push(index); out.to.push(index + segment.length); }
  }
  return out;
}

// Names are folded once, not on every letter typed.
const cache = new Map<string, Folded>();
function folded(name: string, symbols: boolean): Folded {
  const key = (symbols ? '1' : '0') + name;
  let f = cache.get(key);
  if (!f) {
    if (cache.size > 2000) cache.clear();
    cache.set(key, (f = fold(name, symbols)));
  }
  return f;
}

type Span = [number, number]; // in the folded text

/** `q` as the beginnings of neighbouring words: "vsc" and "vscode" both fit Visual Studio Code. */
function initials(f: Folded, q: string): Span[] | null {
  const dead = new Set<number>(); // word and position already tried without luck
  const from = (w: number, at: number): Span[] | null => {
    if (at === q.length) return [];
    const key = w * (q.length + 1) + at;
    if (w >= f.words.length || dead.has(key)) return null;
    const start = f.words[w], end = f.words[w + 1] ?? f.text.length;
    for (let n = 1; start + n <= end && at + n <= q.length && f.text[start + n - 1] === q[at + n - 1]; n++) {
      const rest = from(w + 1, at + n);
      if (rest) return [[start, start + n], ...rest];
    }
    dead.add(key);
    return null;
  };
  for (let w = 0; w < f.words.length; w++) { const m = from(w, 0); if (m) return m; }
  return null;
}

/** Where a beginning of `text` (read from `s`) that is `q` with at most one typo ends, or -1. */
function nearEnd(text: string, s: number, q: string): number {
  let i = 0;
  while (i < q.length && text[s + i] === q[i]) i++;
  if (i === q.length) return s + i;
  const rest = (qAt: number, tAt: number) => text.startsWith(q.slice(qAt), tAt);
  const t = s + i;
  if (t < text.length && rest(i, t + 1)) return t + 1 + q.length - i;                               // a letter is missing
  if (i + 1 < q.length && text[t] === q[i + 1] && text[t + 1] === q[i] && rest(i + 2, t + 2)) return s + q.length; // two are swapped
  if (t < text.length && rest(i + 1, t + 1)) return s + q.length;                                   // one is wrong
  if (rest(i + 1, t)) return s + q.length - 1;                                                      // one too many
  return -1;
}

const forgiving = (q: string) => (q.match(/\p{L}/gu)?.length ?? 0) >= 4;

function near(f: Folded, q: string, words: string[]): Span[] | null {
  const find = (part: string): Span | null => {
    for (const s of f.words) {
      const end = forgiving(part) ? nearEnd(f.text, s, part) : f.text.startsWith(part, s) ? s + part.length : -1;
      if (end > s) return [s, end];
    }
    return null;
  };
  const whole = forgiving(q) ? find(q) : null;
  if (whole) return [whole];
  if (words.length < 2) return null;
  const parts: Span[] = [];
  for (const w of words) { const m = find(w); if (!m) return null; parts.push(m); }
  return parts.sort((a, b) => a[0] - b[0]);
}

/** How well a name fits (0 is best) and which of its folded letters did, or null. */
function match(f: Folded, q: string, words: string[]): { rank: number; spans: Span[] } | null {
  const one = (rank: number, at: number) => ({ rank, spans: [[at, at + q.length]] as Span[] });
  const at = f.text.indexOf(q);
  if (at === 0) return one(0, 0);
  if (at > 0) {
    const word = f.words.find((s) => f.text.startsWith(q, s));
    if (word !== undefined) return one(1, word);
  }
  const first = initials(f, q);
  if (first) return { rank: 2, spans: first };
  if (at > 0) return one(3, at);
  const close = near(f, q, words);
  return close && { rank: 4, spans: close };
}

/** Folded places back to places in the original name, joined where they touch. */
function toRanges(f: Folded, spans: Span[]): [number, number][] {
  const out: [number, number][] = [];
  for (const [a, b] of spans) {
    for (let i = a; i < b; i++) {
      const last = out[out.length - 1];
      if (last && f.from[i] <= last[1]) last[1] = Math.max(last[1], f.to[i]);
      else out.push([f.from[i], f.to[i]]);
    }
  }
  return out;
}

/**
 * The programs that fit what was typed, best first: the name starts with it, a word starts with it, initials, contains it, near match.
 * `ranges` are the matched letters in the original name. An empty query gives everything by name.
 */
export function searchApps(list: AppEntry[], query: string): AppMatch[] {
  const sorted = (l: { app: AppEntry; rank: number; ranges: [number, number][] }[]): AppMatch[] =>
    l.sort((a, b) => a.rank - b.rank || byName.compare(a.app.name, b.app.name)).map(({ app, ranges }) => ({ app, ranges }));
  const plain = fold(query, false).text;
  const full = fold(query, true).text;
  if (!full) return sorted(list.map((app) => ({ app, rank: 0, ranges: [] })));
  const symbols = full !== plain; // "c++" means the symbols; "7zip" finds 7-Zip
  const words = query.split(/\s+/).map((w) => fold(w, symbols).text).filter(Boolean);
  const out: { app: AppEntry; rank: number; ranges: [number, number][] }[] = [];
  for (const app of list) {
    const f = folded(app.name, symbols);
    const m = match(f, full, words);
    if (m) out.push({ app, rank: m.rank, ranges: toRanges(f, m.spans) });
  }
  return sorted(out);
}

/** What stands in for a missing icon. */
export function firstLetter(name: string): string {
  for (const { segment } of letters.segment(name.trim())) return segment.toUpperCase();
  return '?';
}
