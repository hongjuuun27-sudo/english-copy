// The old app's (english-writing, schema 1) 필사 data, shaped exactly as it stored it:
// ew.db.v1 = { schema, collections: { <name>: { [id]: record } }, meta }, an export file = { app, schema, exportedAt, collections: { <name>: [record] } }.
// copies: one record per local day (cp_<date>), slots per kind, slot.checkedAt = the local day of 대조 (YYYY-MM-DD).

const rec = (id, fields) => ({ id, rev: `r-${id}`, hist: [], deleted: false, deviceId: 'pc', ...fields });

export const AI_PASSAGE = rec('ps_ai7f3k', {
  kind: 'logic', source: 'ai', generatedFor: '2026-12-04', title: '아침형 인간',
  questionKo: '아침 일찍 일어나는 습관이 좋을까요?', question: 'Is it good to get up early?',
  text: 'Is it good to get up early? I think it is a good habit because the morning is quiet and calm. For example, I wake up at six and read for thirty minutes. Some people might say that sleep is more important, and that is true. Overall, I feel more ready for the day.',
  expressions: ['I think it is a good habit because ...'],
  createdAt: '2026-12-04T00:10:00.000Z', updatedAt: '2026-12-04T00:10:00.000Z',
});
// an AI passage whose record was only kept as a conflict copy (the original was lost)
export const AI_PASSAGE_COPY_ONLY = rec('ps_aiq9z~c~r1', {
  conflictOf: 'ps_aiq9z', conflictWith: 'r2', kind: 'dialogue', source: 'ai', title: '우체국',
  text: 'I went to the post office to send a small box to my sister. The clerk asked, "Is there anything fragile inside?" I said, "Just a few books and some snacks." It cost less than I expected.',
  expressions: ['Is there anything fragile inside?'], updatedAt: '2026-12-06T02:00:00.000Z',
});

const slot = (passageId, text = '', checkedAt = null) => ({ passageId, text, checkedAt, fallback: '' });

export const COPIES = [
  // 1일째: 대화형 bank passage, checked
  rec('cp_2026-12-01', {
    date: '2026-12-01', kind: 'dialogue', defaultKind: 'dialogue', repeatOf: null,
    slots: { dialogue: slot('ps_bank_d01', 'At the airport, I went to the check-in counter with my big suitcase.', '2026-12-01') },
    createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T03:20:00.000Z', rev: 'cp-2026-12-01-dialogue-ps_bank_d01',
  }),
  // 2일째: same passage again (repeat) + a logic slot opened but never written (stays out)
  rec('cp_2026-12-02', {
    date: '2026-12-02', kind: 'dialogue', defaultKind: 'dialogue', repeatOf: 'cp_2026-12-01',
    slots: { dialogue: slot('ps_bank_d01', 'At the airport I went to the check in counter with my big suitcase. I said to the agent', '2026-12-02'), logic: slot('ps_bank_l01') },
    createdAt: '2026-12-02T00:00:00.000Z', updatedAt: '2026-12-02T11:00:00.000Z',
  }),
  // both kinds written on one day: logic checked, dialogue still a draft
  rec('cp_2026-12-03', {
    date: '2026-12-03', kind: 'logic', defaultKind: 'logic', repeatOf: null,
    slots: { logic: slot('ps_bank_l02', 'Do you prefer working from home or at the office?', '2026-12-03'), dialogue: slot('ps_bank_d02', 'When I arrived at the hotel,') },
    createdAt: '2026-12-03T00:00:00.000Z', updatedAt: '2026-12-03T09:00:00.000Z',
  }),
  // AI passage (stored in passages)
  rec('cp_2026-12-04', {
    date: '2026-12-04', kind: 'logic', defaultKind: 'logic', repeatOf: null,
    slots: { logic: slot('ps_ai7f3k', 'Is it good to get up early? I think it is a good habit.', '2026-12-04') },
    createdAt: '2026-12-04T00:10:00.000Z', updatedAt: '2026-12-04T00:30:00.000Z',
  }),
  // deleted (tombstone): never migrated
  rec('cp_2026-12-05', {
    date: '2026-12-05', kind: 'dialogue', deleted: true,
    slots: { dialogue: slot('ps_bank_d03', 'My friend and I found a small Italian restaurant', '2026-12-05') },
    createdAt: '2026-12-05T00:00:00.000Z', updatedAt: '2026-12-05T08:00:00.000Z',
  }),
  // a passage known only through a conflict copy of it
  rec('cp_2026-12-06', {
    date: '2026-12-06', kind: 'dialogue',
    slots: { dialogue: slot('ps_aiq9z', 'I went to the post office to send a small box to my sister.', '2026-12-06') },
    createdAt: '2026-12-06T00:00:00.000Z', updatedAt: '2026-12-06T02:30:00.000Z',
  }),
  // conflict between two devices on 12-07: the copy has different text → kept separately
  rec('cp_2026-12-07', {
    date: '2026-12-07', kind: 'dialogue',
    slots: { dialogue: slot('ps_bank_d04', 'Text typed on the PC.', '2026-12-07') },
    createdAt: '2026-12-07T00:00:00.000Z', updatedAt: '2026-12-07T10:00:00.000Z', rev: 'b2',
  }),
  rec('cp_2026-12-07~c~a9', {
    conflictOf: 'cp_2026-12-07', conflictWith: 'b2', date: '2026-12-07', kind: 'dialogue',
    slots: { dialogue: slot('ps_bank_d04', 'Text typed on the phone.', null) },
    createdAt: '2026-12-07T00:00:00.000Z', updatedAt: '2026-12-07T09:00:00.000Z', rev: 'c-a9',
  }),
  // conflict on 12-08 that only differed elsewhere (kind flag): same slot contents → no duplicate
  rec('cp_2026-12-08', {
    date: '2026-12-08', kind: 'logic',
    slots: { logic: slot('ps_bank_l03', 'Should people take a break from their phones every day?', '2026-12-08') },
    createdAt: '2026-12-08T00:00:00.000Z', updatedAt: '2026-12-08T07:00:00.000Z',
  }),
  rec('cp_2026-12-08~c~x1', {
    conflictOf: 'cp_2026-12-08', conflictWith: 'r-cp_2026-12-08', date: '2026-12-08', kind: 'dialogue',
    slots: { logic: slot('ps_bank_l03', 'Should people take a break from their phones every day?', '2026-12-08') },
    createdAt: '2026-12-08T00:00:00.000Z', updatedAt: '2026-12-08T06:00:00.000Z',
  }),
  // conflict copy of a deleted day: stays out with it
  rec('cp_2026-12-05~c~z7', {
    conflictOf: 'cp_2026-12-05', date: '2026-12-05', kind: 'dialogue',
    slots: { dialogue: slot('ps_bank_d03', 'Something else', '2026-12-05') },
    createdAt: '2026-12-05T00:00:00.000Z', updatedAt: '2026-12-05T07:00:00.000Z',
  }),
  // a passage that exists nowhere any more → cannot be shown, skipped
  rec('cp_2026-12-09', {
    date: '2026-12-09', kind: 'logic',
    slots: { logic: slot('ps_gone', 'Lost text', '2026-12-09') },
    createdAt: '2026-12-09T00:00:00.000Z', updatedAt: '2026-12-09T05:00:00.000Z',
  }),
  // checked without typing anything (checkedAt only) → still a record
  rec('cp_2026-12-10', {
    date: '2026-12-10', kind: 'dialogue',
    slots: { dialogue: slot('ps_bank_d05', '', '2026-12-10') },
    createdAt: '2026-12-10T00:00:00.000Z', updatedAt: '2026-12-10T05:00:00.000Z',
  }),
  // malformed records the old store could hold
  { id: 'cp_bad', slots: 'nope' },
  rec('cp_2026-12-11', { date: '2026-12-11', kind: 'dialogue', slots: { dialogue: { text: 'no passage id', checkedAt: '2026-12-11' } } }),
];

