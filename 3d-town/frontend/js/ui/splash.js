/** Boot screen: real loading stages light the bulbs of a garland; snow, twinkles and smoke are drawn by a worker (splash-fx.js), so they stay smooth while the town is being built. Markup and critical CSS live in index.html. */
import { t, getLang, onLangChange } from '../i18n.js';

const el = document.getElementById('boot-splash'), on = Boolean(el?.querySelector('.bs-gar')), $ = (s) => el.querySelector(s);
/** percents reported by app.js: between two of them the bar creeps, but never reaches the next stage by itself */
const STAGES = [6, 22, 28, 38, 52, 68, 78, 90, 100];
/** Curated atmospheric Kharkiv tips paired with gameplay hints from i18n (`splash.tip.0..9`). */
const KHARKIV_TIPS = {
  uk: [
    'Увечері вогні Держпрому відбиваються в бруківці Майдану Свободи.',
    'Свіжий хліб у пекарні біля площі завжди розбирають ще теплим.',
    'Зробіть коло сквером біля Дзеркального струменя — там завжди затишно.',
    'У Харкові кожна вулиця пам’ятає кроки містян і світло вечірніх ліхтарів.',
    'Коли стихає дощ, місто пахне кавою, каштанами й свіжим вітром.',
    'Загляньте на набережну на заході сонця — вода стає кольору міді.',
  ],
  ru: [
    'Вечером огни Госпрома отражаются в брусчатке площади Свободы.',
    'Свежий хлеб в пекарне у площади всегда разбирают ещё тёплым.',
    'Прогуляйтесь у Зеркальной струи — там всегда спокойно и уютно.',
    'В Харькове каждая улица помнит шаги горожан и тёплый свет фонарей.',
    'После дождя город пахнет кофе, каштанами и свежим ветром.',
    'Загляните на набережную на закате — вода становится цвета меди.',
  ],
  en: [
    'At dusk, the lights of Derzhprom shimmer across Freedom Square.',
    'Fresh loaves from the square bakery are always snapped up warm.',
    'Take a quiet stroll by the Mirror Stream — it glows softly every evening.',
    'Every street in Kharkiv holds footsteps, lantern glow, and familiar voices.',
    'After the rain, the city smells of coffee, chestnuts, and fresh breeze.',
    'Visit the embankment at sunset — the river turns warm copper.',
  ],
};
const CORE_TIP_COUNT = 10;
const kharkivTips = () => KHARKIV_TIPS[getLang()] || KHARKIV_TIPS.uk;
/** Interleave atmospheric Kharkiv notes with practical gameplay tips; always open on Kharkiv flavor. */
const TIP_ORDER = [
  ['k', 0], ['t', 0], ['k', 1], ['t', 1], ['k', 2], ['t', 7],
  ['k', 3], ['t', 2], ['k', 4], ['t', 5], ['k', 5], ['t', 8],
  ['t', 3], ['t', 6], ['t', 4], ['t', 9],
];
const tipText = (i) => {
  const [kind, idx] = TIP_ORDER[((i % TIP_ORDER.length) + TIP_ORDER.length) % TIP_ORDER.length];
  if (kind === 'k') { const list = kharkivTips(); return list[idx % list.length]; }
  return t(`splash.tip.${idx % CORE_TIP_COUNT}`);
};
/** First impression always starts on one of the curated Kharkiv atmospheric lines. */
const startTipIndex = () => {
  const slots = TIP_ORDER.map((e, i) => (e[0] === 'k' ? i : -1)).filter((i) => i >= 0);
  return slots[(Math.random() * slots.length) | 0] || 0;
};

let shown = 0, real = 0, lastPct = -1, lastLit = 0, state = '', timers = [], tipSwap = 0, fx = null, bulbs = [], tip = startTipIndex(), _cityLabel = '';
const cityLabel = () => _cityLabel || t('app.title');
export function setSplashCity(label) { _cityLabel = label || ''; if (!el) return; el.setAttribute('aria-label', t('splash.aria', { city: cityLabel() })); const svg = el.querySelector('.bs-logo svg'); if (svg) svg.setAttribute('aria-label', cityLabel()); }

const paint = () => {
  const n = Math.floor((shown / 100) * bulbs.length + 1e-6);
  bulbs.forEach((b, i) => {
    const lit = i < n;
    const justLit = lit && i >= lastLit && !state;
    b.classList.toggle('on', lit);
    b.classList.toggle('next', i === n && !state);
    if (justLit) {
      b.classList.remove('hit');
      // force reflow so the incandescent warm-up pulse reliably replays on ignite
      void b.getBoundingClientRect();
      b.classList.add('hit');
    } else if (!lit) {
      b.classList.remove('hit');
    }
  });
  lastLit = state ? 0 : n;
  const pct = Math.floor(shown);
  if (pct !== lastPct) {
    lastPct = pct;
    $('.bs-st b').textContent = `${pct} %`;
    el.setAttribute('aria-valuenow', pct);
  }
};
const say = (t) => { const s = $('#splash-status'); if (s.textContent !== t) s.textContent = t; };
const every = (ms, f) => { const id = setInterval(f, ms); timers.push(id); return id; };
const clearTipSwap = () => { if (tipSwap) { clearTimeout(tipSwap); tipSwap = 0; } };

function trouble(kind, text, hint, retry) {
  if (state === 'gone') return;
  clearTipSwap();
  state = kind; el.classList.add('err'); el.classList.toggle('retry', retry); say(text); $('.bs-tip').classList.remove('off'); $('.bs-tip').textContent = hint; paint();
}
function calm() { if (!state || state === 'gone') return; state = ''; el.classList.remove('err', 'retry'); $('.bs-tip').textContent = tipText(tip); paint(); }

