/** Friends, presents, invitations, the card of a player. Ids are town numbers; the server decides who may do what. */
import { h, icon, btn, coins, clear, plural, fmt, clamp } from './dom.js';
import { nick, itemInfo, mayorTitle, townNo, distText } from './data.js';
import { normalizeLook } from './look.js';
import { faceEl, pic } from './screens.js';
import { showKnock } from './talk.js';
import { patrolCard } from './fines.js';
import { opId, numField, empty, sure } from './property.js';

const rank = (p) => (p.mayor ? h('span.rank', icon('crest'), mayorTitle(p)) : null);
const idTag = (p) => { const n = townNo(p); return n ? h('span.idtag', `ID ${n}`) : null; };
const things = (o) => Object.entries(o || {}).filter(([i, n]) => n > 0 && itemInfo(i).kind !== 'quest');

export class People {
  constructor(ui) { this.ui = ui; this.data = null; }
  get me() { return townNo({ no: this.ui.self.no, id: this.ui.selfId }); }
  friends(m) {
    const first = !this.data; this.data = { friends: m.friends || [], in: m.in || [], out: m.out || [], max: m.max };
    if (first && this.data.in.length) this.ui.win.whenFree(() => { const n = this.data.in.length; if (n) this.ui.toast(`С вами хотят дружить: ${n}`, 'info'); });
    for (const n of ['online', 'card', 'menu', 'mybiz']) this.ui.win.refresh(n);
  }
  state(no) { const d = this.data, has = (l) => l.some((p) => p.no === no); return !d ? null : has(d.friends) ? 'friend' : has(d.in) ? 'in' : has(d.out) ? 'out' : 'none'; }
  ask(cmd, id) { this.ui.send('friend', { cmd, ...(id ? { id } : {}) }); }
  request(m) { const p = m.from || {}; showKnock(this.ui, { title: `${p.name} хочет дружить`, text: `ID ${p.no}${p.level ? `, уровень ${p.level}` : ''}`, look: p.look, ic: 'heart', sec: 40, yes: 'Дружить', no: 'Позже', onYes: () => this.ask('accept', p.no) }); }
  invited(m) {
    const p = m.from || {}, answer = (ok) => this.ui.send('invite_home_reply', { from: p.no, ok }), b = this.ui.houseOf(m.buildingId);
    showKnock(this.ui, { title: `${p.name} зовёт в гости`, text: m.address || b?.address || 'Вас ждут дома', look: p.look, ic: 'home', sec: clamp(m.sec || 40, 10, 120), yes: 'Иду', no: 'Не сейчас', onYes: () => { answer(true); if (b) this.ui.locate({ x: b.x, z: b.z, label: `${p.name} ждёт` }); }, onNo: () => answer(false) });
  }
  giftIn(m) { this.ui.toast(`${m.from?.name || 'Друг'} дарит вам: ${m.money ? `${fmt(m.money)} ${plural(m.money, 'монету', 'монеты', 'монет')}` : `${itemInfo(m.item).name}${m.n > 1 ? ` × ${m.n}` : ''}`}`, 'success'); }
  giftOk(m) { this.ui.toast(`Подарок передан: ${m.to?.name || 'другу'}`, 'success'); if (this.ui.win.name === 'card' && this.ui.win.cur.gift) { this.ui.win.cur.gift = null; this.ui.win.refresh('card'); } }
}

const row = (ui, p, text, side) => h('div.li.man', h('button.man__b', { click: () => ui.playerCard({ ...p, id: `p:${townNo(p)}` }) }, h('span.pic.face-pic', faceEl(ui, normalizeLook(p.look || ui.lookOf(`p:${townNo(p)}`)))), h('span.grow', rank(p), h('h4', { cls: p.mayor ? 'gold' : '' }, nick(p), ' ', idTag(p)), h('p', text))), side || icon('chevron'));

