// App shell: router, views, event wiring. Logic lives in the pure modules.
// Static files only: no server, no sync, no AI. The only network call is the optional ElevenLabs voice.
import { createCopyStore, COPY_KEY } from './copy-store.js';
import { loadSettings, saveSettings, adoptV1Key, SETTINGS_KEY, FONT_SIZES } from './settings.js';
import { CATEGORIES, CATEGORY_LABEL, MATERIAL_BY_ID } from './materials.js';
import { todayLocal, formatKo } from './dates.js';
import { escapeHtml as esc, countWords } from './text.js';
import { compareCopy, materialSentences, stripSpeakers, materialWordCount } from './copy.js';
import { requestSpeech, createSpeechSource, idbClipCache, silentWavDataUri, TtsError, TTS_VOICE, TTS_TEST_TEXT } from './tts.js';
import { icon } from './ui/icons.js';
import { registerServiceWorker, swSupported, swVersion } from './sw-register.js';

// ---------------------------------------------------------------- state
const settings = loadSettings();
const store = createCopyStore();
// 같은 주소의 예전 앱 기록·ElevenLabs 키를 한 번만 복사해요 (ew.db.v1 / ew.settings.v1은 읽기만).
const migrated = store.migrateV1();
adoptV1Key(settings);
// 원문 카드 한 문장씩 보기: position is memory only (resets when the material changes)
const copySent = { mid: null, idx: 0, hidden: false, all: false };
function resetCopySent(mid = null) { Object.assign(copySent, { mid, idx: 0, hidden: false, all: false }); }
let current = { name: 'copy', id: null, query: new URLSearchParams() };

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const today = () => todayLocal();
const MAX_TEXT = 6000; // characters per copy — keeps storage sane
const viewEl = () => $('#view');
const vroot = () => $('#view > .vroot'); // replaced on every render, so listeners never pile up

function persistSettings() { saveSettings(settings); }
function applyFontSize() { document.documentElement.dataset.fs = settings.fontSize; }

// ---------------------------------------------------------------- helpers
function toast(msg, { err = false, ms = 3200 } = {}) {
  const t = $('#toast');
  if (!t) return;
  t.textContent = msg;
  t.className = 'toast' + (err ? ' err' : '');
  t.hidden = false;
  toast._at = Date.now();
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, ms);
}

function emptyState({ ic = icon.inbox, title, body = '', actions = '' }) {
  return `<div class="card empty"><div class="empty-icon">${ic}</div><h2 class="h2">${esc(title)}</h2>${body ? `<p>${body}</p>` : ''}${actions ? `<div class="row">${actions}</div>` : ''}</div>`;
}

function alertBox({ title, body, actions = '' }) {
  return `<div class="alert" role="alert">${icon.alert}<div class="alert-body"><strong>${esc(title)}</strong><div>${esc(body)}</div>${actions ? `<div class="row">${actions}</div>` : ''}</div></div>`;
}

const catChip = (id) => `<span class="chip chip-stage" data-test="cat-chip">${esc(CATEGORY_LABEL[id] || '예전 필사')}</span>`;
const V1_KIND_LABEL = { dialogue: '대화형', logic: '논리형' };
const isDialogue = (en) => /^[AB]: /.test(en);
/** The text an entry was written against: its material, or (old-app records) the copy of the text kept with it. */
const sourceOf = (e) => MATERIAL_BY_ID[e?.materialId]
  || (e?.snapshot ? { id: e.materialId, en: e.snapshot.en, ko: '', title: e.snapshot.title, questionKo: e.snapshot.questionKo || '', expressions: e.snapshot.expressions, note: '', old: true, kind: e.v1?.kind || '' } : null)
  || (e?.en ? { id: e.materialId, en: e.en, ko: e.ko || '', title: e.title || '', expressions: [], note: '', old: true } : null);
/** Time of a check; old-app records only know the day. */
const checkTimeHtml = (e) => (e.from === 'v1' ? '<span class="chip chip-quiet" data-test="v1-chip">예전 앱</span>' : `<span class="caption">${timeOf(e.checkedAt)}</span>`);
const oldChips = (src) => (src?.old ? `${src.kind && V1_KIND_LABEL[src.kind] ? `<span class="chip chip-quiet">${V1_KIND_LABEL[src.kind]}</span>` : ''}${src.title ? `<span class="caption">${esc(src.title)}</span>` : ''}` : '');
const timeOf = (iso) => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

// ---------------------------------------------------------------- navigation
const NAV = [
  { name: 'copy', href: '#/', label: '필사', ic: icon.trace },
  { name: 'history', href: '#/history', label: '기록', ic: icon.history },
  { name: 'settings', href: '#/settings', label: '설정', ic: icon.settings },
];

function renderNav() {
  const html = NAV.map((n) => `<a href="${n.href}" ${current.name === n.name ? 'aria-current="page"' : ''} data-nav="${n.name}">${n.ic}<span>${n.label}</span></a>`).join('');
  $('#nav-side').innerHTML = html;
  $('#nav-tab').innerHTML = html;
}

function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const [path, qs] = h.split('?');
  const parts = path.split('/');
  return { name: parts[0] || 'copy', id: parts[1] ? decodeURIComponent(parts[1]) : null, query: new URLSearchParams(qs || '') };
}

const VIEWS = { copy: viewCopy, history: viewHistory, settings: viewSettings };

