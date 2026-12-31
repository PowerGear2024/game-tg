/**
 * Homes for sale, my property, money and the bank. Messages: heads of backend/sim/estate.py, city.py, bank.py.
 * The server checks every deal; this file shows what it sent and never moves a coin itself.
 */
import { h, icon, btn, coins, bar, clear, plural, fmt, store } from './dom.js';
import { townNo } from './data.js';
import { houseArt, houseIcon } from './map.js';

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
  constructor(ui) { this.ui = ui; this.f = { kind: null, district: null, max: null }; this.items = []; this.total = 0; this.page = 0; this.wait = 0; this.loaded = false; this.mine = null; this.cards = new Map(); this.apps = null; this.bank = null; this.page_ = null; }
  // ── messages ──
  estate(m) {
    this.mine = m.mine || []; this.bill = m.bill || null; this.dealTax = m.dealTax ?? 0; this.storage = m.storage || []; if (m.districts) this.districts = m.districts;
    if (this.wait && m.page === this.wait - 1) { this.items = m.page ? this.items.concat(m.items || []) : m.items || []; this.total = m.total || 0; this.page = m.page; this.wait = 0; this.loaded = true; }
    else if (this.ui.win.name === 'estate') this.list();      // the answer to a deal comes without my filter: ask again with it
    this._soft();
  }
  card(m) { this.cards.set(m.id, m); if (this.want === m.id) { this.want = null; if (this.ui.win.name !== 'lot') return this.open(m.id, true); } this._soft(); }
  sign(m) { const x = this.items.find((i) => i.id === m.id); if (m.sign && x) Object.assign(x, { price: m.sign.price, status: m.sign.status }); else if (!m.sign && x) { this.items.splice(this.items.indexOf(x), 1); this.total--; } if (this.cards.delete(m.id) && this.ui.win.name === 'lot' && this.lot === m.id) this.ui.send('estate', { cmd: 'card', id: m.id }); this._soft(); }
  city(m) { if (m.type === 'city_my') this.apps = m.apps || []; if (m.report) this.report = m.report; if (m.report?.districts) this.districts = m.report.districts; this._soft(); }
  bankMsg(m) { this.bank = m; this._soft(); }
  moneyPage(m) { this.page_ = m; this._soft(); }
  /** New data never takes a field away from somebody who is typing. */
  _soft() { const w = this.ui.win.cur; if (!w || !['estate', 'lot', 'money', 'me', 'house', 'wish'].includes(w.name)) return; const a = document.activeElement; if (w.body?.contains(a) && /^(INPUT|SELECT)$/.test(a.tagName)) { w.late = true; a.addEventListener('blur', () => { if (w.late) { w.late = false; setTimeout(() => this.ui.win.refresh(w.name), 150); } }, { once: true }); return; } this.ui.win.refresh(w.name); }

  // ── asking ──
  list(page = 0) { this.wait = page + 1; const f = this.f; this.ui.send('estate', { cmd: 'list', page, ...(f.kind ? { kind: f.kind } : {}), ...(f.district ? { district: f.district } : {}), ...(f.max ? { max: Number(f.max) } : {}) }); }
  refresh() { if (Date.now() - (this.asked || 0) < 3000) return; this.asked = Date.now(); this.ui.send('money', { cmd: 'mine' }); this.ui.send('city', { cmd: 'my' }); this.ui.send('city', { cmd: 'report' }); this.ui.send('bank', { cmd: 'state' }); if (!this.mine) this.list(); }
  open(id, known) { this.lot = id; if (!known) this.ui.send('estate', { cmd: 'card', id }); this.ui.open('lot', id); }
  /** From the house window: only a home that may really be sold has a card here. */
  peek(id) { if (!this.cards.has(id)) { this.cards.set(id, null); this.ui.send('estate', { cmd: 'card', id }); } return this.cards.get(id); }
  get waiting() { return (this.apps || []).filter((a) => a.status === 'wait'); }

  // ── wish: what I save for ──
  get _key() { return `wish.${townNo({ no: this.ui.self.no, id: this.ui.selfId }) || 0}`; }
  get wish() { return this.w === undefined ? (this.w = store.get(this._key, null)) : this.w; }
  setWish(x) { this.w = x; store.set(this._key, x); this.ui.send('goods', { cmd: 'wish', id: x ? x.id : null }); this.ui.toast(x ? `Коплю: ${x.name}` : 'Больше не копим на это', 'success'); this.ui.win.refresh(); }
  wishEl() {
    const x = this.wish; if (!x?.price) return null; const have = Math.max(0, this.ui.money || 0), left = x.price - have;
    return h('button.wish', { click: () => (x.id.startsWith('estate:') ? this.open(x.id.slice(7)) : this.ui.open('goods')) }, icon('star3'), h('span.grow', h('b', `Коплю: ${x.name}`), bar(have / x.price, '#e0962a', 'wish__bar'), h('small', left > 0 ? `Есть ${fmt(have)} из ${fmt(x.price)}, осталось ${fmt(left)}` : 'Хватает, можно покупать')), icon('chevron'));
  }
  wishBtn(id, name, price) { const on = this.wish?.id === id; return btn(on ? 'Больше не коплю' : 'Коплю на это', () => this.setWish(on ? null : { id, name, price }), { kind: 'quiet', ic: 'star' }); }
}

