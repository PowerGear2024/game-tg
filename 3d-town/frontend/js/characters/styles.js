/** Lists for the customizer (Russian names), look normalisation and random looks. */
import { rng } from '../lib/shared.js';

const L = (o) => Object.entries(o).map(([id, name]) => ({ id, name }));
export const HAIR_STYLES = L({
  short: 'Короткая классика', sidepart: 'На косой пробор', quiff: 'Зачёс вверх', buzz: 'Под машинку', crop: 'Кроп с чёлкой', undercut: 'Андеркат', messy: 'Лёгкий беспорядок', slick: 'Зачёс назад',
  curly: 'Кудри короткие', afro: 'Афро', mohawk: 'Ирокез', balding: 'С залысинами', bald: 'Без волос', bowl: 'Под горшок',
  bob: 'Каре', bobfringe: 'Каре с чёлкой', pixie: 'Пикси', long: 'Длинные прямые', longfringe: 'Длинные с чёлкой', wavy: 'Волны', curlylong: 'Длинные кудри',
  ponytail: 'Хвост', highponytail: 'Высокий хвост', braid: 'Коса', braids: 'Две косы', pigtails: 'Два хвостика', bun: 'Пучок', topknot: 'Пучок на макушке', greybun: 'Мягкий пучок', halfup: 'Полусобранные', manbun: 'Мужской пучок', shoulder: 'До плеч',
});
export const BEARDS = L({ none: 'Без бороды', stubble: 'Щетина', short: 'Короткая', full: 'Окладистая', mustache: 'Усы', goatee: 'Эспаньолка' });
export const BODIES = L({ slim: 'Стройное', normal: 'Обычное', stout: 'Плотное', athletic: 'Спортивное' });
export const AGES = L({ child: 'Ребёнок', teen: 'Подросток', young: 'Молодой', adult: 'Взрослый', senior: 'Пожилой' });
export const GENDERS = L({ f: 'Женский', m: 'Мужской' });
export const FACES = L({ round: 'Круглое', oval: 'Овальное', square: 'Квадратное', heart: 'Сердечком', long: 'Вытянутое' });
export const EYE_SHAPES = L({ round: 'Круглые', almond: 'Миндалевидные', sleepy: 'Мягкие', wide: 'Распахнутые' });
export const BROWS = L({ thin: 'Тонкие', thick: 'Густые', arched: 'Дугой', flat: 'Прямые' });
export const NOSES = L({ button: 'Кнопкой', small: 'Маленький', long: 'Длинный', wide: 'Широкий', hook: 'С горбинкой' });
export const MOUTHS = L({ small: 'Маленький', wide: 'Широкий', full: 'Пухлые губы' });
export const TOPS = L({ tshirt: 'Футболка', shirt: 'Рубашка', sweater: 'Свитер', hoodie: 'Худи', jacket: 'Куртка', coat: 'Пальто', vest: 'Жилет', blouse: 'Блузка', dress: 'Платье', uniform: 'Форма', pajama: 'Пижама', overalls: 'Комбинезон' }).concat([{ id: 'mayor_suit', name: 'Костюм губернатора', exclusive: 'mayor' }, { id: 'mayor_coat', name: 'Пальто с меховым воротником', exclusive: 'mayor' }, { id: 'mayor_robe', name: 'Шёлковый халат', exclusive: 'mayor' }]);
export const PATTERNS = L({ none: 'Без узора', stripes: 'Полоска', check: 'Клетка', dots: 'Горошек', logo: 'Эмблема' });
export const BOTTOMS = L({ trousers: 'Брюки', jeans: 'Джинсы', shorts: 'Шорты', skirt: 'Юбка', leggings: 'Леггинсы', none: 'Нет' }).concat([{ id: 'mayor_trousers', name: 'Брюки с лампасом', exclusive: 'mayor' }]);
export const SHOES = L({ sneakers: 'Кроссовки', boots: 'Ботинки', shoes: 'Туфли', sandals: 'Сандалии', slippers: 'Тапочки' }).concat([{ id: 'mayor_shoes', name: 'Лаковые туфли', exclusive: 'mayor' }]);
export const HATS = L({ none: 'Без шапки', cap: 'Кепка', beanie: 'Шапка', straw: 'Соломенная шляпа', beret: 'Берет', chef: 'Поварской колпак', police: 'Фуражка', helmet: 'Каска', headscarf: 'Платок', fedora: 'Шляпа', earflap: 'Ушанка' }).concat([{ id: 'mayor_fedora', name: 'Чёрная шляпа с золотой лентой', exclusive: 'mayor' }]);
export const GLASSES = L({ none: 'Без очков', round: 'Круглые', square: 'Прямоугольные', sun: 'Солнечные' }).concat([{ id: 'mayor_shades', name: 'Очки в золотой оправе', exclusive: 'mayor' }]);
export const BAGS = L({ none: 'Без сумки', backpack: 'Рюкзак', handbag: 'Сумочка', messenger: 'Через плечо' });
const X = (id, name) => [{ id: 'none', name: 'Нет' }, { id, name, exclusive: 'mayor' }];
/** outfit fields chain, watch, cane: governor only */
export const CHAINS = X('mayor_chain', 'Золотая цепь с гербом'), WATCHES = X('mayor_watch', 'Золотые часы'), CANES = X('mayor_cane', 'Трость с золотой ручкой');
export const SKINS = ['#f7d7c0', '#f3c6a5', '#eab48c', '#d99a6c', '#b97a50', '#8d5a3a', '#6b4128'];
export const HAIR_COLORS = ['#17120f', '#2e1f17', '#4a2f1e', '#6b4326', '#8d5a2f', '#b98144', '#dcb56a', '#a8482a', '#c9643a', '#8f8d8a', '#c9c6c1', '#e8e4de', '#3f5f8a', '#b05a86'];
export const EYE_COLORS = ['#3b2416', '#5d3a1e', '#7a5a2a', '#4f7a3a', '#3f7f8c', '#3a6bb0', '#6b7b8c'];
export const CLOTH_COLORS = ['#f2efe8', '#2a2d35', '#4c5a70', '#2f4a6d', '#3f7cac', '#7fb2d6', '#3c7a5a', '#7da35a', '#d9a441', '#e07a3f', '#c8453b', '#8a2f3c', '#c56a8e', '#8a6fb0', '#8b6a4a', '#c9b08c'];

