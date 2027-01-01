// HUD and window layout test: the real UI at ~200 sizes, in parallel pages. node dev/layout-check.mjs [--only hud|win] [--size 835x700] [--jobs 8] [--shot dir] [--all]
// Fails (exit 1) on HUD elements that intersect, leave the safe area, are cut, are covered, or are smaller than a finger; on windows with cut or unreachable controls.
import { spawn } from 'node:child_process';
import http from 'node:http';
import { createReadStream, existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url))), a = process.argv.slice(2), opt = (n, d) => { const i = a.indexOf('--' + n); return i < 0 ? d : a[i + 1]; };
const T0 = Date.now(), only = opt('only'), one = opt('size'), shotDir = opt('shot'), JOBS = +opt('jobs', Math.min(8, Math.max(4, cpus().length - 2)));

// ── sizes ──
const W = [320, 340, 360, 384, 412, 440, 480, 520, 568, 600, 640, 680, 720, 768, 800, 835, 870, 920, 980, 1024, 1120, 1280, 1440, 1680, 1920, 2240, 2560], HT = [320, 390, 480, 568, 620, 700, 844, 1024, 1200, 1440];
const shapes = [[375, 667], [390, 844], [430, 932], [384, 620], [667, 375], [844, 390], [932, 430], [744, 1133], [1133, 744], [820, 1180], [835, 211], [835, 600], [1366, 768], [2560, 1080], [600, 600], [640, 360], [1600, 900]];
let sizes = [...shapes]; W.forEach((w, i) => HT.forEach((h, j) => { if (a.includes('--all') || (i + 2 * j) % 4 === 0 || (h === 320 && i % 2)) sizes.push([w, h]); }));
let winSizes = [[320, 480], [320, 568], [360, 640], [390, 844], [390, 420], [384, 620], [568, 320], [667, 375], [844, 390], [600, 600], [768, 1024], [835, 600], [1024, 768], [1280, 720], [2560, 1080]];
if (one) { const s = one.split('x').map(Number); sizes = [s]; winSizes = [s]; }
const SAFE = [[0, 0, 0, 0], [59, 0, 34, 0], [0, 47, 21, 47], [92, 0, 20, 0]]; // top right bottom left: none, notch, notch on its side, Telegram fullscreen buttons
const STATES = ['calm', 'need', 'well', 'busy', 'shift', 'shiftneed', 'chat', 'notes', 'knock', 'pop', 'font'];
const WINS = ['cinema', 'cinematicket', 'cinemaposter', 'salon', 'copcard', 'coplist', 'copno', 'copfine', 'copsure', 'coplimit', 'tailday', 'tailstory', 'citycanteen', 'cityask', 'cityeat', 'leave', 'plotask', 'plotchoose', 'plotwait', 'plotrefused', 'plotsite', 'plotbuilt', 'citytram', 'citystop', 'citytaxi', 'taxicome', 'taximenu', 'laterday', 'laterstory', 'laterquest', 'biz', 'bizmine', 'premise', 'premisebuy', 'premisepoor', 'till', 'tillbad', 'stockroom', 'staff', 'bizshop', 'city', 'citycafe', 'citytap', 'cityfind', 'living', 'cost', 'lowcost', 'owncost', 'cabinet', 'crew', 'trades', 'posts', 'queue', 'me', 'online', 'journal', 'active', 'd37', 'bag', 'chest', 'buy', 'cook', 'card', 'player', 'myhouse', 'houses', 'family', 'nofamily', 'settings', 'menu', 'rename', 'jobs', 'day', 'estate', 'property', 'lot', 'lotbuy', 'lotmine', 'lotoffer', 'flat', 'money', 'apps', 'bank', 'goods', 'kitchen', 'yard', 'wheels', 'pets', 'named', 'events', 'fashion', 'buy', 'works', 'projects', 'nogoods', 'finale', 'finale2', 'friends', 'asks', 'friend', 'gift', 'giftcoins', 'story', 'finale', 'map', 'dialog', 'death', 'deathhome', 'deathagain', 'away', 'mcard', 'look', 'face', 'top', 'nick', 'nickbusy', 'first', 'enter'];

