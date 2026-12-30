// 필사 재료 자동 검사.
//   node tests/validate-materials.mjs              → js/materials.js 전체 (240개, 12 × 20)
//   node tests/validate-materials.mjs a.json …     → 일부 카테고리만 (있는 카테고리마다 20개)
// 실패하면 문제 목록을 찍고 exit 1.
import fs from 'node:fs';
import { splitSentences, countWords, normalizeText } from '../js/text.js';

export const PER_CATEGORY = 20;
export const LEVELS = ['중', '중상'];
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
const SPEAKER = /^([AB]): /;
const FIELDS = ['id', 'category', 'en', 'ko', 'expressions', 'note', 'level'];

export const stripSpeakers = (en) => String(en).split('\n').map((l) => l.replace(SPEAKER, '')).join('\n');
export const wordCount = (en) => countWords(stripSpeakers(en));
export const sentencesOf = (en) => splitSentences(stripSpeakers(en));

/** @returns {{errors: string[], stats: object}} */
export function validateMaterials(list, categories, { full = true } = {}) {
  const errors = [];
  const err = (m, msg) => errors.push(`${m?.id ?? '(no id)'}: ${msg}`);
  const catIds = categories.map((c) => c.id);
  if (full && list.length !== catIds.length * PER_CATEGORY) errors.push(`총 ${list.length}개 (기대 ${catIds.length * PER_CATEGORY})`);
  const ids = new Set();
  const seen = new Map(); // normalized sentence → id
  const perCat = {};
  const words = [];
  for (const m of list) {
    for (const f of FIELDS) if (m[f] === undefined || m[f] === null || m[f] === '') err(m, `${f} 없음`);
    for (const k of Object.keys(m)) if (!FIELDS.includes(k)) err(m, `모르는 항목 ${k}`);
    if (ids.has(m.id)) err(m, 'id 중복');
    ids.add(m.id);
    if (!catIds.includes(m.category)) err(m, `모르는 카테고리 ${m.category}`);
    perCat[m.category] = (perCat[m.category] || 0) + 1;
    if (!/^m_[a-z]+_\d{2}$/.test(m.id || '') || !String(m.id).startsWith(`m_${m.category}_`)) err(m, 'id 형식 (m_<category>_NN)');
    if (!LEVELS.includes(m.level)) err(m, `level "${m.level}"`);
    const en = String(m.en ?? ''), ko = String(m.ko ?? '');
    if (HANGUL.test(en)) err(m, 'en에 한글');
    if (!HANGUL.test(ko)) err(m, 'ko에 한글 없음');
    if (!HANGUL.test(String(m.note ?? ''))) err(m, 'note에 한글 없음');
    if (/^\s|\s$|  /.test(en)) err(m, 'en 공백');
    const lines = en.split('\n');
    const dialogue = SPEAKER.test(lines[0]);
    if (dialogue) {
      if (!lines.every((l) => SPEAKER.test(l))) err(m, '대화인데 화자 표시 없는 줄');
      lines.forEach((l, i) => { if (i && l[0] === lines[i - 1][0]) err(m, '같은 화자가 연달아'); });
      const kl = ko.split('\n');
      if (kl.length !== lines.length || !kl.every((l, i) => l.startsWith(lines[i].slice(0, 3)))) err(m, 'ko 화자 줄이 en과 안 맞음');
    } else if (lines.length > 1) err(m, '대화가 아닌데 여러 줄');
    const sents = sentencesOf(en);
    if (sents.length < 2 || sents.length > 4) err(m, `문장 ${sents.length}개`);
    const wc = wordCount(en);
    words.push(wc);
    if (wc < 15 || wc > 45) err(m, `단어 ${wc}개 (화자 제외)`);
    if (countWords(en) > 45) err(m, `단어 ${countWords(en)}개 (화자 포함)`);
    const ex = m.expressions;
    if (!Array.isArray(ex) || ex.length < 1 || ex.length > 2 || !ex.every((e) => typeof e === 'string' && e.trim())) err(m, 'expressions 1~2개');
    else for (const e of ex) if (!en.toLowerCase().includes(e.toLowerCase())) err(m, `표현 "${e}"이 en에 없음`);
    for (const s of sents) {
      const k = normalizeText(s);
      if (seen.has(k)) err(m, `같은 문장 "${s}" (${seen.get(k)})`);
      else seen.set(k, m.id);
    }
  }
  for (const c of catIds) {
    if ((full || perCat[c]) && perCat[c] !== PER_CATEGORY) errors.push(`${c}: ${perCat[c] || 0}개 (기대 ${PER_CATEGORY})`);
  }
  const levels = Object.fromEntries(LEVELS.map((l) => [l, list.filter((m) => m.level === l).length]));
  return {
    errors,
    stats: {
      total: list.length, perCat, levels,
      dialogue: list.filter((m) => SPEAKER.test(m.en)).length,
      words: words.length ? { min: Math.min(...words), max: Math.max(...words), avg: +(words.reduce((a, b) => a + b, 0) / words.length).toFixed(1) } : null,
      sentences: seen.size,
    },
  };
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const { CATEGORIES, MATERIALS } = await import('../js/materials.js').catch(() => ({}));
  const files = process.argv.slice(2);
  if (!CATEGORIES) { console.error('js/materials.js 없음'); process.exit(1); }
  const list = files.length ? files.flatMap((f) => JSON.parse(fs.readFileSync(f, 'utf8'))) : MATERIALS;
  const { errors, stats } = validateMaterials(list, CATEGORIES, { full: !files.length });
  console.log(JSON.stringify(stats));
  if (errors.length) { console.log(`FAIL ${errors.length}\n${errors.join('\n')}`); process.exit(1); }
  console.log('PASS');
}
