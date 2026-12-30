// Device-local settings in `ew.copy.settings.v1` (never exported; the old `ew.settings.v1` is only ever read).
// The ElevenLabs key leaves this device only in the xi-api-key header to ElevenLabs.
import { DEFAULT_TTS_MODEL } from './tts.js';
import { CATEGORIES } from './materials.js';

export const SETTINGS_KEY = 'ew.copy.settings.v1';
export const FONT_SIZES = [
  { id: 'normal', label: '보통' },
  { id: 'large', label: '크게' },
  { id: 'xlarge', label: '아주 크게' },
];

export const DEFAULT_SETTINGS = {
  category: 'all', // 'all' or a CATEGORIES id
  fontSize: 'normal',
  elevenKey: '', // optional: ElevenLabs voice for 원문 듣기 (else the browser voice)
  ttsModel: DEFAULT_TTS_MODEL,
  v1KeyCheckedAt: '', // set once the old app's ElevenLabs key was looked at (so a key cleared later never comes back)
};

export const V1_SETTINGS_KEY = 'ew.settings.v1';

export function loadSettings(ls = globalThis.localStorage) {
  let s = {};
  try { s = JSON.parse(ls.getItem(SETTINGS_KEY) || '{}') || {}; } catch { s = {}; }
  const out = { ...DEFAULT_SETTINGS };
  if (s.category === 'all' || CATEGORIES.some((c) => c.id === s.category)) out.category = s.category;
  if (FONT_SIZES.some((f) => f.id === s.fontSize)) out.fontSize = s.fontSize;
  if (typeof s.elevenKey === 'string') out.elevenKey = s.elevenKey;
  if (typeof s.ttsModel === 'string' && s.ttsModel) out.ttsModel = s.ttsModel;
  if (typeof s.v1KeyCheckedAt === 'string') out.v1KeyCheckedAt = s.v1KeyCheckedAt;
  return out;
}

/**
 * Once per browser: if this app has no ElevenLabs key yet and the old app (`ew.settings.v1`, read only) has one, use it here too.
 * Returns true if `s` changed (and was saved).
 */
export function adoptV1Key(s, ls = globalThis.localStorage, now = () => new Date()) {
  if (s.v1KeyCheckedAt) return false;
  let old = null;
  try { old = JSON.parse(ls.getItem(V1_SETTINGS_KEY) || 'null'); } catch { old = null; }
  if (!old || typeof old !== 'object') return false; // no old settings: nothing to remember
  const key = typeof old.elevenKey === 'string' ? old.elevenKey.trim() : '';
  if (key && !s.elevenKey) s.elevenKey = key;
  s.v1KeyCheckedAt = now().toISOString();
  saveSettings(s, ls);
  return true;
}

export function saveSettings(s, ls = globalThis.localStorage) {
  try { ls.setItem(SETTINGS_KEY, JSON.stringify(s)); return true; } catch { return false; }
}