// ── page side ──
const PROBE = `(() => {
  const vis = (e) => { if (!e || !e.isConnected) return false; for (let n = e; n && n.nodeType === 1; n = n.parentElement) { const s = getComputedStyle(n); if (s.display === 'none' || +s.opacity < .05) return false; if (n === e && s.visibility === 'hidden') return false; } const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1; };
  const name = (e) => (e.className?.baseVal ?? e.className ?? '').toString().trim().split(/\\s+/).slice(0, 2).join('.') || e.tagName;
  const cut = (root, out) => { for (const e of root.querySelectorAll('*')) { if (e.closest('svg,canvas,input,.scroll,.map,.dot')) continue; const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()); if (!own || !vis(e)) continue; const s = getComputedStyle(e);
      if (e.scrollWidth > e.clientWidth + 1 && s.display !== 'inline' && s.overflowX !== 'visible' && s.textOverflow !== 'ellipsis') out.push('cut text ' + name(e) + ' «' + e.textContent.slice(0, 24) + '»');
      const r = document.createRange(); r.selectNodeContents(e); const q = r.getBoundingClientRect(), b = e.closest('button,.pill,.toast,.event,.knock,.offline,.track,.btn'); if (b && s.textOverflow !== 'ellipsis' && !(+s.webkitLineClamp > 0)) { const p = b.getBoundingClientRect(); if (q.left < p.left - 1 || q.right > p.right + 1 || q.top < p.top - 2 || q.bottom > p.bottom + 2) out.push('text leaves ' + name(b) + ' «' + e.textContent.slice(0, 24) + '»'); } } };
  const hit = (e, out, root) => { const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, t = document.elementFromPoint(x, y); if (!t || !(e.contains(t) || t.contains(e) && t !== document.body && t.id !== 'ui' && !t.classList.contains('hud'))) out.push('covered ' + name(e) + ' by ' + (t ? name(t) + (t.id ? '#' + t.id : '') : 'nothing') + ' at ' + Math.round(x) + ',' + Math.round(y)); };
  window.LC = {
    hud() {
      const out = [], S = '.me,.sky .pill,.sky.pill,.pill--place,.corner > *,.mini,.rail > .round,.tools > .round,.vit,.track,.joy,.act,.chat__open > .round,.chat__last:not(.off),.chat__tabs,.chat__box,.prompt,.event,.toast,.need,.offline,.knock,.shift,.vitcard,.emotes,[data-hud]', cs = getComputedStyle(document.documentElement), px = (n) => parseFloat(cs.getPropertyValue(n)) || 0;
      const U = document.getElementById('ui').getBoundingClientRect(), L = px('--safe-left'), T = px('--safe-top'), R = Math.min(innerWidth, U.right) - px('--safe-right'), B = Math.min(innerHeight, U.bottom) - px('--safe-bottom');
      const E = [...new Set(document.querySelectorAll(S))].filter(vis), Q = E.map((e) => e.getBoundingClientRect());
      E.forEach((e, i) => { const r = Q[i]; if (r.left < L - .6 || r.top < T - .6 || r.right > R + .6 || r.bottom > B + .6) out.push('off screen ' + name(e) + ' ' + [r.left, r.top, r.right, r.bottom].map(Math.round));
        for (let j = i + 1; j < E.length; j++) { if (e.contains(E[j]) || E[j].contains(e)) continue; const q = Q[j], w = Math.min(r.right, q.right) - Math.max(r.left, q.left), h = Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top); if (w > 1 && h > 1 && !(e.matches('.act') && E[j].matches('.act'))) out.push('overlap ' + name(e) + ' + ' + name(E[j]) + ' ' + Math.round(w) + 'x' + Math.round(h)); }
        const btns = e.matches('button') ? [e] : [...e.querySelectorAll('button')].filter((b) => vis(b) && !b.matches('.who')); for (const b of btns) { const p = b.getBoundingClientRect(); if (p.width < 43.5 || p.height < 43.5) out.push('small target ' + name(b) + ' ' + Math.round(p.width) + 'x' + Math.round(p.height)); if (!b.closest('.scroll')) hit(b, out); }
        const t = e.matches('.me__name') ? e : null; cut(e, out); void t; });
      for (const s of ['.me', '.corner', '.mini', '.vit', '.sky .pill,.sky.pill']) { const e = document.querySelector(s); if (!vis(e) && !e?.classList.contains('veil') && !document.querySelector('.hud.sheet')) out.push('missing ' + s); }
      const need = document.body.classList.contains('fine') ? [] : ['.joy', '.act--main', '.act--jump']; for (const s of need) if (!vis(document.querySelector(s)) && !document.querySelector(s)?.closest('.veil') && !document.querySelector('.hud.sheet')) out.push('missing ' + s);
      { const e = document.querySelector('.tools > [aria-label="Работа"]'); if (!vis(e) && !vis(document.querySelector('.round--menu')) && !e?.closest('.veil') && !document.querySelector('.corner.veil') && !document.querySelector('.hud.sheet')) out.push('missing Работа'); }
      { const big = [...document.querySelectorAll('.offline,.need,.event,.knock')].filter(vis); if (big.length > 1) out.push('two banners: ' + big.map(name)); const x0 = innerWidth / 2 - 40, x1 = innerWidth / 2 + 40, y0 = innerHeight * .44, y1 = innerHeight * .66; for (const e of document.querySelectorAll('.offline,.need,.event,.knock,.toast')) if (vis(e) && !document.querySelector('.hud.sheet')) { const q = e.getBoundingClientRect(); if (q.left < x1 && q.right > x0 && q.top < y1 && q.bottom > y0) out.push('over the hero ' + name(e) + ' ' + Math.round(q.top) + '-' + Math.round(q.bottom)); } }
      const n = document.querySelector('.me .nm'); if (n && vis(n) && n.clientWidth < 38) out.push('name squeezed to ' + n.clientWidth);
      return [...new Set(out)];
    },
    win() {
      const out = [], R = document.querySelector('.shade,.talk,.death,.studio,.create'); if (!R) return ['window did not open'];
      const root = document.querySelector('.create') || document.querySelector('.studio') || document.querySelector('.death') || document.querySelector('.talk') || R, H = innerHeight, Wd = innerWidth;
      for (const f of root.querySelectorAll('.win,.cal,.talk__box,.stone,.kit,.create__card')) { if (!vis(f)) continue; const r = f.getBoundingClientRect(); if (r.left < -.6 || r.right > Wd + .6 || r.top < -.6 || r.bottom > H + 1) out.push('off screen ' + name(f) + ' ' + [r.left, r.top, r.right, r.bottom].map(Math.round)); }
      for (const s of root.querySelectorAll('.scroll')) if (vis(s)) { if (s.scrollWidth > s.clientWidth + 1 && getComputedStyle(s).overflowX !== 'auto') out.push('wider than its box ' + name(s) + ' ' + s.scrollWidth + '>' + s.clientWidth); else if (s.scrollWidth > s.clientWidth + 2) out.push('scrolls sideways ' + name(s) + ' ' + s.scrollWidth + '>' + s.clientWidth + ((R) => { const w = [...s.querySelectorAll('*')].filter((e) => !e.closest('svg') && e.getBoundingClientRect().right > R + 1)[0]; return w ? ' by ' + name(w.parentElement) + ' > ' + name(w) : ''; })(s.getBoundingClientRect().left + s.clientLeft + s.clientWidth)); if (s.clientHeight < 56 && s.scrollHeight > s.clientHeight + 4) out.push('no room to read ' + name(s) + ' ' + s.clientHeight); }
      for (const b of root.querySelectorAll('button,input')) { if (!vis(b) || b.disabled && !b.matches('.btn') || b.closest('.torn')) continue; const sc = b.closest('.scroll,.kit__rail,.map__f,.tabs,.kit__sets,.sws'), r = b.getBoundingClientRect(); if (b.type === 'color') continue;
        if (r.height < 43.5 && !b.matches('.link,.tog,input') || r.width < 40 && !b.matches('.tog')) out.push('small target ' + name(b) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
        if (!sc) { if (r.left < -.6 || r.right > Wd + .6 || r.top < -.6 || r.bottom > H + .6) out.push('off screen ' + name(b) + ' «' + b.textContent.slice(0, 16) + '» ' + [r.left, r.top, r.right, r.bottom].map(Math.round)); else hit(b, out); } }
      cut(root, out);
      // no word is broken in its middle
      for (const e of root.querySelectorAll('*')) { if (e.closest('svg,canvas,input,textarea,.ic') || e.childNodes.length > 24) continue; for (const n of e.childNodes) { if (n.nodeType !== 3 || !n.data.trim() || !vis(e)) continue; const g = document.createRange(); for (const m of n.data.matchAll(/[A-Za-zА-Яа-яЁё]{4,22}/g)) { g.setStart(n, m.index); g.setEnd(n, m.index + m[0].length); const q = [...g.getClientRects()].filter((x) => x.width > 1); if (q.length > 1 && q[q.length - 1].top - q[0].top > 4) out.push('broken word «' + m[0] + '» in ' + name(e)); } } }
      // texts inside of the scrolling body: nothing sticks out of its button, nothing lies under the close button
      const lines = (e) => { const r = document.createRange(); r.selectNodeContents(e); return [...r.getClientRects()].filter((q) => q.width > 1); }, X = root.querySelector('.x'), xr = X && vis(X) && X.getBoundingClientRect();
      for (const b of root.querySelectorAll('.scroll button')) { if (!vis(b) || !b.textContent.trim() || getComputedStyle(b).textOverflow === 'ellipsis') continue; const p = b.getBoundingClientRect(); if (lines(b).some((q) => q.left < p.left - 1.5 || q.right > p.right + 1.5)) out.push('text out of ' + name(b) + ' «' + b.textContent.slice(0, 20) + '»'); }
      if (xr) for (const e of root.querySelectorAll('h2,h3,h4,p,b,.idtag,.coins')) if (vis(e) && !X.contains(e) && lines(e).some((q) => Math.min(q.right, xr.right - 11) - Math.max(q.left, xr.left + 11) > 1 && Math.min(q.bottom, xr.bottom - 11) - Math.max(q.top, xr.top + 11) > 1)) out.push('under the close button ' + name(e) + ' «' + e.textContent.slice(0, 20) + '»');
      return [...new Set(out)];
    },
  };
  // the longest things the game can show
  const long = 'Познакомиться с хозяйкой пекарни и помочь ей донести двенадцать корзин до площади Свободы';
  window.STATE = async (s, fine) => {
    const H = ui.hud; ui.escape(); ui.need_?.clear(); H.toggleVit(false); H.toggleEmotes(false); ui.knock?.remove(); ui.knock = null; for (const e of document.querySelectorAll('.event,.toast')) e.remove(); ui.setConnected(true); ui.setSitting(false); document.body.style.removeProperty('--fs');
    for (const e of document.querySelectorAll('[data-fs]')) { e.style.fontSize = ''; delete e.dataset.fs; }
    ui.chatUI.toggle(s === 'chat' || (fine && s !== 'calm'), true); ui.chat({ senderId: 7, senderName: 'Александрина-Щ', text: 'Кто пойдёт на каток к мосту? Встречаемся у ёлки в шесть, берите шарфы и горячий чай!' });
    ui.setSelf({ nickname: 'ЩщЖжМм Александр', name: 'ЩщЖжМм Александр', level: 100, xp: 5, no: 1234, mayor: s === 'busy' || s === 'notes' }); if (s === 'busy') M.office(); else { ui.officeUI = null; ui._roleUI(); } ui.setMoney(9999999); ui.setOnline(512); ui.setPlace(s === 'calm' ? 'Центральная площадь' : 'Набережная реки Харьков у Купеческого моста'); H.setDay(60, 60); ui.setVitals(s === 'well' ? { hunger: 90, thirst: 82, energy: 95, hygiene: 77, warmth: 88, health: 100 } : { hunger: 60, thirst: 9, energy: 50, hygiene: 26, warmth: 88, health: 100 }); if (s === 'calm') { H.placeNew = false; ui.lay.request(); } ui.setClock({ hour: 22.9, season: 'autumn' });
    H.setTrack({ text: s === 'calm' ? 'Собрать яблоки за парком' : long, sub: 'Харьковская набережная, дом 128, 1,2 км' });
    ui.setPrompt(s === 'calm' || s === 'pop' ? null : { icon: 'door', label: s === 'font' ? 'Войти в дом' : 'Постучать к игроку Александрина-Щ', hint: s === 'busy' ? 'Садовая улица, 128, квартира 47' : '' });
    if (s === 'notes') { ui.event({ id: 'e1', title: 'Новогодняя ярмарка на площади', text: 'До вечера: мёд, сыр, горячий чай и музыка Максима у большой ёлки', icon: 'cheer', x: 0, z: 0, place: 'Площадь' }); ui.setConnected(false); ui.toast('Это кровать Марины. Спать можно только в своём доме', 'danger'); ui.toast('Хочется пить. Найдите колодец, кран или купите воду в магазине', 'warn'); ui.toast('Куплено: Сыр × 2, 44 монеты', 'good'); }
    ui.job(s.startsWith('shift') ? J.shift : { what: 'none' }); await ui._jobsP; if (s.startsWith('shift') && !document.querySelector('.shift')) return ['no shift strip'];
    if (s === 'shiftneed') { M.need(3); await new Promise((r) => setTimeout(r, 120)); const N = ui.need_, tr = H.track, sheet = document.querySelector('.hud.sheet'); if (!sheet && ui.lay.B.b - ui.lay.B.t > 310 && N.el.classList.contains('off')) return ['the warning has no place']; N.seen = 99; N._fold(); await new Promise((r) => setTimeout(r, 120)); if (!sheet && tr.classList.contains('veil') && !N.el.classList.contains('off')) return ['the need banner keeps the task line covered: ' + tr.className + ' / ' + N.el.className + N.el.hidden]; }
    if (s === 'need' || s === 'notes') { M.need(s === 'need' ? 4 : 3); if (!document.querySelector('.need')) return ['no need banner']; }
    if (s === 'knock') ui.invite({ from: 'p:3', name: 'Александрина-Щ', buildingId: 'house_31' });
    if (s === 'pop') { H.toggleVit(true); H.toggleEmotes(true); }
    if (s === 'font') for (const e of document.querySelectorAll('.hud *')) if ([...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) { e.dataset.fs = 1; e.style.fontSize = parseFloat(getComputedStyle(e).fontSize) * 1.3 + 'px'; }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
    if (s === 'shift' && !document.querySelector('.hud.sheet') && !H.track.classList.contains('off')) { const clock = document.querySelector('.shift').classList.contains('off') ? document.querySelector('.track__side') : document.querySelector('.shift'); if (!H.track.checkVisibility({ visibilityProperty: true })) return ['no task line during a shift: ' + H.track.className + ' ' + ui.lay.P.map((q) => q.key)]; if (!clock.checkVisibility({ visibilityProperty: true })) return ['no clock of the shift']; }
    return LC.hud();
  };
  window.WIN = async (s) => { let n = 0; while (n++ < 6 && ui.escape()); document.querySelector('.death')?.remove(); ui.death_ = null; document.querySelector('.create')?.remove(); { const st = ui.studio; if (st) { st.close(true); ui.studio = null; } clearTimeout(ui.first.wait); ui.first.el = ui.first.plate = null; ui.el.classList.remove('creating'); } ui.knock?.remove(); ui.setConnected(true); for (const e of document.querySelectorAll('.event,.toast')) e.remove(); ui.syncOpen(); if (!M[s]) return null; localStorage.removeItem('town.day'); ui.win.queue.length = 0; await M[s](); await new Promise((r) => setTimeout(r, s === 'myhouse' || s === 'player' ? 90 : 30)); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); for (const x of document.getAnimations()) if (Number.isFinite(x.effect?.getComputedTiming().endTime)) x.finish(); return LC.win(); }; // a window still fading in hides its faults
  window.SAFE = ([t, r, b, l]) => { const s = document.documentElement.style; s.setProperty('--safe-top', t + 'px'); s.setProperty('--safe-right', r + 'px'); s.setProperty('--safe-bottom', b + 'px'); s.setProperty('--safe-left', l + 'px'); dispatchEvent(new Event('town:viewport')); };
  return true; })()`;

