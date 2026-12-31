/** Boot screen: real loading stages light the bulbs of a garland; snow, twinkles and smoke are drawn by a worker (splash-fx.js), so they stay smooth while the town is being built. Markup and critical CSS live in index.html. */
const el = document.getElementById('boot-splash'), on = Boolean(el?.querySelector('.bs-gar')), $ = (s) => el.querySelector(s);
/** percents reported by app.js: between two of them the bar creeps, but never reaches the next stage by itself */
const STAGES = [6, 22, 28, 38, 52, 68, 78, 90, 100];
const TIPS = [
  'Спать, мыться и переодеваться можно только в своём доме.',
  'Хотите в гости? Постучите: если хозяин не спит, он откроет.',
  'Новый день истории начнётся, когда вы выспитесь в своей кровати.',
  'На морозе и под дождём вы мёрзнете. Одевайтесь по погоде.',
  'Деньги из домашнего сундука не пропадут, что бы ни случилось.',
  'Пить хочется быстрее, чем есть. Вода есть в кране и в колодце.',
  'Новости города висят на доске объявлений у ратуши.',
  'У каждого жителя свой характер, работа и распорядок дня.',
  'Рыбу можно поймать с причала и приготовить у себя на кухне.',
  'Заболели? Клиника открыта круглосуточно.',
];
let shown = 0, real = 0, state = '', timers = [], fx = null, bulbs = [], tip = (Math.random() * TIPS.length) | 0;

const paint = () => {
  const n = Math.floor((shown / 100) * bulbs.length + 1e-6);
  bulbs.forEach((b, i) => { b.classList.toggle('on', i < n); b.classList.toggle('next', i === n && !state); });
  $('.bs-st b').textContent = `${Math.floor(shown)} %`; el.setAttribute('aria-valuenow', Math.floor(shown));
};
const say = (t) => { const s = $('#splash-status'); if (s.textContent !== t) s.textContent = t; };
const every = (ms, f) => { const id = setInterval(f, ms); timers.push(id); return id; };

function trouble(kind, text, hint, retry) {
  if (state === 'gone') return;
  state = kind; el.classList.add('err'); el.classList.toggle('retry', retry); say(text); $('.bs-tip').classList.remove('off'); $('.bs-tip').textContent = hint; paint();
}
function calm() { if (!state || state === 'gone') return; state = ''; el.classList.remove('err', 'retry'); $('.bs-tip').textContent = TIPS[tip]; paint(); }

/** p: 0..100 (or 0..1). A final percent with anything but a welcome is how app.js reports a failed start. */
export function splashProgress(p, text) {
  if (!on || state === 'gone') return;
  const k = p > 1 ? p : p * 100;
  if (k >= 100 && text && !/добро пожаловать/i.test(text)) {
    const bot = /telegram|бота/i.test(text);
    if (!bot && !navigator.onLine) return offline();
    return trouble('error', bot ? 'Вход только через Telegram' : 'Харьков не отвечает', bot ? 'Откройте игру через бота: так мы узнаем, что это вы.' : 'Пробуем снова. Ваш дом и вещи в сохранности.', !bot);
  }
  calm(); real = Math.max(real, Math.min(100, k)); shown = Math.max(shown, real); if (text) say(text); paint();
}
export const splashError = (text, hint = '', retry = true) => on && trouble('error', text, hint, retry);
function offline() { trouble('offline', 'Нет интернета', 'Как только связь вернётся, мы продолжим.', true); }

/** The first frames of the town are the heaviest ones: the splash stays until they flow, otherwise nobody would see the camera fly in. */
export function hideSplash() {
  if (!on || state === 'gone') return;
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
      const w = new Worker('/js/ui/splash-fx.js', { type: 'module' }), off = c.transferControlToOffscreen(); w.postMessage({ canvas: off, ...size() }, [off]); post = (m) => w.postMessage(m); fx = { stop: () => w.terminate() };
    } else { const m = await import('./splash-fx.js'); if (state === 'gone') return; const r = m.start(c, size()); post = r.resize; fx = r; }
  } catch (e) { console.warn('splash: no effects', e.message); return; }
  addEventListener('resize', () => { if (state !== 'gone') post(size()); });
}

if (on) {
  bulbs = [...el.querySelectorAll('.bs-gar .b')];
  $('.bs-btn').addEventListener('click', () => location.reload());
  const t = $('.bs-tip'); t.textContent = TIPS[tip];
  every(6500, () => { if (state) return; t.classList.add('off'); setTimeout(() => { if (state) return; tip = (tip + 1) % TIPS.length; t.textContent = TIPS[tip]; t.classList.remove('off'); }, 420); });
  every(180, () => { if (state) return; const next = STAGES.find((s) => s > real) ?? 100, top = real + (next - real) * 0.82; if (shown < top) { shown = Math.min(top, shown + Math.max(0.05, (top - shown) * 0.035)); paint(); } });
  // a module that never arrived, a dead network, or a very slow one
  let quiet = 0, last = 0; every(1000, () => {
    if (state) return; quiet = real === last ? quiet + 1 : 0; last = real;
    if (el.dataset.fail) return navigator.onLine ? trouble('error', 'Не всё загрузилось', 'Связь прервалась. Попробуйте ещё раз.', true) : offline();
    if (quiet === 25) say('Интернет медленный, ещё немного'); if (quiet > 75) trouble('error', 'Слишком долго нет ответа', 'Проверьте интернет и попробуйте ещё раз.', true);
  });
  addEventListener('offline', () => { if (real < 90) offline(); });
  addEventListener('online', () => { if (state === 'offline') location.reload(); });
  parallax(); effects(); splashProgress(3);
}
