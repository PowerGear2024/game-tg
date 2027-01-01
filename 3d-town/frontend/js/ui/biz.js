/**
 * Own business: free premises with filters, buying or renting one, and running it (till, goods, people). Messages: head of backend/sim/business.py.
 * The server checks and moves every coin; this file shows what it sent. A field that is missing hides its line.
 */
import { h, icon, btn, coins, bar, seg, fmt, plural, clamp } from './dom.js';
import { itemInfo, nick, townNo } from './data.js';
import { itemPicture } from './icons.js';
import { opId, money, day, quiet, numField, empty, sure } from './property.js';

/** kind: name, icon, colour of the awning, what is sold there */
const KINDS = {
  kiosk: ['Киоск', 'basket', '#2f7fb8', 'Напитки, сладости и мелочи'], cafe: ['Кафе', 'it-coffee', '#a5502a', 'Еда и напитки'], bakery: ['Пекарня', 'it-bread', '#c98a2b', 'Хлеб и выпечка'], clothes: ['Одежда', 'hanger', '#c2437a', 'Одежда и зонты'],
  grocery: ['Продукты', 'basket', '#4d8b2f', 'Еда, напитки и продукты для кухни'], furniture: ['Мебель', 'it-armchair', '#8d5c36', 'Мебель, материалы, инструменты'], flowers: ['Цветы', 'it-flowers', '#6b9a33', 'Цветы и подарки'], hairdresser: ['Парикмахерская', 'it-scissors', '#2e8b86', 'Подарки и мелочи для ухода'],
  workshop: ['Мастерская', 'hammer', '#6b6f78', 'Инструменты и материалы'], cinema: ['Кинотеатр', 'it-projector', '#7a3d3d', 'Напитки и сладости к фильму'],
};
const kindOf = (k) => KINDS[k] || ['Помещение', 'key', '#936012', ''];
const LIM = { priceMin: 0.6, priceMax: 1.8, wageMin: 30, wageMax: 90, maxStaff: 6, wholesale: 0.62, workingCapital: 1500, rentDepositWeeks: 2, maxPerPlayer: 2, withdrawPerDay: 3000, shelfPerItem: 60, shelfTotal: 400, open: [8, 22] };
const pick = (label, options, value, go) => h('select.fld.pickone', { 'aria-label': label, on: { change: (e) => go(e.target.value || null), keydown: quiet } }, options.map(([v, t]) => h('option', { value: v ?? '', ...(String(v ?? '') === String(value ?? '') ? { selected: true } : {}) }, t)));
const street = (u) => (u.address || String(u.name || '').split(', ').slice(1).join(', '));
const label = (u) => String(u.name || '').split(', ')[0] || kindOf(u.kind)[0];

/** A shop front in the colour of its kind. */
function front(kind) {
  const [, ic, c] = kindOf(kind), e = h('span.front'); let aw = ''; for (let i = 0; i < 10; i++) aw += `<path d="M${90 + i * 22} 26h22v24a11 9 0 0 1-22 0z" fill="${i % 2 ? '#fff6e2' : c}"/>`;
  e.innerHTML = `<svg viewBox="70 -6 260 134" preserveAspectRatio="xMidYMax meet" aria-hidden="true"><path d="M-600 116h1600v20H-600z" fill="#b9ab98"/><rect x="82" y="8" width="236" height="110" fill="#e8d2ab"/><rect x="82" y="8" width="236" height="9" fill="#7a4e30"/><rect x="98" y="48" width="124" height="52" rx="2" fill="#bfe0ee" stroke="#6d4226" stroke-width="5"/><path d="M160 50v48" stroke="#6d4226" stroke-width="3"/><path d="M108 92l22-36M176 92l20-32" stroke="#fff" stroke-width="5" opacity=".45"/><rect x="92" y="100" width="136" height="7" rx="2" fill="#8a5a34"/><rect x="246" y="48" width="54" height="70" rx="2" fill="#6d4226"/><rect x="253" y="55" width="40" height="36" rx="2" fill="#bfe0ee"/><circle cx="289" cy="98" r="3.500" fill="#ffd05c"/>${aw}</svg>`;
  e.append(h('span.front__s', { style: ic.startsWith('it-') ? {} : { background: c } }, icon(ic))); return e;
}

