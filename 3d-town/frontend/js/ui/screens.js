/** Contents of every window. Each screen is (ui, win, arg) → win.fill({...}); it is re-run when its data changes. */
import { h, icon, btn, coins, bar, seg, clear, fmt, setText, round, clamp } from './dom.js';
import { VITALS, NEEDS, KIND, KIND_ICON, QKIND, WEEKDAY, mood, nick, readRelation, xpLevel, distText, itemInfo, resident, mayorTitle, townNo, CHOICES } from './data.js';
import { itemPicture } from './icons.js';
import { putFace } from './studio.js';
import { normalizeLook, outfitOf } from './look.js';
import { houseArt, houseIcon } from './map.js';
import { player } from './people.js';
import { finalePages } from './talk.js';
import { lx, LANGS, LANG_LABELS, getLang, setLang, t, pluralForms, cityName } from '../i18n.js';

export const pic = (id, cls = '') => { const i = itemInfo(id); return icon(itemPicture(id, i.name, i.kind), cls); };
export const faceEl = (ui, look, { pane = false, emo, size = 96 } = {}) => {
  const el = h(pane ? 'div.pane' : 'span.face');
  putFace(el, look, outfitOf(look, ui.season), pane ? { emo, frame: 'bust', w: 208, h: 252 } : { emo, w: size });
  return pane ? h('div.sill', el) : el;
};
const rank = (p) => (p.mayor ? h('span.rank', icon('crest'), mayorTitle(p)) : p.supporter ? h('span.rank.rank--star', icon('star3'), t('stars.badge')) : null);
const idTag = (p) => { const n = townNo(p); return n ? h('span.idtag', `ID ${n}`) : null; };
/** Own number: a tap copies it, so a friend can find me by it. */
const idCopy = (ui) => { const n = townNo({ no: ui.self.no, id: ui.selfId }); return n ? h('button.idtag.idtag--copy', { 'aria-label': t('me.copyAria', { n }), click: async () => { let ok = true; try { await navigator.clipboard.writeText(String(n)); } catch { ok = false; } ui.toast(ok ? t('me.copied', { n }) : t('me.yourNo', { n }), ok ? 'success' : 'info'); } }, `ID ${n}`, icon('copy')) : null; };
const empty = (ic, title, text, ...more) => h('div.empty', icon(ic), h('h3', title), h('p', text), more);
const locate = (ui, t_, label) => btn(label || t('ui.howToGo'), () => { ui.locate(t_); }, { kind: 'quiet', ic: 'pin' });

const pl = (n, key) => pluralForms(n, t(`${key}.one`), t(`${key}.few`), t(`${key}.many`));
const coinsWord = (n) => `${fmt(n)} ${pl(n, 'ui.coins')}`;
/** Who has not worked lately gets a part of the coins after his next shift. pay: null | {now, wait, held}; the sum on the coin is always what he really gets */
const split = (r, pay) => { const M = r?.money || 0; if (!pay || !M) return { M, a: M, b: 0 }; const a = Math.min(M, pay.now || 0); return { M, a, b: Math.min(M - a, pay.wait || 0) }; };
export function rewardRow(r, pay) {
  if (!r) return null; const { a, b } = split(r, pay);
  return h('div.reward', a + b ? coins(a + b) : null, r.xp ? h('span', icon('star3'), t('reward.xp', { n: r.xp })) : null, r.rep ? h('span', icon('heart'), t('reward.rep', { n: r.rep })) : null, Object.entries(r.items || {}).map(([id, n]) => h('span', pic(id), itemInfo(id).name, n > 1 ? ` × ${n}` : '')));
}
export function payNote(pay, r) {
  const { M, a, b } = split(r, pay); if (a === M) return null; const cut = a + b < M;
  const S = fmt(a + b), T = fmt(M);
  const text = a + b === 0 ? lx('Монети за це дадуть, якщо спочатку відпрацювати годину.', 'Монеты за это дадут, если сначала отработать час.', 'Coins are paid for this once you have worked an hour.')
    : cut ? lx(`Відпрацюйте спочатку годину, і дадуть ${T} ${pluralForms(M, 'монету', 'монети', 'монет')} замість ${S}.`, `Отработайте сначала час, и дадут ${T} ${pluralForms(M, 'монету', 'монеты', 'монет')} вместо ${S}.`, `Work an hour first and get ${T} coins instead of ${S}.`)
      : a ? lx(`${coinsWord(a)} дадуть одразу, ще ${fmt(b)} після години роботи.`, `${coinsWord(a)} дадут сразу, ещё ${fmt(b)} после часа работы.`, `${coinsWord(a)} now, ${fmt(b)} more after an hour of work.`)
        : lx(`${coinsWord(b)} дадуть після години роботи.`, `${coinsWord(b)} дадут после часа работы.`, `${coinsWord(b)} after an hour of work.`);
  return h('p.later', icon('work'), h('span', text));
}
/** Once at the top: what already waits for him. */
export const heldNote = (pay) => (pay?.held > 0 ? h('div.own.sleep', icon('coin'), h('span.grow', lx(`Після години роботи на вас чекає ${coinsWord(pay.held)}.`, `После часа работы вас ${pay.held % 10 === 1 && pay.held % 100 !== 11 ? 'ждёт' : 'ждут'} ${coinsWord(pay.held)}.`, `After an hour of work you get ${coinsWord(pay.held)}.`))) : null);
export function relationEl(r, stage) {
  const v = readRelation(r, stage), i = h('i', { cls: v.value < 0 ? 'neg' : '' }); i.style.transform = `scaleX(${v.value / 100})`;
  return h('div.rel', h('span', v.label), h('span', v.value > 0 ? `+${v.value}` : v.value), h('div.rel__bar', { role: 'img', 'aria-label': t('rel.aria', { v: v.value }) }, i));
}
/** The tasks of the day, below them what was left from earlier days */
export function taskList(ui, c, opt) {
  const L = c.tasks || [], old = L.filter((tk) => tk.tail != null), more = c.tailMore || 0;
  return [L.filter((tk) => tk.tail == null).map((tk) => taskEl(ui, tk, opt)), old.length || more ? h('h4.tasks__old', t('journal.earlier')) : null, old.map((tk) => taskEl(ui, tk, opt)), more ? h('p.muted.small', t('journal.andMore', { n: more })) : null];
}
export function taskEl(ui, tk, { locate: withPath = true } = {}) {
  const p = Array.isArray(tk.progress) ? tk.progress : null;
  return h('div.task', { cls: `${tk.done ? 'done' : ''} ${tk.main ? 'main' : ''}` }, h('span.task__box', tk.done ? icon('check') : null),
    h('span.grow', h('span.task__t', tk.text), p && !tk.done ? h('b', ` ${p[0]}/${p[1]}${tk.unit ? `\u00a0${tk.unit}` : ''}`) : null, tk.until != null && !tk.done && ui.left(tk.until) ? h('small.task__left', icon('clock'), ui.left(tk.until)) : null, tk.hint && !tk.done ? h('small', tk.hint) : null),
    withPath && tk.target && !tk.done ? h('button.link', { click: () => ui.locate(tk.target) }, icon('pin'), t('ui.path')) : null);
}

