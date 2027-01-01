/**
 * Earning a living: jobs near the player, what a day costs, the bill, the debt, the free meal. Messages: docs/ECONOMY.md (`living`, `crew` offers).
 * The governor's page about the town workers is not here: it is js/ui/crew.js, loaded only by his cabinet.
 */
import { h, icon, btn, coins, bar, plural, fmt, seg } from './dom.js';
import { distText } from './data.js';
import { ITEMS, GLYPHS, PICTURES, itemPicture } from './icons.js';
import { money, empty } from './property.js';
import { showKnock } from './talk.js';

let icons = {}; // job → icon, from the same table as the job board
const loadIcons = (done) => { loadIcons.p ||= fetch('/shared/careers.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({})).then((d) => { const J = d.jobs || {}; for (const [k, j] of Array.isArray(J) ? J.map((x) => [x.id, x]) : Object.entries(J)) icons[k] = j.icon; done(); }); };
const drawn = (id) => icon(ITEMS[id] ? `it-${id}` : GLYPHS[id] || PICTURES[id] ? id : itemPicture(id, ''));
const days = (n) => `${n} ${plural(n, 'день', 'дня', 'дней')}`, hrs = (n) => `${n} ${plural(n, 'час', 'часа', 'часов')}`;
/** «Денег хватит на 6 дней» */
export const lasts = (d) => (d < 1 ? 'Денег не хватит и на день' : d >= 30 ? 'Денег хватит надолго' : `Денег хватит на ${days(Math.floor(d))}`);
const tone = (d) => (d < 1.5 ? 'bad' : d < 3.5 ? 'low' : 'fine');

/** «около 161 монеты», but «около 160 монет» */
const near = (n) => (n % 10 === 1 && n % 100 !== 11 ? 'монеты' : 'монет');

export class Living {
  constructor(ui) { this.ui = ui; this.s = null; this.near = null; this.at = 0; }
  ask(force) { if (!force && Date.now() - this.at < 2500) return; this.at = Date.now(); this.ui.send('living', { cmd: 'state' }); this.ui.send('crew', { cmd: 'offers' }); loadIcons(() => this._soft()); }
  living(m) { if (m.what === 'warn') return this._warn(m); this.s = m; if (!this.near && m.jobs) this.near = m.jobs; this._soft(); }
  offers(m) { this.near = m.jobs || []; this._soft(); const M = this.ui.bigMap; if (M?.cv && M.only === 'work' && !M.flag && !M.tip.firstChild) M.pick('work', true); }
  _soft() { for (const n of ['living', 'money']) this.ui.win.refresh(n); }
  get jobs() { return this.near || this.s?.jobs || null; }
  go(j) { if (j.here) { this.ui.win.close(); this.ui.send('job', { cmd: 'start', id: j.job }); } else this.ui.locate({ x: j.x, z: j.z, label: j.placeName }); }
  /** Money runs low: a knock with the way to work instead of the plain line with the same words. */
  _warn(m) {
    const ui = this.ui, j = m.jobs?.find((x) => x.easy) || m.jobs?.[0]; if (this.s) this.s.days = m.days; const mine = Date.now() - (this.knockAt || 0) < 60000; if (!j || (ui.knock && !mine) || ui.jobsUI?.busy?.()) return;
    for (const t of ui.hud.toasts.children) if (t._k === m.text) t.remove();
    ui.win.whenFree(() => { if (ui.knock) return; this.knockAt = Date.now(); showKnock(ui, { calm: true, title: m.days < 0.5 ? 'Монеты почти кончились' : m.days <= 1.5 ? 'Монет осталось на день' : `Монет осталось на ${days(Math.round(m.days))}`, text: `Есть работа: ${j.title.toLowerCase()}, ${j.here ? 'вы уже на месте' : `до места ${distText(j.dist)}`}. За смену около ${fmt(j.shiftPay)} ${near(j.shiftPay)}${j.easy ? ', возьмут сразу' : ''}.`, ic: 'briefcase', sec: 40, yes: j.here ? 'Выйти на смену' : 'Идти туда', no: 'Позже', onYes: () => this.go(j) }); });
  }
  /** One line for the money window. */
  row() { const s = this.s; return s ? h('button.days', { cls: `days--row ${tone(s.days)}`, click: () => this.ui.open('living', 'cost') }, h('span.grow', h('b', lasts(s.days)), h('small', `Обычный день стоит ${money(s.perDay)}`)), icon('chevron')) : null; }
}

const pips = (n, of, label) => h('span.pips', { role: 'img', 'aria-label': label }, Array.from({ length: of }, (_, i) => h('i', { cls: i < n ? 'on' : '' })));

function living(ui, w, tab) {
  const L = ui.life; w.tab ||= tab || 'work'; if (!w.asked) { w.asked = true; L.ask(true); }
  const s = L.s;
  w.fill({ title: 'Работа и расходы', extra: coins(ui.money, 'coins--own'), tabs: [['work', 'Работа рядом', 'briefcase'], ['cost', 'Расходы', 'coin']],
    body: [s ? h('div.days', { cls: tone(s.days) }, h('b', lasts(s.days)), pips(Math.min(7, Math.floor(s.days)), 7, `${Math.floor(s.days)}`), h('small', s.days < 1.5 ? 'Одна смена всё поправит. Жильё у вас никто не отнимет.' : s.days < 3.5 ? 'Пора выйти на смену.' : `Если тратить как обычно, ${money(s.perDay)} в день.`)) : null, w.tab === 'cost' ? cost(ui, w, L) : work(ui, w, L)] });
}

function work(ui, w, L) {
  const J = L.jobs; if (!J) return empty('briefcase', 'Ищем работу рядом', 'Секунду.');
  if (!J.length) return empty('briefcase', 'Рядом сейчас никого не ищут', 'Посмотрите все работы города: некоторые открываются утром.');
  if (!J.some((j) => key(j) === w.sel)) w.sel = key(J[0]);
  return [h('div.posts', J.map((j) => {
    const on = key(j) === w.sel;
    return h('div.post', { cls: on ? 'on' : '' }, h('button.post__b', { 'aria-expanded': String(on), click: () => { w.sel = key(j); w.render(w, w.arg); } }, h('span.pic.wood', drawn(icons[j.job] || 'briefcase')),
      h('span.grow', h('b', j.title), h('small', j.placeName), h('small.post__w', icon('pin'), j.here ? 'вы на месте' : distText(j.dist))), h('span.post__p', coins(j.shiftPay), h('small', 'за смену'))),
    on ? h('div.post__x', h('p', j.bot ? [h('b', j.bot), ' уступит вам место на время смены.'] : 'Место свободно.'), j.easy ? h('p.post__easy', icon('check'), 'Возьмут сразу, даже если вы устали и голодны.') : null, btn(j.here ? 'Выйти на смену' : 'Показать дорогу', () => L.go(j), { ic: j.here ? 'check' : 'pin' })) : null);
  })), h('div.row', { style: { marginTop: '12px' } }, btn('Все работы города', () => ui.openJobs(), { kind: 'quiet', ic: 'scroll' }))];
}
const key = (j) => `${j.job}@${j.place}`;

function cost(ui, w, L) {
  const s = L.s; if (!s) return empty('coin', 'Считаем', 'Секунду.');
  const B = s.bill || {}, sum = (B.rent || 0) + (B.utilities || 0) + (B.transport || 0), again = () => w.render(w, w.arg), have = Math.max(0, Math.floor(ui.money || 0)), line = (ic, t, n, sub) => h('div.spend', icon(ic), h('span.grow', t, sub ? h('small', sub) : null), h('b', n));
  const next = Math.max(1, Math.round(s.billIn || 0)), short = have < sum;
  return [debt(ui, w, s, have, again),
    h('div.sum', h('h3', 'Счёт за день'), B.rent ? line('bed', 'Квартира', fmt(B.rent)) : line('goldhome', 'Свой дом', '0', 'платить за квартиру не нужно'), line('lamp', 'Свет, вода и тепло', fmt(B.utilities || 0)), line('it-tram', 'Транспорт', fmt(B.transport || 0)),
      h('div.spend.spend--all', h('span.grow', 'Спишем', h('small', s.billIn < 1 ? 'меньше чем через час' : `через ${hrs(next)} по городским часам, пока вы в игре`)), coins(sum)),
      short ? h('p.note', icon('info'), 'Если монет не хватит, половину недостающего город простит, остальное запишет в долг без процентов. Квартира останется за вами.') : null),
    h('div.sum', h('h3', 'Остальное'), line('food', 'Еда', `около ${fmt(s.food)}`, 'покупаете или готовите сами'), s.side ? line('gift', 'Поручения и находки', `до ${fmt(s.side.left)}`, s.worked ? 'столько ещё можно получить сегодня' : 'без смен с каждым днём всё меньше') : null),
    s.held ? h('div.heldpay', icon('lock'), h('span.grow', h('b', `Вас ждут ${money(s.held)}`), h('small', 'Награду выдадут сразу после следующей смены.')), btn('Работа', () => { w.tab = 'work'; again(); }, { cls: 'btn--sm' })) : null,
    meal(ui, s, again)];
}

function debt(ui, w, s, have, again) {
  if (!s.debt) return null; const can = Math.min(s.debt, have), steps = [...new Set([25, 50, 100, can])].filter((n) => n > 0 && n <= can).sort((a, b) => a - b).slice(-4); if (!steps.includes(w.back)) w.back = null;
  return h('div.sum', h('h3', 'Долг городу'), h('div.why', h('span', 'Осталось вернуть'), h('b.bad', fmt(s.debt))), bar(s.debt / s.debtMax, '#d8483c', 'wish__bar'), h('p.muted.small', { style: { margin: '7px 0 0' } }, `Процентов нет, больше ${fmt(s.debtMax)} долг не бывает.`),
    h('p.lab2', 'Отдавать с каждой зарплаты'), seg(s.plans.map((p) => [p, `${Math.round(p * 100)} %`]), s.plan, (p) => { s.plan = p; ui.send('living', { cmd: 'plan', share: p }); again(); }, 'Часть зарплаты'),
    steps.length ? [h('p.lab2', 'Или вернуть сейчас'), h('div.quick', steps.map((n) => h('button', { cls: w.back === n ? 'on' : '', 'aria-pressed': String(w.back === n), click: () => { w.back = n; again(); } }, n === s.debt ? 'Весь долг' : fmt(n)))), w.back ? btn(`Вернуть ${money(w.back)}`, () => { ui.send('living', { cmd: 'pay', amount: w.back }); w.back = null; again(); }, { ic: 'check', cls: 'wide' }) : null] : null);
}

function meal(ui, s, again) {
  const M = s.meals; if (!M) return null; const P = (M.places || []).filter((p) => p && p.x != null), at = P[0], of = Math.max(3, M.left); if (!P.length && !M.near) return null;
  const say = M.today ? 'Сегодня вы уже обедали. Приходите завтра.' : M.left <= 0 ? 'Выйдите на любую смену, и вас снова накормят.' : M.near ? 'Вы в столовой. Каша и чай готовы.' : `Ближе всего: ${at.name}, ${distText(at.dist)}.`;
  return h('div.sum.meal', h('h3', 'Бесплатный обед'), h('div.meal__r', h('span.pic.wood', icon('it-soup')), h('span.grow', say), pips(Math.max(0, M.left), of, `Осталось обедов: ${M.left}`)),
    M.today || M.left <= 0 ? null : M.near ? btn('Пообедать', () => { ui.send('living', { cmd: 'meal' }); again(); }, { ic: 'pot', cls: 'wide' }) : btn('Показать дорогу', () => ui.locate({ x: at.x, z: at.z, label: `Столовая: ${at.name}`, door: true, meal: true }), { kind: 'quiet', ic: 'pin', cls: 'wide' }));
}

export const LIVING_SCREENS = { living };
