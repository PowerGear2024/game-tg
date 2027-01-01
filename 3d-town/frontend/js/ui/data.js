/** Localized vocabulary and tolerant readers for server payloads (uk / ru / en). */
import { t, liveMap, getLang } from '../i18n.js';

export const SEASON = liveMap('season.', ['spring', 'summer', 'autumn', 'winter']);
export const WEATHER = liveMap('weather.', ['sunny', 'cloudy', 'rain', 'fog', 'snow', 'storm']);
export const WEEKDAY = new Proxy([], {
  get(_target, prop) {
    if (prop === 'length') return 7;
    const i = Number(prop);
    if (Number.isInteger(i) && i >= 0 && i < 7) return t(`weekday.${i}`);
    return undefined;
  },
});

const VITAL_META = [
  ['hunger', '#ff9a3d'],
  ['thirst', '#45b4ff'],
  ['energy', '#ffcf3f'],
  ['hygiene', '#6fdccb'],
  ['warmth', '#ff7452'],
  ['health', '#f2506b'],
];
export const VITALS = new Proxy(VITAL_META, {
  get(target, prop) {
    if (prop === Symbol.iterator) {
      return function* () {
        for (const [k, c] of target) yield [k, t(`vital.${k}`), c, t(`vital.${k}.tip`)];
      };
    }
    const i = Number(prop);
    if (Number.isInteger(i) && i >= 0 && i < target.length) {
      const [k, c] = target[i];
      return [k, t(`vital.${k}`), c, t(`vital.${k}.tip`)];
    }
    if (prop === 'map') return (fn) => target.map(([k, c], idx) => fn([k, t(`vital.${k}`), c, t(`vital.${k}.tip`)], idx));
    if (prop === 'filter') return (fn) => [...VITALS].filter(fn);
    return Reflect.get(target, prop);
  },
});

const MOOD_ICON = { neutral: 'neutral', happy: 'smile', laugh: 'laugh', surprised: 'info', sad: 'sad', angry: 'angry', sleepy: 'sleepy', love: 'heart', worried: 'sad' };
export const MOOD = new Proxy(MOOD_ICON, {
  get(target, prop) {
    if (typeof prop === 'string' && prop in target) return [t(`mood.m.${prop}`), target[prop]];
    return undefined;
  },
});
export const MOOD_F = liveMap('mood.f.', ['neutral', 'happy', 'surprised', 'love']);
export const STAGE = liveMap('stage.', ['stranger', 'acquaintance', 'friend', 'bestfriend', 'conflict', 'enemy']);
export const KIND = liveMap('kind.', ['house', 'shop', 'cafe', 'bakery', 'clinic', 'school', 'garage', 'police', 'post', 'farm', 'flowers', 'hall', 'inn']);
export const KIND_ICON = { house: 'home', shop: 'basket', cafe: 'pot', bakery: 'it-bread', clinic: 'health', school: 'book', garage: 'hammer', police: 'star', post: 'mail', farm: 'leaf', flowers: 'it-flowers', hall: 'scroll', inn: 'bed' };
const NEED_COLOR = { hunger: '#ff9a3d', sleep: '#8f7bea', energy: '#ffcf3f', social: '#f2506b', rest: '#6fb8d8', fun: '#7fc04a' };
export const NEEDS = new Proxy(NEED_COLOR, {
  get(target, prop) {
    if (typeof prop === 'string' && prop in target) return [t(`need.${prop}`), target[prop]];
    return undefined;
  },
});
const QKIND_ICON = { daily: 'calendar', social: 'heart', work: 'briefcase', event: 'star', main: 'book' };
export const QKIND = new Proxy(QKIND_ICON, {
  get(target, prop) {
    if (typeof prop === 'string' && prop in target) return [t(`qkind.${prop}`), target[prop]];
    return undefined;
  },
});
const EMOTE_IDS = ['wave', 'cheer', 'laugh', 'heart', 'dance'];
export const EMOTES = new Proxy(EMOTE_IDS, {
  get(target, prop) {
    if (prop === Symbol.iterator) {
      return function* () {
        for (const id of target) yield [id, t(`emote.${id}`), id];
      };
    }
    if (prop === 'map') return (fn) => target.map((id, idx) => fn([id, t(`emote.${id}`), id], idx));
    return Reflect.get(target, prop);
  },
});