const ids = (l) => l.map((x) => x.id), pick1 = (l, v, d) => (ids(l).includes(v) ? v : d);
const hex = (v, d) => (typeof v === 'string' && /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(v.trim()) ? v.trim() : d);
const ALIAS = { side_part: 'sidepart', side: 'sidepart', straight: 'long', long_straight: 'long', fringe: 'bobfringe', high_ponytail: 'highponytail', grey_bun: 'greybun', grandma_bun: 'greybun', topbun: 'topknot', twin_braids: 'braids', two_braids: 'braids', twintails: 'pigtails', spiky: 'messy', bald_top: 'balding', mohawkish: 'mohawk', slicked: 'slick', medium: 'shoulder', ponytail_low: 'ponytail', curls: 'curly', cropped: 'crop', wave: 'wavy', waves: 'wavy', side_swept: 'sidepart', undercut_long: 'undercut', tail: 'ponytail', long_wavy: 'wavy', long_curly: 'curlylong' };
export function hairId(s, f) { if (!s) return f ? 'shoulder' : 'short'; const k = String(s).toLowerCase(); if (ids(HAIR_STYLES).includes(k)) return k; const q = k.replace(/[-\s]/g, '_'); return ALIAS[q] || (ids(HAIR_STYLES).includes(q.replace(/_/g, '')) ? q.replace(/_/g, '') : f ? 'shoulder' : 'short'); }

