/** Contents of every window. Each screen is (ui, win, arg) → win.fill({...}); it is re-run when its data changes. */
import { h, icon, btn, coins, bar, seg, clear, plural, fmt, setText, round, clamp } from './dom.js';
import { VITALS, NEEDS, KIND, KIND_ICON, QKIND, WEEKDAY, mood, nick, readRelation, xpLevel, distText, itemInfo, resident, mayorTitle, townNo, CHOICES } from './data.js';
import { itemPicture } from './icons.js';
import { putFace } from './studio.js';
import { normalizeLook, outfitOf } from './look.js';
import { houseArt, houseIcon } from './map.js';
import { player } from './people.js';
import { finalePages } from './talk.js';

export const pic = (id, cls = '') => { const i = itemInfo(id); return icon(itemPicture(id, i.name, i.kind), cls); };
export const faceEl = (ui, look, { pane = false, emo, size = 96 } = {}) => {
  const el = h(pane ? 'div.pane' : 'span.face');
  putFace(el, look, outfitOf(look, ui.season), pane ? { emo, frame: 'bust', w: 208, h: 252 } : { emo, w: size });
  return pane ? h('div.sill', el) : el;
};
const rank = (p) => (p.mayor ? h('span.rank', icon('crest'), mayorTitle(p)) : null);
const idTag = (p) => { const n = townNo(p); return n ? h('span.idtag', `ID ${n}`) : null; };
/** Own number: a tap copies it, so a friend can find me by it. */
const idCopy = (ui) => { const n = townNo({ no: ui.self.no, id: ui.selfId }); return n ? h('button.idtag.idtag--copy', { 'aria-label': `Мой номер ${n}, скопировать`, click: async () => { let ok = true; try { await navigator.clipboard.writeText(String(n)); } catch { ok = false; } ui.toast(ok ? `Номер ${n} скопирован` : `Ваш номер: ${n}`, ok ? 'success' : 'info'); } }, `ID ${n}`, icon('copy')) : null; };
const empty = (ic, title, text, ...more) => h('div.empty', icon(ic), h('h3', title), h('p', text), more);
const locate = (ui, t, label = 'Как пройти') => btn(label, () => { ui.locate(t); }, { kind: 'quiet', ic: 'pin' });

const coinsWord = (n) => `${fmt(n)} ${plural(n, 'монета', 'монеты', 'монет')}`;
/** Who has not worked lately gets a part of the coins after his next shift. pay: null | {now, wait, held}; the sum on the coin is always what he really gets */
const split = (r, pay) => { const M = r?.money || 0; if (!pay || !M) return { M, a: M, b: 0 }; const a = Math.min(M, pay.now || 0); return { M, a, b: Math.min(M - a, pay.wait || 0) }; };
export function rewardRow(r, pay) {
  if (!r) return null; const { a, b } = split(r, pay);
  return h('div.reward', a + b ? coins(a + b) : null, r.xp ? h('span', icon('star3'), `${r.xp} опыта`) : null, r.rep ? h('span', icon('heart'), `+${r.rep} к репутации`) : null, Object.entries(r.items || {}).map(([id, n]) => h('span', pic(id), itemInfo(id).name, n > 1 ? ` × ${n}` : '')));
}
export function payNote(pay, r) {
  const { M, a, b } = split(r, pay); if (a === M) return null; const cut = a + b < M;
  const text = a + b === 0 ? 'Монеты за это дадут, если сначала отработать час.' : cut ? `Отработайте сначала час, и дадут ${fmt(M)} ${plural(M, 'монету', 'монеты', 'монет')} вместо ${fmt(a + b)}.` : a ? `${coinsWord(a)} дадут сразу, ещё ${fmt(b)} после часа работы.` : `${coinsWord(b)} дадут после часа работы.`;
  return h('p.later', icon('work'), h('span', text));
}
/** Once at the top: what already waits for him. */
export const heldNote = (pay) => (pay?.held > 0 ? h('div.own.sleep', icon('coin'), h('span.grow', `После часа работы вас ${pay.held % 10 === 1 && pay.held % 100 !== 11 ? 'ждёт' : 'ждут'} ${coinsWord(pay.held)}.`)) : null);
export function relationEl(r, stage) {
  const v = readRelation(r, stage), i = h('i', { cls: v.value < 0 ? 'neg' : '' }); i.style.transform = `scaleX(${v.value / 100})`;
  return h('div.rel', h('span', v.label), h('span', v.value > 0 ? `+${v.value}` : v.value), h('div.rel__bar', { role: 'img', 'aria-label': `Отношения: ${v.value}` }, i));
}
/** The tasks of the day, below them what was left from earlier days */
export function taskList(ui, c, opt) {
  const L = c.tasks || [], old = L.filter((t) => t.tail != null), more = c.tailMore || 0;
  return [L.filter((t) => t.tail == null).map((t) => taskEl(ui, t, opt)), old.length || more ? h('h4.tasks__old', 'Не успели раньше') : null, old.map((t) => taskEl(ui, t, opt)), more ? h('p.muted.small', `и ещё ${more}`) : null];
}
export function taskEl(ui, t, { locate: withPath = true } = {}) {
  const p = Array.isArray(t.progress) ? t.progress : null;
  return h('div.task', { cls: `${t.done ? 'done' : ''} ${t.main ? 'main' : ''}` }, h('span.task__box', t.done ? icon('check') : null),
    h('span.grow', h('span.task__t', t.text), p && !t.done ? h('b', ` ${p[0]}/${p[1]}${t.unit ? `\u00a0${t.unit}` : ""}`) : null, t.until != null && !t.done && ui.left(t.until) ? h('small.task__left', icon('clock'), ui.left(t.until)) : null, t.hint && !t.done ? h('small', t.hint) : null),
    withPath && t.target && !t.done ? h('button.link', { click: () => ui.locate(t.target) }, icon('pin'), 'Путь') : null);
}

