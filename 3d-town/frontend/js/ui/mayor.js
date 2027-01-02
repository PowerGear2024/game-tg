/**
 * Town hall windows (CONTRACT §11, §21): notice board, application form, the governor's cabinet.
 * mountMayor(ui) → { open, ready, mayor, application, board, buildingState, city }. The server checks every command;
 * this file only shows what it sent. All texts of people go through text nodes.
 */
import { h, icon, btn, coins, bar, seg, plural, fmt, setText } from './dom.js';
import { itemInfo, mayorTitle } from './data.js';
import { pic } from './screens.js';
import { houseArt, houseIcon } from './map.js';

const CSS = `
.win--mayor .win__body, .win--board .win__body, .win--permit .win__body { overflow-wrap: anywhere; }
.win--mayor .btn, .win--board .btn, .win--permit .btn { flex-wrap: nowrap; }
.gv { display: grid; gap: 0 26px; } .gv > * { min-width: 0; } .gv__nav { display: none; }
.gv__back { min-height: 44px; margin: -8px 0 2px -4px; display: inline-flex; align-items: center; gap: 6px; font: 800 15px/1 var(--display); color: #2c5f8f; padding: 0 8px 0 2px; }
.gv__page > h3:not(.gv__sec) { font-size: 20px; margin: 2px 0 8px; }
.gv .li .n { font-style: normal; font-weight: 800; font-size: 13px; min-width: 24px; line-height: 24px; text-align: center; padding: 0 7px; border-radius: 12px; background: var(--roof); color: #fff; }
.gv .li > .ic { width: 20px; height: 20px; color: #a5774a; flex: none; }
.gv__sec { font: 800 17px/1.2 var(--display); margin: 20px 0 8px; } .gv__sec:first-child { margin-top: 4px; }
.gv__rows { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 10px 0; } .gv__rows > .btn { flex: 1 1 130px; } .gv__rows > .seg { flex: 1 1 100%; }
.gv textarea, .pm textarea, .ed textarea { width: 100%; display: block; resize: none; min-height: 128px; border-radius: 12px; border: 2px solid #a5774a; background: var(--plaster-hi); color: var(--ink); padding: 11px 13px; font: 600 16px/1.4 var(--text); user-select: text; -webkit-user-select: text; }
.gv textarea.low { min-height: 70px; }
.cnt { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; margin: 14px 0 6px; font-weight: 700; font-size: 14.5px; } .cnt b { font-weight: 600; font-size: 13px; color: var(--ink-2); font-variant-numeric: tabular-nums; } .cnt b.over { color: var(--danger); font-weight: 800; }
.paper { position: relative; background: #fffaf0; color: #3a2112; padding: 24px 20px 18px; margin: 12px 2px 14px; box-shadow: 0 1px 0 #d9c69d, 0 5px 14px rgba(58, 33, 18, .26); border-radius: 2px 2px 16px 2px; }
.paper::before { content: ""; position: absolute; left: 50%; top: 7px; width: 13px; height: 13px; margin-left: -6px; border-radius: 50%; background: radial-gradient(circle at 36% 32%, #ff9a85, #c9472f 52%, #8d2a18); box-shadow: 1px 3px 3px rgba(58, 33, 18, .35); }
.paper h3 { font-size: 22px; line-height: 1.18; text-align: center; } .paper p { white-space: pre-wrap; font-size: 16px; line-height: 1.5; margin-top: 10px; user-select: text; -webkit-user-select: text; overflow-wrap: anywhere; }
.paper footer { margin-top: 14px; font-size: 13.5px; font-weight: 600; color: #75543a; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 14px; } .paper--old { padding: 20px 16px 12px; } .paper--old h3 { font-size: 17px; } .paper--old p { font-size: 14.5px; }
.st { display: inline-flex; align-items: center; gap: 5px; font-weight: 700; font-size: 13.5px; } .st .ic { width: 17px; height: 17px; } .st--pending { color: #8a5a0c; } .st--approved, .st--done { color: #3f7019; } .st--rejected { color: var(--danger); } .st--cancelled { color: var(--ink-2); }
.ap { padding: 13px 0; border-bottom: 1.5px solid var(--line); } .ap:last-child { border-bottom: 0; } .ap__h { display: flex; gap: 12px; align-items: center; } .ap h4 { font-size: 16.5px; } .ap p { font-size: 14px; color: var(--ink-2); } .ap .say { color: var(--ink); margin-top: 7px; font-size: 14.5px; }
.pal { display: grid; gap: 3px; margin: 8px 0 2px; } .pal > span { font-weight: 700; font-size: 14.5px; margin-top: 7px; } .pal > span em { font-style: normal; font-weight: 600; color: var(--ink-2); } .pal .sws { display: grid; grid-template-columns: repeat(auto-fill, 44px); gap: 0; margin: 0 -5px; }
.dots { display: inline-flex; gap: 5px; vertical-align: -4px; } .dots i { width: 18px; height: 18px; border-radius: 50%; background: var(--c); box-shadow: inset 0 0 0 2px rgba(58, 33, 18, .3); }
.bill { display: grid; grid-template-columns: auto 1fr auto; gap: 6px 10px; align-items: center; font-size: 15px; font-weight: 600; padding: 8px 0; } .bill .ic { width: 26px; height: 26px; } .bill b { font-variant-numeric: tabular-nums; } .bill .no { color: var(--danger); }
.ask { background: #ffe1d6; border: 2px solid var(--danger); border-radius: 13px; padding: 14px; margin: 10px 0; } .ask h3 { font-size: 18px; margin-bottom: 6px; } .ask p { margin-bottom: 12px; line-height: 1.4; }
.tax { padding: 12px 0 8px; border-bottom: 1.5px solid var(--line); } .tax:last-of-type { border-bottom: 0; } .tax__h { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; font-weight: 700; } .tax__h b { font: 800 20px/1 var(--display); font-variant-numeric: tabular-nums; }
.tax p { font-size: 13.5px; color: var(--ink-2); } .tax .btn { width: 100%; margin: 4px 0 8px; }
.book { display: grid; grid-template-columns: 1fr auto; gap: 7px 0; font-size: 14.5px; padding: 2px 0 6px; } .book dt { padding-right: 16px; } .book dd { font-weight: 700; font-variant-numeric: tabular-nums; text-align: right; } .book .sum { border-top: 1.5px solid var(--line); padding-top: 7px; font-weight: 800; }
.kassa { font: 900 40px/1 var(--display); letter-spacing: -.02em; display: flex; align-items: center; gap: 9px; margin: 6px 0 4px; font-variant-numeric: tabular-nums; } .kassa .ic { width: 36px; height: 36px; }
.work .bar { background: var(--plaster-lo); height: 11px; margin: 9px 0 5px; }
.pick { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 60px; text-align: left; padding: 8px 10px; border-radius: 13px; } .pick + .pick { margin-top: 2px; } .pick[aria-checked="true"] { background: #ffdf8e; box-shadow: inset 0 0 0 2px #c08522; }
.kr { display: flex; align-items: center; gap: 12px; padding: 6px 0; font-weight: 600; } .kr .grow { font-size: 14.5px; line-height: 1.35; }
.cardlike { width: 100%; margin-bottom: 4px; }
@container ui (min-width: 760px) and (min-height: 481px) {
  .win--mayor { max-width: 920px; } .win--mayor .win__frame { height: min(660px, 100cqh - 120px); }
  .gv { grid-template-columns: 224px 1fr; align-items: start; } .gv__nav { display: block; position: sticky; top: 0; } .gv__back { display: none; }
  .gv__nav button { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 46px; padding: 0 12px 0 10px; border-radius: 11px; font: 700 15px/1.15 var(--display); text-align: left; } .gv__nav button:hover { background: rgba(116, 72, 42, .1); }
  .gv__nav button.on { background: var(--timber); color: #ffeed0; } .gv__nav .ic { width: 23px; height: 23px; flex: none; } .gv__nav i { margin-left: auto; font-style: normal; font-size: 12px; min-width: 20px; line-height: 20px; padding: 0 5px; border-radius: 10px; background: var(--roof); color: #fff; text-align: center; }
}@media (max-width: 359px) { .pm .seg button, .gv .seg button { font-size: 11.5px; padding-inline: 2px; } .gv__rows .btn { padding-inline: 8px; font-size: 14px; gap: 4px; } }
`;

