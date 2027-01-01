/**
 * Governor only: what the town workers (bots) earn for him, and the switches by trade. Loaded by mayor.js for the governor, never for anybody else;
 * the server answers `crew report` to him alone. Message: docs/ECONOMY.md, `crew` report.
 */
import { h, icon, btn, coins, bar, plural, fmt, seg } from './dom.js';
import { money, empty } from './property.js';

export const CREW_CSS = `
.crew__now { border-radius: 15px; padding: 13px 16px 14px; margin-bottom: 10px; background: linear-gradient(#ffe3a0, #ffd27a); box-shadow: inset 0 0 0 2px #dda94a; } .crew__now > span:first-child { display: block; font-weight: 700; font-size: 14px; color: #6b4a1c; } .crew__now .coins { font: 900 34px/1.15 var(--display); gap: 9px; } .crew__now .coins .ic { width: 33px; height: 33px; } .crew__now .bar { height: 11px; margin: 9px 0 6px; background: rgba(107, 74, 28, .22); } .crew__now small { font-size: 13.5px; font-weight: 600; color: #6b4a1c; line-height: 1.35; display: block; }
.crew__days { display: flex; align-items: flex-end; gap: 6px; height: 128px; margin: 6px 0 2px; } .crew__days > div { flex: 1; min-width: 0; height: 100%; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; gap: 4px; font-size: 12.5px; font-weight: 700; font-variant-numeric: tabular-nums; } .crew__days i { width: 100%; max-width: 46px; background: #c99a5b; border-radius: 5px 5px 2px 2px; min-height: 3px; } .crew__days .now i { background: #e0962a; } .crew__days small { font-size: 12px; color: var(--ink-2); font-weight: 600; white-space: nowrap; }
.crew__k { display: flex; align-items: center; gap: 12px; padding: 9px 0; border-bottom: 1.5px solid var(--line); min-height: 58px; } .crew__k:last-child { border: 0; } .crew__k b { display: block; font-size: 15.5px; line-height: 1.25; } .crew__k small { font-size: 13.5px; line-height: 1.3; color: var(--ink-2); } .crew__k.off b { color: var(--ink-2); } .crew__k .coins { flex: none; font-weight: 800; }
`;
const people = (n, one, few, many) => `${fmt(n)} ${plural(n, one, few, many)}`;

/** @param {object} P the panel of mayor.js: P.crew_ = last report, P.crewPlaces = places read so far @param {object} w the cabinet window */
export function crewPage(P, w) {
  const ui = P.ui, c = P.crew_; if (!c) return P._late('crew', 'Спрашиваем, как идут дела на работах.');
  w.crew ||= 'sum'; const again = () => w.render(w, w.arg);
  return [seg([['sum', 'Доход'], ['kinds', 'Профессии'], ['places', 'Места']], w.crew, (v) => { w.crew = v; w.q = ''; w.body.scrollTop = 0; again(); }, 'Что показать'), h('div', { style: { height: '12px' } }), w.crew === 'kinds' ? kinds(ui, P, w, c) : w.crew === 'places' ? places(ui, P, w, c, again) : sum(c)];
}

