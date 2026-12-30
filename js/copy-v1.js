// 예전 앱(english-writing, `ew.db.v1` / 예전 JSON 내보내기)의 필사 기록 → ew.copy.v2 entries. Read-only: never writes old data.
//
// Old shape: copies = one record per local day { id: 'cp_<date>', date, kind, slots: { dialogue?, logic? }, updatedAt, deleted, conflictOf? }
//   slot = { passageId, text, checkedAt: 'YYYY-MM-DD' | null, fallback }; passages = AI-made { id, kind, title, text, expressions, questionKo? }
//   (built-in ones live in copy-bank.js). In ew.db.v1 a collection is { [id]: record }, in an export file it is [record].
// Each slot with a passage and some text or a check becomes one entry with a deterministic id (`v1_<record id>_<kind>`),
// so migrating twice / importing the same file again never makes duplicates. The original text is kept in `snapshot`.
import { BANK_BY_ID } from './copy-bank.js';
import { todayLocal, isValidYmd, parseYmd } from './dates.js';

export const V1_DB_KEY = 'ew.db.v1';
export const V1_APP_ID = 'english-writing';
export const V1_KINDS = ['dialogue', 'logic'];

const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
const str = (x) => (typeof x === 'string' ? x : '');
const records = (c) => (Array.isArray(c) ? c : isObj(c) ? Object.values(c) : []).filter((r) => isObj(r) && typeof r.id === 'string' && r.id);

export const v1EntryId = (recordId, kind) => `v1_${recordId}_${kind}`;

/** Original passage → { title, en, expressions, questionKo? } (null if there is no text). */
export function snapshotOf(p) {
  if (!isObj(p) || !str(p.text).trim()) return null;
  const out = { title: str(p.title), en: p.text, expressions: Array.isArray(p.expressions) ? p.expressions.filter((x) => typeof x === 'string' && x) : [] };
  if (str(p.questionKo)) out.questionKo = p.questionKo;
  return out;
}

/** Old checkedAt ('YYYY-MM-DD', or an ISO time) → { checkedAt (ISO), checkedOn (local day) } or nulls. */
function checkTime(slotCheckedAt, recUpdatedAt) {
  const v = str(slotCheckedAt);
  if (!v) return { checkedAt: null, checkedOn: null };
  if (isValidYmd(v)) {
    // Only the day was stored: use the record's last edit if it fell on that day, else local noon of that day.
    const u = Date.parse(str(recUpdatedAt));
    if (Number.isFinite(u) && todayLocal(new Date(u)) === v) return { checkedAt: new Date(u).toISOString(), checkedOn: v };
    const { y, m, d } = parseYmd(v);
    return { checkedAt: new Date(y, m - 1, d, 12).toISOString(), checkedOn: v };
  }
  const t = Date.parse(v);
  return Number.isFinite(t) ? { checkedAt: new Date(t).toISOString(), checkedOn: todayLocal(new Date(t)) } : { checkedAt: null, checkedOn: null };
}

const slotKey = (s) => JSON.stringify([str(s?.passageId), str(s?.text), str(s?.checkedAt) || null]);
const usable = (s) => isObj(s) && str(s.passageId) && (str(s.text).trim() || str(s.checkedAt));

/**
 * @param {{copies?, passages?}} collections  old `collections` (map or array per collection)
 * @returns {{entries: object[], skipped: {deleted, noSource, sameAsOriginal}}}
 */
export function entriesFromV1(collections) {
  const col = isObj(collections) ? collections : {};
  const passages = new Map();
  // An AI passage's own record first; a conflict copy of it only if the record itself is gone.
  for (const p of records(col.passages).sort((a, b) => (a.conflictOf ? 1 : 0) - (b.conflictOf ? 1 : 0))) {
    const id = str(p.conflictOf) || p.id;
    if (!passages.has(id) && snapshotOf(p)) passages.set(id, p);
  }
  const sourceFor = (pid) => snapshotOf(BANK_BY_ID[pid]) || snapshotOf(passages.get(pid));

  const all = records(col.copies);
  const byId = new Map(all.filter((r) => !r.conflictOf).map((r) => [r.id, r]));
  const skipped = { deleted: 0, noSource: 0, sameAsOriginal: 0 };
  const entries = [];
  const seen = new Set(); // per original day + kind: slot contents already taken (original first, then each distinct conflict copy)
  const ordered = [...all].sort((a, b) => (a.conflictOf ? 1 : 0) - (b.conflictOf ? 1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  for (const r of ordered) {
    if (r.deleted) { skipped.deleted++; continue; }
    const orig = r.conflictOf ? byId.get(r.conflictOf) : null;
    if (orig?.deleted) { skipped.deleted++; continue; } // the day itself was removed: don't bring it back through a copy
    const baseId = str(r.conflictOf) || r.id;
    const date = isValidYmd(str(r.date)) ? r.date : isValidYmd(baseId.replace(/^cp_/, '')) ? baseId.replace(/^cp_/, '') : '';
    if (!isObj(r.slots)) continue;
    for (const kind of V1_KINDS) {
      const s = r.slots[kind];
      if (!usable(s)) continue;
      const key = `${baseId}|${kind}|${slotKey(s)}`;
      if (seen.has(key)) { skipped.sameAsOriginal++; continue; }
      seen.add(key);
      const snapshot = sourceFor(s.passageId);
      if (!snapshot) { skipped.noSource++; continue; }
      const { checkedAt, checkedOn } = checkTime(s.checkedAt, r.updatedAt);
      const updatedAt = str(r.updatedAt) || str(r.createdAt);
      entries.push({
        id: v1EntryId(r.id, kind), materialId: s.passageId, text: str(s.text),
        createdAt: str(r.createdAt) || updatedAt, updatedAt, checkedAt, checkedOn, snapshot,
        from: 'v1', v1: { copyId: baseId, date, kind, ...(r.conflictOf ? { conflict: true } : {}) },
      });
    }
  }
  return { entries, skipped };
}

/** An old export file (`app: "english-writing"`)? */
export const isV1Export = (data) => isObj(data) && data.app === V1_APP_ID && isObj(data.collections);

/** Parse the raw `ew.db.v1` string; null if missing or unreadable. */
export function readV1Db(raw) {
  try {
    const d = JSON.parse(raw || 'null');
    return isObj(d) && isObj(d.collections) ? d : null;
  } catch { return null; }
}