// ── character ──────────────────────────────────────────────────────────────
function me(ui, w) {
  ui.shopG.ensure(); const s = ui.self, x = xpLevel(s), hb = ui.houseOf(ui.homeId), f = s.family;
  w.fill({ title: 'Мой персонаж', body: [
    h('div.card-top', faceEl(ui, ui.look, { pane: true, emo: 'happy' }), h('div.grow', rank(s), h('h2', { cls: s.mayor ? 'gold' : '' }, nick(s)), idCopy(ui), h('p.win__sub', `Уровень ${x.level}, до следующего ${x.left} опыта`), bar(x.frac, '#3f8fe0', 'xp'), h('div.reward', { style: { marginTop: '12px' } }, coins(ui.money), h('span', icon('heart'), `Репутация ${s.rep ?? 0}`)))),
    h('dl.facts', h('dt', 'Дом'), h('dd', hb ? hb.address || hb.name : 'Ещё не выбран'), h('dt', 'Семья'), h('dd', f ? f.name : 'Пока нет'), h('dt', 'История'), h('dd', ui.camp ? `День ${ui.camp.day} из ${ui.camp.total || 60}: «${ui.camp.title}»` : 'Скоро начнётся')),
    ui.prop.wishEl(), h('div.does', [['briefcase', 'Работа', () => ui.open('living')], ['coin', 'Деньги', () => ui.open('money')], ['goldhome', 'Жильё', () => ui.open('estate', 'mine')], ['key', 'Своё дело', () => ui.open('biz')], ['heart', 'Друзья', () => ui.open('online', 'friends')], ['family', 'Семья', () => ui.open('family')], ui.shopG.groups().length ? ['it-armchair', 'Для дома', () => ui.open('goods')] : null, hb ? ['pin', 'Домой', () => ui.locate({ x: hb.x, z: hb.z, label: 'Мой дом' })] : null].filter(Boolean).map(([i, t, go]) => h('button.do', { click: go }, icon(i), h('span', t))))],
  foot: h('div.row', btn('Изменить образ', () => ui.openCustomizer(), { ic: 'hanger' }), btn('Сменить ник', () => ui.open('rename'), { kind: 'quiet', ic: 'edit' })) });
}

/** Another nickname: the server knows the price, the rules and the month of waiting; `check` costs nothing. */
function rename(ui, w) {
  const R = ui.renameData, val = () => w.inp.value.replace(/\s+/g, ' ').trim();
  if (!w.inp) {
    ui.renaming = false; let t = 0; const ask = () => { clearTimeout(t); t = setTimeout(() => { if (val().length > 2) ui.send('rename', { name: val(), check: true }); }, 350); };
    w.inp = h('input.fld', { type: 'text', maxlength: '16', value: nick(ui.self), 'aria-label': 'Новый ник', autocomplete: 'off', spellcheck: 'false', on: { input: () => { w.touched = true; w.sure = false; rename(ui, w); ask(); }, keydown: (e) => { if (e.key !== 'Escape') e.stopPropagation(); } } });
    w.say = h('p.rename__say', { role: 'status' }); w.sug = h('div.nick__sug'); w.ask = ask; ui.send('rename', { name: `${nick(ui.self)}`, check: true });
  }
  const mine = R && R.name === val(), bad = w.touched && mine && !R.ok, ok = w.touched && mine && R.ok;
  clear(w.say, !w.touched ? 'От 3 до 16 букв, цифр, можно пробел, «_» и «-». Менять ник можно раз в 30 дней.' : bad ? R.error : ok ? 'Свободен' : val().length < 3 ? 'Нужно хотя бы 3 символа' : 'Смотрим, свободен ли'); w.say.className = `rename__say ${bad ? 'bad' : ok ? 'ok' : ''}`;
  clear(w.sug, bad ? (R.suggest || []).map((s) => h('button', { click: () => { w.inp.value = s; w.ask(); rename(ui, w); } }, s)) : null);
  const price = R?.price ? `, ${coinsWord(R.price)}` : ''; if (!w.box) w.box = h('div', h('label.lab', 'Новый ник', h('div', { style: { height: '6px' } }), w.inp), w.say, w.sug);
  if (!w.box.isConnected) w.fill({ title: 'Сменить ник', body: w.box });
  const go = btn(w.sure ? `Точно сменить${price}?` : `Сменить${price}`, () => { if (!w.sure) { w.sure = true; rename(ui, w); return; } ui.renaming = true; w.sure = false; ui.send('rename', { name: val() }); }, { ic: 'check', disabled: !ok }); w.foot.hidden = false; clear(w.foot, h('div.row', go));
}

