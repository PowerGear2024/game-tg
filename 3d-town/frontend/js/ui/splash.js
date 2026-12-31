/** Boot screen: the windows of the village light up as the game loads. Runs before the main bundle. */
import { splashArt } from './art.js';

let lit = [], order = [];
export function mountSplash() {
  const town = document.getElementById('splash-town');
  if (!town || town.firstChild) return;
  const a = splashArt();
  town.innerHTML = a.svg;
  lit = [...town.querySelectorAll('.sw')];
  order = lit.map((_, i) => (i * 7) % lit.length); // scattered, not left-to-right
}
/** p: 0..1 or 0..100 */
export function splashProgress(p, text) {
  mountSplash();
  const k = p > 1 ? p / 100 : p, n = Math.round(k * lit.length);
  order.forEach((idx, i) => lit[idx]?.classList.toggle('on', i < n));
  if (text) { const s = document.getElementById('splash-status'); if (s) s.textContent = text; }
}
export function hideSplash() {
  const el = document.getElementById('boot-splash');
  if (!el || el.classList.contains('gone')) return;
  lit.forEach((w) => w.classList.add('on'));
  el.classList.add('gone');
  setTimeout(() => el.remove(), 700);
}
mountSplash(); splashProgress(0.08);