// Nothing invented: before the first message the HUD claims nothing; the season on the pill is the one that makes the snow, in any order of messages and after a reconnect.
const TRUTH = `(async () => {
  const out = [], raf = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), seen = () => [...document.querySelectorAll('.hud *')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) && e.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })).map((e) => e.textContent.trim());
  await raf(); for (const t of seen()) if (/\\d|Лето|Весна|Осень|Зима|День|Горожанин/.test(t)) out.push('invented before the server spoke: ' + t);
  for (const s of ['.me', '.sky', '.vit', '.pill--place', '.track']) if (document.querySelector(s)?.checkVisibility({ checkVisibilityCSS: true })) out.push('shown without data: ' + s);
  const { TownApp } = await import('/js/app.js'), app = Object.create(TownApp.prototype), H = {}, snow = []; Object.assign(app, { net: { on: (t, f) => (H[t] = f), emit: (t, m) => H[t]?.(m) }, ui: new Proxy({}, { get: (_, k) => (...x) => window.ui[k]?.(...x) }) /* as app.js does */, mod: { env: { setClock: (c) => snow.push(c.season), setWeather() {} } }, broken: {}, self: {}, ents: new Map(), built: new Map(), objects: new Map(), _applyHoliday() {} }); app._bindNet();
  const pill = () => document.querySelector('.sky__season').textContent, check = async (what, want) => { await raf(); if (snow.at(-1) !== want || pill() !== { summer: 'Лето', winter: 'Зима' }[want]) out.push(what + ': label ' + pill() + ', town ' + snow.at(-1)); if (!document.querySelector('.sky').checkVisibility({ checkVisibilityCSS: true })) out.push(what + ': no clock'); };
  const clock = { type: 'clock', hour: 12, day: 1, season: 'summer' }, on = { active: true, kind: 'newyear', year: 2027 };
  H.clock(clock); H.holiday(on); await check('clock, then holiday', 'winter'); H.clock({ ...clock, hour: 12.2 }); await check('next clock', 'winter');
  H.connection({ connected: false }); H.connection({ connected: true }); H.holiday(on); H.clock(clock); H.weather({ kind: 'snow' }); await check('reconnect', 'winter');
  H.holiday({ active: false }); await check('holiday over', 'summer'); H.clock({ ...clock, season: 'winter' }); await check('real winter', 'winter');
  return out; })()`;

