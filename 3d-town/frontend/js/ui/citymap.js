/**
 * The full-screen map. Ground, roads and roofs are painted once into tiles and reused; pins, names and moving people are drawn over them,
 * so panning costs a handful of drawImage calls whatever the size of the city. Nothing of the city is a DOM node.
 * Shops and public places come from `biz_map` (asked once), plots from `home_build` plots, the rest from the world index.
 */
import { h, icon, btn, clear, round, clamp, fmt } from './dom.js';
import { ITEMS, GLYPHS, PICTURES } from './icons.js';
import { KIND, distText } from './data.js';
import { MK, COL, angle } from './map.js';
import { t, cityName, getLang } from '../i18n.js';
import { drawAtlasPin, localizeKharkiv, KHARKIV_METRO_COLOR, KHARKIV_METRO_HUBS, KHARKIV_ADMIN_DISTRICTS, KHARKIV_WATERS, KHARKIV_HIGHWAYS, KHARKIV_RAIL_STATIONS, KHARKIV_HIDDEN_SIGHTS, KHARKIV_MAP_LABELS, KHARKIV_RETAIL_SPOTS } from './citymap-kharkiv.js';
import { KHARKIV_TRANSIT } from './kharkiv-transit.js';
import { makeCityCatalogue, hasMapPosition, normalizeSearch, catalogueSearchText } from './kharkiv-catalog.js';
import { openCityDirectory, catalogueStatus } from './city-directory.js';
const ml = (uk, ru, en) => { const l = getLang(); return l === 'uk' ? uk : l === 'en' ? en : ru; };

const TILE = 512, LEVELS = [2.4, 4.8, 9.6, 19.2, 38.4], KEEP = 56, FONT = '"Trebuchet MS","Segoe UI",Roboto,sans-serif';
/** id, name on the chip, icon, colour, kinds of places that belong to it */
const CATS = [
  ['canteen', 'Бесплатная еда', 'it-soup', '#3f8a3a', []], ['water', 'Вода', 'thirst', '#2b7fc4', []],
  ['sight', 'Что посмотреть', 'star', '#8a4fb5', []], ['cafe', 'Кафе', 'it-coffee', '#a5502a', ['cafe']], ['food', 'Продукты', 'basket', '#2f7fb8', ['grocery', 'shop', 'kiosk']], ['bakery', 'Выпечка', 'it-bread', '#c07a1e', ['bakery']],
  ['clothes', 'Одежда', 'hanger', '#c2437a', ['clothes']], ['flowers', 'Цветы', 'it-flowers', '#5c8a2c', ['flowers']], ['furniture', 'Мебель', 'it-armchair', '#8d5c36', ['furniture']],
  ['market', 'Рынки', 'basket', '#7b792b', ['market']], ['mall', 'ТРЦ', 'basket', '#71519a', ['mall']],
  ['workshop', 'Мастерские', 'hammer', '#6b6f78', ['workshop', 'garage']], ['city', 'Службы', 'health', '#c0392b', ['clinic', 'school', 'hall', 'inn', 'post', 'police', 'farm', 'depot']],
  ['ride', 'Транспорт', 'it-tram', '#b8322a', []], ['work', 'Работа рядом', 'briefcase', '#7a4a10', []], ['plots', 'Участки', 'home', '#4d8b2f', []], ['free', 'Помещения', 'key', '#936012', []], ['people', 'Игроки', 'users', '#1f6fc4', []],
];
const CAT_L = {
  canteen: ['Безкоштовна їжа', 'Бесплатная еда', 'Free food'],
  water: ['Вода', 'Вода', 'Water'],
  sight: ['Що подивитися', 'Что посмотреть', 'Sights'],
  cafe: ['Кафе', 'Кафе', 'Cafe'],
  food: ['Продукти', 'Продукты', 'Groceries'],
  bakery: ['Випічка', 'Выпечка', 'Bakery'],
  clothes: ['Одяг', 'Одежда', 'Clothes'],
  flowers: ['Квіти', 'Цветы', 'Flowers'],
  furniture: ['Меблі', 'Мебель', 'Furniture'],
  workshop: ['Майстерні', 'Мастерские', 'Workshops'],
  city: ['Служби', 'Службы', 'Services'],
  ride: ['Транспорт', 'Транспорт', 'Transit'],
  work: ['Робота поруч', 'Работа рядом', 'Work nearby'],
  plots: ['Ділянки', 'Участки', 'Plots'],
  free: ['Приміщення', 'Помещения', 'Spaces'],
  people: ['Гравці', 'Игроки', 'Players'],
  market: ['Ринки', 'Рынки', 'Markets'],
  mall: ['ТРЦ', 'ТРЦ', 'Malls'],
};
const catLabel = (id, fallback) => { const row = CAT_L[id]; return row ? ml(row[0], row[1], row[2]) : fallback; };
const CAT = Object.fromEntries(CATS.map((c) => [c[0], c])), OF = {}; for (const c of CATS) for (const k of c[4]) OF[k] = c[0];
const SIGN = { clinic: 'health', school: 'book', hall: 'crest', inn: 'bed', post: 'mail', police: 'star', farm: 'leaf', depot: 'it-tram', garage: 'it-tool', metro: 'metro' };
const PLACE = { ...KIND, grocery: 'Продукты', clothes: 'Одежда', hairdresser: 'Парикмахерская', salon: 'Парикмахерская', flowers: 'Цветы', furniture: 'Мебель', workshop: 'Мастерская', cinema: 'Кинотеатр', kiosk: 'Киоск', depot: 'Депо', bakery: 'Пекарня', cafe: 'Кафе' };
const PLOT = { free: 'Свободный участок', sale: 'Участок продаёт житель', mine: 'Ваш участок', building: 'Идёт стройка', taken: 'Участок занят', built: 'Дом построен' };
/** What people type → what the town has. The whole beginning of a word is enough: «столов», «больниц», «трамва». */
const WORDS = {
  market: 'ринок ринки рынок рынки базар market', mall: 'трц тц торговий торговый центр mall',
  canteen: 'бесплатно бесплатная бесплатный столовая столовка еда еду поесть есть кушать покушать обед обедать голод голодный каша суп безкоштовно безкоштовна їдальня їжа їсти обід обідати free canteen food meal soup',
  water: 'вода воду попить пить напиться жажда кран колодец фонтанчик попити пити спрага криниця фонтан drink water tap well',
  toilet: 'туалет уборная wc вбиральня restroom',
  cafe: 'еда еду поесть кушать кафе кофе кофейня чай кава кавьярня кавярня їжа їсти буфет піца пицца coffee cafe tea pizza',
  bakery: 'еда еду хлеб выпечка булочная пекарня хліб випічка булочна кулиничі кулиничи bakery bread pastry',
  grocery: 'еда еду продукты магазин гастроном продукти крамниця супермаркет рост восторг сільпо сильпо класс клас таврія ринок базар трц тц нікольський дафі shop grocery market store mall',
  shop: 'еда еду продукты магазин гастроном продукти крамниця супермаркет рост восторг сільпо сильпо класс клас таврія ринок базар трц тц нікольський дафі shop store market mall',
  kiosk: 'еда еду киоск ларек кіоск ятка kiosk',
  clinic: 'больница больничка госпиталь поликлиника клиника врач доктор лечиться скорая аптека лекарства таблетки лікарня клініка лікар лікуватися швидка аптека ліки hospital clinic doctor pharmacy medicine',
  post: 'почта письмо посылка пошта лист посилка post mail parcel',
  hall: 'ратуша мэрия губернатор администрация библиотека мерія адміністрація бібліотека town hall mayor library',
  police: 'полиция милиция поліція police',
  inn: 'гостиница отель готель hotel inn',
  salon: 'парикмахерская стрижка причёска барбершоп перукарня стрижка зачіска salon barber',
  hairdresser: 'парикмахерская стрижка причёска перукарня стрижка salon barber',
  clothes: 'одежда магазин одяг крамниця clothes clothing',
  furniture: 'мебель магазин меблі крамниця furniture',
  cinema: 'кино кинотеатр фильм кіно кінотеатр фільм cinema movie',
  flowers: 'цветы букет квіти букет flowers florist',
  garage: 'автосервис гараж ремонт гараж garage repair',
  school: 'школа school',
  metro: 'метро подземка станция транспорт підземка станція лінія ветка metro subway line',
  tram: 'трамвай остановка транспорт зупинка маршрут tram stop transit',
  trolley: 'тролейбус троллейбус транспорт маршрут зупинка trolleybus trolley',
  bus: 'автобус маршрутка транспорт маршрут зупинка bus',
  home: 'дом домой мой квартира кровать спать дім додому мій квартира ліжко спати home house apartment bed sleep',
  work: 'работа работу вакансии заработать деньги подработка робота вакансії заробити гроші підробіток work job shift money',
  taxi: 'такси машина таксі авто taxi cab',
};
/** «столовую», «больницы» → the part that does not change */
const stem = (t) => (t.length > 3 ? t.replace(/(ами|ями|ого|ому|ой|ей|ая|ую|ые|ие|ый|ий|ов|ев|ом|ем|ам|ах|[аяоеуюиыйь])$/, '') : t);
const HIDDEN_KINDS = new Set(['salon', 'hairdresser', 'cinema']);
const ASK_L = {
  canteen: ['Безкоштовна їжа', 'Бесплатная еда', 'Free food'],
  water: ['Вода', 'Вода', 'Water'],
  clinic: ['Лікарня', 'Больница', 'Hospital'],
  work: ['Робота', 'Работа', 'Work'],
  tram: ['Трамвай', 'Трамвай', 'Tram'],
  grocery: ['Крамниця', 'Магазин', 'Shop'],
  post: ['Пошта', 'Почта', 'Post'],
  home: ['Мій дім', 'Мой дом', 'My home'],
};
const plain = normalizeSearch;

// round signs: an icon of the sprite on a coloured disc, drawn once per size
const signs = new Map();
function sign(name, color, size, redraw) {
  const key = `${name}|${color}|${size}`; let c = signs.get(key); if (c) return c.ready ? c : null;
  c = document.createElement('canvas'); c.width = c.height = size * 2; signs.set(key, c); const g = c.getContext('2d'), own = name.startsWith('it-') || PICTURES[name], body = name === 'metro' ? '<path d="M4 19L8.500 5.500 12 13.500 15.500 5.500 20 19" fill="none" stroke="currentColor" stroke-width="3.200" stroke-linecap="round" stroke-linejoin="round"/>' : GLYPHS[name] || PICTURES[name] || ITEMS[name.slice(3)] || GLYPHS.star, img = new Image();
  img.onload = () => { g.scale(2, 2); const r = size / 2; g.beginPath(); g.arc(r, r, r - 1, 0, 7); g.fillStyle = own ? '#fff6e2' : color; g.fill(); g.strokeStyle = own ? color : '#fff6e2'; g.lineWidth = Math.max(1.6, size / 13); g.stroke(); const k = size * (own ? 0.66 : 0.6); g.drawImage(img, r - k / 2, r - k / 2, k, k); c.ready = true; redraw(); };
  img.src = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${size * 2}" height="${size * 2}" viewBox="0 0 24 24" fill="#fff6e2" color="#fff6e2">${body}</svg>`)}`; return null;
}

