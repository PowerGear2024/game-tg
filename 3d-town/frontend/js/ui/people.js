/** Friends, presents, invitations, the card of a player. Ids are town numbers; the server decides who may do what. */
import { h, icon, btn, coins, clear, plural, fmt, clamp } from './dom.js';
import { nick, itemInfo, mayorTitle, townNo, distText } from './data.js';
import { normalizeLook } from './look.js';
import { faceEl, pic } from './screens.js';
import { showKnock } from './talk.js';
import { patrolCard } from './fines.js';
import { opId, numField, empty, sure } from './property.js';
import { getLang, pluralForms, t, cityName } from '../i18n.js';
import { buildInviteLink } from './stars.js';
const pl_ = (uk, ru, en) => { const l = getLang(); return l === 'uk' ? uk : l === 'en' ? en : ru; };
const playersWord = (n) => pluralForms(n, pl_('гравець', 'игрок', 'player'), pl_('гравці', 'игрока', 'players'), pl_('гравців', 'игроков', 'players'));

const rank = (p) => (p.mayor ? h('span.rank', icon('crest'), mayorTitle(p)) : p.supporter ? h('span.rank.rank--star', icon('star3'), t('stars.badge')) : null);
const idTag = (p) => { const n = townNo(p); return n ? h('span.idtag', `ID ${n}`) : null; };
const things = (o) => Object.entries(o || {}).filter(([i, n]) => n > 0 && itemInfo(i).kind !== 'quest');

export class People {
  constructor(ui) { this.ui = ui; this.data = null; this.ref = null; }
  get me() { return townNo({ no: this.ui.self.no, id: this.ui.selfId }); }
  friends(m) {
    const first = !this.data; this.data = { friends: m.friends || [], in: m.in || [], out: m.out || [], max: m.max };
    if (m.referral) this.ref = m.referral;
    if (first && this.data.in.length) this.ui.win.whenFree(() => { const n = this.data.in.length; if (n) this.ui.toast(`${pl_('Із вами хочуть дружити', 'С вами хотят дружить', 'Friend requests')}: ${n}`, 'info'); });
    for (const n of ['online', 'card', 'menu', 'mybiz']) this.ui.win.refresh(n);
  }
  state(no) { const d = this.data, has = (l) => l.some((p) => p.no === no); return !d ? null : has(d.friends) ? 'friend' : has(d.in) ? 'in' : has(d.out) ? 'out' : 'none'; }
  ask(cmd, id) { this.ui.send('friend', { cmd, ...(id ? { id } : {}) }); }
  request(m) { const p = m.from || {}; showKnock(this.ui, { title: `${p.name} ${pl_('хоче дружити', 'хочет дружить', 'wants to be friends')}`, text: `ID ${p.no}${p.level ? `, ${pl_('рівень', 'уровень', 'level')} ${p.level}` : ''}`, look: p.look, ic: 'heart', sec: 40, yes: pl_('Дружити', 'Дружить', 'Accept'), no: pl_('Пізніше', 'Позже', 'Later'), onYes: () => this.ask('accept', p.no) }); }
  invited(m) {
    const p = m.from || {}, answer = (ok) => this.ui.send('invite_home_reply', { from: p.no, ok }), b = this.ui.houseOf(m.buildingId);
    showKnock(this.ui, { title: `${p.name} ${pl_('кличе в гості', 'зовёт в гости', 'invites you over')}`, text: m.address || b?.address || pl_('Вас чекають удома', 'Вас ждут дома', 'Waiting at home'), look: p.look, ic: 'home', sec: clamp(m.sec || 40, 10, 120), yes: pl_('Йду', 'Иду', 'Go'), no: pl_('Не зараз', 'Не сейчас', 'Not now'), onYes: () => { answer(true); if (b) this.ui.locate({ x: b.x, z: b.z, label: `${p.name}` }); }, onNo: () => answer(false) });
  }
  giftIn(m) { this.ui.toast(`${m.from?.name || pl_('Друг', 'Друг', 'A friend')} ${pl_('дарує вам', 'дарит вам', 'sent you a gift')}: ${m.money ? `${fmt(m.money)} ${plural(m.money, pl_('монету', 'монету', 'coin'), pl_('монети', 'монеты', 'coins'), pl_('монет', 'монет', 'coins'))}` : `${itemInfo(m.item).name}${m.n > 1 ? ` × ${m.n}` : ''}`}`, 'success'); }
  giftOk(m) { this.ui.toast(`${pl_('Подарунок передано', 'Подарок передан', 'Gift sent')}: ${m.to?.name || pl_('другу', 'другу', 'friend')}`, 'success'); if (this.ui.win.name === 'card' && this.ui.win.cur.gift) { this.ui.win.cur.gift = null; this.ui.win.refresh('card'); } }
}