// ── story: diary pages and decisions ──
function decisions(c) {
  const L = Object.entries(c.choices || {}).map(([k, v]) => [CHOICES[k]?.[0], CHOICES[k]?.[1][v]]).filter(([a, b]) => a && b);
  return L.length ? h('div.sum', h('h3', 'Ваши решения'), h('dl.facts', L.map(([a, b]) => [h('dt', a), h('dd', b)]))) : null;
}
function diary(w, c) {
  const P = c.pages; if (!P) return null; const F = P.found || [], H = P.hints || [];
  return h('div.sum', h('h3', 'Дневник Арины'), h('p.muted.small', F.length >= P.total ? 'Все страницы собраны.' : `Страниц: ${F.length} из ${P.total}`), h('div.leaves', { role: 'img', 'aria-label': `Найдено ${F.length} из ${P.total}` }, Array.from({ length: P.total }, (_, i) => h('i', { cls: F.some((p) => p.n === i + 1) ? 'on' : '' }))),
    F.map((p) => { const open = w.leaf === p.id; return h('div.quest', { cls: open ? 'open' : '' }, h('button.quest__h', { 'aria-expanded': String(open), click: () => { w.leaf = open ? null : p.id; w.render(w, w.arg); } }, h('span.pic.wood', icon('book')), h('span.grow', h('h4', p.title), h('p', `Страница ${p.n}`)), icon('down')), open ? h('p.leaf', p.text) : null); }),
    H.length ? [h('p.muted.small', { style: { margin: '10px 0 2px' } }, 'Где искать остальные'), H.slice(0, 3).map((t) => h('p.hint', icon('search'), t))] : null);
}

// ── journal ────────────────────────────────────────────────────────────────
function journal(ui, w, tab) {
  if (tab && !w.tab) w.tab = tab; w.tab ||= ui.camp ? 'story' : 'active';
  const Q = ui.q, c = ui.camp, act = Q.active || [], av = Q.available || [];
  const quest = (q, offer) => {
    const open = w.sel === q.id || (!offer && act.length === 1), k = QKIND[q.kind] || QKIND.daily, r = resident(q.giver), left = (q.steps || []).filter((s) => !s.done).length, step = (q.steps || []).find((s) => s.active || !s.done);
    const L = r?.look;
    return h('div.quest', { cls: open ? 'open' : '' },
      h('button.quest__h', { 'aria-expanded': String(open), click: () => { w.sel = open ? '' : q.id; w.render(w, w.arg); } }, L ? h('span.pic.face-pic', faceEl(ui, normalizeLook(L))) : h('span.pic.wood', icon(k[1])), h('span.grow', h('h4', q.title), h('p', offer ? `${k[0]}, просит ${q.giverName || r?.name || 'житель'}` : left ? `Осталось: ${left} ${plural(left, 'шаг', 'шага', 'шагов')}` : 'Готово, расскажите об этом')), icon('down')),
      open ? h('div.quest__b', h('p', q.desc), (q.steps || []).map((s) => taskEl(ui, s, { locate: !offer })), rewardRow(q.reward, Q.pay), payNote(Q.pay, q.reward),
        offer ? btn('Взяться', () => ui.send('quest', { action: 'accept', id: q.id }), { kind: 'sm' }) : h('div.row', step?.target ? btn('Следить', () => { ui.pin(q.id); ui.locate(step.target); }, { cls: 'btn--sm' }) : null, btn('Отказаться', () => ui.send('quest', { action: 'drop', id: q.id }), { kind: 'quiet', cls: 'btn--sm' }))) : null);
  };
  const body = w.tab === 'story' ? (c ? [
    h('div.day', h('div.day__n', c.day), h('div.grow', h('p.muted.small', c.chapterTitle ? `Глава ${c.chapter}. ${c.chapterTitle}` : `День ${c.day} из ${c.total || 60}`), h('h3', c.title))),
    h('div.path', { style: { '--n': Math.min(30, c.total || 60) }, role: 'img', 'aria-label': `Пройдено ${c.day - 1} из ${c.total || 60} дней` }, Array.from({ length: c.total || 60 }, (_, i) => h('i', { cls: i + 1 < c.day || c.finished ? 'on' : i + 1 === c.day ? 'now' : '' }))),
    c.finished && c.finale ? [h('h3', c.finale.title), finalePages(c.finale).map((t) => h('p.leaf', { style: { margin: '9px 0 0' } }, t)), h('dl.facts', { style: { marginTop: '12px' } }, h('dt', 'Друзей в городе'), h('dd', c.finale.friends ?? 0), h('dt', 'Добрых дел'), h('dd', c.finale.side ?? 0)), rewardRow(c.finale.reward)] : [h('p', c.story), c.canSleep ? h('div.own.sleep', icon('bed'), h('span.grow', ui.hoursTo(c.nextAt) > 9 ? `Главное сделано, можно ложиться спать. Новый день истории: ${ui.left(c.nextAt)}.` : 'Главное сделано, можно ложиться спать. После сна начнётся новый день.'), h('button.link', { click: () => ui.goHome() }, icon('pin'), 'Домой')) : null, c.nextAt != null && !c.canSleep && ui.left(c.nextAt) ? h('div.own.sleep', icon('clock'), h('span.grow', ui.hoursTo(c.nextAt) > 0 ? `Вы выспались. Новый день истории: ${ui.left(c.nextAt)}.` : 'Новый день истории вот-вот начнётся.')) : null, h('div', { style: { margin: '12px 0 14px' } }, taskList(ui, c)), rewardRow(c.reward, c.pay), payNote(c.pay, c.reward)], decisions(c), diary(w, c)]
    : empty('calendar', 'История ещё не началась', 'Осмотритесь в городе, первый день начнётся сам.'))
    : w.tab === 'active' ? (act.length ? act.map((q) => quest(q)) : empty('scroll', 'Поручений нет', 'Жители со знаком «!» над головой просят о помощи.', av.length ? btn('Кому помочь', () => { w.tab = 'offers'; w.render(w); }) : null))
      : av.length ? av.map((a) => quest({ ...a.quest, giver: a.quest.giver || a.npc }, true)) : empty('smile', 'Все справляются сами', 'Новые просьбы появятся в течение дня.');
  const S = Q.stories, line = w.tab !== 'story' && (S?.total || Q.done) ? h('p.muted.small.told', S?.total ? `Открыто историй: ${S.open} из ${S.total}` : `Сделано поручений: ${Q.done}`) : null;
  w.fill({ title: 'Журнал', tabs: [['story', 'История', 'book'], ['active', 'Поручения', 'scroll', act.length], ['offers', 'Просьбы', 'bang', av.length]], body: [heldNote(w.tab === 'story' ? (c?.finished ? null : c?.pay) : Q.pay), line, body] });
}