// ── character ──────────────────────────────────────────────────────────────
function me(ui, w) {
  ui.shopG.ensure(); const s = ui.self, x = xpLevel(s), hb = ui.houseOf(ui.homeId), f = s.family;
  w.fill({ title: t('hud.me'), body: [
    h('div.card-top', faceEl(ui, ui.look, { pane: true, emo: 'happy' }), h('div.grow', rank(s), h('h2', { cls: s.mayor ? 'gold' : '' }, nick(s)), idCopy(ui), h('p.win__sub', t('me.level', { lvl: x.level, left: x.left })), bar(x.frac, '#3f8fe0', 'xp'), h('div.reward', { style: { marginTop: '12px' } }, coins(ui.money), h('span', icon('heart'), t('me.rep', { n: s.rep ?? 0 }))))),
    h('dl.facts', h('dt', t('me.city')), h('dd', cityName(ui.city)), h('dt', t('me.home')), h('dd', hb ? hb.address || hb.name : t('me.noHome')), h('dt', t('me.family')), h('dd', f ? f.name : t('me.noFamily')), h('dt', t('me.story')), h('dd', ui.camp ? t('me.storyDay', { d: ui.camp.day, t: ui.camp.total || 60, title: ui.camp.title }) : t('me.storySoon'))),
    ui.prop.wishEl(), h('div.does', [['briefcase', t('hud.work'), () => ui.open('living')], ['coin', t('menu.money'), () => ui.open('money')], ['goldhome', t('menu.estate'), () => ui.open('estate', 'mine')], ['key', t('menu.biz'), () => ui.open('biz')], ['heart', t('me.friends'), () => ui.open('online', 'friends')], ['family', t('me.family'), () => ui.open('family')], ['star3', t('stars.btn'), () => ui.open('stars')], ui.shopG.groups().length ? ['it-armchair', t('me.forHome'), () => ui.open('goods')] : null, hb ? ['pin', t('me.toHome'), () => ui.locate({ x: hb.x, z: hb.z, label: t('hud.myHome') })] : null].filter(Boolean).map(([i, tx, go]) => h('button.do', { click: go }, icon(i), h('span', tx))))],
  foot: h('div.row', btn(t('me.editLook'), () => ui.openCustomizer(), { ic: 'hanger' }), btn(t('me.rename'), () => ui.open('rename'), { kind: 'quiet', ic: 'edit' })) });
}

/** Another nickname: the server knows the price, the rules and the month of waiting; `check` costs nothing. */
function rename(ui, w) {
  const R = ui.renameData, val = () => w.inp.value.replace(/\s+/g, ' ').trim();
  if (!w.inp) {
    ui.renaming = false; let tm = 0; const ask = () => { clearTimeout(tm); tm = setTimeout(() => { if (val().length > 2) ui.send('rename', { name: val(), check: true }); }, 350); };
    w.inp = h('input.fld', { type: 'text', maxlength: '16', value: nick(ui.self), 'aria-label': t('rename.new'), autocomplete: 'off', spellcheck: 'false', on: { input: () => { w.touched = true; w.sure = false; rename(ui, w); ask(); }, keydown: (e) => { if (e.key !== 'Escape') e.stopPropagation(); } } });
    w.say = h('p.rename__say', { role: 'status' }); w.sug = h('div.nick__sug'); w.ask = ask; ui.send('rename', { name: `${nick(ui.self)}`, check: true });
  }
  const mine = R && R.name === val(), bad = w.touched && mine && !R.ok, ok = w.touched && mine && R.ok;
  clear(w.say, !w.touched ? t('rename.rules') : bad ? R.error : ok ? t('create.free') : val().length < 3 ? t('rename.short') : t('create.checking')); w.say.className = `rename__say ${bad ? 'bad' : ok ? 'ok' : ''}`;
  clear(w.sug, bad ? (R.suggest || []).map((s) => h('button', { click: () => { w.inp.value = s; w.ask(); rename(ui, w); } }, s)) : null);
  const price = R?.price ? t('rename.price', { p: coinsWord(R.price) }) : ''; if (!w.box) w.box = h('div', h('label.lab', t('rename.new'), h('div', { style: { height: '6px' } }), w.inp), w.say, w.sug);
  if (!w.box.isConnected) w.fill({ title: t('rename.title'), body: w.box });
  const go = btn(w.sure ? t('rename.confirm', { price }) : t('rename.go', { price }), () => { if (!w.sure) { w.sure = true; rename(ui, w); return; } ui.renaming = true; w.sure = false; ui.send('rename', { name: val() }); }, { ic: 'check', disabled: !ok }); w.foot.hidden = false; clear(w.foot, h('div.row', go));
}

