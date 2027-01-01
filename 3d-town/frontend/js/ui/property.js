/**
 * Homes for sale, my property, money and the bank. Messages: heads of backend/sim/estate.py, city.py, bank.py.
 * The server checks every deal; this file shows what it sent and never moves a coin itself.
 */
import { h, icon, btn, coins, bar, clear, plural, fmt, store, seg } from './dom.js';
import { townNo } from './data.js';
import { houseArt } from './map.js';
import { goodsPic } from './goods-art.js';

const KIND = { house: ['Дом', 'home'], flat: ['Квартира', 'door'], plot: ['Участок', 'pin'] };
const WAIT = { wait: ['Ждёт губернатора', 'clock'], approved: ['Одобрено', 'check'], done: ['Одобрено', 'check'], rejected: ['Отказ, монеты вернулись', 'close'], cancelled: ['Отменено', 'back'], expired: ['Срок вышел, монеты вернулись', 'back'] };
export const opId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);
export const money = (n) => `${fmt(n)} ${plural(Math.abs(n), 'монета', 'монеты', 'монет')}`;
export const day = (t) => (t ? new Date(t * 1000).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }) : '');
export const quiet = (e) => { if (e.key !== 'Escape') e.stopPropagation(); };
export const empty = (ic, title, text, ...more) => h('div.empty', icon(ic), h('h3', title), h('p', text), more);
const pct = (v) => `${String(Math.round(v * 1000) / 10).replace('.', ',')} %`;
const size = (x) => [x.m2 ? `${fmt(x.m2)} м²` : null, x.rooms ? `${x.rooms} ${plural(x.rooms, 'комната', 'комнаты', 'комнат')}` : null].filter(Boolean).join(', ');
const digits = (e) => { const v = e.value.replace(/\D/g, '').slice(0, 7); if (v !== e.value) e.value = v; return Number(v) || 0; };
export const numField = (label, value, onInput) => { const e = h('input.fld', { type: 'text', inputmode: 'numeric', autocomplete: 'off', value: value ? String(value) : '', 'aria-label': label, on: { keydown: quiet, input: () => onInput(digits(e)) } }); return e; };
const select = (label, options, value, pick) => h('select.fld.pickone', { 'aria-label': label, on: { change: (e) => pick(e.target.value || null), keydown: quiet } }, options.map(([v, t]) => h('option', { value: v ?? '', ...(String(v ?? '') === String(value ?? '') ? { selected: true } : {}) }, t)));
/** A question inside of the window: nothing is paid by one careless tap. */
export const sure = (title, text, yes, onYes, onNo) => h('div.sure', { role: 'alertdialog', 'aria-label': title }, h('h3', title), h('p', text), h('div.row', btn('Не сейчас', onNo, { kind: 'quiet' }), btn(yes, onYes, { ic: 'check' })));