// Saves typed-but-not-yet-saved text; run before the DOM is replaced and when the page goes away.
let flushPending = null;

function render({ keepScroll = false } = {}) {
  if (flushPending) { const f = flushPending; flushPending = null; f(); }
  const fn = VIEWS[current.name] || viewNotFound;
  let out;
  try {
    out = fn(current);
  } catch (e) {
    console.error(e);
    out = { title: '오류', html: alertBox({ title: '화면을 그리지 못했어요', body: '새로고침해 주세요. 기록은 그대로 있어요.' }) };
  }
  const y = window.scrollY;
  viewEl().innerHTML = `<div class="vroot" data-view="${current.name}">${out.html}</div>`;
  document.title = out.title === '필사' ? '영어 필사' : `${out.title} · 영어 필사`;
  $('#topbar-title').textContent = out.title;
  renderNav();
  try { out.mount?.(); } catch (e) { console.error(e); }
  if (keepScroll) window.scrollTo(0, y);
}

function go() {
  const prev = current;
  current = parseHash();
  // #/?m=<materialId>: open that material (from 기록), then show the plain 필사 address
  if (current.name === 'copy' && current.query.get('m')) {
    if (flushPending) { const f = flushPending; flushPending = null; f(); }
    const m = MATERIAL_BY_ID[current.query.get('m')];
    if (m) {
      if (settings.category !== 'all' && settings.category !== m.category) { settings.category = 'all'; persistSettings(); }
      store.open(m.id);
    }
    history.replaceState(null, '', '#/');
    current = parseHash();
  }
  if (prev.name !== current.name || prev.id !== current.id) stopSpeaking();
  render();
  if (prev.name !== current.name || prev.id !== current.id) {
    const t = $('#toast');
    if (t && Date.now() - (toast._at || 0) > 1500) t.hidden = true; // stale toasts shouldn't cover a new screen
    window.scrollTo(0, 0);
    viewEl().focus({ preventScroll: true });
  }
}

function rerenderIfSafe() {
  const a = document.activeElement;
  if (a && (a.tagName === 'TEXTAREA' || a.tagName === 'INPUT') && viewEl().contains(a)) return;
  render({ keepScroll: true });
}

function viewNotFound() {
  return { title: '찾을 수 없어요', html: emptyState({ title: '페이지를 찾을 수 없어요', body: '주소가 바뀌었거나 지워진 기록일 수 있어요.', actions: '<a class="btn btn-primary" href="#/">필사하러 가기</a>' }) };
}

// ---------------------------------------------------------------- 듣기
const ttsSupported = () => typeof window.speechSynthesis !== 'undefined' && typeof window.SpeechSynthesisUtterance !== 'undefined';
const canListen = () => ttsSupported() || !!settings.elevenKey;
// Browser voice by default; ElevenLabs (cached per model|voice|text in IndexedDB) only with a key on this device,
// falling back to the browser voice on any failure. One sound at a time. state idle | loading | playing;
// `token` changes on every stop so late results never play.
const listen = { state: 'idle', token: 0, audio: null, url: '', key: '' };
const getSpeech = createSpeechSource({ cache: idbClipCache() });
let silentWav = '';

function ttsErrorKo(err) { return err instanceof TtsError ? err.message : 'ElevenLabs 음성을 받지 못했어요.'; }

function stopSpeaking() {
  listen.token++;
  const au = listen.audio;
  if (au) {
    au.onended = au.onerror = null;
    try { au.pause(); au.removeAttribute('src'); au.load(); } catch { /* ignore */ }
  }
  if (listen.url) { URL.revokeObjectURL(listen.url); listen.url = ''; }
  if (listen.state !== 'idle' && ttsSupported()) window.speechSynthesis.cancel();
  listen.state = 'idle';
}

const listenStateOf = (key) => (listen.key === key ? listen.state : 'idle');

function listenButtonInner(state, label) {
  if (state === 'loading') return '<span class="spinner" aria-hidden="true"></span>준비 중';
  return state === 'playing' ? '멈추기' : `${icon.bubble}${esc(label)}`;
}

function listenButton({ key, label, test = '' }) {
  if (!canListen()) return '<span class="caption" data-test="copy-no-tts">이 브라우저는 읽어 주기를 지원하지 않아요. 직접 소리 내어 읽어 보세요.</span>';
  const st = listenStateOf(key);
  return `<button class="btn btn-sm" data-action="listen" data-listen="${esc(key)}" data-label="${esc(label)}"${test ? ` data-test="${test}"` : ''} data-state="${st}" aria-pressed="${st !== 'idle'}" aria-busy="${st === 'loading'}">${listenButtonInner(st, label)}</button>`;
}

function setListenLabel() {
  for (const b of $$('[data-listen]')) {
    const st = listenStateOf(b.dataset.listen);
    b.innerHTML = listenButtonInner(st, b.dataset.label);
    b.setAttribute('aria-pressed', String(st !== 'idle'));
    b.setAttribute('aria-busy', String(st === 'loading'));
    b.dataset.state = st;
  }
}

/** Same button again stops; any other 듣기 button stops the current sound and starts its own. */
function toggleListen(key, text) {
  if (listen.state !== 'idle' && listen.key === key) { stopSpeaking(); setListenLabel(); return; }
  if (!String(text || '').trim()) { toast('읽을 글이 없어요.', { err: true }); return; }
  startListening(text, key);
}