// ── story: diary pages and decisions ──
function decisions(c) {
  const L = Object.entries(c.choices || {}).map(([k, v]) => [CHOICES[k]?.[0], CHOICES[k]?.[1][v]]).filter(([a, b]) => a && b);
  return L.length ? h('div.sum', h('h3', t('journal.decisions')), h('dl.facts', L.map(([a, b]) => [h('dt', a), h('dd', b)]))) : null;
}
function diary(w, c) {
  const P = c.pages; if (!P) return null; const F = P.found || [], H = P.hints || [];
  return h('div.sum', h('h3', t('journal.diary')), h('p.muted.small', F.length >= P.total ? t('journal.diaryAll') : t('journal.diaryCount', { a: F.length, b: P.total })), h('div.leaves', { role: 'img', 'aria-label': t('journal.diaryAria', { a: F.length, b: P.total }) }, Array.from({ length: P.total }, (_, i) => h('i', { cls: F.some((p) => p.n === i + 1) ? 'on' : '' }))),
    F.map((p) => { const open = w.leaf === p.id; return h('div.quest', { cls: open ? 'open' : '' }, h('button.quest__h', { 'aria-expanded': String(open), click: () => { w.leaf = open ? null : p.id; w.render(w, w.arg); } }, h('span.pic.wood', icon('book')), h('span.grow', h('h4', p.title), h('p', t('journal.page', { n: p.n }))), icon('down')), open ? h('p.leaf', p.text) : null); }),
    H.length ? [h('p.muted.small', { style: { margin: '10px 0 2px' } }, t('journal.whereRest')), H.slice(0, 3).map((tx) => h('p.hint', icon('search'), tx))] : null);
}

// ── journal ────────────────────────────────────────────────────────────────
function journal(ui, w, tab) {
  if (tab && !w.tab) w.tab = tab; w.tab ||= ui.camp ? 'story' : 'active';
  const Q = ui.q, c = ui.camp, act = Q.active || [], av = Q.available || [];
  const quest = (q, offer) => {
    const open = w.sel === q.id || (!offer && act.length === 1), k = QKIND[q.kind] || QKIND.daily, r = resident(q.giver), left = (q.steps || []).filter((s) => !s.done).length, step = (q.steps || []).find((s) => s.active || !s.done);
    const L = r?.look;
    return h('div.quest', { cls: open ? 'open' : '' },
      h('button.quest__h', { 'aria-expanded': String(open), click: () => { w.sel = open ? '' : q.id; w.render(w, w.arg); } }, L ? h('span.pic.face-pic', faceEl(ui, normalizeLook(L))) : h('span.pic.wood', icon(k[1])), h('span.grow', h('h4', q.title), h('p', offer ? t('journal.askedBy', { kind: k[0], name: q.giverName || r?.name || t('ui.citizen').toLowerCase() }) : left ? t('journal.leftSteps', { n: left, word: pl(left, 'ui.steps') }) : t('journal.readyTell'))), icon('down')),
      open ? h('div.quest__b', h('p', q.desc), (q.steps || []).map((s) => taskEl(ui, s, { locate: !offer })), rewardRow(q.reward, Q.pay), payNote(Q.pay, q.reward),
        offer ? btn(t('journal.accept'), () => ui.send('quest', { action: 'accept', id: q.id }), { kind: 'sm' }) : h('div.row', step?.target ? btn(t('journal.track'), () => { ui.pin(q.id); ui.locate(step.target); }, { cls: 'btn--sm' }) : null, btn(t('journal.drop'), () => ui.send('quest', { action: 'drop', id: q.id }), { kind: 'quiet', cls: 'btn--sm' }))) : null);
  };
  const body = w.tab === 'story' ? (c ? [
    h('div.day', h('div.day__n', c.day), h('div.grow', h('p.muted.small', c.chapterTitle ? t('journal.chapter', { c: c.chapter, title: c.chapterTitle }) : t('cal.dayOf', { d: c.day, t: c.total || 60 })), h('h3', c.title))),
    h('div.path', { style: { '--n': Math.min(30, c.total || 60) }, role: 'img', 'aria-label': t('journal.daysDone', { a: c.day - 1, b: c.total || 60 }) }, Array.from({ length: c.total || 60 }, (_, i) => h('i', { cls: i + 1 < c.day || c.finished ? 'on' : i + 1 === c.day ? 'now' : '' }))),
    c.finished && c.finale ? [h('h3', c.finale.title), finalePages(c.finale).map((tx) => h('p.leaf', { style: { margin: '9px 0 0' } }, tx)), h('dl.facts', { style: { marginTop: '12px' } }, h('dt', t('cal.friends')), h('dd', c.finale.friends ?? 0), h('dt', t('cal.goodDeeds')), h('dd', c.finale.side ?? 0)), rewardRow(c.finale.reward)] : [h('p', c.story), c.canSleep ? h('div.own.sleep', icon('bed'), h('span.grow', ui.hoursTo(c.nextAt) > 9 ? lx(`Головне зроблено, можна лягати спати. Новий день історії: ${ui.left(c.nextAt)}.`, `Главное сделано, можно ложиться спать. Новый день истории: ${ui.left(c.nextAt)}.`, `The main thing is done, you can go to bed. New story day: ${ui.left(c.nextAt)}.`) : t('journal.sleepNote')), h('button.link', { click: () => ui.goHome() }, icon('pin'), t('me.toHome'))) : null, c.nextAt != null && !c.canSleep && ui.left(c.nextAt) ? h('div.own.sleep', icon('clock'), h('span.grow', ui.hoursTo(c.nextAt) > 0 ? t('journal.sleptWait', { left: ui.left(c.nextAt) }) : t('journal.sleptSoon'))) : null, h('div', { style: { margin: '12px 0 14px' } }, taskList(ui, c)), rewardRow(c.reward, c.pay), payNote(c.pay, c.reward)], decisions(c), diary(w, c)]
    : empty('calendar', t('journal.noStory'), t('journal.noStoryP')))
    : w.tab === 'active' ? (act.length ? act.map((q) => quest(q)) : empty('scroll', t('journal.noActive'), t('journal.noActiveP'), av.length ? btn(t('journal.whoHelp'), () => { w.tab = 'offers'; w.render(w); }) : null))
      : av.length ? av.map((a) => quest({ ...a.quest, giver: a.quest.giver || a.npc }, true)) : empty('smile', t('journal.noOffers'), t('journal.noOffersP'));
  const S = Q.stories, line = w.tab !== 'story' && (S?.total || Q.done) ? h('p.muted.small.told', S?.total ? t('journal.storiesOpen', { a: S.open, b: S.total }) : t('journal.questsDone', { n: Q.done })) : null;
  w.fill({ title: t('journal.title'), tabs: [['story', t('journal.tab.story'), 'book'], ['active', t('journal.tab.active'), 'scroll', act.length], ['offers', t('journal.tab.offers'), 'bang', av.length]], body: [heldNote(w.tab === 'story' ? (c?.finished ? null : c?.pay) : Q.pay), line, body] });
}