export class Property {
  constructor(ui) { this.ui = ui; this.f = { kind: null, district: null, max: null }; this.items = []; this.total = 0; this.page = 0; this.wait = 0; this.loaded = false; this.mine = null; this.cards = new Map(); this.apps = null; this.permits = []; this.sites = new Map(); this.bank = null; this.page_ = null; }
  // ── messages ──
  estate(m) {
    this.mine = m.mine || []; this.bill = m.bill || null; this.dealTax = m.dealTax ?? 0; this.storage = m.storage || []; if (m.districts) this.districts = m.districts;
    if (this.wait && m.page === this.wait - 1) { this.items = m.page ? this.items.concat(m.items || []) : m.items || []; this.total = m.total || 0; this.page = m.page; this.wait = 0; this.loaded = true; }
    else if (this.ui.win.name === 'estate') this.list();      // the answer to a deal comes without my filter: ask again with it
    this._soft();
  }
  card(m) { this.cards.set(m.id, m); if (this.wishId === `estate:${m.id}`) { this.wishId = null; this._keep({ id: `estate:${m.id}`, name: m.address || title(m), price: m.price }); } else if (this.wish?.id === `estate:${m.id}` && this.wish.price !== m.price) this._keep({ ...this.wish, price: m.price }); if (this.want === m.id) { this.want = null; if (this.ui.win.name !== 'lot') return this.open(m.id, true); } this._soft(); }
  sign(m) { const x = this.items.find((i) => i.id === m.id); if (m.sign && x) Object.assign(x, { price: m.sign.price, status: m.sign.status }); else if (!m.sign && x) { this.items.splice(this.items.indexOf(x), 1); this.total--; } const open = this.ui.win.name === 'lot' && this.lot === m.id; this.cards.delete(m.id); if (open) this.ui.send('estate', { cmd: 'card', id: m.id }); if (open || !m.sign || !this.mine || this.waiting.length || this.mine?.some((q) => q.id === m.id)) this._mine(); this._soft(); }
  city(m) { if (m.type === 'city_my') this.apps = m.apps || []; if (m.report) this.report = m.report; if (m.report?.districts) this.districts = m.report.districts; this._soft(); }
  /** S→C application: what the town hall says to my building requests (the newest first) */
  permit(m) {
    if (m.list) { this.permits = m.list; for (const b of m.buildings || []) this.sites.set(b.id, b); }
    else if (m.id != null) { const i = this.permits.findIndex((a) => a.id === m.id); if (i < 0) this.permits.unshift(m); else this.permits[i] = { ...this.permits[i], ...m }; if (m.changed) this._mine(); }
    this._soft();
  }
  /** S→C building_state: a plot becomes a building site and then a house */
  site(m) { const was = this.sites.get(m.id)?.state; this.sites.set(m.id, m); const x = was !== m.state && this.mine?.find((q) => q.building === m.id);
    if (x) { clearTimeout(this._st); this._st = setTimeout(() => { this.cards.delete(x.id); this._mine(); if (this.ui.win.name === 'lot' && this.lot === x.id) this.ui.send('estate', { cmd: 'card', id: x.id }); }, 900); } /* the town writes the papers a moment after the builders leave */ if (this.ui.win.name === 'lot') this._soft(); }
  /** My property and my requests anew; the market keeps its page. */
  _mine() { this.ui.send('estate', { cmd: 'list' }); this.ui.send('city', { cmd: 'my' }); }
  /** Where the way from a bought plot to an own house has got to. */
  plan(x) {
    const s = this.sites.get(x.building), a = this.permits.find((q) => q.buildingId === x.building && q.kind === 'build');
    if (s?.state === 'construction') return { at: 2, site: s, text: s.label ? `Идёт стройка: ${s.label.toLowerCase()}` : 'Идёт стройка' };
    if (x.kind !== 'plot' || s?.state === 'built' && a?.status === 'done') return a ? { at: 4, text: x.lived ? 'Дом построен, вы живёте здесь' : 'Дом построен' } : null;
    if (a?.status === 'pending') return { at: 1, wait: true, text: 'Губернатор рассматривает проект дома' };
    return { at: 1, choose: true, text: 'Участок ваш. Теперь выберите проект дома', no: a?.status === 'rejected' ? `Прошлый проект отклонён${a.comment ? `: ${a.comment}` : ', монеты вернулись'}.` : '' };
  }
  bankMsg(m) { this.bank = m; this._soft(); }
  moneyPage(m) { this.page_ = m; this._soft(); }
  /** New data never takes a field away from somebody who is typing. */
  _soft() { const w = this.ui.win.cur; if (!w || !['estate', 'lot', 'money', 'me', 'house', 'wish'].includes(w.name)) return; const a = document.activeElement; if (w.body?.contains(a) && /^(INPUT|SELECT)$/.test(a.tagName)) { w.late = true; a.addEventListener('blur', () => { if (w.late) { w.late = false; setTimeout(() => this.ui.win.refresh(w.name), 150); } }, { once: true }); return; } this.ui.win.refresh(w.name); }

  // ── asking ──
  list(page = 0) { this.wait = page + 1; const f = this.f; this.ui.send('estate', { cmd: 'list', page, ...(f.kind ? { kind: f.kind } : {}), ...(f.district ? { district: f.district } : {}), ...(f.max ? { max: Number(f.max) } : {}) }); }
  refresh() { this.ui.life.ask(); if (Date.now() - (this.asked || 0) < 3000) return; this.asked = Date.now(); this.ui.send('money', { cmd: 'mine' }); this.ui.send('city', { cmd: 'my' }); this.ui.send('city', { cmd: 'report' }); this.ui.send('bank', { cmd: 'state' }); if (!this.mine) this.list(); }
  open(id, known) { this.lot = id; if (!known) this.ui.send('estate', { cmd: 'card', id }); this.ui.open('lot', id); }
  /** From the house window: only a home that may really be sold has a card here. */
  peek(id) { if (!this.cards.has(id)) { this.cards.set(id, null); this.ui.send('estate', { cmd: 'card', id }); } return this.cards.get(id); }
  get waiting() { return (this.apps || []).filter((a) => a.status === 'wait'); }

  // ── wish: what I save for ──
  get _key() { return `wish.${townNo({ no: this.ui.self.no, id: this.ui.selfId }) || 0}`; }
  get wish() { return this.w === undefined ? (this.w = store.get(this._key, null)) : this.w; }
  _keep(x) { this.w = x; store.set(this._key, x); }
  /** The server knows the wish by id only (any phone shows the same one): find its name and price. */
  wishFrom(id, x) { if (!id) return this._keep(null); if (x) return this._keep(x); if (id.startsWith('estate:') && (this.wish?.id !== id || !this.fresh)) { this.fresh = true; this.wishId = id; this.ui.send('estate', { cmd: 'card', id: id.slice(7) }); } }
  setWish(x) { this._keep(x); this.ui.send('goods', { cmd: 'wish', id: x ? x.id : null }); this.ui.toast(x ? `Коплю: ${x.name}` : 'Больше не копим на это', 'success'); this.ui.win.refresh(); }
  wishEl() {
    const x = this.wish; if (!x?.price) return null; const have = Math.max(0, this.ui.money || 0), left = x.price - have;
    return h('button.wish', { click: () => (x.id.startsWith('estate:') ? this.open(x.id.slice(7)) : this.ui.open('goods', x.id.split(':')[0])) }, x.id.startsWith('estate:') ? icon('star3') : goodsPic(x.id, x.name), h('span.grow', h('b', `Коплю: ${x.name}`), bar(have / x.price, '#e0962a', 'wish__bar'), h('small', left > 0 ? `Есть ${fmt(have)} из ${fmt(x.price)}, осталось ${fmt(left)}` : 'Хватает, можно покупать')), icon('chevron'));
  }
  wishBtn(id, name, price) { const on = this.wish?.id === id; return btn(on ? 'Больше не коплю' : 'Коплю на это', () => this.setWish(on ? null : { id, name, price }), { kind: 'quiet', ic: 'star' }); }
}

