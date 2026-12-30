// 4단계: 예전 앱 필사 기록 이전 (ew.db.v1 → ew.copy.v2), 예전 ElevenLabs 키, 예전/새 JSON 가져오기.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCopyStore, COPY_KEY } from '../../js/copy-store.js';
import { entriesFromV1, v1EntryId, snapshotOf } from '../../js/copy-v1.js';
import { loadSettings, saveSettings, adoptV1Key, SETTINGS_KEY } from '../../js/settings.js';
import { BANK_BY_ID } from '../../js/copy-bank.js';
import { todayLocal } from '../../js/dates.js';
import { COPIES, AI_PASSAGE, AI_PASSAGE_COPY_ONLY, EXPECTED_IDS, v1DbRaw, v1ExportFile, V1_SETTINGS_RAW } from '../fixtures/v1-copy-data.js';

function memLs(init = {}) {
  const mem = new Map(Object.entries(init));
  const writes = [];
  return { mem, writes, getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => { writes.push(k); mem.set(k, String(v)); }, removeItem: (k) => { writes.push(`-${k}`); mem.delete(k); } };
}
const NOW = () => new Date('2026-12-30T01:00:00Z');
const OLD = () => ({ 'ew.db.v1': v1DbRaw(), 'ew.settings.v1': V1_SETTINGS_RAW });
const ids = (list) => list.map((e) => e.id).sort();
const v1Of = (s) => s.entries().filter((e) => e.from === 'v1');

test('entriesFromV1: the right slots of the right days, deterministic ids', () => {
  const db = JSON.parse(v1DbRaw());
  const { entries, skipped } = entriesFromV1(db.collections);
  assert.deepEqual(ids(entries), EXPECTED_IDS);
  assert.deepEqual(skipped, { deleted: 2, noSource: 1, sameAsOriginal: 1 });
  // map (ew.db.v1) and array (export file) give the same result
  assert.deepEqual(entriesFromV1(v1ExportFile().collections).entries, entries);
  // and so does a second run
  assert.deepEqual(entriesFromV1(db.collections).entries, entries);
  assert.equal(v1EntryId('cp_2026-12-01', 'dialogue'), 'v1_cp_2026-12-01_dialogue');
});

test('entriesFromV1: text, checked day, draft state and old ids kept', () => {
  const by = Object.fromEntries(entriesFromV1(JSON.parse(v1DbRaw()).collections).entries.map((e) => [e.id, e]));
  const e1 = by['v1_cp_2026-12-01_dialogue'];
  assert.equal(e1.materialId, 'ps_bank_d01');
  assert.equal(e1.text, COPIES[0].slots.dialogue.text);
  assert.equal(e1.checkedOn, '2026-12-01');
  assert.ok(!Number.isNaN(Date.parse(e1.checkedAt)));
  assert.equal(todayLocal(new Date(e1.checkedAt)), '2026-12-01', 'check time falls on the checked local day in any time zone');
  assert.equal(e1.createdAt, '2026-12-01T00:00:00.000Z');
  assert.equal(e1.updatedAt, '2026-12-01T03:20:00.000Z');
  assert.deepEqual(e1.v1, { copyId: 'cp_2026-12-01', date: '2026-12-01', kind: 'dialogue' });
  assert.equal(e1.from, 'v1');
  // unchecked draft with text
  const d = by['v1_cp_2026-12-03_dialogue'];
  assert.equal(d.checkedAt, null); assert.equal(d.checkedOn, null);
  assert.equal(d.text, 'When I arrived at the hotel,');
  // checked with no text
  assert.equal(by['v1_cp_2026-12-10_dialogue'].text, '');
  assert.equal(by['v1_cp_2026-12-10_dialogue'].checkedOn, '2026-12-10');
  // an opened, never-written slot is not a record
  assert.ok(!by['v1_cp_2026-12-02_logic']);
  // conflict copy with different text: own entry pointing at the original day
  const c = by['v1_cp_2026-12-07~c~a9_dialogue'];
  assert.equal(c.text, 'Text typed on the phone.');
  assert.equal(c.checkedAt, null);
  assert.deepEqual(c.v1, { copyId: 'cp_2026-12-07', date: '2026-12-07', kind: 'dialogue', conflict: true });
  assert.ok(!Object.keys(by).some((id) => id.includes('~c~x1')), 'same contents as the original → no duplicate');
  assert.ok(!Object.keys(by).some((id) => id.includes('2026-12-05')), 'deleted day and its conflict copy stay out');
});