// ── things ─────────────────────────────────────────────────────────────────
const gains = (r) => h('div.gain', VITALS.filter(([k]) => r?.[k]).map(([k, n, c]) => h('span', { title: n, style: { '--c': c } }, icon(k), r[k] > 0 ? `+${r[k]}` : r[k])));
const USE_HINT = { tool: 'Пригодится для работы и ремонта', gift: 'Подарите жителю: откройте его карточку', ingredient: 'Для кухни: приготовьте блюдо дома', resource: 'Материал для ремонта и поручений', furniture: 'Мебель для вашего дома', clothes: 'Греет, пока лежит в сумке', quest: 'Поручение: отнесите адресату' };
const cell = (id, n, on, click) => h('button.cell', { cls: on ? 'on' : '', click, 'aria-pressed': String(on) }, pic(id), h('span', itemInfo(id).name), n > 1 ? h('span.cell__n', n) : null);
const items = (o) => (Array.isArray(o) ? o.map((x) => [x.id, x.qty ?? x.n ?? 1]) : Object.entries(o || {})).filter(([, n]) => n > 0);

function bag(ui, w) {
  const L = items(ui.items); if (!L.some(([id]) => id === w.sel)) w.sel = null;
  const it = w.sel && itemInfo(w.sel), eat = it && (it.restores || it.kind === 'food' || it.kind === 'drink');
  w.fill({ title: 'Сумка', extra: coins(ui.money, 'coins--own'), body: L.length ? h('div.grid', L.map(([id, n]) => cell(id, n, w.sel === id, () => { w.sel = w.sel === id ? null : id; w.render(w); })), Array.from({ length: Math.max(0, 8 - L.length) }, () => h('div.cell.cell--void'))) : empty('bag', 'Сумка пуста', `Еду и воду продают в магазинах и кафе, ближайшие видны на карте.${ui.season === 'winter' ? '' : ' Ягоды и грибы растут в лесу.'}`, btn('Открыть карту', () => ui.open('map'), { ic: 'pin' })),
    foot: it ? h('div.buy', pic(w.sel, 'big'), h('div.grow', h('h4', it.name), eat ? gains(it.restores) : h('p', it.desc || USE_HINT[it.kind] || 'Полезная вещь')), eat ? btn(it.kind === 'drink' ? 'Выпить' : /medic|bandage|vitamin|syrup/.test(w.sel) ? 'Принять' : 'Съесть', () => ui.send('eat', { item: w.sel })) : w.sel === 'umbrella' ? btn('Раскрыть', () => ui.send('umbrella', {})) : null) : null });
}

function chest(ui, w) {
  const C = ui.chestData || { money: 0, items: {} }, act = (action, x) => ui.send('chest', { action, ...x });
  const cash = (have, action, label) => h('div.row.cash', { style: { marginBottom: '14px' } }, [10, 50].map((n) => btn(`${label} ${n}`, () => act(action, { money: n }), { kind: 'quiet', cls: 'btn--sm', disabled: have < n })), btn(`${label} всё`, () => act(action, { money: have }), { kind: 'quiet', cls: 'btn--sm', disabled: have < 1 }));
  const side = (L, action, text) => (L.length ? h('div.grid', L.map(([id, n]) => cell(id, n, false, () => act(action, { item: id })))) : h('p.muted.small', { style: { padding: '8px 0 14px' } }, text));
  w.fill({ title: C.at === 'fridge' ? 'Холодильник' : 'Домашний сундук', body: h('div.two',
    h('div', h('h3', 'Лежит дома', coins(C.money || 0)), cash(C.money || 0, 'take', 'Взять'), side(items(C.items), 'take', 'Здесь пусто. Нажмите на вещь из сумки, чтобы убрать её сюда.')),
    h('div', h('h3', 'С собой', coins(ui.money)), cash(ui.money, 'put', 'Положить'), side(items(ui.items), 'put', 'В сумке ничего нет.'))),
  foot: h('p.small', 'Всё, что лежит дома, сохранится, что бы ни случилось с персонажем.') });
}