const title = (x) => `${(KIND[x.kind] || KIND.house)[0]}${x.address ? `, ${x.address}` : ''}`;

// ── the market and my property ─────────────────────────────────────────────
function estate(ui, w, tab) {
  const P = ui.prop; w.tab ||= tab || 'sale'; if (!w.asked) { w.asked = true; P.list(); if (!P.districts) ui.send('city', { cmd: 'report' }); if (!P.apps) ui.send('city', { cmd: 'my' }); }
  w.fill({ title: 'Жильё', extra: coins(ui.money, 'coins--own'), tabs: [['sale', 'Продаётся', 'home'], ['mine', 'Моё', 'goldhome', P.mine?.length || null]], body: w.tab === 'mine' ? mine(ui, P) : sale(ui, w, P) });
}
/** Picture of a home: its own house, a block with one lit flat, or a measured plot. */
const LAND = { winter: ['#eef5fb', '#d5e2ec', '#dfeaf2'], autumn: ['#c2b04f', '#a89742', '#e08a3c'], spring: ['#9ccb6c', '#80b155', '#f3a9c4'], summer: ['#8fbe62', '#76a64e', '#5f9b46'] };
const svg = (inner) => { const e = document.createElement('div'); e.style.display = 'contents'; e.innerHTML = `<svg viewBox="0 0 400 128" preserveAspectRatio="xMidYMax slice" aria-hidden="true">${inner}</svg>`; return e; };
function flatArt(x, season) {
  const [g, g2, leaf] = LAND[season] || LAND.summer, n = [...String(x.id)].reduce((s, c) => (s * 31 + c.charCodeAt(0)) >>> 0, 7), lit = n % 21; let w = '';
  for (let r = 0; r < 3; r++) for (let c = 0; c < 7; c++) { const i = r * 7 + c, on = i === lit, X = 101 + c * 29, Y = 27 + r * 27; w += `<rect x="${X}" y="${Y}" width="18" height="17" rx="1.500" fill="${on ? '#ffd34d' : (i * 7 + n) % 5 ? '#7fa6bd' : '#a9c8d8'}"${on ? ' stroke="#c9472f" stroke-width="3"' : ' stroke="#fff6e2" stroke-width="2"'}/><path d="M${X + 9} ${Y}v17" stroke="#fff6e2" stroke-width="1.600"/>`; }
  return svg(`<path d="M-600 112h1600v30H-600z" fill="${g}"/><rect x="86" y="14" width="228" height="102" fill="#d9b48a"/><path d="M86 14h228v7H86z" fill="#9a6a45"/><path d="M86 48h228M86 75h228" stroke="#c39a6e" stroke-width="2"/><rect x="82" y="9" width="236" height="7" rx="2" fill="#7a4e30"/>${w}<path d="M188 116V97h24v19z" fill="#6b3a1c"/><path d="M182 97h36l-4-6h-28z" fill="#c9472f"/><path d="M-600 116h1600v20H-600z" fill="${g2}"/><path d="M52 116V90M348 116V88" stroke="#6b4a30" stroke-width="6"/><circle cx="52" cy="80" r="19" fill="${leaf}"/><circle cx="348" cy="77" r="22" fill="${leaf}"/>`);
}
function plotArt(season) {
  const [g, g2, leaf] = LAND[season] || LAND.summer, peg = (x, y) => `<path d="M${x} ${y}v-19" stroke="#8a5a34" stroke-width="5" stroke-linecap="round"/><path d="M${x} ${y - 18}h9l-3 4 3 4h-9z" fill="#c9472f"/>`;
  return svg(`<path d="M-600 74Q0 52 200 70t800-6v80H-600z" fill="${g2}"/><path d="M-600 88h1600v50H-600z" fill="${g}"/><path d="M128 84h144l44 36H84z" fill="${season === 'winter' ? '#fff' : '#d9bd84'}" stroke="#fff6e2" stroke-width="2.500" stroke-dasharray="7 5"/>${peg(128, 85)}${peg(272, 85)}${peg(84, 121)}${peg(316, 121)}<path d="M200 112V78" stroke="#8a5a34" stroke-width="5"/><rect x="172" y="60" width="56" height="25" rx="3" fill="#fff3d6" stroke="#8a5a34" stroke-width="3"/><path d="M187 74l13-9 13 9M191 72v8h18v-8" fill="none" stroke="#c9472f" stroke-width="3" stroke-linejoin="round"/><path d="M42 92V68M360 90V62" stroke="#6b4a30" stroke-width="6"/><circle cx="42" cy="56" r="18" fill="${leaf}"/><circle cx="360" cy="50" r="21" fill="${leaf}"/>`);
}
const artOf = (ui, x, own) => { const b = ui.building(x.building); return x.kind === 'flat' ? flatArt(x, ui.season) : x.kind === 'plot' ? plotArt(ui.season) : houseArt(b || { style: {} }, ui.season, own); };
const chip = (ic, t) => (t ? h('span.tagc', ic ? icon(ic) : null, t) : null);