function speakEnglish(text) {
  const ss = window.speechSynthesis;
  ss.cancel();
  const u = new window.SpeechSynthesisUtterance(text);
  u.lang = 'en-US';
  u.rate = 0.9;
  const voices = ss.getVoices?.() || [];
  const v = voices.find((x) => /^en[-_]US/i.test(x.lang)) || voices.find((x) => /^en\b/i.test(x.lang));
  if (v) u.voice = v;
  else if (voices.length) toast('영어 음성이 없어 기본 음성으로 읽어요. 기기 설정에서 영어 음성을 추가할 수 있어요.');
  const token = listen.token;
  u.onend = u.onerror = () => { if (token === listen.token) { listen.state = 'idle'; setListenLabel(); } };
  listen.state = 'playing';
  setListenLabel();
  ss.speak(u);
}

function fallbackSpeak(text, why) {
  stopSpeaking();
  if (!ttsSupported()) { toast(`${why} 이 브라우저는 기본 음성도 지원하지 않아요.`, { err: true }); setListenLabel(); return; }
  toast(`${why} 브라우저 음성으로 읽어요.`, { err: true, ms: 4500 });
  speakEnglish(text);
}

/** Must run inside the tap: iOS only lets an element play later (after the fetch) if it was played in the gesture. */
function primeAudio() {
  const au = listen.audio || (listen.audio = new Audio());
  au.preload = 'auto';
  au.src = silentWav || (silentWav = silentWavDataUri());
  au.play()?.catch?.(() => {});
  if (ttsSupported()) { // same for the speechSynthesis fallback
    const u = new window.SpeechSynthesisUtterance('');
    u.volume = 0;
    window.speechSynthesis.speak(u);
  }
  return au;
}

function startListening(text, key) {
  stopSpeaking(); // also cancels a browser-voice utterance from another button (its late onend sees a new token)
  listen.key = key;
  setListenLabel();
  if (!settings.elevenKey) { speakEnglish(text); return; }
  const token = listen.token;
  const au = primeAudio();
  listen.state = 'loading';
  setListenLabel();
  getSpeech({ apiKey: settings.elevenKey, model: settings.ttsModel, text }).then(({ bytes }) => {
    if (token !== listen.token) return; // stopped or left meanwhile — the clip is cached for next time
    listen.url = URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }));
    au.onended = () => { if (token === listen.token) { stopSpeaking(); setListenLabel(); } };
    au.onerror = () => { if (token === listen.token) fallbackSpeak(text, '받은 음성을 재생하지 못했어요.'); };
    au.src = listen.url;
    listen.state = 'playing';
    setListenLabel();
    au.play()?.catch?.((err) => { if (token === listen.token && err?.name !== 'AbortError') fallbackSpeak(text, '음성을 재생하지 못했어요.'); });
  }, (err) => {
    if (token === listen.token) fallbackSpeak(text, ttsErrorKo(err));
  });
}

// ---------------------------------------------------------------- 필사
const speakerHtml = (sp) => (sp ? `<span class="cp-spk" aria-label="${sp} 화자">${sp}</span>` : '');

/** Whole material, one line per speaker turn. */
function fullSourceHtml(en, test = 'copy-source') {
  const lines = String(en).split('\n').map((l) => {
    const m = l.match(/^([AB]): /);
    return `<span class="cp-line">${m ? speakerHtml(m[1]) : ''}<span>${esc(m ? l.slice(m[0].length) : l)}</span></span>`;
  });
  return `<p class="final-text cp-source cp-lines" lang="en" data-test="${test}" data-mode="all">${lines.join('')}</p>`;
}

/** [원문 듣기] 글: 한 문장씩 보기면 지금 문장 하나 (가려 둔 문장도), 전체 보기면 전체. 화자 표시는 읽지 않아요. */
function copyListenText(m) {
  const sents = materialSentences(m.en);
  if (copySent.mid !== m.id || copySent.all || sents.length <= 1) return stripSpeakers(m.en).replace(/\n/g, ' ');
  return sents[Math.min(copySent.idx, sents.length - 1)].text;
}

/** 원문 카드 본문: 기본은 현재 문장 하나만 (가리면 그 문장만 숨김), 작은 토글로 전체. */
function copySentHtml(m) {
  if (copySent.mid !== m.id) resetCopySent(m.id);
  const sents = materialSentences(m.en);
  const n = sents.length;
  copySent.idx = Math.min(copySent.idx, Math.max(0, n - 1));
  const i = copySent.idx;
  const toggle = `<button class="btn btn-sm btn-ghost cp-all" data-action="copy-sent-all" data-test="copy-sent-all" aria-pressed="${copySent.all}">${copySent.all ? '한 문장씩 보기' : '전체 보기'}</button>`;
  if (copySent.all || n <= 1) {
    return `<div class="cp-sent-head"><span class="caption" data-test="copy-sent-pos">${n > 1 ? `전체 ${n}문장` : ''}</span>${n > 1 ? toggle : ''}</div>${fullSourceHtml(m.en)}`;
  }
  const body = copySent.hidden
    ? `<div class="cp-sent-box cp-sent-hidden" data-test="copy-sent-hidden"><span class="muted">이 문장을 가렸어요. 기억나는 대로 써 보세요.</span></div>`
    : `<div class="cp-sent-box">${speakerHtml(sents[i].speaker)}<p class="final-text cp-source" lang="en" data-test="copy-source" data-mode="sentence">${esc(sents[i].text)}</p></div>`;
  return `<div class="cp-sent-head"><span class="cp-sent-pos" data-test="copy-sent-pos" aria-live="polite">문장 <b>${i + 1}</b> / ${n}</span>${toggle}</div>
    ${body}
    <div class="row cp-sent-nav" data-test="copy-sent-nav">
      <button class="btn btn-sm" data-action="copy-sent-prev" data-test="copy-sent-prev" ${i === 0 ? 'disabled' : ''}>${icon.back}이전</button>
      <button class="btn btn-sm btn-ghost" data-action="copy-sent-hide" data-test="copy-sent-hide" aria-pressed="${copySent.hidden}">${copySent.hidden ? '이 문장 다시 보기' : '이 문장 가리기'}</button>
      <button class="btn btn-sm" data-action="copy-sent-next" data-test="copy-sent-next" ${i === n - 1 ? 'disabled' : ''}>다음${icon.next}</button>
    </div>`;
}

