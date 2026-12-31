/** Appearance data: option lists for the wardrobe, normalisation (including v2 avatars) and randomising. */
/** Same ids as characters/styles.js, which replaces this list as soon as it loads. */
export const HAIR_FALLBACK = [['short', 'Короткая классика'], ['sidepart', 'На косой пробор'], ['slick', 'Зачёс назад'], ['messy', 'Лёгкий беспорядок'], ['buzz', 'Под машинку'], ['undercut', 'Андеркат'], ['curly', 'Кудри короткие'], ['pixie', 'Пикси'], ['bob', 'Каре'], ['long', 'Длинные прямые'], ['wavy', 'Волны'], ['ponytail', 'Хвост'], ['braid', 'Коса'], ['bun', 'Пучок'], ['bald', 'Без волос']];
/** Colour sets for the dice: top, second colour, bottom, shoes. */
const PALETTES = [['#c9472f', '#f5efe2', '#2c3f73', '#7a4a2b'], ['#4d8a4a', '#f0bd3e', '#7a4a2b', '#f5efe2'], ['#f0bd3e', '#c9472f', '#3f6fae', '#f5efe2'], ['#6fb1d8', '#f5efe2', '#3a4351', '#c9472f'], ['#3a4351', '#e58a3c', '#3f6fae', '#f5efe2'], ['#d06a94', '#f5efe2', '#7a5aa8', '#20242c'], ['#f5efe2', '#3f8f8a', '#b9774a', '#7a4a2b'], ['#3f8f8a', '#f0bd3e', '#20242c', '#b9774a'], ['#7a5aa8', '#f0bd3e', '#c9c2b4', '#3a4351'], ['#2c3f73', '#c9472f', '#c9c2b4', '#c9472f']];
export const COLORS = {
  skin: ['#fbe0cd', '#f3cdb0', '#eabc95', '#d9a077', '#bf8259', '#9b6240', '#74452c', '#4f2e1f'],
  hair: ['#1d1715', '#3a261b', '#5c3a22', '#8a5a30', '#b98242', '#dcb468', '#f0dca6', '#a53f22', '#d1693a', '#8f9399', '#e6e6e4', '#c94f7a', '#4e79b8', '#6e9b4c'],
  eyes: ['#4a2f1d', '#7a4f2a', '#4d7a5a', '#3f8f6b', '#3f78b0', '#6fa8d6', '#7d8790', '#6c4a8f'],
  cloth: ['#f5efe2', '#c9c2b4', '#7d868f', '#3a4351', '#20242c', '#7a4a2b', '#b9774a', '#c9472f', '#e58a3c', '#f0bd3e', '#8fb84e', '#4d8a4a', '#3f8f8a', '#6fb1d8', '#3f6fae', '#2c3f73', '#7a5aa8', '#d06a94'],
};
const EMPTY = { top: 'sweater', topColor: '#c9472f', topColor2: '#f5efe2', pattern: 'none', bottom: 'jeans', bottomColor: '#3f5f8f', shoes: 'sneakers', shoesColor: '#f5efe2', hat: 'none', hatColor: '#c9472f', glasses: 'none', bag: 'none', bagColor: '#7a4a2b', scarf: 'none', apron: 'none', gloves: false };
const SETS = {
  spring: { top: 'hoodie', topColor: '#6fb1d8' }, summer: { top: 'tshirt', topColor: '#f0bd3e', pattern: 'stripes', bottom: 'shorts', bottomColor: '#3f6fae' }, autumn: {},
  winter: { top: 'coat', topColor: '#3f6fae', shoes: 'boots', shoesColor: '#7a4a2b', hat: 'beanie', scarf: '#c9472f', gloves: true }, home: { top: 'tshirt', topColor: '#8fb84e', shoes: 'slippers', shoesColor: '#b9774a' }, sleep: { top: 'pajama', topColor: '#6fb1d8', pattern: 'dots', bottom: 'trousers', bottomColor: '#6fb1d8', shoes: 'slippers', shoesColor: '#c9c2b4' },
};
export const SET_NAMES = [['spring', 'Весна', 'spring'], ['summer', 'Лето', 'summer'], ['autumn', 'Осень', 'autumn'], ['winter', 'Зима', 'winter'], ['home', 'Дома', 'goldhome'], ['sleep', 'Сон', 'night']];