const row = (ui, p, text, side) => h('div.li.man', h('button.man__b', { click: () => ui.playerCard({ ...p, id: `p:${townNo(p)}` }) }, h('span.pic.face-pic', faceEl(ui, normalizeLook(p.look || ui.lookOf(`p:${townNo(p)}`)))), h('span.grow', rank(p), h('h4', { cls: p.mayor ? 'gold' : '' }, nick(p), ' ', idTag(p)), h('p', text))), side || icon('chevron'));

/** Everybody here now, my friends, and who asked to be one; search by town number on top. */
function online(ui, w, tab) {
  const F = ui.people, D = F.data; w.tab ||= tab || 'near';
  if (!w.find) {
    const inp = h('input', { type: 'text', inputmode: 'numeric', maxlength: '12', placeholder: pl_('Номер гравця, наприклад 27', 'Номер игрока, например 27', 'Player ID, e.g. 27'), 'aria-label': pl_('Знайти гравця за номером', 'Найти игрока по номеру', 'Find player by ID'), enterkeyhint: 'search', autocomplete: 'off', on: { keydown: (e) => { if (e.key !== 'Escape') e.stopPropagation(); } } });
    w.found = h('div'); w.rows = h('div'); w.find = h('form.find.find--id', { on: { submit: async (e) => {
      e.preventDefault(); const no = Number((inp.value.match(/\d+/) || [])[0]); if (!no) { clear(w.found, h('p.muted.small', pl_('Введіть номер: він указаний у профілі гравця.', 'Введите номер: он написан в профиле игрока.', 'Enter an ID shown in the player’s profile.'))); return; }
      clear(w.found, h('p.muted.small', pl_('Шукаємо', 'Ищем', 'Searching'))); const p = await Promise.resolve(ui.h.fetchProfile?.(no)).catch(() => null);
      clear(w.found, !p ? h('p.muted.small', pl_(`Гравця з номером ${no} немає.`, `Игрока с номером ${no} нет.`, `No player with ID ${no}.`)) : row(ui, { ...p, look: p.look || p.avatar }, p.online ? pl_('Зараз у місті', 'Сейчас в городе', 'Online now') : pl_('Спить удома', 'Спит дома', 'Sleeping at home')));
    } } }, inp, btn(pl_('Знайти', 'Найти', 'Find'), null, { cls: 'btn--sm' })); w.find.querySelector('.btn').type = 'submit'; w.boxEl = h('div', w.find, w.found, w.rows);
  }
  const v = ui.view(), typing = document.activeElement?.closest?.('.find--id'); let L;
  if (w.tab === 'near' || !D) {
    const P = [...ui.ents()].filter((e) => e.kind === 'player' && !e.self).map((e) => ({ ...e, d: v ? Math.hypot(e.x - v.x, e.z - v.z) : 0 })).sort((a, b) => Boolean(b.mayor) - Boolean(a.mayor) || a.d - b.d);
    L = P.length ? P.map((p) => row(ui, p, `${distText(p.d)} ${pl_('від вас', 'от вас', 'away')}`)) : empty('users', pl_('Поруч нікого', 'Рядом никого', 'Nobody nearby'), pl_('Зараз поруч лише мешканці. Покличте друзів: разом можна брати спільні завдання.', 'Сейчас рядом только жители. Позовите друзей: вместе можно брать общие задания.', 'Only NPC residents are nearby. Invite friends to play together.'));
  } else if (w.tab === 'friends') {
    const P = [...D.friends].sort((a, b) => Boolean(b.online) - Boolean(a.online) || nick(a).localeCompare(nick(b), getLang()));
    const ref = F.ref || { code: `inv_${F.me || ''}`, count: 0, maxRewarded: 20, inviterBonus: 150, inviteeBonus: 120 };
    const link = buildInviteLink(ref, ui);
    const shareText = t('invite.shareText', { city: cityName(ui.city), bonus: ref.inviteeBonus });
    const cnt = ref.count || 0, maxCnt = ref.maxRewarded || 20, ratio = clamp(cnt / Math.max(1, maxCnt), 0, 1);
    const inviteCard = h('div.ref-card',
      h('div.ref-card__h',
        h('span.ref-card__ic', icon('gift')),
        h('div.grow',
          h('h4', t('invite.title')),
          h('p.muted.small', t('invite.desc', { inv: ref.inviterBonus, newb: ref.inviteeBonus })))),
      h('div.ref-card__bonuses',
        h('span.ref-chip.ref-chip--you', icon('coin'), h('b', `+${fmt(ref.inviterBonus)}`), h('span.ref-chip__who', pl_('вам', 'вам', 'you'))),
        h('span.ref-chip.ref-chip--friend', icon('coin'), h('b', `+${fmt(ref.inviteeBonus)}`), h('span.ref-chip__who', pl_('другу', 'другу', 'friend')))),
      h('div.ref-card__prog',
        h('p.ref-card__cnt', t('invite.count', { a: cnt, b: maxCnt })),
        h('div.bar.ref-card__bar', h('i', { style: { transform: `scaleX(${ratio})` } }))),
      h('div.row.ref-card__acts',
        btn(t('invite.share'), () => ui.h.shareInvite?.(link, shareText), { cls: 'btn--sm', ic: 'chat' }),
        btn(t('invite.copy'), async () => {
          let ok = true;
          try { await navigator.clipboard.writeText(link); } catch { ok = false; }
          ui.toast(ok ? t('invite.copied') : link, ok ? 'success' : 'info');
        }, { cls: 'btn--sm', kind: 'quiet', ic: 'copy' })));
    L = [inviteCard, P.length ? P.map((p) => row(ui, p, p.online ? pl_('Зараз у місті', 'Сейчас в городе', 'Online now') : pl_('Спить удома', 'Спит дома', 'Sleeping at home'))) : empty('heart', pl_('Друзів поки немає', 'Друзей пока нет', 'No friends yet'), pl_('Знайдіть друга за номером і відкрийте його картку.', 'Найдите друга по номеру и откройте его карточку.', 'Search for a friend by ID to open their card.'))];
  } else {
    L = D.in.length || D.out.length ? [D.in.map((p) => h('div.ask-row', row(ui, p, pl_('Хоче дружити', 'Хочет дружить', 'Wants to be friends'), h('span')), h('div.row', btn(pl_('Дружити', 'Дружить', 'Accept'), () => F.ask('accept', p.no), { cls: 'btn--sm', ic: 'heart' }), btn(pl_('Відмовити', 'Отказать', 'Decline'), () => F.ask('decline', p.no), { cls: 'btn--sm', kind: 'quiet' })))),
      D.out.map((p) => row(ui, p, pl_('Чекаємо відповіді', 'Ждём ответа', 'Pending'), btn(pl_('Відкликати', 'Отозвать', 'Cancel'), () => F.ask('cancel', p.no), { cls: 'btn--sm', kind: 'quiet' })))] : empty('mail', pl_('Заявок немає', 'Заявок нет', 'No requests'), pl_('Тут з’являться ті, хто хоче з вами дружити.', 'Здесь появятся те, кто хочет с вами дружить.', 'Incoming friend requests will appear here.'));
  }
  clear(w.rows, L);
  w.fill({ title: ui.online ? `${pl_('У місті', 'В городе', 'Online:')} ${ui.online} ${playersWord(ui.online)}` : pl_('Хто в місті', 'Кто в городе', 'Who is online'), tabs: D ? [['near', pl_('Поруч', 'Рядом', 'Nearby'), 'users'], ['friends', pl_('Друзі', 'Друзья', 'Friends'), 'heart', D.friends.length || null], ['asks', pl_('Заявки', 'Заявки', 'Requests'), 'mail', D.in.length || null]] : null, body: w.boxEl });
  if (typing) w.find.querySelector('input').focus();
}