function shop(ui, w) {
  const S = ui.shopData; if (!S) return; const it = (S.items || []).find((x) => x.id === w.sel), info = it && itemInfo(it.id), shut = S.open === false;
  const max = it ? clamp(Math.min(it.stock ?? 99, Math.floor(ui.money / Math.max(1, it.price))), 1, 20) : 1; w.n = clamp(w.n || 1, 1, max);
  const broke = it && it.price * w.n > ui.money;
  w.fill({ title: S.name || 'Магазин', extra: coins(ui.money, 'coins--own'), body: [shut ? h('p.own', { style: { marginBottom: '6px' } }, icon('clock'), S.hours ? `Сейчас закрыто, работает с ${S.hours[0]}:00 до ${S.hours[1]}:00` : 'Сейчас закрыто, приходите днём') : null,
    (S.items || []).length ? h('div.shelf', S.items.map((x) => { const none = x.stock != null && x.stock < 1; return h('button.good', { cls: `${w.sel === x.id ? 'on' : ''} ${none ? 'none' : ''} ${x.price > ui.money ? 'poor' : ''}`, 'aria-pressed': String(w.sel === x.id), click: () => { w.sel = x.id; w.n = 1; w.render(w); } }, icon(itemPicture(x.id, x.name, itemInfo(x.id).kind), 'big'), h('div.good__board'), h('span.good__name', { cls: /\S{14}/.test(x.name) ? 'long longer' : /\S{12}/.test(x.name) ? 'long' : '' }, x.name), h('span.good__tag', none ? 'Кончилось' : coins(x.price))); })) : empty('basket', 'Полки пусты', 'Товар скоро привезут.')],
  foot: it ? h('div.buy', h('div.grow', h('h4', it.name), info.restores ? gains(info.restores) : h('p', it.stock != null ? `В наличии: ${it.stock}` : USE_HINT[info.kind] || '')), h('div.step', h('button', { 'aria-label': 'Меньше', click: () => { w.n = Math.max(1, w.n - 1); w.render(w); } }, icon('minus')), h('b', w.n), h('button', { 'aria-label': 'Больше', click: () => { w.n = Math.min(max, w.n + 1); w.render(w); } }, icon('plus'))),
    btn(broke ? 'Не хватает' : `Купить, ${fmt(it.price * w.n)}`, () => ui.send('buy', { shop: S.id, item: it.id, qty: w.n }), { ic: broke ? null : 'coin', disabled: shut || broke || it.stock === 0 })) : null });
}

function cook(ui, w) {
  const C = ui.cookData || { recipes: [] }, R = [...(C.recipes || [])].sort((a, b) => (b.can === true) - (a.can === true) || (a.locked === true) - (b.locked === true));
  w.fill({ title: C.id ? 'Что готовим?' : 'Рецепты', body: R.length ? R.map((r) => h('div.li', h('span.pic', icon(itemPicture(r.id, r.name, 'food'))),
    h('div.grow', h('h4', r.name, r.qty > 1 ? ` × ${r.qty}` : ''), r.locked ? h('p', 'Рецепт пока неизвестен. Им поделятся, когда сделаете пять поручений жителей') : h('div.ingr', (r.ingredients || []).map((i) => { const have = i.have ?? 0, need = i.need ?? i.qty ?? 1; return h('span', { cls: have < need ? 'no' : '' }, icon(itemPicture(i.id, i.name, 'food')), `${i.name} ${Math.min(have, 99)}/${need}`); }))),
    C.id ? btn('Готовить', () => { ui.send('cook', { id: C.id, recipe: r.id }); w.close(); }, { cls: 'btn--sm', disabled: !r.can }) : r.can ? h('span.muted', { title: 'Все продукты есть' }, icon('check')) : null)) : empty('pot', 'Рецептов пока нет', 'Загляните сюда позже.') });
}