const KIND = { build: ['Построить', 'Постройка дома', 'hammer'], demolish: ['Снести', 'Снос дома', 'it-brick'], repaint: ['Перекрасить', 'Покраска дома', 'it-paint'] };
const STATUS = { pending: ['На рассмотрении', 'clock'], approved: ['Одобрено, идут работы', 'hammer'], done: ['Готово', 'check'], rejected: ['Отказ, всё возвращено', 'close'], cancelled: ['Отозвана', 'back'] };
const money = (n) => `${fmt(n)} ${plural(Math.abs(n), 'монета', 'монеты', 'монет')}`;
const STATE = { plot: 'Свободный участок', construction: 'Идёт стройка', demolition: 'Дом сносят', built: 'Дом построен' };
const PART = { wallColor: 'Стены', roofColor: 'Крыша', doorColor: 'Дверь' };
const BUY = { shop: ['Покупка', 'basket'], goods: ['Дом и отдых', 'hammer'], property: ['Жильё', 'key'], business: ['Бизнес', 'briefcase'] };
const RIGHT = { shop: 'Покупки', goods: 'Мебель и ремонт', property: 'Жильё', business: 'Бизнес', appeals: 'Жалобы' };
const len = (s) => [...s].length;
const town = (id) => (/^p:\d+$/.test(id || '') ? `ID ${id.slice(2)}` : '');
const pct = (v) => `${String(Math.round(v * 1000) / 10).replace('.', ',')} %`;
const hours = (v) => { const n = Math.max(1, Math.round(v)); return `${n} ${plural(n, 'час', 'часа', 'часов')}`; };
const when = (t) => {
  if (!t) return ''; const d = new Date(t * 1000), n = new Date(), day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), k = Math.round((day(n) - day(d)) / 864e5);
  const hm = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }); return k === -1 ? `завтра, ${hm}` : k === 0 ? `сегодня, ${hm}` : k === 1 ? `вчера, ${hm}` : `${d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}, ${hm}`;
};
const typing = (e) => { if (e.key !== 'Escape') e.stopPropagation(); };
const status = (s, buy) => h('span.st', { cls: `st--${s}` }, icon(buy && s === 'approved' ? 'check' : (STATUS[s] || STATUS.pending)[1]), buy && s === 'approved' ? 'Одобрено' : buy && s === 'rejected' ? 'Отказ, монеты вернулись' : (STATUS[s] || [s])[0]);
const empty = (ic, title, text, ...more) => h('div.empty', icon(ic), h('h3', title), h('p', text), more);
const dots = (st) => (st && Object.keys(st).length ? h('span.dots', { role: 'img', 'aria-label': 'Выбранные цвета' }, Object.keys(PART).filter((k) => st[k]).map((k) => h('i', { style: { '--c': st[k] }, title: PART[k] }))) : null);

export class MayorPanel {
  constructor(ui) {
    this.ui = ui; this.apps = []; this.mine = []; this.log = []; this.rules = null; this.news = null; this.states = new Map(); this.title = ''; this.titles = [];
    this.buys = null; this.rights = []; this.myBuys = []; this.report = null; this.cityLog = null; this.asked = {}; this.lots = {}; this.draft = { title: '', text: '', pin: false }; this.notes = {};
    if (!document.getElementById('town-hall-css')) document.head.append(h('style', { id: 'town-hall-css' }, CSS));
    if (typeof ui.buildingState !== 'function') ui.buildingState = (m) => this.buildingState(m);
    ui._roleUI = () => { ui.hud.crest.hidden = !(this.boss || this.deputy); };
    if (typeof ui.city !== 'function') ui.city = (m) => this.city(m);
  }
  get boss() { return Boolean(this.ui.self.mayor); }
  /** A deputy sees the purchases that he may decide and the public budget; the server refuses the rest (city.py). */
  get deputy() { return !this.boss && this.rights.length > 0; }

  // ── messages ──
  ready() { this._dot(); }
  open() { if (this.boss || this.deputy) this._win('mayor', 'home'); else this._win('board', 'news'); }
  mayor(m) { this.apps = m.applications || []; this.log = m.log || []; if (m.titles) this.titles = m.titles; if (m.title) this.title = m.title; this.office = m.office || null; this._dot(); if (m.open && this.boss) this._win('mayor', m.open); else this._soft('mayor'); }
  application(m) {
    if (m.list) { this.mine = m.list; if (m.rules) this.rules = m.rules; for (const b of m.buildings || []) this.states.set(b.id, b); if (m.lots) this.lots = m.lots; }
    else if (m.id != null) { const i = this.mine.findIndex((a) => a.id === m.id); if (i < 0) this.mine.unshift(m); else this.mine[i] = { ...this.mine[i], ...m }; }
    if (m.open) this._form({ kind: 'build', id: m.buildingId }); else for (const n of ['board', 'permit']) this._soft(n);
  }
  board(m) {
    this.news = m; if (m.open) this._win('board', 'news'); else { this._soft('board'); this._soft('mayor'); }
    if (m.unread && m.title) this.ui.win.whenFree(() => this._win('board', 'news'));
  }
  buildingState(m) { this.states.set(m.id, m); this._soft('mayor'); this._soft('permit'); }
  city(m) {
    if (m.type === 'city_apps') { this.buys = m.apps || []; this.rights = m.governor ? [] : m.rights || []; this._dot(); this.ui._roleUI?.(); if (!this.boss && !this.rights.length && this.ui.win.name === 'mayor') this.ui.win.close(); } else if (m.type === 'city_my') this.myBuys = m.apps || []; else if (m.type === 'city_log') this.cityLog = m; else if (m.report) this.report = m.report;
    this._soft('mayor'); this._soft('board');
  }
  /** Report about the town workers (crew.js): only the governor asks for it and only he has the page. */
  crew(m) { if (!this.boss) return; this.crewWait = false; this.crewPlaces = m.page && this.crewPlaces ? this.crewPlaces.concat(m.places || []) : m.places || []; this.crew_ = m; this._soft('mayor'); }
  _crewAsk() { if (!this.boss) return; this.asked.crew = Date.now(); this.ui.send('crew', { cmd: 'report' }); }
  _crewPage(w) {
    if (!this.boss) return null; this._crewP ||= import('./crew.js').then((x) => { document.head.append(h('style', { id: 'crew-css' }, x.CREW_CSS)); this.crewView = x.crewPage; this._soft('mayor'); }).catch((e) => { this._crewP = null; console.warn('crew', e.message); });
    return this.crewView ? this.crewView(this, w) : empty('clock', 'Открываем книгу', 'Секунду.');
  }
  _dot() { const n = this._waiting(), d = this.ui.hud?.cdot; if (d) { setText(d, n); d.hidden = !n; this.ui.hud.dots?.(); } }
  _waiting() { return this.apps.filter((a) => a.status === 'pending').length + (this.buys || []).filter((a) => a.status === 'wait').length + (this.ui.fines?.cases.length || 0); }
  /** New data must not take the field away from somebody who is typing. */
  _soft(name) { const w = this.ui.win.cur; if (!w || w.name !== name) return; const a = document.activeElement; if (w.body?.contains(a) && /^(INPUT|TEXTAREA)$/.test(a.tagName) && a.type !== 'range') { w.stale = true; return; } this.ui.win.refresh(name); }
  _again() { this.ui.win.refresh(this.ui.win.name); }

