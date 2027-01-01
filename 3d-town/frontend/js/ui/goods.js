/**
 * Things worth saving for (backend/sim/goods.py). Shown is only what the server lists in `live`:
 * groups or single goods that already do something in the world. Without that list there is no shop.
 */
import { h, icon, btn, coins, bar, fmt, plural } from './dom.js';
import { goodsPic, WORKS } from './goods-art.js';
import { opId, numField, empty, sure, day } from './property.js';
import { t } from '../i18n.js';

/** Names and rooms of the furniture come from the table the builder of rooms uses (shared/furnish.json). */
let furnP = null; const furn = () => (furnP ||= fetch('/shared/furnish.json').then((r) => (r.ok ? r.json() : null)).catch(() => null));

const GROUPS = [['furniture', 'Мебель', 'it-armchair'], ['garden', 'Двор и сад', 'it-plant'], ['renovation', 'Ремонт', 'it-paint'], ['fashion', 'Мода', 'shirt'], ['vehicles', 'На колёсах', 'arrow'], ['pets', 'Питомцы', 'heart'], ['named', 'Моё имя в городе', 'star3'], ['events', 'Праздники', 'cheer'], ['projects', 'Строим вместе', 'crest']];
export class Goods {
  constructor(ui) { this.ui = ui; this.list = null; this.mine = { own: {}, sets: [], reno: {} }; }
  goods(m) { this.list = m; this.ensure(); this._soft(); }
  goodsMine(m) { this.mine = m; if (m.wish !== undefined) this.ui.prop.wishFrom(m.wish, m.wish && this.find(m.wish)); this._soft(); }
  /** Once: what works in the world now, what I have, my wish. */
  ensure() { if (!this.asked) { this.asked = true; this.ui.send('goods', { cmd: 'list' }); } if (!this.furn && this.live('furniture')) furn().then((f) => { if (f && !this.furn) { this.furn = f; this._soft(); } }); }
  _soft() { const w = this.ui.win.cur; if (w?.name === 'goods' && !w.body.contains(document.activeElement?.closest?.('input'))) this.ui.win.refresh('goods'); for (const n of ['menu', 'me']) this.ui.win.refresh(n); }
  live(group, id) { const L = this.list?.live; return Array.isArray(L) && (L.includes(group) || (id ? L.includes(id) : L.some((x) => String(x).startsWith(`${group}:`)))); }
  /** Goods of a group, all with name and price; one without a Russian name is not ready for the window. */
  of(g) {
    const m = this.list; if (!m) return [];
    if (g === 'furniture') return (m.furniture || []).filter((x) => this.live(g, `furniture:${x.id}`)).map((x) => ({ ...x, name: x.name || this.furn?.kinds?.[x.id]?.name, room: this.furn?.kinds?.[x.id]?.group, id: `furniture:${x.id}`, tiers: m.tiers })).filter((x) => x.name);
    if (g === 'fashion') return (m.fashion || []).flatMap((c) => c.pieces.map((p) => ({ id: `fashion:${c.id}:${p.id}`, name: p.name, price: p.price, max: 1, set: c.name, until: c.until }))).filter((x) => this.live(g, x.id));
    if (g === 'projects') return this.live(g) ? (m.projects || []).filter((p) => !p.done || p.donors?.length) : [];
    if (g === 'renovation') return this.live(g) && Object.keys(this.mine.reno || {}).length ? (m.renovation || []) : [];
    return (m[g] || []).filter((x) => this.live(g, x.id));
  }
  groups() { return GROUPS.filter(([g]) => this.of(g).length); }
  find(id) { if (id.startsWith('estate:')) return null; const g = id.split(':')[0], x = this.of(g).find((y) => id === y.id || id.startsWith(`${y.id}:`)); if (!x) return null; const t = x.tiers?.find((q) => id.endsWith(`:${q.id}`)); return { id, name: x.name, price: Math.round(x.price * (t?.k || 1)) }; }
}