// What the governor sets on a slider is what goes to the server; every way button names the goal in the task line.
const TAPS = `(async () => {
  const out = [], Z = (ms) => new Promise((r) => setTimeout(r, ms)), sent = [], was = ui.h.send; ui.h.send = (t, d) => { sent.push([t, d]); };
  await M.cabinet('taxes'); ui.city({ type: 'city', report: { ...ui.officeUI.report, wages: 1, funding: 1, districts: [{ id: 'east', name: 'Восточные участки', factor: 1 }], taxes: [{ id: 'income', name: 'Подоходный налог', rate: .1, min: 0, max: .3 }, { id: 'property', name: 'Налог на имущество', rate: .005, min: 0, max: .03 }] } }); await Z(200);
  const names = [...document.querySelectorAll('.tax .slide')].map((e) => e.getAttribute('aria-label')); if (names.length !== 5) out.push('sliders on the page: ' + names.length);
  for (const n of names) { const e = [...document.querySelectorAll('.tax .slide')].find((x) => x.getAttribute('aria-label') === n), v = Number(e.max); e.value = e.max; e.dispatchEvent(new Event('input', { bubbles: true })); sent.length = 0; e.closest('.tax').querySelector('.btn').click(); const d = sent.find((x) => x[0] === 'city')?.[1], got = d?.rate ?? d?.factor ?? d?.funding; if (got !== v) out.push('slider ' + n + ': set ' + v + ', sent ' + got); }
  ui.win.close(); ui.h.send = was; for (const t of [{ x: 300, z: 300, label: 'Пекарня' }, { x: 310, y: 7, z: 300, label: 'Кран' }]) { ui.locate(t); const q = document.querySelector('.track').textContent; if (!q.includes(t.label) || !/ м|км/.test(q)) out.push('no way to ' + t.label + ': ' + q); ui.unguide(); if (document.querySelector('.track').textContent.includes(t.label)) out.push('the way stays: ' + t.label); }
  const { rewardRow, payNote } = await import('/js/ui/screens.js'), words = (p, r) => rewardRow(r, p).textContent.trim() + ' / ' + (payNote(p, r)?.textContent || ''); for (const [p, m, a, b] of [[{ now: 75, wait: 135 }, 210, '210', '75 монет дадут сразу, ещё 135 после часа работы.'], [{ now: 1, wait: 65 }, 210, '66', 'Отработайте сначала час, и дадут 210 монет вместо 66.'], [null, 45, '45', '']]) { const t = words(p, { money: m }); if (t !== a + ' / ' + b) out.push('reward: ' + t); }
  const map = await M.citysvc(), box = document.createElement('div'), first = (q) => { map._found(q, box); return box.querySelector('button')?.textContent || 'ничего'; }; ui.life.jobs = [{ job: 'baker', place: 'pub_bakery', title: 'Пекарь', placeName: 'Пекарня', x: 0, z: 0, shiftPay: 200 }];
  for (const [q, want] of [['столов', 'столовая'], ['столовую', 'столовая'], ['еда', 'столовая'], ['бесплатно', 'столовая'], ['где поесть'.slice(4), 'столовая'], ['вода', 'фонтан|Кран'], ['больница', 'Поликлиника|Клиника'], ['аптека', 'Поликлиника|Клиника'], ['почта', 'Почта'], ['работа', 'работа'], ['метро', 'метро|Метро|станция'], ['домой', 'Мой дом']]) if (!new RegExp(want, 'i').test(first(q))) out.push('search ' + q + ': ' + first(q));
  return out; })()`;