// ── things ─────────────────────────────────────────────────────────────────
const gains = (r) => h('div.gain', VITALS.filter(([k]) => r?.[k]).map(([k, n, c]) => h('span', { title: n, style: { '--c': c } }, icon(k), r[k] > 0 ? `+${r[k]}` : r[k])));
const useHint = (kind) => (['tool', 'gift', 'ingredient', 'resource', 'furniture', 'clothes', 'quest'].includes(kind) ? t(`use.${kind}`) : '');
const cell = (id, n, on, click) => h('button.cell', { cls: on ? 'on' : '', click, 'aria-pressed': String(on) }, pic(id), h('span', itemInfo(id).name), n > 1 ? h('span.cell__n', n) : null);
const items = (o) => (Array.isArray(o) ? o.map((x) => [x.id, x.qty ?? x.n ?? 1]) : Object.entries(o || {})).filter(([, n]) => n > 0);

function bag(ui, w) {
  const L = items(ui.items); if (!L.some(([id]) => id === w.sel)) w.sel = null;
  const it = w.sel && itemInfo(w.sel), eat = it && (it.restores || it.kind === 'food' || it.kind === 'drink');
  w.fill({ title: t('hud.bag'), extra: coins(ui.money, 'coins--own'), body: L.length ? h('div.grid', L.map(([id, n]) => cell(id, n, w.sel === id, () => { w.sel = w.sel === id ? null : id; w.render(w); })), Array.from({ length: Math.max(0, 8 - L.length) }, () => h('div.cell.cell--void'))) : empty('bag', t('bag.empty'), t('bag.emptyP')),
    foot: it ? h('div.buy', pic(w.sel, 'big'), h('div.grow', h('h4', it.name), eat ? gains(it.restores) : h('p', it.desc || useHint(it.kind) || t('bag.useful'))), eat ? btn(it.kind === 'drink' ? t('bag.drink') : /medic|bandage|vitamin|syrup/.test(w.sel) ? t('bag.take') : t('bag.eat'), () => ui.send('eat', { item: w.sel })) : w.sel === 'umbrella' ? btn(t('bag.umbrella'), () => ui.send('umbrella', {})) : null) : null });
}

function chest(ui, w) {
  const C = ui.chestData || { money: 0, items: {} }, act = (action, x) => ui.send('chest', { action, ...x });
  const cash = (have, action, label) => h('div.row.cash', { style: { marginBottom: '14px' } }, [10, 50].map((n) => btn(`${label} ${n}`, () => act(action, { money: n }), { kind: 'quiet', cls: 'btn--sm', disabled: have < n })), btn(`${label} ${t('chest.all')}`, () => act(action, { money: have }), { kind: 'quiet', cls: 'btn--sm', disabled: have < 1 }));
  const side = (L, action, text) => (L.length ? h('div.grid', L.map(([id, n]) => cell(id, n, false, () => act(action, { item: id })))) : h('p.muted.small', { style: { padding: '8px 0 14px' } }, text));
  w.fill({ title: C.at === 'fridge' ? t('chest.fridge') : t('chest.title'), body: h('div.two',
    h('div', h('h3', t('chest.atHome'), coins(C.money || 0)), cash(C.money || 0, 'take', t('chest.take')), side(items(C.items), 'take', t('chest.emptyHome'))),
    h('div', h('h3', t('chest.withMe'), coins(ui.money)), cash(ui.money, 'put', t('chest.put')), side(items(ui.items), 'put', t('chest.emptyBag')))),
  foot: h('p.small', t('chest.foot')) });
}