  // ── windows ──
  _win(name, arg, wide) {
    const w = this.ui.win; if (w.name === name) { w.cur.page = w.cur.tab = arg; w.cur.sub = null; w.cur.body.scrollTop = 0; w.refresh(name); return; }
    const render = { board: this._board, permit: this._permit, mayor: this._cabinet }[name].bind(this);
    if (name === 'board') this._ask('my'); if (name === 'mayor') { if (this.boss) { this.ui.send('mayor', { cmd: 'list' }); this._crewAsk(); } this._ask('apps'); this._ask('report'); this.ui.fines?.ask(); }
    w.open(name, (q, a) => { q.page ??= a; q.tab ??= a; render(q); }, arg, { wide: wide ?? name === 'mayor' });
  }
  _ask(cmd) { this.asked[cmd] = Date.now(); this.ui.send('city', { cmd }); }

  _paper(x, old) { return h(`article.paper${old ? '.paper--old' : ''}`, h('h3', x.title), h('p', x.text), h('footer', h('span', x.by), h('span', when(x.at)))); }
  _board(w) {
    const n = this.news || {}, tab = ['news', 'mine', 'budget'].includes(w.tab) ? w.tab : (w.tab = 'news'), wait = this.mine.filter((a) => a.status === 'pending').length + this.myBuys.filter((a) => a.status === 'wait').length;
    let body;
    if (tab === 'news') {
      const pin = (n.pinned || []).filter((p) => p.id !== n.id), old = (n.history || []).filter((p) => p.id !== n.id && !pin.some((q) => q.id === p.id));
      body = [n.title ? this._paper(n) : empty('scroll', 'Объявлений пока нет', 'Здесь появятся новости города.'), pin.length ? [h('h3.gv__sec', 'Важное'), pin.map((p) => this._paper(p, true))] : null,
        old.length ? [h('h3.gv__sec', 'Раньше'), old.map((p) => h('div.quest', { cls: w.sel === p.id ? 'open' : '' }, h('button.quest__h', { 'aria-expanded': String(w.sel === p.id), click: () => { w.sel = w.sel === p.id ? null : p.id; w.render(w, w.arg); } }, h('span.grow', h('h4', p.title), h('p', when(p.at))), icon('down')), w.sel === p.id ? this._paper(p, true) : null))] : null];
    } else if (tab === 'mine') {
      const L = [...this.mine.map((a) => this._mineRow(a)), ...[...this.myBuys].reverse().map((a) => this._buyRow(a, true))];
      body = L.length ? L : empty('scroll', 'Заявок пока нет', 'Попросите разрешение построить дом на свободном участке или перекрасить свой.');
    } else body = this._budget();
    w.fill({ title: 'Доска объявлений', tabs: [['news', 'Объявление', 'scroll'], ['mine', 'Мои заявки', 'hammer', wait || null], ['budget', 'Бюджет', 'coin']], body: h('div.gv__page', body),
      foot: h('div.row', this.boss || this.deputy ? btn('Кабинет', () => this._win('mayor', 'home'), { kind: 'quiet', ic: 'crest' }) : null, btn('Подать заявку', () => this._form({}), { ic: 'hammer' })) });
  }
  _mineRow(a) {
    return h('div.ap', h('div.ap__h', h('span.pic.wood', icon((KIND[a.kind] || KIND.build)[2])), h('div.grow', h('h4', (KIND[a.kind] || ['', a.kind])[1]), h('p', a.address, ' ', dots(a.style)), a.project ? h('p', a.project) : null, status(a.status)), a.status === 'pending' ? btn('Отозвать', () => this.ui.send('apply', { kind: 'cancel', id: a.id }), { kind: 'quiet', cls: 'btn--sm' }) : null),
      a.comment ? h('p.say', `Ответ: ${a.comment}`) : null);
  }

  /** From the card of a plot: what the town hall says to my requests. */
  claims() { this._win('board', 'mine'); }