const pictureOf = (ui, x) => { const b = x.kind !== 'flat' && ui.building(x.building); return b && x.kind === 'house' ? houseIcon(b, false) : h('span.pic.wood', icon((KIND[x.kind] || KIND.house)[1])); };
const title = (x) => `${(KIND[x.kind] || KIND.house)[0]}${x.address ? `, ${x.address}` : ''}`;

// ── the market and my property ─────────────────────────────────────────────
function estate(ui, w, tab) {
  const P = ui.prop; w.tab ||= tab || 'sale'; if (!w.asked) { w.asked = true; P.list(); if (!P.districts) ui.send('city', { cmd: 'report' }); if (!P.apps) ui.send('city', { cmd: 'my' }); }
  w.fill({ title: 'Жильё', extra: coins(ui.money), tabs: [['sale', 'Продаётся', 'home'], ['mine', 'Моё', 'goldhome', P.mine?.length || null]], body: w.tab === 'mine' ? mine(ui, P) : sale(ui, w, P) });
}
function sale(ui, w, P) {
  const f = P.f, set = (k) => (v) => { f[k] = v; w.body.scrollTop = 0; P.list(); }, steps = [10000, 20000, 40000, 80000], pocket = Math.floor(ui.money || 0);
  if (!w.filter || w.dn !== (P.districts || []).length) {
    w.dn = (P.districts || []).length;
    w.filter = h('div.filter', select('Что ищем', [[null, 'Любое жильё'], ['house', 'Дома'], ['flat', 'Квартиры'], ['plot', 'Участки']], f.kind, set('kind')),
      w.dn ? select('Район', [[null, 'Все районы'], ...P.districts.map((d) => [d.id, d.name])], f.district, set('district')) : null,
      select('Цена', [[null, 'Любая цена'], ...(pocket >= 5000 ? [[pocket, 'Мне по карману']] : []), ...steps.map((n) => [n, `До ${fmt(n)}`])], f.max, set('max')));
  }
  const L = P.items;
  return [w.filter, P.wishEl(), !P.loaded ? empty('home', 'Смотрим объявления', 'Секунду.') : L.length ? [h('p.muted.small.told', `Найдено: ${P.total}`), L.map((x) => h('button.li.lot', { click: () => { P.cards.set(x.id, x); P.open(x.id, true); } }, pictureOf(ui, x), h('span.grow', h('h4', x.address || title(x)), h('p', [(KIND[x.kind] || KIND.house)[0], size(x), x.district].filter(Boolean).join(', '))), h('span.lot__p', coins(x.price), x.status === 'held' ? h('small', 'ждёт ответа') : x.price <= ui.money ? h('small.ok', 'хватает') : null))),
    L.length < P.total ? h('div.row', { style: { marginTop: '12px' } }, btn(P.wait ? 'Загружаем' : 'Показать ещё', () => { P.list(P.page + 1); w.render(w, w.arg); }, { kind: 'quiet', disabled: Boolean(P.wait) })) : null]
    : empty('home', 'Ничего не нашлось', 'Попробуйте другой район или цену.')];
}
function mine(ui, P) {
  if (!P.mine) return empty('home', 'Достаём бумаги', 'Секунду.');
  const b = P.bill, hb = ui.houseOf(ui.homeId), wait = P.waiting.filter((a) => a.kind === 'property');
  return [P.wishEl(), wait.map((a) => appRow(ui, P, a)),
    P.mine.length ? P.mine.map((x) => h('button.li.lot', { click: () => P.open(x.id) }, pictureOf(ui, x), h('span.grow', h('h4', x.address || title(x)), h('p', [(KIND[x.kind] || KIND.house)[0], size(x)].filter(Boolean).join(', ')), x.lived ? h('span.own', icon('goldhome'), 'Живу здесь') : x.listing ? h('span.tagged', `Продаётся за ${fmt(x.listing.price)}`) : x.status === 'held' ? h('span.tagged', 'Продажа ждёт ответа') : null), icon('chevron')))
      : empty('goldhome', 'Своего дома пока нет', hb ? `Вы живёте по адресу: ${hb.address || hb.name}. Это жильё вам дал город, продать его нельзя.` : 'Выберите дом, квартиру или участок на вкладке «Продаётся».'),
    b && (b.utilities || b.tax || b.debt) ? h('div.sum', h('h3', 'Счёт за жильё, раз в неделю'), h('dl.facts', h('dt', 'Коммунальные'), h('dd', money(b.utilities)), h('dt', 'Налог на имущество'), h('dd', money(b.tax)), b.due ? [h('dt', 'Спишут'), h('dd', day(b.due))] : null, b.debt ? [h('dt', 'Долг'), h('dd.bad', money(b.debt))] : null)) : null,
    P.storage?.length ? h('p.muted.small', `На складе лежит мебель из проданного дома: ${P.storage.length} ${plural(P.storage.length, 'вещь', 'вещи', 'вещей')}.`) : null];
}