/** Everybody here now, my friends, and who asked to be one; search by town number on top. */
function online(ui, w, tab) {
  const F = ui.people, D = F.data; w.tab ||= tab || 'near';
  if (!w.find) {
    const inp = h('input', { type: 'text', inputmode: 'numeric', maxlength: '12', placeholder: 'Номер игрока, например 27', 'aria-label': 'Найти игрока по номеру', enterkeyhint: 'search', autocomplete: 'off', on: { keydown: (e) => { if (e.key !== 'Escape') e.stopPropagation(); } } });
    w.found = h('div'); w.rows = h('div'); w.find = h('form.find.find--id', { on: { submit: async (e) => {
      e.preventDefault(); const no = Number((inp.value.match(/\d+/) || [])[0]); if (!no) { clear(w.found, h('p.muted.small', 'Введите номер: он написан в профиле игрока.')); return; }
      clear(w.found, h('p.muted.small', 'Ищем')); const p = await Promise.resolve(ui.h.fetchProfile?.(no)).catch(() => null);
      clear(w.found, !p ? h('p.muted.small', `Игрока с номером ${no} нет.`) : row(ui, { ...p, look: p.look || p.avatar }, p.online ? 'Сейчас в городе' : 'Спит дома'));
    } } }, inp, btn('Найти', null, { cls: 'btn--sm' })); w.find.querySelector('.btn').type = 'submit'; w.boxEl = h('div', w.find, w.found, w.rows);
  }
  const v = ui.view(), typing = document.activeElement?.closest?.('.find--id'); let L;
  if (w.tab === 'near' || !D) {
    const P = [...ui.ents()].filter((e) => e.kind === 'player' && !e.self).map((e) => ({ ...e, d: v ? Math.hypot(e.x - v.x, e.z - v.z) : 0 })).sort((a, b) => Boolean(b.mayor) - Boolean(a.mayor) || a.d - b.d);
    L = P.length ? P.map((p) => row(ui, p, `${distText(p.d)} от вас`)) : empty('users', 'Рядом никого', 'Сейчас рядом только жители. Позовите друзей: вместе можно брать общие задания.');
  } else if (w.tab === 'friends') {
    const P = [...D.friends].sort((a, b) => Boolean(b.online) - Boolean(a.online) || nick(a).localeCompare(nick(b), 'ru'));
    L = P.length ? P.map((p) => row(ui, p, p.online ? 'Сейчас в городе' : 'Спит дома')) : empty('heart', 'Друзей пока нет', 'Найдите друга по номеру и откройте его карточку.');
  } else {
    L = D.in.length || D.out.length ? [D.in.map((p) => h('div.ask-row', row(ui, p, 'Хочет дружить', h('span')), h('div.row', btn('Дружить', () => F.ask('accept', p.no), { cls: 'btn--sm', ic: 'heart' }), btn('Отказать', () => F.ask('decline', p.no), { cls: 'btn--sm', kind: 'quiet' })))),
      D.out.map((p) => row(ui, p, 'Ждём ответа', btn('Отозвать', () => F.ask('cancel', p.no), { cls: 'btn--sm', kind: 'quiet' })))] : empty('mail', 'Заявок нет', 'Здесь появятся те, кто хочет с вами дружить.');
  }
  clear(w.rows, L);
  w.fill({ title: ui.online ? `В городе ${ui.online} ${plural(ui.online, 'игрок', 'игрока', 'игроков')}` : 'Кто в городе', tabs: D ? [['near', 'Рядом', 'users'], ['friends', 'Друзья', 'heart', D.friends.length || null], ['asks', 'Заявки', 'mail', D.in.length || null]] : null, body: w.boxEl });
  if (typing) w.find.querySelector('input').focus();
}