export class Biz {
  constructor(ui) { this.ui = ui; this.f = { free: true, kind: null, district: null, max: null }; this.units = []; this.total = 0; this.page = 0; this.wait = 0; this.known = new Map(); this.mine = null; this.L = LIM; }
  list(page = 0) { const f = this.f; this.wait = page + 1; this.ui.send('biz', { cmd: 'list', page, ...(f.free ? { free: true } : {}), ...(f.kind ? { kind: f.kind } : {}), ...(f.district ? { district: f.district } : {}), ...(f.max ? { max: Number(f.max) } : {}) }); }
  msg(m) {
    this.mine = m.mine || []; this.pending = m.pending || []; this.L = { ...LIM, ...m.limits }; if (m.kinds) this.kinds = m.kinds; if (m.districts?.length) this.districts = m.districts; for (const u of m.units || []) this.known.set(u.id, { ...this.known.get(u.id), ...u });
    if (this.wait && m.page === this.wait - 1) { this.units = m.page ? this.units.concat(m.units || []) : m.units || []; this.total = m.total || 0; this.page = m.page; this.wait = 0; this.loaded = true; }
    else if (this.ui.win.name === 'biz') this.list();         // the answer to a decision comes without my filter: ask again with it
    this._soft();
  }
  shop(m) { this.S = m; if (this.ui.win.name === 'bizshop') this.ui.win.refresh('bizshop'); else this.ui.open('bizshop'); }
  _soft() { const w = this.ui.win.cur, a = document.activeElement; if (!w || !['biz', 'premise', 'mybiz'].includes(w.name)) return; if (w.body?.contains(a) && /^(INPUT|SELECT)$/.test(a.tagName)) { a.addEventListener('blur', () => setTimeout(() => this.ui.win.refresh(w.name), 150), { once: true }); return; } this.ui.win.refresh(w.name); }
  send(cmd, o) { this.ui.send('biz', { cmd, ...o }); }
}

const waiting = (ui) => ui.prop.waiting.filter((a) => a.kind === 'business');

