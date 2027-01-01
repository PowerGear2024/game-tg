/**
 * Fines: the fined player sees for what and how much and may complain to the governor; the governor and deputies with the right decide.
 * Messages: backend/sim/services.py (svc mine | appeal | judge, answer svc_fines).
 */
import { h, icon, btn, coins, plural, fmt } from './dom.js';
import { townNo, nick } from './data.js';
import { empty, day, sure } from './property.js';

const STATE = { paid: ['Оплачен', 'check'], appeal: ['Жалоба у губернатора', 'clock'], cancelled: ['Отменён, монеты вернулись', 'check'], upheld: ['Оставлен в силе', 'close'] };
const quiet = (e) => { if (e.key !== 'Escape') e.stopPropagation(); };
const person = (name, id) => `${name || 'Игрок'} (ID ${townNo({ id }) ?? '?'})`;

export class Fines {
  constructor(ui) { this.ui = ui; this.list = null; this.hours = 48; this.notes = {}; this.asked = 0; }
  ask(force) { if (!force && Date.now() - this.asked < 3000) return; this.asked = Date.now(); this.ui.send('svc', { cmd: 'mine' }); }
  msg(m) {
    this.list = m.fines || []; if (m.appealHours) this.hours = m.appealHours;
    if (m.fresh) this.ui.win.whenFree(() => this.ui.open('fines'));
    for (const n of ['fines', 'money']) this._soft(n);
    const o = this.ui.officeUI; o?._dot?.(); o?._soft?.('mayor');
  }
  /** The officer's side: the list of reasons and how the last step ended. */
  patrol(m) {
    const w = this.ui.win.name === 'card' ? this.ui.win.cur : null, P = w?.patrol && m.to === `p:${townNo(this.ui.cardData || {})}` ? w.patrol : null;
    if (m.did && m.did !== 'rules' && (m.ok || !P)) this.ui.toast(m.text, m.ok ? 'success' : 'warn');
    if (!P) return; P.wait = P.sure = false; P.no = m.ok === false ? m.text : ''; if (m.rules.length || !this.rules) this.rules = m;
    if (m.ok) { P.step = ''; P.reason = null; } this.ui.win.refresh('card');
  }
  /** New data must not take the field away from somebody who is typing. */
  _soft(name) { const w = this.ui.win.cur, a = document.activeElement; if (w?.name === name && !(w.body?.contains(a) && a.tagName === 'INPUT')) this.ui.win.refresh(name); }
  get own() { return (this.list || []).filter((f) => f.who === this.ui.selfId).sort((a, b) => b.t - a.t); }
  open(f) { return f.status === 'paid' && Date.now() / 1000 - f.t < this.hours * 3600; }
  /** Line in the money window; nothing when there has never been a fine. */
  row() {
    if (!this.list) this.ask(); const L = this.own; if (!L.length) return null; const can = L.filter((f) => this.open(f)).length;
    return h('button.li', { click: () => this.ui.open('fines') }, h('span.pic.wood', icon('scroll')), h('span.grow', h('h4', 'Штрафы'), h('p', can ? `Можно обжаловать: ${can}` : `Всего: ${L.length}`)), icon('chevron'));
  }
  /** Complaints that wait for a decision. */
  get cases() { return (this.list || []).filter((f) => f.status === 'appeal' && f.who !== this.ui.selfId); }
  office() {
    const L = this.cases; if (!L.length) return null; const say = (f, cancel) => this.ui.send('svc', { cmd: 'judge', id: f.id, cancel });
    return [h('h3.gv__sec', `Жалобы на штрафы: ${L.length}`), L.map((f) => h('div.ap', h('div.ap__h', h('span.pic.wood', icon('scroll')), h('div.grow', h('h4', f.title), h('p', `Оштрафован: ${person(f.name, f.who)}`), h('p', `Выписал: ${person(f.byName, f.by)}`)), coins(f.paid)),
      f.text ? h('p.say', f.text) : null, h('div.gv__rows', btn('Оставить штраф', () => say(f, false), { kind: 'quiet', ic: 'close' }), btn('Вернуть монеты', () => say(f, true), { ic: 'check' }))))];
  }
}