function shop(ui, w) {
  const S = ui.shopData; if (!S) return; const it = (S.items || []).find((x) => x.id === w.sel), info = it && itemInfo(it.id), shut = S.open === false;
  const max = it ? clamp(Math.min(it.stock ?? 99, Math.floor(ui.money / Math.max(1, it.price))), 1, 20) : 1; w.n = clamp(w.n || 1, 1, max);
  const broke = it && it.price * w.n > ui.money;
  w.fill({ title: S.name || t('shop.title'), extra: coins(ui.money, 'coins--own'), body: [shut ? h('p.own', { style: { marginBottom: '6px' } }, icon('clock'), S.hours ? lx(`Зараз зачинено, працює з ${S.hours[0]}:00 до ${S.hours[1]}:00`, `Сейчас закрыто, работает с ${S.hours[0]}:00 до ${S.hours[1]}:00`, `Closed now, open ${S.hours[0]}:00 to ${S.hours[1]}:00`) : t('shop.closed')) : null,
    (S.items || []).length ? h('div.shelf', S.items.map((x) => { const none = x.stock != null && x.stock < 1; return h('button.good', { cls: `${w.sel === x.id ? 'on' : ''} ${none ? 'none' : ''} ${x.price > ui.money ? 'poor' : ''}`, 'aria-pressed': String(w.sel === x.id), click: () => { w.sel = x.id; w.n = 1; w.render(w); } }, icon(itemPicture(x.id, x.name, itemInfo(x.id).kind), 'big'), h('div.good__board'), h('span.good__name', { cls: /\S{14}/.test(x.name) ? 'long longer' : /\S{12}/.test(x.name) ? 'long' : '' }, x.name), h('span.good__tag', none ? t('shop.soldOut') : coins(x.price))); })) : empty('basket', t('shop.empty'), t('shop.emptyP'))],
  foot: it ? h('div.buy', h('div.grow', h('h4', it.name), info.restores ? gains(info.restores) : h('p', it.stock != null ? t('shop.stock', { n: it.stock }) : useHint(info.kind))), h('div.step', h('button', { 'aria-label': t('ui.less'), click: () => { w.n = Math.max(1, w.n - 1); w.render(w); } }, icon('minus')), h('b', w.n), h('button', { 'aria-label': t('ui.more'), click: () => { w.n = Math.min(max, w.n + 1); w.render(w); } }, icon('plus'))),
    btn(broke ? t('shop.broke') : t('shop.buy', { sum: fmt(it.price * w.n) }), () => ui.send('buy', { shop: S.id, item: it.id, qty: w.n }), { ic: broke ? null : 'coin', disabled: shut || broke || it.stock === 0 })) : null });
}

function cook(ui, w) {
  const C = ui.cookData || { recipes: [] }, R = [...(C.recipes || [])].sort((a, b) => (b.can === true) - (a.can === true) || (a.locked === true) - (b.locked === true));
  w.fill({ title: C.id ? t('cook.title') : t('cook.recipes'), body: R.length ? R.map((r) => h('div.li', h('span.pic', icon(itemPicture(r.id, r.name, 'food'))),
    h('div.grow', h('h4', r.name, r.qty > 1 ? ` × ${r.qty}` : ''), r.locked ? h('p', t('cook.locked')) : h('div.ingr', (r.ingredients || []).map((i) => { const have = i.have ?? 0, need = i.need ?? i.qty ?? 1; return h('span', { cls: have < need ? 'no' : '' }, icon(itemPicture(i.id, i.name, 'food')), `${i.name} ${Math.min(have, 99)}/${need}`); }))),
    C.id ? btn(t('cook.go'), () => { ui.send('cook', { id: C.id, recipe: r.id }); w.close(); }, { cls: 'btn--sm', disabled: !r.can }) : r.can ? h('span.muted', { title: t('cook.allHave') }, icon('check')) : null)) : empty('pot', t('cook.empty'), t('cook.emptyP')) });
}

