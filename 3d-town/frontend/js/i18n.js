/**
 * Lightweight, Node-safe internationalization engine for My Kharkiv (uk / ru / en).
 * Without a choice of the player: Russian, the only complete language so far (things, places and many messages of the server). Guarded for Node tests (e.g. tests/walks.mjs).
 */
import UK from './i18n/uk.js';
import RU from './i18n/ru.js';
import EN from './i18n/en.js';

export const LANGS = ['uk', 'ru', 'en'];
export const LANG_LABELS = {
  uk: 'Українська',
  ru: 'Русский',
  en: 'English',
};
export const STORAGE_KEY = 'town3d_lang';

const DICTS = { uk: UK, ru: RU, en: EN };
const listeners = new Set();
let _lang = null;

/** Short texts beside their code: lx(uk, ru, en). */
export const lx = (uk, ru, en) => { const l = getLang(); return l === 'uk' ? uk : l === 'en' ? en : ru; };

export function normalizeLang(v, fallback = 'uk') {
  if (typeof v !== 'string') return fallback;
  const code = v.trim().toLowerCase().replace('_', '-').split('-')[0];
  return LANGS.includes(code) ? code : fallback;
}

function detectInitialLang() {
  if (typeof window !== 'undefined' && window.location && typeof window.location.search === 'string') {
    try {
      const q = new URLSearchParams(window.location.search).get('lang');
      if (q) return normalizeLang(q, 'uk');
    } catch { /* ignore */ }
  }
  if (typeof localStorage !== 'undefined') {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return normalizeLang(saved, 'uk');
    } catch { /* ignore */ }
  }
  return 'ru';
}

export function getLang() {
  if (_lang === null) _lang = detectInitialLang();
  return _lang;
}

export function setLang(code) {
  const next = normalizeLang(code, 'uk');
  const changed = next !== getLang();
  _lang = next;
  if (typeof localStorage !== 'undefined') {
    try { localStorage.setItem(STORAGE_KEY, next); } catch { /* ignore */ }
  }
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = next;
  }
  if (changed) {
    for (const fn of listeners) {
      try { fn(next); } catch (e) { console.error('[i18n]', e); }
    }
  }
  return next;
}

export function onLangChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Translate key with optional {var} interpolation. */
export function t(key, vars) {
  const lang = getLang();
  const dict = DICTS[lang] || UK;
  let s = dict[key];
  if (s === undefined) s = UK[key];
  if (s === undefined) s = RU[key];
  if (s === undefined) return key;
  if (vars && typeof s === 'string') {
    return s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
  }
  return s;
}

/** Slavic (uk/ru) 3-form or English 2-form plural helper. */
export function pluralForms(n, one, few, many) {
  const lang = getLang();
  const abs = Math.abs(Math.trunc(Number(n) || 0));
  if (lang === 'en') return abs === 1 ? one : many;
  const a = abs % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b === 1) return one;
  if (b >= 2 && b <= 4) return few;
  return many;
}

export function tPlural(n, key) {
  const one = t(`${key}.one`);
  const few = t(`${key}.few`);
  const many = t(`${key}.many`);
  return pluralForms(n, one, few, many);
}

/** Localized city title from server `city` metadata, falling back to app.title. */
export function cityName(meta, lang = getLang()) {
  const name = meta && meta.name;
  if (name && typeof name === 'object') {
    return name[lang] || name.uk || name.ru || name.en || t('app.title');
  }
  return t('app.title');
}

/** Translate occasional Russian dynamic strings coming from server/world JSON. */
export function tText(str) {
  if (typeof str !== 'string' || !str) return str || '';
  const lang = getLang();
  if (lang === 'ru') return str;
  const map = (DICTS[lang] && DICTS[lang]._phrases) || null;
  if (map && Object.prototype.hasOwnProperty.call(map, str)) return map[str];
  return str;
}

/** Build a live Proxy object whose keys resolve through `t(prefix + key)` on each read. */
export function liveMap(prefix, keys) {
  const base = {};
  for (const k of keys) base[k] = k;
  return new Proxy(base, {
    get(_target, prop) {
      if (typeof prop !== 'string') return undefined;
      if (prop === 'toJSON') return () => {
        const out = {};
        for (const k of keys) out[k] = t(prefix + k);
        return out;
      };
      const val = t(prefix + prop);
      return val === prefix + prop ? undefined : val;
    },
    ownKeys() { return keys; },
    getOwnPropertyDescriptor(_target, prop) {
      return keys.includes(prop) ? { enumerable: true, configurable: true, value: t(prefix + prop) } : undefined;
    },
  });
}
