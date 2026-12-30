// Text helpers: normalization, sentence split, word-level diff.

/** Normalize for duplicate detection: lowercase, strip punctuation/extra spaces. */
export function normalizeText(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/\bcan't\b/g, 'can not').replace(/\bwon't\b/g, 'will not').replace(/n't\b/g, ' not')
    .replace(/'re\b/g, ' are').replace(/'m\b/g, ' am').replace(/'ll\b/g, ' will').replace(/'ve\b/g, ' have').replace(/'d\b/g, ' would')
    .replace(/\b(what|it|that|there|he|she|who|where|how|here)'s\b/g, '$1 is')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ABBR = /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|U\.S|a\.m|p\.m)\.$/i;

/** Split English text into sentences (keeps terminal punctuation). */
export function splitSentences(text) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return [];
  const out = [];
  let buf = '';
  for (let i = 0; i < s.length; i++) {
    buf += s[i];
    if (/[.!?…]/.test(s[i])) {
      const runStart = buf.length - 1;
      // swallow closing quotes/brackets and repeated punctuation
      while (i + 1 < s.length && /[.!?…"'”’)\]]/.test(s[i + 1])) buf += s[++i];
      const next = s[i + 1];
      // "I was tired... but I went." — an ellipsis followed by a lower-case word
      // continues the same sentence.
      const ellipsis = /\.\.|…/.test(buf.slice(runStart));
      const continues = ellipsis && /^ [a-z]/.test(s.slice(i + 1, i + 3));
      if (next === undefined || (next === ' ' && !continues && !ABBR.test(buf.trim()))) {
        out.push(buf.trim());
        buf = '';
      }
    }
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

export function countWords(text) {
  const m = String(text ?? '').match(/[A-Za-z0-9À-ɏ']+/g);
  return m ? m.length : 0;
}

const tokenize = (s) => String(s ?? '').match(/\s+|[\p{L}\p{N}'’-]+|[^\s\p{L}\p{N}]/gu) || [];

/**
 * Word-level diff (LCS). Returns [{type:'same'|'del'|'ins', text}], whitespace
 * attached to neighbors so rendering preserves spacing.
 */
export function wordDiff(a, b) {
  const A = tokenize(a), B = tokenize(b);
  const n = A.length, m = B.length;
  // guard against pathological sizes (single sentences are small)
  if (n * m > 400_000) return [{ type: 'del', text: a }, { type: 'ins', text: b }];
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ops = [];
  const push = (type, text) => {
    const last = ops[ops.length - 1];
    if (last && last.type === type) last.text += text; else ops.push({ type, text });
  };
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { push('same', A[i]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) push('del', A[i++]);
    else push('ins', B[j++]);
  }
  while (i < n) push('del', A[i++]);
  while (j < m) push('ins', B[j++]);
  return ops;
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