  // ── application form ──
  _form({ kind = 'build', id } = {}) { this.f = { kind, id: id || null, at: id || null, style: {}, cash: false, design: null }; if (this.ui.win.name === 'permit') this._again(); else this._win('permit', 'form', false); if (!this.rules) this.ui.send('apply', { kind: 'list' }); }
  _palette(style, again) {
    return h('div.pal', Object.entries(this.rules?.palette || {}).map(([k, L]) => [h('span', PART[k] || k, h('em', style[k] ? `: ${L.find((q) => q.c === style[k])?.n.toLowerCase() || ''}` : ': как сейчас')),
      h('div.sws', { role: 'radiogroup', 'aria-label': PART[k] }, L.map((q) => h('button.swt', { role: 'radio', 'aria-checked': String(style[k] === q.c), 'aria-label': q.n, title: q.n, cls: style[k] === q.c ? 'on' : '', style: { '--c': q.c }, click: () => { if (style[k] === q.c) delete style[k]; else style[k] = q.c; again(); } }, h('i'))))]));
  }
  _look(b, style) { return b ? houseArt({ ...b, style: { ...b.style, ...this.states.get(b.id)?.style, ...style } }, this.ui.season, false) : null; }
  _permit(w) {
    const ui = this.ui, f = this.f, R = this.rules, again = () => w.render(w, w.arg), lot = (p) => this.lots[p.id] || { own: false, sale: false }, plots = [...this.states.values()].filter((s) => s.state === 'plot' && this.lots[s.id]), mine = ui.homeId && (this.states.get(ui.homeId)?.state || 'built') === 'built' ? ui.homeId : null;
    if (!R) return void w.fill({ title: 'Заявка в мэрию', body: empty('scroll', 'Достаём бланк', 'Секунду.') });
    if (f.kind !== 'build') f.id = mine; else { const rank = (p) => (p.id === f.at ? 0 : lot(p).own ? 1 : 2); /* the plot at whose sign he stands comes first and stays there */ plots.sort((p, q) => rank(p) - rank(q) || (lot(p).price || 0) - (lot(q).price || 0)); if (!plots.some((p) => p.id === f.id)) f.id = plots.find((p) => lot(p).own)?.id || null; }
    const short = f.kind === 'build' && !f.all && f.id && lot({ id: f.id }).own; /* his own plot is chosen: the house comes next, not 250 other plots */
    const near = () => f.id && (f.kind === 'build' ? ui.h.homes?.()?.house(f.id) : ui.building(f.id)), b = near(), far = f.kind === 'build' && f.id && !b && lot({ id: f.id }); clearTimeout(this._farT); if (far) this._farT = setTimeout(() => { if (w.el?.isConnected !== false && near()) again(); }, 1200); const c = R.costs[f.kind], have = (i) => Math.min(c.items[i], ui.items[i] || 0), lack = Object.keys(c.items).filter((i) => have(i) < c.items[i]);
    const extra = Math.ceil(lack.reduce((s, i) => s + R.prices[i] * (c.items[i] - have(i)), 0) * R.markup), total = c.money + (f.cash ? extra : 0);
    const L = f.kind === 'build' && f.id ? lot({ id: f.id }) : null, buy = L && !L.own;
    const why = buy ? (L.wait ? 'Покупку рассматривает мэрия' : !L.sale ? 'Участок занят' : ui.money < L.price ? 'Не хватает монет на участок' : '') : !f.id ? (f.kind === 'build' ? 'Выберите участок' : 'Сначала нужен свой дом') : f.kind === 'repaint' && !Object.keys(f.style).length ? 'Выберите цвет' : f.kind === 'build' && !f.design ? 'Сначала выберите дом' : lack.length && !f.cash ? 'Не хватает материалов' : ui.money < total ? 'Не хватает монет' : '';
    w.fill({ title: 'Заявка в мэрию', body: h('div.pm', seg(Object.entries(KIND).map(([k, v]) => [k, v[0]]), f.kind, (k) => { f.kind = k; f.style = {}; again(); }, 'Что сделать'),
      f.kind === 'build' ? [h('h3.gv__sec', 'Участок'), plots.length ? h('div', { role: 'radiogroup', 'aria-label': 'Участок' }, (short ? plots.filter((p) => p.id === f.id) : plots).map((p) => { const q = { ...(ui.building(p.id) || {}), ...lot(p) }; return h('button.pick', { role: 'radio', 'aria-checked': String(f.id === p.id), click: () => { if (f.id !== p.id) f.design = null; f.id = p.id; again(); } }, houseIcon(q), h('span.grow', h('h4', q.address || p.id), h('p.muted.small', lot(p).own ? 'Ваш участок' : lot(p).wait ? 'Покупка ждёт ответа' : lot(p).sale ? `Продаётся за ${money(lot(p).price)}` : 'Занят')), h('span.link', { click: (e) => { e.stopPropagation(); ui.locate({ x: q.x, z: q.z, label: q.address }); } }, icon('pin'), 'Путь')); }), short && plots.length > 1 ? h('button.link', { click: () => { f.all = true; again(); } }, 'Выбрать другой участок') : null) : empty('home', 'Свободных участков нет', 'Загляните позже: участки освобождаются.')]
        : mine ? h('p', { style: { margin: '14px 0 4px' } }, f.kind === 'demolish' ? 'Ваш дом снесут, участок станет свободным. Вам сразу дадут другое жильё.' : 'Бригада покрасит ваш дом, жить в нём можно как обычно.') : empty('home', 'Своего дома пока нет', 'Сносить и красить можно только свой дом.'),
      buy ? h('p.say', { style: { margin: '14px 0 4px' } }, L.wait ? 'Мэрия решает, продать ли участок. Ответ придёт в «Мои заявки».' : `Строить можно на своём участке. Он стоит ${money(L.price)}, покупку подтверждает мэрия. При отказе монеты вернутся.`) : null,
      far?.own ? h('div.kr', { style: { margin: '14px 0 4px' } }, h('span.grow', 'Дом выбирают на самом участке. Подойдите к нему и откройте заявку у таблички.'), btn('Путь', () => { ui.win.close(); ui.locate({ x: far.x, z: far.z, label: far.address }); }, { ic: 'pin', kind: 'quiet' })) : null,
      b && f.kind !== 'demolish' && !buy ? [h('div.house-hero', { style: { margin: '12px 0', borderRadius: '12px' } }, this._look(b, f.kind === 'build' && f.design ? { ...f.design.colors, wall: f.design.wall } : f.style)),
        f.kind !== 'build' ? this._palette(f.style, again) : [h('div.kr', h('span.grow', f.design ? [h('b', `Проект «${f.design.name}»`), h('p.muted.small', `${f.design.m2} м², ${f.design.rooms} ${plural(f.design.rooms, 'комната', 'комнаты', 'комнат')}`)] : 'Выберите проект, крышу, стены и цвета. Дом сразу появится на участке, только для вас.')), f.design ? h('div.row', btn('Изменить проект', () => this._design(), { ic: 'home', kind: 'quiet' })) : null]] : null,
      f.id && !buy ? [h('h3.gv__sec', 'Что понадобится'), h('div.bill', icon('coin'), h('span', 'Монеты'), h('b', { cls: ui.money < total ? 'no' : '' }, fmt(total)), Object.entries(c.items).map(([i, n]) => [pic(i), h('span', itemInfo(i).name), h('b', { cls: have(i) < n && !f.cash ? 'no' : '' }, `${have(i)} из ${n}`)])),
        lack.length ? h('div.kr', h('span.grow', `Докупить недостающее через мэрию: ещё ${fmt(extra)} ${plural(extra, 'монета', 'монеты', 'монет')}`), this._tog(f.cash, 'Докупить материалы', (v) => { f.cash = v; again(); })) : null,
        h('p.muted.small', 'Если мэрия откажет, монеты и материалы вернутся.')] : null),
      foot: b && f.kind === 'build' && !f.design && !buy ? h('div.row', btn('Выбрать дом', () => this._design(), { ic: 'home' })) : h('div.row', btn(why || (buy ? `Купить участок за ${fmt(L.price)}` : 'Отправить'), () => { if (buy) { ui.send('estate', { cmd: 'buy', id: f.id }); ui.send('apply', { kind: 'list' }); this._win('board', 'mine'); this._ask('my'); return; } ui.send('apply', { kind: f.kind, buildingId: f.id, ...(f.kind === 'build' && f.design ? { design: (({ name, m2, rooms, ...q }) => q)(f.design) } : {}), ...(Object.keys(f.style).length ? { style: f.style } : {}), ...(f.cash ? { cash: true } : {}) }); this._win('board', 'mine'); }, { disabled: Boolean(why), ic: why ? null : buy ? 'coin' : 'send' })) });
  }
  /** The window closes, the house is chosen on the lot itself (js/builder/design.js), then the form comes back. */
  _design() {
    const f = this.f, ui = this.ui, H = ui.h.homes?.(); if (!H) return ui.toast('Проекты сейчас недоступны', 'warn'); ui.win.close();
    return H.design(f.id, f.design, this.rules.palette).catch((e) => { console.error('design', e); return null; }).then((d) => { this._form({ kind: 'build', id: f.id }); Object.assign(this.f, { cash: f.cash, design: d || f.design }); this._again(); });
  }
  _tog(on, label, fn) { return h('button.tog', { role: 'switch', 'aria-checked': String(Boolean(on)), 'aria-label': label, click: () => fn(!on) }); }