export class CityMap {
  constructor(ui) { this.ui = ui; this.tiles = new Map(); this.places = []; this.plots = []; this.only = null; this.rideMode = 'all'; this.activeRoute = null; this.showDistricts = false; this.flag = null; this.wide = new Map(); this.sel = null; this.rails = null; }

  // ── what the city has ──
  bizMap(m) { this.places = (m.places || []).filter((p) => p[1] !== 'inn').map(([id, kind, name, x, z, owner]) => ({ id, kind, name: name || PLACE[kind] || ml('Заклад', 'Заведение', 'Place'), x, z, owner, cat: OF[kind] || 'city' })); this.svc = (m.services || []).map(([kind, name, x, z]) => ({ svc: kind, name: kind === 'canteen' ? ml('Безкоштовна їдальня', 'Бесплатная столовая', 'Free canteen') : name, text: kind === 'canteen' ? name : '', x, z, cat: kind })); this.fromServer = true; this._index = null; this._chips(); this.draw(); if (this.find && !this.find.hidden) this._again?.(); }
  _svc(kind) { return (this.svc || []).filter((p) => p.cat === kind); }
  plotList(list) { this.plots = (list || []).map(([id, x, z, status]) => ({ id, x, z, status, cat: 'plots' })); this._index = null; this._chips(); this.draw(); }
  /** Things that never move, sorted out once per world. */
  _world() {
    const P = this.ui.mapUI.P; if (!P || this.P === P) return P; this.P = P; this.tiles.clear(); this._index = null; const w = P.w;
    this.catalogue = makeCityCatalogue(w);
    const covered = new Set(this.catalogue.places.map((p) => p.poi).filter(Boolean));
    this.sights = (w.pois || []).filter((p) => /landmark|viewpoint|memorial|beach|pier|lake/.test(p.kind)).map((p) => ({ ...p, cat: 'sight' }));
    this.sights = this.sights.filter((p) => !covered.has(p.id) && !(P.inland && KHARKIV_HIDDEN_SIGHTS.has(p.id)));
    const metro = (w.pois || []).filter((p) => p.kind === 'metro').map((p) => ({ ...p, cat: 'ride', metro: true })), seen = new Set(), stops = []; // both sides of the street share one sign
    for (const p of (w.pois || [])) if (p.kind === 'busstop') { const k = `${p.name}|${Math.round(p.x / 70)}|${Math.round(p.z / 70)}`; if (!seen.has(k)) { seen.add(k); stops.push({ ...p, cat: 'ride' }); } }
    this.ride = [...metro, ...stops]; this.parks = (w.pois || []).filter((p) => /^(park|square|plaza|forest|garden|farm|sport)$/.test(p.kind) && (p.kind !== 'garden' || !/^Сад/.test(p.name)) && p.name !== 'Дворовый сад'); this.areas = (w.districts || []).map((d) => { const X = d.poly.map((p) => p[0]), Z = d.poly.map((p) => p[1]); return { id: d.id, name: d.name, loc: localizeKharkiv(d.id, d.name), x: (Math.min(...X) + Math.max(...X)) / 2, z: (Math.min(...Z) + Math.max(...Z)) / 2, big: (Math.max(...X) - Math.min(...X)) * (Math.max(...Z) - Math.min(...Z)) }; }).sort((a, b) => b.big - a.big).filter((d, i, L) => !L.slice(0, i).some((o) => (o.name === d.name || o.loc === d.loc) && Math.hypot(o.x - d.x, o.z - d.z) < 450));
    this.adminZones = P.inland ? KHARKIV_ADMIN_DISTRICTS.map((d) => { const p = new Path2D(); d.poly.forEach(([px, pz], i) => (i ? p.lineTo(px, pz) : p.moveTo(px, pz))); p.closePath(); return { ...d, path: p }; }) : [];
    if (!this.fromServer) this.places = (w.buildings || []).filter((b) => b.kind && !['house', 'landmark', 'flats', 'inn'].includes(b.kind) && b.name !== 'Дом').map((b) => ({ id: b.id, kind: b.kind, name: b.name || PLACE[b.kind], x: b.x, z: b.z, owner: 0, cat: OF[b.kind] || 'city' }));
    this.streets = []; for (const r of w.roads || []) { if (!r.name) continue; let run = 55; const p = r.points; for (let i = 1; i < p.length; i++) { const d = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); run += d; if (run > 110) { run = 0; const a = p[Math.max(0, i - 2)], b = p[Math.min(p.length - 1, i + 1)]; let t = Math.atan2(b[1] - a[1], b[0] - a[0]); if (t > Math.PI / 2) t -= Math.PI; if (t < -Math.PI / 2) t += Math.PI; this.streets.push({ name: r.name, x: (p[i][0] + p[i - 1][0]) / 2, z: (p[i][1] + p[i - 1][1]) / 2, a: t, w: r.width }); } } }
    this.streets.sort((a, b) => b.w - a.w); this.lines = (w.transit || []).filter((t) => t.path?.length).map((t) => { const p = new Path2D(); t.path.forEach(([x, z], i) => (i ? p.lineTo(x, z) : p.moveTo(x, z))); return [p, t.color || '#b8322a']; });
    this._initKharkivTransit(metro);
    this.grid = new Map(); for (const b of w.buildings || []) { const k = `${b.x >> 6}:${b.z >> 6}`, L = this.grid.get(k); if (L) L.push(b); else this.grid.set(k, [b]); }
    return P;
  }
  _initKharkivTransit(simMetro) {
    const mkPath = (pts) => { if (!pts || pts.length < 2) return null; const p = new Path2D(); pts.forEach(([x, z], i) => (i ? p.lineTo(x, z) : p.moveTo(x, z))); return p; };
    const metroLines = this.catalogue.routes.filter((r) => r.metroLine).map((r) => ({ ...r, p: mkPath(r.path) }));
    const allMetro = this.catalogue.stations, khMetro = allMetro.filter((s) => s.mapped && !simMetro.some((m) => Math.hypot(m.x - s.x, m.z - s.z) < 35));
    const prep = (kind, prefix) => this.catalogue.routes.filter((r) => r.kind === kind).map((r) => ({ ...r,
      badge: `${prefix}${r.n}`, p: mkPath(r.path), at: r.path?.length >= 2 ? [r.path[Math.floor((r.path.length - 1) / 2)]] : [] }));
    this.khTransit = { metroLines, khMetro, allMetro, tram: prep('tram', 'Т'), trolley: prep('trolley', 'Тб'), bus: prep('bus', 'А'), marshrutka: prep('marshrutka', 'М') };
    this.catalogue.routes = [...metroLines, ...this.khTransit.tram, ...this.khTransit.trolley, ...this.khTransit.bus, ...this.khTransit.marshrutka];
  }
  get listedPlaces() {
    const real = this.catalogue?.places || [], units = new Set(real.map((p) => p.game?.unit).filter(Boolean));
    const buildings = new Set(real.filter((p) => p.game?.building && !p.game.unit).map((p) => p.game.building));
    return [...this.places.filter((p) => !units.has(p.id) && !buildings.has(p.id)), ...real];
  }
  get mappedPlaces() { return this.listedPlaces.filter(hasMapPosition); }
  directory(mode = 'places', kind = '') { if (this.find && this.catalogue?.places.length) openCityDirectory(this, mode, kind); }
  selectCatalogue(p) {
    this.only = p.khRoute || p.khMetro ? 'ride' : null;
    this.rideMode = p.khMetro || p.metroLine ? 'metro' : p.khRoute ? p.kind : 'all';
    this.activeRoute = p.khRoute ? p : null; this._chips();
    if (hasMapPosition(p)) this.fly(p.x, p.z, p.khRoute ? 1.3 : 2.2);
    this.say(p, { mark: false });
  }
  /** Trams of TRANSPORT (app.transport): rails, stops and the cars of this moment. Without them the lines of the world are drawn. */
  _trams() {
    const T = this.ui.h.transport?.(); if (!T?.lines?.length) return null; if (this.rails?.src === T.lines) return T;
    const stops = [], bare = (t) => String(t).replace(/^Остановка\s*[«"]?|[»"]$/g, ''), near = (L, p) => L.find((q) => bare(q.name) === bare(p.name) && Math.hypot(q.x - p.x, q.z - p.z) < 90);
    const lines = T.lines.map((l) => { const p = new Path2D(), n = l.x.length; for (let i = 0; i < n; i += 4) i ? p.lineTo(l.x[i], l.z[i]) : p.moveTo(l.x[0], l.z[0]); p.lineTo(l.x[n - 1], l.z[n - 1]); for (const s of l.stops) { const q = near(stops, s); if (q) { if (!q.ids.includes(s.id)) q.ids.push(s.id); } else stops.push({ name: s.name, x: s.x, z: s.z, ids: [s.id], cat: 'ride', tram: true }); } return { p, kind: l.kind || 'tram', color: l.color, n: l.n, at: [0.2, 0.5, 0.8].map((k) => { const i = Math.floor(k * (n - 1)); return [l.x[i], l.z[i]]; }) }; });
    this.rails = { src: T.lines, lines, stops }; this.ride = [...this.ride.filter((p) => p.metro || (!p.tram && !near(stops, p))), ...stops]; return T;
  }
  /** Taxi of TRANSPORT; null until the game has it. */
  _taxi() { return this.ui.h.transport?.()?.taxi || null; }
  /** The next tram of every line at this stop, in plain words. */
  _next(p) {
    const T = this._trams(); if (!T || !p.ids) return null; const best = new Map();
    for (const id of p.ids) for (const a of T.arrivals(id, 12) || []) { const k = `${a.n}|${a.to}`; if (!best.has(k) || best.get(k).sec > a.sec) best.set(k, a); }
    return [...best.values()].sort((a, b) => a.sec - b.sec).slice(0, 3).map((a) => h('div.map__ride', h('b', { style: { '--c': a.color } }, String(a.n)), h('span', localizeKharkiv(null, a.to)), h('i', a.sec < 40 ? ml('зараз', 'сейчас', 'now') : `${Math.round(a.sec / 60) || 1} ${ml('хв', 'мин', 'min')}`)));
  }
  _at(x, z, r = 0) { let best = null, bd = 1e9; for (let i = (x >> 6) - 1; i <= (x >> 6) + 1; i++) for (let j = (z >> 6) - 1; j <= (z >> 6) + 1; j++) for (const b of this.grid.get(`${i}:${j}`) || []) { const c = Math.cos(b.rotY || 0), s = Math.sin(b.rotY || 0), dx = x - b.x, dz = z - b.z, lx = Math.abs(dx * c - dz * s) - (b.w || 9) / 2, lz = Math.abs(dx * s + dz * c) - (b.d || 8) / 2, d = Math.max(lx, lz, 0); if (d <= r && d < bd) { bd = d; best = b; } } return best; }
  _address(x, z) { const a = this._at(x, z, 14)?.address || ''; return a ? localizeKharkiv(null, a) : ''; }

  // ── the window ──
  open(focus) {
    const ui = this.ui, P = this._world(), cv = this.cv = h('canvas', { tabindex: '0', 'aria-label': t('map.title', { city: cityName(ui.city) }) }), tip = this.tip = h('div'), wrap = h('div.map', cv, h('div.map__z', round('plus', ml('Ближче', 'Ближе', 'Zoom in'), () => this.zoom(1.8)), round('minus', ml('Далі', 'Дальше', 'Zoom out'), () => this.zoom(1 / 1.8)), round('target', ml('Де я', 'Где я', 'Where am I'), () => this.center())), this.find = h('div.map__find', { hidden: true }), tip);
    this.bar = h('div.map__f', { role: 'toolbar', 'aria-label': ml('Що показати', 'Что показать', 'Filter places') });
    const w = ui.win.open('map', (win) => { win.fill({ title: t('map.title', { city: cityName(ui.city) }), extra: [ui.realZone && ui.h.onTravel ? h('button.chip', { style: { minHeight: '36px', padding: '0 10px', fontSize: '12px', fontWeight: '800', background: 'rgba(242,183,73,.22)', borderColor: '#d99e32' }, click: () => this.openReal1to1() }, icon('compass'), t('map.real1to1')) : null, this.catalogue?.places.length ? h('button.round', { 'aria-label': ml('Довідник міста', 'Справочник города', 'City directory'), title: ml('Довідник міста', 'Справочник города', 'City directory'), click: () => this.directory() }, icon('book')) : null, h('button.round.map__s', { 'aria-label': t('map.search'), click: () => this._search() }, icon('search'))], flush: true }); if (!win.done) { win.done = true; win.frame.append(wrap, this.bar); } }, null, { wide: true, onClose: () => { this.ro.disconnect(); clearInterval(this.timer); this.cv = null; } });
    w.el.classList.add('mapwin'); w.frozen = true; this.ro = { disconnect() {} };
    if (!P) { clear(wrap, h('div.empty', icon('map'), h('h3', ml('Мапа ще малюється', 'Карта ещё рисуется', 'Map is loading')), h('p', ml('Відкрийте її за пару секунд.', 'Откройте её через пару секунд.', 'Open it again in a moment.')))); return; }
    if (!this.asked) { this.asked = true; ui.send('biz', { cmd: 'map' }); } if (Date.now() - (this.plotsAt || 0) > 20000) { this.plotsAt = Date.now(); ui.send('home_build', { cmd: 'plots' }); }
    this.v = null; this.goal = null; this.spin = null; this.only = null; this.rideMode = 'all'; this.activeRoute = null; this.showDistricts = false; this._chips();
    this.ro = new ResizeObserver(() => {
      const r = wrap.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1), b = P.box; if (!r.width) return; this.W = r.width; this.H = r.height; this.D = d; cv.width = Math.round(r.width * d); cv.height = Math.round(r.height * d); this.min = Math.min(r.width / (b.x1 - b.x0 + 12), r.height / (b.z1 - b.z0 + 12)) * 0.96;
      if (!this.v) { const p = focus || ui.view(); this.v = { x: p?.x ?? (b.x0 + b.x1) / 2, z: p?.z ?? (b.z0 + b.z1) / 2, s: Math.max(this.min, focus ? 3.4 : 1.5) }; const cab = !focus && this._taxi(), c = cab?.state?.state === 'coming' && cab.cars?.().find((q) => q.mine); if (c && p) { const dx = Math.abs(c.x - p.x), dz = Math.abs(c.z - p.z); this.v = { x: (c.x + p.x) / 2, z: (c.z + p.z) / 2, s: clamp(Math.min((this.W - 130) / Math.max(dx, 1), (this.H - 90) / Math.max(dz, 1)), this.min, 3.4) }; } } this._paint();
    });
    this.ro.observe(wrap); let n = 0; this.timer = setInterval(() => { if (document.hidden) return; n++; if (n % 5 === 0 || (this.only === 'ride' && this.rails) || this._taxi()?.state) this.draw(); if (n % 20 === 0 && this.sel?.ids && this.tip.firstChild) { const box = this.tip.querySelector('.map__rides'); if (box) clear(box, this._next(this.sel)); } }, 100); this._input(cv); if (focus) this.say(focus);
  }
  /** Open at a place with its card: {x, z, title, text} */
  show(p) { this.open(p); }

  // ── moving the map ──
  zoom(k, cx = this.W / 2, cy = this.H / 2) { const s = clamp((this.goal?.s || this.v.s) * k, this.min, 20); this.goal = { s, cx, cy, wx: this.v.x + (cx - this.W / 2) / this.v.s, wz: this.v.z + (cy - this.H / 2) / this.v.s }; this.spin = null; this.draw(); }
  _scale(s, cx, cy) { const v = this.v, n = clamp(s, this.min, 20), wx = v.x + (cx - this.W / 2) / v.s, wz = v.z + (cy - this.H / 2) / v.s; v.s = n; v.x = wx - (cx - this.W / 2) / n; v.z = wz - (cy - this.H / 2) / n; }
  fly(x, z, s) { this.goal = { s: Math.max(s || 0, Math.min(this.v.s, 8)), x, z }; this.spin = null; this.draw(); }
  center() { const p = this.ui.view(); if (p) this.fly(p.x, p.z, 3); }
  _input(cv) {
    const pts = new Map(); let moved = 0, pinch = null, last = 0, vx = 0, vz = 0; const at = (e) => { const r = this._r ||= cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    cv.addEventListener('pointerdown', (e) => { this._r = null; try { cv.setPointerCapture(e.pointerId); } catch { /* synthetic */ } pts.set(e.pointerId, at(e)); if (pts.size === 1) moved = 0; else moved = 99; this.goal = this.spin = null; vx = vz = 0; last = e.timeStamp; this._hideFind(); });
    cv.addEventListener('pointermove', (e) => {
      const p = pts.get(e.pointerId); if (!p) return; const q = at(e), s = this.v.s;
      if (pts.size === 1) { const dx = q[0] - p[0], dy = q[1] - p[1], dt = Math.max(1, e.timeStamp - last); last = e.timeStamp; moved += Math.hypot(dx, dy); if (moved > 6) { this.v.x -= dx / s; this.v.z -= dy / s; vx = vx * 0.6 + (dx / dt) * 0.4; vz = vz * 0.6 + (dy / dt) * 0.4; } }
      p[0] = q[0]; p[1] = q[1];
      if (pts.size === 2) { const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2; if (pinch) { this.v.x -= (cx - pinch[1]) / s; this.v.z -= (cy - pinch[2]) / s; this._scale((s * d) / pinch[0], cx, cy); } pinch = [d || 1, cx, cy]; } this.draw();
    });
    const up = (e) => { const p = pts.get(e.pointerId); pts.delete(e.pointerId); pinch = null; if (!p) return; if (e.type === 'pointerup' && moved <= 8) return this.tap(p[0], p[1]); if (!pts.size && e.timeStamp - last < 60 && Math.hypot(vx, vz) > 0.15 && !matchMedia('(prefers-reduced-motion: reduce)').matches) { this.spin = [vx, vz, performance.now()]; this.draw(); } };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', (e) => { e.preventDefault(); this._r = null; this.goal = this.spin = null; const [x, y] = at(e); this._scale(this.v.s * Math.exp(-clamp(e.deltaY, -240, 240) * 0.0017), x, y); this.draw(); }, { passive: false });
    cv.addEventListener('keydown', (e) => { const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (k) { this.v.x += (k[0] * 60) / this.v.s; this.v.z += (k[1] * 60) / this.v.s; this.draw(); } else if (e.key === '+' || e.key === '=') this.zoom(1.5); else if (e.key === '-') this.zoom(1 / 1.5); else return; e.preventDefault(); e.stopPropagation(); });
  }
  draw() { if (!this.cv || this._q || !this.v) return; this._q = requestAnimationFrame(() => { this._q = 0; if (this.cv && this.v) this._paint(); }); }
  _step() {
    const v = this.v, G = this.goal, now = performance.now(), dt = Math.min(50, now - (this._t || now)) || 16; this._t = now; let more = false;
    if (G) { const k = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 1 - Math.exp(-dt / 70), s = v.s * Math.pow(G.s / v.s, k), end = Math.abs(Math.log(G.s / v.s)) < 0.004; if (G.x != null) { v.x += (G.x - v.x) * k; v.z += (G.z - v.z) * k; v.s = s; if (end && Math.hypot(G.x - v.x, G.z - v.z) * v.s < 0.6) { v.x = G.x; v.z = G.z; v.s = G.s; this.goal = null; } } else { v.s = end ? G.s : s; v.x = G.wx - (G.cx - this.W / 2) / v.s; v.z = G.wz - (G.cy - this.H / 2) / v.s; if (end) this.goal = null; } more = true; }
    if (this.spin) { const [a, b] = this.spin, f = Math.exp(-dt / 190); v.x -= (a * dt) / v.s; v.z -= (b * dt) / v.s; this.spin = [a * f, b * f]; if (Math.hypot(a, b) < 0.02) this.spin = null; more = true; }
    const b = this.P.box, keep = (c, lo, hi, half) => (hi - lo + 24 <= half * 2 ? (lo + hi) / 2 : clamp(c, lo - 12 + half, hi + 12 - half)); v.x = keep(v.x, b.x0, b.x1, this.W / 2 / v.s); v.z = keep(v.z, b.z0, b.z1, this.H / 2 / v.s); return more;
  }

  // ── painting ──
  /** One square of ground; the number of them in the memory is limited. */
  _tile(L, i, j, make) {
    const key = `${L}:${i}:${j}`, home = this.ui.homeId; let t = this.tiles.get(key); if (t && t.home === home) { this.tiles.delete(key); this.tiles.set(key, t); return t; } if (!make) return t || null;
    if (!t) { if (this.tiles.size >= KEEP) { const [k, old] = this.tiles.entries().next().value; this.tiles.delete(k); t = old; } else { t = document.createElement('canvas'); t.width = t.height = TILE; } }
    const k = LEVELS[L], m = TILE / k, g = t.getContext('2d'), x = i * m, z = j * m; t.home = home; g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = this.P.inland ? COL.region : COL.sea; g.fillRect(0, 0, TILE, TILE); g.setTransform(k, 0, 0, k, -x * k, -z * k); this.P.land(g); this.P.roofs(g, home, [x + m / 2, z + m / 2, m / 2 + 1]); this.tiles.set(key, t); return t;
  }
  _paint() {
    let more = this._step(); const ui = this.ui, g = this.cv.getContext('2d'), { x, z, s } = this.v, { W, H, D } = this, M = ui.mapUI, X = (a) => (a - x) * s + W / 2, Y = (a) => (a - z) * s + H / 2, b = this.P.box;
    g.setTransform(D, 0, 0, D, 0, 0); g.fillStyle = this.P.inland ? COL.region : COL.sea; g.fillRect(0, 0, W, H); g.imageSmoothingQuality = 'medium';
    const k = s / M.S; g.drawImage(M.base, X(b.x0 - M.M), Y(b.z0 - M.M), M.base.width * k, M.base.height * k);
    const need = s * D; if (need > 1.45) { // below that the picture of the whole city is sharp enough
      let L = LEVELS.findIndex((l) => l >= need * 0.8); if (L < 0) L = LEVELS.length - 1; const m = TILE / LEVELS[L], t0 = performance.now(), put = (t, i, j, mm) => g.drawImage(t, X(i * mm), Y(j * mm), mm * s + 0.6, mm * s + 0.6), wait = [];
      for (let i = Math.floor((x - W / 2 / s) / m); i <= Math.floor((x + W / 2 / s) / m); i++) for (let j = Math.floor((z - H / 2 / s) / m); j <= Math.floor((z + H / 2 / s) / m); j++) {
        if ((i + 1) * m < b.x0 - 4 || i * m > b.x1 + 4 || (j + 1) * m < b.z0 - 4 || j * m > b.z1 + 8) continue; const t = this._tile(L, i, j, false); if (t) put(t, i, j, m); else wait.push([Math.hypot((i + 0.5) * m - x, (j + 0.5) * m - z), i, j]);
      }
      wait.sort((p, q) => p[0] - q[0]); // the middle first; the rest in the next frames
      for (const [, i, j] of wait) { if (performance.now() - t0 > 7) { more = true; const up = L && this._tile(L - 1, i >> 1, j >> 1, false); if (up) { const h2 = TILE / 2; g.drawImage(up, (i & 1) * h2, (j & 1) * h2, h2, h2, X(i * m), Y(j * m), m * s + 0.6, m * s + 0.6); } continue; } put(this._tile(L, i, j, true), i, j, m); }
    }
    this._over(g, X, Y, s, W, H); const by = this.P.w.credit; if (by) { g.font = `11px ${FONT}`; g.textAlign = 'left'; g.textBaseline = 'bottom'; g.lineWidth = 3; g.strokeStyle = 'rgba(255,250,236,.9)'; g.fillStyle = COL.ink; g.strokeText(by, 104, H - 8); g.fillText(by, 104, H - 8); } if (more) this.draw();
  }
  /** Everything that stands on the map: who comes first gets the room, the others become dots or wait for a closer look. */
  _over(g, X, Y, s, W, H) {
    const ui = this.ui, hits = this.hits = [], used = [], only = this.only, redraw = () => this.draw(), T0 = this._trams(), rails = T0 ? this.rails.lines : null;
    const room = (x0, y0, x1, y1) => { if (x1 < 0 || y1 < 0 || x0 > W || y0 > H) return false; for (const u of used) if (x0 < u[2] && x1 > u[0] && y0 < u[3] && y1 > u[1]) return false; used.push([x0, y0, x1, y1]); return true; };
    const wide = (t, f) => { const key = f + t; let w = this.wide.get(key); if (w == null) { g.font = f; w = g.measureText(t).width; if (this.wide.size > 3000) this.wide.clear(); this.wide.set(key, w); } return w; };
    const word = (t, px, py, size = 12.5, { ink = COL.ink, a = 0, weight = 700, halo = 'rgba(255,250,236,.92)', force = false } = {}) => {
      const f = `${weight} ${size}px ${FONT}`, w = wide(t, f) / 2 + 2, hh = size * 0.62, c = Math.abs(Math.cos(a)), q = Math.abs(Math.sin(a)), rx = w * c + hh * q, ry = w * q + hh * c; if (px + rx < 0 || px - rx > W || py + ry < 0 || py - ry > H || (!room(px - rx, py - ry, px + rx, py + ry) && !force)) return false;
      g.font = f; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round'; g.lineWidth = 3.4; g.strokeStyle = halo; g.fillStyle = ink; if (a) { g.save(); g.translate(px, py); g.rotate(a); g.strokeText(t, 0, 0.5); g.fillText(t, 0, 0.5); g.restore(); } else { g.strokeText(t, px, py + 0.5); g.fillText(t, px, py + 0.5); } return true;
    };
    const split = (t, size) => { if (wide(t, `700 ${size}px ${FONT}`) < 118) return [t]; const q = t.split(' '), mid = t.length / 2; let n = 0, best = 1, bd = 1e9; for (let i = 1; i < q.length; i++) { n += q[i - 1].length + 1; if (Math.abs(n - mid) < bd) { bd = Math.abs(n - mid); best = i; } } return [q.slice(0, best).join(' '), q.slice(best).join(' ')].filter(Boolean); };
    const under = (t, px, py, size) => { const L = split(t, size), f = `700 ${size}px ${FONT}`, w = Math.max(...L.map((q) => wide(q, f))) / 2 + 2; if (!room(px - w, py - size * 0.6, px + w, py + size * (L.length * 1.12 - 0.5))) return; const u = used.pop(); L.forEach((q, i) => word(q, px, py + i * size * 1.12, size, { force: true })); used.push(u); };
    const pin = (p, ic, size, { label = 0, dot = false } = {}) => {
      const px = X(p.x), py = Y(p.z), r = size / 2; if (px < -r || py < -r || px > W + r || py > H + r) return; const C = CAT[p.cat], col = (p.metro && KHARKIV_METRO_COLOR[p.id]) || C[3], hub = p.metro && KHARKIV_METRO_HUBS[p.id];
      if (!room(px - r, py - r, px + r, py + r)) { if (dot) { g.beginPath(); g.arc(px, py, 4, 0, 7); g.fillStyle = col; g.fill(); g.strokeStyle = '#fff6e2'; g.lineWidth = 1.5; g.stroke(); hits.push([px, py, 12, p]); } return; }
      if (hub) {
        g.beginPath(); g.arc(px, py, r + 4.4, 0, 7); g.strokeStyle = '#fff6e2'; g.lineWidth = 3.6; g.stroke();
        g.beginPath(); g.arc(px, py, r + 3.2, 0, 7); g.strokeStyle = hub.colors[1]; g.lineWidth = 2.6; g.stroke();
      }
      if (!drawAtlasPin(g, p, px, py, size, col, redraw)) {
        const c = sign(ic, col, size, redraw); if (c) g.drawImage(c, px - r, py - r, size, size); else { g.beginPath(); g.arc(px, py, r - 2, 0, 7); g.fillStyle = col; g.fill(); }
      }
      hits.push([px, py, Math.max(17, r + (hub ? 6 : 4)), p]); if (label && s >= label) under(localizeKharkiv(p.id, p.name, undefined, p), px, py + r + (hub ? 12 : 9), 12);
    };
    const on = (c) => !only || only === c, me = ui.view(), hb = ui.houseOf(ui.homeId), T = ui.targets(), job = ui.jobsUI?.spot?.();
    const khT = this.khTransit, rm = this.rideMode || 'all', ar = this.activeRoute;
    if (this.showDistricts && this.adminZones?.length) {
      g.save(); g.setTransform(this.D * s, 0, 0, this.D * s, this.D * (W / 2 - this.v.x * s), this.D * (H / 2 - this.v.z * s));
      g.lineJoin = 'round'; g.setLineDash([9 / s, 5 / s]);
      for (const z of this.adminZones) { g.fillStyle = z.color; g.fill(z.path); g.strokeStyle = z.stroke; g.lineWidth = 2.4 / s; g.stroke(z.path); }
      g.setLineDash([]); g.restore();
    }
    if (only === 'ride' || ar || (this.P.inland && !only && khT)) {
      g.save(); g.setTransform(this.D * s, 0, 0, this.D * s, this.D * (W / 2 - this.v.x * s), this.D * (H / 2 - this.v.z * s)); g.lineJoin = g.lineCap = 'round';
      const strokePath = (p, c, w1, w2, alpha = 1) => { if (!p) return; g.globalAlpha = alpha; g.strokeStyle = '#fff6e2'; g.lineWidth = w1 / s; g.stroke(p); g.strokeStyle = c; g.lineWidth = w2 / s; g.stroke(p); };
      const dim = ar ? 0.25 : 1;
      if (!only && !ar && this.P.inland && khT) {
        for (const ml0 of khT.metroLines) strokePath(ml0.p, ml0.color, 5.2, 2.7, 0.42);
      }
      if (only === 'ride' && khT) {
        if (rm === 'all' || rm === 'metro') for (const ml0 of khT.metroLines) strokePath(ml0.p, ml0.color, 7.2, 4, dim);
        if (rm === 'all' || rm === 'tram') for (const r of khT.tram) if (!r.sim3d) strokePath(r.p, r.color, 4.4, 2.2, 0.72 * dim);
        if (rm === 'trolley') for (const r of khT.trolley) if (!r.sim3d) strokePath(r.p, r.color, 4.4, 2.2, 0.78 * dim);
        if (rm === 'bus') for (const r of khT.bus) strokePath(r.p, r.color, 4.4, 2.2, 0.76 * dim);
        if (rm === 'marshrutka') for (const r of khT.marshrutka) strokePath(r.p, r.color, 4.4, 2.2, 0.76 * dim);
      }
      if (only === 'ride' && (rm === 'all' || rm === 'tram' || rm === 'trolley')) for (const [p, c] of rails ? rails.filter((l) => rm === 'all' || l.kind === rm).map((l) => [l.p, l.color]) : this.lines) strokePath(p, c, 6, 3.2, dim);
      if (ar?.p) strokePath(ar.p, ar.color || '#b8322a', 8.5, 4.6, 1);
      g.restore();
    }
    if (only === 'ride' && khT) {
      const drawBadge = (r, force = false) => {
        for (const [lx, lz] of r.at || []) {
          const px = X(lx), py = Y(lz), bw = Math.max(24, r.badge.length * 7.5 + 10);
          if (px < -bw || py < -14 || px > W + bw || py > H + 14) continue;
          if (!force && !room(px - bw / 2, py - 10, px + bw / 2, py + 10)) continue;
          g.beginPath(); g.roundRect(px - bw / 2, py - 9, bw, 18, 6); g.fillStyle = r.color; g.fill(); g.strokeStyle = '#fff6e2'; g.lineWidth = 2; g.stroke();
          word(r.badge, px, py, 11, { ink: '#fff', halo: 'rgba(0,0,0,0)', force: true });
          hits.push([px, py, Math.max(16, bw / 2), r]);
        }
      };
      if (ar?.p) drawBadge(ar, true);
      else if (s > 0.45) {
        const list = rm === 'tram' ? khT.tram.filter((r) => !r.sim3d) : rm === 'trolley' ? khT.trolley.filter((r) => !r.sim3d) : rm === 'bus' ? khT.bus : rm === 'marshrutka' ? khT.marshrutka : [];
        for (const r of list) if (r.p) drawBadge(r);
      }
      if (rm === 'all' || rm === 'metro') for (const st of khT.khMetro) {
        const px = X(st.x), py = Y(st.z); if (px < -12 || py < -12 || px > W + 12 || py > H + 12) continue;
        g.beginPath(); g.arc(px, py, 7.5, 0, 7); g.fillStyle = '#fff6e2'; g.fill(); g.strokeStyle = st.lineColor; g.lineWidth = 2.6; g.stroke();
        word('М', px, py, 9, { ink: st.lineColor, halo: 'rgba(0,0,0,0)', force: true });
        hits.push([px, py, 14, st]);
        if (s >= 0.85) under(ml(st.name, st.nameRu || st.name, st.name), px, py + 14, 11);
      }
    }
    if (this.P.inland && !only && khT && s > 0.35) {
      for (const st of khT.khMetro) {
        const px = X(st.x), py = Y(st.z); if (px < -12 || py < -12 || px > W + 12 || py > H + 12) continue;
        g.beginPath(); g.arc(px, py, 6.2, 0, 7); g.fillStyle = '#fff6e2'; g.fill(); g.strokeStyle = st.lineColor; g.lineWidth = 2.3; g.stroke();
        word('М', px, py, 7.8, { ink: st.lineColor, halo: 'rgba(0,0,0,0)', force: true });
        hits.push([px, py, 13, st]);
        if (s >= 1.25) under(ml(st.name, st.nameRu || st.name, st.name), px, py + 12, 10.5);
      }
    }
    if (only === 'ride' && T0 && (rm === 'all' || rm === 'tram' || rm === 'trolley')) {
      if (s > 0.5) for (const l of rails) { if (rm !== 'all' && l.kind !== rm) continue; const lbl = l.kind === 'trolley' ? `Тб${l.n}` : l.n, bw = Math.max(22, lbl.length * 7.5 + 8); for (const [lx, lz] of l.at) { const px = X(lx), py = Y(lz); if (this.ride.some((q) => Math.abs(X(q.x) - px) < 24 && Math.abs(Y(q.z) - py) < 22) || !room(px - bw / 2 - 1, py - 10, px + bw / 2 + 1, py + 10)) continue; g.beginPath(); g.roundRect(px - bw / 2, py - 9, bw, 18, 6); g.fillStyle = l.color; g.fill(); g.strokeStyle = '#fff6e2'; g.lineWidth = 2; g.stroke(); word(lbl, px, py, 11.5, { ink: '#fff', halo: 'rgba(0,0,0,0)', force: true }); } }
      for (const c of T0.cars) { const lk = c.line?.kind || rails[c.li]?.kind || 'tram'; if (rm !== 'all' && lk !== rm) continue; const px = X(c.x), py = Y(c.z); if (!(px > -9 && py > -9 && px < W + 9 && py < H + 9)) continue; g.beginPath(); g.arc(px, py, 6, 0, 7); g.fillStyle = lk === 'trolley' ? '#38b566' : '#ffc53d'; g.fill(); g.strokeStyle = c.line?.color || rails[c.li]?.color || '#3a2112'; g.lineWidth = 3; g.stroke(); }
    }
    // the player's own things keep their room, whatever else is there
    const keep = (q, up, r) => { const px = X(q.x), py = Y(q.z); used.push([px - r, py - up, px + r, py + r * 0.6]); }; for (const q of T) keep(q, 30, 11); if (hb) keep(hb, 13, 13); if (me) keep(me, 12, 11); if (this.flag) keep(this.flag, 34, 10); if (job) keep(job, 14, 14);
    if (hasMapPosition(this.sel) && !this.flag && this.tip.firstChild) { const px = X(this.sel.x), py = Y(this.sel.z); g.beginPath(); g.arc(px, py, 19, 0, 7); g.fillStyle = 'rgba(255,197,61,.35)'; g.fill(); g.strokeStyle = '#3a2112'; g.lineWidth = 2.5; g.stroke(); }
    if (me && this.flag) { g.setLineDash([7, 7]); g.lineWidth = 3; g.strokeStyle = 'rgba(31,111,196,.75)'; g.beginPath(); g.moveTo(X(me.x), Y(me.z)); g.lineTo(X(this.flag.x), Y(this.flag.z)); g.stroke(); g.setLineDash([]); }
    if (only === 'work') for (const j of ui.life.jobs || []) pin({ ...j, name: j.title, cat: 'work', job: j }, 'briefcase', 30, { label: 0.5, dot: true });
    if (only === 'plots') for (const p of this.plots) if (/free|sale|mine/.test(p.status)) pin(p, p.status === 'mine' ? 'star' : 'home', s < 0.8 ? 16 : 24, { dot: true });
    if (only === 'free') for (const p of this.places) if (p.owner === 2) pin({ ...p, cat: 'free', own: p }, 'key', s < 0.8 ? 16 : 24, { dot: true, label: 4 });
    if (on('canteen') && (only || s > 0.9)) for (const p of this._svc('canteen')) pin(p, 'it-soup', s < 0.8 ? 22 : 30, { label: only ? 0.5 : 2.2, dot: true });
    if (only === 'water') for (const p of this._svc('water')) pin(p, 'thirst', s < 0.8 ? 18 : 26, { label: 2.2, dot: true });
    if (on('sight')) for (const p of this.sights) pin(p, 'star', s < 0.5 ? 20 : 26, { label: s < 0.5 ? 9 : 0.85, dot: only === 'sight' });
    if (only) for (const p of this.mappedPlaces) if (p.cat === only) pin(p, SIGN[p.kind] || CAT[p.cat][2], s < 0.8 ? 18 : 26, { dot: true, label: 3 });
    if (on('ride')) for (const p of this.ride) if (p.metro ? s > 0.4 || only : s > 2.6 || only) pin(p, p.metro ? 'metro' : 'it-tram', p.metro ? 24 : 20, { label: p.metro ? 1.2 : 2.6, dot: Boolean(only) });
    if (this.showDistricts && this.adminZones?.length && s < 2.2) {
      for (const z of this.adminZones) {
        const px = X(z.x), py = Y(z.z), nm = ml(z.name[0], z.name[1], z.name[2]).toUpperCase();
        if (px < -90 || py < -30 || px > W + 90 || py > H + 30) continue;
        word(nm, px, py, s < 0.55 ? 10.5 : 12, { ink: z.stroke, weight: 800, halo: 'rgba(255,252,244,.95)', force: true });
        hits.push([px, py, 28, { adminDistrict: z, x: z.x, z: z.z }]);
      }
    }
    if (!only && !this.showDistricts && s < 1.15) {
      for (const d of this.areas) word(localizeKharkiv(d.id, d.name).toUpperCase(), X(d.x), Y(d.z), s < 0.5 ? 10.5 : 12.5, { ink: '#5b3a22', weight: 800 });
      if (this.P.inland) for (const lb of KHARKIV_MAP_LABELS) {
        const txt = ml(lb.name[0], lb.name[1], lb.name[2]);
        word(lb.kind === 'area' ? txt.toUpperCase() : txt, X(lb.x), Y(lb.z), lb.kind === 'park' ? 11.5 : 11, { ink: lb.kind === 'park' ? '#2a5a18' : '#5b3a22', weight: lb.kind === 'park' ? 700 : 800 });
      }
    }
    if (this.P.inland && s < 3.2) {
      for (const rw of KHARKIV_WATERS) {
        const px = X(rw.x), py = Y(rw.z), txt = ml(rw.name[0], rw.name[1], rw.name[2]);
        word(txt, px, py, s < 0.6 ? 10 : 11.5, { ink: '#1e5f8a', a: rw.a, weight: 'italic 700', halo: 'rgba(255,252,244,.88)' });
      }
    }
    if (this.P.inland && (!only || only === 'ride') && s > 0.35) {
      const railTag = ml('ЗД', 'ЖД', 'RL');
      for (const rs of KHARKIV_RAIL_STATIONS) {
        const px = X(rs.x), py = Y(rs.z); if (px < -40 || py < -24 || px > W + 40 || py > H + 24) continue;
        g.beginPath(); g.roundRect(px - 13, py - 9, 26, 18, 5); g.fillStyle = '#2d4663'; g.fill(); g.strokeStyle = '#fff6e2'; g.lineWidth = 2; g.stroke();
        word(railTag, px, py, 9.5, { ink: '#fff', halo: 'rgba(0,0,0,0)', force: true });
        hits.push([px, py, 16, { railStation: rs, x: rs.x, z: rs.z }]);
        if (s >= 0.65) word(ml(rs.name[0], rs.name[1], rs.name[2]), px, py + 16, 10.5, { ink: '#263a52', weight: 800, halo: 'rgba(255,250,236,.94)' });
      }
    }
    if (this.P.inland && ((!only && s >= 0.78) || only === 'food' || only === 'bakery' || only === 'cafe' || only === 'mall')) {
      const BRAND = { kulynychi: { bg: '#242b6b', bd: '#e8c468', tx: 'К', cat: 'bakery' }, rost: { bg: '#0057b8', bd: '#fff6e2', tx: 'Р', cat: 'food' }, klass: { bg: '#c8102e', bd: '#fff6e2', tx: 'КЛ', cat: 'food' }, atb: { bg: '#1b1e24', bd: '#e31e24', tx: 'АТБ', cat: 'food' }, bufet: { bg: '#c92a2a', bd: '#ffd43b', tx: 'Б', cat: 'cafe' }, nikolsky: { bg: '#9e7322', bd: '#fff6e2', tx: 'ТРЦ', cat: 'mall' } };
      for (const sp of KHARKIV_RETAIL_SPOTS) {
        const st = BRAND[sp.brand]; if (!st) continue;
        if (only && only !== st.cat) continue;
        const px = X(sp.x), py = Y(sp.z); if (px < -18 || py < -18 || px > W + 18 || py > H + 18) continue;
        const bw = st.tx.length > 2 ? 28 : st.tx.length > 1 ? 22 : 18;
        g.beginPath(); g.roundRect(px - bw / 2, py - 9, bw, 18, 5); g.fillStyle = st.bg; g.fill(); g.strokeStyle = st.bd; g.lineWidth = 1.8; g.stroke();
        word(st.tx, px, py, st.tx.length > 2 ? 8.5 : 9.5, { ink: '#ffffff', halo: 'rgba(0,0,0,0)', force: true });
        hits.push([px, py, 14, { retailSpot: sp, x: sp.x, z: sp.z }]);
        if (s >= 1.55 || only) word(ml(sp.name[0], sp.name[1], sp.name[2]), px, py + 15, 10, { ink: st.bg, weight: 700, halo: 'rgba(255,250,236,.94)' });
      }
    }
    if (this.P.inland && !only && s < 1.85) {
      for (const hw of KHARKIV_HIGHWAYS) {
        const px = X(hw.x), py = Y(hw.z), lbl = ml(hw.label[0], hw.label[1], hw.label[2]);
        if (px < -60 || py < -25 || px > W + 60 || py > H + 25) continue;
        const bw = Math.max(30, hw.badge.length * 6.5 + 10);
        if (!room(px - bw / 2 - 4, py - 11, px + bw / 2 + 4, py + 22)) continue;
        g.beginPath(); g.roundRect(px - bw / 2, py - 8, bw, 16, 4); g.fillStyle = hw.badge.startsWith('Е') ? '#2e7d32' : '#1b5fa7'; g.fill(); g.strokeStyle = '#fff6e2'; g.lineWidth = 1.6; g.stroke();
        word(hw.badge, px, py, 9.5, { ink: '#fff', halo: 'rgba(0,0,0,0)', force: true });
        word(lbl, px, py + 14, 9.5, { ink: '#4a3d2a', weight: 700, halo: 'rgba(255,250,236,.9)', force: true });
      }
    }
    if (!only && s > 1.9) for (const p of this.mappedPlaces) pin(p, SIGN[p.kind] || CAT[p.cat][2], s > 3.5 ? 26 : 22, { label: 4.2 });
    if (!only && s > 3) for (const p of this.plots) if (/free|sale|mine/.test(p.status)) pin(p, 'home', 20);
    if (s > 1) for (const r of this.streets) if (r.w >= 7.9 || s > 2.4) word(localizeKharkiv(null, r.name), X(r.x), Y(r.z), s > 4 ? 13 : 11.5, { a: r.a, ink: '#4f4a44', weight: 600 });
    if (s > 1.4 && !only) for (const p of this.parks) word(localizeKharkiv(p.id, p.name), X(p.x), Y(p.z), 12, { ink: '#2f5a1c' });
    if (s > 4.5) { const q = Math.max(W, H) / 2 / s + 12; for (const e of this.P.w.buildings || []) if (e.address && Math.abs(e.x - this.v.x) < q && Math.abs(e.z - this.v.z) < q) { const n = e.address.split(', ').pop(); if (/^\d/.test(n)) word(n, X(e.x), Y(e.z), 11.5, { ink: '#3a2112', weight: 700 }); } }
    for (const e of ui.ents()) { if (e.self || !(e.kind === 'player' || (e.kind === 'npc' && s > 2 && !only))) continue; const px = X(e.x), py = Y(e.z); if (px < -9 || py < -9 || px > W + 9 || py > H + 9) continue; MK[e.kind](g, px, py); hits.push([px, py, 14, { ent: e, name: e.name, x: e.x, z: e.z }]); if (e.kind === 'player' ? s > 1.5 || only === 'people' : s > 9) word(e.name, px, py - 15, 12); }
    for (const e of ui.events.values()) if (e.x != null) { MK.event(g, X(e.x), Y(e.z)); hits.push([X(e.x), Y(e.z), 17, { name: e.title, text: e.place || '', x: e.x, z: e.z }]); }
    const cab = this._taxi(); if (cab) { // the own car always, the others with the transport
      const S = cab.state; if (S?.meet && S.state !== 'ride') { const px = X(S.meet[0]), py = Y(S.meet[1]); g.beginPath(); g.arc(px, py, 9, 0, 7); g.fillStyle = 'rgba(255,197,61,.45)'; g.fill(); g.strokeStyle = '#3a2112'; g.lineWidth = 2; g.stroke(); }
      for (const q of cab.cars?.() || []) { if (!q.mine && only !== 'ride') continue; const px = X(q.x), py = Y(q.z), n = q.mine ? 30 : 20; if (!(px > -n && py > -n && px < W + n && py < H + n)) continue; const c = sign('it-taxi', '#3a2112', n, redraw); if (c) g.drawImage(c, px - n / 2, py - n / 2, n, n); }
    }
    if (job) { const c = sign('briefcase', '#c9472f', 30, redraw); if (c) g.drawImage(c, X(job.x) - 15, Y(job.z) - 15, 30, 30); hits.push([X(job.x), Y(job.z), 18, { name: job.title, text: ml('Ваша зміна', 'Ваша смена', 'Your shift'), x: job.x, z: job.z }]); }
    if (hb) { MK.home(g, X(hb.x), Y(hb.z)); hits.push([X(hb.x), Y(hb.z), 17, { name: ml('Мій дім', 'Мой дом', 'My home'), text: hb.address || '', x: hb.x, z: hb.z, house: hb.id }]); }
    for (const q of T) { MK.target(g, X(q.x), Y(q.z)); hits.push([X(q.x), Y(q.z) - 16, 18, { name: q.text || q.label, text: q.label || ml('Завдання', 'Задание', 'Task'), x: q.x, z: q.z }]); }
    if (this.flag) { const px = X(this.flag.x), py = Y(this.flag.z); g.lineCap = 'round'; g.beginPath(); g.moveTo(px, py); g.lineTo(px, py - 30); g.strokeStyle = '#fff'; g.lineWidth = 6; g.stroke(); g.strokeStyle = '#3a2112'; g.lineWidth = 3; g.stroke(); g.beginPath(); g.moveTo(px + 1, py - 31); g.lineTo(px + 20, py - 25); g.lineTo(px + 1, py - 17); g.closePath(); g.fillStyle = '#1f8dff'; g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke(); g.fill(); }
    if (me) MK.me(g, X(me.x), Y(me.z), angle(me.rot));
    this._hud(g, s, W, H);
  }
  _hud(g, s, W, H) {
    if (!this.P?.inland || W < 220 || H < 180) return;
    g.save();
    const cx = 28, cy = 28;
    g.beginPath(); g.arc(cx, cy, 16, 0, 7); g.fillStyle = 'rgba(255,250,236,.9)'; g.fill(); g.strokeStyle = '#7a5a3a'; g.lineWidth = 1.6; g.stroke();
    g.beginPath(); g.moveTo(cx, cy - 11); g.lineTo(cx + 4.2, cy + 1); g.lineTo(cx, cy - 1.5); g.lineTo(cx - 4.2, cy + 1); g.closePath(); g.fillStyle = '#c9382b'; g.fill();
    g.beginPath(); g.moveTo(cx, cy + 11); g.lineTo(cx + 4.2, cy - 1); g.lineTo(cx, cy + 1.5); g.lineTo(cx - 4.2, cy - 1); g.closePath(); g.fillStyle = '#7a6a58'; g.fill();
    g.font = `800 8.5px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#3a2112'; g.fillText(ml('Пн', 'С', 'N'), cx, cy - 19.5);
    const tag = ml('м. Харків', 'г. Харьков', 'Kharkiv'), tw = g.measureText(tag).width + 26;
    g.beginPath(); g.roundRect(cx + 22, cy - 11, tw, 22, 11); g.fillStyle = 'rgba(255,250,236,.9)'; g.fill(); g.strokeStyle = '#7a5a3a'; g.lineWidth = 1.4; g.stroke();
    g.font = `800 11px ${FONT}`; g.textAlign = 'left'; g.fillStyle = '#3a2112'; g.fillText(tag, cx + 31, cy + 0.5);
    const steps = [20, 50, 100, 200, 500, 1000], meters = steps.find((m) => m * s >= 52 && m * s <= 135) || (s > 2.5 ? 20 : 1000), pxLen = Math.round(meters * s);
    const sx = 14, sy = H - 14, slbl = meters >= 1000 ? `${meters / 1000} ${ml('км', 'км', 'km')}` : `${meters} ${ml('м', 'м', 'm')}`;
    g.beginPath(); g.roundRect(sx - 6, sy - 22, pxLen + 12, 26, 6); g.fillStyle = 'rgba(255,250,236,.88)'; g.fill(); g.strokeStyle = 'rgba(122,90,58,.45)'; g.lineWidth = 1; g.stroke();
    g.beginPath(); g.moveTo(sx, sy - 5); g.lineTo(sx, sy); g.lineTo(sx + pxLen, sy); g.lineTo(sx + pxLen, sy - 5); g.strokeStyle = '#3a2112'; g.lineWidth = 2; g.stroke();
    g.font = `700 10.5px ${FONT}`; g.textAlign = 'center'; g.fillStyle = '#3a2112'; g.fillText(slbl, sx + pxLen / 2, sy - 11);
    g.restore();
  }

  // ── tapping: a way marker at once, with the card of what stands there ──
  tap(px, py) {
    const hit = (this.hits || []).filter(([x, y, r]) => Math.hypot(x - px, y - py) < r).sort((a, b) => Math.hypot(a[0] - px, a[1] - py) - Math.hypot(b[0] - px, b[1] - py))[0]?.[3], x = this.v.x + (px - this.W / 2) / this.v.s, z = this.v.z + (py - this.H / 2) / this.v.s;
    if (hit?.khRoute) { this.activeRoute = hit; return this.say(hit, { mark: false }); }
    if (this.activeRoute) this.activeRoute = null;
    this.say(hit || { x, z });
  }
  card(p) {
    const ui = this.ui, at = hasMapPosition(p) ? this._at(p.x, p.z, 1) : null, ask = (what, id) => () => ui.send('ask', { what, id });
    if (p.adminDistrict) { const d = p.adminDistrict; return { title: ml(d.name[0], d.name[1], d.name[2]), text: ml(d.sub[0], d.sub[1], d.sub[2]) }; }
    if (p.railStation) { const rs = p.railStation; return { title: ml(rs.name[0], rs.name[1], rs.name[2]), text: ml(rs.sub[0], rs.sub[1], rs.sub[2]) }; }
    if (p.retailSpot) { const sp = p.retailSpot; const hrs = sp.hours === '24/7' ? ml('цілодобово', 'круглосуточно', '24/7') : sp.hours; return { title: ml(sp.name[0], sp.name[1], sp.name[2]), text: `${sp.addr} · ${hrs} · 3D` }; }
    if (p.catalogPlace) return { title: p.name, text: [p.address, catalogueStatus(p), p.game?.address ? `${ml('У грі', 'В игре', 'In game')}: ${p.game.address}` : '', p.approximate && p.mapped ? ml('Положення орієнтовне', 'Положение ориентировочное', 'Approximate position') : ''].filter(Boolean).join(' · '), source: p.source,
      more: p.game?.unit ? [ml('Приміщення', 'Помещение', 'Premises'), () => ui.open('premise', p.game.unit)] : null };
    if (p.metroLine) return { title: ml(p.name, p.nameRu || p.name, p.name), text: `${p.to} · ${p.stationCount} ${ml('станцій', 'станций', 'stations')}`, more: [ml('Станції лінії', 'Станции линии', 'Line stations'), () => this.directory('stations', p.id)] };
    if (p.ent) { const e = p.ent; return { title: e.name, text: e.kind === 'npc' ? ml('Мешканець міста', 'Житель города', 'Citizen') : ml('Гравець', 'Игрок', 'Player'), more: [ml('Докладніше', 'Подробнее', 'Details'), e.kind === 'npc' ? ask('card', e.id) : () => ui.playerCard({ telegramId: e.id.replace('p:', ''), name: e.name, id: e.id })] }; }
    if (p.job) return { title: p.job.title, text: `${p.job.placeName}, ${ml('близько', 'около', 'about')} ${fmt(p.job.shiftPay)} ${ml('за зміну', 'за смену', 'per shift')}` };
    if (p.cat === 'plots') return { title: PLOT[p.status] || ml('Ділянка', 'Участок', 'Plot'), text: p.address || this._plotName(p.id), more: /free|sale|mine/.test(p.status) ? [ml('Переглянути', 'Посмотреть', 'View'), () => ui.prop.open(p.id)] : null };
    if (p.owner != null) return { title: p.name, text: [PLACE[p.kind] !== p.name ? PLACE[p.kind] : '', this._address(p.x, p.z), p.owner === 1 ? ml('справа гравця', 'дело игрока', 'player business') : ''].filter(Boolean).join(', '), more: p.owner === 2 ? [ml('Відкрити справу', 'Открыть дело', 'Open business'), () => ui.open('premise', p.id)] : p.owner === 1 ? [ml('Товари', 'Товары', 'Goods'), () => { ui.biz_.S = null; ui.open('bizshop', p.id); }] : null };
    if (p.svc === 'canteen') { const M = this.ui.life.s?.meals; return { title: p.name, text: [p.text, M ? (M.today ? ml('сьогодні ви вже обідали', 'сегодня вы уже обедали', 'already ate today') : M.left <= 0 ? ml('нагодують знову після зміни', 'накормят снова после смены', 'available after shift') : `${ml('залишилося обідів', 'осталось обедов', 'meals left')}: ${M.left}`) : ''].filter(Boolean).join(', ') }; }
    if (p.khRoute) { const k = p.kind === 'tram' ? ml('Трамвай', 'Трамвай', 'Tram') : p.kind === 'trolley' ? ml('Тролейбус', 'Троллейбус', 'Trolleybus') : p.kind === 'marshrutka' ? ml('Маршрутка', 'Маршрутка', 'Marshrutka') : ml('Автобус', 'Автобус', 'Bus'); const note = p.sim3d ? ml('3D-маршрут у місті', '3D-маршрут в городе', 'Live 3D route') : p.p ? ml('3D-транспорт на мапі', '3D-транспорт на карте', '3D route on map') : ml('у довіднику', 'в справочнике', 'directory entry'); return { title: `${k} №${p.n}`, text: `${p.to} · ${note}` }; }
    if (p.khMetro) return { title: ml(p.name, p.nameRu || p.name, p.name), text: [ml(p.lineName, p.lineNameRu || p.lineName, p.lineName), p.transfer ? `${ml('пересадка', 'пересадка', 'transfer')}: ${p.transfer}` : '', p.sim3d ? ml('3D-станція з поїздом', '3D-станция с поездом', '3D station with train') : p.inWorld ? ml('3D-павільйон метро', '3D-павильон метро', '3D metro pavilion') : ml('поза межами 3D-зони', 'вне 3D-зоны', 'outer Kharkiv')].filter(Boolean).join(' · ') };
    if (p.metro || p.cat === 'ride') { const hub = p.metro && KHARKIV_METRO_HUBS[p.id]; return { title: localizeKharkiv(p.id, p.name, undefined, p), text: hub ? `${ml('Пересадочний вузол', 'Пересадочный узел', 'Transfer hub')}: ${ml(hub.pair[0], hub.pair[1], hub.pair[2])}` : p.metro ? ml('Метро (3D-станція)', 'Метро (3D-станция)', 'Metro (3D station)') : p.tram ? ml('Зупинка трамвая', 'Остановка трамвая', 'Tram stop') : ml('Зупинка', 'Остановка', 'Stop') }; }
    if (p.name) return { title: localizeKharkiv(p.id, p.name, undefined, p), text: p.text ?? (p.cat === 'sight' ? this._address(p.x, p.z) : ''), more: p.house ? [ml('Докладніше', 'Подробнее', 'Details'), ask('house', p.house)] : null };
    if (at) { const b = ui.houseOf(at.id) || at, o = (b.owners || []).map((k) => k.name || k).filter((k) => typeof k === 'string').join(', '), known = ui.list.some((q) => q.id === at.id); return { title: at.kind === 'landmark' ? localizeKharkiv(at.id, at.name) : localizeKharkiv(null, b.address || b.name), text: at.kind === 'landmark' ? '' : o ? `${ml('Мешкає', 'Живёт', 'Lives here')}: ${o}` : /^b_/.test(at.id) ? ml('Багатоквартирний будинок', 'Многоквартирный дом', 'Apartment building') : ml('Будинок', 'Дом', 'House'), more: known ? [ml('Докладніше', 'Подробнее', 'Details'), ask('house', at.id)] : null }; }
    let st = null, bd = 26; for (const r of this.streets) { const d = Math.hypot(r.x - p.x, r.z - p.z); if (d < bd + 40 && d < (st ? st[0] : 70)) st = [d, r.name]; } return { title: ml('Мітка на мапі', 'Метка на карте', 'Map pin'), text: st ? localizeKharkiv(null, st[1]) : '' };
  }
  _plotName(id) { return (this.P.w.plots || []).find((q) => q.building === id)?.address || ''; }
  /** Puts the flag and the way marker of the game on the place. */
  say(p, { mark = true } = {}) {
    if (!this.P) return; this.sel = p;
    const mapped = hasMapPosition(p), navigable = mapped && !p.khRoute && (!p.khMetro || p.inWorld);
    const ui = this.ui, v = ui.view(), c = this.card(p), rides = mapped ? this._next(p) : null;
    const d = mapped && v ? distText(Math.hypot(p.x - v.x, p.z - v.z)) : '';
    const go = { x: p.x, z: p.z, label: c.title }, T = navigable ? this._taxi() : null;
    const taxi = T?.to && !T.state && (!v || Math.hypot(p.x - v.x, p.z - v.z) > 60) ? T : null;
    const set = () => { this.flag = { x: p.x, z: p.z }; ui.way(go); };
    const marked = mark && navigable; if (marked) set();
    const isSurfaceRide = (p.cat === 'ride' && !p.metro) || (p.khRoute && (p.kind === 'tram' || p.kind === 'trolley'));
    const isTrolley = p.kind === 'trolley' || /троллейб|тролейб/i.test(p.name || c.title || '');
    const rideThumb = isSurfaceRide
      ? h('img.map__ride-ic', { src: isTrolley ? '/assets/ui/transport/trolley_pts12.webp' : '/assets/ui/transport/tram_tatra.webp', alt: '', 'aria-hidden': 'true' })
      : null;
    clear(this.tip, h('div.map__tip',
      rideThumb
        ? h('div.map__who.map__who--ic', rideThumb, h('div', h('h4', c.title), h('p', [c.text, d].filter(Boolean).join(', '))))
        : h('div.map__who', h('h4', c.title), h('p', [c.text, d].filter(Boolean).join(', '))),
      h('button.x', { 'aria-label': ml('Закрити', 'Закрыть', 'Close'), click: () => marked ? this.clear() : clear(this.tip) }, icon('close')), rides?.length ? h('div.map__rides', rides) : null,
      h('div.map__do', { cls: taxi && c.more ? 'map__do--3' : '' },
        c.more ? btn(c.more[0], c.more[1], { kind: 'quiet', cls: 'btn--sm' }) : null,
        c.source ? h('a.btn.btn--quiet.btn--sm', { href: c.source, target: '_blank', rel: 'noopener noreferrer' }, ml('Джерело', 'Источник', 'Source')) : null,
        taxi ? btn(ml('Таксі', 'Такси', 'Taxi'), () => { ui.win.close(); taxi.to(p.x, p.z, go.label); }, { kind: 'quiet', cls: 'btn--sm', ic: 'it-taxi' }) : null,
        navigable ? btn(ml('Йти', 'Идти', 'Go'), () => { set(); ui.win.close(); }, { cls: 'btn--sm', ic: 'pin' }) : null)));
    if (mapped) this._clearOf(p); this.draw();
  }
  /** The card must not lie on the place it speaks of. */
  _clearOf(p) {
    if (!this.cv || !this.v || this.goal) return; const t = this.tip.firstChild, r = t?.getBoundingClientRect(), b = this.cv.getBoundingClientRect(); if (!r?.width) return;
    const px = b.left + (p.x - this.v.x) * this.v.s + this.W / 2, py = b.top + (p.z - this.v.z) * this.v.s + this.H / 2, over = py + 16 - r.top; if (over > 0 && px > r.left - 14 && px < r.right + 14) this.goal = { s: this.v.s, x: this.v.x, z: this.v.z + over / this.v.s };
  }
  clear() { clear(this.tip); this.activeRoute = null; if (this.flag) { this.flag = null; this.ui.unguide(); } this.draw(); }

  // ── what to show ──
  _count(id) { return id === 'plots' ? this.plots.filter((p) => p.status === 'free' || p.status === 'sale').length : id === 'free' ? this.places.filter((p) => p.owner === 2).length : id === 'sight' ? this.sights.length : id === 'canteen' || id === 'water' ? this._svc(id).length : this.mappedPlaces.filter((p) => p.cat === id).length; }
  _chips() {
    if (!this.cv || !this.P) return; const y = this.bar.scrollLeft, S = KHARKIV_TRANSIT.summary;
    const sub = this.only === 'ride' ? [
      ['all', ml('Усі', 'Все', 'All'), null],
      ['metro', ml('Метро', 'Метро', 'Metro'), S?.metroLines || 3],
      ['tram', ml('Трамваї', 'Трамваи', 'Trams'), S?.trams || 13],
      ['trolley', ml('Тролейбуси', 'Троллейбусы', 'Trolleys'), S?.trolleys || 30],
      ['bus', ml('Автобуси', 'Автобусы', 'Buses'), S?.buses || 54],
      ['marshrutka', ml('Маршрутки', 'Маршрутки', 'Marshrutkas'), S?.marshrutkas || 14],
    ].map(([m, label, n]) => h('button', { cls: this.rideMode === m ? 'on' : '', 'aria-pressed': String(this.rideMode === m), click: () => { this.rideMode = this.rideMode === m && m !== 'all' ? 'all' : m; this.activeRoute = null; this._chips(); this.draw(); } }, label, n ? h('i', n) : null)) : [];
    const items = [];
    if (this.adminZones?.length) {
      items.push(h('button', { cls: this.showDistricts ? 'on' : '', 'aria-pressed': String(this.showDistricts), click: () => { this.showDistricts = !this.showDistricts; this._chips(); this.draw(); } }, icon('map'), ml('Райони', 'Районы', 'Districts'), h('i', this.adminZones.length)));
    }
    for (const [id, tx, ic] of CATS) {
      const n = ['ride', 'work', 'people'].includes(id) ? null : this._count(id); if (n === 0) continue;
      items.push(h('button', { cls: this.only === id ? 'on' : '', 'aria-pressed': String(this.only === id), click: () => this.pick(this.only === id ? null : id) }, icon(ic), catLabel(id, tx), n ? h('i', n) : null));
      if (id === 'ride' && sub.length) items.push(...sub);
    }
    clear(this.bar, items); this.bar.scrollLeft = y;
  }
  /** One kind alone on the map, with the nearest of them in the card. */
  pick(id, again) {
    if (!this.v) return;
    this.only = id; if (id !== 'ride') { this.rideMode = 'all'; this.activeRoute = null; } this._chips(); this.bar.querySelector('.on')?.scrollIntoView({ inline: 'center', block: 'nearest' }); if (id === 'work' && !again) this.ui.life.ask(true); if (!this.flag) clear(this.tip); if (!id) return this.draw();
    const v = this.ui.view(), L = id === 'plots' ? this.plots.filter((p) => p.status === 'free') : id === 'free' ? this.places.filter((p) => p.owner === 2).map((p) => ({ ...p, cat: 'free' })) : id === 'sight' ? this.sights : id === 'canteen' || id === 'water' ? this._svc(id) : id === 'ride' ? this.ride : id === 'work' ? (this.ui.life.jobs || []).map((j) => ({ ...j, name: j.title, job: j })) : this.mappedPlaces.filter((p) => p.cat === id); let best = null, bd = 1e9; if (v) for (const p of L) { const d = Math.hypot(p.x - v.x, p.z - v.z); if (d < bd) { bd = d; best = p; } }
    if (best) { this.say(best, { mark: false }); const dx = (best.x - this.v.x) * this.v.s, dz = (best.z - this.v.z) * this.v.s; if (dx < 30 - this.W / 2 || dx > this.W / 2 - 76 || dz < 40 - this.H / 2 || dz > this.H / 2 - 150) this.goal = { s: clamp((Math.min(this.W, this.H) * 0.55) / Math.max(bd, 30), this.min, Math.max(this.v.s, 3)), x: (best.x + v.x) / 2, z: (best.z + v.z) / 2 }; if (this.goal) this.goal.z += 50 / this.goal.s; } this.draw();
  }

  // ── finding a place or an address ──
  _search() {
    if (!this.find.hidden) return this._hideFind(); const out = h('div.map__hits.scroll', { role: 'listbox' });
    const inp = h('input', { type: 'search', placeholder: t('map.search'), 'aria-label': t('map.search'), autocomplete: 'off', on: { input: () => this._found(inp.value, out), keydown: (e) => { if (e.key === 'Escape') { e.stopPropagation(); this._hideFind(); return; } if (e.key === 'Enter') out.querySelector('button')?.click(); e.stopPropagation(); } } });
    this._again = () => this._found(inp.value, out); this._type = (t) => { inp.value = t; this._again(); }; if (!this.ui.life.jobs) this.ui.life.ask(true);
    clear(this.find, h('div.find', inp), out); this.find.hidden = false; clear(this.tip); inp.focus(); this._found('', out);
  }
  _hideFind() { if (this.find && !this.find.hidden) { this.find.hidden = true; document.activeElement?.blur?.(); } }
  get index() {
    const lang = getLang(); if (this._index && this._indexLang === lang) return this._index; this._indexLang = lang;
    const O = [], put = (p, t, sub, ic, rank, w = '', extra = '') => O.push({ p, t, sub, ic, rank, k: plain(`${t} ${sub} ${extra}`), w: plain(WORDS[w]).split(' ') }), hb = this.ui.houseOf(this.ui.homeId);
    for (const p of this.svc || []) put(p, p.svc === 'canteen' ? ml('Безкоштовна їдальня', 'Бесплатная столовая', 'Free canteen') : p.name, p.text, { canteen: 'it-soup', water: 'thirst' }[p.svc] || 'home', -6, p.svc); if (hb) put({ x: hb.x, z: hb.z, name: ml('Мій дім', 'Мой дом', 'My home'), text: hb.address || '', house: hb.id }, ml('Мій дім', 'Мой дом', 'My home'), hb.address || '', 'goldhome', -6, 'home');
    for (const p of this.sights) put(p, localizeKharkiv(p.id, p.name, lang, p), '', 'star', 0, '', p.name); for (const p of this.ride.filter((p) => !p.metro || !this.catalogue?.stations.length)) put(p, localizeKharkiv(p.id, p.name, lang, p), p.metro ? '' : ml('Зупинка', 'Остановка', 'Stop'), p.metro ? 'map' : 'it-tram', p.metro ? 0 : 3, p.metro ? 'metro' : p.tram || /трамва/i.test(p.name) ? 'tram' : '', p.name); for (const p of this.parks) put(p, localizeKharkiv(p.id, p.name, lang, p), '', 'leaf', 1, '', p.name);
    if (this.khTransit) {
      for (const st of this.khTransit.allMetro) put(st, ml(st.name, st.nameRu || st.name, st.name), `${ml('Метро', 'Метро', 'Metro')} · ${ml(st.lineName, st.lineNameRu || st.lineName, st.lineName)}`, 'map', 0.4, 'metro', `${st.name} ${st.nameRu || ''} ${st.transfer || ''}`);
      for (const r of this.catalogue.routes) {
        const k = r.kind === 'metro' ? ml('Метро', 'Метро', 'Metro') : r.kind === 'tram' ? ml('Трамвай', 'Трамвай', 'Tram') : r.kind === 'trolley' ? ml('Тролейбус', 'Троллейбус', 'Trolleybus') : r.kind === 'marshrutka' ? ml('Маршрутка', 'Маршрутка', 'Marshrutka') : ml('Автобус', 'Автобус', 'Bus');
        put(r, `${k} №${r.n}`, r.to, r.kind === 'trolley' ? 'it-trolley' : 'it-tram', r.sim3d ? 0.6 : 1.4, r.kind, `${r.n} ${r.name} ${r.to}`);
      }
    }
    for (const z of this.adminZones || []) put({ adminDistrict: z, x: z.x, z: z.z }, ml(z.name[0], z.name[1], z.name[2]), ml(z.sub[0], z.sub[1], z.sub[2]), 'map', 0.8, '', `${z.name.join(' ')} ${z.sub.join(' ')}`);
    if (this.P?.inland) for (const rs of KHARKIV_RAIL_STATIONS) put({ railStation: rs, x: rs.x, z: rs.z }, ml(rs.name[0], rs.name[1], rs.name[2]), ml(rs.sub[0], rs.sub[1], rs.sub[2]), 'it-tram', 0.5, 'tram', `вокзал залізниця жд поїзд поезд railway ${rs.name.join(' ')} ${rs.sub.join(' ')}`);
    if (this.P?.inland) for (const sp of KHARKIV_RETAIL_SPOTS) { const ic = sp.brand === 'kulynychi' ? 'it-bread' : sp.brand === 'bufet' ? 'it-coffee' : 'basket'; const wk = sp.brand === 'kulynychi' ? 'bakery' : sp.brand === 'bufet' ? 'cafe' : sp.brand === 'nikolsky' ? 'mall' : 'grocery'; const tags = sp.brand === 'kulynychi' ? 'кулиничі кулиничи пекарня булочна випічка кава круасан' : sp.brand === 'bufet' ? 'буфет піцерія пиццерия піца пицца окрошка' : sp.brand === 'atb' ? 'атб маркет супермаркет продукти магазин atb' : sp.brand === 'nikolsky' ? 'нікольський никольский трц тц nikolsky' : sp.brand === 'rost' ? 'рост супермаркет продукти магазин' : 'клас класс супермаркет продукти магазин'; put({ retailSpot: sp, x: sp.x, z: sp.z }, ml(sp.name[0], sp.name[1], sp.name[2]), `${sp.addr} · ${sp.hours}`, ic, 0.3, wk, `${tags} ${sp.name.join(' ')} ${sp.addr}`); }
    for (const p of this.listedPlaces) put(p, p.name, p.catalogPlace ? p.address : [PLACE[p.kind] !== p.name ? PLACE[p.kind] : '', this._address(p.x, p.z)].filter(Boolean).join(', '), SIGN[p.kind] || CAT[p.cat][2], p.catalogPlace ? 0.2 : 2, p.kind, p.catalogPlace ? catalogueSearchText(p) : '');
    const st = new Set(); for (const r of this.streets) { const sn = localizeKharkiv(null, r.name, lang); if (!st.has(sn)) { st.add(sn); put({ x: r.x, z: r.z, name: sn, text: '' }, sn, ml('Вулиця', 'Улица', 'Street'), 'walk', 0.5, '', r.name); } } for (const d of this.areas) put({ id: d.id, x: d.x, z: d.z, name: d.name, text: ml('Мікрорайон', 'Микрорайон', 'Neighborhood') }, localizeKharkiv(d.id, d.name, lang), ml('Мікрорайон', 'Микрорайон', 'Neighborhood'), 'map', 1, '', d.name);
    const ad = new Set(); for (const b of [...(this.P.w.buildings || []), ...this.ui.list]) if (b.address && !ad.has(b.address)) { ad.add(b.address); const al = localizeKharkiv(null, b.address, lang); put({ x: b.x, z: b.z }, al, '', 'home', 4, '', b.address); } return (this._index = O);
  }
  _found(q, out) {
    const W = plain(q).split(' ').filter(Boolean), v = this.ui.view(), far = (p) => (v && hasMapPosition(p) ? Math.hypot(p.x - v.x, p.z - v.z) : 1e9);
    if (!W.length) return void clear(out, this.catalogue?.places.length ? btn(ml('Довідник міста', 'Справочник города', 'City directory'), () => this.directory(), { kind: 'quiet', ic: 'book' }) : null, h('div.map__ask', Object.entries(ASK_L).map(([k, [uk, ru, en]]) => { const tx = ml(uk, ru, en); return h('button', { click: () => this._type(tx) }, icon({ canteen: 'it-soup', water: 'thirst', clinic: 'health', work: 'briefcase', tram: 'it-tram', grocery: 'basket', post: 'mail', home: 'goldhome' }[k]), tx); })));
    // a service by its everyday name goes first, the nearest of them on top; then names and addresses
    const S = W.map(stem), serve = (o) => o.w[0] && S.some((t) => o.w.some((w) => w.startsWith(t))) && S.every((t) => o.w.some((w) => w.startsWith(t)) || o.k.includes(t));
    const L = []; for (const o of this.index) { if (serve(o)) L.push([-1e6 + o.rank * 120 + far(o.p), o]); else if (W.every((t) => (/^\d+$/.test(t) ? new RegExp(`(^| )${t}( |$)`).test(o.k) : o.k.includes(t)))) L.push([(o.k.startsWith(W[0]) ? 0 : W.some((t) => plain(o.t).split(' ').some((n) => n.startsWith(t))) ? 700 : 1e5) + o.rank * 120 + far(o.p), o]); }
    const is = (k) => S.every((t) => plain(WORDS[k]).split(' ').some((w) => w.startsWith(t))), X = this._taxi();
    if (is('work')) for (const j of this.ui.life.jobs || []) L.push([-2e6 + far(j), { p: { ...j, name: j.title, job: j }, t: j.title, sub: j.placeName, ic: 'briefcase' }]);
    const go = [is('work') ? [ml('Уся робота поруч', 'Вся работа рядом', 'All work nearby'), ml('Показати на мапі', 'Показать на карте', 'Show on map'), 'briefcase', () => this.pick('work')] : null, is('taxi') && X?.open ? [ml('Викликати таксі', 'Вызвать такси', 'Call a taxi'), ml('Приїде до вас', 'Приедет к вам', 'Picks you up'), 'it-taxi', () => { this.ui.win.close(); X.open(); }] : null].filter(Boolean);
    L.sort((a, b) => a[0] - b[0]); out.scrollTop = 0;
    clear(out, go.map(([tx, sub, ic, f]) => h('button', { role: 'option', click: () => { this._hideFind(); f(); } }, icon(ic), h('span.grow', h('b', tx), h('small', sub)))), L.length || go.length ? L.slice(0, 24).map(([, o]) => h('button', { role: 'option', click: () => { this._hideFind(); if (o.p.khRoute || o.p.khMetro || o.p.catalogPlace) { this.selectCatalogue(o.p); } else { this.only = o.p.svc && CAT[o.p.svc] ? o.p.svc : null; this.activeRoute = null; this._chips(); this.fly(o.p.x, o.p.z, 3.4); this.say(o.p); } } }, icon(o.ic), h('span.grow', h('b', o.t), o.sub ? h('small', o.sub) : null), hasMapPosition(o.p) && v ? h('small', distText(far(o.p))) : null)) : h('p', ml('Нічого не знайшлося. Спробуйте коротше: лише вулицю або назву.', 'Ничего не нашлось. Попробуйте короче: только улицу или название.', 'Nothing found. Try a shorter query: just the street or place name.')));
  }
  openReal1to1() {
    const ui = this.ui, rz = ui.realZone;
    if (!rz || !ui.h.onTravel) return;
    const lang = getLang();
    const labelOf = (lm) => lm?.name?.[lang] || lm?.name?.uk || lm?.name?.ru || lm?.id || '';
    const list = (rz.landmarks || []).map((lm) =>
      h('button.row', { style: { width: '100%', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', borderRadius: '12px', background: 'rgba(255,250,238,.78)', boxShadow: '0 0 0 1px rgba(124,78,38,.25)', cursor: 'pointer', color: 'var(--ink)' }, click: () => { ui.win.close(); ui.h.onTravel(lm.id); } },
        h('span', { style: { fontWeight: '700' } }, labelOf(lm)),
        h('small', { style: { color: '#8a5a2c', fontWeight: '800' } }, t('map.real1to1Go')),
      ),
    );
    ui.win.open('real1to1', (w) => {
      w.fill({
        title: t('map.real1to1Title'),
        body: [
          h('p.small.muted', { style: { marginBottom: '10px' } }, t('map.real1to1Sub')),
          h('div', { style: { display: 'grid', gap: '8px', marginBottom: '12px' } }, list),
          btn(t('map.real1to1Back'), () => { ui.win.close(); ui.h.onTravel('city'); }, { kind: 'quiet', ic: 'home' }),
        ],
      });
    });
  }
}