// ── people and houses ──────────────────────────────────────────────────────
function card(ui, w) {
  const d = ui.cardData; if (!d) return; if (d.kind === 'player' || String(d.id).startsWith('p:')) return player(ui, w, d);
  const id = String(d.id || d.npc || '').replace('n:', ''), r = resident(id) || {}, L = normalizeLook(d.look || r.look), g = d.gender || r.gender, m = mood(d.mood || d.emo, g), H = d.house, hid = typeof H === 'string' && /^\w+_\d+$/.test(H) ? H : H?.id || d.houseId || r.house, b = ui.houseOf(hid);
  const list = (x) => (Array.isArray(x) ? x.join(', ') : x), act = d.activity?.label || (typeof d.activity === 'string' ? d.activity : ''), char = list(d.character || r.character), int = list(d.interests || r.interests), needs = Object.entries(d.needs || {}).filter(([k, v]) => NEEDS[k] && Number.isFinite(v));
  const cash = typeof d.money === 'number' ? (d.money > 1200 ? 'Живёт богато' : d.money > 400 ? 'На жизнь хватает' : 'Считает каждую монету') : d.money || d.moneyBand;
  const fact = (k, v) => (v ? [h('dt', k), h('dd', v)] : null);
  const gift = w.gift && items(ui.items).filter(([i]) => itemInfo(i).kind !== 'quest');
  if (w.gift) return w.fill({ body: [h('h2', { style: { fontSize: '23px', margin: '0 44px 14px 0' } }, `Подарок: ${d.name || r.name}`), gift.length ? h('div.grid', gift.map(([i, n]) => cell(i, n, false, () => { ui.send('give', { npc: id, item: i }); w.close(); }))) : empty('gift', 'Дарить нечего', 'Букет можно купить в цветочной лавке, пирог испечь дома.')], foot: h('div.row', btn('Назад', () => { w.gift = false; w.render(w); }, { kind: 'quiet', ic: 'back' })) });
  const at = ui.near('n:' + id), far = at ? at.d > 2.6 : null; w.far = far; // null: out of sight
  w.fill({ body: [
    h('div.card-top', faceEl(ui, L, { pane: true, emo: d.mood || d.emo }), h('div.grow', h('h2', d.name || r.name, r.surname ? ` ${r.surname}` : ''), h('p.win__sub', [d.job || r.job, d.age || r.age ? `${d.age || r.age} ${plural(d.age || r.age, 'год', 'года', 'лет')}` : null].filter(Boolean).join(', ')), h('p.own', icon(m.icon), m.text))),
    h('div', { style: { paddingBottom: '14px' } }, relationEl(d.relation, d.stage)),
    h('dl.facts', fact('Сейчас', act), fact('Характер', char), fact('Увлечения', int), fact('Живёт', b?.address || H?.address || (b?.name !== 'Дом' && b?.name) || null), fact('Друзья', list(d.friends)), fact('Достаток', cash)),
    needs.length ? h('div.needs', needs.map(([k, v]) => h('div', NEEDS[k][0], bar(Number(v) / 100, NEEDS[k][1])))) : null,
    d.memories?.length ? h('div.mem', h('h3', 'Помнит о вас'), d.memories.slice().reverse().map((t) => h('p', typeof t === 'string' ? t : t.text))) : null],
  foot: h('div.row', far === false ? [btn('Поговорить', () => { ui.send('talk', { npc: id }); w.close(); }, { ic: 'chat' }), btn('Подарить', () => { w.gift = true; w.render(w); }, { kind: 'quiet', ic: 'gift' })] : far ? btn('Подойти и поговорить', () => { w.close(); ui.walkUp('n:' + id, d.name || r.name); }, { ic: 'walk' }) : h('p.muted.small.grow', 'Сейчас не рядом с вами. Ищите дома или на работе.'), b ? round('home', 'Показать дом', () => { ui.send('ask', { what: 'house', id: b.id }); }) : null) });
}
const starRow = (n) => h('span.stars', { role: 'img', 'aria-label': `Уют ${n} из 5` }, [1, 2, 3, 4, 5].map((i) => icon('star', i <= n ? 'on' : '')));
const names = (o, id) => (o || []).map((x) => (id && x.id && townNo(x) && /^p:/.test(x.id) ? `${x.name}, ID ${townNo(x)}` : x.name || x)).filter(Boolean).join(', ');
function house(ui, w) {
  const d = ui.houseData; if (!d) return; const b = ui.houseOf(d.id) || {}, own = d.own || d.id === ui.homeId, pub = String(d.id).startsWith('pub_'), kind = d.kind || b.kind;
  const deal = !own && d.free ? ui.prop.peek(d.id) : null, sale = deal && (deal.status === 'free' || deal.status === 'listed'); /* only a home that has a deed has a price */
  w.fill({ title: d.plate && !pub ? d.plate : d.name || KIND[kind], body: [h('div.house-hero', houseArt(ui.building(d.id) || { id: d.id, kind }, ui.season, own), sale ? h('span.ribbon', 'Продаётся') : null),
    h('div.row', { style: { justifyContent: 'space-between', marginBottom: '11px' } }, h('div', h('b', d.address || b.address), h('p.muted.small', KIND[kind] || 'Дом')), own ? h('span.own', icon('goldhome'), 'Ваш дом') : null),
    h('dl.facts', h('dt', 'Хозяева'), h('dd', names(d.owners, true) || (pub ? 'Город' : 'Свободен')), names(d.residents) && names(d.residents) !== names(d.owners) ? [h('dt', 'Живут'), h('dd', names(d.residents))] : null, d.comfort || b.comfort ? [h('dt', 'Уют'), h('dd', starRow(d.comfort || b.comfort))] : null, d.rooms ? [h('dt', 'Комнаты'), h('dd', `${d.rooms}${d.floors ? `, этажей: ${d.floors}` : ''}`)] : null, d.condition != null ? [h('dt', 'Состояние'), h('dd', d.condition > 75 ? 'Отличное' : d.condition > 45 ? 'Крепкое' : 'Нужен ремонт', bar(d.condition / 100, d.condition > 45 ? '#5c9430' : '#d8483c', 'cond'))] : null),
    d.free ? h('p.muted.small', 'Дом свободен. С 8 до 22 часов можно зайти и осмотреть, пользоваться вещами можно после покупки.') : !own && !pub ? h('p.muted.small', 'В гостях можно сидеть, говорить и смотреть телевизор. Спать, мыться и открывать холодильник можно только у себя.') : null],
  foot: h('div.row', sale ? btn(`Купить за ${fmt(deal.price)}`, () => ui.prop.open(d.id, true), { ic: 'coin' }) : null, !own && !pub && !d.free ? btn('Постучать', () => { ui.send('knock', { buildingId: d.id }); w.close(); }, { ic: 'knock' }) : null, d.x != null || b.x != null ? locate(ui, { x: d.x ?? b.x, z: d.z ?? b.z, label: own ? 'Мой дом' : d.name || d.address }) : null) });
}