/** relation may be a number, {value,stage} or absent */
export function readRelation(r, stage) {
  const v = typeof r === 'number' ? r : r?.value ?? 0;
  const s = r?.stage || stage || (v >= 75 ? 'bestfriend' : v >= 35 ? 'friend' : v >= 8 ? 'acquaintance' : v <= -60 ? 'enemy' : v <= -20 ? 'conflict' : r?.met || v ? 'acquaintance' : 'stranger');
  return { value: Math.max(-100, Math.min(100, Math.round(v))), stage: s, label: STAGE[s] || s };
}
export const mood = (m, gender) => {
  const key = m && m in MOOD_ICON ? m : 'neutral';
  const g = gender === 'f' ? 'f' : gender === 'm' ? 'm' : 'a';
  return { text: t(`mood.${g}.${key}`), icon: MOOD_ICON[key] };
};
export const guestName = (nm) => {
  const s = String(nm || '');
  if (!/^(Гость|Гість|Guest)(\s+[0-9A-F]{4})$/i.test(s)) return s;
  const l = getLang();
  return s.replace(/^(Гость|Гість|Guest)/i, l === 'uk' ? 'Гість' : l === 'en' ? 'Guest' : 'Гость');
};
export const nick = (p) => guestName(p?.name || p?.nickname) || t('ui.citizen');
export const xpLevel = (p) => ({ level: p?.level || 1 + Math.floor((p?.xp || 0) / 100), frac: p?.xpNext ? (p.xp || 0) / p.xpNext : ((p?.xp || 0) % 100) / 100, left: 100 - ((p?.xp || 0) % 100) });
export const clockText = (c) => { const t_ = (((c.hour ?? 0) % 24) + 24) % 24, hh = Math.floor(t_), mm = Math.floor((t_ - hh) * 60 / 5) * 5; return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`; };
/** Civil date/time of the city. Game deadlines continue to use absHours. */
const cityClockFormats = new Map();
export function cityClock(now = Date.now(), timeZone = 'Europe/Kyiv') {
  let format = cityClockFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-GB', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    cityClockFormats.set(timeZone, format);
  }
  const p = Object.fromEntries(format.formatToParts(new Date(now)).map((part) => [part.type, part.value]));
  return { time: `${p.hour}:${p.minute}`, date: `${p.day}.${p.month}.${p.year}`, hour: Number(p.hour) + Number(p.minute) / 60 };
}
/** Town ID from {no}, «p:27» or 27; null for residents and strangers. */
export const townNo = (p) => { const v = p?.no ?? (typeof p === 'object' ? (/^p:\d+$/.test(p?.id) ? p.id.slice(2) : p?.telegramId) : p), n = Number(String(v ?? '').replace(/^p:/, '')); return Number.isInteger(n) && n > 0 ? n : null; };
/** Game hours left as text */
export const leftText = (h) => {
  if (h <= 0) return t('ui.timeUp');
  const m = Math.max(5, Math.ceil((h * 60) / 5) * 5), H = Math.floor(m / 60);
  const parts = [H ? `${H} ${t('ui.hourShort')}` : '', m % 60 ? `${m % 60} ${t('ui.minShort')}` : ''].filter(Boolean).join(' ');
  return t('ui.leftPrefix', { text: parts });
};
/** What the player decided in the story (keys and answers of shared/campaign.json). */
const CHOICE_KEYS = {
  craft: ['cook', 'trade', 'master'],
  path: ['forest', 'resort', 'own'],
  truth: ['confess', 'public', 'silent'],
  fund: ['clinic', 'school', 'boat'],
};
export const CHOICES = new Proxy(CHOICE_KEYS, {
  get(target, prop) {
    if (typeof prop === 'string' && prop in target) {
      const vals = {};
      for (const v of target[prop]) vals[v] = t(`choice.${prop}.${v}`);
      return [t(`choice.${prop}`), vals];
    }
    return undefined;
  },
});
export const distText = (d) => {
  if (d < 995) return `${Math.round(d)} ${t('ui.meter')}`;
  const num = (d / 1000).toFixed(1);
  return `${getLang() === 'en' ? num : num.replace('.', ',')} ${t('ui.km')}`;
};
export const hue = (s) => { let v = 7; for (const c of String(s)) v = (v * 31 + c.charCodeAt(0)) >>> 0; return ['#ffb86b', '#8fe08a', '#7cc7ff', '#ff9fb8', '#e3b4ff', '#ffe070', '#7fe3d2', '#ffa07a'][v % 8]; };

let catalog = null, catalogP = null, residents = null, residentsP = null;
export const loadItems = () => (catalogP ||= fetch('/shared/items.json').then((r) => (r.ok ? r.json() : null)).catch(() => null).then((d) => (catalog = d || { items: {}, recipes: [], shops: {} })));
export const itemInfo = (id) => catalog?.items?.[id] || { id, name: id, kind: '' };
export const recipes = () => catalog?.recipes || [];
/** «Мэр» or «Губернатор» (localized) for the one mayor, null for everybody else. */
export const mayorTitle = (p) => (p?.mayor ? (p.title === 'Мэр' ? t('ui.mayor') : t('ui.governor')) : null);
export const loadResidents = () => (residentsP ||= (globalThis.townPeople || fetch('/shared/residents.json').then((r) => (r.ok ? r.json() : null)).catch(() => null)).then((d) => {
  const list = Array.isArray(d) ? d : d?.residents || Object.values(d || {});
  residents = new Map(); for (const r of list) if (r?.id != null) { residents.set(String(r.id), r); residents.set('n:' + r.id, r); }
  return residents;
}));
export const resident = (id) => residents?.get(String(id)) || null;