// ── premises of the city and my businesses ──────────────────────────────────
function biz(ui, w, arg) {
  const B = ui.biz_; if (arg && arg !== 'mine' && !w.jumped) { w.jumped = true; return void ui.open('premise', arg); }
  if (!w.asked) { w.asked = true; B.list(); ui.send('city', { cmd: 'my' }); } w.tab ||= arg === 'mine' || B.mine?.length ? 'mine' : 'free';
  w.fill({ title: 'Своё дело', extra: coins(ui.money, 'coins--own'), tabs: [['free', 'Помещения', 'key'], ['mine', 'Мои дела', 'briefcase', B.mine?.length || null]], body: w.tab === 'mine' ? mine(ui, w, B) : premises(ui, w, B) });
}
function premises(ui, w, B) {
  const f = B.f, set = (k) => (v) => { f[k] = v; w.body.scrollTop = 0; B.list(); }, sig = `${B.kinds?.length}|${B.districts?.length}`;
  if (!w.filter || w.sig !== sig) {
    w.sig = sig; const pocket = Math.floor(ui.money || 0);
    w.filter = h('div', seg([['free', 'Свободные'], ['all', 'Все']], f.free ? 'free' : 'all', (v) => set('free')(v === 'free'), 'Какие показать'), h('div.filter.filter--3',
      pick('Вид', [[null, 'Любое дело'], ...(B.kinds || Object.keys(KINDS)).map((k) => [k, kindOf(k)[0]])], f.kind, set('kind')),
      B.districts ? pick('Район', [[null, 'Все районы'], ...B.districts.map((d) => [d.id, d.name])], f.district, set('district')) : null,
      B.districts ? pick('Цена', [[null, 'Любая цена'], ...(pocket >= 7000 ? [[pocket, 'Мне по карману']] : []), ...[10000, 15000, 20000].map((n) => [n, `До ${fmt(n)}`])], f.max, set('max')) : null));
  }
  const L = B.units;
  return [w.filter, !B.loaded ? empty('key', 'Смотрим помещения', 'Секунду.') : !L.length ? empty('key', 'Ничего не нашлось', 'Попробуйте другой район или вид дела.') : [h('p.muted.small.told', `${fmt(B.total)} ${plural(B.total, 'помещение', 'помещения', 'помещений')}, можно снять или купить`),
    h('div.homes', L.map((u) => h('button.homecard', { click: () => ui.open('premise', u.id) }, h('span.homecard__art', front(u.kind), h('span.homecard__price', coins(u.price))),
      h('span.homecard__t', h('b', label(u)), h('small', [street(u), u.district].filter(Boolean).join(', ')), h('span.tagcs', u.owner ? h('span.tagc', townNo({ id: u.owner }) === ui.people.me ? 'Ваше' : 'Занято') : u.held ? h('span.tagc.wait', 'Ждёт ответа') : h('span.tagc', `аренда ${fmt(u.rentPerWeek)} в неделю`), !u.owner && !u.held && u.price + B.L.workingCapital <= ui.money ? h('span.tagc.can', icon('check'), 'Хватает') : null))))),
    L.length < B.total ? h('div.row', { style: { marginTop: '12px' } }, btn(B.wait ? 'Загружаем' : 'Показать ещё', () => { B.list(B.page + 1); w.render(w, w.arg); }, { kind: 'quiet', disabled: Boolean(B.wait) })) : null]];
}
function mine(ui, w, B) {
  if (!B.mine) return empty('briefcase', 'Открываем книги', 'Секунду.'); const A = waiting(ui);
  return [A.map((a) => h('div.li.app', h('span.pic.wood', icon('clock')), h('div.grow', h('h4', a.title), h('p', `Ждёт губернатора, ответ до ${day(a.until)}`)), a.amount ? coins(a.amount) : null)),
    B.mine.length ? h('div.homes', B.mine.map((b) => { const u = { ...B.known.get(b.id), ...b }, d = b.day || {}; return h('button.homecard', { click: () => ui.open('mybiz', b.id) }, h('span.homecard__art', front(u.kind), h('span.homecard__price', coins(b.balance))), h('span.homecard__t', h('b', label(u)), h('small', street(u)), h('span.tagcs', h('span.tagc', b.rent ? 'Аренда' : 'Собственность'), b.broke ? h('span.tagc.wait', 'В кассе пусто') : !goodsOf(b) ? h('span.tagc.wait', 'Полки пустые') : h('span.tagc.can', `сегодня +${fmt(d.rev || 0)}`)))); }))
      : A.length ? null : empty('briefcase', 'Своего дела пока нет', `Снимите или купите помещение, закажите товар и получайте прибыль. Вести можно не больше ${B.L.maxPerPlayer} дел.`, btn('Выбрать помещение', () => { w.tab = 'free'; w.render(w, w.arg); }, { ic: 'key' }))];
}
const goodsOf = (b) => Object.values(b.stock || {}).reduce((s, n) => s + n, 0);