function copyCompareHtml(original, typed) {
  const r = compareCopy(original, typed);
  const side = (toks, typedSide) => toks.map((t) => {
    if (t.speaker) return `<span class="cp-spk-t">${esc(t.text)}</span>`;
    if (t.sep || t.mark === 'ok') return esc(t.text);
    if (t.mark === 'typo') return `<mark class="cp-typo"${typedSide ? '' : ` title="내가 쓴 철자: ${esc(t.typed)}"`}>${esc(t.text)}</mark>`;
    if (t.mark === 'missing') return `<mark class="cp-miss">${esc(t.text)}</mark>`;
    if (t.mark === 'extra') return `<del class="cp-extra">${esc(t.text)}</del>`;
    return `<span class="cp-rest">${esc(t.text)}</span>`;
  }).join('');
  const marked = r.typos.length + r.missing + r.extra;
  const note = r.identical ? '원문과 똑같이 썼어요.'
    : !marked ? '여기까지 틀린 곳 없이 썼어요. 흐린 부분은 아직 안 쓴 곳이에요.'
      : '표시한 곳만 원문과 다시 비교해 보세요. 대소문자와 문장부호는 보지 않아요.';
  return `<div class="card card-pad cp-cmp" data-test="copy-compare">
    <div class="section-title cp-cmp-head" style="margin-bottom:8px"><h2 class="h2">원문과 대조</h2>
      <span class="cp-legend"><mark class="cp-typo">틀린 철자</mark><mark class="cp-miss">빠진 단어</mark><del class="cp-extra">덧붙인 단어</del></span></div>
    <p class="small muted" data-test="copy-note">${note}</p>
    <div class="compare" style="margin-top:14px">
      <div><h3 class="label muted">원문</h3><p class="final-text cp-text" lang="en" data-test="cp-orig">${side(r.orig, false)}</p></div>
      <div><h3 class="label" style="color:var(--accent)">내가 쓴 글</h3><p class="final-text cp-text" lang="en" data-test="cp-typed">${typed.trim() ? side(r.typed, true) : '<span class="muted">아직 쓴 글이 없어요.</span>'}</p></div>
    </div>
    ${r.typos.length ? `<ul class="cp-typos" data-test="cp-typos">${r.typos.map((x) => `<li lang="en"><del>${esc(x.typed)}</del> → <b>${esc(x.orig)}</b></li>`).join('')}</ul>` : ''}
  </div>`;
}

/** 대조 뒤: 한글 뜻, 핵심 표현, 노트. */
function meaningHtml(m) {
  const expr = (m.expressions || []).filter(Boolean);
  return `<div class="card card-pad section-tight cp-meaning" data-test="copy-meaning">
    <h2 class="h2">한글 뜻</h2>
    <p class="cp-ko" data-test="copy-ko">${esc(m.ko || '')}</p>
    ${expr.length ? `<h3 class="label" style="margin-top:16px">핵심 표현</h3><ul class="cp-expr" data-test="copy-expr">${expr.map((x) => `<li lang="en">${esc(x)}</li>`).join('')}</ul>` : ''}
    ${m.note ? `<p class="cp-note" data-test="copy-note-ko">${icon.info}<span>${esc(m.note)}</span></p>` : ''}
  </div>`;
}

/** Old-app passage: no Korean meaning was stored, only its question (논리형) and key expressions. */
function oldSourceHtml(src) {
  const expr = (src.expressions || []).filter(Boolean);
  if (!src.questionKo && !expr.length) return '';
  return `<div class="card card-pad section-tight cp-meaning" data-test="old-source-meta">
    ${src.questionKo ? `<h2 class="h2">질문</h2><p class="cp-ko" data-test="old-question-ko">${esc(src.questionKo)}</p>` : ''}
    ${expr.length ? `<h3 class="label" style="margin-top:${src.questionKo ? 16 : 0}px">핵심 표현</h3><ul class="cp-expr" data-test="copy-expr">${expr.map((x) => `<li lang="en">${esc(x)}</li>`).join('')}</ul>` : ''}
  </div>`;
}

function categoryBar() {
  const opts = [{ id: 'all', label: '전체' }, ...CATEGORIES];
  return `<div class="cat-bar" role="group" aria-label="상황 고르기" data-test="cat-bar">${opts.map((c) => `<button class="cat-opt" data-cat="${c.id}" aria-pressed="${settings.category === c.id}">${esc(c.label)}</button>`).join('')}</div>`;
}