export function normalizeLook(raw = {}) {
  const L = structuredClone(raw || {});
  const old = L.hairStyle !== undefined || L.topStyle !== undefined; // v2 avatar
  const base = old ? {
    skin: L.skinColor, hair: { style: { short: 'short', long: 'long', bun: 'bun', ponytail: 'ponytail', curly: 'curly' }[L.hairStyle] || 'short', color: L.hairColor },
    o: { top: { shirt: 'shirt', sweater: 'sweater', hoodie: 'hoodie', tshirt: 'tshirt', dress: 'dress', overalls: 'overalls', jacket: 'jacket' }[L.topStyle] || 'sweater', topColor: L.topColor, bottomColor: L.pantsColor, shoesColor: L.shoesColor, hat: ['cap', 'beanie', 'straw', 'beret'].includes(L.hat) ? L.hat : 'none', glasses: { glasses: 'round', sunglasses: 'sun' }[L.accessory] || 'none' },
  } : { o: {} };
  const def = (v, d) => (v === undefined || v === null ? d : v);
  const look = {
    body: def(L.body, 'normal'), height: def(L.height, 1.64), age: def(L.age, 'adult'), gender: def(L.gender, 'm'), skin: def(L.skin, base.skin || '#f3cdb0'),
    face: { shape: 'round', eyes: '#4a2f1d', eyeShape: 'round', brows: 'thick', nose: 'button', mouth: 'small', freckles: false, wrinkles: 0, blush: 0.25, beard: 'none', ...(L.face || {}) },
    hair: { style: 'short', color: '#5c3a22', ...(base.hair || {}), ...(L.hair || {}) }, outfits: {},
  };
  const clean = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v !== undefined && v !== null));
  const seed = L.outfit || (L.outfits && Object.values(L.outfits)[0]);
  for (const [k] of SET_NAMES) look.outfits[k] = { ...EMPTY, ...SETS[k], ...(k === 'sleep' ? {} : clean(base.o)), ...clean(L.outfits?.[k] || (k !== 'sleep' && k !== 'home' && !old ? seed : null)) };
  for (const k in L.outfits || {}) if (!look.outfits[k]) look.outfits[k] = { ...EMPTY, ...clean(L.outfits[k]) };
  return look;
}
export const outfitOf = (look, key) => look?.outfits?.[key] || look?.outfit || (look?.outfits && Object.values(look.outfits)[0]) || EMPTY;

