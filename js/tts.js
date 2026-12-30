// ElevenLabs text-to-speech for 필사 "원문 듣기", with an IndexedDB clip cache.
// The key lives only in device settings (ew.copy.settings.v1) and is sent only in the xi-api-key header.
// Every failure becomes a TtsError with a stable `code` and a short Korean message;
// the caller falls back to the browser voice (speechSynthesis).

export const TTS_BASE_URL = 'https://api.elevenlabs.io';
export const TTS_VOICE = { id: 'TX3LPaxmHKxFdv7VOQHJ', name: 'Liam' };
export const DEFAULT_TTS_MODEL = 'eleven_v4';
export const TTS_TIMEOUT_MS = 45_000;
export const TTS_TEST_TEXT = 'Hello! This is a quick voice check.';
export const TTS_DB = 'english-writing-tts';
const STORE = 'clips';

const MESSAGES_KO = {
  no_key: 'ElevenLabs API 키가 없어요.',
  auth: 'ElevenLabs 키가 올바르지 않아요.',
  quota: 'ElevenLabs 크레딧이 부족해요.',
  network: 'ElevenLabs에 연결하지 못했어요.',
  timeout: 'ElevenLabs 응답이 너무 늦어서 멈췄어요.',
  rate: 'ElevenLabs 요청이 너무 많아요. 잠시 후 다시 해 주세요.',
  voice: 'ElevenLabs 목소리를 찾지 못했어요.',
  server: 'ElevenLabs 서버에 일시적인 문제가 있어요.',
  bad_response: 'ElevenLabs 응답에서 음성을 읽지 못했어요.',
  http: 'ElevenLabs가 요청을 거절했어요.',
};

export class TtsError extends Error {
  constructor(code, status = 0, detail = '') {
    super((MESSAGES_KO[code] || MESSAGES_KO.http) + (code === 'http' && status ? ` (${status})` : ''));
    this.name = 'TtsError';
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

/** ElevenLabs error body → code. 401 is both "bad key" and "quota_exceeded"; tell them apart by detail. */
export function classifyTtsError(status, body) {
  const d = body && typeof body === 'object' ? body.detail : null;
  const tag = d && typeof d === 'object' ? `${d.status || ''} ${d.code || ''} ${d.message || ''}` : String(d || '');
  if (status === 402 || /quota|credit|payment_required|insufficient/i.test(tag)) return 'quota';
  if (status === 401 || status === 403) return 'auth';
  if (status === 404 || /voice_not_found/i.test(tag)) return 'voice';
  if (status === 429) return 'rate';
  if (status >= 500) return 'server';
  return 'http';
}

export const clipKey = (model, voice, text) => `${model}|${voice}|${text}`;

/**
 * POST /v1/text-to-speech/{voice}/with-timestamps → { bytes: Uint8Array (mp3), alignment }.
 * @param {{apiKey:string, text:string, model?:string, voice?:string, baseUrl?:string, fetchImpl?:Function, timeoutMs?:number}} o
 */
export async function requestSpeech(o) {
  const apiKey = String(o.apiKey || '').trim();
  if (!apiKey) throw new TtsError('no_key');
  const voice = o.voice || TTS_VOICE.id;
  const fetchImpl = o.fetchImpl || ((...a) => globalThis.fetch(...a));
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, o.timeoutMs || TTS_TIMEOUT_MS);
  try {
    let res;
    try {
      res = await fetchImpl(`${o.baseUrl || TTS_BASE_URL}/v1/text-to-speech/${encodeURIComponent(voice)}/with-timestamps?output_format=mp3_44100_128`, {
        method: 'POST',
        headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ text: o.text, model_id: o.model || DEFAULT_TTS_MODEL, voice_settings: { stability: 0.5, similarity_boost: 0.75 } }),
        signal: ctrl.signal,
      });
    } catch {
      throw new TtsError(timedOut ? 'timeout' : 'network');
    }
    let body = null;
    try { body = await res.json(); } catch { body = null; }
    if (!res.ok) throw new TtsError(classifyTtsError(res.status, body), res.status);
    const b64 = body && typeof body.audio_base64 === 'string' ? body.audio_base64 : '';
    let bytes;
    try { bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); } catch { bytes = null; }
    if (!bytes || !bytes.length) throw new TtsError('bad_response', res.status);
    return { bytes, alignment: body.alignment || null };
  } catch (e) {
    if (e instanceof TtsError) throw e;
    throw new TtsError(timedOut ? 'timeout' : 'network');
  } finally {
    clearTimeout(timer);
  }
}