test('entriesFromV1: snapshot from copy-bank, from AI passages, and from a passage conflict copy', () => {
  const by = Object.fromEntries(entriesFromV1(JSON.parse(v1DbRaw()).collections).entries.map((e) => [e.id, e]));
  const bank = BANK_BY_ID.ps_bank_l02;
  assert.deepEqual(by['v1_cp_2026-12-03_logic'].snapshot, { title: bank.title, en: bank.text, expressions: bank.expressions, questionKo: bank.questionKo });
  assert.deepEqual(by['v1_cp_2026-12-01_dialogue'].snapshot, { title: '공항 체크인', en: BANK_BY_ID.ps_bank_d01.text, expressions: BANK_BY_ID.ps_bank_d01.expressions });
  assert.deepEqual(by['v1_cp_2026-12-04_logic'].snapshot, snapshotOf(AI_PASSAGE));
  assert.equal(by['v1_cp_2026-12-04_logic'].snapshot.questionKo, '아침 일찍 일어나는 습관이 좋을까요?');
  assert.equal(by['v1_cp_2026-12-06_dialogue'].snapshot.en, AI_PASSAGE_COPY_ONLY.text);
  // AI passages missing from the data → that record is skipped, not shown broken
  const { entries, skipped } = entriesFromV1({ copies: { [COPIES[3].id]: COPIES[3] } });
  assert.equal(entries.length, 0); assert.equal(skipped.noSource, 1);
});

test('entriesFromV1: odd input never throws', () => {
  for (const x of [null, undefined, 1, 'x', [], {}, { copies: 'x' }, { copies: [null, 1, { id: 5 }] }, { copies: { a: { id: 'a', slots: { dialogue: null } } } }]) {
    assert.deepEqual(entriesFromV1(x).entries, []);
  }
  // checkedAt stored as an ISO time (just in case) → its local day
  const iso = '2026-12-12T15:30:00.000Z';
  const [e] = entriesFromV1({ copies: [{ id: 'cp_2026-12-12', date: '2026-12-12', slots: { logic: { passageId: 'ps_bank_l01', text: 'x', checkedAt: iso } } }] }).entries;
  assert.equal(e.checkedAt, iso); assert.equal(e.checkedOn, todayLocal(new Date(iso)));
});

test('migrateV1: copies once, ew.db.v1 / ew.settings.v1 byte-identical, never written', () => {
  const old = OLD();
  const ls = memLs(old);
  const s = createCopyStore({ ls, now: NOW });
  assert.deepEqual(s.migrateV1(), { added: EXPECTED_IDS.length, skipped: 0 });
  assert.deepEqual(ids(v1Of(s)), EXPECTED_IDS);
  assert.equal(s.migratedV1At, '2026-12-30T01:00:00.000Z');
  for (const [k, v] of Object.entries(old)) assert.equal(ls.mem.get(k), v);
  assert.ok(ls.writes.every((k) => k === COPY_KEY), `only ${COPY_KEY} written: ${ls.writes}`);
  // again, and reopened several times: nothing more
  assert.equal(s.migrateV1(), null);
  for (let i = 0; i < 3; i++) {
    const again = createCopyStore({ ls, now: NOW });
    assert.equal(again.migrateV1(), null);
    assert.equal(again.entries().length, EXPECTED_IDS.length);
  }
  for (const [k, v] of Object.entries(old)) assert.equal(ls.mem.get(k), v);
});

test('migrateV1: once even if the old app adds more later', () => {
  const ls = memLs(OLD());
  createCopyStore({ ls, now: NOW }).migrateV1();
  // old app (still running elsewhere on this origin) writes another day
  const db = JSON.parse(ls.mem.get('ew.db.v1'));
  db.collections.copies['cp_2026-12-20'] = { id: 'cp_2026-12-20', date: '2026-12-20', slots: { dialogue: { passageId: 'ps_bank_d06', text: 'later', checkedAt: '2026-12-20' } } };
  ls.mem.set('ew.db.v1', JSON.stringify(db));
  const s = createCopyStore({ ls, now: NOW });
  assert.equal(s.migrateV1(), null);
  assert.equal(s.entries().length, EXPECTED_IDS.length);
});