/** Accept anything (partial, legacy v2 avatar) → full look. */
export function normalizeLook(raw) {
  const r = raw || {}, legacy = !!(r.hairStyle || r.topStyle || r.skinColor), f = r.gender ? r.gender === 'f' : ['long', 'ponytail', 'bob', 'bun'].includes(r.hairStyle) || r.topStyle === 'dress';
  const age = pick1(AGES, r.age, 'adult'), H = { child: 1.15, teen: 1.5, young: f ? 1.6 : 1.68, adult: f ? 1.6 : 1.69, senior: f ? 1.54 : 1.62 }[age];
  const lim = { child: [0.98, 1.34], teen: [1.3, 1.68], young: [1.45, 1.82], adult: [1.45, 1.85], senior: [1.4, 1.78] }[age], fa = r.face || {}, ha = typeof r.hair === 'object' && r.hair ? r.hair : {};
  const o = {
    body: pick1(BODIES, r.body, 'normal'), age, gender: f ? 'f' : 'm', height: Math.min(lim[1], Math.max(lim[0], Number(r.height) || H)), skin: hex(r.skin || r.skinColor, '#f3c6a5'), job: r.job,
    face: { shape: pick1(FACES, fa.shape, 'oval'), eyes: hex(fa.eyes, '#5d3a1e'), eyeShape: pick1(EYE_SHAPES, fa.eyeShape, 'round'), brows: pick1(BROWS, fa.brows, f ? 'arched' : 'thick'), nose: pick1(NOSES, fa.nose, 'button'), mouth: pick1(MOUTHS, fa.mouth, f ? 'full' : 'small'), freckles: !!fa.freckles, wrinkles: Math.min(1, Math.max(0, +fa.wrinkles || (age === 'senior' ? 0.6 : 0))), blush: fa.blush === undefined ? 0.4 : Math.min(1, Math.max(0, +fa.blush || 0)), beard: age === 'child' ? 'none' : pick1(BEARDS, fa.beard, 'none') },
    hair: { style: hairId(ha.style || r.hairStyle || (typeof r.hair === 'string' ? r.hair : ''), f), color: hex(ha.color || r.hairColor, '#4a2f1e') }, outfits: r.outfits || {},
  };
  if (legacy) {
    const acc = r.accessory || 'none';
    o.outfits = { ...o.outfits, spring: { top: pick1(TOPS, r.topStyle, 'hoodie'), topColor: r.topColor, bottom: 'jeans', bottomColor: r.pantsColor, shoes: 'sneakers', shoesColor: r.shoesColor, hat: pick1(HATS, r.hat, 'none'), glasses: acc === 'glasses' ? 'round' : acc === 'sunglasses' ? 'sun' : 'none', bag: acc === 'backpack' ? 'backpack' : 'none', scarf: acc === 'scarf' ? '#c8453b' : 'none' } };
    if (r.beard && r.beard !== 'none') o.face.beard = pick1(BEARDS, r.beard, 'short');
  }
  return o;
}
export function normalizeOutfit(raw, look) {
  const r = raw || {}, f = look.gender === 'f', off = (v, d) => (v === undefined || v === null || v === false || v === '' ? d : v), col = (v) => (v && v !== 'none' ? hex(v, 'none') : 'none');
  const top = pick1(TOPS, r.top, 'tshirt'), topColor = hex(r.topColor, '#4c7a96');
  return { top, topColor, topColor2: hex(r.topColor2, top.startsWith('mayor') ? '#6b1c2c' : top === 'overalls' || top === 'vest' || top === 'jacket' || top === 'coat' ? '#f2efe8' : undefined), pattern: pick1(PATTERNS, r.pattern, 'none'), bottom: pick1(BOTTOMS, r.bottom, top === 'dress' ? 'none' : 'jeans'), bottomColor: hex(r.bottomColor, '#34435c'), shoes: r.shoes === 'none' ? 'none' : pick1(SHOES, r.shoes, 'sneakers'), shoesColor: hex(r.shoesColor, f ? '#c9d3dc' : '#4a4f5a'),
    chain: pick1(CHAINS, r.chain, 'none'), watch: pick1(WATCHES, r.watch, 'none'), cane: pick1(CANES, r.cane, 'none'),
    hat: pick1(HATS, r.hat, 'none'), hatColor: hex(r.hatColor, topColor), glasses: pick1(GLASSES, r.glasses, 'none'), bag: pick1(BAGS, r.bag, 'none'), bagColor: hex(r.bagColor, '#8a5a34'), scarf: col(off(r.scarf, 'none')), apron: col(off(r.apron, 'none')), gloves: !!r.gloves };
}
/** Outfit for a look when the server did not send one. */
export function defaultOutfit(look, season = 'summer') { const o = look.outfits || {}, r = o[season] || o.spring || o.summer || Object.values(o)[0] || {}; return season === 'winter' ? warm(r, look) : r; }
const COLD = new Set(['tshirt', 'shirt', 'blouse', 'vest', 'dress', 'overalls', 'pajama', 'mayor_robe']), WARM_C = ['#2f4a6d', '#8a2f3c', '#3c7a5a', '#8b6a4a', '#4c5a70'], WARM_S = ['#c8453b', '#d9a441', '#7fb2d6', '#f2efe8'];
/** an outfit fit for snow: only what is too light is replaced, colours are kept where they suit */
export function warm(raw, look = {}) {
  const o = { ...raw }, c = o.topColor || '#4c5a70', n = parseInt(c.slice(1), 16) || 0;
  if (!o.top || COLD.has(o.top)) { o.top = look.gender === 'f' || look.age === 'senior' ? 'coat' : 'jacket'; o.topColor = WARM_C[n % WARM_C.length]; o.pattern = 'none'; if (!o.hat || o.hat === 'none' || o.hat === 'straw' || o.hat === 'cap') { o.hat = look.age === 'senior' ? 'earflap' : 'beanie'; o.hatColor = WARM_S[n % WARM_S.length]; } if (!o.scarf || o.scarf === 'none') o.scarf = o.hatColor || WARM_S[0]; o.gloves = true; }
  if (!o.bottom || o.bottom === 'shorts' || o.bottom === 'none') { o.bottom = 'trousers'; if (raw.bottom !== 'shorts') o.bottomColor = '#2a2d35'; }
  if (!o.shoes || ['sandals', 'slippers', 'sneakers', 'none'].includes(o.shoes)) { o.shoes = 'boots'; o.shoesColor = '#6b4326'; }
  return o;
}
const YEAR = ['spring', 'summer', 'autumn', 'winter'];
/** What to show now. A seasonal set always follows the season; home and night clothes stay indoors; work and rain sets stay as sent. */
export function seasonOutfit(look, sent, season, outdoors) {
  if (!season) return sent && Object.keys(sent).length ? sent : defaultOutfit(look);
  if (!sent || !Object.keys(sent).length) return defaultOutfit(look, season);
  const N = (x) => JSON.stringify(normalizeOutfit(x, look)), k = N(sent), S = look.outfits || {}, key = [...YEAR, 'home', 'sleep', 'work', 'rain'].find((q) => S[q] && N(S[q]) === k);
  if (YEAR.includes(key) || ((key === 'home' || key === 'sleep') && outdoors === true)) return defaultOutfit(look, season);
  return season === 'winter' && outdoors === true && !key ? warm(sent, look) : sent;
}