  // ── cabinet ──
  _pages() {
    const p = this.apps.filter((a) => a.status === 'pending').length, b = (this.buys || []).filter((a) => a.status === 'wait').length + (this.ui.fines?.cases.length || 0), S = [...this.states.values()].filter((s) => s.state !== 'plot' && s.label).length, r = this.report;
    if (this.deputy) return [['apps', 'Заявки', 'hammer', b ? `Ждут решения: ${b}` : this.rights.map((k) => (BUY[k] || BUY.shop)[0]).join(', '), b], ['budget', 'Бюджет', 'coin', r ? money(r.balance) : 'Доходы и расходы']];
    const c = this.crew_;
    const o = this.office, k = o?.cases.length || 0;
    return [['office', 'Приём', 'crest', k ? `Дел на столе: ${k}` : 'Ваша работа в ратуше', k], ['apps', 'Заявки', 'hammer', p + b ? `Ждут решения: ${p + b}` : 'Стройка, жильё, покупки', p + b], ['houses', 'Дома и участки', 'home', S ? `Идут работы: ${S}` : 'Стройка, снос, покраска'], ['news', 'Объявление', 'scroll', this.news?.title || 'Доска пуста'],
      ['taxes', 'Налоги и правила', 'it-wallet', r ? `Подоходный ${pct(r.taxes?.find((t) => t.id === 'income')?.rate ?? 0)}` : 'Ставки, порог, зарплаты'], ['crew', 'Горожане на работе', 'briefcase', c ? `Сегодня заработали для вас ${fmt(c.today)}` : 'Ваш доход и профессии'], ['budget', 'Бюджет', 'coin', r ? money(r.balance) : 'Доходы и расходы'], ['people', 'Жители', 'users', 'Поиск по ID, пособия, заместители'], ['self', 'Титул и образ', 'crest', this.title || mayorTitle(this.ui.self) || ''], ['log', 'Журнал решений', 'book', 'Кто, что и когда']];
  }
  _go(w, page) { w.page = page; w.sub = null; w.body.scrollTop = 0; if (page === 'log') this._ask('log'); if (['taxes', 'budget'].includes(page)) this._ask('report'); if (page === 'apps') this._ask('apps'); if (page === 'crew') this._crewAsk(); w.q = ''; w.render(w, w.arg); }
  _cabinet(w) {
    const P = this._pages(), wide = this.ui.el.clientWidth >= 760 && this.ui.el.clientHeight > 480, home = w.page === 'home', page = home && wide ? 'apps' : w.page, cur = P.find((p) => p[0] === page) || P[0];
    const nav = h('nav.gv__nav', { 'aria-label': 'Разделы' }, P.map(([id, t, ic, , n]) => h('button', { cls: id === page ? 'on' : '', 'aria-current': id === page ? 'page' : null, click: () => this._go(w, id) }, icon(ic), h('span', t), n ? h('i', n) : null)));
    const list = () => P.map(([id, t, ic, sub, n]) => h('button.li', { click: () => this._go(w, id) }, h('span.pic.wood', icon(ic)), h('span.grow', h('h4', t), h('p', sub)), n ? h('i.n', n) : null, icon('chevron')));
    const back = h('button.gv__back', { click: () => { if (w.sub) { w.sub = null; w.render(w, w.arg); } else this._go(w, 'home'); } }, icon('back'), w.sub ? cur?.[1] : 'Кабинет');
    const view = { office: this._office, apps: this._apps, houses: this._houses, news: this._news, taxes: this._taxes, budget: this._budgetPage, crew: this._crewPage, people: this._people, self: this._self, log: this._log }[page];
    w.stale = false; const V = view ? view.call(this, w) : null, foot = V?.foot || null;
    w.fill({ title: page === 'home' || wide ? this.deputy ? 'Кабинет заместителя' : `Кабинет ${(this.title || mayorTitle(this.ui.self)) === 'Мэр' ? 'мэра' : 'губернатора'}` : cur[1], body: h('div.gv', nav, h('div.gv__page', page === 'home' ? list() : [back, w.sub && wide ? h('button.link', { click: () => { w.sub = null; w.render(w, w.arg); } }, icon('back'), 'Назад') : null, w.sub || !wide ? null : h('h3', cur[1]), V?.body ?? V])), foot });
  }
  /** The governor's own work (office.py): cases of the day, decided at the desk in the town hall. */
  _office(w) {
    const o = this.office; if (!o) return empty('clock', 'Открываем папку', 'Дела сейчас появятся.');
    const way = () => { const b = this.ui.building('pub_hall'); this.ui.win.close(); if (b) this.ui.locate({ x: b.x, z: b.z, label: 'Ратуша, ваш кабинет' }); };
    return [h('p.muted', o.done < o.max ? `За каждое решение оклад ${money(o.pay)}. Сегодня решено: ${o.done} из ${o.max}.` : 'Оклад за сегодня выплачен полностью. Решать дела можно и дальше.'),
      o.here || !o.cases.length ? null : h('div.ask', h('h3', 'Решают в ратуше'), h('p', 'Ваш кабинет на втором этаже, стол губернатора.'), h('div.gv__rows', btn('Показать путь', way, { ic: 'pin' }))),
      o.cases.length ? o.cases.map((c) => h('div.ap', h('div.ap__h', h('span.pic.wood', icon('scroll')), h('div.grow', h('h4', c.title), h('p', c.text), c.cost ? h('p', `Из казны: ${money(c.cost)}`) : null)),
        o.here ? h('div.gv__rows', btn(c.no, () => this._cmd({ cmd: 'case', id: c.id, yes: false }), { kind: 'quiet', ic: 'close' }), btn(c.yes, () => this._cmd({ cmd: 'case', id: c.id, yes: true }), { ic: 'check' })) : null)) : empty('check', 'Дел на столе нет', 'Новые появятся, когда в городе что-то случится, и каждое утро.')];
  }
  _cmd(d) { this.ui.send('mayor', d); }
  _city(d) { this.ui.send('city', d); }
  _field(w, key, label, attrs = {}) { return h('input.fld', { type: 'text', autocomplete: 'off', placeholder: label, 'aria-label': label, value: w[key] || '', ...attrs, on: { keydown: typing, input: (e) => { w[key] = e.target.value; attrs.live?.(); } } }); }

  _filter(w, hint) {
    const box = h('div.find', h('input', { type: 'search', placeholder: hint, 'aria-label': hint, value: w.q || '', on: { keydown: typing, input: (e) => { w.q = e.target.value; w.paint?.(); } } })); return box;
  }
  _hit(w, ...texts) { const q = (w.q || '').trim().toLowerCase().replace(/^id\s*/, ''); return !q || (/^\d+$/.test(q) ? texts.some((t) => t === `p:${q}` || String(t || '').toLowerCase().split(/[\s,]+/).includes(q)) : texts.some((t) => String(t || '').toLowerCase().includes(q))); }
  _list(w, build) { const el = h('div'); w.paint = () => el.replaceChildren(...[build()].flat(3).filter(Boolean)); w.paint(); return el; }