test('migrateV1: two tabs at once → no duplicates; new records of this app untouched', () => {
  const ls = memLs(OLD());
  const t1 = createCopyStore({ ls, now: NOW });
  const t2 = createCopyStore({ ls, now: NOW });
  t2.open('m_cafe_01'); t2.check('mine');
  t1.migrateV1();
  t2.migrateV1(); // read() already sees migratedV1At
  const fresh = createCopyStore({ ls });
  assert.equal(fresh.entries().length, EXPECTED_IDS.length + 1);
  assert.equal(fresh.entries().filter((e) => e.materialId === 'm_cafe_01')[0].text, 'mine');
  // the old records are history, not the next material / not drafts to continue
  assert.equal(fresh.stats().total, 1 + EXPECTED_IDS.length - 2); // 12-03 dialogue draft + 12-07 conflict draft are unchecked
  assert.ok(fresh.current('all').material.id.startsWith('m_'));
  assert.equal(fresh.draftFor('m_cafe_01'), null);
});

test('migrateV1: no ew.db.v1, broken ew.db.v1, or one without copies', () => {
  const none = memLs();
  const a = createCopyStore({ ls: none });
  assert.equal(a.migrateV1(), null);
  assert.equal(none.writes.length, 0, 'nothing written when there is nothing to migrate');
  const broken = memLs({ 'ew.db.v1': '{oops' });
  assert.equal(createCopyStore({ ls: broken }).migrateV1(), null);
  assert.equal(broken.mem.get('ew.db.v1'), '{oops');
  const empty = memLs({ 'ew.db.v1': JSON.stringify({ schema: 1, collections: { questions: {} } }) });
  const c = createCopyStore({ ls: empty, now: NOW });
  assert.deepEqual(c.migrateV1(), { added: 0, skipped: 0 });
  assert.ok(c.migratedV1At);
});

test('history shows migrated records by their old day; snapshot survives storage and export', () => {
  const ls = memLs(OLD());
  const s = createCopyStore({ ls, now: NOW });
  s.migrateV1();
  const h = s.history();
  assert.deepEqual(h.map((g) => g.date), ['2026-12-10', '2026-12-08', '2026-12-07', '2026-12-06', '2026-12-04', '2026-12-03', '2026-12-02', '2026-12-01']);
  const reread = createCopyStore({ ls }).entry('v1_cp_2026-12-04_logic');
  assert.deepEqual(reread.snapshot, snapshotOf(AI_PASSAGE));
  assert.equal(reread.from, 'v1');
  const file = JSON.parse(JSON.stringify(s.exportData()));
  const other = createCopyStore({ ls: memLs() });
  assert.equal(other.importData(file).added, EXPECTED_IDS.length);
  assert.deepEqual(other.entry('v1_cp_2026-12-04_logic'), reread);
});

test('import: an old app export file → only 필사 records, merged, nothing deleted, repeat = no duplicates', () => {
  const ls = memLs();
  const s = createCopyStore({ ls, now: NOW });
  s.open('m_work_01'); s.check('kept');
  const file = v1ExportFile();
  const c = s.importData(file);
  assert.deepEqual(c, { added: EXPECTED_IDS.length, updated: 0, skipped: 0, from: 'v1' });
  assert.equal(s.entries().length, EXPECTED_IDS.length + 1);
  assert.ok(s.entries().every((e) => e.materialId.startsWith('m_') || e.materialId.startsWith('ps_')), 'questions/answers/reviews ignored');
  assert.ok(!JSON.stringify(s.exportData()).includes('xai-') && !JSON.stringify(s.exportData()).includes('hiking'));
  assert.deepEqual(s.importData(v1ExportFile()), { added: 0, updated: 0, skipped: EXPECTED_IDS.length, from: 'v1' });
  // the same data migrated from ew.db.v1 and imported from a file → the same ids, no duplicates
  const both = createCopyStore({ ls: memLs({ 'ew.db.v1': v1DbRaw() }), now: NOW });
  both.migrateV1();
  assert.equal(both.importData(v1ExportFile()).added, 0);
  assert.equal(both.entries().length, EXPECTED_IDS.length);
  // an old file without copies is fine (nothing to add); one without collections is rejected
  assert.equal(s.importData({ app: 'english-writing', schema: 1, collections: {} }).added, 0);
  assert.throws(() => s.importData({ app: 'english-writing', schema: 1 }), (e) => !!e.koMessage);
});