function houses(ui, w) {
  const v = ui.view(), f = (w.q || '').toLowerCase(), all = ui.list.map((b) => ({ ...b, d: v ? Math.hypot(b.x - v.x, b.z - v.z) : 0 }));
  const mine = all.find((b) => b.id === ui.homeId), rest = all.filter((b) => b.id !== ui.homeId && (!f || `${b.name} ${b.address} ${names(b.owners)} ${KIND[b.kind] || ''}`.toLowerCase().includes(f)));
  w.tab ||= 'npc'; const tabOf = (b) => (b.kind !== 'house' ? 'pub' : b.playerHome ? 'player' : 'npc'), show = rest.filter((b) => f || tabOf(b) === w.tab).sort((a, b) => a.d - b.d);
  const row = (b, own) => h('button.li', { cls: own ? 'mine' : '', click: () => ui.send('ask', { what: 'house', id: b.id }) }, houseIcon(ui.building(b.id) || b, own), h('span.grow', h('h4', own ? 'Мой дом' : b.kind !== 'house' ? b.name || KIND[b.kind] : names(b.owners) || 'Свободный дом'), h('p', [b.address, b.kind !== 'house' ? KIND[b.kind] : null].filter(Boolean).join(', '))), h('span.muted.small', distText(b.d)), icon('chevron'));
  if (!w.input) w.input = h('input', { type: 'search', placeholder: 'Имя, улица или заведение', 'aria-label': 'Найти дом', on: { input: () => { w.q = w.input.value.trim(); w.paint(); }, keydown: (e) => { if (e.key !== 'Escape') e.stopPropagation(); } } });
  w.listEl ||= h('div'); w.paint = () => { houses(ui, w); };
  clear(w.listEl, mine && !f ? row(mine, true) : null, show.length ? show.map((b) => row(b)) : empty('home', 'Такого дома нет', 'Проверьте имя хозяина или название улицы.'));
  const focused = document.activeElement === w.input;
  if (!w.box) w.box = h('div', h('div.find', w.input), w.listEl);
  w.fill({ title: 'Дома', tabs: f ? null : [['npc', 'Жители', 'users'], ['player', 'Игроки', 'home'], ['pub', 'Заведения', 'basket']], body: w.box, foot: h('div.row', btn('Купить жильё', () => ui.open('estate'), { ic: 'coin' })) });
  if (focused) w.input.focus();
}

function family(ui, w) {
  const f = ui.self.family;
  if (!f) {
    const inp = h('input.fld', { type: 'text', maxlength: '28', placeholder: 'Например, Соколовы', on: { keydown: (e) => { if (e.key !== 'Escape') e.stopPropagation(); } } });
    return w.fill({ title: 'Семья', body: [h('p', 'Семья живёт под одной крышей: у вас общий дом, а очаг можно улучшать вместе.'), h('label.lab', 'Как назовём?', h('div', { style: { height: '6px' } }), inp)], foot: h('div.row', btn('Создать семью', () => ui.send('family_create', { name: inp.value.trim() }), { ic: 'family' })) });
  }
  const need = [['wood', 4 * f.level], ['brick', 3 * f.level]], have = Object.fromEntries(items(ui.items)), ok = need.every(([i, n]) => (have[i] || 0) >= n);
  w.fill({ title: f.name, extra: h('span.own', icon('fire'), `Очаг ${f.level}`), body: [h('p.muted', `${f.members?.length || 1} ${plural(f.members?.length || 1, 'человек', 'человека', 'человек')} под одной крышей`),
    (f.members || []).map((m) => h('div.li', h('span.pic.face-pic', faceEl(ui, String(m.telegramId) === String(ui.selfId).replace('p:', '') ? ui.look : normalizeLook(m.avatar || m.look || ui.lookOf('p:' + m.telegramId)))), h('div.grow', h('h4', m.nickname), h('p', `Уровень ${m.level}${m.telegramId === f.ownerId ? ', глава семьи' : ''}`)))),
    h('h3', { style: { margin: '16px 0 4px', fontSize: '17px' } }, `Улучшить очаг до уровня ${f.level + 1}`), h('div.ingr', need.map(([i, n]) => h('span', { cls: (have[i] || 0) < n ? 'no' : '' }, pic(i), `${itemInfo(i).name} ${have[i] || 0}/${n}`))),
    h('p.muted.small', { style: { marginTop: '12px' } }, 'Чтобы пригласить игрока, откройте его карточку в городе.')],
  foot: h('div.row', btn('Улучшить очаг', () => ui.send('family_upgrade', {}), { ic: 'fire', disabled: !ok }), btn(w.sure ? 'Точно выйти?' : 'Выйти', () => { if (w.sure) { ui.send('family_leave', {}); w.close(); } else { w.sure = true; w.render(w); } }, { kind: w.sure ? 'danger' : 'quiet' })) });
}