function viewCopy() {
  const { material: m, entry } = store.current(settings.category);
  if (!m) return { title: '필사', html: `${categoryBar()}${emptyState({ title: '재료를 찾지 못했어요', body: '다른 상황을 골라 보세요.' })}` };
  const text = entry?.text || '';
  const checked = !!entry?.checkedAt;
  const total = materialWordCount(m.en);
  const dialogue = isDialogue(m.en);

  const original = `<div class="card card-pad cp-original" data-test="copy-original" data-material="${esc(m.id)}">
      <div class="section-title cp-orig-head"><div class="row" style="gap:6px">${catChip(m.category)}<span class="chip chip-quiet" data-test="copy-level">${esc(m.level)}</span></div><span class="caption">${dialogue ? '대화' : '짧은 글'}</span></div>
      <div id="cp-sent">${copySentHtml(m)}</div>
      <div class="row" style="margin-top:14px">${listenButton({ key: 'copy', label: '원문 듣기', test: 'copy-listen' })}</div></div>`;
  const editor = `<div class="card editor section-tight">
      <label class="sr-only" for="copy-text">따라 쓰기</label>
      <textarea id="copy-text" lang="en" spellcheck="false" autocomplete="off" autocorrect="off" autocapitalize="off" maxlength="${MAX_TEXT}" placeholder="Copy it one sentence at a time.">${esc(text)}</textarea>
      <div class="editor-meta"><span id="copy-wc" data-test="copy-wc">${countWords(text)} / ${total}단어</span><span id="copy-savestate" data-test="copy-savestate" class="${store.saveOk ? '' : 'err'}">${!store.saveOk ? '저장 실패 · 저장 공간 부족' : text ? '저장됨' : '자동 저장'}</span></div></div>
    ${dialogue ? '<p class="caption" style="margin-top:6px" data-test="copy-speaker-hint">A:, B: 같은 화자 표시는 쓰지 않아도 돼요.</p>' : ''}`;
  const actions = checked
    ? `<div class="row cta-row" style="margin-top:14px"><button class="btn" data-action="copy-check" data-test="copy-check">다시 대조하기</button></div>`
    : `<div class="row cta-row" style="margin-top:14px"><button class="btn btn-primary" data-action="copy-check" data-test="copy-check">다 썼어요 · 원문과 대조</button>
      <button class="btn btn-ghost" data-action="copy-other" data-test="copy-other">${icon.skip}다른 거</button></div>
      <p class="caption" style="margin-top:8px">점수는 없어요. 틀린 철자·빠진 단어·덧붙인 단어만 표시해요.</p>`;
  const after = checked ? `${meaningHtml(m)}
    <div class="row cp-next" data-test="copy-next-row"><button class="btn btn-primary" data-action="copy-next" data-test="copy-next">다음 필사${icon.next}</button></div>` : '';

  return {
    title: '필사',
    html: `${categoryBar()}
      <p class="cp-guide" data-test="copy-guide">${icon.info}<span>한 문장씩 보고 따라 쓴 뒤 소리 내어 읽어 보세요. 다 쓰면 원문과 대조해요.</span></p>
      ${original}${editor}${actions}
      <div id="copy-compare" class="section-tight">${checked ? copyCompareHtml(m.en, text) : ''}</div>
      ${after}`,
    mount() {
      // 모바일의 가로로 넘기는 상황 줄: 고른 상황이 화면 밖에 있으면 가운데로 (다시 그리면 처음으로 돌아가니까)
      const bar = $('.cat-bar');
      const on = bar?.querySelector('[aria-pressed="true"]');
      if (on && bar.scrollWidth > bar.clientWidth) {
        const r = on.getBoundingClientRect(), br = bar.getBoundingClientRect();
        bar.scrollLeft += r.left - br.left - (br.width - r.width) / 2;
      }
      const ta = $('#copy-text');
      let timer;
      const saveNow = () => {
        clearTimeout(timer);
        flushPending = null;
        const e = store.saveText(ta.value);
        const el = $('#copy-savestate');
        if (el) { el.textContent = store.saveOk ? (e ? '저장됨 · 방금' : '자동 저장') : '저장 실패 · 저장 공간 부족'; el.classList.toggle('err', !store.saveOk); }
        const cmp = $('#copy-compare');
        if (cmp && e?.checkedAt) cmp.innerHTML = copyCompareHtml(m.en, ta.value);
      };
      ta.addEventListener('input', () => {
        $('#copy-wc').textContent = `${countWords(ta.value)} / ${total}단어`;
        $('#copy-savestate').textContent = '입력 중…';
        clearTimeout(timer);
        timer = setTimeout(saveNow, 500);
        flushPending = saveNow;
      });
      ta.addEventListener('blur', () => { if (flushPending === saveNow) saveNow(); });

      vroot().addEventListener('click', (e) => {
        const c = e.target.closest('[data-cat]');
        if (c) {
          if (c.dataset.cat === settings.category) return;
          settings.category = c.dataset.cat;
          persistSettings();
          stopSpeaking();
          render(); // keeps the material if it belongs to the new category
          return;
        }
        const b = e.target.closest('[data-action]');
        if (!b) return;
        const a = b.dataset.action;
        if (a === 'listen') toggleListen('copy', copyListenText(m));
        if (a.startsWith('copy-sent-')) {
          const n = materialSentences(m.en).length;
          if (a === 'copy-sent-prev' && copySent.idx > 0) Object.assign(copySent, { idx: copySent.idx - 1, hidden: false });
          else if (a === 'copy-sent-next' && copySent.idx < n - 1) Object.assign(copySent, { idx: copySent.idx + 1, hidden: false });
          else if (a === 'copy-sent-hide') copySent.hidden = !copySent.hidden;
          else if (a === 'copy-sent-all') copySent.all = !copySent.all;
          else return;
          stopSpeaking(); setListenLabel(); // 다음 문장에서 [원문 듣기]를 누르면 그 문장만 (자동 재생 없음)
          // update the card in place so the textarea (and its pending save) is untouched
          const hadFocus = document.activeElement === b;
          $('#cp-sent').innerHTML = copySentHtml(m);
          if (hadFocus) ($(`#cp-sent [data-action="${a}"]:not([disabled])`) || $('#cp-sent [data-action="copy-sent-hide"]') || $('#cp-sent [data-action="copy-sent-all"]'))?.focus();
        }
        if (a === 'copy-check') {
          if (!ta.value.trim()) { toast('먼저 원문을 따라 써 주세요.', { err: true }); ta.focus(); return; }
          flushPending = null;
          clearTimeout(timer);
          store.check(ta.value);
          if (!store.saveOk) { toast('저장하지 못했어요. 브라우저 저장 공간이 가득 찼어요.', { err: true }); return; }
          render({ keepScroll: true });
          $('[data-test=copy-compare]')?.scrollIntoView({ block: 'start' });
        }
        if (a === 'copy-other' || a === 'copy-next') {
          if (flushPending) saveNow();
          stopSpeaking();
          store.next(settings.category);
          if (a === 'copy-other' && ta.value.trim()) toast('쓰던 글은 저장해 뒀어요. 다음에 이 재료가 나오면 이어서 써요.');
          render();
          window.scrollTo(0, 0);
        }
      });
    },
  };
}