// ── one place to rent or to buy ─────────────────────────────────────────────
function premise(ui, w, id) {
  const B = ui.biz_, own = B.mine?.some((b) => b.id === id); if (own) return void ui.open('mybiz', id);
  const u = B.known.get(id); if (!u) { if (!w.asked) { w.asked = true; B.send('unit', { id }); w.late = setTimeout(() => { w.gone = true; if (ui.win.cur === w) ui.win.refresh('premise'); }, 4000); } return void w.fill({ title: 'Помещение', body: w.gone ? empty('key', 'Найдите его в списке', 'Выберите вид дела, район и улицу.', btn('Открыть список', () => ui.open('biz'), { ic: 'key' })) : empty('key', 'Достаём бумаги', 'Секунду.') }); }
  const K = kindOf(u.kind), L = B.L, cap = L.workingCapital, rent = w.way !== 'buy', down = u.rentPerWeek * L.rentDepositWeeks, first = rent ? down : u.price, lack = first + cap - Math.floor(ui.money || 0), free = !u.owner && !u.held, again = () => w.render(w, w.arg);
  const way = (k, t, big, small) => h('button', { role: 'radio', 'aria-checked': String((rent ? 'rent' : 'buy') === k), cls: (rent ? 'rent' : 'buy') === k ? 'on' : '', click: () => { w.way = k; w.sure = false; again(); } }, h('span', t), h('b', fmt(big)), h('span', small));
  const ask = w.sure ? sure(rent ? `Снять за ${money(first)}?` : `Купить за ${money(first)}?`, 'Монеты отложим, а заявку подтвердит губернатор. Если он откажет, вернём всё до монеты.', rent ? 'Снять' : 'Купить', () => { B.send(rent ? 'rent' : 'buy', { id, op: w.op }); ui.send('city', { cmd: 'my' }); w.sure = false; u.held = true; again(); }, () => { w.sure = false; again(); }) : null;
  w.fill({ title: K[0], extra: coins(ui.money, 'coins--own'), body: [h('div.house-hero.tall', front(u.kind)), h('h3.lot__a', label(u)), h('p.muted.small', [street(u), u.district].filter(Boolean).join(', ')),
    !free ? h('p.own.wide', icon(u.held ? 'clock' : 'info'), u.held ? 'Заявку на это помещение рассматривает губернатор' : 'Здесь уже работает чужое дело') : [h('div.terms.terms--2', { role: 'radiogroup', 'aria-label': 'Как взять' }, way('rent', 'Снять', down, `вперёд за ${L.rentDepositWeeks} ${plural(L.rentDepositWeeks, 'неделю', 'недели', 'недель')}`), way('buy', 'Купить', u.price, 'насовсем')), ask],
    h('dl.facts', h('dt', 'Что продавать'), h('dd', K[3]), h('dt', rent ? 'Аренда' : 'Налог'), h('dd', rent ? `${money(u.rentPerWeek)} в неделю` : 'раз в неделю'), h('dt', 'Продавец'), h('dd', `${money(u.clerkPerDay)} в день`), h('dt', 'Открыто'), h('dd', `с ${L.open[0]} до ${L.open[1]} часов`)),
    free ? h('p.note', icon('coin'), `На счету должно остаться ещё ${money(cap)} на первый товар. Стартовые монеты здесь не подходят, только заработанные.`) : null],
  foot: w.sure ? null : !free ? (u.x != null ? h('div.row', btn('Показать на карте', () => ui.locate({ x: u.x, z: u.z, label: label(u) }), { kind: 'quiet', ic: 'pin' })) : null) : h('div.row', btn(lack > 0 ? `Не хватает ${fmt(lack)}` : rent ? `Снять за ${fmt(first)}` : `Купить за ${fmt(first)}`, () => { w.sure = true; w.op = opId(); again(); w.body.querySelector('.sure')?.scrollIntoView({ block: 'center' }); }, { ic: lack > 0 ? null : 'coin', disabled: lack > 0 }), u.x != null ? h('button.btn.btn--quiet.btn--ic', { 'aria-label': 'Показать на карте', click: () => ui.locate({ x: u.x, z: u.z, label: label(u) }) }, icon('pin')) : null) });
}

