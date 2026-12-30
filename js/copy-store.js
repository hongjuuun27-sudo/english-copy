// 필사 records in localStorage `ew.copy.v2` (this device only; the old `ew.db.v1` is never touched).
//
// state = { app, schema: 2, entries: { [id]: entry }, current: { materialId, entryId } | null, migratedV1At: ISO | null }
// entry = { id, materialId, text, createdAt, updatedAt, checkedAt (ISO) | null, checkedOn (local YYYY-MM-DD) | null }
//   One entry per sitting: a material written again later gets a new entry, a draft is continued.
//   Records brought over from the old app (copy-v1.js) also carry `snapshot` { title, en, expressions, questionKo? }
//   (the original text, so they stay readable without copy-bank.js), `from: 'v1'` and `v1` { copyId, date, kind, conflict? }.
// Order of materials: never checked first (random), then the one checked longest ago.
// Several tabs: every write re-reads storage and keeps the newer copy of each entry (updatedAt).
import { MATERIALS, MATERIAL_BY_ID } from './materials.js';
import { todayLocal } from './dates.js';
import { entriesFromV1, isV1Export, readV1Db, V1_DB_KEY } from './copy-v1.js';

export const COPY_KEY = 'ew.copy.v2';
export const APP_ID = 'english-copy';
export const SCHEMA = 2;

const emptyState = () => ({ app: APP_ID, schema: SCHEMA, entries: {}, current: null, migratedV1At: null });
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
const newer = (a, b) => String(a?.updatedAt || '') > String(b?.updatedAt || '');

export function randomEntryId(now = Date.now(), rand = Math.random) {
  return `c_${now.toString(36)}${Math.floor(rand() * 36 ** 6).toString(36).padStart(6, '0')}`;
}

/** { title, en, expressions, questionKo? } kept with an old record, cleaned; null if there is no text. */
export function cleanSnapshot(s) {
  if (!isObj(s) || typeof s.en !== 'string' || !s.en.trim()) return null;
  const out = { title: typeof s.title === 'string' ? s.title : '', en: s.en, expressions: Array.isArray(s.expressions) ? s.expressions.filter((x) => typeof x === 'string' && x) : [] };
  if (typeof s.questionKo === 'string' && s.questionKo) out.questionKo = s.questionKo;
  return out;
}

/** A stored or imported entry, cleaned; null if unusable. Unknown materials are kept only with their own text (`snapshot` or `en`). */
export function cleanEntry(e) {
  if (!isObj(e) || typeof e.id !== 'string' || !e.id || typeof e.materialId !== 'string') return null;
  const snapshot = cleanSnapshot(e.snapshot);
  if (!MATERIAL_BY_ID[e.materialId] && !snapshot && typeof e.en !== 'string') return null;
  const out = {
    id: e.id, materialId: e.materialId, text: typeof e.text === 'string' ? e.text : '',
    createdAt: typeof e.createdAt === 'string' ? e.createdAt : '', updatedAt: typeof e.updatedAt === 'string' ? e.updatedAt : '',
    checkedAt: typeof e.checkedAt === 'string' && e.checkedAt ? e.checkedAt : null,
    checkedOn: typeof e.checkedOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.checkedOn) ? e.checkedOn : null,
  };
  if (out.checkedAt && !out.checkedOn) out.checkedAt = null;
  for (const k of ['en', 'title', 'ko']) if (typeof e[k] === 'string') out[k] = e[k];
  if (snapshot) out.snapshot = snapshot;
  if (e.from === 'v1') {
    out.from = 'v1';
    if (isObj(e.v1)) out.v1 = { copyId: String(e.v1.copyId || ''), date: String(e.v1.date || ''), kind: String(e.v1.kind || ''), ...(e.v1.conflict ? { conflict: true } : {}) };
  }
  return out;
}

function parseState(raw) {
  let s;
  try { s = JSON.parse(raw || 'null'); } catch { s = null; }
  const out = emptyState();
  if (!isObj(s)) return out;
  if (isObj(s.entries)) for (const e of Object.values(s.entries)) { const c = cleanEntry(e); if (c) out.entries[c.id] = c; }
  if (isObj(s.current) && typeof s.current.materialId === 'string') {
    out.current = { materialId: s.current.materialId, entryId: typeof s.current.entryId === 'string' ? s.current.entryId : null };
  }
  if (typeof s.migratedV1At === 'string' && s.migratedV1At) out.migratedV1At = s.migratedV1At;
  return out;
}