const T = (...a) => a;
/** Category → sections. kind tiles|swatch|slide|toggle; at: 'look'|'face'|'hair'|'outfit'; frame: camera framing of the tile. */
export const CATEGORIES = [
  { id: 'face', label: 'Лицо', icon: 'face', view: 'face', sections: [
    { kind: 'swatch', at: 'look', key: 'skin', title: 'Цвет кожи', colors: 'skin' },
    { kind: 'tiles', at: 'face', key: 'shape', title: 'Форма лица', frame: 'head', opts: T(['round', 'Круглое'], ['oval', 'Овальное'], ['square', 'Квадратное'], ['heart', 'Сердечком'], ['long', 'Вытянутое']) },
    { kind: 'tiles', at: 'face', key: 'nose', title: 'Нос', frame: 'close', opts: T(['button', 'Кнопкой'], ['small', 'Маленький'], ['long', 'Длинный'], ['wide', 'Широкий'], ['hook', 'С горбинкой']) },
    { kind: 'tiles', at: 'face', key: 'mouth', title: 'Рот', frame: 'close', opts: T(['small', 'Маленький'], ['wide', 'Широкий'], ['full', 'Пухлые губы']) },
    { kind: 'tiles', at: 'face', key: 'beard', title: 'Борода и усы', frame: 'close', when: (f, L) => L.gender !== 'f', opts: T(['none', 'Нет'], ['stubble', 'Щетина'], ['mustache', 'Усы'], ['goatee', 'Эспаньолка'], ['short', 'Короткая'], ['full', 'Густая']) },
    { kind: 'slide', at: 'face', key: 'blush', title: 'Румянец', min: 0, max: 1 }, { kind: 'toggle', at: 'face', key: 'freckles', title: 'Веснушки' }, { kind: 'slide', at: 'face', key: 'wrinkles', title: 'Морщинки', min: 0, max: 1 }] },
  { id: 'eyes', label: 'Глаза', icon: 'eye', view: 'face', sections: [
    { kind: 'tiles', at: 'face', key: 'eyeShape', title: 'Разрез', frame: 'eyes', opts: T(['round', 'Круглые'], ['almond', 'Миндальные'], ['wide', 'Распахнутые'], ['sleepy', 'Сонные']) },
    { kind: 'swatch', at: 'face', key: 'eyes', title: 'Цвет глаз', colors: 'eyes' },
    { kind: 'tiles', at: 'face', key: 'brows', title: 'Брови', frame: 'eyes', opts: T(['thin', 'Тонкие'], ['thick', 'Густые'], ['arched', 'Изогнутые'], ['flat', 'Прямые']) }] },
  { id: 'hair', label: 'Причёска', icon: 'hair', view: 'face', noHat: true, sections: [
    { kind: 'swatch', at: 'hair', key: 'color', title: 'Цвет волос', colors: 'hair', any: true }, { kind: 'tiles', at: 'hair', key: 'style', title: 'Причёска', frame: 'hair', opts: 'hair' }] },
  { id: 'top', label: 'Верх', icon: 'shirt', view: 'top', wear: true, sections: [
    { kind: 'tiles', at: 'outfit', key: 'top', title: 'Одежда', frame: 'top', opts: T(['tshirt', 'Футболка'], ['shirt', 'Рубашка'], ['blouse', 'Блузка'], ['sweater', 'Свитер'], ['hoodie', 'Худи'], ['vest', 'Жилет'], ['jacket', 'Куртка'], ['coat', 'Пальто'], ['dress', 'Платье'], ['overalls', 'Комбинезон'], ['pajama', 'Пижама']) },
    { kind: 'swatch', at: 'outfit', key: 'topColor', title: 'Основной цвет', colors: 'cloth', any: true },
    { kind: 'tiles', at: 'outfit', key: 'pattern', title: 'Узор', frame: 'top', opts: T(['none', 'Без узора'], ['stripes', 'Полоска'], ['check', 'Клетка'], ['dots', 'Горошек'], ['logo', 'Рисунок']) },
    { kind: 'swatch', at: 'outfit', key: 'topColor2', title: 'Второй цвет', colors: 'cloth', any: true }] },
  { id: 'bottom', label: 'Низ', icon: 'pants', view: 'legs', wear: true, sections: [
    { kind: 'tiles', at: 'outfit', key: 'bottom', title: 'Одежда', frame: 'legs', opts: T(['trousers', 'Брюки'], ['jeans', 'Джинсы'], ['shorts', 'Шорты'], ['skirt', 'Юбка'], ['leggings', 'Леггинсы']) },
    { kind: 'swatch', at: 'outfit', key: 'bottomColor', title: 'Цвет', colors: 'cloth', any: true }] },
  { id: 'shoes', label: 'Обувь', icon: 'shoe', view: 'feet', wear: true, sections: [
    { kind: 'tiles', at: 'outfit', key: 'shoes', title: 'Обувь', frame: 'feet', opts: T(['sneakers', 'Кеды'], ['boots', 'Ботинки'], ['shoes', 'Туфли'], ['sandals', 'Сандалии'], ['slippers', 'Тапочки']) },
    { kind: 'swatch', at: 'outfit', key: 'shoesColor', title: 'Цвет', colors: 'cloth', any: true }] },
  { id: 'hat', label: 'Головной убор', short: 'Шапка', icon: 'hat', view: 'face', wear: true, sections: [
    { kind: 'tiles', at: 'outfit', key: 'hat', title: 'Головной убор', frame: 'hair', opts: T(['none', 'Без шапки'], ['cap', 'Кепка'], ['beanie', 'Вязаная шапка'], ['straw', 'Соломенная шляпа'], ['beret', 'Берет'], ['fedora', 'Шляпа'], ['headscarf', 'Косынка'], ['earflap', 'Ушанка']) },
    { kind: 'swatch', at: 'outfit', key: 'hatColor', title: 'Цвет', colors: 'cloth', any: true }] },
  { id: 'extra', label: 'Аксессуары', short: 'Детали', icon: 'glasses', view: 'top', wear: true, sections: [
    { kind: 'tiles', at: 'outfit', key: 'glasses', title: 'Очки', frame: 'close', opts: T(['none', 'Без очков'], ['round', 'Круглые'], ['square', 'Квадратные'], ['sun', 'Солнечные']) },
    { kind: 'swatch', at: 'outfit', key: 'scarf', title: 'Шарф', colors: 'cloth', none: true },
    { kind: 'tiles', at: 'outfit', key: 'bag', title: 'Сумка', frame: 'bag', opts: T(['none', 'Без сумки'], ['backpack', 'Рюкзак'], ['handbag', 'Сумочка'], ['messenger', 'Через плечо']) },
    { kind: 'swatch', at: 'outfit', key: 'bagColor', title: 'Цвет сумки', colors: 'cloth', any: true, when: (o) => o.bag !== 'none' }, { kind: 'toggle', at: 'outfit', key: 'gloves', title: 'Перчатки' }] },
  { id: 'body', label: 'Тело', icon: 'body', view: 'body', sections: [
    { kind: 'tiles', at: 'look', key: 'body', title: 'Телосложение', frame: 'body', opts: T(['slim', 'Стройное'], ['normal', 'Обычное'], ['athletic', 'Спортивное'], ['stout', 'Плотное']) },
    { kind: 'seg', at: 'look', key: 'gender', title: 'Фигура', opts: [['f', 'Женская'], ['m', 'Мужская']] },
    { kind: 'seg', at: 'look', key: 'age', title: 'Возраст', opts: [['teen', 'Подросток'], ['young', 'Молодой'], ['adult', 'Взрослый'], ['senior', 'Пожилой']] },
    { kind: 'slide', at: 'look', key: 'height', title: 'Рост', min: 1.45, max: 1.8, fmt: (v) => `${Math.round(v * 100)} см` }] },
];
export const slot = (look, set, at) => (at === 'face' ? look.face : at === 'hair' ? look.hair : at === 'outfit' ? look.outfits[set] : look);

