/**
 * Lightweight, Node-safe internationalization engine for My Kharkiv (uk / ru / en).
 * Browser defaults to Ukrainian ('uk'). Guarded for Node tests (e.g. tests/walks.mjs).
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
  return 'uk';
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

/** Inline 3-language helper matching upstream `i18n.js`. */
export const lx = (uk, ru, en) => { const l = getLang(); return l === 'uk' ? uk : l === 'en' ? en : ru; };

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

const _SRV_EXACT = {
  'Яблоко': ['Яблуко', 'Apple'],
  'Хлеб': ['Хліб', 'Bread'],
  'Булочка': ['Булочка', 'Bun'],
  'Печенье': ['Печиво', 'Cookie'],
  'Новосел': ['Новосел', 'Newcomer'],
  'Подъезд открыт. Стучите в дверь квартиры': ['Під’їзд відчинено. Стукайте у двері квартири', 'The entrance is open. Knock on the flat door'],
  'Никто не открывает. Похоже, никого нет дома': ['Ніхто не відчиняє. Схоже, нікого немає вдома', 'No one answers. Looks like nobody is home'],
  'Вы у себя дома, дверь открыта': ['Ви вдома, двері відчинені', 'You are at home, the door is open'],
  'Здесь не заперто, входите': ['Тут не замкнено, заходьте', 'It is unlocked, come in'],
  'Квартира свободна, дверь открыта. Заходите осмотреться': ['Квартира вільна, двері відчинені. Заходьте оглянути', 'The flat is free and open. Come in to look around'],
  'Дом свободен, дверь открыта. Заходите осмотреться': ['Будинок вільний, двері відчинені. Заходьте оглянути', 'The house is free and open. Come in to look around'],
  'В доме спят. Лучше зайти днём': ['У домі сплять. Краще зайти вдень', 'Everyone is asleep. Better come back during the day'],
  'Гость уже ушёл': ['Гість уже пішов', 'The guest has already left'],
  'Вы не открыли': ['Ви не відчинили', 'You did not open the door'],
};
const _SRV_PATTERNS = [
  [/^(.+?) спит и не слышит стука\. Загляните позже$/, (n) => `${n} спить і не чує стуку. Зазирніть пізніше`, (n) => `${n} is asleep and doesn’t hear the knock. Try again later`],
  [/^(.+?) слышит стук\. Подождите ответа$/, (n) => `${n} чує стук. Зачекайте на відповідь`, (n) => `${n} hears your knock. Please wait`],
  [/^(.+?): «Нам не о чем говорить»\. Сначала помиритесь$/, (n) => `${n}: «Нам нема про що говорити». Спочатку помиріться`, (n) => `${n}: “We have nothing to talk about.” Make peace first`],
  [/^(.+?) открывает: «Проходите!»$/, (n) => `${n} відчиняє: «Проходьте!»`, (n) => `${n} opens the door: “Come in!”`],
  [/^(.+?) сейчас не принимает гостей$/, (n) => `${n} зараз не приймає гостей`, (n) => `${n} is not receiving guests right now`],
  [/^(.+?) открывает дверь\. Проходите!$/, (n) => `${n} відчиняє двері. Проходьте!`, (n) => `${n} opens the door. Come in!`],
  [/^(.+?) теперь ваш гость$/, (n) => `${n} тепер ваш гість`, (n) => `${n} is now your guest`],
];

/** Translate occasional Russian dynamic strings coming from server/world JSON. */
export function tText(str) {
  if (typeof str !== 'string' || !str) return str || '';
  const lang = getLang();
  if (lang === 'ru') return str;
  const idx = lang === 'en' ? 1 : 0;
  const locGuests = (s) => s
    .replace(/\bГость(\s+[0-9A-F]{4})\b/g, lang === 'en' ? 'Guest$1' : 'Гість$1')
    .replace(/Проспект Героев Харькова/g, lang === 'en' ? 'Heroiv Kharkova Ave' : 'Проспект Героїв Харкова')
    .replace(/Плехановская улица/g, lang === 'en' ? 'Heorhiia Tarasenka St' : 'Вулиця Георгія Тарасенка')
    .replace(/Улица Героев Труда/g, lang === 'en' ? 'Neskorenykh St' : 'Вулиця Нескорених')
    .replace(/Площадь Свободы/g, lang === 'en' ? 'Freedom Square' : 'Майдан Свободи')
    .replace(/Площадь Конституции/g, lang === 'en' ? 'Constitution Square' : 'Майдан Конституції')
    .replace(/Улица Сумская|Сумская улица/g, lang === 'en' ? 'Sumska St' : 'Вулиця Сумська')
    .replace(/\bЯблоко\b/g, lang === 'en' ? 'Apple' : 'Яблуко')
    .replace(/\bХлеб\b/g, lang === 'en' ? 'Bread' : 'Хліб');
  const map = (DICTS[lang] && DICTS[lang]._phrases) || null;
  if (map && Object.prototype.hasOwnProperty.call(map, str)) return locGuests(map[str]);
  if (Object.prototype.hasOwnProperty.call(_SRV_EXACT, str)) return _SRV_EXACT[str][idx];
  for (const [re, ukFn, enFn] of _SRV_PATTERNS) {
    const m = str.match(re);
    if (m) return (lang === 'en' ? enFn : ukFn)(locGuests(m[1]));
  }
  return locGuests(str);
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