// ---------------------------------------------------------------- 기록
function viewHistory({ id }) {
  if (id) return viewHistoryItem(id);
  const st = store.stats();
  const groups = store.history();
  const t = today();
  const drafts = store.entries().filter((e) => !e.checkedAt && e.text.trim() && sourceOf(e))
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  // old-app passages are one long paragraph: their first sentence is enough to recognize them
  const firstLine = (src) => { const l = stripSpeakers(src?.en || '').split('\n')[0]; return esc(src?.old ? (l.match(/^.*?[.!?](?=\s|$)/)?.[0] || l) : l); };
  const draftHtml = drafts.length ? `<section class="hgroup" data-test="history-drafts"><h2>쓰다 만 필사</h2><div class="card"><ul class="rlist">${drafts.map((e) => {
    const src = sourceOf(e);
    // a material can be continued; an old-app draft can only be looked at (its passage is not in this app)
    const href = MATERIAL_BY_ID[e.materialId] ? `#/?m=${encodeURIComponent(e.materialId)}` : `#/history/${encodeURIComponent(e.id)}`;
    return `<li><a class="hitem" href="${href}" data-test="history-draft"><div class="hbody"><p class="en" lang="en">${firstLine(src)}</p><div class="hmeta">${catChip(src.category)}${oldChips(src)}<span class="chip chip-quiet">쓰는 중</span></div></div><span class="cta">${src.old ? '보기' : '이어 쓰기'}</span></a></li>`;
  }).join('')}</ul></div></section>` : '';
  const list = groups.map((g) => `<section class="hgroup"><h2>${formatKo(g.date)}${g.date === t ? ' · 오늘' : ''}</h2><div class="card"><ul class="rlist">${g.entries.map((e) => {
    const src = sourceOf(e);
    return `<li><a class="hitem" href="#/history/${encodeURIComponent(e.id)}" data-test="history-item"><div class="hbody"><p class="en" lang="en">${firstLine(src)}</p><div class="hmeta">${catChip(src?.category)}${oldChips(src)}${checkTimeHtml(e)}</div></div><span class="cta">${icon.arrow}</span></a></li>`;
  }).join('')}</ul></div></section>`).join('');
  return {
    title: '기록',
    html: `<header class="page-head"><div><h1 class="h-display">기록</h1><p class="lead" data-test="history-stats">오늘 ${st.today}개 · 전체 ${st.total}개</p></div></header>
      ${draftHtml}${list || (drafts.length ? '' : emptyState({ title: '아직 기록이 없어요', body: '필사하고 원문과 대조하면 여기에 날짜별로 쌓여요.', actions: '<a class="btn btn-primary" href="#/">필사하러 가기</a>' }))}`,
  };
}

function viewHistoryItem(id) {
  const e = store.entry(id);
  const src = e && (e.checkedAt || (e.from === 'v1' && e.text.trim())) ? sourceOf(e) : null;
  if (!src) return viewNotFound();
  const when = e.checkedAt ? `${formatKo(e.checkedOn)}${e.from === 'v1' ? ' · 예전 앱' : ` · ${timeOf(e.checkedAt)}`}`
    : `${e.v1?.date ? `${formatKo(e.v1.date)} · ` : ''}예전 앱 · 대조 전`;
  return {
    title: '기록',
    html: `<a class="back" href="#/history">${icon.back}기록</a>
      <header class="page-head"><div><p class="eyebrow" data-test="history-when">${when}</p><h1 class="h-display">필사 다시 보기</h1></div></header>
      <div class="card card-pad cp-original" data-test="history-original"><div class="section-title cp-orig-head"><div class="row" style="gap:6px">${catChip(src.category)}${oldChips(src)}${src.level ? `<span class="chip chip-quiet">${esc(src.level)}</span>` : ''}</div>${listenButton({ key: `hist:${e.id}`, label: '원문 듣기', test: 'history-listen' })}</div>
        ${fullSourceHtml(src.en, 'history-source')}</div>
      <div class="section-tight">${copyCompareHtml(src.en, e.text)}</div>
      ${src.old ? oldSourceHtml(src) : meaningHtml(src)}
      ${MATERIAL_BY_ID[e.materialId] ? `<div class="row cp-next"><a class="btn" href="#/?m=${encodeURIComponent(e.materialId)}" data-test="history-again">이 재료 다시 필사하기</a></div>` : ''}`,
    mount() {
      vroot().addEventListener('click', (ev) => {
        if (ev.target.closest('[data-action="listen"]')) toggleListen(`hist:${e.id}`, stripSpeakers(src.en).replace(/\n/g, ' '));
      });
    },
  };
}

// ---------------------------------------------------------------- 설정
function viewSettings() {
  const all = store.entries();
  const done = all.filter((e) => e.checkedAt).length;
  return {
    title: '설정',
    html: `<header class="page-head"><div><h1 class="h-display">설정</h1><p class="lead">설정과 기록은 이 기기에만 저장돼요.</p></div></header>
    <div class="settings">
      <section class="card card-pad" aria-labelledby="s-font" data-test="font-settings"><h2 class="h2" id="s-font">글자 크기</h2><p class="lead">원문과 입력칸 글자 크기예요.</p>
        <div class="seg" role="group" aria-label="글자 크기">${FONT_SIZES.map((f) => `<button data-font="${f.id}" aria-pressed="${settings.fontSize === f.id}">${esc(f.label)}</button>`).join('')}</div>
      </section>

      <section class="card card-pad" aria-labelledby="s-data" data-test="data-settings"><h2 class="h2" id="s-data">백업</h2><p class="lead">필사 ${done}개${all.length > done ? ` · 쓰는 중 ${all.length - done}개` : ''}</p>
        <div class="row"><button class="btn" data-action="export" data-test="export">${icon.download}JSON 내보내기</button>
          <label class="btn" for="importfile">${icon.upload}JSON 가져오기</label><input id="importfile" type="file" accept="application/json,.json" class="sr-only" data-test="importfile"></div>
        <p class="caption" style="margin-top:10px">가져오기는 지금 기록을 지우지 않고 합쳐요. 예전 영어 쓰기 앱에서 내보낸 파일도 넣을 수 있어요(필사 기록만 가져와요). 내보낸 파일에는 API 키가 들어가지 않아요.</p>
      </section>

      <section class="card card-pad" aria-labelledby="s-tts" data-test="tts-settings"><h2 class="h2" id="s-tts">듣기 <small class="muted">(선택)</small></h2>
        <p class="lead">[원문 듣기]는 키 없이 브라우저 음성으로 읽어요. ElevenLabs 키를 넣으면 이 기기에서만 ${TTS_VOICE.name} 목소리로 읽고, 실패하면 브라우저 음성으로 읽어요.</p>
        <details class="adv" ${settings.elevenKey ? 'open' : ''}><summary>ElevenLabs 목소리 쓰기</summary>
          <div class="field" style="margin-top:12px"><label for="elevenkey">ElevenLabs API 키</label>
            <div class="input-row"><input id="elevenkey" class="input mono" type="password" autocomplete="off" spellcheck="false" placeholder="sk_…" value="${esc(settings.elevenKey)}">
            <button class="btn" data-action="toggle-eleven" aria-label="키 보기/숨기기">${icon.eye}</button><button class="btn btn-primary" data-action="save-eleven">저장</button></div>
            <span class="hint">키는 <a href="https://elevenlabs.io/app/settings/api-keys" target="_blank" rel="noopener">elevenlabs.io</a>에서 만들 수 있어요. 이 브라우저에만 저장되고 내보내기에 포함되지 않아요. 한 번 받은 음성은 이 기기에 저장해 다시 들을 때 크레딧을 쓰지 않아요.</span></div>
          <div class="row" style="margin-top:16px"><button class="btn" data-action="test-eleven" data-test="test-eleven">연결 확인</button>${settings.elevenKey ? '<button class="btn btn-ghost" data-action="clear-eleven">키 지우기</button>' : ''}<span class="status-line" id="eleven-status" data-test="eleven-status"></span></div>
        </details>
      </section>
      <section class="card card-pad" aria-labelledby="s-offline" data-test="offline-settings"><h2 class="h2" id="s-offline">오프라인</h2>
        <p class="lead" id="sw-status" data-test="sw-status">${swSupported() ? '확인 중…' : '이 주소에서는 오프라인 저장을 쓸 수 없어요. https 주소(또는 이 기기의 localhost)로 열면 인터넷 없이도 열려요. 필사와 기록은 그대로 쓸 수 있어요.'}</p>
      </section>
    </div>`,
    mount() {
      if (swSupported()) {
        const show = (v) => { const el = $('#sw-status'); if (el) el.textContent = v ? `인터넷이 없어도 열려요 · 앱 버전 ${v.version}` : '오프라인용 파일을 준비하고 있어요. 잠시 뒤 다시 확인해 주세요.'; };
        swVersion().then((v) => (v || !navigator.serviceWorker.controller ? v : null)).then(show);
        navigator.serviceWorker.addEventListener('controllerchange', () => swVersion().then(show), { once: true });
      }
      const status = (msg, cls = '') => { const s = $('#eleven-status'); if (s) { s.textContent = msg; s.className = `status-line ${cls}`; } };
      vroot().addEventListener('change', async (e) => {
        if (e.target.id !== 'importfile') return;
        const f = e.target.files?.[0];
        e.target.value = '';
        if (!f) return;
        try {
          const c = store.importData(JSON.parse(await f.text()));
          toast(c.from === 'v1' && !c.added && !c.updated ? '예전 앱 파일에 새로 가져올 필사 기록이 없어요.'
            : `${c.from === 'v1' ? '예전 앱 필사 기록을 ' : ''}가져왔어요 · 새 기록 ${c.added}개${c.updated ? `, 갱신 ${c.updated}개` : ''}`);
          render({ keepScroll: true });
        } catch (err) { toast(err.koMessage || '파일을 읽지 못했어요. JSON 파일인지 확인해 주세요.', { err: true }); }
      });
      vroot().addEventListener('click', async (e) => {
        const fs = e.target.closest('button[data-font]');
        if (fs) { settings.fontSize = fs.dataset.font; persistSettings(); applyFontSize(); render({ keepScroll: true }); return; }
        const b = e.target.closest('[data-action]');
        if (!b) return;
        const a = b.dataset.action;
        if (a === 'export') {
          const data = JSON.stringify(store.exportData(), null, 2);
          const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
          const link = Object.assign(document.createElement('a'), { href: url, download: `english-copy-${today()}.json` });
          document.body.append(link); link.click(); link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          toast('내보냈어요');
        }
        if (a === 'toggle-eleven') { const i = $('#elevenkey'); i.type = i.type === 'password' ? 'text' : 'password'; }
        if (a === 'save-eleven') { settings.elevenKey = $('#elevenkey').value.trim(); persistSettings(); render({ keepScroll: true }); toast(settings.elevenKey ? '저장했어요' : '키를 지웠어요 · 브라우저 음성으로 읽어요'); }
        if (a === 'clear-eleven') { settings.elevenKey = ''; persistSettings(); render({ keepScroll: true }); toast('키를 지웠어요 · 브라우저 음성으로 읽어요'); }
        if (a === 'test-eleven') {
          settings.elevenKey = $('#elevenkey').value.trim(); persistSettings();
          if (!settings.elevenKey) { status('키를 먼저 넣어 주세요.', 'err'); return; }
          status('확인 중…');
          b.disabled = true;
          try {
            await requestSpeech({ apiKey: settings.elevenKey, model: settings.ttsModel, text: TTS_TEST_TEXT });
            status(`연결됐어요 · ${TTS_VOICE.name} 목소리로 음성을 받았어요`, 'ok');
          } catch (err) { status(`연결 실패 · ${ttsErrorKo(err)}`, 'err'); }
          b.disabled = false;
        }
      });
    },
  };
}

// ---------------------------------------------------------------- boot
function boot() {
  applyFontSize();
  window.addEventListener('error', (e) => { console.error(e.error || e.message); toast('문제가 생겼지만 기록은 안전해요. 계속 써도 돼요.', { err: true }); });
  window.addEventListener('unhandledrejection', (e) => { e.preventDefault(); console.error(e.reason); toast('문제가 생겼지만 기록은 안전해요.', { err: true }); });
  window.addEventListener('hashchange', go);
  window.addEventListener('pagehide', () => flushPending?.());
  // Another tab of this browser saved: merge its records (never written over) and follow its settings.
  window.addEventListener('storage', (e) => {
    if (e.storageArea !== localStorage) return;
    if (e.key === SETTINGS_KEY || e.key === null) { Object.assign(settings, loadSettings()); applyFontSize(); }
    if (e.key === COPY_KEY || e.key === null) store.reload();
    if (e.key === SETTINGS_KEY || e.key === COPY_KEY || e.key === null) rerenderIfSafe();
  });
  store.subscribe(() => {
    if (!store.saveOk) toast('저장하지 못했어요. 브라우저 저장 공간이 가득 찼어요. 설정 → JSON 내보내기로 백업해 주세요.', { err: true, ms: 6000 });
  });
  // the date can roll over while the tab is open (오늘 N개)
  let lastDay = today();
  setInterval(() => { const d = today(); if (d !== lastDay) { lastDay = d; if (current.name === 'history') rerenderIfSafe(); } }, 30_000);
  // Offline: a new version reloads the page once, but never while something is being typed (text is saved first).
  registerServiceWorker({
    flush: () => flushPending?.(),
    busy: () => {
      const a = document.activeElement;
      if (a && (a.tagName === 'TEXTAREA' || a.tagName === 'INPUT') && viewEl().contains(a)) return true;
      const k = $('#elevenkey');
      return !!k && k.value.trim() !== settings.elevenKey; // a key typed but not saved yet
    },
  });
  if (migrated?.added) toast(`예전 앱의 필사 기록 ${migrated.added}개를 옮겨 왔어요 · 기록에서 볼 수 있어요`, { ms: 5000 });
  go();
}

boot();

// test/debug hook (read-only helpers)
window.__ew = { store, settings, today, listen };