test('import: same id → newer updatedAt wins (both file kinds), older never overwrites', () => {
  const s = createCopyStore({ ls: memLs(), now: NOW });
  s.importData(v1ExportFile());
  const id = 'v1_cp_2026-12-01_dialogue';
  const copies = structuredClone(COPIES);
  copies[0].slots.dialogue.text = 'edited later on the old app';
  copies[0].updatedAt = '2026-12-15T00:00:00.000Z';
  assert.equal(s.importData(v1ExportFile({ copies })).updated, 1);
  assert.equal(s.entry(id).text, 'edited later on the old app');
  // an older v2 backup does not win
  const older = { app: 'english-copy', schema: 2, entries: [{ ...s.entry(id), text: 'old', updatedAt: '2026-12-01T00:00:00.000Z' }] };
  assert.deepEqual(s.importData(older), { added: 0, updated: 0, skipped: 1, from: 'v2' });
  assert.equal(s.entry(id).text, 'edited later on the old app');
  const newer = { app: 'english-copy', schema: 2, entries: [{ ...s.entry(id), text: 'newest', updatedAt: '2027-01-01T00:00:00.000Z' }] };
  assert.equal(s.importData(newer).updated, 1);
  assert.equal(s.entry(id).text, 'newest');
});

test('import: v2 file needs schema 2; other files rejected with a Korean message', () => {
  const s = createCopyStore({ ls: memLs() });
  for (const bad of [{ app: 'english-copy', schema: 3, entries: [] }, { app: 'english-copy', entries: [] }, { app: 'other' }, [1], null]) {
    assert.throws(() => s.importData(bad), (e) => typeof e.koMessage === 'string', JSON.stringify(bad));
  }
});

test('ElevenLabs key: copied once from ew.settings.v1 when empty here; old settings never written', () => {
  const ls = memLs({ 'ew.settings.v1': V1_SETTINGS_RAW });
  const s = loadSettings(ls);
  assert.equal(adoptV1Key(s, ls, NOW), true);
  assert.equal(s.elevenKey, 'sk_old_eleven');
  assert.equal(loadSettings(ls).elevenKey, 'sk_old_eleven');
  assert.equal(ls.mem.get('ew.settings.v1'), V1_SETTINGS_RAW);
  assert.ok(ls.writes.every((k) => k === SETTINGS_KEY));
  // no other old setting comes along (no Grok key in the new settings)
  assert.ok(!ls.mem.get(SETTINGS_KEY).includes('xai-secret'));
  // cleared later → stays cleared
  const t = loadSettings(ls); t.elevenKey = ''; saveSettings(t, ls);
  assert.equal(adoptV1Key(loadSettings(ls), ls, NOW), false);
  assert.equal(loadSettings(ls).elevenKey, '');
});

test('ElevenLabs key: a key already set here is kept; no old settings / no old key / broken → fine', () => {
  const ls = memLs({ 'ew.settings.v1': V1_SETTINGS_RAW, [SETTINGS_KEY]: JSON.stringify({ elevenKey: 'sk_new' }) });
  const s = loadSettings(ls);
  adoptV1Key(s, ls, NOW);
  assert.equal(loadSettings(ls).elevenKey, 'sk_new');
  const none = memLs();
  assert.equal(adoptV1Key(loadSettings(none), none, NOW), false);
  assert.equal(none.writes.length, 0);
  const noKey = memLs({ 'ew.settings.v1': JSON.stringify({ apiKey: 'x' }) });
  assert.equal(adoptV1Key(loadSettings(noKey), noKey, NOW), true);
  assert.equal(loadSettings(noKey).elevenKey, '');
  const broken = memLs({ 'ew.settings.v1': '{' });
  assert.equal(adoptV1Key(loadSettings(broken), broken, NOW), false);
  assert.equal(broken.mem.get('ew.settings.v1'), '{');
});
