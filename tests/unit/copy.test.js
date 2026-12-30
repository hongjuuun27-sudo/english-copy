// 필사: comparison marks (incl. dialogue speaker labels) and material sentences.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compareCopy, copyTokens, editDistance, materialSentences, stripSpeakers, materialWordCount } from '../../js/copy.js';
import { MATERIALS } from '../../js/materials.js';

// ---------------------------------------------------------------- comparison
const marks = (toks) => toks.filter((t) => !t.sep).map((t) => `${t.text}:${t.mark}`);

test('compare: misspelled, missing and added words are marked; case and punctuation are ignored', () => {
  const o = 'I said to the agent, "I\'d like a window seat, if possible." She smiled.';
  const r = compareCopy(o, 'i said to the agnet "I\'d like a big window seat if possible" She smiled');
  assert.deepEqual(r.typos, [{ orig: 'agent', typed: 'agnet' }]);
  assert.equal(r.extra, 1);
  assert.equal(r.missing, 0);
  assert.ok(marks(r.typed).includes('big:extra'));
  const r2 = compareCopy(o, 'I said the agent, I\'d like a window seat, if possible. She smiled.');
  assert.equal(r2.missing, 1);
  assert.ok(marks(r2.orig).includes('to:missing'));
  assert.equal(r2.typos.length + r2.extra, 0);
});

test('compare: identical text (ignoring case/punctuation) is "identical"; unwritten tail is "rest", not missing', () => {
  assert.equal(compareCopy('Hello, there! How are you?', 'hello there how are you').identical, true);
  const r = compareCopy('One two three. Four five six.', 'One two three.');
  assert.equal(r.missing, 0);
  assert.equal(r.rest, 3);
  assert.equal(r.identical, false);
  const empty = compareCopy('One two.', '');
  assert.equal(empty.rest, 2);
  assert.equal(empty.missing, 0);
});

test('compare: a different word is missing + added, not a "spelling" mistake; transpositions are typos', () => {
  const r = compareCopy('I told her.', 'I to her.');
  assert.equal(r.typos.length, 0);
  assert.equal(r.missing, 1);
  assert.equal(r.extra, 1);
  const t = compareCopy('the receipt', 'teh reciept');
  assert.deepEqual(t.typos.map((x) => x.typed), ['teh', 'reciept']);
  assert.equal(editDistance('teh', 'the'), 1);
});

test('compare: rendering tokens keep every character of both texts (punctuation and spacing preserved)', () => {
  const o = 'Wait — "Could you help me?" she asked.\nYes.';
  const ty = 'Wait, could you hepl me? she askd.';
  const r = compareCopy(o, ty);
  assert.equal(r.orig.map((t) => t.text).join(''), o);
  assert.equal(r.typed.map((t) => t.text).join(''), ty);
});

// ---------------------------------------------------------------- dialogue speaker labels
const dlg = 'A: Are you free on Friday?\nB: I think so. What did you have in mind?';

test('speaker labels: typing only the words (no "A:"/"B:") is identical, nothing missing', () => {
  const r = compareCopy(dlg, 'Are you free on Friday?\nI think so. What did you have in mind?');
  assert.equal(r.identical, true);
  assert.equal(r.missing, 0);
  assert.equal(r.extra, 0);
  assert.ok(r.orig.filter((t) => t.speaker).map((t) => t.text).join() === 'A,B');
});

test('speaker labels: typed labels (own lines, one line, lower case) are not extra words either', () => {
  for (const typed of [dlg, dlg.replace('\n', ' '), 'a: are you free on friday? b: i think so. what did you have in mind?']) {
    const r = compareCopy(dlg, typed);
    assert.equal(r.identical, true, typed);
  }
});

test('speaker labels: only a lone A/B before a colon is a label; "A used car" and "Plan B" are words', () => {
  assert.deepEqual(copyTokens('A used car.').filter((t) => !t.sep).map((t) => t.text), ['A', 'used', 'car']);
  assert.deepEqual(copyTokens('Plan B is fine').filter((t) => !t.sep).map((t) => t.text), ['Plan', 'B', 'is', 'fine']);
  const r = compareCopy('A: I bought a used car.', 'I bought used car.');
  assert.equal(r.missing, 1);
  assert.ok(marks(r.orig).includes('a:missing'));
});

test('every material: its words without labels compare as identical; sentences keep the speaker', () => {
  for (const m of MATERIALS) {
    assert.equal(compareCopy(m.en, stripSpeakers(m.en)).identical, true, m.id);
    const sents = materialSentences(m.en);
    assert.ok(sents.length >= 2 && sents.length <= 4, m.id);
    if (/^A: /.test(m.en)) assert.ok(sents.every((s) => s.speaker === 'A' || s.speaker === 'B'), m.id);
    else assert.ok(sents.every((s) => s.speaker === null), m.id);
    assert.ok(sents.every((s) => !/^[AB]: /.test(s.text)), m.id);
  }
  assert.equal(materialWordCount('A: Hi there.\nB: Hello.'), 3);
});