  // applications: permits of mayor.py and purchases of city.py in one list, those that wait first
  _apps(w) {
    const buys = this.buys || [], all = [...this.apps.map((a) => ({ a, t: a.t, wait: a.status === 'pending', sort: 'work' })), ...buys.map((a) => ({ a, buy: true, t: a.t, wait: a.status === 'wait', sort: a.kind === 'property' ? 'home' : 'shop' }))];
    const cases = this.ui.fines?.office() || null;
    if (!all.length) return cases || (this.buys ? empty('hammer', 'Заявок нет', 'Стройка, снос, покраска, жильё, бизнес и дорогие покупки жителей появятся здесь.') : this._late('apps', 'Заявки жителей сейчас появятся.'));
    w.show = ['work', 'home', 'shop'].includes(w.show) ? w.show : 'all'; const W = buys.filter((a) => a.status === 'wait'), again = () => w.render(w, w.arg);
    return [cases, all.length > 4 ? this._filter(w, 'Имя, адрес или ID игрока') : null, this.deputy ? null : seg([['all', 'Все'], ['work', 'Стройка'], ['home', 'Жильё'], ['shop', 'Покупки']], w.show, (v) => { w.show = v; w.paint(); }, 'Показать'),
      W.length > 1 && !w.all ? h('div.gv__rows', btn(`Одобрить все покупки: ${W.length}`, () => { w.all = true; again(); }, { kind: 'quiet', ic: 'check' })) : null,
      W.length && w.all ? h('div.ask', h('h3', `Одобрить ${W.length} ${plural(W.length, 'покупку', 'покупки', 'покупок')}?`), h('p', `Всего на ${fmt(W.reduce((n, a) => n + a.amount, 0))} ${plural(W.reduce((n, a) => n + a.amount, 0), 'монету', 'монеты', 'монет')}. Стройку и снос это не затронет.`), h('div.gv__rows', btn('Не сейчас', () => { w.all = false; again(); }, { kind: 'quiet' }), btn('Одобрить', () => { w.all = false; this._city({ cmd: 'bulk', ids: W.map((a) => a.id), ok: true }); again(); }))) : null,
      this._list(w, () => {
        const L = all.filter((x) => (w.show === 'all' || x.sort === w.show) && this._hit(w, x.a.from || x.a.who, x.a.name, x.a.address || x.a.title)).sort((p, q) => (p.wait ? p.t - q.t : q.t - p.t)), row = (x) => (x.buy ? this._buyRow(x.a) : this._appRow(w, x.a)), P = L.filter((x) => x.wait), D = L.filter((x) => !x.wait).slice(0, 60);
        return [P.map(row), P.length ? null : h('p.muted', { style: { padding: '14px 0 0' } }, w.q ? 'Среди новых никого не нашлось.' : 'Новых заявок нет.'), D.length ? [h('h3.gv__sec', 'Рассмотренные'), D.map(row)] : null];
      })];
  }
  _appRow(w, a) {
    const wait = a.status === 'pending', b = this.ui.building(a.buildingId), K = KIND[a.kind] || KIND.build, note = `a${a.id}`;
    const say = (cmd) => { this._cmd({ cmd, id: a.id, comment: this.notes[note] || '' }); delete this.notes[note]; };
    return h('div.ap', h('div.ap__h', h('span.pic.wood', icon(K[2])), h('div.grow', h('h4', a.address), h('p', [K[1], a.name, town(a.from)].filter(Boolean).join(', '), ' ', dots(a.style)), a.project ? h('p', a.project) : null, wait ? h('p', `Подана ${when(a.t)}`) : status(a.status)), b ? h('button.round', { 'aria-label': 'Показать на карте', style: { color: '#2c5f8f', background: 'none', boxShadow: 'none' }, click: () => this.ui.locate({ x: b.x, z: b.z, label: a.address }) }, icon('pin')) : null),
      a.kind === 'demolish' && wait && a.residents?.length ? h('p.say', `Переедут: ${a.residents.join(', ')}`) : null, !wait && a.comment ? h('p.say', `Ответ: ${a.comment}`) : null,
      wait ? [h('div', { style: { marginTop: '10px' } }, this._note(note)), h('div.gv__rows', btn('Отказать', () => say('reject'), { kind: 'quiet', ic: 'close' }), btn('Разрешить', () => say('approve'), { ic: 'check' }))] : null);
  }
  _note(key) { return h('input.fld', { type: 'text', autocomplete: 'off', maxlength: '200', placeholder: 'Ответ жителю, если нужен', 'aria-label': 'Ответ жителю', value: this.notes[key] || '', on: { keydown: typing, input: (e) => { this.notes[key] = e.target.value; } } }); }

  // purchases (data of city.py)
  _late(cmd, what) {
    const t = this.asked[cmd]; if (!t || Date.now() - t < 4000) { clearTimeout(this._lt); this._lt = setTimeout(() => this._soft(this.ui.win.name), 4100); return empty('clock', 'Открываем книгу', what); }
    return empty('offline', 'Данные не пришли', 'Казначей не ответил. Попробуйте ещё раз.', btn('Повторить', () => { if (cmd === 'crew') this._crewAsk(); else this._ask(cmd); this._again(); }, { kind: 'quiet' }));
  }
  _buyRow(a, own) {
    const K = BUY[a.kind] || BUY.shop, wait = a.status === 'wait', key = `b${a.id}`, say = (cmd) => { this._city({ cmd, id: a.id, comment: this.notes[key] || '' }); delete this.notes[key]; };
    return h('div.ap', h('div.ap__h', h('span.pic.wood', icon(K[1])), h('div.grow', h('h4', a.title), h('p', own ? K[0] : [K[0], a.name, town(a.who)].filter(Boolean).join(', ')), wait ? h('p', `Ответ нужен до: ${when(a.until)}`) : status(a.status, true)), coins(a.amount)), !wait && a.comment ? h('p.say', `Ответ: ${a.comment}`) : null,
      !wait ? null : own ? h('div.gv__rows', btn('Отменить покупку', () => { this._city({ cmd: 'cancel', id: a.id }); this._ask('my'); }, { kind: 'quiet', cls: 'btn--sm' })) : [h('div', { style: { marginTop: '10px' } }, this._note(key)), h('div.gv__rows', btn('Отказать', () => say('reject'), { kind: 'quiet', ic: 'close' }), btn('Одобрить', () => say('approve'), { ic: 'check' }))]);
  }

