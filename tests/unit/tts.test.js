// Item 11 (logic level): ElevenLabs request shape, error classes, clip cache, key stays out of sync/export.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  requestSpeech, createSpeechSource, memoryClipCache, idbClipCache, classifyTtsError, clipKey, TtsError,
  TTS_VOICE, DEFAULT_TTS_MODEL, silentWavDataUri,
} from '../../js/tts.js';
import { loadSettings, saveSettings, SETTINGS_KEY } from '../../js/settings.js';
import { createCopyStore } from '../../js/copy-store.js';

const MP3 = Uint8Array.from([0x49, 0x44, 0x33, 4, 0, 0, 1, 2, 3]);
const okBody = () => ({ audio_base64: Buffer.from(MP3).toString('base64'), alignment: { characters: ['H'] } });
const hangul = /[가-힣]/;

function fakeFetch(respond) {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    const r = await respond(calls.length);
    if (r instanceof Error) throw r;
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => { if (r.raw) return JSON.parse(r.raw); return r.body; } };
  };
  f.calls = calls;
  return f;
}

test('request: URL, xi-api-key header, body (model, Liam, voice settings) match the 영어일기 call', async () => {
  const f = fakeFetch(() => ({ status: 200, body: okBody() }));
  const out = await requestSpeech({ apiKey: ' sk_test ', text: 'Hello there.', fetchImpl: f });
  assert.deepEqual([...out.bytes], [...MP3]);
  assert.equal(f.calls.length, 1);
  const c = f.calls[0];
  assert.equal(c.url, 'https://api.elevenlabs.io/v1/text-to-speech/TX3LPaxmHKxFdv7VOQHJ/with-timestamps?output_format=mp3_44100_128');
  assert.equal(c.init.method, 'POST');
  assert.equal(c.init.headers['xi-api-key'], 'sk_test');
  assert.equal(c.init.headers.Authorization, undefined);
  assert.deepEqual(c.body, { text: 'Hello there.', model_id: 'eleven_v4', voice_settings: { stability: 0.5, similarity_boost: 0.75 } });
  assert.equal(TTS_VOICE.id, 'TX3LPaxmHKxFdv7VOQHJ');
  assert.equal(DEFAULT_TTS_MODEL, 'eleven_v4');
});

test('no key → no_key, no request', async () => {
  const f = fakeFetch(() => ({ status: 200, body: okBody() }));
  await assert.rejects(requestSpeech({ apiKey: '  ', text: 'x', fetchImpl: f }), (e) => e.code === 'no_key');
  assert.equal(f.calls.length, 0);
});

for (const [name, resp, code] of [
  ['401 invalid key', { status: 401, body: { detail: { status: 'invalid_api_key', message: 'Invalid API key' } } }, 'auth'],
  ['401 quota_exceeded', { status: 401, body: { detail: { status: 'quota_exceeded', message: 'This request exceeds your quota of 10000.' } } }, 'quota'],
  ['402 payment required', { status: 402, body: { detail: { code: 'payment_required' } } }, 'quota'],
  ['429', { status: 429, body: { detail: { status: 'too_many_concurrent_requests' } } }, 'rate'],
  ['500', { status: 500, raw: '<html>oops' }, 'server'],
  ['200 without audio', { status: 200, body: { alignment: null } }, 'bad_response'],
  ['200 malformed json', { status: 200, raw: '{nope' }, 'bad_response'],
  ['network error', new TypeError('Failed to fetch'), 'network'],
]) {
  test(`failure: ${name} → ${code} with a Korean message`, async () => {
    const f = fakeFetch(() => resp);
    await assert.rejects(requestSpeech({ apiKey: 'k', text: 'x', fetchImpl: f }), (e) => {
      assert.ok(e instanceof TtsError);
      assert.equal(e.code, code);
      assert.match(e.message, hangul);
      return true;
    });
  });
}

test('auth / quota / network messages are distinct', () => {
  const m = ['auth', 'quota', 'network'].map((c) => new TtsError(c).message);
  assert.equal(new Set(m).size, 3);
  assert.equal(classifyTtsError(401, { detail: 'Unauthorized' }), 'auth');
});