const LINES = { garden: 'Для своего двора', vehicles: 'По городу быстрее', pets: 'Друг, который ждёт дома', named: 'Ваше имя увидит каждый прохожий', events: 'Праздник для друзей' };
const chips = (list, on, pick, cls, label) => h(`div.${cls}`, { role: 'tablist', 'aria-label': label }, list.map(([id, name, ic]) => { const b = h('button', { role: 'tab', cls: id === on ? 'on' : '', 'aria-selected': String(id === on), click: () => pick(id) }, ic ? icon(ic) : null, name); if (id === on) requestAnimationFrame(() => { const p = b.parentElement; if (p) p.scrollLeft = b.offsetLeft - (p.clientWidth - b.offsetWidth) / 2; }); return b; }));
const tiersEl = (tiers, tier, price, pick) => h('div.tiers', { role: 'radiogroup', 'aria-label': 'Качество' }, tiers.map((t) => h('button', { role: 'radio', 'aria-checked': String(t === tier), cls: t === tier ? 'on' : '', click: () => pick(t.id) }, h('b', t.name.replace(' работа', '')), price ? h('span', fmt(price * t.k)) : null)));
/** The chosen thing: picture, name, a star «Коплю на это», then what is needed to decide. */
const podium = (ui, { pic, name, sub, price, wish }, ...more) => { const on = wish && ui.prop.wish?.id === wish; return h('div.podium', h('div.podium__t', pic, h('div.grow', h('h3', name), sub ? h('p', sub) : null, price ? coins(price) : null), wish ? h('button.star', { cls: on ? 'on' : '', 'aria-pressed': String(on), 'aria-label': on ? 'Больше не коплю на это' : 'Коплю на это', click: () => ui.prop.setWish(on ? null : { id: wish, name, price }) }, icon(on ? 'star3' : 'star'), h('span', on ? 'Коплю' : 'Копить')) : null), more); };