/** Material ids of `category` ('all' = every one). */
export function materialsIn(category) {
  return (category && category !== 'all' ? MATERIALS.filter((m) => m.category === category) : MATERIALS).map((m) => m.id);
}

/** Latest check time per material id. */
export function lastChecked(entries) {
  const out = new Map();
  for (const e of entries) if (e.checkedAt && (!out.has(e.materialId) || e.checkedAt > out.get(e.materialId))) out.set(e.materialId, e.checkedAt);
  return out;
}

/**
 * Next material: a never-checked one at random, else the one checked longest ago.
 * `exclude` (the one on screen) is skipped unless it is the only one left.
 */
export function pickMaterial(entries, category, { exclude = null, rand = Math.random } = {}) {
  let ids = materialsIn(category);
  if (ids.length > 1 && exclude) ids = ids.filter((id) => id !== exclude);
  if (!ids.length) return null;
  const last = lastChecked(entries);
  const fresh = ids.filter((id) => !last.has(id));
  if (fresh.length) return fresh[Math.floor(rand() * fresh.length) % fresh.length];
  return [...ids].sort((a, b) => (last.get(a) < last.get(b) ? -1 : last.get(a) > last.get(b) ? 1 : a.localeCompare(b)))[0];
}

/** Checked entries grouped by local day, newest first. */
export function historyGroups(entries) {
  const by = new Map();
  for (const e of entries) if (e.checkedAt) (by.get(e.checkedOn) || by.set(e.checkedOn, []).get(e.checkedOn)).push(e);
  return [...by.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([date, list]) => ({ date, entries: list.sort((a, b) => (a.checkedAt < b.checkedAt ? 1 : -1)) }));
}

/**
 * @param {{ls?: Storage, now?: () => Date, rand?: () => number, today?: () => string}} o
 */