test('timeout → timeout code (request aborted)', async () => {
  const f = (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted'))));
  await assert.rejects(requestSpeech({ apiKey: 'k', text: 'x', fetchImpl: f, timeoutMs: 30 }), (e) => e.code === 'timeout');
});

test('cache: second play of the same paragraph makes no request; key = model|voice|text', async () => {
  const f = fakeFetch(() => ({ status: 200, body: okBody() }));
  const cache = memoryClipCache();
  const get = createSpeechSource({ cache, fetchImpl: f });
  const a = await get({ apiKey: 'k', text: 'Same paragraph.' });
  const b = await get({ apiKey: 'k', text: 'Same paragraph.' });
  assert.equal(a.cached, false);
  assert.equal(b.cached, true);
  assert.deepEqual([...b.bytes], [...MP3]);
  assert.equal(f.calls.length, 1);
  assert.ok(await cache.get(clipKey('eleven_v4', TTS_VOICE.id, 'Same paragraph.')));
  await get({ apiKey: 'k', text: 'Other paragraph.' });
  await get({ apiKey: 'k', text: 'Same paragraph.', model: 'eleven_other' });
  assert.equal(f.calls.length, 3);
});

test('cache: concurrent requests for one paragraph share a single API call; failures are not cached', async () => {
  let n = 0;
  const f = fakeFetch(() => (++n === 1 ? { status: 500, body: {} } : { status: 200, body: okBody() }));
  const get = createSpeechSource({ cache: memoryClipCache(), fetchImpl: f });
  await assert.rejects(get({ apiKey: 'k', text: 'P' }), (e) => e.code === 'server');
  const [x, y] = await Promise.all([get({ apiKey: 'k', text: 'P' }), get({ apiKey: 'k', text: 'P' })]);
  assert.equal(f.calls.length, 2);
  assert.deepEqual([...x.bytes], [...y.bytes]);
});

test('idbClipCache without IndexedDB → falls back to memory, still caches', async () => {
  const c = idbClipCache(undefined);
  assert.equal(await c.get('a'), null);
  await c.put('a', { audio: new ArrayBuffer(2) });
  assert.ok(await c.get('a'));
});

test('settings: ElevenLabs key is device-local in ew.copy.settings.v1, never in the export; old ew.settings.v1 untouched', () => {
  const mem = new Map([['ew.settings.v1', '{"apiKey":"xai-old","elevenKey":"sk_old"}']]);
  const ls = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) };
  const s = loadSettings(ls);
  assert.equal(SETTINGS_KEY, 'ew.copy.settings.v1');
  assert.equal(s.elevenKey, '');
  assert.equal(s.ttsModel, 'eleven_v4');
  assert.ok(!('apiKey' in s) && !('syncKey' in s));
  s.elevenKey = 'sk_eleven_secret';
  saveSettings(s, ls);
  assert.equal(loadSettings(ls).elevenKey, 'sk_eleven_secret');
  assert.match(mem.get(SETTINGS_KEY), /sk_eleven_secret/);
  const store = createCopyStore({ ls });
  store.open('m_cafe_01');
  store.check('Hi there');
  assert.doesNotMatch(JSON.stringify(store.exportData()), /sk_eleven_secret|sk_old/);
  assert.equal(mem.get('ew.settings.v1'), '{"apiKey":"xai-old","elevenKey":"sk_old"}');
});

test('silent WAV prime clip is a valid RIFF/WAVE data URI', () => {
  const uri = silentWavDataUri();
  assert.match(uri, /^data:audio\/wav;base64,/);
  const b = Buffer.from(uri.split(',')[1], 'base64');
  assert.equal(b.toString('latin1', 0, 4), 'RIFF');
  assert.equal(b.toString('latin1', 8, 12), 'WAVE');
  assert.equal(b.readUInt32LE(4), b.length - 8);
});

test('item 14: a sentence and its paragraph are separate clips; each is fetched once and reused', async () => {
  const f = fakeFetch(() => ({ status: 200, body: okBody() }));
  const cache = memoryClipCache();
  const get = createSpeechSource({ cache, fetchImpl: f });
  const s1 = 'At the airport, I went to the check-in counter.';
  const s2 = 'I said to the agent, "I\'d like a window seat."';
  const para = `${s1} ${s2}`;
  for (const t of [s1, s2, s1, para, s2, para]) await get({ apiKey: 'k', text: t });
  assert.deepEqual(f.calls.map((c) => c.body.text), [s1, s2, para]);
  assert.equal(cache.size(), 3);
});