/** Card of another player */
export function player(ui, w, d) {
  const F = ui.people, no = townNo(d), L = normalizeLook(d.look || d.avatar), hb = ui.houseOf(d.home?.buildingId || d.homeId), online = d.online !== false, st = F.state(no), again = () => w.render(w, w.arg), self = no === F.me;
  w.cop = !self && ui.onPatrol(`p:${no}`); if (w.patrol) return patrolCard(ui, w, d, no, again);
  if (w.gift) return present(ui, w, d, no, again);
  const act = (ic, text, fn) => h('button.do', { click: fn }, icon(ic), h('span', text));
  w.fill({ body: [h('div.card-top', faceEl(ui, L, { pane: true, emo: 'happy' }), h('div.grow', rank(d), h('h2', { cls: `${d.mayor ? 'gold' : ''} ${/\S{11}/.test(nick(d)) ? 'long' : ''}` }, nick(d)), idTag(d), h('p.win__sub', [d.level ? `${pl_('Рівень', 'Уровень', 'Level')} ${d.level}` : null, online ? pl_('зараз у місті', 'сейчас в городе', 'online now') : pl_('спить удома', 'спит дома', 'sleeping at home')].filter(Boolean).join(', ')), d.family ? h('p.own', icon('family'), d.family.name) : st === 'friend' ? h('p.own', icon('heart'), pl_('Ваш друг', 'Ваш друг', 'Your friend')) : null)),
    w.sure ? sure(pl_('Більше не дружити?', 'Больше не дружить?', 'Remove friend?'), `${nick(d)} ${pl_('зникне зі списку друзів.', 'пропадёт из списка друзей.', 'will be removed from your friends.')}`, pl_('Прибрати', 'Убрать', 'Remove'), () => { F.ask('remove', no); w.sure = false; again(); }, () => { w.sure = false; again(); }) : null,
    self ? null : h('div.does', w.cop ? act('crest', pl_('Порушення', 'Нарушение', 'Violation'), () => { w.patrol = {}; ui.fines.rules = null; ui.send('svc', { cmd: 'rules', to: no }); again(); }) : null, st ? act('gift', pl_('Подарувати', 'Подарить', 'Gift'), () => { w.gift = { sel: null, n: 1, op: opId() }; again(); }) : null, st === 'friend' && online && ui.homeId ? act('home', pl_('Покликати до себе', 'Позвать к себе', 'Invite home'), () => ui.send('invite_home', { to: no })) : null, hb ? act('pin', pl_('До дому', 'К дому', 'To home'), () => ui.locate({ x: hb.x, z: hb.z, label: nick(d) })) : null,
      online && ui.self.family && !d.family ? act('family', pl_('До сім’ї', 'В семью', 'Invite to family'), () => ui.send('family_invite', { targetId: no })) : null, st === 'friend' ? act('close', pl_('Не дружити', 'Не дружить', 'Unfriend'), () => { w.sure = true; again(); }) : null),
    h('dl.facts', hb ? [h('dt', pl_('Дім', 'Дом', 'Home')), h('dd', hb.address || hb.name)] : null, d.xp != null ? [h('dt', pl_('Досвід', 'Опыт', 'XP')), h('dd', fmt(d.xp))] : null)],
  foot: self ? null : h('div.row', btn(pl_('Написати', 'Написать', 'Message'), () => { w.close(); ui.chatUI.openDm({ telegramId: no, nickname: nick(d), avatar: d.look || d.avatar }); }, { ic: 'mail' }),
    st === 'none' ? btn(pl_('Дружити', 'Дружить', 'Add friend'), () => F.ask('add', no), { kind: 'quiet', ic: 'heart' }) : st === 'in' ? btn(pl_('Прийняти дружбу', 'Принять дружбу', 'Accept'), () => F.ask('accept', no), { kind: 'quiet', ic: 'heart' }) : st === 'out' ? btn(pl_('Чекаємо відповіді', 'Ждём ответа', 'Pending'), null, { kind: 'quiet', disabled: true }) : null) });
}
function present(ui, w, d, no, again) {
  const G = w.gift, T = things(ui.items), have = G.sel ? (ui.items[G.sel] || 0) : 0, cash = G.sel === 'coins'; if (G.sel && !cash && have < 1) G.sel = null; if (!cash) G.n = clamp(G.n, 1, Math.max(1, have));
  if (cash && !w.cashEl) w.cashEl = numField(pl_('Скільки монет', 'Сколько монет', 'Coins amount'), 0, (n) => { G.money = n; foot(); });
  const foot = () => {
    const ok = cash ? G.money > 0 && G.money <= ui.money : Boolean(G.sel); w.foot.hidden = false;
    clear(w.foot, !G.sel || cash ? null : h('div.buy', h('div.grow', h('h4', itemInfo(G.sel).name), h('p', `${pl_('У вас', 'У вас', 'Owned')}: ${have}`)), h('div.step', h('button', { 'aria-label': pl_('Менше', 'Меньше', 'Less'), click: () => { G.n = Math.max(1, G.n - 1); again(); } }, icon('minus')), h('b', G.n), h('button', { 'aria-label': pl_('Більше', 'Больше', 'More'), click: () => { G.n = Math.min(have, G.n + 1); again(); } }, icon('plus')))),
      h('div.row', btn(pl_('Назад', 'Назад', 'Back'), () => { w.gift = null; w.cashEl = null; again(); }, { kind: 'quiet', ic: 'back' }), btn(pl_('Подарувати', 'Подарить', 'Send gift'), () => { if (cash) ui.send('pay', { to: no, amount: G.money, op: G.op }); else ui.send('gift', { to: no, item: G.sel, n: G.n, op: G.op }); G.op = opId(); if (cash) { w.gift = null; w.cashEl = null; again(); } }, { ic: 'gift', disabled: !ok })));
  };
  w.fill({ body: [h('h2.gift__h', `${pl_('Подарунок', 'Подарок', 'Gift')}: ${nick(d)}`), h('div.grid', h('button.cell', { cls: cash ? 'on' : '', 'aria-pressed': String(cash), click: () => { G.sel = 'coins'; again(); } }, icon('coin'), h('span', pl_('Монети', 'Монеты', 'Coins'))), T.map(([i, n]) => h('button.cell', { cls: G.sel === i ? 'on' : '', 'aria-pressed': String(G.sel === i), click: () => { G.sel = i; G.n = 1; again(); } }, pic(i), h('span', itemInfo(i).name), n > 1 ? h('span.cell__n', n) : null))),
    cash ? h('div', { style: { marginTop: '12px' } }, w.cashEl, h('p.muted.small', { style: { marginTop: '6px' } }, pl_('Дарувати можна лише зароблені монети.', 'Дарить можно только заработанные монеты.', 'Only earned coins can be gifted.'))) : null, T.length ? null : h('p.muted.small', { style: { marginTop: '10px' } }, pl_('Речей у сумці немає. Букет продають у квітковій крамниці, пиріг можна спекти вдома.', 'Вещей в сумке нет. Букет продают в цветочной лавке, пирог можно испечь дома.', 'No items in your bag yet.'))], foot: h('span') }); foot();
}

export const PEOPLE_SCREENS = { online };