export function randomLook(seed) {
  const r = rng('look' + seed), f = r.chance(0.5), age = r.pick(['child', 'teen', 'young', 'young', 'adult', 'adult', 'adult', 'senior']), kid = age === 'child', old = age === 'senior';
  const mHair = old ? ['balding', 'slick', 'sidepart', 'short', 'bald'] : ['short', 'sidepart', 'quiff', 'buzz', 'crop', 'undercut', 'messy', 'curly', 'afro', 'mohawk', 'bowl', 'slick', 'manbun', 'shoulder'], fHair = old ? ['greybun', 'bob', 'pixie', 'curly', 'shoulder'] : kid ? ['pigtails', 'braids', 'ponytail', 'bobfringe', 'highponytail', 'topknot'] : ['bob', 'bobfringe', 'pixie', 'long', 'longfringe', 'wavy', 'curlylong', 'ponytail', 'highponytail', 'braid', 'braids', 'bun', 'topknot', 'halfup', 'shoulder'];
  const sk = r.pick([0, 0, 1, 1, 1, 2, 2, 3, 4, 5, 6]), cl = () => r.pick(CLOTH_COLORS), H = { child: [1.05, 1.25], teen: [1.42, 1.6], young: [1.55, 1.74], adult: [1.55, 1.75], senior: [1.5, 1.66] }[age];
  const mk = (tops, bots, shoes, ex = {}) => { const top = r.pick(tops); return { top, topColor: cl(), topColor2: cl(), pattern: r.pick(['none', 'none', 'stripes', 'check', 'dots', 'logo']), bottom: top === 'dress' ? 'none' : r.pick(bots), bottomColor: r.pick(['#34435c', '#2a2d35', '#5a4636', '#6d7480', '#8a7a5c', '#3d5a80']), shoes: r.pick(shoes), shoesColor: r.pick(['#f2efe8', '#c8453b', '#2a2d35', '#6b4326', '#3f7cac', '#b08050']), hat: 'none', hatColor: cl(), glasses: r.chance(old ? 0.5 : 0.15) ? r.pick(['round', 'square']) : 'none', bag: r.chance(0.25) ? r.pick(['backpack', 'handbag', 'messenger']) : 'none', bagColor: r.pick(['#8a5a34', '#c8453b', '#3f7cac', '#5a6b4a']), scarf: 'none', apron: 'none', gloves: false, ...ex }; };
  const T = f ? ['tshirt', 'blouse', 'dress', 'shirt', 'sweater'] : ['tshirt', 'shirt', 'hoodie', 'overalls', 'vest'], b = f ? ['jeans', 'skirt', 'leggings', 'trousers'] : ['jeans', 'trousers'];
  const winter = mk(['coat', 'jacket', 'coat'], ['jeans', 'trousers'], ['boots'], { hat: r.pick(['beanie', 'earflap', 'beanie', 'beret']), scarf: cl(), gloves: true, pattern: 'none' });
  return { body: r.pick(kid ? ['normal', 'slim'] : ['slim', 'normal', 'normal', 'stout', 'athletic']), height: +r.range(...H).toFixed(2), age, gender: f ? 'f' : 'm', skin: SKINS[sk], face: { shape: r.pick(ids(FACES)), eyes: r.pick(EYE_COLORS), eyeShape: r.pick(ids(EYE_SHAPES)), brows: r.pick(f ? ['thin', 'arched', 'flat'] : ids(BROWS)), nose: r.pick(kid ? ['button', 'small'] : ids(NOSES)), mouth: r.pick(ids(MOUTHS)), freckles: r.chance(0.2), wrinkles: old ? r.range(0.5, 1) : age === 'adult' ? r.range(0, 0.25) : 0, blush: r.range(0.2, 0.9), beard: f || kid || age === 'teen' ? 'none' : r.pick(ids(BEARDS)) },
    hair: { style: r.pick(f ? fHair : mHair), color: old ? r.pick(['#c9c6c1', '#e8e4de', '#8f8d8a']) : r.pick(HAIR_COLORS.slice(0, sk > 3 ? 3 : sk > 2 ? 5 : 9)) },
    outfits: { spring: mk([...T, 'jacket'], b, ['sneakers', 'shoes']), summer: mk(f ? ['tshirt', 'dress', 'blouse'] : ['tshirt', 'tshirt', 'overalls'], f ? ['shorts', 'skirt'] : ['shorts', 'jeans'], ['sandals', 'sneakers'], { hat: r.pick(['none', 'none', 'straw', 'cap']) }), autumn: mk(['jacket', 'hoodie', 'coat', 'sweater'], ['jeans', 'trousers'], ['boots', 'sneakers'], { scarf: r.chance(0.4) ? cl() : 'none', hat: r.pick(['none', 'beret', 'beanie']) }), winter, home: mk(['tshirt', 'sweater', 'hoodie'], ['leggings', 'trousers'], ['slippers']), sleep: mk(['pajama'], ['trousers'], ['slippers'], { bag: 'none', glasses: 'none' }) } };
}