/** Every entry id the migration should make. */
export const EXPECTED_IDS = [
  'v1_cp_2026-12-01_dialogue',
  'v1_cp_2026-12-02_dialogue',
  'v1_cp_2026-12-03_dialogue',
  'v1_cp_2026-12-03_logic',
  'v1_cp_2026-12-04_logic',
  'v1_cp_2026-12-06_dialogue',
  'v1_cp_2026-12-07_dialogue',
  'v1_cp_2026-12-07~c~a9_dialogue',
  'v1_cp_2026-12-08_logic',
  'v1_cp_2026-12-10_dialogue',
].sort();

const OTHER = {
  questions: [rec('q_story_01', { en: 'What did you do last weekend?', ko: '지난 주말에 뭐 했어요?', assignedDate: '2026-12-01' })],
  answers: [rec('a_1', { questionId: 'q_story_01', text: 'I went hiking.', submittedOn: '2026-12-01' })],
  versions: [], reviews: [rec('rv_q_story_01_1', { questionId: 'q_story_01', due: '2026-12-02' })], attempts: [], aids: [], picks: [],
};

const asMap = (list) => Object.fromEntries(list.map((r) => [r.id, r]));

/** localStorage `ew.db.v1` value of the old app (as a string, as the browser has it). */
export function v1DbRaw({ copies = COPIES, passages = [AI_PASSAGE, AI_PASSAGE_COPY_ONLY] } = {}) {
  const collections = {};
  for (const [k, v] of Object.entries(OTHER)) collections[k] = asMap(v);
  collections.copies = asMap(copies);
  collections.passages = asMap(passages);
  return JSON.stringify({ schema: 1, collections, meta: { lastSeq: 42, syncKey: 'ABCD-EFGH-IJKL', deviceId: 'pc', lateSeq: 40 } });
}

/** An old 설정 → JSON 내보내기 file. */
export function v1ExportFile({ copies = COPIES, passages = [AI_PASSAGE, AI_PASSAGE_COPY_ONLY] } = {}) {
  return { app: 'english-writing', schema: 1, exportedAt: '2026-12-20T10:00:00.000Z', collections: { ...structuredClone(OTHER), copies: structuredClone(copies), passages: structuredClone(passages) } };
}

export const V1_SETTINGS_RAW = JSON.stringify({ apiKey: 'xai-secret', model: 'grok-4.3', baseUrl: 'https://api.x.ai/v1', timeoutMs: 180000, elevenKey: 'sk_old_eleven', ttsModel: 'eleven_v4', syncUrl: '' });