export function randomize(look, set, hairStyles, cat) {
  const pick = (a) => a[Math.floor(Math.random() * a.length)], pal = pick(PALETTES), P = { topColor: pal[0], topColor2: pal[1], bottomColor: pal[2], shoesColor: pal[3], hatColor: pal[1], bagColor: pal[3], scarf: pal[1] };
  for (const c of cat ? CATEGORIES.filter((x) => x.id === cat) : CATEGORIES) for (const s of c.sections) {
    const t = slot(look, set, s.at);
    if (s.key === 'gender' || s.key === 'age' || (s.key === 'beard' && look.gender === 'f')) continue;
    if (s.kind === 'tiles') { const o = (s.opts === 'hair' ? hairStyles : s.opts).map((x) => x[0]); t[s.key] = o.includes('none') && Math.random() < 0.5 ? 'none' : pick(o.filter((x) => x !== 'pajama' || set === 'sleep')); }
    else if (s.kind === 'swatch') t[s.key] = s.none && Math.random() < 0.7 ? 'none' : P[s.key] || pick(s.key === 'color' ? COLORS.hair.slice(0, 11) : COLORS[s.colors]);
    else if (s.kind === 'toggle') t[s.key] = Math.random() < 0.25;
    else if (s.kind === 'slide') t[s.key] = s.key === 'wrinkles' ? (look.age === 'senior' ? 0.7 : 0) : +(s.min + Math.random() * (s.max - s.min)).toFixed(2);
  }
}