/** Card of another player */
export function player(ui, w, d) {
  const F = ui.people, no = townNo(d), L = normalizeLook(d.look || d.avatar), hb = ui.houseOf(d.home?.buildingId || d.homeId), online = d.online !== false, st = F.state(no), again = () => w.render(w, w.arg), self = no === F.me;
  w.cop = !self && ui.onPatrol(`p:${no}`); if (w.patrol) return patrolCard(ui, w, d, no, again);
  if (w.gift) return present(ui, w, d, no, again);
  const act = (ic, text, fn) => h('button.do', { click: fn }, icon(ic), h('span', text));
  w.fill({ body: [h('div.card-top', faceEl(ui, L, { pane: true, emo: 'happy' }), h('div.grow', rank(d), h('h2', { cls: `${d.mayor ? 'gold' : ''} ${/\S{11}/.test(nick(d)) ? 'long' : ''}` }, nick(d)), idTag(d), h('p.win__sub', [d.level ? `Уровень ${d.level}` : null, online ? 'сейчас в городе' : 'спит дома'].filter(Boolean).join(', ')), d.family ? h('p.own', icon('family'), d.family.name) : st === 'friend' ? h('p.own', icon('heart'), 'Ваш друг') : null)),
    w.sure ? sure('Больше не дружить?', `${nick(d)} пропадёт из списка друзей.`, 'Убрать', () => { F.ask('remove', no); w.sure = false; again(); }, () => { w.sure = false; again(); }) : null,
    self ? null : h('div.does', w.cop ? act('crest', 'Нарушение', () => { w.patrol = {}; ui.fines.rules = null; ui.send('svc', { cmd: 'rules', to: no }); again(); }) : null, st ? act('gift', 'Подарить', () => { w.gift = { sel: null, n: 1, op: opId() }; again(); }) : null, st === 'friend' && online && ui.homeId ? act('home', 'Позвать к себе', () => ui.send('invite_home', { to: no })) : null, hb ? act('pin', 'К дому', () => ui.locate({ x: hb.x, z: hb.z, label: nick(d) })) : null,
      online && ui.self.family && !d.family ? act('family', 'В семью', () => ui.send('family_invite', { targetId: no })) : null, st === 'friend' ? act('close', 'Не дружить', () => { w.sure = true; again(); }) : null),
    h('dl.facts', hb ? [h('dt', 'Дом'), h('dd', hb.address || hb.name)] : null, d.xp != null ? [h('dt', 'Опыт'), h('dd', fmt(d.xp))] : null)],
  foot: self ? null : h('div.row', btn('Написать', () => { w.close(); ui.chatUI.openDm({ telegramId: no, nickname: nick(d), avatar: d.look || d.avatar }); }, { ic: 'mail' }),
    st === 'none' ? btn('Дружить', () => F.ask('add', no), { kind: 'quiet', ic: 'heart' }) : st === 'in' ? btn('Принять дружбу', () => F.ask('accept', no), { kind: 'quiet', ic: 'heart' }) : st === 'out' ? btn('Ждём ответа', null, { kind: 'quiet', disabled: true }) : null) });
}
function present(ui, w, d, no, again) {
  const G = w.gift, T = things(ui.items), have = G.sel ? (ui.items[G.sel] || 0) : 0, cash = G.sel === 'coins'; if (G.sel && !cash && have < 1) G.sel = null; if (!cash) G.n = clamp(G.n, 1, Math.max(1, have));
  if (cash && !w.cashEl) w.cashEl = numField('Сколько монет', 0, (n) => { G.money = n; foot(); });
  const foot = () => {
    const ok = cash ? G.money > 0 && G.money <= ui.money : Boolean(G.sel); w.foot.hidden = false;
    clear(w.foot, !G.sel || cash ? null : h('div.buy', h('div.grow', h('h4', itemInfo(G.sel).name), h('p', `У вас: ${have}`)), h('div.step', h('button', { 'aria-label': 'Меньше', click: () => { G.n = Math.max(1, G.n - 1); again(); } }, icon('minus')), h('b', G.n), h('button', { 'aria-label': 'Больше', click: () => { G.n = Math.min(have, G.n + 1); again(); } }, icon('plus')))),
      h('div.row', btn('Назад', () => { w.gift = null; w.cashEl = null; again(); }, { kind: 'quiet', ic: 'back' }), btn('Подарить', () => { if (cash) ui.send('pay', { to: no, amount: G.money, op: G.op }); else ui.send('gift', { to: no, item: G.sel, n: G.n, op: G.op }); G.op = opId(); if (cash) { w.gift = null; w.cashEl = null; again(); } }, { ic: 'gift', disabled: !ok })));
  };
  w.fill({ body: [h('h2.gift__h', `Подарок: ${nick(d)}`), h('div.grid', h('button.cell', { cls: cash ? 'on' : '', 'aria-pressed': String(cash), click: () => { G.sel = 'coins'; again(); } }, icon('coin'), h('span', 'Монеты')), T.map(([i, n]) => h('button.cell', { cls: G.sel === i ? 'on' : '', 'aria-pressed': String(G.sel === i), click: () => { G.sel = i; G.n = 1; again(); } }, pic(i), h('span', itemInfo(i).name), n > 1 ? h('span.cell__n', n) : null))),
    cash ? h('div', { style: { marginTop: '12px' } }, w.cashEl, h('p.muted.small', { style: { marginTop: '6px' } }, 'Дарить можно только заработанные монеты.')) : null, T.length ? null : h('p.muted.small', { style: { marginTop: '10px' } }, 'Вещей в сумке нет. Букет продают в цветочной лавке, пирог можно испечь дома.')], foot: h('span') }); foot();
}

export const PEOPLE_SCREENS = { online };
