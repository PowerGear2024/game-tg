/**
 * Jobs: board, running shift, little tasks, payday. Messages: see the top of backend/sim/careers.py.
 * mountJobs(ui) → { msg(m), open() }. The strip of the running shift is a dock of layout.js, so it never lies over the HUD.
 */
import { h, icon, btn, coins, bar, clear, fmt, plural, setText, clamp, seg } from './dom.js';
import { itemPicture, ITEMS, GLYPHS, PICTURES } from './icons.js';
import { distText } from './data.js';
import { getLang, tText } from '../i18n.js';
import { localizeKharkiv } from './citymap-kharkiv.js';

const jl = (uk, ru, en) => { const l = getLang(); return l === 'uk' ? uk : l === 'en' ? en : ru; };
const JOB_TITLES_UK = {
  'Водитель трамвая': 'Водій трамвая',
  'Музыкант': 'Музикант',
  'Фотограф': 'Фотограф',
  'Дворник': 'Двірник',
  'Экскурсовод': 'Екскурсовод',
  'Медсестра / медбрат': 'Медсестра / медбрат',
  'Помощник врача скорой': 'Помічник лікаря швидкої',
  'Помощник ветеринара': 'Помічник ветеринара',
  'Таксист': 'Таксист',
  'Помощник в гостинице': 'Помічник у готелі',
  'Строитель': 'Будівельник',
  'Патрульный': 'Патрульний',
  'Пекарь': 'Пекар',
  'Продавец': 'Продавець',
  'Почтальон': 'Листоноша',
  'Бариста': 'Бариста',
  'Библиотекарь': 'Бібліотекар',
  'Флорист': 'Флорист',
  'Автомеханик': 'Автомеханік',
  'Фермер': 'Фермер',
  'Официант': 'Офіціант',
  'Повар': 'Кухар',
  'Врач': 'Лікар',
  'Садовник': 'Садівник',
};
const JOB_TITLES_EN = {
  'Водитель трамвая': 'Tram driver',
  'Музыкант': 'Musician',
  'Фотограф': 'Photographer',
  'Дворник': 'Street cleaner',
  'Экскурсовод': 'Tour guide',
  'Медсестра / медбрат': 'Nurse',
  'Помощник врача скорой': 'Paramedic assistant',
  'Помощник ветеринара': 'Vet assistant',
  'Таксист': 'Taxi driver',
  'Помощник в гостинице': 'Hotel assistant',
  'Строитель': 'Builder',
  'Патрульный': 'Patrol officer',
  'Пекарь': 'Baker',
  'Продавец': 'Shop assistant',
  'Почтальон': 'Courier',
  'Бариста': 'Barista',
  'Библиотекарь': 'Librarian',
  'Флорист': 'Florist',
  'Автомеханик': 'Mechanic',
  'Фермер': 'Farmer',
  'Официант': 'Waiter',
  'Повар': 'Cook',
  'Врач': 'Doctor',
  'Садовник': 'Gardener',
};
const jobTitle = (s) => { const l = getLang(); return l === 'uk' ? (JOB_TITLES_UK[s] || tText(s)) : l === 'en' ? (JOB_TITLES_EN[s] || tText(s)) : s; };
const placeLoc = (s) => (s ? localizeKharkiv(null, s) : '');