// ── people and houses ──────────────────────────────────────────────────────
function card(ui, w) {
  const d = ui.cardData; if (!d) return; if (d.kind === 'player' || String(d.id).startsWith('p:')) return player(ui, w, d);
  const id = String(d.id || d.npc || '').replace('n:', ''), r = resident(id) || {}, L = normalizeLook(d.look || r.look), g = d.gender || r.gender, m = mood(d.mood || d.emo, g), H = d.house, hid = typeof H === 'string' && /^\w+_\d+$/.test(H) ? H : H?.id || d.houseId || r.house, b = ui.houseOf(hid);
  const list = (x) => (Array.isArray(x) ? x.join(', ') : x), act = d.activity?.label || (typeof d.activity === 'string' ? d.activity : ''), char = list(d.character || r.character), int = list(d.interests || r.interests), needs = Object.entries(d.needs || {}).filter(([k, v]) => NEEDS[k] && Number.isFinite(v));
  const cash = typeof d.money === 'number' ? (d.money > 1200 ? t('card.rich') : d.money > 400 ? t('card.mid') : t('card.poor')) : d.money || d.moneyBand;
  const fact = (k, v) => (v ? [h('dt', k), h('dd', v)] : null);
  const gift = w.gift && items(ui.items).filter(([i]) => itemInfo(i).kind !== 'quest');
  if (w.gift) return w.fill({ body: [h('h2', { style: { fontSize: '23px', margin: '0 44px 14px 0' } }, t('card.giftTitle', { name: d.name || r.name })), gift.length ? h('div.grid', gift.map(([i, n]) => cell(i, n, false, () => { ui.send('give', { npc: id, item: i }); w.close(); }))) : empty('gift', t('card.noGift'), t('card.noGiftP'))], foot: h('div.row', btn(t('ui.back'), () => { w.gift = false; w.render(w); }, { kind: 'quiet', ic: 'back' })) });
  const at = ui.near('n:' + id), far = at ? at.d > 2.6 : null; w.far = far; // null: out of sight
  w.fill({ body: [
    h('div.card-top', faceEl(ui, L, { pane: true, emo: d.mood || d.emo }), h('div.grow', h('h2', d.name || r.name, r.surname ? ` ${r.surname}` : ''), h('p.win__sub', [d.job || r.job, d.age || r.age ? `${d.age || r.age} ${pl(d.age || r.age, 'ui.years')}` : null].filter(Boolean).join(', ')), h('p.own', icon(m.icon), m.text))),
    h('div', { style: { paddingBottom: '14px' } }, relationEl(d.relation, d.stage)),
    h('dl.facts', fact(t('card.now'), act), fact(t('card.character'), char), fact(t('card.interests'), int), fact(t('card.lives'), b?.address || H?.address || (b?.name !== 'Дом' && b?.name) || null), fact(t('card.friends'), list(d.friends)), fact(t('card.wealth'), cash)),
    needs.length ? h('div.needs', needs.map(([k, v]) => h('div', NEEDS[k][0], bar(Number(v) / 100, NEEDS[k][1])))) : null,
    d.memories?.length ? h('div.mem', h('h3', t('card.memories')), d.memories.slice().reverse().map((tx) => h('p', typeof tx === 'string' ? tx : tx.text))) : null],
  foot: h('div.row', far === false ? [btn(t('card.talk'), () => { ui.send('talk', { npc: id }); w.close(); }, { ic: 'chat' }), btn(t('card.gift'), () => { w.gift = true; w.render(w); }, { kind: 'quiet', ic: 'gift' })] : far ? btn(t('card.walkUp'), () => { w.close(); ui.walkUp('n:' + id, d.name || r.name); }, { ic: 'walk' }) : h('p.muted.small.grow', t('card.far')), b ? round('home', t('card.showHouse'), () => { ui.send('ask', { what: 'house', id: b.id }); }) : null) });
}
const starRow = (n) => h('span.stars', { role: 'img', 'aria-label': t('house.comfortAria', { n }) }, [1, 2, 3, 4, 5].map((i) => icon('star', i <= n ? 'on' : '')));
const names = (o, id) => (o || []).map((x) => (id && x.id && townNo(x) && /^p:/.test(x.id) ? `${x.name}, ID ${townNo(x)}` : x.name || x)).filter(Boolean).join(', ');
function house(ui, w) {
  const d = ui.houseData; if (!d) return; const b = ui.houseOf(d.id) || {}, own = d.own || d.id === ui.homeId, pub = String(d.id).startsWith('pub_'), kind = d.kind || b.kind;
  const deal = !own && d.free ? ui.prop.peek(d.id) : null, sale = deal && (deal.status === 'free' || deal.status === 'listed');
  w.fill({ title: d.plate && !pub ? d.plate : d.name || KIND[kind], body: [h('div.house-hero', houseArt(ui.building(d.id) || { id: d.id, kind }, ui.season, own), sale ? h('span.ribbon', t('house.forSale')) : null),
    h('div.row', { style: { justifyContent: 'space-between', marginBottom: '11px' } }, h('div', h('b', d.address || b.address), h('p.muted.small', KIND[kind] || t('me.home'))), own ? h('span.own', icon('goldhome'), t('house.yourHome')) : null),
    h('dl.facts', h('dt', t('house.owners')), h('dd', names(d.owners, true) || (pub ? t('house.city') : t('house.free'))), names(d.residents) && names(d.residents) !== names(d.owners) ? [h('dt', t('house.residents')), h('dd', names(d.residents))] : null, d.comfort || b.comfort ? [h('dt', t('house.comfort')), h('dd', starRow(d.comfort || b.comfort))] : null, d.rooms ? [h('dt', t('house.rooms')), h('dd', `${d.rooms}${d.floors ? t('house.floors', { n: d.floors }) : ''}`)] : null, d.condition != null ? [h('dt', t('house.cond')), h('dd', d.condition > 75 ? t('house.cond.great') : d.condition > 45 ? t('house.cond.good') : t('house.cond.bad'), bar(d.condition / 100, d.condition > 45 ? '#5c9430' : '#d8483c', 'cond'))] : null),
    d.free ? h('p.muted.small', t('house.freeNote')) : !own && !pub ? h('p.muted.small', t('house.guestNote')) : null],
  foot: h('div.row', sale ? btn(t('house.buyFor', { price: fmt(deal.price) }), () => ui.prop.open(d.id, true), { ic: 'coin' }) : null, !own && !pub && !d.free ? btn(t('house.knock'), () => { ui.send('knock', { buildingId: d.id }); w.close(); }, { ic: 'knock' }) : null, d.x != null || b.x != null ? locate(ui, { x: d.x ?? b.x, z: d.z ?? b.z, label: own ? t('hud.myHome') : d.name || d.address }) : null) });
}