// ── a server and a browser of our own ──
const TYPE = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png' };
const srv = http.createServer((q, s) => { const p = decodeURIComponent(q.url.split('?')[0]).replace(/^\/+/, ''), base = ['shared', 'dev', 'docs', 'assets'].includes(p.split('/')[0]) ? ROOT : join(ROOT, 'frontend'), f = normalize(join(base, p || 'index.html')); if (!f.startsWith(ROOT) || !existsSync(f) || !statSync(f).isFile()) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'content-type': TYPE[extname(f)] || 'application/octet-stream', 'cache-control': 'max-age=60' }); createReadStream(f).pipe(s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const ORIGIN = `http://127.0.0.1:${srv.address().port}`;
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(existsSync), dir = mkdtempSync(join(tmpdir(), 'layout-'));
const chrome = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--mute-audio', '--hide-scrollbars', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const quit = async (code) => { chrome.kill(); srv.close(); await new Promise((r) => setTimeout(r, 300)); try { rmSync(dir, { recursive: true, force: true }); } catch { /* chrome still closing */ } process.exit(code); };
setTimeout(() => { console.error('TIMEOUT'); quit(2); }, 170000).unref();
const port = await new Promise((r) => { let s = ''; chrome.stderr.on('data', (d) => { s += d; const m = s.match(/127\.0\.0\.1:(\d+)/); if (m) r(m[1]); }); });
const connect = async (url) => { const ws = new WebSocket(url); await new Promise((r) => (ws.onopen = r)); let id = 0; const cb = new Map(); ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { cb.get(m.id)?.(m); cb.delete(m.id); } else if (m.method === 'Runtime.exceptionThrown') problems.push(['script', m.params.exceptionDetails.exception?.description?.split('\n').slice(0, 2).join(' ') || m.params.exceptionDetails.text]); }; return (method, params = {}) => new Promise((r) => { cb.set(++id, r); ws.send(JSON.stringify({ id, method, params })); }); };
const problems = []; let checks = 0;
const browser = await connect((await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl);
async function page(query) {
  const { result: { targetId } } = await browser('Target.createTarget', { url: 'about:blank', newWindow: true }), send = await connect(`ws://127.0.0.1:${port}/devtools/page/${targetId}`);
  await send('Runtime.enable'); await send('Page.enable'); await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }); await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Emulation.setDeviceMetricsOverride', { width: 800, height: 700, deviceScaleFactor: 1, mobile: false });
  const ev = async (js) => { const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'eval'); return r.result?.result?.value; };
  await send('Page.navigate', { url: `${ORIGIN}/dev/preview-ui.html?clean&fake&${query}` });
  for (let i = 0; i < 200 && !(await ev('Boolean(window.ready)').catch(() => false)); i++) await new Promise((r) => setTimeout(r, 100));
  await ev(PROBE); if (!shotDir) await ev(`document.getElementById('bg')?.remove(); document.getElementById('labels-layer').hidden = true; 1`); let shots = 0;
  return { ev, size: async ([w, h], safe) => { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await ev(`SAFE(${JSON.stringify(safe)})`); }, shot: async (n) => { if (!shotDir || shots++ > 40) return; const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(shotDir, n.replace(/[^\w.-]+/g, '_') + '.png'), Buffer.from(r.result.data, 'base64')); } };
}
const pool = async (tasks, query, run) => { const p = await page(query); for (let t; (t = tasks.shift());) { try { await run(p, t); } catch (e) { problems.push([JSON.stringify(t), e.message.split('\n')[0]]); } } };
try {
  const jobs = [], hud = sizes.map((s, i) => ({ s, safe: SAFE[(s[1] < 360 || s[0] < 340 ? (s[0] > s[1] && i % 2 ? 2 : 0) : s[0] > s[1] * 1.3 ? (i % 2) * 2 : i % 4)] })), hudFine = hud.filter((x, i) => i % 3 === 0 || x.s[0] === 835), win = WINS.flatMap((w) => winSizes.map((s) => ({ w, s })));
  // same screen together: a window is opened once per size anyway, but models stay warm
  const runHud = (fine) => async (p, t) => { await p.size(t.s, t.safe); for (const st of STATES) { const r = await p.ev(`STATE('${st}',${fine})`); checks++; if (r.length || one) await p.shot(`${t.s.join('x')}-${st}${fine ? '-mouse' : ''}`); if (r.length) problems.push([`${t.s.join('x')} ${st}${fine ? ' mouse' : ''}${t.safe.some(Boolean) ? ' safe ' + t.safe : ''}`, ...r]); } };
  const runWin = async (p, t) => { await p.size(t.s, [0, 0, 0, 0]); const r = await p.ev(`WIN('${t.w}')`); if (!r) return; checks++; if (r.length || one) await p.shot(`${t.w}-${t.s.join('x')}`); if (r.length) problems.push([`${t.w} ${t.s.join('x')}`, ...r]); };
  const nWin = only === 'hud' ? 0 : only === 'win' ? JOBS : Math.ceil(JOBS / 2), nHud = only === 'win' ? 0 : Math.max(1, JOBS - nWin);
  for (let i = 0; i < nHud; i++) jobs.push(pool(hud, 'touch', runHud(false)).then(() => (hudFine.length ? pool(hudFine, '', runHud(true)) : 0)));
  for (let i = 0; i < nWin; i++) jobs.push(pool(win, 'touch', runWin));
  jobs.push((async () => { const p = await page('blank&touch'), r = await p.ev(TRUTH); checks++; if (r.length) problems.push(['truth', ...r]); })());
  jobs.push((async () => { const p = await page('touch'), r = await p.ev(TAPS); checks++; if (r.length) problems.push(['taps', ...r]); })());
  await Promise.all(jobs);
} catch (e) { problems.push(['runner', e.stack]); }
// every decision of the story has its words in the journal
{ const { readFile } = await import('node:fs/promises'), root = new URL('../', import.meta.url), C = JSON.parse(await readFile(new URL('shared/campaign.json', root), 'utf8')), { CHOICES: L } = await import(new URL('frontend/js/ui/data.js', root)), miss = [];
  const walk = (o) => { if (!o || typeof o !== 'object') return; if (o.key && Array.isArray(o.options)) for (const x of o.options) if (!L[o.key]?.[1][x.id]) miss.push(`no words for ${o.key}/${x.id}`); Object.values(o).forEach(walk); }; walk(C); checks++; if (miss.length) problems.push(['story decisions', ...miss]); }
const N = +opt('show', 40), kinds = {}; for (const [, ...r] of problems) for (const x of r) { const k = x.replace(/[\d,x«>-]+.*$/, '').trim(); kinds[k] = (kinds[k] || 0) + 1; }
if (problems.length) { console.log(Object.entries(kinds).sort((x, y) => y[1] - x[1]).slice(0, 25).map(([k, n]) => `${n}× ${k}`).join('\n')); for (const [w, ...r] of problems.slice(0, N)) console.log(`\n${w}\n  ${r.slice(0, 5).join('\n  ')}`); }
console.log(`\n${problems.length ? 'FAIL' : 'OK'}: ${checks} checks, ${problems.length} bad, ${((Date.now() - T0) / 1000).toFixed(1)} s`);
await quit(problems.length ? 1 : 0);