  // houses
  _houses(w) {
    if (w.sub) return this._house(w, w.sub);
    w.show ||= 'all'; const all = this.ui.list.filter((b) => /^house_\d+$/.test(b.id)), st = (b) => this.states.get(b.id)?.state || 'built', busy = (b) => { const s = this.states.get(b.id); return s?.label && s.state !== 'plot'; };
    return [this._filter(w, 'Адрес, житель или ID'), seg([['all', 'Все'], ['plot', 'Участки'], ['busy', 'Работы'], ['free', 'Пустые']], w.show, (v) => { w.show = v; w.paint(); }, 'Показать'), h('div', { style: { height: '6px' } }), this._list(w, () => {
      const L = all.filter((b) => this._hit(w, b.address, b.name, ...(b.owners || [])) && (w.show === 'all' || (w.show === 'busy' ? busy(b) : w.show === 'plot' ? st(b) === 'plot' : st(b) === 'built' && !(b.owners || []).length)));
      return L.length ? L.map((b) => { const s = this.states.get(b.id); return h('button.li', { click: () => { w.sub = b.id; w.ask = null; w.style = {}; w.top = w.body.scrollTop; w.body.scrollTop = 0; w.render(w, w.arg); } }, houseIcon({ ...b, ...(this.ui.building(b.id) || {}), style: { ...this.ui.building(b.id)?.style, ...s?.style } }), h('span.grow', h('h4', b.address || b.name), h('p', busy(b) ? `${s.label}, осталось ${hours(s.hours)}` : st(b) === 'plot' ? 'Свободный участок' : (b.owners || []).join(', ') || 'Никто не живёт')), icon('chevron')); }) : h('p.muted', { style: { padding: '14px 0' } }, 'Ничего не нашлось.');
    })];
  }
  _house(w, id) {
    const b = { ...(this.ui.houseOf(id) || {}), ...(this.ui.building(id) || {}) }, L = this.ui.list.find((x) => x.id === id), own = L?.owners || [], s = this.states.get(id) || { state: 'built' }, again = () => w.render(w, w.arg), work = s.label && s.state !== 'plot', plot = s.state === 'plot'; w.style ||= {};
    const done = (cmd, extra) => { this._cmd({ cmd, buildingId: id, ...extra }); w.ask = null; w.style = {}; again(); };
    return [h('div.house-hero', { style: { margin: '0 0 12px', borderRadius: '12px', opacity: plot ? 0.55 : 1 } }, this._look(b, w.style)), h('h3', { style: { fontSize: '21px' } }, b.address || b.name),
      h('dl.facts', { style: { borderTop: 0, paddingTop: '4px' } }, h('dt', 'Сейчас'), h('dd', STATE[s.state] || ''), h('dt', 'Живут'), h('dd', own.join(', ') || 'Никто'), s.for ? [h('dt', 'Строят для'), h('dd', s.for)] : null),
      work ? h('div.work', h('div.tax__h', s.label, h('b', pct(Math.round(((s.paint ?? s.progress) || 0) * 100) / 100))), bar(s.paint ?? s.progress, '#5c9430'), h('p.muted.small', `Бригаде осталось ${hours(s.hours)} работы. Жители могут помочь и ускорить.`)) : null,
      !work && !w.ask ? [h('h3.gv__sec', plot ? 'Цвета нового дома' : 'Новые цвета'), this._palette(w.style, again), h('div.gv__rows', plot ? btn('Построить дом', () => done('build', Object.keys(w.style).length ? { style: w.style } : {}), { ic: 'hammer' }) : [btn('Снести', () => { w.ask = true; again(); }, { kind: 'danger', ic: 'it-brick' }), btn('Перекрасить', () => done('repaint', { style: w.style }), { ic: 'it-paint', disabled: !Object.keys(w.style).length })])] : null,
      w.ask && !work ? h('div.ask', { role: 'alertdialog', 'aria-label': 'Подтверждение сноса' }, h('h3', `Снести дом: ${b.address || b.name}?`), h('p', own.length ? `Здесь ${own.length > 1 ? 'живут' : 'живёт'} ${own.join(', ')}. Им сразу дадут другое жильё, вещи и монеты останутся у них.` : 'В доме никто не живёт.', ' Вернуть дом нельзя, только построить новый.'), h('div.gv__rows', btn('Оставить', () => { w.ask = null; again(); }, { kind: 'quiet' }), btn('Снести дом', () => done('demolish'), { kind: 'danger' }))) : null,
      h('button.link', { click: () => this.ui.locate({ x: b.x, z: b.z, label: b.address }) }, icon('pin'), 'Показать на карте')];
  }

  // announcement
  _news(w) {
    const d = this.draft, R = { titleMax: 60, textMax: 600, linesMax: 14, ...this.rules }, n = this.news || {}, c1 = h('b'), c2 = h('b'), box = h('div'), send = btn('Повесить на доску', () => { this._cmd({ cmd: 'announce', title: d.title, text: d.text, pin: d.pin }); this.draft = { title: '', text: '', pin: false }; w.render(w, w.arg); }, { ic: 'send' });
    const upd = () => {
      const a = len(d.title), t = len(d.text.trim()), l = d.text.trim().split('\n').length; setText(c1, `${a} из ${R.titleMax}`); setText(c2, l > R.linesMax ? `строк ${l} из ${R.linesMax}` : `${t} из ${R.textMax}`); c1.className = a > R.titleMax ? 'over' : ''; c2.className = t > R.textMax || l > R.linesMax ? 'over' : '';
      send.disabled = !d.title.trim() || !t || Boolean(c1.className || c2.className); box.replaceChildren(d.title || d.text ? this._paper({ title: d.title || 'Заголовок', text: d.text || 'Текст объявления', by: this.ui.self.name || this.ui.self.nickname || '', at: Date.now() / 1000 }) : h('p.muted.small', 'Здесь будет видно, как объявление выглядит на доске.'));
    };
    const body = h('div.ed', h('label.cnt', { for: 'gv-title' }, 'Заголовок', c1), h('input.fld', { id: 'gv-title', type: 'text', autocomplete: 'off', value: d.title, on: { keydown: typing, input: (e) => { d.title = e.target.value; upd(); } } }), h('label.cnt', { for: 'gv-text' }, 'Текст', c2));
    const ta = h('textarea', { id: 'gv-text', rows: '5', on: { keydown: typing, input: (e) => { d.text = e.target.value; upd(); } } }); ta.value = d.text; const pin = this._tog(d.pin, 'Закрепить', () => { d.pin = !d.pin; pin.setAttribute('aria-checked', String(d.pin)); });
    body.append(ta, h('div.kr', { style: { marginTop: '8px' } }, h('span.grow', 'Закрепить: останется на доске и после новых объявлений'), pin), h('h3.gv__sec', 'Так увидят жители'), box);
    const shown = [n.title ? n : null, ...(n.pinned || []).filter((p) => p.id !== n.id)].filter(Boolean); upd();
    return { body: [body, shown.length ? [h('h3.gv__sec', 'Сейчас на доске'), shown.map((x) => h('div.li', h('span.grow', h('h4', x.title), h('p', when(x.at))), btn('Снять', () => this._cmd({ cmd: 'unannounce', id: x.id }), { kind: 'quiet', cls: 'btn--sm' })))] : null], foot: h('div.row', send) };
  }