function sale(ui, w, P) {
  const f = P.f, set = (k) => (v) => { f[k] = v; w.body.scrollTop = 0; P.list(); }, steps = [10000, 20000, 40000, 80000], pocket = Math.floor(ui.money || 0);
  if (!w.filter || w.dn !== (P.districts || []).length) {
    w.dn = (P.districts || []).length;
    w.filter = h('div', seg([['', 'Всё'], ['house', 'Дома'], ['flat', 'Квартиры'], ['plot', 'Участки']], f.kind || '', (v) => set('kind')(v || null), 'Что ищем'), h('div.filter',
      w.dn ? select('Район', [[null, 'Все районы'], ...P.districts.map((d) => [d.id, d.name])], f.district, set('district')) : null,
      select('Цена', [[null, 'Любая цена'], ...(pocket >= 5000 ? [[pocket, 'Мне по карману']] : []), ...steps.map((n) => [n, `До ${fmt(n)}`])], f.max, set('max'))));
  }
  const L = P.items;
  return [w.filter, P.wishEl(), !P.loaded ? empty('home', 'Смотрим объявления', 'Секунду.') : L.length ? [h('p.muted.small.told', `${P.total} ${plural(P.total, 'предложение', 'предложения', 'предложений')}, сначала недорогие`), h('div.homes', L.map((x) => h('button.homecard', { click: () => { P.cards.set(x.id, x); P.open(x.id, true); } },
    h('span.homecard__art', { cls: ui.season }, artOf(ui, x), P.wish?.id === `estate:${x.id}` ? icon('star3', 'good__star') : null, h('span.homecard__price', coins(x.price))),
    h('span.homecard__t', h('b', x.address || title(x)), h('small', x.district), h('span.tagcs', chip(null, (KIND[x.kind] || KIND.house)[0]), chip(null, x.m2 ? `${fmt(x.m2)} м²` : null), chip(null, x.rooms ? `${x.rooms} ${plural(x.rooms, 'комната', 'комнаты', 'комнат')}` : null), x.status === 'held' ? h('span.tagc.wait', 'Уже покупают') : x.price <= ui.money ? h('span.tagc.can', icon('check'), 'Хватает') : null))))),
    L.length < P.total ? h('div.row', { style: { marginTop: '12px' } }, btn(P.wait ? 'Загружаем' : 'Показать ещё', () => { P.list(P.page + 1); w.render(w, w.arg); }, { kind: 'quiet', disabled: Boolean(P.wait) })) : null]
    : empty('home', 'Ничего не нашлось', 'Попробуйте другой район или цену.')];
}
function mine(ui, P) {
  if (!P.mine) return empty('home', 'Достаём бумаги', 'Секунду.');
  const b = P.bill, hb = ui.houseOf(ui.homeId), wait = P.waiting.filter((a) => a.kind === 'property');
  return [P.wishEl(), wait.map((a) => appRow(ui, P, a)),
    P.mine.length ? h('div.homes', P.mine.map((x) => h('button.homecard', { click: () => P.open(x.id) }, h('span.homecard__art', artOf(ui, x, x.lived), h('span.homecard__price', coins(x.listing ? x.listing.price : x.value))), h('span.homecard__t', h('b', x.address || title(x)), h('small', [(KIND[x.kind] || KIND.house)[0], size(x)].filter(Boolean).join(', ')), x.lived ? h('span.tagcs', h('span.tagc.can', icon('goldhome'), 'Живу здесь')) : x.listing ? h('span.tagcs', h('span.tagc.wait', 'Продаётся')) : x.status === 'held' ? h('span.tagcs', h('span.tagc.wait', 'Продажа ждёт ответа')) : null))))
      : empty('goldhome', 'Своего дома пока нет', hb ? `Вы живёте по адресу: ${hb.address || hb.name}. Это жильё вам дал город, продать его нельзя.` : 'Выберите дом, квартиру или участок на вкладке «Продаётся».'),
    b && (b.utilities || b.tax || b.debt) ? h('div.sum', h('h3', 'Счёт за жильё, раз в неделю'), h('dl.facts', h('dt', 'Коммунальные'), h('dd', money(b.utilities)), h('dt', 'Налог на имущество'), h('dd', money(b.tax)), b.due ? [h('dt', 'Спишут'), h('dd', day(b.due))] : null, b.debt ? [h('dt', 'Долг'), h('dd.bad', money(b.debt))] : null)) : null,
    P.storage?.length ? h('p.muted.small', `На складе лежит мебель из проданного дома: ${P.storage.length} ${plural(P.storage.length, 'вещь', 'вещи', 'вещей')}.`) : null];
}