function sum(c) {
  const D = [...(c.days || []).slice(-6).map((d) => ({ n: d.total })), { n: c.today, now: true }], top = Math.max(...D.map((d) => d.n), 1), last = (c.days || []).at(-1), full = c.today >= c.cap;
  return [h('div.crew__now', h('span', 'Сегодня горожане заработали для вас'), coins(c.today), bar(c.cap ? c.today / c.cap : 0, '#b5651d'), h('small', full ? `Это предел дня: ${money(c.cap)}. Завтра счёт начнётся заново.` : `Предел дня ${money(c.cap)}. Чем больше игроков в городе, тем он выше, но не больше 500.`)),
    h('div.fact3', h('div', h('b', fmt(c.week)), h('span', 'за 7 дней')), c.ever != null ? h('div', h('b', fmt(c.ever)), h('span', 'за всё время')) : null),
    h('div.sum', h('h3', 'По дням'), D.length > 1 ? h('div.crew__days', { role: 'img', 'aria-label': `Доход по дням: ${D.map((d) => d.n).join(', ')}` }, D.map((d, i) => h('div', { cls: d.now ? 'now' : '' }, fmt(d.n), h('i', { style: { height: `${Math.round((d.n / top) * 78)}px` } }), h('small', d.now ? 'сейчас' : i === D.length - 2 ? 'вчера' : '\u00a0')))) : h('p.muted.small', 'Завтра здесь появится первый столбик.')),
    last ? h('div.sum', h('h3', 'Откуда монеты вчера'), [['Покупатели и гости', last.customers], ['Городские службы', last.fixed], ['Дела игроков', last.business]].filter(([, n]) => n).map(([t, n]) => h('div.why', h('span', t), h('b', fmt(n)))), last.tax ? h('div.why', h('span', 'Налог в казну города'), h('b', `−${fmt(last.tax)}`)) : null) : null,
    h('p.note', icon('users'), `Сейчас на работе ${people(c.bots, 'горожанин', 'горожанина', 'горожан')} и ${people(c.players, 'игрок', 'игрока', 'игроков')}. Игрок всегда занимает место первым, горожанин уступает.`)];
}

function kinds(ui, P, w, c) {
  const K = [...(c.kinds || [])].sort((a, b) => b.posts - a.posts || a.title.localeCompare(b.title, 'ru')), box = h('div');
  const row = (k) => { const el = h('div.crew__k', { cls: k.on ? '' : 'off' }, h('span.grow', h('b', k.title), h('small', k.on ? `${people(k.posts, 'место', 'места', 'мест')}, сейчас горожан: ${k.bots}${k.players ? `, игроков: ${k.players}` : ''}` : `${people(k.posts, 'место', 'места', 'мест')} только для игроков${k.players ? `, сейчас ${k.players}` : ''}`)),
    h('button.tog', { role: 'switch', 'aria-checked': String(k.on), 'aria-label': `${k.title}: горожане работают`, click: () => { k.on = !k.on; ui.send('crew', { cmd: 'switch', kind: k.id, on: k.on }); w.render(w, w.arg); } })); return el; };
  w.paint = () => { const q = (w.q || '').trim().toLowerCase(), L = K.filter((k) => k.title.toLowerCase().includes(q)); box.replaceChildren(...(L.length ? L.map(row) : [h('p.muted', { style: { padding: '14px 0' } }, 'Такой профессии в городе нет.')])); }; w.paint();
  const off = K.filter((k) => !k.on).length;
  return [h('p.muted.small', { style: { marginBottom: '8px' } }, `Выключите профессию, и эти места останутся игрокам. Дохода с них не будет.${off ? ` Сейчас выключено: ${off}.` : ''}`), K.length > 8 ? P._filter(w, 'Найти профессию') : null, box];
}

function places(ui, P, w, c, again) {
  const L = P.crewPlaces || c.places || [], left = c.total - L.length;
  if (!L.length) return empty('briefcase', 'Мест пока нет', 'Они появятся, когда откроются первые заведения.');
  return [h('p.muted.small', { style: { marginBottom: '4px' } }, `${people(c.total, 'место', 'места', 'мест')}, сначала самые доходные за 7 дней.`), L.map((p) => h('div.crew__k', h('span.grow', h('b', p.name), h('small', `${[...new Set(p.jobs)].join(', ')}. ${p.players ? `Игроков: ${p.players}. ` : ''}${p.today ? `Сегодня ${fmt(p.today)}.` : 'Сегодня пока ничего.'}`)), coins(p.week))),
    left > 0 ? h('div.row', { style: { marginTop: '12px' } }, btn(P.crewWait ? 'Загружаем' : 'Показать ещё', () => { P.crewWait = true; ui.send('crew', { cmd: 'report', page: Math.ceil(L.length / 40) }); again(); }, { kind: 'quiet', disabled: Boolean(P.crewWait) })) : null];
}