function houses(ui, w) {
  const v = ui.view(), f = (w.q || '').toLowerCase(), all = ui.list.map((b) => ({ ...b, d: v ? Math.hypot(b.x - v.x, b.z - v.z) : 0 }));
  const mine = all.find((b) => b.id === ui.homeId), rest = all.filter((b) => b.id !== ui.homeId && (!f || `${b.name} ${b.address} ${names(b.owners)} ${KIND[b.kind] || ''}`.toLowerCase().includes(f)));
  w.tab ||= 'npc'; const tabOf = (b) => (b.kind !== 'house' ? 'pub' : b.playerHome ? 'player' : 'npc'), show = rest.filter((b) => f || tabOf(b) === w.tab).sort((a, b) => a.d - b.d);
  const row = (b, own) => h('button.li', { cls: own ? 'mine' : '', click: () => ui.send('ask', { what: 'house', id: b.id }) }, houseIcon(ui.building(b.id) || b, own), h('span.grow', h('h4', own ? t('hud.myHome') : b.kind !== 'house' ? b.name || KIND[b.kind] : names(b.owners) || t('houses.free')), h('p', [b.address, b.kind !== 'house' ? KIND[b.kind] : null].filter(Boolean).join(', '))), h('span.muted.small', distText(b.d)), icon('chevron'));
  if (!w.input) w.input = h('input', { type: 'search', placeholder: t('houses.search'), 'aria-label': t('houses.searchAria'), on: { input: () => { w.q = w.input.value.trim(); w.paint(); }, keydown: (e) => { if (e.key !== 'Escape') e.stopPropagation(); } } });
  else { w.input.placeholder = t('houses.search'); w.input.setAttribute('aria-label', t('houses.searchAria')); }
  w.listEl ||= h('div'); w.paint = () => { houses(ui, w); };
  clear(w.listEl, mine && !f ? row(mine, true) : null, show.length ? show.map((b) => row(b)) : empty('home', t('houses.empty'), t('houses.emptyP')));
  const focused = document.activeElement === w.input;
  if (!w.box) w.box = h('div', h('div.find', w.input), w.listEl);
  w.fill({ title: t('hud.houses'), tabs: f ? null : [['npc', t('houses.tab.npc'), 'users'], ['player', t('houses.tab.player'), 'home'], ['pub', t('houses.tab.pub'), 'basket']], body: w.box, foot: h('div.row', btn(t('houses.buy'), () => ui.open('estate'), { ic: 'coin' })) });
  if (focused) w.input.focus();
}

function family(ui, w) {
  const f = ui.self.family;
  if (!f) {
    const inp = h('input.fld', { type: 'text', maxlength: '28', placeholder: t('family.placeholder'), on: { keydown: (e) => { if (e.key !== 'Escape') e.stopPropagation(); } } });
    return w.fill({ title: t('family.title'), body: [h('p', t('family.intro')), h('label.lab', t('family.askName'), h('div', { style: { height: '6px' } }), inp)], foot: h('div.row', btn(t('family.create'), () => ui.send('family_create', { name: inp.value.trim() }), { ic: 'family' })) });
  }
  const need = [['wood', 4 * f.level], ['brick', 3 * f.level]], have = Object.fromEntries(items(ui.items)), ok = need.every(([i, n]) => (have[i] || 0) >= n);
  w.fill({ title: f.name, extra: h('span.own', icon('fire'), t('family.hearth', { n: f.level })), body: [h('p.muted', t('family.underRoof', { n: f.members?.length || 1, word: pl(f.members?.length || 1, 'ui.people') })),
    (f.members || []).map((m) => h('div.li', h('span.pic.face-pic', faceEl(ui, String(m.telegramId) === String(ui.selfId).replace('p:', '') ? ui.look : normalizeLook(m.avatar || m.look || ui.lookOf('p:' + m.telegramId)))), h('div.grow', h('h4', m.nickname), h('p', `${t('family.level', { n: m.level })}${m.telegramId === f.ownerId ? t('family.head') : ''}`)))),
    h('h3', { style: { margin: '16px 0 4px', fontSize: '17px' } }, t('family.upgradeTitle', { n: f.level + 1 })), h('div.ingr', need.map(([i, n]) => h('span', { cls: (have[i] || 0) < n ? 'no' : '' }, pic(i), `${itemInfo(i).name} ${have[i] || 0}/${n}`))),
    h('p.muted.small', { style: { marginTop: '12px' } }, t('family.inviteHint'))],
  foot: h('div.row', btn(t('family.upgrade'), () => ui.send('family_upgrade', {}), { ic: 'fire', disabled: !ok }), btn(w.sure ? t('family.leaveSure') : t('ui.exit'), () => { if (w.sure) { ui.send('family_leave', {}); w.close(); } else { w.sure = true; w.render(w); } }, { kind: w.sure ? 'danger' : 'quiet' })) });
}