// ── running it ──────────────────────────────────────────────────────────────
function mybiz(ui, w, id) {
  const B = ui.biz_, b = B.mine?.find((x) => x.id === id); if (!B.mine && !w.asked) { w.asked = true; B.list(); }
  if (!b) return void w.fill({ title: 'Своё дело', body: B.mine ? empty('briefcase', 'Дело закрыто', 'Остаток кассы вернулся к вам.', btn('К списку', () => ui.open('biz'), { kind: 'quiet' })) : empty('briefcase', 'Открываем книги', 'Секунду.') });
  const u = { ...B.known.get(id), ...b }, again = () => w.render(w, w.arg); w.tab ||= goodsOf(b) || b.balance < 1 ? 'till' : 'goods';
  const [body, foot] = w.tab === 'goods' ? shelf(ui, w, B, b, again) : w.tab === 'staff' ? staff(ui, w, B, u, again) : till(ui, w, B, u, again);
  w.fill({ title: label(u), extra: coins(b.balance), tabs: [['till', 'Касса', 'coin'], ['goods', 'Товар', 'basket'], ['staff', 'Люди', 'users']], body, foot });
}
function till(ui, w, B, b, again) {
  const L = B.L, d = b.day || {}, rev = d.rev || 0, cost = d.cost || 0, top = Math.max(rev, cost, 1), have = Math.floor(ui.money || 0), left = Math.max(0, L.withdrawPerDay - (d.out || 0)), most = w.put ? have : Math.min(b.balance, left), bill = b.bill ?? (b.rent ? b.rentPerWeek : null), early = b.sellAt && b.sellAt * 1000 > Date.now();
  const steps = [...new Set([100, 500, 1000, most])].filter((n) => n > 0 && n <= most).sort((x, y) => x - y).slice(-4);
  w.sumEl ||= numField('Сумма', null, (v) => { w.sum = v; w.goBtn.disabled = !(v > 0 && v <= w.most); }); w.most = most;
  w.goBtn = btn(w.put ? 'Положить в кассу' : 'Забрать себе', () => { if (!(w.sum > 0 && w.sum <= w.most)) return; B.send(w.put ? 'deposit' : 'withdraw', { id: b.id, amount: w.sum, op: opId() }); w.sum = 0; w.sumEl.value = ''; again(); }, { ic: 'coin', cls: 'wide', disabled: !(w.sum > 0 && w.sum <= most) });
  return [[b.broke ? h('p.own.wide.bad', icon('info'), `В кассе нет монет на счёт${bill ? ` (${fmt(bill)})` : ''}. Пополните её, иначе помещение вернётся городу.`) : !goodsOf(b) ? h('p.own.wide', icon('basket'), 'Полки пустые: закажите товар, и покупатели придут сами.') : null,
    h('div.sum', h('h3', 'Сегодня'), h('div.flow.flow--big', h('span', 'Продали'), h('b.ok', `${rev ? '+' : ''}${fmt(rev)}`), bar(rev / top, '#5c9430')), h('div.flow.flow--big', h('span', 'Потратили'), h('b', `${cost ? '−' : ''}${fmt(cost)}`), bar(cost / top, '#b06a3a')), b.last ? h('p.muted.small', `За прошлый день ${b.last > 0 ? 'прибыль' : 'убыток'}: ${money(Math.abs(b.last))}.`) : null),
    h('div.sum', h('h3', 'Касса'), seg([['out', 'Забрать'], ['in', 'Положить']], w.put ? 'in' : 'out', (v) => { w.put = v === 'in'; w.sum = 0; w.sumEl.value = ''; again(); }, 'Что сделать'), h('div', { style: { height: '9px' } }), steps.length ? h('div.quick', steps.map((n) => h('button', { click: () => { w.sum = n; w.sumEl.value = String(n); w.goBtn.disabled = false; } }, n === most ? 'Всё' : fmt(n)))) : null, w.sumEl, h('p.muted.small', { style: { margin: '8px 0' } }, w.put ? `У вас ${money(have)}. В дело идут только заработанные монеты.` : b.balance < 1 ? 'Касса пока пустая.' : `Сегодня можно забрать ещё ${money(left)}.`), w.goBtn),
    h('div.sum', h('h3', b.rent ? 'Аренда' : 'Налог на имущество'), h('div.why', h('span', `Спишут из кассы ${day(b.due)}`), bill ? h('b', fmt(bill)) : null)),
    w.sure ? sure(b.rent ? 'Закрыть дело?' : `Продать городу${b.value ? ` за ${money(b.value)}` : ''}?`, 'Остаток кассы вернётся вам, товар с полок пропадёт.', b.rent ? 'Закрыть' : 'Продать', () => { B.send('close', { id: b.id }); w.sure = false; again(); }, () => { w.sure = false; again(); })
      : early ? h('p.muted.small', `Продать помещение можно будет с ${day(b.sellAt)}.`) : h('button.link', { click: () => { w.sure = true; again(); w.body.scrollTop = 1e5; } }, b.rent ? 'Закрыть дело' : 'Продать помещение городу')], null];
}
function shelf(ui, w, B, b, again) {
  const L = B.L, all = goodsOf(b), ids = [...(b.assort || [])].sort((x, y) => Boolean(b.stock[y]) - Boolean(b.stock[x])), it = ids.includes(w.sel) ? itemInfo(w.sel) : null, has = it ? b.stock[w.sel] || 0 : 0, k = it ? b.k?.[w.sel] || 1 : 1;
  const price = (i) => Math.max(1, Math.round((itemInfo(i).price || 0) * (b.k?.[i] || 1))), whole = (n) => Math.max(n, Math.round((it.price || 0) * L.wholesale * n)), room = it ? Math.min(L.shelfPerItem - has, L.shelfTotal - all, 100) : 0, pay = it ? whole(1) : 1, most = Math.max(0, Math.min(room, Math.floor(b.balance / pay))); if (it) w.n = clamp(w.n || 10, 1, Math.max(1, most));
  const setK = (d) => { const n = Math.round(clamp(k + d, L.priceMin, L.priceMax) * 100) / 100; if (n === k) return; b.k = { ...b.k, [w.sel]: n }; B.send('price', { id: b.id, item: w.sel, k: n }); again(); };
  const step = (v, less, more, l1, l2) => h('div.step', h('button', { 'aria-label': l1, click: less }, icon('minus')), h('b', v), h('button', { 'aria-label': l2, click: more }, icon('plus')));
  return [[h('p.muted.small.told', `На полках ${fmt(all)} из ${fmt(L.shelfTotal)}. Закупка дешевле обычной цены, разница ваша.`), h('div.shop-set', h('div.shelf', ids.map((i) => { const x = itemInfo(i), n = b.stock[i] || 0; return h('button.good', { cls: w.sel === i ? 'on' : '', 'aria-pressed': String(w.sel === i), click: () => { w.sel = w.sel === i ? null : i; w.n = 10; again(); if (w.sel) w.body.querySelector('.good.on')?.scrollIntoView({ block: 'nearest' }); } }, icon(itemPicture(i, x.name, x.kind), 'big'), n ? h('b.good__n', { 'aria-label': `На полке ${n}` }, n) : null, h('div.good__board'), h('span.good__name', x.name), h('span.good__tag', coins(price(i)))); })))],
    it ? h('div.podium.podium--ctl', h('div.podium__t', h('span.pic', icon(itemPicture(w.sel, it.name, it.kind), 'big')), h('div.grow', h('h3', it.name), h('p', has ? `На полке ${has} из ${L.shelfPerItem}` : 'На полке нет')), h('button.x', { 'aria-label': 'Закрыть', click: () => { w.sel = null; again(); } }, icon('close'))),
      h('div.ctl', h('span', 'Цена для покупателей', h('small', k > 1.05 ? 'выше обычной, покупают реже' : k < 0.95 ? 'ниже обычной, берут охотнее' : 'обычная')), step(fmt(price(w.sel)), () => setK(-0.1), () => setK(0.1), 'Дешевле', 'Дороже')),
      h('div.ctl', h('span', 'Заказать', h('small', `по ${fmt(pay)} за штуку`)), step(w.n, () => { w.n -= w.n > 10 ? 5 : 1; again(); }, () => { w.n = Math.min(Math.max(1, most), w.n + (w.n >= 10 ? 5 : 1)); again(); }, 'Меньше', 'Больше')),
      h('div.row', btn(room < 1 ? 'Полка полная' : most < 1 ? 'В кассе не хватает монет' : `Заказать за ${fmt(whole(w.n))}`, () => { B.send('stock', { id: b.id, item: w.sel, qty: w.n }); again(); }, { ic: most > 0 ? 'basket' : null, disabled: most < 1 }), most < 1 && room > 0 ? btn('Пополнить', () => { w.tab = 'till'; w.put = true; again(); }, { kind: 'quiet' }) : null)) : null];
}
function staff(ui, w, B, b, again) {
  const L = B.L, T = Object.entries(b.staff || {}), F = ui.people.data?.friends || [], full = T.length >= L.maxStaff, who = (p) => { const no = townNo({ id: p }), f = F.find((x) => x.no === no); return b.names?.[p] || (f ? nick(f) : `Игрок № ${no}`); }; w.wage = clamp(w.wage || 45, L.wageMin, L.wageMax);
  if (!w.fr) { w.fr = true; ui.people.ask('list'); } const pool = F.filter((f) => !T.some(([p]) => townNo({ id: p }) === f.no));
  return [[h('div.li.clerk', h('span.pic.wood', icon('basket')), h('div.grow', h('h4', 'Продавец'), h('p', [b.clerkPerDay ? `${money(b.clerkPerDay)} в день. ` : '', 'Без него и без работников покупатели уйдут ни с чем.'])), h('button.tog', { role: 'switch', 'aria-checked': String(Boolean(b.clerk)), 'aria-label': 'Продавец', click: () => { b.clerk = !b.clerk; B.send('clerk', { id: b.id, on: b.clerk }); again(); } })),
    h('div.sum', h('h3', `Работники, ${T.length} из ${L.maxStaff}`), T.length ? T.map(([p, wage]) => w.fire === p ? sure(`Уволить: ${who(p)}?`, 'Он больше не сможет выходить на смены здесь.', 'Уволить', () => { B.send('fire', { id: b.id, who: p }); w.fire = null; again(); }, () => { w.fire = null; again(); }) : h('div.why', h('span', who(p), h('small', `${wage} ${plural(wage, 'монета', 'монеты', 'монет')} в час`)), h('button.link', { click: () => { w.fire = p; again(); } }, 'Уволить'))) : h('p.muted.small', 'Игрок на смене приводит покупателей. Платите ему из кассы только за отработанные часы.')),
    full ? h('p.note', icon('info'), `Больше ${L.maxStaff} работников взять нельзя.`) : h('div.sum', h('h3', 'Позвать друга'), pool.length ? [h('div.ctl.ctl--in', h('span', 'Монет в час'), h('div.step.step--in', h('button', { 'aria-label': 'Меньше', click: () => { w.wage -= 5; again(); } }, icon('minus')), h('b', w.wage), h('button', { 'aria-label': 'Больше', click: () => { w.wage += 5; again(); } }, icon('plus')))),
      pool.slice(0, 30).map((f) => h('div.why', h('span', nick(f), h('small', f.online ? 'сейчас в городе' : 'спит дома')), btn('Нанять', () => { B.send('hire', { id: b.id, who: `p:${f.no}`, wage: w.wage }); again(); }, { cls: 'btn--sm', kind: 'quiet' })))] : [h('p.muted.small', F.length ? 'Все ваши друзья уже работают здесь.' : 'Здесь появятся ваши друзья. Добавить их можно по номеру.'), btn('Найти друзей', () => ui.open('online', 'friends'), { kind: 'quiet', ic: 'heart', cls: 'wide' })])], null];
}