const CSS = `
.jobs__top { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: center; justify-content: space-between; padding: 2px 0 10px; font-size: 14px; color: var(--ink-2); font-weight: 600; }
.jobs__grid { display: grid; gap: 8px; }
.jb { display: grid; grid-template-columns: 46px 1fr auto; gap: 2px 12px; align-items: center; text-align: left; padding: 10px 12px; border-radius: 12px; background: var(--plaster-hi); box-shadow: inset 0 0 0 2px var(--line); width: 100%; }
.jb:hover { box-shadow: inset 0 0 0 2px var(--timber); } .jb.shut { background: transparent; }
.jb__ic { width: 46px; height: 46px; border-radius: 11px; display: grid; place-items: center; background: var(--timber); color: #ffe7b8; grid-row: span 2; } .jb__ic .ic { width: 30px; height: 30px; } .shut .jb__ic { background: #a98c6c; }
.jb h4 { font-size: 16.5px; line-height: 1.2; } .jb p { font-size: 13.5px; line-height: 1.3; color: var(--ink-2); grid-column: 2; }
.jb__pay { grid-row: span 2; text-align: right; font-size: 12.5px; color: var(--ink-2); } .jb__pay .coins { display: flex; font-size: 17px; color: var(--ink); justify-content: flex-end; }
.up { color: #3d7417; font-weight: 700; } .down { color: #a33b22; font-weight: 700; }
.jobs__now { display: block; margin-top: 7px; font-size: 14px; font-weight: 600; color: var(--ink-2); } .jobs__does { font-size: 15.5px; line-height: 1.45; margin: 0 0 14px; }
.jfacts { display: grid; grid-template-columns: repeat(auto-fit, minmax(132px, 1fr)); gap: 8px; margin-bottom: 16px; }
.jfact { padding: 8px 11px 9px; border-radius: 11px; background: var(--plaster-hi); box-shadow: inset 0 0 0 2px var(--line); font-size: 12.5px; color: var(--ink-2); } .jfact b { display: block; font: 800 16.5px/1.25 var(--display); color: var(--ink); }
.jobs h3 { font-size: 17px; margin: 2px 0 6px; }
.jtask { display: flex; gap: 10px; align-items: center; padding: 8px 0; border-bottom: 1.5px solid var(--line); font-size: 15px; min-height: 42px; } .jtask:last-child { border: 0; } .jtask .ic { width: 20px; height: 20px; color: var(--meadow); flex: none; } .jtask.lock { color: var(--ink-2); } .jtask.lock .ic { color: #a98c6c; } .jtask small { margin-left: auto; font-size: 13px; white-space: nowrap; }
.ladder { display: flex; flex-wrap: wrap; gap: 8px 5px; margin: 4px 0 16px; } .ladder span { flex: 1 1 auto; min-width: min-content; padding-top: 7px; border-top: 5px solid var(--line); font-size: 12px; line-height: 1.2; color: var(--ink-2); overflow-wrap: break-word; } .ladder span.on { border-color: var(--lantern-d); color: var(--ink); font-weight: 700; }
/* running shift */
.shift { position: absolute; display: flex; flex-direction: column; background: var(--night-2); color: var(--snowy); border-radius: 14px; box-shadow: inset 0 0 0 1.5px var(--night-line); padding: 7px 11px 8px; text-align: left; font-size: 13.5px; line-height: 1.25; pointer-events: auto; overflow: hidden; }
.shift__r { display: flex; align-items: center; gap: 8px; } .shift__r > .ic { width: 21px; height: 21px; color: var(--lantern); flex: none; } .shift__r b { font: 800 14.5px/1.2 var(--display); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .shift__t { margin-left: auto; font-variant-numeric: tabular-nums; font-weight: 700; } .shift__t.hot { color: #ff9a8a; }
.shift__p { height: 5px; border-radius: 3px; background: rgba(255, 255, 255, .18); margin-top: 6px; overflow: hidden; } .shift__p i { display: block; height: 100%; width: 100%; background: var(--lantern); transform-origin: 0 50%; transition: transform .4s; }
.shift__c { display: flex; gap: 7px; align-items: center; margin-top: 6px; min-width: 0; color: #e8edf3; } .shift__c span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; } .shift__c em { font-style: normal; color: var(--lantern); font-weight: 700; } .shift__c .shift__p { flex: none; width: 44px; margin: 0 0 0 auto; } .shift__c .shift__p i { background: #7ed957; } .shift__c .shift__p.hot i { background: #ff7a66; }
.shift.flash { animation: jflash .7s; } @keyframes jflash { 40% { box-shadow: inset 0 0 0 2.5px var(--lantern); } }
.jnow { padding: 12px 14px; border-radius: 12px; background: var(--plaster-hi); box-shadow: inset 0 0 0 2px var(--line); margin-bottom: 14px; } .jnow p { font-size: 16px; line-height: 1.4; } .jnow small { color: var(--ink-2); font-size: 13.5px; }
/* little tasks */
.win--task .win__body { display: flex; flex-direction: column; gap: 12px; padding-bottom: 14px; } .win--task { user-select: none; -webkit-user-select: none; }
.mq { font-size: 16px; line-height: 1.35; font-weight: 600; min-height: 22px; } .mq small { display: block; font-weight: 500; font-size: 13.5px; color: var(--ink-2); }
.mgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); gap: 8px; } .mgrid--3 { grid-template-columns: repeat(3, 1fr); } .mgrid--4 { grid-template-columns: repeat(4, 1fr); }
.mt { min-height: 78px; border-radius: 12px; background: var(--plaster-hi); box-shadow: inset 0 0 0 2px var(--line), inset 0 -4px 0 var(--plaster-lo); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; padding: 7px 5px 9px; font-weight: 700; font-size: 13.5px; line-height: 1.15; text-align: center; color: var(--ink); position: relative; touch-action: manipulation; overflow-wrap: anywhere; }
.mt .ic { width: 34px; height: 34px; } .mt:active { transform: translateY(2px); } .mt.on { background: #ffe3a0; box-shadow: inset 0 0 0 3px var(--lantern-d); } .mt.dim .ic { filter: grayscale(.7) brightness(.62) sepia(.35); } .mt.lit { background: var(--lantern); } .mt i { position: absolute; right: 5px; top: 4px; min-width: 21px; height: 21px; border-radius: 11px; background: var(--roof); color: #fff; font: 800 12.5px/21px var(--display); }
.mt--text { min-height: 54px; font-size: 15px; } .mgrid--3 .mt--text { font-size: 13px; padding-left: 3px; padding-right: 3px; } .mt__sw { width: 30px; height: 30px; border-radius: 50%; box-shadow: inset 0 0 0 2px rgba(58, 33, 18, .3); }
.mbasket { display: flex; flex-wrap: wrap; gap: 6px; min-height: 40px; padding: 5px; border-radius: 11px; background: rgba(116, 72, 42, .13); align-items: center; font-size: 14px; color: var(--ink-2); } .mbasket button, .mbasket > span { min-height: 34px; padding: 3px 10px; border-radius: 9px; background: var(--plaster-hi); box-shadow: inset 0 0 0 2px var(--line); display: inline-flex; gap: 5px; align-items: center; font-weight: 700; color: var(--ink); } .mbasket .ic { width: 22px; height: 22px; }
.mbar { height: 46px; border-radius: 12px; background: #5b3a22; position: relative; overflow: hidden; box-shadow: inset 0 0 0 3px var(--timber-d); } .mbar > u { position: absolute; top: 3px; bottom: 3px; background: #79b84a; opacity: .4; } .mbar > u.on { opacity: 1; } .mbar > u.hit { background: var(--lantern); opacity: .85; } .mbar > s { position: absolute; top: -2px; bottom: -2px; width: 6px; margin-left: -3px; background: #fff; border-radius: 3px; box-shadow: 0 0 0 2px rgba(0, 0, 0, .35); left: 0; }
.mbar > em { position: absolute; left: 0; top: 0; bottom: 0; width: 100%; background: linear-gradient(90deg, #d8891b, #ffc53d); transform-origin: 0 50%; transform: scaleX(0); }
.mbig { min-height: 88px; font-size: 21px; width: 100%; touch-action: none; } .mbig.held { transform: translateY(3px); filter: brightness(.94); }
.mlanes { display: grid; grid-template-columns: repeat(3, 1fr); gap: 7px; height: min(250px, 34dvh); position: relative; overflow: hidden; border-radius: 12px; background: #5b3a22; box-shadow: inset 0 0 0 3px var(--timber-d); padding: 3px; } .mlane { background: rgba(255, 240, 210, .09); border-radius: 8px; } .mline { position: absolute; left: 3px; right: 3px; bottom: 30px; height: 24px; background: rgba(255, 197, 61, .28); box-shadow: 0 0 0 2px var(--lantern); border-radius: 6px; } .mnote { position: absolute; width: calc((100% - 36px) / 3); height: 24px; border-radius: 9px; background: var(--c); box-shadow: inset 0 -4px 0 rgba(0, 0, 0, .25), inset 0 0 0 2px rgba(255, 255, 255, .35); top: 0; will-change: transform; } .mnote.ok { opacity: 0; transition: opacity .12s; }
.mkeys { display: grid; grid-template-columns: repeat(3, 1fr); gap: 7px; } .mkeys .mt { min-height: 76px; touch-action: none; background: var(--c); color: #fff; box-shadow: inset 0 -5px 0 rgba(0, 0, 0, .25); font-size: 20px; }
.mcash { display: flex; justify-content: space-between; align-items: baseline; font-size: 15px; } .mcash b { font: 800 25px/1.1 var(--display); } .mcoin { border-radius: 50%; aspect-ratio: 1; max-width: 84px; width: 100%; margin: auto; min-height: 0; background: var(--lantern); box-shadow: inset 0 0 0 3px #9a5f12, inset 0 -5px 0 var(--lantern-d); font: 800 21px/1 var(--display); }
.mrow { display: flex; gap: 8px; } .mrow .btn { flex: 1; } .mitem { display: flex; align-items: center; justify-content: center; gap: 12px; min-height: 84px; font: 800 19px/1.2 var(--display); text-align: center; animation: say .2s; } .mitem .ic { width: 56px; height: 56px; }
/* payday */
.jend { text-align: center; padding: 2px 0 12px; } .jend__n { font: 800 42px/1.1 var(--display); display: inline-flex; gap: 9px; align-items: center; } .jend__n .ic { width: 40px; height: 40px; } .jend p { color: var(--ink-2); font-size: 14.5px; }
.jsum { display: grid; grid-template-columns: 1fr auto; gap: 5px 14px; font-size: 15px; padding: 10px 14px; background: var(--plaster-hi); border-radius: 12px; box-shadow: inset 0 0 0 2px var(--line); margin-bottom: 14px; } .jsum b { text-align: right; font-variant-numeric: tabular-nums; }
.jsays { margin: 0 0 14px; padding: 10px 14px; border-radius: 4px 14px 14px 14px; background: #fff; font-size: 15px; line-height: 1.35; } .jsays b { display: block; font-size: 13px; color: var(--ink-2); }
.jrank { padding: 11px 14px; border-radius: 12px; background: #ffe3a0; box-shadow: inset 0 0 0 2.5px var(--lantern-d); margin-bottom: 14px; font-size: 15px; } .jrank b { font: 800 18px/1.25 var(--display); display: block; }
.jstars { margin-left: auto; font-weight: 700; font-size: 13.5px; white-space: nowrap; }
@container ui (min-width: 700px) { .jobs__grid { grid-template-columns: 1fr 1fr; } }
@container ui (max-height: 480px) { .mbig { min-height: 60px; } .mlanes { height: 130px; } .mkeys .mt { min-height: 52px; } .mt { min-height: 62px; } }
@media (prefers-reduced-motion: reduce) { .shift.flash, .mitem { animation: none; } }`;