// ── one home ────────────────────────────────────────────────────────────────
function lot(ui, w) {
  const P = ui.prop, id = P.lot, own = (P.mine || []).find((x) => x.id === id), d = own || P.cards.get(id); if (!w.asked) { w.asked = true; if (!P.mine) P.list(); ui.send('city', { cmd: 'my' }); ui.send('apply', { kind: 'list' }); }
  if (!d) return void w.fill({ title: 'Жильё', body: empty('home', 'Достаём бумаги', 'Секунду.') });
  const b = ui.building(d.building), forSale = !own && (d.status === 'free' || d.status === 'listed'), lack = d.price - (ui.money || 0), again = () => w.render(w, w.arg), K = KIND[d.kind] || KIND.house;
  const cond = d.kind !== 'plot' && d.condition != null, tile = (v, k) => (v ? h('div', h('b', v), h('span', k)) : null), pin = b || ui.houseOf(d.building) || ui.bigMap.plots.find((p) => p.id === d.building || p.id === id), left = (ui.money || 0) - d.price;
  const place = pin ? h('button.btn.btn--quiet.btn--ic', { 'aria-label': 'Показать на карте', click: () => ui.locate({ x: pin.x, z: pin.z, label: d.address || K[0] }) }, icon('pin'), forSale || d.status === 'held' ? null : h('span', 'Показать на карте')) : null;
  let extra = null, foot = null;
  if (w.sure === 'buy') extra = sure(`Купить за ${money(d.price)}?`, 'Монеты отложим, а покупку подтвердит губернатор. Если он откажет, вернём всё до монеты.', 'Купить', () => { ui.send('estate', { cmd: 'buy', id, op: w.op }); ui.send('city', { cmd: 'my' }); ui.send('estate', { cmd: 'card', id }); w.sure = null; again(); }, () => { w.sure = null; again(); });
  if (own) ({ extra, foot } = manage(ui, w, P, own, again));
  else foot = w.sure ? null : h('div.row', forSale ? btn(lack > 0 ? `Не хватает ${fmt(lack)}` : `Купить за ${fmt(d.price)}`, () => { w.sure = 'buy'; w.op = opId(); again(); w.body.scrollTop = 1e5; }, { ic: lack > 0 ? null : 'coin', disabled: lack > 0 }) : null, place);
  const mineWait = !own && d.status === 'held' && P.waiting.some((q) => q.kind === 'property' && d.address && q.title.endsWith(d.address)), plan = own && own.status !== 'held' ? P.plan(own) : mineWait && d.kind === 'plot' ? { at: 0 } : null;
  if (mineWait) foot = h('div.row', btn('Мои заявки', () => ui.open('money', 'apps'), { ic: 'clock' }), place);
  const status = plan?.text || (d.status === 'held' ? (own ? 'Продажа ждёт ответа губернатора' : P.waiting.some((q) => q.kind === 'property' && d.address && q.title.endsWith(d.address)) ? 'Вашу покупку рассматривает губернатор' : 'Покупку уже рассматривает губернатор') : !own && !forSale ? (d.status === 'works' ? 'Здесь идёт стройка' : d.seller && d.seller === ui.selfId ? 'Это ваше, достаём бумаги' : d.kind === 'plot' ? 'Этот участок уже купили' : 'Этот дом не продаётся') : own?.lived ? 'Вы живёте здесь' : null);
  w.fill({ title: K[0], extra: own ? null : coins(ui.money, 'coins--own'), foot, body: [
    h('div.house-hero.tall', artOf(ui, d, Boolean(own?.lived)), forSale || own?.listing ? h('span.ribbon', 'Продаётся') : null),
    h('h3.lot__a', d.address || K[0]), h('p.muted.small', d.district),
    h('div.lot__price', coins(own?.listing ? own.listing.price : d.price), h('small', own ? (own.listing ? `оценка города ${fmt(d.value)}` : 'оценка города') : forSale ? (lack > 0 ? `у вас ${fmt(ui.money)}` : `после покупки останется ${fmt(left)}`) : null)),
    forSale && lack > 0 ? bar((ui.money || 0) / d.price, '#e0962a', 'wish__bar') : null,
    status ? h('p.own.wide', icon(own?.lived && d.status !== 'held' ? 'goldhome' : d.status === 'held' || plan?.wait ? 'clock' : plan ? 'hammer' : 'info'), status) : null, plan ? steps(plan) : null, extra,
    h('div.fact3', tile(d.m2 ? `${fmt(d.m2)} м²` : null, 'площадь'), tile(d.rooms || null, plural(d.rooms, 'комната', 'комнаты', 'комнат')), d.kind === 'house' ? tile(d.floors || null, plural(d.floors, 'этаж', 'этажа', 'этажей')) : null),
    cond ? h('div.cond-row', h('span', 'Состояние'), h('b', d.condition > 75 ? 'отличное' : d.condition > 45 ? 'крепкое' : 'нужен ремонт'), bar(d.condition / 100, d.condition > 45 ? '#5c9430' : '#d8483c', 'cond')) : null,
    own ? null : h('dl.facts', h('dt', 'Продаёт'), h('dd', d.sellerName || 'Город'), forSale && d.furniture ? [h('dt', 'Мебель'), h('dd', 'остаётся в доме')] : null),
    forSale ? [lack > 0 ? h('div.row', P.wishBtn(`estate:${id}`, d.address || title(d), d.price)) : null, h('p.note', icon(d.kind === 'plot' ? 'hammer' : 'door'), d.kind === 'plot' ? 'На своём участке можно построить дом: заявку подают у таблички на участке или на доске объявлений.' : 'С 8 до 22 часов можно зайти и всё осмотреть. Пользоваться вещами можно после покупки.')] : null] });
}
/** Four steps from the plot to the house; `at` is the one that goes on now. */
const STEPS = ['Покупка', 'Проект', 'Стройка', 'Новоселье'];
function steps(p) {
  const s = p.site; return h('div.plan', h('ol', STEPS.map((t, i) => h('li', { cls: i < p.at ? 'did' : i === p.at ? 'now' : '', 'aria-current': i === p.at ? 'step' : null }, h('i', i < p.at ? icon('check') : String(i + 1)), t))),
    s ? [bar(s.progress || 0, '#5c9430'), h('p.muted.small', `Готово ${Math.round((s.progress || 0) * 100)} %${s.hours ? `, осталось около ${Math.ceil(s.hours)} ч городского времени` : ''}`)] : null, p.no ? h('p.say2', p.no) : null);
}
function manage(ui, w, P, x, again) {
  const plan = x.status !== 'held' ? P.plan(x) : null, pin = ui.building(x.building) || ui.houseOf(x.building) || (x.x != null ? x : null), busy = plan?.wait || plan?.site, go2 = (t, main) => (pin ? btn(t, () => ui.locate({ x: x.x ?? pin.x, z: x.z ?? pin.z, label: x.address || title(x) }), { ic: 'pin', kind: main ? '' : 'quiet' }) : null), v = ui.view(), near = plan?.choose && pin && v && Math.hypot(v.x - pin.x, v.z - pin.z) < 0.7 * Math.sqrt(x.m2 || 300) + 3 && ui.h.homes?.()?.house(x.building); // the town hall asks for the same
 
  const rate = P.dealTax || 0, net = (n) => n - Math.floor(n * rate), early = x.resaleAt && x.resaleAt * 1000 > Date.now(), held = x.status === 'held'; let extra = null, foot = null;
  if (w.sure === 'sell') extra = sure('Продать городу?', `Город заплатит ${money(x.buyback)}${rate ? `, после налога вы получите ${money(net(x.buyback))}` : ''}. Продажу подтвердит губернатор.`, 'Продать', () => { ui.send('estate', { cmd: 'sell', id: x.id, op: w.op }); ui.send('city', { cmd: 'my' }); w.sure = null; again(); }, () => { w.sure = null; again(); });
  else if (w.offer) {
    if (!w.offerEl) {
      w.price = x.value; w.keep = true; const line = h('p.muted.small'), R = x.rules, bad = () => R && (w.price < R.min || w.price > R.max), paint = () => clear(line, w.price && bad() ? `Цена может быть от ${fmt(R.min)} до ${fmt(R.max)} монет.` : w.price ? `Вы получите ${money(net(w.price))}${rate ? `, налог на сделку ${pct(rate)}` : ''}.` : 'Напишите цену.');
      const tog = h('button.tog', { role: 'switch', 'aria-checked': 'true', 'aria-label': 'Продать вместе с мебелью', click: () => { w.keep = !w.keep; tog.setAttribute('aria-checked', String(w.keep)); } });
      w.offerEl = h('div.sum', h('label.lab', 'Цена', h('div', { style: { height: '6px' } }), numField('Цена', x.value, (n) => { w.price = n; paint(); })), line, x.kind !== 'plot' ? h('div.set', 'Вместе с мебелью', tog) : null); paint();
    }
    extra = w.offerEl; foot = h('div.row', btn('Назад', () => { w.offer = false; w.offerEl = null; again(); }, { kind: 'quiet' }), btn('Выставить', () => { if (!w.price || (x.rules && (w.price < x.rules.min || w.price > x.rules.max))) return; ui.send('estate', { cmd: 'offer', id: x.id, price: w.price, furniture: w.keep, op: opId() }); w.offer = false; w.offerEl = null; again(); }, { ic: 'check' }));
  }
  if (!extra) {
    const go = (cmd) => ui.send('estate', { cmd, id: x.id, op: opId() });
    extra = held ? null : h('div.acts2', plan?.choose ? (near ? btn('Выбрать проект', () => { ui.win.close(); ui.application({ open: true, buildingId: x.building }); }, { ic: 'hammer' }) : [go2('Идти на участок', true), h('p.muted.small', 'Проект выбирают на самом участке: дом сразу видно на месте.')]) : plan?.wait ? btn('Мои заявки', () => { ui.win.close(); ui._office('claims'); }, { ic: 'clock' }) : plan?.site ? go2('Идти на стройку', true) : x.kind === 'plot' ? null : !x.lived ? btn('Жить здесь', () => go('live'), { ic: 'goldhome' }) : null,
      busy ? null : x.listing ? btn('Снять с продажи', () => go('unoffer'), { kind: 'quiet', ic: 'close' }) : early ? null : btn('Выставить на продажу', () => { w.offer = true; again(); }, { kind: 'quiet', ic: 'coin' }),
      busy || x.listing || early ? null : btn(`Продать городу за ${fmt(x.buyback)}`, () => { w.sure = 'sell'; w.op = opId(); again(); }, { kind: 'quiet', ic: 'home' }));
    if (early && !held && !busy) extra.append(h('p.muted.small', `Продать можно будет с ${day(x.resaleAt)}.`));
  }
  if (!foot && !w.sure && !busy && !(plan?.choose && !near)) { const g = go2('Показать на карте'); foot = g && h('div.row', g); }
  return { extra, foot };
}