/** p: 0..100 (or 0..1). A final percent with anything but a welcome is how app.js reports a failed start. */
export function splashProgress(p, text) {
  if (!on || state === 'gone') return;
  const k = p > 1 ? p : p * 100;
  if (k >= 100 && text && !/добро пожаловать|ласкаво просимо|welcome/i.test(text)) {
    const bot = /telegram|бота/i.test(text);
    if (!bot && !navigator.onLine) return offline();
    return trouble('error', bot ? t('splash.tgOnly') : t('splash.noAnswer', { city: cityLabel() }), bot ? t('splash.tgOnlyHint') : t('splash.noAnswerHint'), !bot);
  }
  calm(); real = Math.max(real, Math.min(100, k)); if (text) say(text); paint();
}
export const splashError = (text, hint = '', retry = true) => on && trouble('error', text, hint, retry);
function offline() { trouble('offline', t('splash.offline'), t('splash.offlineHint'), true); }

/** The first frames of the town are the heaviest ones: the splash stays until they flow, otherwise nobody would see the camera fly in. */
export function hideSplash() {
  if (!on || state === 'gone') return;
  clearTipSwap();
  calm(); shown = 100; paint(); state = 'gone'; timers.forEach(clearInterval);
  const t0 = performance.now(), off = () => { fx?.stop(); el.remove(); }; let last = 0, calmFrames = 0;
  const leave = () => { el.addEventListener('animationend', (e) => { if (e.target === el) off(); }); el.classList.add('gone'); setTimeout(off, 5000); };
  const wait = (t) => { calmFrames = last && t - last < 90 ? calmFrames + 1 : 0; last = t; if (calmFrames >= 5 || t - t0 > 3000) leave(); else requestAnimationFrame(wait); };
  if (document.hidden) off(); else requestAnimationFrame(wait);
}

/** Slight parallax by pointer or by tilt; the easing is a CSS transition, so nothing runs per frame here. */
function parallax() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let t = 0, x0 = null, y0 = 0; const set = (x, y) => { const n = performance.now(); if (n - t < 60) return; t = n; const c = (v) => Math.max(-1, Math.min(1, v)).toFixed(2); el.style.setProperty('--x', c(x)); el.style.setProperty('--y', c(y)); };
  el.addEventListener('pointermove', (e) => set((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1), { passive: true });
  const tilt = (e) => { if (state === 'gone') return removeEventListener('deviceorientation', tilt); if (e.gamma == null) return; if (x0 === null) { x0 = e.gamma; y0 = e.beta; } set((e.gamma - x0) / 16, (e.beta - y0) / 16); };
  addEventListener('deviceorientation', tilt, { passive: true });
}

async function effects() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const c = $('.bs-fx'), size = () => ({ w: c.clientWidth, h: c.clientHeight, o: el.dataset.o, s: el.dataset.s, dpr: Math.min(devicePixelRatio || 1, c.clientWidth > 1000 ? 1 : 1.5) });
  let post;
  try {
    if (c.transferControlToOffscreen) {
      const w = new Worker(new URL('./splash-fx.js', import.meta.url), { type: 'module' }), off = c.transferControlToOffscreen(); w.postMessage({ canvas: off, ...size() }, [off]); post = (m) => w.postMessage(m); fx = { stop: () => w.terminate() };
    } else { const m = await import('./splash-fx.js'); if (state === 'gone') return; const r = m.start(c, size()); post = r.resize; fx = r; }
  } catch (e) { console.warn('splash: no effects', e.message); return; }
  addEventListener('resize', () => { if (state !== 'gone') post(size()); });
}

if (on) {
  bulbs = [...el.querySelectorAll('.bs-gar .b')];
  const rb = $('.bs-btn'); rb.textContent = t('ui.retry'); rb.addEventListener('click', () => location.reload());
  const tp = $('.bs-tip'); tp.textContent = tipText(tip);
  say(t('splash.opening'));
  setSplashCity('');
  onLangChange(() => { if (state === 'gone') return; rb.textContent = t('ui.retry'); if (!state) tp.textContent = tipText(tip); setSplashCity(_cityLabel); });
  every(5800, () => {
    if (state) return;
    tp.classList.add('off');
    clearTipSwap();
    tipSwap = setTimeout(() => {
      tipSwap = 0;
      if (state) return;
      tip = (tip + 1) % TIP_ORDER.length;
      tp.textContent = tipText(tip);
      tp.classList.remove('off');
    }, 390);
  });
  every(90, () => {
    if (state) return;
    const next = STAGES.find((s) => s > real) ?? 100;
    const top = Math.max(real, real + (next - real) * 0.84);
    if (shown < top) {
      const catchUp = shown < real ? 0.14 : 0.042;
      shown = Math.min(top, shown + Math.max(0.06, (top - shown) * catchUp));
      paint();
    }
  });
  // a module that never arrived, a dead network, or a very slow one
  let quiet = 0, last = 0; every(1000, () => {
    if (state) return; quiet = real === last ? quiet + 1 : 0; last = real;
    if (el.dataset.fail) return navigator.onLine ? trouble('error', t('splash.failed'), t('splash.failedHint'), true) : offline();
    if (quiet === 25) say(t('splash.slow')); if (quiet > 75) trouble('error', t('splash.timeout'), t('splash.timeoutHint'), true);
  });
  addEventListener('offline', () => { if (real < 90) offline(); });
  addEventListener('online', () => { if (state === 'offline') location.reload(); });
  parallax(); effects(); splashProgress(3);
}