const time = (s) => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const word = (q) => (q >= 0.9 ? jl('відмінно', 'отлично', 'great') : q >= 0.7 ? jl('добре', 'хорошо', 'good') : q >= 0.45 ? jl('стерпно', 'сносно', 'fair') : jl('погано', 'плохо', 'poor'));
const LANE = ['#c9472f', '#2f7fb8', '#5c9430'];
const drawn = (id, n) => icon(ITEMS[id] ? 'it-' + id : GLYPHS[id] || PICTURES[id] ? id : itemPicture(id, n));
const pic = (i) => (i.c ? h('span.mt__sw', { style: { background: i.c } }) : drawn(i.id, i.n));

export function mountJobs(ui) {
  if (!document.getElementById('jobs-css')) document.head.append(h('style', { id: 'jobs-css' }, CSS));
  const J = { board: null, shift: null, end: null, tab: 'all', pick: null }, send = (cmd, p = {}) => ui.send('job', { cmd, ...p });
  const at = () => performance.now();

  // ── board ──
  function open() { J.pick = null; J.wait = true; send('board'); }
  const dist = (j) => { const v = ui.view(); return v ? Math.hypot(j.x - v.x, j.z - v.z) : 0; };
  const mood = (d) => (d >= 1.08 ? h('span.up', jl('потрібні люди', 'нужны люди', 'hiring')) : d <= 0.92 ? h('span.down', jl('мало замовлень', 'мало заказов', 'low demand')) : null);
  function showBoard() { ui.win.open('jobs', drawBoard, null, { wide: true }); }
  function drawBoard(w) {
    const B = J.board, one = J.pick && B.jobs.find((j) => j.id === J.pick); w.el.classList.add('jobs'); if (one) return drawJob(w, one);
    const T = { all: () => true, open: (j) => j.open, city: (j) => j.service, mine: (j) => j.shifts > 0 };
    let L = B.jobs.filter((j) => (B.place ? j.place === B.place : T[J.tab](j))); L = L.sort((a, b) => b.open - a.open || dist(a) - dist(b));
    w.fill({
      title: B.place ? placeLoc(L[0]?.placeName) || jl('Робота', 'Работа', 'Job') : jl('Робота в місті', 'Работа в городе', 'Jobs in the city'), extra: ui.money == null ? null : coins(ui.money, 'coins--own'),
      body: [
        h('div.jobs__top', h('span', B.today >= B.max ? jl('На сьогодні норму виконано, приходьте завтра', 'На сегодня норма выполнена, приходите завтра', 'Daily limit reached, come back tomorrow') : jl(`Сьогодні відпрацьовано ${Math.floor(B.today / 60)} із ${B.max / 60} год`, `Сегодня отработано ${Math.floor(B.today / 60)} из ${B.max / 60} ч`, `Worked today: ${Math.floor(B.today / 60)} of ${B.max / 60} h`)), B.place ? btn(jl('Усі роботи', 'Все работы', 'All jobs'), () => { B.place = null; w.render(w); }, { kind: 'quiet', cls: 'btn--sm' }) : null),
        B.place ? null : seg([['all', jl('Усі', 'Все', 'All')], ['open', jl('Відкриті', 'Открыты', 'Open')], ['city', jl('Служби', 'Службы', 'Services')], ['mine', jl('Мої', 'Мои', 'Mine')]], J.tab, (v) => { J.tab = v; w.render(w); }, jl('Які роботи показати', 'Какие работы показать', 'Filter jobs')),
        h('div', { style: { height: '10px' } }),
        L.length ? h('div.jobs__grid', L.map((j) => h('button.jb', { cls: j.open ? '' : 'shut', click: () => { J.pick = j.id; w.body.scrollTop = 0; w.render(w); } }, h('span.jb__ic', drawn(j.icon)),
          h('h4', jobTitle(j.title)), h('span.jb__pay', coins(j.shiftPay), jl('за зміну', 'за смену', 'per shift')),
          h('p', j.open ? [placeLoc(j.placeName), ', ', j.here ? jl('ви на місці', 'вы на месте', 'you are here') : distText(dist(j))] : j.shut || jl(`Зачинено, зміни з ${j.hours[0]} до ${j.hours[1] % 24 || 24}`, `Закрыто, смены с ${j.hours[0]} до ${j.hours[1] % 24 || 24}`, `Closed, shifts ${j.hours[0]}–${j.hours[1] % 24 || 24}`), h('br'), j.shifts ? j.rankTitle : j.easy ? jl('Візьмуть одразу', 'Возьмут сразу', 'Instant hire') : jl('Без досвіду', 'Без опыта', 'No experience'), mood(j.demand) ? [', ', mood(j.demand)] : null))))
          : h('div.empty', icon('scroll'), h('h3', jl('Поки порожньо', 'Пока пусто', 'Nothing here yet')), h('p', J.tab === 'mine' ? jl('Відпрацюйте першу зміну, і робота з’явиться тут.', 'Отработайте первую смену, и работа появится здесь.', 'Finish your first shift to see it here.') : jl('Зараз усе зачинено. Зазирніть уранці.', 'Сейчас всё закрыто. Загляните утром.', 'Everything is closed right now. Check back in the morning.'))),
      ],
    });
  }
  function drawJob(w, j) {
    const fact = (a, b) => h('div.jfact', h('b', b), a);
    w.fill({
      title: jobTitle(j.title),
      body: [
        h('p.jobs__does', j.does, j.worker?.name ? h('span.jobs__now', jl(`Зараз тут ${j.worker.name}. `, `Сейчас здесь ${j.worker.name}. `, `Currently here: ${j.worker.name}. `), j.worker.bot ? jl('На час вашої зміни це місце стане вашим.', 'На время вашей смены это место станет вашим.', 'It becomes yours for your shift.') : jl('Справ вистачить на двох.', 'Дел хватит на двоих.', 'Plenty of work for two.')) : null, j.easy ? h('span.jobs__now', jl('Сюди беруть одразу, навіть якщо ви втомилися й зголодніли.', 'Сюда берут сразу, даже если вы устали и голодны.', 'Instant hire even when tired or hungry.')) : null),
        h('div.jfacts', fact(jl('за хорошу зміну', 'за хорошую смену', 'good shift pay'), `${jl('близько', 'около', 'about')} ${fmt(j.shiftPay)}`), fact(jl('зміна', 'смена', 'duration'), jl('4–6 хвилин', '4–6 минут', '4–6 min')), fact(jl('місце', 'место', 'place'), placeLoc(j.placeName)), fact(jl('години', 'часы', 'hours'), j.hours[0] === 0 && j.hours[1] === 24 ? jl('цілодобово', 'круглосуточно', '24/7') : `${j.hours[0]}:00–${j.hours[1] % 24 || 24}:00`), j.tips ? fact(jl('чайові', 'чаевые', 'tips'), jl('якщо клієнт задоволений', 'если клиент доволен', 'for happy clients')) : null, fact(jl('попит сьогодні', 'спрос сегодня', 'demand'), j.demand >= 1.08 ? jl('високий', 'высокий', 'high') : j.demand <= 0.92 ? jl('низький', 'низкий', 'low') : jl('звичайний', 'обычный', 'normal'))),
        h('h3', `${j.rankTitle}, ${j.next ? jl(`до підвищення ${j.next - j.shifts} змін`, `до повышения ${j.next - j.shifts} ${plural(j.next - j.shifts, 'смена', 'смены', 'смен')}`, `${j.next - j.shifts} shifts to promotion`) : jl('найвищий ранг', 'высший ранг', 'top rank')}`),
        h('div.ladder', j.ranks.map((r, i) => h('span', { cls: i < j.rank ? 'on' : '' }, r))),
        h('h3', jl('Що ви будете робити', 'Что вы будете делать', 'What you will do')), h('div', j.tasks.map((t) => h('div.jtask', { cls: t.rank > j.rank ? 'lock' : '' }, icon(t.rank > j.rank ? 'lock' : 'check'), t.title, t.rank > j.rank ? h('small', jl(`з рангу ${t.rank}`, `с ранга ${t.rank}`, `rank ${t.rank}+`)) : null))),
      ],
      foot: h('div.row', btn(jl('Назад', 'Назад', 'Back'), () => { J.pick = null; w.render(w); }, { kind: 'quiet' }), J.board.busy ? btn(jl('Ви на зміні', 'Вы на смене', 'On shift'), null, { disabled: true }) : !j.open ? btn(j.shut ? jl('Машин немає', 'Машин нет', 'No cars') : jl('Зачинено', 'Закрыто', 'Closed'), null, { disabled: true }) : j.here ? btn(jl('Почати зміну', 'Начать смену', 'Start shift'), () => { if (j.car) ui.send('transport', { cmd: 'taxi', do: 'shift', car: j.car }); else send('start', { id: j.id }); ui.win.close(); }, { ic: 'check' }) : btn(jl('Показати дорогу', 'Показать дорогу', 'Show route'), () => ui.locate({ x: j.x, z: j.z, label: j.car ? jl('Вільне таксі', 'Свободное такси', 'Free taxi') : placeLoc(j.placeName) }), { ic: 'pin' })),
    });
  }

  // ── strip of the running shift ──
  const bits = { ic: icon('tool'), name: h('b'), left: h('span.shift__t'), done: h('i'), who: h('div.shift__c'), says: h('span'), pat: h('i') };
  bits.patBox = h('div.shift__p', bits.pat); bits.who.append(bits.says, bits.patBox);
  const strip = h('button.shift', { click: () => showShift(), 'aria-label': 'Моя смена' }, h('div.shift__r', bits.ic, bits.name, bits.left), h('div.shift__p', bits.done), bits.who);
  const side = ui.hud.tSide || h('span'), sideT = h('b'), sideP = h('i'), sideBox = h('span.shift__p', sideP); clear(side, sideT, sideBox); // on a short phone the clock of the shift and the patience of the client stand in the task line
  let undock = null, clock = 0;
  function setShift(m) {
    const was = J.shift; if (m && !was) ui.unguide(); J.shift = m && { ...m, at: at() };
    if (!m) { side.hidden = true; undock?.(); undock = null; strip.remove(); clearInterval(clock); clock = 0; if (was) ui._track?.(); if (['task', 'shift'].includes(ui.win.name)) ui.win.close(); return; }
    if (!undock) { ui.el.append(strip); undock = ui.lay ? ui.lay.dock(strip, { want: 330, min: 176, prio: 2, fit: false, panel: true, key: 'strip', fuse: (on) => { side.hidden = !on; } }) : () => {}; clock = setInterval(tick, 500); }
    clear(bits.ic.parentNode, bits.ic = drawn(m.icon), bits.name, bits.left); setText(bits.name, m.title); bits.done.style.transform = `scaleX(${m.done})`;
    const c = m.client, o = m.order; bits.who.hidden = !c; bits.who.style.display = c ? '' : 'none';
    if (c) { clear(bits.says, h('em', c.name), o ? `: ${o.join(', ')}` : c.says ? `: ${c.says}` : ''); bits.patBox.style.display = c.left == null ? 'none' : ''; }
    if (!was || was.step.i !== m.step.i || was.tasks !== m.tasks) { strip.classList.remove('flash'); void strip.offsetWidth; strip.classList.add('flash'); }
    tick(); track(); ui.lay?.request(); if (ui.win.name === 'shift') ui.win.refresh('shift');
  }
  function tick() {
    const m = J.shift; if (!m || document.hidden) return; const gone = (at() - m.at) / 1000, left = m.left - gone; setText(bits.left, time(left)); bits.left.classList.toggle('hot', left < 45); setText(sideT, time(left)); sideT.classList.toggle('hot', left < 45); sideBox.style.visibility = m.client?.left != null ? '' : 'hidden';
    if (m.client?.left != null) { const k = clamp((m.client.left - gone) / m.client.max, 0, 1); bits.pat.style.transform = `scaleX(${k})`; bits.patBox.classList.toggle('hot', k < 0.3); sideP.style.transform = bits.pat.style.transform; sideBox.classList.toggle('hot', k < 0.3); }
  }
  /** The tracker leads to the spot of the step; the quest line comes back after the shift. */
  function track() {
    const m = J.shift; if (!m) return false; if (ui.goal) { quests(); return true; } // the player chose a way himself (water, food): it wins, a tap on the line returns to the work
    const s = m.step, t = s.target;
    ui.hud.setTrack({ tap: showShift, text: s.text, target: t && { x: t.x, z: t.z, label: '' }, note: s.wait ? 'клиент уже идёт' : `${s.i} из ${s.n}`, sub: s.wait ? 'Клиент уже идёт' : s.find ? `Найдите: ${m.client?.name || ''}` : `Шаг ${s.i} из ${s.n}` }); return true;
  }
  const quests = ui._track.bind(ui); ui._track = () => { if (!track()) quests(); };
  function showShift() {
    if (!J.shift) return open();
    ui.win.open('shift', (w) => {
      const m = J.shift; if (!m) return; const s = m.step, c = m.client; w.el.classList.add('jobs');
      w.fill({
        title: m.title, body: [
          h('div.jobs__top', h('span', `${m.rankTitle}, сделано дел: ${m.tasks}`), m.streak > 1 ? h('span.up', `${m.streak} ${plural(m.streak, 'дело', 'дела', 'дел')} подряд без ошибок`) : null),
          h('div.jnow', h('h3', s.title), h('p', s.text), h('small', `Шаг ${s.i} из ${s.n}`), c ? h('p', { style: { marginTop: '8px' } }, h('b', c.name), m.order ? ` ждёт: ${m.order.join(', ')}` : c.says ? ` говорит: «${c.says}»` : '') : null),
          h('label.jtask', { style: { cursor: 'pointer' } }, icon('shirt'), 'Рабочая одежда', h('input', { type: 'checkbox', checked: m.wear, style: { width: '24px', height: '24px', marginLeft: 'auto', accentColor: '#5c9430' }, on: { change: (e) => send('wear', { on: e.target.checked }) } })),
          h('p.muted.small', 'В форме работа ценится чуть выше. Закончить можно в любую минуту: сделанные дела оплатят.'),
        ],
        foot: h('div.row', btn('Закончить смену', () => { ui.win.close(); send('stop'); }, { kind: 'danger' }), s.target ? btn('К делу', () => ui.win.close(), {}) : btn('Продолжить', () => ui.win.close(), {})),
      });
    });
  }

  // ── little tasks ──
  function showMini(m) {
    if (!m.kind) { if (ui.win.name === 'task') ui.win.close(); return; }
    const t0 = at(), M = { off: [], done: false }, now = () => at() - t0;
    const say = (a) => { if (M.done) return; M.done = true; send('answer', { n: m.n, a }); setTimeout(() => { if (ui.win.name === 'task') ui.win.close(); }, m.kind === 'bar' || m.kind === 'hold' ? 420 : 90); };
    const key = (fn) => { const f = (e) => { if (e.repeat || e.key === 'Escape' || e.key === 'Tab') return; const k = e.key === 'Enter' ? ' ' : e.key; if (fn(k, e) !== false) { e.preventDefault(); e.stopImmediatePropagation(); } }; window.addEventListener('keydown', f, true); M.off.push(() => window.removeEventListener('keydown', f, true)); };
    const loop = (fn) => { let id = requestAnimationFrame(function go() { if (fn() !== false) id = requestAnimationFrame(go); }); M.off.push(() => cancelAnimationFrame(id)); };
    const press = (el, down, up) => { el.addEventListener('pointerdown', (e) => { e.preventDefault(); try { el.setPointerCapture(e.pointerId); } catch { /* synthetic */ } down(e); }); if (up) for (const n of ['pointerup', 'pointercancel']) el.addEventListener(n, up); };
    const digits = (els) => key((k) => { const i = '1234567890'.indexOf(k); if (i < 0 || !els[i]) return false; els[i].click(); });
    const ctx = { m, say, key, loop, press, digits, now, later: (fn, ms) => { const id = setTimeout(fn, ms); M.off.push(() => clearTimeout(id)); } };
    ui.win.open('task', (w) => { if (w.built) return; w.built = true; const r = MINI[m.kind](ctx); w.fill({ title: m.title, body: r.body, foot: r.foot && h('div.row', r.foot) }); w.frozen = true; }, null, { onClose: () => { for (const f of M.off) f(); M.done = true; } });
  }
  const q = (text, small) => h('div.mq', text, small ? h('small', small) : null);
  const hint = (touch, keys) => (ui.fine ? keys : touch);
  const MINI = {
    pick({ m, say, digits, later }) {
      const take = [], need = h('div.mbasket'), got = h('div.mbasket'), n = m.count, chip = (i) => [i.c ? h('span.mt__sw', { style: { background: i.c, width: '18px', height: '18px' } }) : drawn(i.id, i.n), i.n];
      const ok = btn('Готово', () => say(take), { ic: 'check', disabled: true });
      const draw = () => { clear(got, take.length ? take.map((x, k) => h('button', { click: () => { take.splice(k, 1); draw(); } }, chip(m.items[x]))) : `Выберите: ${n}`); ok.disabled = !take.length; tiles.forEach((t, k) => t.classList.toggle('on', take.includes(k))); };
      const tiles = m.items.map((i, x) => h('button.mt', { click: () => { const k = take.indexOf(x); if (k >= 0) take.splice(k, 1); else if (take.length < n + 1) take.push(x); draw(); } }, pic(i), i.n));
      clear(need, m.list ? m.list.map((t) => { const i = m.items.find((x) => x.n === t); return h('span', i ? chip(i) : t); }) : 'Вспомните, что просил клиент'); if (m.hide) later(() => clear(need, 'Вспомните, что было в списке'), 1600 + 700 * n); draw(); digits(tiles);
      return { body: [q(m.label || 'Нужно взять', m.hide ? 'Запоминайте, список сейчас исчезнет' : null), need, h('div.mgrid.mgrid--3', tiles), got], foot: [ok] };
    },
    sort({ m, say, digits }) {
      const a = [], show = h('div.mitem'), left = h('small'), next = () => { const i = m.items[a.length]; if (!i) return say(a); const el = h('div.mitem', pic(i), i.n); show.replaceChildren(...el.childNodes); show.style.animation = 'none'; void show.offsetWidth; show.style.animation = ''; setText(left, `${a.length + 1} из ${m.items.length}`); };
      const bins = m.bins.map((b, k) => h('button.mt.mt--text', { click: () => { if (a.length < m.items.length) { a.push(k); next(); } } }, b)); next(); digits(bins);
      return { body: [h('div.mq', m.label || 'Куда это положить?', left), show, h('div.mgrid.mgrid--3', bins)] };
    },
    bar({ m, say, key, loop, press, now }) {
      const ptr = h('s'), zones = m.zones.map(([a, b]) => h('u', { style: { left: `${a * 100}%`, width: `${(b - a) * 100}%` } })), box = h('div.mbar', zones, ptr), a = [], go = btn('Нажмите', null, { cls: 'mbig' }), turn = () => zones.forEach((z, i) => { z.classList.toggle('on', i === a.length); z.style.visibility = i > a.length ? 'hidden' : ''; });
      const pos = (t) => { const p = (t / m.ms) % 2; return p > 1 ? 2 - p : p; };
      const hit = () => { const t = now(), k = a.length; if (k >= m.zones.length || t - (a[k - 1] ?? -200) < 120) return; a.push(Math.round(t)); const p = pos(t), [x, y] = m.zones[k]; if (p >= x && p <= y) zones[k].classList.add('hit'); turn(); if (a.length === m.zones.length) say(a); };
      turn(); press(go, hit); key((k) => (k === ' ' ? hit() : false)); loop(() => { if (a.length < m.zones.length) ptr.style.left = `${pos(now()) * 100}%`; });
      return { body: [q(m.label || 'Остановите указатель в зелёной зоне', `${m.zones.length > 1 ? `Нужно ${m.zones.length} ${plural(m.zones.length, 'раз', 'раза', 'раз')}. ` : ''}${hint('Кнопка большая, смотрите на шкалу', 'Пробел или клик')}`), box, go] };
    },
    hold({ m, say, loop, press, now }) {
      const lvl = h('em'), box = h('div.mbar', lvl, h('u.on', { style: { left: `${m.lo * 100}%`, width: `${(m.hi - m.lo) * 100}%`, opacity: '.55' } })), go = btn('Держать', null, { cls: 'mbig' }); let t = null, end = false;
      const down = () => { if (t === null && !end) { t = now(); go.classList.add('held'); } }, up = () => { if (t === null || end) return; end = true; go.classList.remove('held'); const v = Math.min(m.ms, now() - t); say(Math.round(v)); };
      press(go, down, up); const kd = (e) => { if (e.key !== ' ' && e.key !== 'Enter') return; e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) (e.type === 'keydown' ? down : up)(); }; window.addEventListener('keydown', kd, true); window.addEventListener('keyup', kd, true); const off = () => { window.removeEventListener('keydown', kd, true); window.removeEventListener('keyup', kd, true); };
      loop(() => { if (!go.isConnected && now() > 500) { off(); return false; } if (t !== null && !end) { const k = (now() - t) / m.ms; lvl.style.transform = `scaleX(${Math.min(1, k)})`; if (k >= 1) up(); } });
      return { body: [q(m.label || 'Держите и отпустите вовремя', hint('Отпустите палец в зелёной зоне', 'Держите пробел или кнопку мыши')), box, go] };
    },
    seq({ m, say, digits, later }) {
      const a = [], msg = q('Смотрите и запоминайте'), dots = h('div.mbasket'); let ready = false;
      const tiles = m.syms.map((s, k) => h('button.mt.mt--text', { click: () => { if (!ready || a.length >= m.show.length) return; a.push(k); draw(); if (a.length === m.show.length) say(a); } }, s)), draw = () => clear(dots, a.length ? a.map((k) => h('span', m.syms[k])) : ready ? 'Повторите в том же порядке' : `Шагов: ${m.show.length}`);
      m.show.forEach((k, i) => { later(() => tiles[k].classList.add('lit'), 500 + i * m.ms); later(() => tiles[k].classList.remove('lit'), 500 + i * m.ms + m.ms * 0.72); });
      later(() => { ready = true; clear(msg, 'Теперь вы'); draw(); }, 500 + m.show.length * m.ms); draw(); digits(tiles);
      return { body: [msg, h(`div.mgrid${m.syms.length > 3 ? '' : '.mgrid--3'}`, { style: m.syms.length > 3 ? { gridTemplateColumns: '1fr 1fr' } : {} }, tiles), dots] };
    },
    order({ m, say, digits }) {
      const a = [], tiles = m.items.map((s, k) => h('button.mt.mt--text', { click: () => { const i = a.indexOf(k); if (i >= 0) a.splice(i); else a.push(k); draw(); } }, s)), ok = btn('Готово', () => say(a), { ic: 'check', disabled: true });
      const draw = () => { tiles.forEach((t, k) => { const i = a.indexOf(k); t.classList.toggle('on', i >= 0); t.querySelector('i')?.remove(); if (i >= 0) t.append(h('i', i + 1)); }); ok.disabled = a.length < m.items.length; }; digits(tiles);
      return { body: [q(m.hint, 'Нажимайте по порядку, повторное нажатие отменяет'), h('div.mgrid', { style: { gridTemplateColumns: '1fr 1fr' } }, tiles)], foot: [ok] };
    },
    mark({ m, say, digits }) {
      const a = new Set(), left = h('small'), ok = btn('Готово', () => say([...a]), { ic: 'check', disabled: true });
      const tiles = m.items.map((i, k) => h('button.mt', { cls: `${i.dim ? 'dim' : ''} ${i.id ? '' : 'mt--text'}`, click: () => { if (a.has(k)) a.delete(k); else a.add(k); tiles[k].classList.toggle('on', a.has(k)); draw(); } }, i.id ? pic(i) : null, i.n)), draw = () => { setText(left, `Отмечено ${a.size} из ${m.count}`); ok.disabled = !a.size; }; draw(); digits(tiles);
      return { body: [h('div.mq', m.q, left), h('div.mgrid.mgrid--3', tiles)], foot: [ok] };
    },
    change({ m, say, digits }) {
      const a = [], sum = h('b'), draw = () => { setText(sum, a.reduce((x, y) => x + y, 0)); clear(got, a.length ? a.map((c, k) => h('button', { click: () => { a.splice(k, 1); draw(); } }, c)) : 'Нажимайте на монеты'); ok.disabled = !a.length; }, got = h('div.mbasket'), ok = btn('Отдать сдачу', () => say(a), { ic: 'check', disabled: true });
      const tiles = m.coins.map((c) => h('button.mt.mcoin', { click: () => { if (a.length < 24) { a.push(c); draw(); } }, 'aria-label': `${c}` }, c)); draw(); digits(tiles);
      return { body: [h('div.mcash', h('span', 'Покупка ', h('b', m.total)), h('span', 'Дали ', h('b', m.given)), h('span', 'Сдача ', sum)), h('div.mgrid.mgrid--3', tiles), got], foot: [btn('Сбросить', () => { a.length = 0; draw(); }, { kind: 'quiet' }), ok] };
    },
    rhythm({ m, say, key, loop, press, now }) {
      const a = [], end = m.notes[m.notes.length - 1][1] + 480, notes = m.notes.map(([l, t]) => ({ l, t, el: h('div.mnote', { style: { '--c': LANE[l], left: `calc(3px + ${l} * ((100% - 20px) / 3 + 7px))` } }) })), box = h('div.mlanes', [0, 1, 2].map(() => h('div.mlane')), h('div.mline'), notes.map((n) => n.el));
      const hit = (l) => { const t = now(); a.push([l, Math.round(t)]); const n = notes.filter((x) => x.l === l && !x.ok).sort((x, y) => Math.abs(x.t - t) - Math.abs(y.t - t))[0]; if (n && Math.abs(n.t - t) < 240) { n.ok = true; n.el.classList.add('ok'); } };
      const keys = LANE.map((c, l) => h('button.mt', { style: { '--c': c }, 'aria-label': `Дорожка ${l + 1}` }, ui.fine ? String(l + 1) : icon('up'))); keys.forEach((b, l) => press(b, () => hit(l))); key((k) => { const l = { 1: 0, 2: 1, 3: 2, ArrowLeft: 0, ArrowDown: 1, ArrowRight: 2 }[k]; if (l === undefined) return false; hit(l); });
      loop(() => { const t = now(), H = box.clientHeight, y = H - 54; for (const n of notes) n.el.style.transform = `translateY(${(y - ((n.t - t) / 1400) * y).toFixed(1)}px)`; if (t > end) { say(a.slice(0, m.notes.length * 3)); return false; } });
      return { body: [q('Нажимайте, когда полоска дойдёт до линии', hint('Три кнопки под большими пальцами', 'Клавиши 1, 2, 3 или стрелки')), box, h('div.mkeys', keys)] };
    },
    ask({ m, say, digits }) { const tiles = m.opts.map((o, k) => h('button.mt.mt--text', { click: () => say(k) }, o)); digits(tiles); return { body: [q(m.q), h('div.jobs__grid', { style: { gridTemplateColumns: '1fr' } }, tiles)] }; },
  };

  // ── payday ──
  function showEnd(m) {
    J.end = m; ui.win.whenFree(() => ui.win.open('payday', (w) => {
      const row = (a, b) => [h('span', a), h('b', b)]; w.el.classList.add('jobs');
      w.fill({
        title: jl('Зміну завершено', 'Смена окончена', 'Shift ended'), body: [
          h('div.jend', m.error ? h('p', m.error) : h('div.jend__n', icon('coin'), `+${fmt(m.net)}`), h('p', `${jobTitle(m.title)}, ${m.reason}`)),
          m.rankUp ? h('div.jrank', h('b', jl(`Новий ранг: ${m.rankTitle}`, `Новый ранг: ${m.rankTitle}`, `New rank: ${m.rankTitle}`)), m.news?.length ? `${jl('Тепер вам довірять', 'Теперь вам доверят', 'Unlocked')}: ${m.news.join(', ')}` : jl('Платитимуть більше', 'Платить будут больше', 'Higher pay')) : null,
          m.error ? null : h('div.jsum', row(jl('Робота', 'Работа', 'Work'), fmt(m.pay)), m.tips ? row(jl('Чайові', 'Чаевые', 'Tips'), `+${fmt(m.tips)}`) : null, row(jl('Податок у казну', 'Налог в казну города', 'City tax'), `−${fmt(m.tax)}`), m.debt ? row(jl('В рахунок боргу', 'В счёт долга городу', 'Debt'), `−${fmt(m.debt)}`) : null, m.xp ? row(jl('Досвід', 'Опыт', 'XP'), `+${m.xp}`) : null, row(jl('Відпрацьовано', 'Отработано', 'Time'), `${Math.floor(m.minutes / 60)} ${jl('год', 'ч', 'h')} ${m.minutes % 60} ${jl('хв', 'мин', 'm')}`), row(jl('Акуратність', 'Аккуратность', 'Accuracy'), `${Math.round(m.accuracy * 100)}%`), row(jl('Темп', 'Темп', 'Pace'), m.pace >= 1.1 ? jl('швидкий', 'быстрый', 'fast') : m.pace >= 0.85 ? jl('рівний', 'ровный', 'steady') : jl('повільний', 'медленный', 'slow')), m.streak > 1 ? row(jl('Найкраща серія', 'Лучшая серия', 'Best streak'), m.streak) : null),
          m.capped ? h('p.muted.small', { style: { marginBottom: '12px' } }, jl('Сьогодні ви вже багато заробили, ставку знижено до завтра.', 'Сегодня вы уже много заработали, поэтому ставка стала ниже. Завтра всё начнётся заново.', 'Daily high-earning cap reached; rate reduced until tomorrow.')) : null, m.tired ? h('p.muted.small', { style: { marginBottom: '12px' } }, jl('Ви втомилися або зголодніли, частину заробітку втрачено.', 'Вы устали или проголодались, часть заработка пропала. Поешьте и отдохните.', 'Tired or hungry — part of the pay was lost.')) : null,
          m.watched ? h('p.muted.small', { style: { marginBottom: '12px' } }, jl('Рухи повторюються точнісінько, ставку знижено.', 'Движения повторяются точь-в-точь, поэтому ставка снижена. Поработайте в своём ритме, и она вернётся.', 'Repeated pattern detected; rate reduced.')) : null,
          m.lunch ? h('p.jsays', h('b', jl('Обід на роботі', 'Обед на работе', 'Staff meal')), jl('Після зміни вас нагодували.', 'После смены вас накормили.', 'You got a meal after the shift.')) : null,
          m.says ? h('p.jsays', h('b', m.says.name), m.says.text) : null,
          m.tasks.length ? h('div', m.tasks.map((t) => h('div.jtask', icon(t.q >= 0.45 ? 'check' : 'close'), t.title, h('span.jstars', { cls: t.q >= 0.7 ? 'up' : t.q < 0.45 ? 'down' : '' }, word(t.q))))) : null,
          m.next ? h('p.muted.small', jl(`До наступного рангу: ${m.next - m.shifts} змін`, `До следующего ранга ${m.next - m.shifts} ${plural(m.next - m.shifts, 'хорошая смена', 'хорошие смены', 'хороших смен')}`, `${m.next - m.shifts} good shifts to next rank`)) : null,
        ],
        foot: h('div.row', btn(jl('Інша робота', 'Другая работа', 'Another job'), open, { kind: 'quiet' }), btn(jl('Готово', 'Готово', 'Done'), () => ui.win.close(), { ic: 'check' })),
      });
    }));
  }

  return {
    open, track, shift: showShift, busy: () => Boolean(J.shift), spot: () => { const t = J.shift?.step?.target; return t ? { x: t.x, z: t.z, title: J.shift.title } : null; },
    msg(m) {
      if (m.what === 'board') { J.board = m; if (m.place) J.pick = null; if (ui.jobPick) { J.pick = ui.jobPick; ui.jobPick = null; J.wait = true; } if (J.wait || m.place || !['jobs'].includes(ui.win.name)) showBoard(); else ui.win.refresh('jobs'); J.wait = false; }
      else if (m.what === 'shift') setShift(m);
      else if (m.what === 'mini') showMini(m);
      else if (m.what === 'step') { if (m.text) ui.toast(m.text, m.q >= 0.65 ? 'success' : m.q >= 0.4 ? 'info' : 'warn'); }
      else if (m.what === 'end') { setShift(null); showEnd(m); }
      else if (m.what === 'none') setShift(null);
    },
  };
}