// ── buying in the shop of another player ────────────────────────────────────
function bizshop(ui, w, id) {
  const S = ui.biz_.S; if (id && S?.id !== id) { if (!w.asked) { w.asked = true; ui.biz_.send('shop', { id }); } return void w.fill({ title: 'Магазин', body: empty('basket', 'Заходим', 'Секунду.') }); } if (!S) return;
  const I = S.items || [], it = I.find((x) => x.id === w.sel), shut = S.open === false, max = it ? clamp(Math.min(it.stock, Math.floor(ui.money / Math.max(1, it.price))), 1, 20) : 1, again = () => w.render(w, w.arg); w.n = clamp(w.n || 1, 1, max); const broke = it && it.price * w.n > ui.money;
  w.fill({ title: label(S), extra: coins(ui.money, 'coins--own'), body: [shut ? h('p.own.wide', icon('clock'), `Сейчас закрыто, открывается в ${ui.biz_.L.open[0]} часов`) : S.here === false && I.length ? h('p.own.wide', icon('info'), 'Купить можно только в самой лавке. Отсюда видно товар и цены.') : null, I.length ? h('div.shelf', I.map((x) => h('button.good', { cls: `${w.sel === x.id ? 'on' : ''} ${x.price > ui.money ? 'poor' : ''}`, 'aria-pressed': String(w.sel === x.id), click: () => { w.sel = x.id; w.n = 1; again(); } }, icon(itemPicture(x.id, x.name, itemInfo(x.id).kind), 'big'), h('div.good__board'), h('span.good__name', x.name), h('span.good__tag', coins(x.price))))) : empty('basket', 'Полки пусты', 'Хозяин ещё не привёз товар.')],
    foot: it || S.here === false && I.length ? h('div.buy', it ? h('div.grow', h('h4', it.name), h('p', `В наличии: ${it.stock}`)) : h('div.grow'), S.here === false ? null : h('div.step', h('button', { 'aria-label': 'Меньше', click: () => { w.n = Math.max(1, w.n - 1); again(); } }, icon('minus')), h('b', w.n), h('button', { 'aria-label': 'Больше', click: () => { w.n = Math.min(max, w.n + 1); again(); } }, icon('plus'))), S.here === false ? (S.x != null ? btn('Путь к лавке', () => ui.locate({ x: S.x, z: S.z, label: label(S) }), { ic: 'pin' }) : null) : btn(broke ? 'Не хватает' : `Купить, ${fmt(it.price * w.n)}`, () => ui.biz_.send('purchase', { id: S.id, item: it.id, qty: w.n, op: opId() }), { ic: broke ? null : 'coin', disabled: shut || broke })) : null });
}

export const BIZ_SCREENS = { biz, premise, mybiz, bizshop };