/** Ready looks for the first entry (contract 17): [id, name, gender, age, body, height, skin, eyes, face, hair, palette, style, extra] */
const PAL = { // main, second, trousers, shoes, accent
  sea: ['#2f6d8f', '#f2efe8', '#34435c', '#f2efe8', '#d9a441'], berry: ['#8a2f3c', '#f2e6d8', '#2f3646', '#6b4326', '#c9b08c'], forest: ['#3c6a4a', '#efe6d2', '#5a4a38', '#6b4326', '#d98a3f'], sun: ['#e0a53a', '#fbf6ea', '#3d5a80', '#c8453b', '#3f7cac'],
  plum: ['#7a5a94', '#f3ecf2', '#3a3a52', '#4a3d52', '#d98fa8'], brick: ['#c0563c', '#f2e8d8', '#3a4458', '#5c3d28', '#3f8f8a'], night: ['#2a2d35', '#e07a3f', '#30343e', '#f2efe8', '#e07a3f'], rose: ['#cf7f98', '#fbf3f0', '#5a6480', '#8a4a4a', '#7fa3b8'],
};
const DRESS = { // spring, summer, autumn, winter tops and bottoms
  casual: [['hoodie', 'jeans'], ['tshirt', 'shorts'], ['jacket', 'jeans'], ['jacket', 'jeans']], classic: [['shirt', 'trousers'], ['shirt', 'trousers'], ['vest', 'trousers'], ['coat', 'trousers']], street: [['hoodie', 'trousers', 'logo'], ['tshirt', 'shorts', 'logo'], ['hoodie', 'jeans', 'logo'], ['jacket', 'trousers']],
  romantic: [['blouse', 'skirt'], ['dress', 'none', 'dots'], ['sweater', 'skirt'], ['coat', 'trousers']], cosy: [['sweater', 'jeans', 'stripes'], ['tshirt', 'jeans', 'stripes'], ['sweater', 'trousers'], ['coat', 'jeans']], maker: [['overalls', 'jeans'], ['overalls', 'shorts'], ['shirt', 'jeans', 'check'], ['jacket', 'jeans']],
};
const READY = [
  ['mark', 'Марк', 'm', 'young', 'normal', 1.7, 1, 4, ['oval', 'round', 'thick', 'small', 'small'], ['messy', '#4a2f1e'], 'sea', 'casual'], ['sofia', 'София', 'f', 'young', 'slim', 1.6, 0, 3, ['heart', 'wide', 'arched', 'button', 'full'], ['wavy', '#a8482a'], 'forest', 'romantic', { freckles: true }],
  ['den', 'Ден', 'm', 'young', 'athletic', 1.74, 2, 1, ['square', 'almond', 'thick', 'small', 'wide'], ['undercut', '#17120f'], 'night', 'street', { beard: 'stubble' }], ['alisa', 'Алиса', 'f', 'young', 'normal', 1.62, 1, 5, ['round', 'round', 'thin', 'button', 'small'], ['bobfringe', '#17120f'], 'berry', 'cosy', { glasses: 'round' }],
  ['taras', 'Тарас', 'm', 'adult', 'stout', 1.7, 1, 2, ['round', 'round', 'thick', 'wide', 'wide'], ['short', '#6b4326'], 'brick', 'maker', { beard: 'full' }], ['mila', 'Мила', 'f', 'young', 'normal', 1.58, 2, 1, ['oval', 'almond', 'arched', 'small', 'full'], ['highponytail', '#2e1f17'], 'sun', 'casual'],
  ['leo', 'Лео', 'm', 'adult', 'slim', 1.76, 0, 6, ['long', 'almond', 'flat', 'long', 'small'], ['sidepart', '#8d5a2f'], 'plum', 'classic', { glasses: 'square' }], ['zlata', 'Злата', 'f', 'young', 'slim', 1.64, 0, 4, ['heart', 'round', 'thin', 'button', 'small'], ['braid', '#dcb56a'], 'rose', 'romantic'],
  ['amir', 'Амир', 'm', 'young', 'normal', 1.7, 4, 0, ['oval', 'round', 'thick', 'wide', 'full'], ['curly', '#17120f'], 'sun', 'street'], ['nika', 'Ника', 'f', 'adult', 'athletic', 1.68, 5, 0, ['oval', 'wide', 'arched', 'small', 'full'], ['curlylong', '#17120f'], 'sea', 'cosy'],
  ['roman', 'Роман', 'm', 'adult', 'normal', 1.72, 1, 5, ['square', 'round', 'flat', 'small', 'wide'], ['quiff', '#b98144'], 'berry', 'classic', { beard: 'short' }], ['vera', 'Вера', 'f', 'adult', 'stout', 1.6, 1, 2, ['round', 'round', 'arched', 'button', 'full'], ['bun', '#6b4326'], 'plum', 'classic'],
];
function readyLook([, , g, age, body, height, sk, ey, f, hair, pal, style, x = {}]) {
  const [c, c2, b, s, a] = PAL[pal], D = DRESS[style], girl = g === 'f', o = (i, ex) => ({ top: D[i][0], topColor: c, topColor2: c2, pattern: D[i][2] || 'none', bottom: D[i][1], bottomColor: b, shoes: 'sneakers', shoesColor: s, hat: 'none', hatColor: a, glasses: x.glasses || 'none', bag: 'none', bagColor: '#8a5a34', scarf: 'none', apron: 'none', gloves: false, ...ex }), neat = style === 'classic' || style === 'romantic';
  return { body, height, age, gender: g, skin: SKINS[sk], face: { shape: f[0], eyes: EYE_COLORS[ey], eyeShape: f[1], brows: f[2], nose: f[3], mouth: f[4], freckles: !!x.freckles, wrinkles: 0, blush: girl ? 0.5 : 0.3, beard: x.beard || 'none' }, hair: { style: hair[0], color: hair[1] },
    outfits: { spring: o(0, { shoes: neat ? 'shoes' : 'sneakers', shoesColor: neat ? '#6b4326' : s }), summer: o(1, { shoes: girl ? 'sandals' : 'sneakers' }), autumn: o(2, { shoes: 'boots', shoesColor: '#6b4326', scarf: style === 'cosy' || neat ? a : 'none' }), winter: o(3, { shoes: 'boots', shoesColor: '#5a3a26', hat: style === 'maker' ? 'earflap' : 'beanie', scarf: a, gloves: true }),
      home: o(1, { top: 'tshirt', pattern: 'none', topColor: c2, bottom: 'trousers', shoes: 'slippers', shoesColor: a, glasses: x.glasses || 'none' }), sleep: o(1, { top: 'pajama', topColor: c, pattern: 'dots', bottom: 'trousers', bottomColor: c, shoes: 'slippers', shoesColor: a, glasses: 'none' }) } };
}
export const LOOK_PRESETS = READY.map((r) => ({ id: r[0], name: r[1], gender: r[2], look: readyLook(r) }));
/** «Случайный»: a ready look with other hair, colours, skin and face, always well matched. */
export function presetLook(seed, gender) {
  const r = rng('ready' + seed), list = READY.filter((q) => !gender || q[2] === gender), q = [...r.pick(list)], m = list.filter((z) => z[2] === q[2]);
  q[6] = r.pick([0, 1, 1, 2, 2, 3, 4, 5]); q[7] = r.int(0, EYE_COLORS.length - 1); q[8] = r.pick(m)[8]; q[9] = [r.pick(m)[9][0], r.pick(HAIR_COLORS.slice(0, q[6] > 3 ? 2 : q[6] > 2 ? 4 : 9))]; q[10] = r.pick(Object.keys(PAL)); q[5] = +(q[5] + r.range(-0.05, 0.05)).toFixed(2); return readyLook(q);
}
