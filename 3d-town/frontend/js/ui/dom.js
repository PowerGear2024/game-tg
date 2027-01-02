/** Tiny DOM builder. Strings always become text nodes, so user text can never turn into markup. */
import { glyph } from './icons.js';

export function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  if (props && (props.nodeType || typeof props !== 'object' || Array.isArray(props))) { kids.unshift(props); props = null; }
  if (props) for (const k in props) {
    const v = props[k];
    if (v == null || v === false) continue;
    if (k === 'on') for (const ev in v) el.addEventListener(ev, v[ev]);
    else if (k === 'click') { el.addEventListener('click', v); if (name === 'button') el.type = 'button'; }
    else if (k === 'style') for (const p in v) (p.startsWith('--') ? el.style.setProperty(p, v[p]) : (el.style[p] = v[p]));
    else if (k === 'data') Object.assign(el.dataset, v);
    else if (k === 'cls') el.className += ` ${v}`;
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  if (name === 'button' && !el.hasAttribute('type')) el.type = 'button';
  return el;
}
export function add(el, kids) {
  for (const c of kids) {
    if (c == null || c === false || c === '') continue;
    if (Array.isArray(c)) add(el, c); else el.append(c.nodeType ? c : String(c));
  }
  return el;
}
const NS = 'http://www.w3.org/2000/svg';
const IMG_ICONS = {
  'it-tram': '/assets/ui/transport/tram_tatra.webp',
  'it-trolley': '/assets/ui/transport/trolley_pts12.webp',
};
export function icon(name, cls = '') {
  if (IMG_ICONS[name]) {
    const img = document.createElement('img');
    img.className = cls ? `ic ic--img ${cls}` : 'ic ic--img';
    img.src = IMG_ICONS[name];
    img.alt = '';
    img.setAttribute('aria-hidden', 'true');
    return img;
  }
  const s = document.createElementNS(NS, 'svg'), u = document.createElementNS(NS, 'use');
  s.setAttribute('class', `ic ${cls}`); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  u.setAttribute('href', `#i-${glyph(name)}`); s.append(u);
  return s;
}
export const setIcon = (svg, name) => { const v = `#i-${glyph(name)}`; if (svg.firstChild.getAttribute('href') !== v) svg.firstChild.setAttribute('href', v); };
export const setText = (el, t) => { t = String(t); if (el._t !== t) { el._t = t; el.textContent = t; } };
export const clear = (el, ...kids) => { el.replaceChildren(); return add(el, kids); };
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const store = {
  get(k, d) { try { const v = localStorage.getItem('town.ui.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('town.ui.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};

export const btn = (label, click, { kind = '', ic, cls = '', disabled, title } = {}) =>
  h(`button.btn${kind ? '.btn--' + kind : ''}`, { click, disabled, title, cls }, ic && icon(ic), h('span', label));
export const round = (ic, label, click, cls = '') => h('button.round', { click, 'aria-label': label, title: label, cls }, icon(ic));
export const coins = (n, cls = '') => h('span.coins', { cls }, icon('coin'), h('b', n == null ? '…' : fmt(n)));
export const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('ru-RU');
export const bar = (v, color, cls = '') => h('div.bar', { cls }, h('i', { style: { transform: `scaleX(${clamp(v, 0, 1)})`, '--c': color || '' } }));
/** plural(3,'монета','монеты','монет') */
export function plural(n, one, few, many) {
  const a = Math.abs(Math.round(n)) % 100, b = a % 10;
  return a > 10 && a < 20 ? many : b === 1 ? one : b > 1 && b < 5 ? few : many;
}
/** Segmented control */
export function seg(options, value, onPick, label) {
  const el = h('div.seg', { role: 'radiogroup', 'aria-label': label });
  const paint = (v) => [...el.children].forEach((b) => { const on = b.dataset.v === String(v); b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
  for (const [v, text, ic] of options) el.append(h('button', { role: 'radio', data: { v }, click: () => { paint(v); onPick(v); } }, ic && icon(ic), h('span', text)));
  paint(value); el.paint = paint;
  return el;
}
