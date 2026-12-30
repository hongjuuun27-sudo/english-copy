// 필사: material text helpers (speaker labels, sentences) and the side-by-side check.
// Pure functions only — no storage, no network.
import { splitSentences, countWords } from './text.js';

// Dialogue lines start with a speaker label ("A: ", "B: "). The learner does not have to type it.
const SPEAKER_LINE = /^([AB]): /;

/** Sentences of a material, each with its speaker (dialogue) or null; a line with several sentences keeps its speaker on each. */
export function materialSentences(en) {
  const out = [];
  for (const line of String(en ?? '').split('\n')) {
    const m = line.match(SPEAKER_LINE);
    const speaker = m ? m[1] : null;
    for (const s of splitSentences(m ? line.slice(m[0].length) : line)) out.push({ speaker, text: s });
  }
  return out;
}

/** Text without speaker labels (for reading aloud and word counts). */
export const stripSpeakers = (en) => String(en ?? '').split('\n').map((l) => l.replace(SPEAKER_LINE, '')).join('\n');
export const materialWordCount = (en) => countWords(stripSpeakers(en));

// ---------------------------------------------------------------- comparison
const WORD_RE = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu;
const normWord = (w) => w.toLowerCase().replace(/’/g, "'");

/**
 * A lone "A" / "B" right before a colon, at the start or after a space: a speaker label, not a word.
 * Covers labels at line starts in the original and labels the learner may type anywhere (one line, lower case).
 */
const isSpeakerLabel = (str, m) => /^[ab]$/i.test(m[0]) && str[m.index + 1] === ':'
  && (m.index === 0 || /\s/.test(str[m.index - 1])) && (m.index + 2 >= str.length || /\s/.test(str[m.index + 2]));

/** Words + the text between them (kept so rendering preserves punctuation and spacing). Speaker labels are separators (`speaker`). */
export function copyTokens(s) {
  const str = String(s ?? '');
  const out = [];
  let last = 0;
  for (const m of str.matchAll(WORD_RE)) {
    if (m.index > last) out.push({ sep: true, text: str.slice(last, m.index) });
    if (isSpeakerLabel(str, m)) out.push({ sep: true, speaker: true, text: m[0] });
    else out.push({ sep: false, text: m[0], norm: normWord(m[0]) });
    last = m.index + m[0].length;
  }
  if (last < str.length) out.push({ sep: true, text: str.slice(last) });
  return out;
}

/** Optimal string alignment distance (Levenshtein + adjacent transposition). */
export function editDistance(a, b) {
  const n = a.length, m = b.length;
  const d = Array.from({ length: n + 1 }, (_, i) => [i, ...Array(m).fill(0)]);
  for (let j = 0; j <= m; j++) d[0][j] = j;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[n][m];
}

/** Is `typed` a misspelling of `orig` (rather than a different word)? */
export function isMisspelling(orig, typed) {
  if (orig === typed) return false;
  const L = Math.max(orig.length, typed.length);
  const allowed = L <= 4 ? 1 : L <= 8 ? 2 : 3;
  return editDistance(orig, typed) <= allowed;
}

/** Align a gap (original words O vs typed words T with no exact matches between them). */
function alignGap(O, T) {
  const n = O.length, m = T.length;
  const cost = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n; i >= 0; i--) {
    for (let j = m; j >= 0; j--) {
      if (i === n) cost[i][j] = m - j;
      else if (j === m) cost[i][j] = n - i;
      else {
        let c = Math.min(cost[i + 1][j] + 1, cost[i][j + 1] + 1);
        if (isMisspelling(O[i], T[j])) c = Math.min(c, cost[i + 1][j + 1] + 1);
        cost[i][j] = c;
      }
    }
  }
  const ops = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && isMisspelling(O[i], T[j]) && cost[i][j] === cost[i + 1][j + 1] + 1) { ops.push(['typo', i++, j++]); continue; }
    if (i < n && (j === m || cost[i][j] === cost[i + 1][j] + 1)) { ops.push(['missing', i++, -1]); continue; }
    ops.push(['extra', -1, j++]);
  }
  return ops;
}

/**
 * Compare the learner's copy with the original. Only three things are marked:
 * misspelled words (typo), words left out (missing) and words added (extra).
 * Case and punctuation are ignored. Original words after the last word the
 * learner reached are "rest" (not written yet), not mistakes. No score.
 */
export function compareCopy(original, typed) {
  const ot = copyTokens(original);
  const tt = copyTokens(typed);
  const ow = ot.filter((t) => !t.sep);
  const tw = tt.filter((t) => !t.sep);
  const A = ow.map((t) => t.norm), B = tw.map((t) => t.norm);
  const n = A.length, m = B.length;
  const om = new Array(n).fill('missing');
  const tm = new Array(m).fill('extra');
  const typoOf = new Array(n).fill(null);
  if (n * m <= 1_000_000) {
    const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const pairs = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (A[i] === B[j]) { pairs.push([i++, j++]); } else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++;
    }
    pairs.push([n, m]);
    let pi = 0, pj = 0;
    for (const [mi, mj] of pairs) {
      for (const [op, a, b] of alignGap(A.slice(pi, mi), B.slice(pj, mj))) {
        if (op === 'typo') { om[pi + a] = 'typo'; tm[pj + b] = 'typo'; typoOf[pi + a] = tw[pj + b].text; }
      }
      if (mi < n) { om[mi] = 'ok'; tm[mj] = 'ok'; }
      pi = mi + 1; pj = mj + 1;
    }
  }
  let reached = -1;
  om.forEach((k, i) => { if (k === 'ok' || k === 'typo') reached = i; });
  // Missing words right before the end of a typed text that stops early are "not yet written".
  for (let i = reached + 1; i < n; i++) if (om[i] === 'missing') om[i] = 'rest';

  let wi = 0, ti = 0;
  const origOut = ot.map((t) => (t.sep ? t : { ...t, mark: om[wi], typed: typoOf[wi++] }));
  const typedOut = tt.map((t) => (t.sep ? t : { ...t, mark: tm[ti++] }));
  const typos = origOut.filter((t) => t.mark === 'typo').map((t) => ({ orig: t.text, typed: t.typed }));
  const count = (k) => om.filter((x) => x === k).length;
  return {
    orig: origOut, typed: typedOut, typos,
    missing: count('missing'), rest: count('rest'), extra: tm.filter((x) => x === 'extra').length,
    identical: m > 0 && om.every((x) => x === 'ok') && tm.every((x) => x === 'ok'),
  };
}