/** In-memory cache (tests, or when IndexedDB is unavailable, e.g. some private modes). */
export function memoryClipCache() {
  const m = new Map();
  return { async get(k) { return m.get(k) || null; }, async put(k, v) { m.set(k, v); }, size: () => m.size };
}

/** IndexedDB cache `english-writing-tts` / `clips`, keyed by clipKey. Falls back to memory on any IDB failure. */
export function idbClipCache(idb = globalThis.indexedDB) {
  const mem = memoryClipCache();
  let dbp = null;
  const open = () => {
    if (!idb) return Promise.resolve(null);
    if (!dbp) {
      dbp = new Promise((resolve) => {
        try {
          const r = idb.open(TTS_DB, 1);
          r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE); };
          r.onsuccess = () => resolve(r.result);
          r.onerror = r.onblocked = () => resolve(null);
        } catch { resolve(null); }
      });
    }
    return dbp;
  };
  const tx = async (mode, fn) => {
    const db = await open();
    if (!db) return undefined;
    return new Promise((resolve) => {
      try {
        const t = db.transaction(STORE, mode);
        const req = fn(t.objectStore(STORE));
        t.oncomplete = () => resolve(req.result);
        t.onerror = t.onabort = () => resolve(undefined);
      } catch { resolve(undefined); }
    });
  };
  return {
    async get(k) {
      const v = await tx('readonly', (s) => s.get(k));
      return v || mem.get(k);
    },
    async put(k, v) {
      await mem.put(k, v);
      await tx('readwrite', (s) => s.put(v, k));
    },
  };
}

/**
 * Cached clip or a fresh one from ElevenLabs (then cached). Concurrent calls for the same key share one request.
 * Returns { bytes: Uint8Array, cached: boolean }.
 */
export function createSpeechSource({ cache = memoryClipCache(), fetchImpl, baseUrl, timeoutMs } = {}) {
  const inflight = new Map();
  return async function getSpeech({ apiKey, text, model = DEFAULT_TTS_MODEL, voice = TTS_VOICE.id }) {
    const key = clipKey(model, voice, text);
    const hit = await cache.get(key).catch(() => null);
    if (hit && hit.audio) return { bytes: new Uint8Array(hit.audio), cached: true };
    if (inflight.has(key)) return inflight.get(key);
    const p = (async () => {
      const { bytes } = await requestSpeech({ apiKey, text, model, voice, fetchImpl, baseUrl, timeoutMs });
      // ArrayBuffer (not Blob): stored reliably in every browser's IndexedDB.
      await cache.put(key, { audio: bytes.slice().buffer, type: 'audio/mpeg', createdAt: Date.now() }).catch(() => {});
      return { bytes, cached: false };
    })();
    inflight.set(key, p);
    p.then(() => inflight.delete(key), () => inflight.delete(key));
    return p;
  };
}

/** Short silent WAV (data URI): played inside the tap so iOS lets the same <audio> play later, after the fetch. */
export function silentWavDataUri(ms = 50, rate = 8000) {
  const n = Math.max(1, Math.round((rate * ms) / 1000));
  const buf = new Uint8Array(44 + n);
  const v = new DataView(buf.buffer);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) buf[o + i] = s.charCodeAt(i); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  str(36, 'data'); v.setUint32(40, n, true);
  buf.fill(128, 44); // 8-bit PCM silence
  let s = '';
  for (const b of buf) s += String.fromCharCode(b);
  return `data:audio/wav;base64,${btoa(s)}`;
}