// ── one home ────────────────────────────────────────────────────────────────
function lot(ui, w) {
  const P = ui.prop, id = P.lot, own = (P.mine || []).find((x) => x.id === id), d = own || P.cards.get(id); if (!P.mine && !w.asked) { w.asked = true; P.list(); }
  if (!d) return void w.fill({ title: 'Жильё', body: empty('home', 'Достаём бумаги', 'Секунду.') });
  const b = ui.building(d.building), art = b && d.kind !== 'flat', forSale = !own && (d.status === 'free' || d.status === 'listed'), lack = d.price - (ui.money || 0), again = () => w.render(w, w.arg), K = KIND[d.kind] || KIND.house;
  const cond = d.kind !== 'plot' && d.condition != null, fact = (k, v) => (v ? [h('dt', k), h('dd', v)] : null), pin = b || ui.houseOf(d.building);
  const place = pin ? btn('На месте', () => ui.locate({ x: pin.x, z: pin.z, label: d.address || K[0] }), { kind: 'quiet', ic: 'pin' }) : null;
  let extra = null, foot = null;
  if (w.sure === 'buy') extra = sure(`Купить за ${money(d.price)}?`, 'Монеты отложим, а покупку подтвердит губернатор. Если он откажет, вернём всё до монеты.', 'Купить', () => { ui.send('estate', { cmd: 'buy', id, op: w.op }); ui.send('city', { cmd: 'my' }); ui.send('estate', { cmd: 'card', id }); w.sure = null; again(); }, () => { w.sure = null; again(); });
  if (own) ({ extra, foot } = manage(ui, w, P, own, again));
  else foot = w.sure ? null : h('div.row', forSale ? btn(lack > 0 ? `Не хватает ${fmt(lack)}` : `Купить за ${fmt(d.price)}`, () => { w.sure = 'buy'; w.op = opId(); again(); w.body.scrollTop = 1e5; }, { ic: lack > 0 ? null : 'coin', disabled: lack > 0 }) : null, place);
  w.fill({ title: d.address || K[0], extra: coins(ui.money), foot, body: [
    h('div.house-hero', art ? houseArt(d.kind === 'plot' ? { ...b, style: { ...b.style, wallColor: '#e6d7b4' } } : b, ui.season, Boolean(own)) : h('div.hero-ic', icon(K[1])), forSale || own?.listing ? h('span.ribbon', 'Продаётся') : null),
    h('div.lot__head', h('div', h('b', K[0]), h('p.muted.small', d.district)), h('div.lot__price', coins(own?.listing ? own.listing.price : d.price), d.value && d.value !== d.price ? h('small', `оценка ${fmt(d.value)}`) : null)),
    d.status === 'held' ? h('p.own.wide', icon('clock'), own ? 'Продажа ждёт ответа губернатора' : 'Покупку уже рассматривает губернатор') : !own && !forSale ? h('p.own.wide', icon('info'), d.status === 'works' ? 'Здесь идёт стройка' : 'Этот дом не продаётся') : null,
    extra,
    h('dl.facts', fact('Площадь', d.m2 ? `${fmt(d.m2)} м²` : null), fact('Комнаты', d.rooms ? `${d.rooms}${d.floors > 1 && d.kind === 'house' ? `, этажей: ${d.floors}` : ''}` : null), cond ? fact('Состояние', [d.condition > 75 ? 'Отличное' : d.condition > 45 ? 'Крепкое' : 'Нужен ремонт', bar(d.condition / 100, d.condition > 45 ? '#5c9430' : '#d8483c', 'cond')]) : null, own ? null : fact('Продаёт', d.sellerName || 'Город'), forSale && d.furniture ? fact('Мебель', 'Остаётся в доме') : null),
    forSale ? [lack > 0 ? P.wishBtn(`estate:${id}`, title(d), d.price) : null, d.kind === 'plot' ? h('p.muted.small', { style: { marginTop: '10px' } }, 'На своём участке можно построить дом: заявку подают на доске объявлений.') : h('p.muted.small', { style: { marginTop: '10px' } }, 'С 8 до 22 часов можно зайти и всё осмотреть. Пользоваться вещами можно только после покупки.')] : null] });
}
function manage(ui, w, P, x, again) {
  const rate = P.dealTax || 0, net = (n) => n - Math.floor(n * rate), early = x.resaleAt && x.resaleAt * 1000 > Date.now(), held = x.status === 'held'; let extra = null, foot = null;
  if (w.sure === 'sell') extra = sure('Продать городу?', `Город заплатит ${money(x.buyback)}${rate ? `, после налога вы получите ${money(net(x.buyback))}` : ''}. Продажу подтвердит губернатор.`, 'Продать', () => { ui.send('estate', { cmd: 'sell', id: x.id, op: w.op }); ui.send('city', { cmd: 'my' }); w.sure = null; again(); }, () => { w.sure = null; again(); });
  else if (w.offer) {
    if (!w.offerEl) {
      w.price = x.value; w.keep = true; const line = h('p.muted.small'), paint = () => clear(line, w.price ? `Вы получите ${money(net(w.price))}${rate ? `, налог на сделку ${pct(rate)}` : ''}.` : 'Напишите цену.');
      const tog = h('button.tog', { role: 'switch', 'aria-checked': 'true', 'aria-label': 'Продать вместе с мебелью', click: () => { w.keep = !w.keep; tog.setAttribute('aria-checked', String(w.keep)); } });
      w.offerEl = h('div.sum', h('label.lab', 'Цена', h('div', { style: { height: '6px' } }), numField('Цена', x.value, (n) => { w.price = n; paint(); })), line, x.kind !== 'plot' ? h('div.set', 'Вместе с мебелью', tog) : null); paint();
    }
    extra = w.offerEl; foot = h('div.row', btn('Назад', () => { w.offer = false; w.offerEl = null; again(); }, { kind: 'quiet' }), btn('Выставить', () => { if (!w.price) return; ui.send('estate', { cmd: 'offer', id: x.id, price: w.price, furniture: w.keep, op: opId() }); w.offer = false; w.offerEl = null; again(); }, { ic: 'check' }));
  }
  if (!extra) {
    const go = (cmd) => ui.send('estate', { cmd, id: x.id, op: opId() });
    extra = held ? null : h('div.acts2', x.kind === 'plot' ? btn('Построить дом', () => { ui.win.close(); ui.application({ open: true, buildingId: x.building }); }, { ic: 'hammer' }) : !x.lived ? btn('Жить здесь', () => go('live'), { ic: 'goldhome' }) : null,
      x.listing ? btn('Снять с продажи', () => go('unoffer'), { kind: 'quiet', ic: 'close' }) : early ? null : btn('Выставить на продажу', () => { w.offer = true; again(); }, { kind: 'quiet', ic: 'coin' }),
      x.listing || early ? null : btn(`Продать городу за ${fmt(x.buyback)}`, () => { w.sure = 'sell'; w.op = opId(); again(); }, { kind: 'quiet', ic: 'home' }));
    if (early && !held) extra.append(h('p.muted.small', `Продать можно будет с ${day(x.resaleAt)}.`));
  }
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
function sums(ui, P) {
  const m = P.page_, held = P.waiting.reduce((s, a) => s + a.amount, 0), B = P.bill, T = P.report?.taxes, col = (name, x) => (x ? h('div.sum__c', h('b', name), h('dl', h('dt', 'Пришло'), h('dd.ok', `+${fmt(x.in)}`), h('dt', 'Ушло'), h('dd', x.out ? `−${fmt(x.out)}` : '0'), h('dt', 'Из них налоги'), h('dd', fmt(x.tax)))) : null), list = (L, sign) => L.map((x) => h('div.why', h('span', x.why), h('b', { cls: sign > 0 ? 'ok' : '' }, `${sign > 0 ? '+' : '−'}${fmt(x.n)}`)));
  return [h('div.kitty', h('span.muted', 'У вас'), coins(ui.money), held ? h('small', `и ещё ${fmt(held)} отложено по заявкам`) : null), P.wishEl(),
    m ? h('div.sum__two', col('Сегодня', m.today), col('За неделю', m.week)) : null,
    m?.in?.length ? h('div.sum', h('h3', 'Откуда пришли'), list(m.in, 1)) : null, m?.out?.length ? h('div.sum', h('h3', 'Куда ушли'), list(m.out, -1)) : null,
    B && (B.utilities || B.tax || B.debt) ? h('div.sum', h('h3', 'Счёт за жильё'), h('div.why', h('span', `Спишут ${day(B.due)}`), h('b', fmt(B.utilities + B.tax))), B.debt ? h('div.why', h('span', 'Долг'), h('b.bad', fmt(B.debt))) : null) : null,
    T ? h('div.sum', h('h3', 'Налоги в городе'), T.map((t) => h('div.why', h('span', t.name, t.next != null && t.next.rate != null ? h('small', ` скоро ${pct(t.next.rate)}`) : null), h('b', pct(t.rate))))) : null,
    m?.gift ? h('p.muted.small', { style: { marginTop: '12px' } }, `Друзьям сегодня можно подарить ещё ${money(Math.min(m.gift.left, m.gift.free))}. Стартовые монеты дарить нельзя.`) : null,
    m?.last?.length ? h('div.sum', h('h3', 'Последние'), m.last.map((x) => h('div.why', h('span', x.why), h('b', { cls: x.n > 0 ? 'ok' : '' }, `${x.n > 0 ? '+' : '−'}${fmt(Math.abs(x.n))}`)))) : null];
}
function apps(ui, P) {
  const L = P.apps; if (!L) return empty('clock', 'Спрашиваем мэрию', 'Секунду.');
  const wait = P.waiting, old = L.filter((a) => a.status !== 'wait').slice(-12).reverse();
  return [wait.length ? wait.map((a) => appRow(ui, P, a)) : empty('check', 'Ничего не ждёт ответа', 'Дорогие покупки подтверждает губернатор. Пока он решает, монеты лежат отдельно.'), old.length ? [h('h3.told', 'Раньше'), old.map((a) => appRow(ui, P, a))] : null];
}
function bank(ui, w, P) {
  const B = P.bank; if (!B) return empty('lock', 'Идём в банк', 'Секунду.');
  const L = B.limits || { min: 200, maxPerDeposit: 5000, maxDeposits: 2 }, rows = B.mine || [], T = B.terms || [], again = () => w.render(w, w.arg); w.term ||= T[0]?.id; const t = T.find((x) => x.id === w.term), n = w.sum || 0, good = t && n >= L.min && n <= L.maxPerDeposit && n <= ui.money;
  w.sumEl ||= numField('Сумма вклада', w.sum, (v) => { w.sum = v; w.paint(); }); w.say ||= h('p.muted.small'); w.go ||= h('div.row');
  w.paint = () => { const s = w.sum || 0, tt = T.find((x) => x.id === w.term), okay = tt && s >= L.min && s <= L.maxPerDeposit && s <= ui.money; clear(w.say, okay ? `Через ${tt.days} ${plural(tt.days, 'день', 'дня', 'дней')} вернётся ${money(s + Math.floor(s * tt.rate))}.` : s > ui.money ? 'Столько монет у вас нет.' : `От ${fmt(L.min)} до ${fmt(L.maxPerDeposit)} монет, только заработанные.`); clear(w.go, btn('Открыть вклад', () => { ui.send('bank', { cmd: 'open', term: w.term, amount: w.sum, op: opId() }); w.sum = 0; w.sumEl.value = ''; w.paint(); }, { ic: 'check', disabled: !okay })); }; w.paint(); void good;
  return [rows.length ? rows.map((r) => { const left = Math.ceil((r.until * 1000 - Date.now()) / 864e5), ripe = left <= 0, ask = w.close_ === r.id; return h('div.li.app', h('span.pic.wood', icon(ripe ? 'check' : 'lock')), h('div.grow', h('h4', money(r.amount)), h('p', ripe ? `Срок вышел, проценты ${fmt(r.gain)}` : `До ${day(r.until)}, проценты ${fmt(r.gain)}`)), btn(ripe ? 'Забрать' : ask ? 'Без процентов?' : 'Закрыть', () => { if (ripe || ask) { w.close_ = null; ui.send('bank', { cmd: 'close', id: r.id }); } else { w.close_ = r.id; again(); } }, { kind: ripe ? '' : 'quiet', cls: 'btn--sm' })); }) : h('p.told', 'Вклад растёт сам, пока вы заняты делами. Проценты платит город.'),
    rows.length < L.maxDeposits ? h('div.sum', h('h3', 'Новый вклад'), h('div.terms', { role: 'radiogroup', 'aria-label': 'Срок' }, T.map((x) => h('button', { role: 'radio', 'aria-checked': String(w.term === x.id), cls: w.term === x.id ? 'on' : '', click: () => { w.term = x.id; again(); } }, h('b', `${x.days} ${plural(x.days, 'день', 'дня', 'дней')}`), h('span', `+${pct(x.rate)}`)))), h('label.lab', { style: { marginTop: '12px' } }, 'Сколько положить', h('div', { style: { height: '6px' } }), w.sumEl), w.say, w.go) : null];
}

export const PROPERTY_SCREENS = { estate, lot, money: moneyWin };