function goods(ui, w, tab) {
  const G = ui.shopG, T = G.groups(), again = () => w.render(w, w.arg); G.ensure(); if (!w.asked) { w.asked = true; ui.send('goods', { cmd: 'list' }); }
  if (!T.length) return void w.fill({ title: 'Для дома', body: empty('basket', G.list ? 'Полки пока пустые' : 'Открываем магазин', G.list ? 'Сейчас купить здесь нечего.' : 'Секунду.') });
  w.grp ||= tab && T.some(([g]) => g === tab) ? tab : T[0][0]; if (!T.some(([g]) => g === w.grp)) w.grp = T[0][0];
  const all = G.of(w.grp), strip = chips(T, w.grp, (g) => { w.grp = g; w.sel = null; w.ask = false; w.sumEl = null; w.give = null; w.body.scrollTop = 0; again(); }, 'aisles', 'Отделы');
  if (w.grp === 'projects') return projects(ui, w, all, strip, again);
  if (w.grp === 'renovation') return works(ui, w, G, all, strip, again);
  // furniture stands by rooms, clothes by collections
  const rooms = w.grp === 'furniture' ? (G.furn?.groups || []).filter((r) => all.some((x) => x.room === r.id)) : []; if (rooms.length && !rooms.some((r) => r.id === w.room)) w.room = (all.find((x) => x.id === w.sel) || {}).room || rooms[0].id;
  const L = rooms.length ? all.filter((x) => x.room === w.room) : all, own = G.mine.own || {}, wish = ui.prop.wish?.id || '';
  const sel = L.find((x) => x.id === w.sel), tier = sel?.tiers ? sel.tiers.find((t) => t.id === w.tier) || sel.tiers[0] : null, gid = sel && (tier ? `${sel.id}:${tier.id}` : sel.id), price = sel ? Math.round(sel.price * (tier?.k || 1)) : 0, lack = price - ui.money, full = sel && !tier && sel.max && (own[gid] || 0) >= sel.max;
  const has = (x) => Object.entries(own).reduce((s, [k, q]) => (k === x.id || k.startsWith(`${x.id}:`) ? s + q : s), 0);
  const tile = (x) => { const n = has(x), star = wish === x.id || wish.startsWith(`${x.id}:`); return h('button.good', { cls: `${w.sel === x.id ? 'on' : ''} ${x.price > ui.money ? 'poor' : ''}`, 'aria-pressed': String(w.sel === x.id), click: () => { w.sel = w.sel === x.id ? null : x.id; w.ask = false; again(); if (w.sel) w.body.querySelector('.good.on')?.scrollIntoView({ block: 'nearest' }); } }, h('span.good__pic', goodsPic(x.id, x.name), n ? h('b.good__n', { 'aria-label': `У вас ${n}` }, n) : null, star ? icon('star3', 'good__star') : null), h('div.good__board'), h('span.good__name', { cls: /\S{14}/.test(x.name) ? 'long longer' : /\S{12}/.test(x.name) ? 'long' : '' }, x.name), h('span.good__tag', coins(x.price))); };
  const sets = w.grp === 'fashion' ? [...new Set(L.map((x) => x.set))] : [null], limit = ui.prop.report?.threshold;
  const buy = () => { ui.send('goods', { cmd: 'buy', id: gid, n: 1, op: w.op }); w.ask = false; again(); };
  w.fill({ title: 'Для дома', extra: coins(ui.money, 'coins--own'), body: [strip, h('div.row', { style: { marginBottom: '8px', justifyContent: 'flex-end' } }, btn(t('stars.btn'), () => ui.open('stars'), { kind: 'quiet', cls: 'btn--sm', ic: 'star3' })), rooms.length > 1 ? chips(rooms.map((r) => [r.id, r.name]), w.room, (r) => { w.room = r; w.sel = null; w.ask = false; w.body.scrollTop = 0; again(); }, 'rooms', 'Комнаты') : null, wish && !sel ? ui.prop.wishEl() : null,
    sets.map((s) => { const P = s ? L.filter((x) => x.set === s) : L, n = s ? P.filter((x) => own[x.id]).length : 0; return h('section.shop-set', s ? h('div.set-h', h('h3', s), h('div.setdots', { role: 'img', 'aria-label': `Собрано ${n} из ${P.length}` }, P.map((x) => h('i', { cls: own[x.id] ? 'on' : '' }))), h('p', P[0].until ? `В продаже до ${day(P[0].until)}` : `Собрано ${n} из ${P.length}`)) : null, h('div.shelf', P.map(tile))); })],
    foot: !sel ? null : w.ask ? sure(`Купить за ${fmt(price)} ${plural(price, 'монету', 'монеты', 'монет')}?`, limit && price > limit ? `«${sel.name}» — дорогая покупка, её подтвердит губернатор. Монеты отложим, при отказе вернём.` : `${sel.name}${tier ? `, качество: ${tier.name.toLowerCase()}` : ''}. После покупки останется ${fmt(ui.money - price)}.`, 'Купить', buy, () => { w.ask = false; again(); })
      : podium(ui, { pic: goodsPic(sel.id, sel.name, true), name: sel.name, sub: sel.set || (has(sel) ? `У вас уже есть: ${has(sel)}` : sel.tiers ? null : LINES[w.grp]), price, wish: gid },
        sel.tiers ? tiersEl(sel.tiers, tier, sel.price, (id) => { w.tier = id; again(); }) : null, h('div.row', btn(full ? 'Уже есть' : lack > 0 ? `Не хватает ${fmt(lack)}` : 'Купить', () => { w.ask = true; w.op = opId(); again(); }, { ic: full || lack > 0 ? null : 'basket', disabled: full || lack > 0 }))) });
}
function works(ui, w, G, L, strip, again) {
  if (!ui.prop.mine && !w.est) { w.est = true; ui.prop.list(); }
  const units = Object.keys(G.mine.reno || {}); w.unit = units.includes(w.unit) ? w.unit : units[0]; const at = (id) => ui.prop.mine?.find((x) => x.id === id), u = at(w.unit), m2 = u?.m2, done = G.mine.reno[w.unit] || {}, T = G.list.tiers, sel = L.find((x) => x.id === w.sel), now = (x) => T.find((t) => t.id === done[x.id]);
  const tier = T.find((t) => t.id === w.tier) || T[0], price = sel && m2 ? Math.round(sel.perM2 * m2 * tier.k) : 0, lack = price - ui.money, same = sel && done[sel.id] === tier.id;
  w.fill({ title: 'Для дома', extra: coins(ui.money, 'coins--own'), body: [strip, units.length > 1 ? chips(units.map((i) => [i, at(i)?.address || 'Мой дом']), w.unit, (i) => { w.unit = i; again(); }, 'rooms', 'Мои дома') : u ? h('p.muted.small.told', `${u.address}, ${fmt(m2)} м²`) : null,
    L.filter((x) => !x.only || !u || x.only === u.kind).map((x) => { const t = now(x), k = t ? T.indexOf(t) + 1 : 0; return h('button.pick2', { cls: w.sel === x.id ? 'on' : '', 'aria-pressed': String(w.sel === x.id), click: () => { w.sel = w.sel === x.id ? null : x.id; again(); } }, h('span.pic.wood', icon(WORKS[x.id] || 'hammer')), h('span.grow', h('h4', x.name), h('span.steps', { role: 'img', 'aria-label': t ? `Сейчас: ${t.name}` : 'Ещё не делали' }, T.map((_, i) => h('i', { cls: i < k ? 'on' : '' }))), h('p', t ? t.name : 'Ещё не делали')), m2 ? h('span.lot__p', h('small', 'от'), coins(x.perM2 * m2)) : icon('chevron')); })],
    foot: !sel ? null : podium(ui, { pic: h('span.pic.wood', icon(WORKS[sel.id] || 'hammer')), name: sel.name, sub: 'Ремонт повышает цену дома', price }, tiersEl(T, tier, m2 ? sel.perM2 * m2 : 0, (id) => { w.tier = id; again(); }), h('div.row', btn(same ? 'Уже сделано' : lack > 0 ? `Не хватает ${fmt(lack)}` : 'Начать ремонт', () => ui.send('goods', { cmd: 'renovate', unit: w.unit, work: sel.id, tier: tier.id, op: opId() }), { ic: same || lack > 0 ? null : 'hammer', disabled: lack > 0 || same }))) });
}
function projects(ui, w, L, strip, again) {
  const give = (p) => { const n = Math.min(w.sum || 0, ui.money); if (n < 10) return; ui.send('goods', { cmd: 'donate', id: p.id, n, op: opId() }); w.give = null; w.sumEl = null; ui.send('goods', { cmd: 'list' }); again(); };
  const form = (p) => { w.sumEl ||= numField('Сколько монет', w.sum, (n) => { w.sum = n; }); return [h('div.quick', [50, 200, 500, 1000].filter((n) => n <= ui.money).map((n) => h('button', { click: () => { w.sum = n; w.sumEl.value = String(n); } }, fmt(n)))), w.sumEl, h('div.row', { style: { marginTop: '9px' } }, btn('Назад', () => { w.give = null; w.sumEl = null; again(); }, { kind: 'quiet' }), btn('Помочь', () => give(p), { ic: 'heart' }))]; };
  w.fill({ title: 'Для дома', extra: coins(ui.money, 'coins--own'), body: [strip, h('p.told', 'Большие стройки горожане оплачивают вместе. Имена тех, кто помог, видит весь город.'), L.map((p) => h('div.joint', h('h3', p.name), bar(p.given / p.goal, p.done ? '#5c9430' : '#e0962a', 'wish__bar'), h('div.joint__n', h('b', fmt(p.given)), h('span', p.done ? 'собрано, спасибо!' : `из ${fmt(p.goal)}`)),
    p.donors?.length ? h('p.small.muted', `Помогли: ${p.donors.slice(0, 5).map((d) => `${d.name} (${fmt(d.n)})`).join(', ')}`) : null, p.done ? null : w.give === p.id ? form(p) : h('div.row', { style: { marginTop: '10px' } }, btn('Помочь монетами', () => { w.give = p.id; w.sumEl = null; w.sum = 0; again(); }, { kind: 'quiet', ic: 'heart' }))))] });
}
export const GOODS_SCREENS = { goods };
