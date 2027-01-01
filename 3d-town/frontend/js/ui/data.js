/** Russian vocabulary and tolerant readers for server payloads. */
export const SEASON = { spring: 'Весна', summer: 'Лето', autumn: 'Осень', winter: 'Зима' };
export const WEATHER = { sunny: 'Ясно', cloudy: 'Облачно', rain: 'Дождь', fog: 'Туман', snow: 'Снег', storm: 'Гроза' };
export const WEEKDAY = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];
export const VITALS = [
  ['hunger', 'Сытость', '#ff9a3d', 'Поешьте: кафе, магазин или своя кухня'],
  ['thirst', 'Вода', '#45b4ff', 'Попейте из колодца, раковины или купите воду'],
  ['energy', 'Силы', '#ffcf3f', 'Поспите в своей кровати'],
  ['hygiene', 'Чистота', '#6fdccb', 'Примите душ дома'],
  ['warmth', 'Тепло', '#ff7452', 'Зайдите в дом, к камину, или оденьтесь теплее'],
  ['health', 'Здоровье', '#f2506b', 'Поешьте, попейте и отдохните или сходите в клинику'],
];
export const MOOD = { neutral: ['Спокоен', 'neutral'], happy: ['Рад', 'smile'], laugh: ['Веселится', 'laugh'], surprised: ['Удивлён', 'info'], sad: ['Грустит', 'sad'], angry: ['Сердится', 'angry'], sleepy: ['Хочет спать', 'sleepy'], love: ['Влюблён', 'heart'], worried: ['Тревожится', 'sad'] };
export const MOOD_F = { neutral: 'Спокойна', happy: 'Рада', surprised: 'Удивлена', love: 'Влюблена' };
/** nobody knows who it is: words without gender */
const MOOD_ANY = { neutral: 'Спокойствие', happy: 'Радость', surprised: 'Удивление', love: 'Влюблённость' };
export const STAGE = { stranger: 'Незнакомцы', acquaintance: 'Знакомые', friend: 'Друзья', bestfriend: 'Лучшие друзья', conflict: 'В ссоре', enemy: 'Враждуют' };
export const KIND = { house: 'Жилой дом', shop: 'Магазин', cafe: 'Кафе', bakery: 'Пекарня', clinic: 'Клиника', school: 'Школа', garage: 'Гараж', police: 'Полиция', post: 'Почта', farm: 'Ферма', flowers: 'Цветочная лавка', hall: 'Ратуша', inn: 'Гостиница' };
export const KIND_ICON = { house: 'home', shop: 'basket', cafe: 'pot', bakery: 'it-bread', clinic: 'health', school: 'book', garage: 'hammer', police: 'star', post: 'mail', farm: 'leaf', flowers: 'it-flowers', hall: 'scroll', inn: 'bed' };
export const NEEDS = { hunger: ['Сытость', '#ff9a3d'], sleep: ['Сон', '#8f7bea'], energy: ['Силы', '#ffcf3f'], social: ['Общение', '#f2506b'], rest: ['Отдых', '#6fb8d8'], fun: ['Веселье', '#7fc04a'] };
export const QKIND = { daily: ['На сегодня', 'calendar'], social: ['Для соседей', 'heart'], work: ['Работа', 'briefcase'], event: ['Событие', 'star'], main: ['История', 'book'] };
export const EMOTES = [['wave', 'Привет', 'wave'], ['cheer', 'Ура!', 'cheer'], ['laugh', 'Смеюсь', 'laugh'], ['heart', 'Симпатия', 'heart'], ['dance', 'Танцую', 'dance']];