  // taxes and rules (data of city.py)
  _slider(w, key, name, { value, min, max, step = 0.01, note, send, show = pct }) {
    w.val ||= {}; const cur = w.val[key] ?? value, b = h('b', show(cur)), go = btn('Сохранить', () => { const v = cur0(); delete w.val[key]; go.hidden = true; send(v); } /* read first, then forget the draft */, { cls: 'btn--sm' }), cur0 = () => w.val[key] ?? value; go.hidden = Math.abs(cur - value) < 1e-6;
    return h('div.tax', h('div.tax__h', h('span', name), b), h('input.slide', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(cur), 'aria-label': name, on: { input: (e) => { const v = Number(e.target.value); w.val[key] = v; setText(b, show(v)); go.hidden = Math.abs(v - value) < 1e-6; if (go.hidden) delete w.val[key]; } } }), note ? h('p', note) : null, go);
  }
  _taxes(w) {
    const r = this.report; if (!r) return this._late('report', 'Ставки и правила сейчас появятся.');
    const f = this._field(w, 'thr', 'Порог в монетах', { inputmode: 'numeric' }); if (!w.thr) f.value = String(r.threshold ?? '');
    return [h('p.muted.small', 'Новая ставка начинает действовать со следующего игрового дня. Жители увидят её заранее.'), (r.taxes || []).map((t) => this._slider(w, `t:${t.id}`, t.name, { value: t.next ?? t.rate, min: t.min, max: t.max, step: t.max <= 0.1 ? 0.005 : 0.01, note: t.next != null ? `Сейчас ${pct(t.rate)}, с нового дня ${pct(t.next)}` : null, send: (v) => this._city({ cmd: 'tax', tax: t.id, rate: v }) })),
      h('h3.gv__sec', 'Подтверждение покупок'), h('p.muted.small', 'Дороже этой суммы покупку подтверждаете вы. 0 значит каждую. Еда и лекарства никогда не ждут.'), h('div.gv__rows', h('span', { style: { flex: '1 1 130px' } }, f), btn('Сохранить', () => { const v = Number(f.value.trim()); if (!/^\d+$/.test(f.value.trim())) return this.ui.toast('Введите целое число монет', 'warn'); w.thr = ''; f.blur(); this._city({ cmd: 'threshold', value: v }); }, { cls: 'btn--sm' })),
      h('p', { style: { fontWeight: 700, margin: '12px 0 6px' } }, `Если не ответить за ${hours(r.timeout || 48)}`), seg([['refund', 'Вернуть монеты'], ['approve', 'Одобрить']], r.onTimeout, (v) => this._city({ cmd: 'timeout', action: v }), 'Если не ответить'),
      h('h3.gv__sec', 'Городские службы'), this._slider(w, 'wages', 'Зарплаты служб', { value: r.wages ?? 1, min: 0.7, max: 1.3, step: 0.05, send: (v) => this._city({ cmd: 'wages', factor: v }) }), this._slider(w, 'fund', 'Деньги на уборку, ремонт и освещение', { value: r.funding ?? 1, min: 0, max: 1.5, step: 0.05, note: 'Если дать меньше, на улицах станет грязнее и темнее', send: (v) => this._city({ cmd: 'services', funding: v }) }),
      (r.districts || []).length ? [h('h3.gv__sec', 'Цены на жильё по районам'), r.districts.map((d) => this._slider(w, `d:${d.id}`, d.name, { value: d.factor, min: 0.7, max: 2, step: 0.05, send: (v) => this._city({ cmd: 'district', id: d.id, factor: v }) }))] : null];
  }

  // budget: the same for everyone
  _budgetPage() { return this._budget(); }
  _budget() {
    const r = this.report; if (!r) { if (!this.asked.report) this._ask('report'); return this._late('report', 'Доходы и расходы сейчас появятся.'); }
    const side = (name, o) => { const L = Object.entries(o || {}), s = L.reduce((q, [, n]) => q + n, 0); return h('div', h('h3', name), L.length ? h('dl.book', L.map(([k, n]) => [h('dt', k[0].toUpperCase() + k.slice(1)), h('dd', fmt(n))]), h('dt.sum', 'Всего'), h('dd.sum', fmt(s))) : h('p.muted.small', 'Пока ничего')); };
    return [h('div.kassa', icon('coin'), fmt(r.balance)), h('p.muted.small', `В городской казне. Отложено по заявкам: ${fmt(r.reserve || 0)}.`), h('h3.gv__sec', 'За неделю'), h('div.two', side('Доходы', r.week?.in), side('Расходы', r.week?.out)), h('h3.gv__sec', 'Сегодня'), h('div.two', side('Доходы', r.today?.in), side('Расходы', r.today?.out)),
      h('p.muted.small', { style: { marginTop: '10px' } }, `Налоги: ${(r.taxes || []).map((t) => `${t.name.toLowerCase()} ${pct(t.rate)}`).join(', ')}.`)];
  }

  // people by town ID
  _people(w) {
    const id = () => { const q = (w.pid || '').trim().replace(/^id\s*/i, ''); return /^\d{1,9}$/.test(q) ? `p:${Number(q)}` : null; }, out = h('div'), near = this.ui.ents();
    const name = (p) => near.find((e) => e.id === p)?.name || this.apps.find((a) => a.from === p)?.name || (this.buys || []).find((a) => a.who === p)?.name || '';
    const show = () => {
      const p = id(); if (!p) return out.replaceChildren(empty('users', 'Введите номер', 'ID игрока видно в его карточке и над входом в его дом.')); if (p === this.ui.selfId) return out.replaceChildren(empty('crest', 'Это вы', 'Себе и заместителям деньги из бюджета выдать нельзя.'));
      const sum = this._field(w, 'sum', 'Сколько монет', { inputmode: 'numeric' }), why = this._field(w, 'why', 'За что', { maxlength: '80' }), r = (w.rg ||= new Set()), A = [...this.apps.filter((a) => a.from === p), ...(this.buys || []).filter((a) => a.who === p)];
      out.replaceChildren(h('div', h('h3.gv__sec', `${name(p) || 'Игрок'}, ${town(p)}`), A.length ? h('p.muted.small', `Заявок этого игрока: ${A.length}. Они в разделе «Заявки».`) : null,
        h('h3.gv__sec', 'Выдать из бюджета'), h('div', { style: { display: 'grid', gap: '8px' } }, sum, why, btn('Выдать', () => { const n = Number((w.sum || '').trim()); if (!Number.isInteger(n) || n < 1 || !(w.why || '').trim()) return this.ui.toast('Укажите сумму и причину', 'warn'); this._city({ cmd: 'grant', to: p, amount: n, reason: w.why.trim() }); w.sum = w.why = ''; show(); }, { ic: 'coin' })),
        h('h3.gv__sec', 'Сделать заместителем'), h('p.muted.small', 'Заместитель рассматривает заявки вместо вас, но не меняет налоги и бюджет.'), Object.entries(RIGHT).map(([k, t]) => { const b = this._tog(r.has(k), t, () => { if (r.has(k)) r.delete(k); else r.add(k); b.setAttribute('aria-checked', String(r.has(k))); }); return h('div.kr', h('span.grow', t), b); }),
        h('div.gv__rows', btn('Снять права', () => this._city({ cmd: 'undeputy', who: p }), { kind: 'quiet' }), btn('Назначить', () => (r.size ? this._city({ cmd: 'deputy', who: p, rights: [...r] }) : this.ui.toast('Выберите хотя бы одно право', 'warn'))))));
    };
    show(); return [h('div.find', this._field(w, 'pid', 'ID игрока, например 27', { inputmode: 'numeric', live: show })), out];
  }

  _self() {
    const T = this.titles.length ? this.titles : ['Губернатор', 'Мэр'];
    return [h('p', { style: { marginBottom: '10px' } }, 'Титул виден над вашим именем всем жителям.'), seg(T.map((t) => [t, t]), this.title || mayorTitle(this.ui.self), (t) => this._cmd({ cmd: 'title', title: t }), 'Титул'), h('h3.gv__sec', 'Образ'), h('p.muted', 'Парадный костюм, пальто, цепь и часы лежат в вашем гардеробе. Если вы меняли внешность, готовый образ можно вернуть.'),
      h('div.gv__rows', btn('Гардероб', () => { this.ui.win.close(); this.ui.openCustomizer(); }, { kind: 'quiet', ic: 'hanger' }), btn('Вернуть образ', () => this._preset(), { ic: 'crest' }))];
  }
  async _preset() {
    try { const r = await fetch('/shared/mayor_look.json'); if (!r.ok) throw new Error(r.status); const j = await r.json(), look = j.look || j; if (!look.outfits) throw new Error('empty'); this.ui.send('update_avatar', { nickname: this.ui.self.nickname || this.ui.self.name, look, avatar: look }); this.ui.toast('Образ возвращён', 'good'); } catch { this.ui.toast('Готовый образ сейчас недоступен', 'warn'); }
  }
  _log() {
    const L = [...this.log, ...(this.cityLog?.log || [])].sort((a, b) => b.t - a.t), X = (this.cityLog?.suspicious || []).slice(-20).reverse();
    return [X.length ? [h('h3.gv__sec', 'Проверьте'), X.map((e) => h('div.ap', h('p.say', [town(e.who), e.text || e.why || e.kind].filter(Boolean).join(': ')), h('p', when(e.t))))] : null, L.length ? L.slice(0, 80).map((e) => h('div.ap', h('p.say', { style: { marginTop: 0 } }, e.text), h('p', when(e.t)))) : empty('book', 'Журнал пуст', 'Каждое ваше решение запишется сюда.')];
  }
}

export function mountMayor(ui) { return new MayorPanel(ui); }
