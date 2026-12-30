// 필사 records (ew.copy.v2): order, drafts, checks, history, export/import, old keys untouched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCopyStore, pickMaterial, materialsIn, COPY_KEY } from '../../js/copy-store.js';
import { MATERIALS } from '../../js/materials.js';

function memLs(init = {}) {
  const mem = new Map(Object.entries(init));
  return { mem, getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
}
function clock(start = Date.parse('2026-12-30T01:00:00Z')) {
  let t = start;
  return { now: () => new Date(t), tick: (ms = 1000) => { t += ms; } };
}
const OLD = { 'ew.db.v1': '{"schema":1,"collections":{"copies":{}}}', 'ew.settings.v1': '{"apiKey":"xai-x"}' };

test('opens straight to a material; unchecked ones first, never the same one twice until all are done', () => {
  const ls = memLs(); const c = clock();
  const s = createCopyStore({ ls, now: c.now, today: () => '2026-12-30' });
  const seen = new Set();
  const first = s.current('cafe').material;
  assert.equal(first.category, 'cafe');
  seen.add(first.id);
  s.check('x');
  for (let i = 1; i < 20; i++) {
    c.tick();
    const { material } = s.next('cafe');
    assert.ok(!seen.has(material.id), `repeat at ${i}`);
    seen.add(material.id);
    s.check('x');
  }
  assert.equal(seen.size, materialsIn('cafe').length);
  // all done: oldest check first
  c.tick();
  assert.equal(s.next('cafe').material.id, first.id);
});

test('pickMaterial: random among never-checked, then oldest last check; current excluded unless alone', () => {
  const e = (materialId, checkedAt) => ({ materialId, checkedAt });
  const ids = materialsIn('phone');
  const entries = ids.slice(1).map((id, i) => e(id, `2026-12-0${(i % 9) + 1}T00:00:00Z`));
  assert.equal(pickMaterial(entries, 'phone', { rand: () => 0.99 }), ids[0]);
  const all = [...entries, e(ids[0], '2026-11-01T00:00:00Z')];
  assert.equal(pickMaterial(all, 'phone'), ids[0]);
  assert.notEqual(pickMaterial(all, 'phone', { exclude: ids[0] }), ids[0]);
  assert.equal(pickMaterial([], 'all', { rand: () => 0 }), MATERIALS[0].id);
});

test('draft: autosave keeps text; reopening shows it; [다른 거] keeps it for when that material comes back', () => {
  const ls = memLs(); const c = clock();
  const s = createCopyStore({ ls, now: c.now });
  const { material, entry } = s.current('all');
  assert.equal(entry, null);
  assert.equal(s.saveText('   '), null); // nothing typed → no record
  s.saveText('Hey, long');
  const again = createCopyStore({ ls, now: c.now }).current('all');
  assert.equal(again.material.id, material.id);
  assert.equal(again.entry.text, 'Hey, long');
  s.next('all');
  assert.notEqual(s.current('all').material.id, material.id);
  assert.equal(s.open(material.id).entry.text, 'Hey, long');
});

test('check: stores time + local day, no score; stats today/total; history grouped by day newest first', () => {
  const ls = memLs(); const c = clock();
  let day = '2026-12-29';
  const s = createCopyStore({ ls, now: c.now, today: () => day });
  s.current('all'); s.check('one');
  c.tick(); s.next('all'); s.check('two');
  day = '2026-12-30';
  c.tick(); s.next('all'); s.saveText('draft only');
  c.tick(); s.next('all'); s.check('three');
  assert.deepEqual(s.stats(), { today: 1, total: 3 });
  const h = s.history();
  assert.deepEqual(h.map((g) => [g.date, g.entries.length]), [['2026-12-30', 1], ['2026-12-29', 2]]);
  assert.ok(h.flatMap((g) => g.entries).every((e) => !('score' in e)));
  // a material written again later is a new entry; the old one stays in history
  const first = h[1].entries[1];
  s.open(first.materialId);
  assert.equal(s.current('all').entry, null);
  s.check('again');
  assert.equal(s.stats().total, 4);
});

test('category: current material kept if it belongs, else a new one from that category', () => {
  const s = createCopyStore({ ls: memLs() });
  const m = s.open('m_health_03').material;
  assert.equal(s.current('health').material.id, m.id);
  assert.equal(s.current('all').material.id, m.id);
  assert.equal(s.current('texting').material.category, 'texting');
});

test('export/import: v2 round trip merges (nothing deleted), newer copy wins, bad files rejected', () => {
  const c = clock();
  const a = createCopyStore({ ls: memLs(), now: c.now });
  a.open('m_work_01'); a.check('A text');
  c.tick(); a.open('m_work_02'); a.saveText('draft');
  const file = JSON.parse(JSON.stringify(a.exportData()));
  assert.equal(file.app, 'english-copy');
  assert.equal(file.entries.length, 2);
  const b = createCopyStore({ ls: memLs(), now: c.now });
  b.open('m_home_01'); b.check('mine');
  assert.deepEqual(b.importData(file), { added: 2, updated: 0, skipped: 0, from: 'v2' });
  assert.equal(b.entries().length, 3);
  assert.deepEqual(b.importData(file), { added: 0, updated: 0, skipped: 2, from: 'v2' });
  const edited = { ...file, entries: [{ ...file.entries[0], text: 'newer', updatedAt: '2027-01-01T00:00:00.000Z' }] };
  assert.equal(b.importData(edited).updated, 1);
  assert.equal(b.entry(file.entries[0].id).text, 'newer');
  assert.equal(b.importData({ app: 'english-writing', schema: 1, collections: {} }).added, 0); // old app file: only 필사 (none here)
  assert.throws(() => b.importData({ app: 'english-writing' }), (e) => !!e.koMessage);
  assert.throws(() => b.importData([1, 2]));
});

test('only ew.copy.v2 is written: ew.db.v1 / ew.settings.v1 stay byte-identical', () => {
  const ls = memLs(OLD);
  const s = createCopyStore({ ls });
  s.current('all'); s.saveText('hi'); s.check('hi'); s.next('all');
  s.importData(s.exportData());
  for (const [k, v] of Object.entries(OLD)) assert.equal(ls.mem.get(k), v);
  assert.deepEqual([...ls.mem.keys()].sort(), [COPY_KEY, 'ew.db.v1', 'ew.settings.v1']);
});

test('two tabs: a write merges the other tab\'s entries instead of overwriting them', () => {
  const ls = memLs(); const c = clock();
  const t1 = createCopyStore({ ls, now: c.now });
  const t2 = createCopyStore({ ls, now: c.now });
  t1.open('m_cafe_01'); t1.check('from tab 1');
  c.tick();
  t2.open('m_cafe_02'); t2.check('from tab 2');
  const fresh = createCopyStore({ ls });
  assert.equal(fresh.stats().total, 2);
  t1.reload();
  assert.equal(t1.stats().total, 2);
});

test('broken storage → empty state, unknown entries dropped', () => {
  assert.equal(createCopyStore({ ls: memLs({ [COPY_KEY]: '{oops' }) }).entries().length, 0);
  const s = createCopyStore({ ls: memLs({ [COPY_KEY]: JSON.stringify({ entries: { x: { id: 'x', materialId: 'nope' }, y: { id: 'y', materialId: 'm_cafe_01', text: 't' } } }) }) });
  assert.deepEqual(s.entries().map((e) => e.id), ['y']);
});