/** Small screens: everything that has no room of its own on the HUD. */
function menu(ui, w) {
  ui.shopG.ensure();
  const H = ui.hud, v = H.vals, dot = (d) => (d && !d.hidden ? h('span.dot', d.textContent) : null);
  const row = (ic, tx, p, go, d) => h('button.mtile', { click: go, title: p }, h('span.pic.wood', icon(ic), dot(d)), h('b', tx));
  w.fill({ title: t('menu.title'), body: [v.food == null && v.energy == null ? null : h('div.needs', { role: 'group', 'aria-label': t('hud.vitals') }, H.needs()), h('div.mtiles', [
    row('bag', t('hud.bag'), t('menu.bagSub'), () => ui.open('bag')), row('book', t('hud.journal'), t('menu.journalSub'), () => ui.open('journal'), H.qdot), row('briefcase', t('hud.work'), t('menu.workSub'), () => ui.open('living')), ui.h.transport?.()?.taxi?.open ? row('it-taxi', t('menu.taxi'), t('menu.taxiSub'), () => { w.close(); ui.h.transport().taxi.open(); }) : null, row('home', t('hud.houses'), t('menu.housesSub'), () => ui.open('houses')), row('coin', t('menu.money'), t('menu.moneySub'), () => ui.open('money')), row('goldhome', t('menu.estate'), t('menu.estateSub'), () => ui.open('estate')), row('key', t('menu.biz'), t('menu.bizSub'), () => ui.open('biz')), ui.shopG.groups().length ? row('it-armchair', t('menu.goods'), t('menu.goodsSub'), () => ui.open('goods')) : null, row('star3', t('stars.title'), t('stars.menuSub'), () => ui.open('stars')),
    ui.self.mayor ? row('crest', t('menu.mayor'), t('menu.mayorSub'), () => { w.close(); ui.openMayor(); }, H.cdot) : null, row('users', t('hud.online'), t('menu.onlineSub'), () => ui.open('online')), ui.h.onToggleCamera ? row('camera', t('menu.camera'), t('hud.camera'), () => { w.close(); ui.h.onToggleCamera(); }) : null, row('gear', t('hud.settings'), t('menu.settingsSub'), () => ui.open('settings')),
  ])] });
}

function settings(ui, w) {
  const H = ui.h, muted = H.isMuted?.() ?? ui.muted, tog = h('button.tog', { role: 'switch', 'aria-checked': String(!muted), 'aria-label': t('settings.soundAria'), click: () => { const m = H.onToggleAudio?.(); ui.muted = typeof m === 'boolean' ? m : !ui.muted; tog.setAttribute('aria-checked', String(!ui.muted)); } });
  const topoOn = H.getToponymsVisible?.() ?? true, topoTog = H.onToggleToponyms ? h('button.tog', { role: 'switch', 'aria-checked': String(topoOn), 'aria-label': t('settings.toponyms'), click: () => { const on = H.onToggleToponyms(); topoTog.setAttribute('aria-checked', String(on)); } }) : null;
  const langSeg = seg(LANGS.map((code) => [code, LANG_LABELS[code]]), getLang(), (code) => { setLang(code); }, t('settings.lang'));
  w.fill({ title: t('settings.title'), body: [
    h('div.set.set--col', h('div', t('settings.lang'), h('p', t('settings.langHint'))), langSeg),
    h('div.set.set--col', h('div', t('settings.graphics'), h('p', t('settings.graphicsHint'))), seg([['auto', t('settings.q.auto')], ['low', t('settings.q.low')], ['medium', t('settings.q.medium')], ['high', t('settings.q.high')]], H.getQuality?.() || ui.quality || 'auto', (q) => { ui.quality = q; H.onQuality?.(q); }, t('settings.graphics'))),
    h('div.set.set--col', h('div', t('settings.season'), h('p', t('settings.seasonHint'))), seg([['auto', t('settings.season.auto')], ['spring', t('season.spring')], ['summer', t('season.summer')], ['autumn', t('season.autumn')], ['winter', t('season.winter')]], H.getSeason?.() || 'auto', (s) => { H.onSeason?.(s); }, t('settings.season'))),
    h('div.set', t('settings.sound'), tog),
    topoTog ? h('div.set', t('settings.toponyms'), topoTog) : null,
    h('div.set.set--col', t('settings.camera'), seg([['follow', t('settings.cam.follow'), 'walk'], ['free', t('settings.cam.free'), 'camera']], ui.cam === 'free' ? 'free' : 'follow', (m) => { if ((ui.cam || 'follow') !== m) H.onToggleCamera?.(); w.close(); }, t('settings.camera'))),
    H.onFullscreen ? h('div.set', t('settings.fullscreen'), btn(t('settings.expand'), () => H.onFullscreen(), { kind: 'quiet', cls: 'btn--sm', ic: 'expand' })) : null,
    ui.fine ? h('div.keys', [['WASD', t('settings.key.wasd')], ['E', t('settings.key.e')], [t('settings.key.spaceKey'), t('settings.key.space')], ['F', t('settings.key.f')], ['Esc', t('settings.key.esc')]].map(([k, tx]) => [h('kbd', k), h('span', tx)])) : h('p.muted.small', { style: { marginTop: '14px' } }, t('settings.touchHint')),
    H.canNewPlayer?.() ? h('div.set', h('div', t('settings.newPlayer'), h('p', t('settings.newPlayerHint'))), btn(t('settings.newPlayerBtn'), () => H.onNewPlayer?.(), { kind: 'quiet', cls: 'btn--sm', ic: 'user' })) : null,
    w.out ? h('div.quit', h('h3', t('settings.quitQ')), h('p', t('settings.quitP')), h('div.row', btn(t('ui.stay'), () => { w.out = false; w.render(w); }, { kind: 'quiet' }), btn(t('ui.exit'), () => ui.logout(), { ic: 'leave' }))) : h('div.set', h('div', t('settings.endGame'), h('p', t('settings.endGameHint'))), btn(t('ui.exit'), () => { w.out = true; w.render(w); w.body.scrollTop = 1e6; }, { kind: 'quiet', cls: 'btn--sm', ic: 'leave' }))] });
}

export const SCREENS = { me, rename, journal, bag, chest, shop, cook, card, house, houses, family, menu, settings };
export const WIDE = new Set(['shop', 'chest', 'map']);
void setText; void WEEKDAY;