/** Small screens: everything that has no room of its own on the HUD. */
function menu(ui, w) {
  ui.shopG.ensure();
  const row = (ic, t, p, go) => h('button.li', { click: go }, h('span.pic.wood', icon(ic)), h('span.grow', h('h4', t), h('p', p)), icon('chevron'));
  w.fill({ title: 'Меню', body: [
    row('bag', 'Сумка', 'Вещи и еда', () => ui.open('bag')), row('book', 'Журнал', 'История и поручения', () => ui.open('journal')), row('briefcase', 'Работа', 'Работа рядом, расходы, смены', () => ui.open('living')), ui.h.transport?.()?.taxi?.open ? row('it-taxi', 'Такси', 'Домой, к метро, куда угодно', () => { w.close(); ui.h.transport().taxi.open(); }) : null, row('home', 'Дома', 'Мой дом и дома города', () => ui.open('houses')), row('coin', 'Деньги', 'Доходы, налоги, вклады', () => ui.open('money')), row('goldhome', 'Жильё', 'Купить или продать дом', () => ui.open('estate')), row('key', 'Своё дело', 'Открыть магазин, кафе или мастерскую', () => ui.open('biz')), ui.shopG.groups().length ? row('it-armchair', 'Для дома и души', 'На что стоит накопить', () => ui.open('goods')) : null,
    ui.self.mayor ? row('crest', 'Кабинет', 'Дела города', () => { w.close(); ui.openMayor(); }) : null, row('users', 'Кто в городе', 'Игроки рядом и поиск по номеру', () => ui.open('online')), row('gear', 'Настройки', 'Картинка, звук, камера', () => ui.open('settings')),
  ] });
}

function settings(ui, w) {
  const H = ui.h, muted = H.isMuted?.() ?? ui.muted, tog = h('button.tog', { role: 'switch', 'aria-checked': String(!muted), 'aria-label': 'Звук', click: () => { const m = H.onToggleAudio?.(); ui.muted = typeof m === 'boolean' ? m : !ui.muted; tog.setAttribute('aria-checked', String(!ui.muted)); } });
  w.fill({ title: 'Настройки', body: [
    h('div.set.set--col', h('div', 'Картинка', h('p', 'Если игра подтормаживает, выберите «Авто» или «Проще»')), seg([['auto', 'Авто'], ['low', 'Проще'], ['medium', 'Средне'], ['high', 'Красиво']], H.getQuality?.() || ui.quality || 'auto', (q) => { ui.quality = q; H.onQuality?.(q); }, 'Качество картинки')),
    h('div.set', 'Звуки города', tog),
    h('div.set.set--col', 'Камера', seg([['follow', 'За персонажем', 'walk'], ['free', 'Свободная', 'camera']], ui.cam === 'free' ? 'free' : 'follow', (m) => { if ((ui.cam || 'follow') !== m) H.onToggleCamera?.(); w.close(); }, 'Камера')),
    H.onFullscreen ? h('div.set', 'На весь экран', btn('Развернуть', () => H.onFullscreen(), { kind: 'quiet', cls: 'btn--sm', ic: 'expand' })) : null,
    ui.fine ? h('div.keys', [['WASD', 'Идти, с Shift бежать'], ['E', 'Действие рядом'], ['Пробел', 'Прыжок'], ['F', 'Сменить камеру'], ['Esc', 'Закрыть окно']].map(([k, t]) => [h('kbd', k), h('span', t)])) : h('p.muted.small', { style: { marginTop: '14px' } }, 'Стик до края включает бег. Нажмите на землю, чтобы пойти туда. Двумя пальцами меняйте масштаб.'),
    w.out ? h('div.quit', h('h3', 'Выйти из игры?'), h('p', 'Персонаж пойдёт домой спать. Монеты, вещи и задания сохранятся.'), h('div.row', btn('Остаться', () => { w.out = false; w.render(w); }, { kind: 'quiet' }), btn('Выйти', () => ui.logout(), { ic: 'leave' }))) : h('div.set', h('div', 'Закончить игру', h('p', 'Персонаж ляжет спать дома')), btn('Выйти', () => { w.out = true; w.render(w); w.body.scrollTop = 1e6; }, { kind: 'quiet', cls: 'btn--sm', ic: 'leave' }))] });
}

export const SCREENS = { me, rename, journal, bag, chest, shop, cook, card, house, houses, family, menu, settings };
export const WIDE = new Set(['shop', 'chest', 'map']);
void setText; void WEEKDAY;
