// 필사 재료 자동 검사 (tests/validate-materials.mjs) as a unit test: 240 = 12 situations × 20, no problems.
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateMaterials, PER_CATEGORY } from '../validate-materials.mjs';
import { CATEGORIES, MATERIALS, MATERIAL_BY_ID, CATEGORY_LABEL } from '../../js/materials.js';

test('materials: 240 (12 × 20), ids unique, fields complete, no Hangul in English, 2–4 sentences, 15–45 words, no repeated sentence', () => {
  const { errors, stats } = validateMaterials(MATERIALS, CATEGORIES);
  assert.deepEqual(errors, []);
  assert.equal(stats.total, 240);
  assert.equal(CATEGORIES.length, 12);
  for (const c of CATEGORIES) assert.equal(stats.perCat[c.id], PER_CATEGORY, c.id);
  assert.equal(Object.keys(MATERIAL_BY_ID).length, 240);
  for (const c of CATEGORIES) assert.ok(CATEGORY_LABEL[c.id], c.id);
});

test('validator catches problems: duplicate id, missing field, Hangul in en, too short, repeated sentence', () => {
  const base = MATERIALS.slice(0, 2).map((m) => ({ ...m }));
  const bad = [
    { ...base[0] },
    { ...base[0], en: base[0].en },
    { ...base[1], ko: '' },
    { ...base[1], id: base[1].id.replace(/\d+$/, '99'), en: 'Hi there. 안녕.' },
  ];
  const { errors } = validateMaterials(bad, CATEGORIES, { full: false });
  const all = errors.join('\n');
  assert.match(all, /id 중복/);
  assert.match(all, /ko 없음/);
  assert.match(all, /en에 한글/);
  assert.match(all, /단어 \d+개/);
  assert.match(all, /같은 문장/);
});