/** relation may be a number, {value,stage} or absent */
export function readRelation(r, stage) {
  const v = typeof r === 'number' ? r : r?.value ?? 0;
  const s = r?.stage || stage || (v >= 75 ? 'bestfriend' : v >= 35 ? 'friend' : v >= 8 ? 'acquaintance' : v <= -60 ? 'enemy' : v <= -20 ? 'conflict' : r?.met || v ? 'acquaintance' : 'stranger');
  return { value: Math.max(-100, Math.min(100, Math.round(v))), stage: s, label: STAGE[s] || s };
}
export const mood = (m, gender) => { const d = MOOD[m] || MOOD.neutral; const key = MOOD[m] ? m : 'neutral'; if (gender !== 'f' && gender !== 'm') return { text: MOOD_ANY[key] || d[0], icon: d[1] }; return { text: (gender === 'f' && MOOD_F[m || 'neutral']) || (gender === 'f' && !MOOD[m] ? MOOD_F.neutral : d[0]), icon: d[1] }; };
export const nick = (p) => p?.name || p?.nickname || 'Горожанин';
export const xpLevel = (p) => ({ level: p?.level || 1 + Math.floor((p?.xp || 0) / 100), frac: p?.xpNext ? (p.xp || 0) / p.xpNext : ((p?.xp || 0) % 100) / 100, left: 100 - ((p?.xp || 0) % 100) });
export const clockText = (c) => { const t = (((c.hour ?? 0) % 24) + 24) % 24, hh = Math.floor(t), mm = Math.floor((t - hh) * 60 / 5) * 5; return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`; };
/** Town ID from {no}, «p:27» or 27; null for residents and strangers. */
export const townNo = (p) => { const v = p?.no ?? (typeof p === 'object' ? (/^p:\d+$/.test(p?.id) ? p.id.slice(2) : p?.telegramId) : p), n = Number(String(v ?? '').replace(/^p:/, '')); return Number.isInteger(n) && n > 0 ? n : null; };
/** Game hours left as text: «1 ч 20 мин» */
export const leftText = (h) => { if (h <= 0) return 'время вышло'; const m = Math.max(5, Math.ceil((h * 60) / 5) * 5), H = Math.floor(m / 60); return `ещё ${[H ? `${H} ч` : '', m % 60 ? `${m % 60} мин` : ''].filter(Boolean).join(' ')}`; };
/** What the player decided in the story (keys and answers of shared/campaign.json; layout-check compares them). */
export const CHOICES = {
  craft: ['Ваше дело', { cook: 'Кухня', trade: 'Торговля', master: 'Мастерская' }], path: ['Лес у города', { forest: 'Лес не продаём', resort: 'Договорились с компанией', own: 'Принимаем гостей сами' }],
  truth: ['Правда Фёдора', { confess: 'Фёдор скажет Борису сам', public: 'Знает весь город', silent: 'Осталось между вами' }], fund: ['Общие деньги', { clinic: 'Палата для клиники', school: 'Мастерская при школе', boat: 'Спасательная лодка' }],
};
export const distText = (d) => (d < 995 ? `${Math.round(d)} м` : `${(d / 1000).toFixed(1).replace('.', ',')} км`);
export const hue = (s) => { let v = 7; for (const c of String(s)) v = (v * 31 + c.charCodeAt(0)) >>> 0; return ['#ffb86b', '#8fe08a', '#7cc7ff', '#ff9fb8', '#e3b4ff', '#ffe070', '#7fe3d2', '#ffa07a'][v % 8]; };

let catalog = null, catalogP = null, residents = null, residentsP = null;
export const loadItems = () => (catalogP ||= fetch('/shared/items.json').then((r) => (r.ok ? r.json() : null)).catch(() => null).then((d) => (catalog = d || { items: {}, recipes: [], shops: {} })));
export const itemInfo = (id) => catalog?.items?.[id] || { id, name: id, kind: '' };
export const recipes = () => catalog?.recipes || [];
/** «Мэр» or «Губернатор» for the one mayor, null for everybody else. */
export const mayorTitle = (p) => (p?.mayor ? (p.title === 'Мэр' ? 'Мэр' : 'Губернатор') : null);
export const loadResidents = () => (residentsP ||= (globalThis.townPeople || fetch('/shared/residents.json').then((r) => (r.ok ? r.json() : null)).catch(() => null)).then((d) => {
  const list = Array.isArray(d) ? d : d?.residents || Object.values(d || {});
  residents = new Map(); for (const r of list) if (r?.id != null) { residents.set(String(r.id), r); residents.set('n:' + r.id, r); }
  return residents;
}));
export const resident = (id) => residents?.get(String(id)) || null;