/** Flat fallback face, used until (or instead of) the 3D portrait. */
export function faceSVG(look, outfit, emo) {
  const L = look || normalizeLook({}), o = outfit || outfitOf(L), hc = L.hair?.color || '#5c3a22', st = L.hair?.style || 'short', sk = L.skin || '#f3cdb0';
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('viewBox', '0 0 100 100'); el.setAttribute('class', 'pt');
  const p = (d, f, x = '') => `<path d="${d}" fill="${safe(f)}" ${x}/>`;
  const long = /long|braid|pigtail|half|bob|wavy|pony|shoulder/.test(st), bald = /bald/.test(st), hat = o.hat && o.hat !== 'none';
  let s = '';
  if (long && !bald) s += p('M18 48C16 14 84 14 82 48c3 22 0 32-4 38H22c-4-6-7-16-4-38z', hc);
  if (/bun|knot/.test(st)) s += `<circle cx="50" cy="12" r="12" fill="${safe(hc)}"/>`;
  s += p('M20 100c2-14 14-19 30-19s28 5 30 19z', o.topColor || '#c9472f') + p('M42 74h16v12c-4 5-12 5-16 0z', sk) + p('M24 48c0-20 10-30 26-30s26 10 26 30c0 21-12 33-26 33S24 69 24 48z', sk)
    + `<circle cx="23" cy="53" r="5" fill="${safe(sk)}"/><circle cx="77" cy="53" r="5" fill="${safe(sk)}"/>`;
  if (!bald) s += p('M21 50C15 18 34 9 52 9s34 11 27 41c-3-6-5-12-7-16-14 2-28 0-36-7-3 9-10 11-15 23z', hc);
  const ec = safe(L.face?.eyes || '#4a2f1d');
  if (o.glasses === 'sun') s += '<path d="M27 47h20v7a9 9 0 0 1-18 0zM53 47h20l-2 7a9 9 0 0 1-18 0z" fill="#1b1f26"/><path d="M27 48h46" stroke="#1b1f26" stroke-width="4"/>';
  else s += emo === 'happy' || emo === 'laugh' ? '<path d="M33 54c2-5 9-5 11 0M56 54c2-5 9-5 11 0" stroke="#2b1a10" stroke-width="3.500" fill="none" stroke-linecap="round"/>' : `<ellipse cx="38" cy="53" rx="5.500" ry="7" fill="#2b1a10"/><ellipse cx="62" cy="53" rx="5.500" ry="7" fill="#2b1a10"/><circle cx="38" cy="55" r="3" fill="${ec}"/><circle cx="62" cy="55" r="3" fill="${ec}"/><circle cx="36" cy="50" r="2" fill="#fff"/><circle cx="60" cy="50" r="2" fill="#fff"/>`;
  s += `<path d="M31 43c3-3 9-3 12-1M57 42c3-2 9-2 12 1" stroke="${safe(hc)}" stroke-width="3" fill="none" stroke-linecap="round"/>`;
  s += emo === 'sad' || emo === 'worried' ? '<path d="M43 71c3-4 11-4 14 0" stroke="#8a4436" stroke-width="3" fill="none" stroke-linecap="round"/>' : '<path d="M42 67c4 5 12 5 16 0" stroke="#8a4436" stroke-width="3" fill="none" stroke-linecap="round"/>';
  if (['full', 'short'].includes(L.face?.beard)) s = s.replace('M42 67c4', 'M42 68c4') + p('M25 58c4 10 8 4 14 5 7-4 15-4 22 0 6-1 10 5 14-5 0 20-12 27-25 27S25 78 25 58zM42 69c4 6 12 6 16 0z', hc, 'fill-rule="evenodd"');
  if (hat) s += p('M20 36C22 10 36 5 50 5s28 5 30 31c-18-6-42-6-60 0z', o.hatColor || '#c9472f') + p(/straw|fedora/.test(o.hat) ? 'M6 38c12-9 76-9 88 0-20 6-68 6-88 0z' : o.hat === 'cap' ? 'M22 33c20-6 50-4 72 6-20 3-50 3-72 0z' : 'M19 30c18-6 44-6 62 0v8c-18-6-44-6-62 0z', o.hatColor || '#c9472f', 'stroke="#000" stroke-opacity=".18" stroke-width="2"');
  el.innerHTML = s;
  return el;
}
const safe = (c) => (/^#[0-9a-f]{3,8}$/i.test(c) ? c : '#999');