function fines(ui, w) {
  const F = ui.fines, L = F.own, again = () => w.render(w, w.arg); if (!w.asked) { w.asked = true; F.ask(true); }
  w.fill({ title: 'Штрафы', body: !F.list ? empty('clock', 'Открываем книгу', 'Секунду.') : !L.length ? empty('check', 'Штрафов нет', 'Так держать.') : [
    h('p.muted.small', `Не согласны? Жалобу можно подать ${F.hours} ${plural(F.hours, 'час', 'часа', 'часов')}, решает губернатор.`),
    L.map((f) => h('div.ap', h('div.ap__h', h('span.pic.wood', icon('scroll')), h('div.grow', h('h4', f.title), h('p', `${day(f.t)}, выписал: ${person(f.byName, f.by)}`), h('p', { style: { display: 'flex', gap: '5px', alignItems: 'center' } }, icon((STATE[f.status] || STATE.paid)[1]), (STATE[f.status] || [f.status])[0])), coins(f.paid)),
      f.text ? h('p.say', `Ваша жалоба: ${f.text}`) : null,
      F.open(f) ? h('div.gv__rows', h('input.fld', { type: 'text', maxlength: '200', autocomplete: 'off', placeholder: 'Почему штраф неверный', 'aria-label': 'Почему штраф неверный', value: F.notes[f.id] || '', on: { keydown: quiet, input: (e) => { F.notes[f.id] = e.target.value; } } }),
        btn('Обжаловать', () => { ui.send('svc', { cmd: 'appeal', id: f.id, text: F.notes[f.id] || '' }); delete F.notes[f.id]; f.status = 'appeal'; again(); }, { ic: 'send' })) : null))] });
}
export const FINES_SCREENS = { fines };

/** Three sums to choose from: a light one, a middle one, the highest */
const sums = (max, left) => [...new Set([0.25, 0.5, 1].map((k) => Math.max(1, Math.round((max * k) / 5) * 5)).map((n) => Math.min(n, max, left)))].filter((n) => n > 0);
/** Inside the card of a player, on a patrol shift: first the warning, the fine is a second step with its own question. */
export function patrolCard(ui, w, d, no, again) {
  const P = w.patrol, M = ui.fines.rules, R = M?.rules || [], r = R.find((x) => x.id === P.reason), set = (o) => { Object.assign(P, { no: '' }, o); again(); };
  const back = (f) => btn('Назад', f, { kind: 'quiet', ic: 'back' }), send = (cmd, more) => { ui.send('svc', { cmd, to: no, reason: P.reason, ...more }); set({ wait: true }); };
  const head = h('h2.gift__h', `Патруль: ${nick(d)}`), no_ = P.no ? h('p.refuse', { role: 'alert' }, icon('warn'), P.no) : null, close = () => { w.patrol = null; again(); };
  if (!R.length) return w.fill({ body: [head, no_ || h('p.muted', 'Открываем правила.')], foot: h('div.row', back(close)) });
  if (P.step === 'fine' && r) {
    const L = sums(r.max, M.left); if (!L.includes(P.n)) P.n = L[0];
    return w.fill({ body: [head, h('p.fine__why', r.title), no_,
      L.length ? [h('h3', 'Сколько монет'), h('div.fine__n', { role: 'radiogroup', 'aria-label': 'Сумма штрафа' }, L.map((n) => h('button.why', { role: 'radio', 'aria-checked': String(n === P.n), click: () => set({ n, sure: false }) }, coins(n))))] : h('p.refuse', icon('warn'), 'Сегодня этого игрока уже достаточно оштрафовали'),
      h('dl.facts', h('dt', 'По правилам'), h('dd', `до ${fmt(r.max)} монет`), h('dt', 'Ещё сегодня'), h('dd', M.left ? `не больше ${fmt(M.left)} из ${fmt(M.dayMax)}` : 'предел исчерпан')),
      P.sure ? sure(`Выписать штраф ${fmt(P.n)} ${plural(P.n, 'монета', 'монеты', 'монет')}?`, `Платит ${nick(d)}, причина: ${r.title.toLowerCase()}. Штраф можно обжаловать у губернатора.`, 'Выписать', () => send('fine', { amount: P.n }), () => set({ sure: false })) : null],
    foot: P.sure ? null : h('div.row', back(() => set({ step: '' })), btn('Выписать', () => { set({ sure: true }); w.body.scrollTop = 1e6; }, { ic: 'scroll', disabled: P.wait || !P.n })) });
  }
  w.fill({ body: [head, h('p.muted.small', 'Сначала хватит и слова: предупреждение ничего не стоит.'), no_,
    h('div', { role: 'radiogroup', 'aria-label': 'Причина' }, R.map((x) => h('button.why', { role: 'radio', 'aria-checked': String(x.id === P.reason), click: () => set({ reason: x.id }) }, h('span.grow', h('h4', x.title), h('p.muted.small', x.fined ? 'Сегодня вы уже выписали за это штраф' : x.warned ? `Предупреждение сегодня было, штраф до ${fmt(x.max)} монет` : `Штраф до ${fmt(x.max)} монет`)))))],
  foot: h('div.row.fine__foot', r && !r.fined ? btn('Штраф', () => set({ step: 'fine', n: 0 }), { kind: 'quiet', ic: 'scroll', disabled: P.wait }) : back(close), btn('Предупредить', () => send('warn'), { ic: 'chat', disabled: P.wait || !r || r.warned })) });
}