// ── money ───────────────────────────────────────────────────────────────────
function appRow(ui, P, a) {
  const [t, ic] = WAIT[a.status] || [a.status, 'clock'], wait = a.status === 'wait';
  return h('div.li.app', h('span.pic.wood', icon(ic)), h('div.grow', h('h4', a.title), h('p', wait ? `${t}, ответ до ${day(a.until)}` : t), a.comment ? h('p.say2', `Ответ: ${a.comment}`) : null, wait ? h('button.link', { click: () => { ui.send('city', { cmd: 'cancel', id: a.id }); ui.send('city', { cmd: 'my' }); } }, 'Отменить') : null), a.amount ? coins(a.amount) : null);
}
function moneyWin(ui, w, tab) {
  const P = ui.prop, n = P.waiting.length; w.tab ||= tab || 'sum'; if (!w.asked) { w.asked = true; P.refresh(); }
  w.fill({ title: 'Деньги', tabs: [['sum', 'Сводка', 'coin'], ['apps', 'Заявки', 'clock', n || null], ['bank', 'Вклады', 'lock']], body: w.tab === 'apps' ? apps(ui, P) : w.tab === 'bank' ? bank(ui, w, P) : sums(ui, P) });
}
const flow = (L, sign) => { const top = Math.max(...L.map((x) => x.n), 1); return L.map((x) => h('div.flow', h('span', x.why), h('b', { cls: sign > 0 ? 'ok' : '' }, `${sign > 0 ? '+' : '−'}${fmt(x.n)}`), bar(x.n / top, sign > 0 ? '#5c9430' : '#b06a3a'))); };
const dayOf = (t) => { const d = new Date(t * 1000), n = new Date(), k = Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5); return k === 0 ? 'Сегодня' : k === 1 ? 'Вчера' : day(t); };
function sums(ui, P) {
  const m = P.page_, held = P.waiting.reduce((s, a) => s + a.amount, 0), B = P.bill, T = P.report?.taxes, W = m?.week, top = W ? Math.max(W.in, W.out, 1) : 1, side = (name, n, c, cls, sign) => h('div.flow.flow--big', h('span', name), h('b', { cls }, `${n ? sign : ''}${fmt(n)}`), bar(n / top, c)); let last = '';
  return [h('div.purse', h('span', 'У вас'), coins(ui.money), held ? h('small', `и ещё ${fmt(held)} отложено по заявкам`) : null), ui.life.row(), ui.fines.row(), P.wishEl(),
    W ? h('div.sum', h('h3', 'За неделю'), side('Пришло', W.in, '#5c9430', 'ok', '+'), side('Ушло', W.out, '#b06a3a', '', '−'), h('p.muted.small', [W.tax ? `Из расходов налоги: ${fmt(W.tax)}.` : null, m.today ? `Сегодня пришло ${fmt(m.today.in)}, ушло ${fmt(m.today.out)}.` : null].filter(Boolean).join(' '))) : null,
    m?.in?.length ? h('div.sum', h('h3', 'Откуда пришли'), flow(m.in, 1)) : null, m?.out?.length ? h('div.sum', h('h3', 'На что ушли'), flow(m.out, -1)) : null,
    B && (B.utilities || B.tax || B.debt) ? h('div.sum', h('h3', 'Счёт за жильё'), h('div.why', h('span', B.due ? `Спишут ${day(B.due)}` : 'Раз в неделю'), h('b', fmt(B.utilities + B.tax))), B.debt ? h('div.why', h('span', 'Долг'), h('b.bad', fmt(B.debt))) : null) : null,
    T?.length ? h('div.sum', h('h3', 'Налоги в городе'), h('div.rates', T.map((t) => h('div', h('b', pct(t.rate)), h('span', t.name), t.next != null && t.next !== t.rate ? h('small', `скоро ${pct(t.next)}`) : null)))) : null,
    m?.last?.length ? h('div.sum', h('h3', 'Последние записи'), m.last.map((x) => { const d = dayOf(x.t), head = d !== last ? h('p.dayline', last = d) : null; return [head, h('div.why', h('span', x.why), h('b', { cls: x.n > 0 ? 'ok' : '' }, `${x.n > 0 ? '+' : '−'}${fmt(Math.abs(x.n))}`))]; })) : null,
    m?.gift ? h('p.note', icon('gift'), m.gift.why || `Друзьям сегодня можно подарить ещё ${money(Math.min(m.gift.left, m.gift.free))}. Стартовые монеты дарить нельзя.`) : null];
}
function apps(ui, P) {
  const L = P.apps; if (!L) return empty('clock', 'Спрашиваем мэрию', 'Секунду.');
  const wait = P.waiting, old = L.filter((a) => a.status !== 'wait').slice(-12).reverse();
  return [wait.length ? wait.map((a) => appRow(ui, P, a)) : empty('check', 'Ничего не ждёт ответа', 'Дорогие покупки подтверждает губернатор. Пока он решает, монеты лежат отдельно.'), old.length ? [h('h3.told', 'Раньше'), old.map((a) => appRow(ui, P, a))] : null];
}
function bank(ui, w, P) {
  const B = P.bank; if (!B) return empty('lock', 'Идём в банк', 'Секунду.');
  const L = B.limits || { min: 200, maxPerDeposit: 5000, maxDeposits: 2 }, rows = B.mine || [], T = B.terms || [], again = () => w.render(w, w.arg), cap = Math.min(L.maxPerDeposit, Math.floor(ui.money || 0)); w.term ||= T[T.length - 1]?.id;
  const box = (r) => {
    const left = Math.ceil((r.until * 1000 - Date.now()) / 864e5), ripe = left <= 0, days = T.find((t) => t.id === r.term)?.days || 1, part = ripe ? 1 : Math.min(1, Math.max(0.03, 1 - left / days));
    if (w.close_ === r.id) return sure('Забрать раньше срока?', `Вернутся ваши ${money(r.amount)}, но проценты (${fmt(r.gain)}) пропадут.`, 'Забрать', () => { w.close_ = null; ui.send('bank', { cmd: 'close', id: r.id }); again(); }, () => { w.close_ = null; again(); });
    return h('div.depo', { cls: ripe ? 'ripe' : '' }, h('div.depo__t', h('div.grow', h('b', money(r.amount)), h('span.ok', `+${fmt(r.gain)}`)), btn('Забрать', () => { if (ripe) ui.send('bank', { cmd: 'close', id: r.id }); else { w.close_ = r.id; again(); } }, { kind: ripe ? '' : 'quiet', cls: 'btn--sm' })), bar(part, ripe ? '#5c9430' : '#e0962a', 'wish__bar'), h('small', ripe ? 'Срок вышел, можно забирать с процентами' : `Ещё ${left} ${plural(left, 'день', 'дня', 'дней')}, до ${day(r.until)}`));
  };
  w.sumEl ||= numField('Сумма вклада', w.sum, (v) => { w.sum = v; w.paint(); }); w.say ||= h('div'); w.go ||= h('div.row');
  w.paint = () => {
    const s = w.sum || 0, t = T.find((x) => x.id === w.term), okay = t && s >= L.min && s <= cap;
    clear(w.say, okay ? h('div.grows', h('span', 'Положите', coins(s)), icon('chevron'), h('span', `Через ${t.days} ${plural(t.days, 'день', 'дня', 'дней')}`, coins(s + Math.floor(s * t.rate)))) : h('p.muted.small', { style: { margin: '9px 0' } }, s > ui.money ? 'Столько монет у вас нет.' : `От ${fmt(L.min)} до ${fmt(L.maxPerDeposit)} монет, только заработанные.`));
    clear(w.go, btn('Открыть вклад', () => { ui.send('bank', { cmd: 'open', term: w.term, amount: w.sum, op: opId() }); w.sum = 0; w.sumEl.value = ''; w.paint(); }, { ic: 'lock', disabled: !okay }));
  }; w.paint();
  const quick = [...new Set([L.min, 1000, 2500, cap])].filter((n) => n >= L.min && n <= cap).sort((a, b) => a - b), full = rows.length >= L.maxDeposits;
  return [rows.length ? rows.map(box) : h('p.told', 'Вклад растёт сам, пока вы заняты делами. Проценты платит город.'),
    full ? h('p.note', icon('info'), `Больше ${L.maxDeposits} вкладов сразу открыть нельзя.`) : h('div.sum', h('h3', 'Новый вклад'), h('div.terms', { role: 'radiogroup', 'aria-label': 'Срок' }, T.map((x) => h('button', { role: 'radio', 'aria-checked': String(w.term === x.id), cls: w.term === x.id ? 'on' : '', click: () => { w.term = x.id; again(); } }, h('b', `+${pct(x.rate)}`), h('span', `${x.days} ${plural(x.days, 'день', 'дня', 'дней')}`)))),
      h('p.lab2', 'Сколько положить'), quick.length > 1 ? h('div.quick', quick.map((n) => h('button', { click: () => { w.sum = n; w.sumEl.value = String(n); w.paint(); } }, n === cap && cap < L.maxPerDeposit ? 'Всё' : fmt(n)))) : null, w.sumEl, w.say, w.go)];
}

export const PROPERTY_SCREENS = { estate, lot, money: moneyWin };