export function createCopyStore({ ls = globalThis.localStorage, now = () => new Date(), rand = Math.random, today = () => todayLocal() } = {}) {
  let state = emptyState();
  let saveOk = true;
  const subs = new Set();
  const read = () => { try { return parseState(ls.getItem(COPY_KEY)); } catch { return emptyState(); } };
  state = read();

  /** Merge what another tab saved meanwhile (newer entry wins), then write. */
  function write() {
    const disk = read();
    for (const e of Object.values(disk.entries)) if (!state.entries[e.id] || newer(e, state.entries[e.id])) state.entries[e.id] = e;
    state.migratedV1At = state.migratedV1At || disk.migratedV1At;
    try { ls.setItem(COPY_KEY, JSON.stringify(state)); saveOk = true; } catch { saveOk = false; }
    for (const f of subs) f();
  }

  const list = () => Object.values(state.entries);
  const iso = () => now().toISOString();

  const api = {
    get saveOk() { return saveOk; },
    subscribe(f) { subs.add(f); return () => subs.delete(f); },
    entries: list,
    entry: (id) => state.entries[id] || null,
    /** Unchecked entry of this material with text (the latest), if any. */
    draftFor(materialId) {
      return list().filter((e) => e.materialId === materialId && !e.checkedAt).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))[0] || null;
    },
    /** What is on screen: { material, entry|null }. Picks one (and remembers it) when there is none or it is outside `category`. */
    current(category = 'all') {
      const c = state.current;
      const m = c && MATERIAL_BY_ID[c.materialId];
      if (m && (category === 'all' || m.category === category)) {
        const e = c.entryId ? state.entries[c.entryId] || null : null;
        return { material: m, entry: e && e.materialId === m.id ? e : api.draftFor(m.id) };
      }
      return api.next(category);
    },
    /** [다른 거] / [다음 필사]: move on (the current draft stays saved for later). */
    next(category = 'all') {
      const id = pickMaterial(list(), category, { exclude: state.current?.materialId || null, rand });
      return api.open(id);
    },
    /** Show this material (continuing its draft if there is one). */
    open(materialId) {
      const m = MATERIAL_BY_ID[materialId];
      if (!m) return { material: null, entry: null };
      const e = api.draftFor(m.id);
      state.current = { materialId: m.id, entryId: e?.id || null };
      write();
      return { material: m, entry: e };
    },
    /** Autosave the text of the material on screen; the entry is made on the first character. */
    saveText(text) {
      const c = state.current;
      if (!c || !MATERIAL_BY_ID[c.materialId]) return null;
      let e = c.entryId ? state.entries[c.entryId] : null;
      if (e && e.materialId !== c.materialId) e = null;
      if (!e) {
        if (!String(text).trim()) return null;
        const t = iso();
        e = { id: randomEntryId(now().getTime(), rand), materialId: c.materialId, text: '', createdAt: t, updatedAt: t, checkedAt: null, checkedOn: null };
        state.current = { ...c, entryId: e.id };
      }
      if (e.text === text && state.entries[e.id]) return e;
      e = { ...e, text, updatedAt: iso() };
      state.entries[e.id] = e;
      write();
      return e;
    },
    /** "다 썼어요": save and mark checked (again: the time moves to now). No score is stored. */
    check(text) {
      const e = api.saveText(text);
      if (!e) return null;
      const out = { ...e, checkedAt: iso(), checkedOn: today(), updatedAt: iso() };
      state.entries[e.id] = out;
      write();
      return out;
    },
    stats() {
      const d = today();
      const done = list().filter((e) => e.checkedAt);
      return { today: done.filter((e) => e.checkedOn === d).length, total: done.length };
    },
    history: () => historyGroups(list()),
    /** Another tab wrote: take its state (entries merged, its `current` too). */
    reload() {
      const disk = read();
      for (const e of Object.values(state.entries)) if (!disk.entries[e.id] || newer(e, disk.entries[e.id])) disk.entries[e.id] = e;
      disk.migratedV1At = disk.migratedV1At || state.migratedV1At;
      state = disk;
      return true;
    },
    exportData() {
      return { app: APP_ID, schema: SCHEMA, exportedAt: iso(), entries: list().sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)) };
    },
    /** The old app's 필사 records (`ew.db.v1`, read only) → entries, once per browser. Returns counts, or null if nothing was done. */
    migrateV1() {
      if (state.migratedV1At || read().migratedV1At) return null;
      let raw = null;
      try { raw = ls.getItem(V1_DB_KEY); } catch { raw = null; }
      const db = readV1Db(raw);
      if (!db) return null; // no old data (or unreadable): nothing to remember
      const { entries } = entriesFromV1(db.collections);
      const counts = { added: 0, skipped: 0 };
      for (const e of entries.map(cleanEntry).filter(Boolean)) {
        if (state.entries[e.id]) { counts.skipped++; continue; } // already here (another tab, an earlier import)
        state.entries[e.id] = e;
        counts.added++;
      }
      state.migratedV1At = iso();
      write();
      return counts;
    },
    get migratedV1At() { return state.migratedV1At; },
    /**
     * Merge a backup: new entries added, newer copies (updatedAt) replace older ones, nothing deleted.
     * Takes this app's file (`app: "english-copy"`, schema 2) and the old app's (`app: "english-writing"`): from that one only 필사 (copies + passages).
     */
    importData(data) {
      let list;
      if (isObj(data) && data.app === APP_ID && data.schema === SCHEMA && Array.isArray(data.entries)) list = data.entries;
      else if (isV1Export(data)) list = entriesFromV1({ copies: data.collections.copies, passages: data.collections.passages }).entries;
      else {
        const err = new Error('not a copy backup');
        err.koMessage = '영어 필사 백업 파일이나 예전 영어 쓰기 앱에서 내보낸 파일이 아니에요.';
        throw err;
      }
      const counts = { added: 0, updated: 0, skipped: 0, from: data.app === APP_ID ? 'v2' : 'v1' };
      for (const raw of list) {
        const e = cleanEntry(raw);
        if (!e) { counts.skipped++; continue; }
        const cur = state.entries[e.id];
        if (!cur) counts.added++;
        else if (newer(e, cur)) counts.updated++;
        else { counts.skipped++; continue; }
        state.entries[e.id] = e;
      }
      write();
      return counts;
    },
  };
  return api;
}
