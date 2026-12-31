/** One procedural texture array for all furniture: rgb = albedo multiplier (or art), a = height for bump. */
import * as THREE from 'three';

const NAMES = ['plain', 'paint', 'wood', 'weave', 'knit', 'quilt', 'check', 'leather', 'stone', 'wicker', 'straw', 'marble', 'rug0', 'rug1', 'rug2', 'pic0', 'pic1', 'goods', 'misc', 'board'];
export const L = Object.fromEntries(NAMES.map((n, i) => [n, i]));

// ---- atlas addressing: [layer, u0, v0, u1, v1], v0 = bottom -----------------------------------------------------------
const cell = (layer, x, y, w, h, m = .004) => [layer, x + m, 1 - y - h + m, x + w - m, 1 - y - m];
export const PICS = 12;
export const pic = (i) => { i = ((i % 12) + 12) % 12; return cell(i < 6 ? L.pic0 : L.pic1, (i % 2) / 2, Math.floor((i % 6) / 2) / 3, 1 / 2, 1 / 3); };
export const good = (i) => cell(L.goods, (i % 8) / 8, Math.floor((i % 64) / 8) / 8, 1 / 8, 1 / 8, .006);
export const MISC = {
  clock: cell(L.misc, 0, 0, .5, .5), clock2: cell(L.misc, .5, 0, .5, .5), globe: cell(L.misc, 0, .5, 1, .25, 0), chess: cell(L.misc, 0, .75, .25, .25, .002),
  keys: cell(L.misc, .25, .75, .5, .125), dial: cell(L.misc, .25, .875, .125, .125), papers: cell(L.misc, .375, .875, .125, .125), eye: cell(L.misc, .75, .75, .125, .25), map: cell(L.misc, .5, .875, .25, .125), cross: cell(L.misc, .875, .75, .125, .125), msg: cell(L.misc, .875, .875, .125, .125),
};
export const BOARD = { math: cell(L.board, 0, 0, 1, .5), lang: cell(L.board, 0, .5, 1, .5) };

// tileable value noise from a table
const NT = 256, tab = new Float32Array(NT * NT);
{ let a = 12345; for (let i = 0; i < tab.length; i++) { a = (a * 1664525 + 1013904223) | 0; tab[i] = (a >>> 8) / 16777216; } }
function vn(x, y, px, py) { // lattice noise with period px,py
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const x0 = ((xi % px) + px) % px, x1 = (x0 + 1) % px, y0 = ((yi % py) + py) % py, y1 = (y0 + 1) % py;
  const a = tab[y0 * NT + x0], b = tab[y0 * NT + x1], c = tab[y1 * NT + x0], d = tab[y1 * NT + x1];
  return a + (b - a) * u + (c - a + (a - b - c + d) * u) * v;
}
const { sin, cos, abs, floor, PI, min, max, sqrt, pow } = Math, TAU = PI * 2;
const ss = (a, b, x) => { x = max(0, min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x); };

/** detail(u,v,out): out=[r,g,b,height] all 0..1 */
const DETAIL = {
  plain: (u, v, o) => { o[0] = o[1] = o[2] = 1; o[3] = .5; },
  paint: (u, v, o) => { const g = vn(u * 6, v * 90, 6, 90) * .5 + vn(u * 14 + 9, v * 200, 14, 200) * .5; const k = .955 + g * .045; o[0] = o[1] = o[2] = k; o[3] = .5 + g * .12; },
  wood: (u, v, o) => {
    const w = vn(u * 3, v * 5, 3, 5) * 1.6 + vn(u * 7 + 3, v * 9, 7, 9) * .5, rings = .5 + .5 * sin((v * 7 + w) * TAU);
    const fib = vn(u * 10, v * 150, 10, 150) * .6 + vn(u * 22, v * 250, 22, 250) * .4, pore = ss(.76, .95, vn(u * 26 + 50, v * 230, 26, 230));
    const k = .82 + .14 * pow(rings, 1.5) + .13 * (fib - .5) + .04 - pore * .17; o[0] = min(1, k * 1.04); o[1] = min(1, k * (.96 + .03 * rings)); o[2] = min(1, k * (.87 + .08 * rings)); o[3] = .35 + fib * .3 + rings * .15 - pore * .3;
  },
  weave: (u, v, o) => {
    const n = 32, x = u * n, y = v * n, a = floor(x), b = floor(y), fx = x - a - .5, fy = y - b - .5, over = (a + b) & 1;
    const h = over ? cos(fx * PI) * (.72 + .28 * cos(fy * PI * 2)) : cos(fy * PI) * (.72 + .28 * cos(fx * PI * 2)), t = vn(u * 48, v * 48, 48, 48) * .5 + vn(u * 9, v * 9, 9, 9) * .5;
    const k = .76 + h * .16 + t * .1; o[0] = o[1] = o[2] = k; o[3] = h * .8 + t * .15;
  },
  knit: (u, v, o) => {
    const n = 14, m = 12, x = u * n, a = floor(x), fx = x - a, sd = fx < .5 ? 1 : -1, lx = abs(fx - .5) * 2, y = v * m + lx * .75, fy = y - floor(y);
    const h = sqrt(max(0, sin(lx * PI))) * pow(sin(fy * PI), .6), t = vn(u * 90 + sd, v * 90, 90, 90); const k = .62 + h * .34 + t * .06; o[0] = o[1] = o[2] = min(1, k); o[3] = h;
  },
  quilt: (u, v, o) => {
    const n = 6, a = (u + v) * n, b = (u - v) * n, p = abs(a - floor(a) - .5) * 2, q = abs(b - floor(b) - .5) * 2, h = pow((1 - p * p * p) * (1 - q * q * q), .5), t = vn(u * 60, v * 60, 60, 60);
    const st = (p > .93 || q > .93) ? .1 * ss(.3, .7, abs(sin((p > .93 ? b : a) * 24))) : 0; const k = .7 + h * .26 + t * .05 - st; o[0] = o[1] = o[2] = min(1, k); o[3] = h;
  },
  check: (u, v, o) => { const n = 6, a = floor(u * n * 2) & 1, b = floor(v * n * 2) & 1; DETAIL.weave(u, v, o); const k = a && b ? .66 : a || b ? .85 : 1.12; for (let i = 0; i < 3; i++) o[i] = min(1, o[i] * k * (1 + (k > 1 ? .12 : 0))); },
  leather: (u, v, o) => { let d = 9, e = 9; const n = 26, x = u * n, y = v * n, a = floor(x), b = floor(y); for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) { const X = ((a + i) + n) % n, Y = ((b + j) + n) % n, q = a + i + .5 + (tab[Y * NT + X] - .5) * .8 - x, w = b + j + .5 + (tab[(Y + 99) * NT + X] - .5) * .8 - y, r = q * q + w * w; if (r < d) { e = d; d = r; } else if (r < e) e = r; } const h = ss(0, .35, sqrt(e) - sqrt(d)), t = vn(u * 5, v * 5, 5, 5); const k = .74 + h * .14 + t * .12; o[0] = o[1] = o[2] = k; o[3] = h * .7; },
  stone: (u, v, o) => { const t = vn(u * 5, v * 5, 5, 5) * .5 + vn(u * 14, v * 14, 14, 14) * .3 + vn(u * 60, v * 60, 60, 60) * .2, p = ss(.72, .9, vn(u * 40 + 7, v * 40, 40, 40)); const k = .7 + t * .36 - p * .16; o[0] = min(1, k * 1.02); o[1] = min(1, k); o[2] = min(1, k * .96); o[3] = t - p * .4; },
  wicker: (u, v, o) => { const n = 10, m = 20, x = u * n, y = v * m, a = floor(x), b = floor(y), fx = x - a, fy = y - b, over = (a + b) & 1; const h = pow(sin(fy * PI), .6) * (over ? .55 + .45 * sin(fx * PI) : .35 - .3 * sin(fx * PI)), t = vn(u * 80, v * 20, 80, 20); const k = .42 + h * .52 + t * .08; o[0] = min(1, k * 1.05); o[1] = min(1, k); o[2] = k * .9; o[3] = h; },
  straw: (u, v, o) => { let k = .5, h = 0; for (let i = 0; i < 4; i++) { const sl = [2, -3, 1, -1][i], q = vn(u * 6 + i * 31, (v * 60 + u * sl * 10), 6 * 40, 60); if (q > h) h = q; k += q * .1; } k += ss(.6, .95, h) * .22 - ss(.75, .35, h) * .3; o[0] = min(1, k * 1.1); o[1] = min(1, k * 1.03); o[2] = min(1, k * .85); o[3] = h; },
  marble: (u, v, o) => { const w = vn(u * 4, v * 4, 4, 4) * 1.5 + vn(u * 11, v * 11, 11, 11) * .6, ve = pow(1 - abs(sin((u * 2 + v + w) * PI)), 9), sp = vn(u * 120, v * 120, 120, 120); const k = .93 + vn(u * 3 + 5, v * 3, 3, 3) * .06 - ve * .2 - ss(.8, .95, sp) * .07; o[0] = min(1, k); o[1] = min(1, k * .99); o[2] = min(1, k * .975); o[3] = .5; },
};

// ---- canvas art ------------------------------------------------------------------------------------------------------
function R(seed) { let a = seed * 9301 + 49297; return (lo = 0, hi = 1) => { a = (a * 9301 + 49297) % 233280; return lo + (hi - lo) * a / 233280; }; }
const PAINT = [
  (g, w, h, r) => { grad(g, w, h, ['#f7c98b', '#f2e2c0', '#9cc7d8'].reverse()); circ(g, w * .7, h * .3, h * .1, '#fff3c4'); hills(g, w, h, .55, .22, '#7d95b5', r, 5, 1); hills(g, w, h, .66, .12, '#4f7a5b', r, 4); g.fillStyle = '#5fa3bd'; g.fillRect(0, h * .76, w, h * .24); for (let i = 0; i < 30; i++) { g.fillStyle = i % 2 ? '#a8d5dd' : '#3f86a5'; g.fillRect(r(0, w), h * r(.77, .99), r(10, 40), 2); } for (let i = 0; i < 9; i++) fir(g, w * r(0, .35), h * .8, h * r(.15, .3), '#2f5a40'); },
  (g, w, h, r) => { grad(g, w, h, ['#4b3b78', '#d9607a', '#ffb35c', '#ffe09a']); circ(g, w * .4, h * .62, h * .13, '#fff0b8'); g.fillStyle = '#2f4a7a'; g.fillRect(0, h * .64, w, h * .36); for (let i = 0; i < 50; i++) { g.fillStyle = ['#ffb35c', '#d9607a', '#5877a8'][i % 3]; g.fillRect(w * .4 + r(-60, 60) * (1 + i / 30), h * r(.65, .98), r(6, 26), 2); } g.fillStyle = '#3a2230'; g.beginPath(); g.moveTo(w * .62, h * .74); g.lineTo(w * .84, h * .74); g.lineTo(w * .8, h * .82); g.lineTo(w * .66, h * .82); g.fill(); g.fillStyle = '#f8ead0'; g.beginPath(); g.moveTo(w * .73, h * .3); g.lineTo(w * .73, h * .72); g.lineTo(w * .85, h * .72); g.fill(); g.beginPath(); g.moveTo(w * .715, h * .38); g.lineTo(w * .715, h * .72); g.lineTo(w * .64, h * .72); g.fill(); },
  (g, w, h, r) => { grad(g, w, h, ['#5b4636', '#87664a']); g.fillStyle = '#c99a62'; g.fillRect(0, h * .72, w, h * .28); g.fillStyle = '#4a7fa0'; g.beginPath(); g.ellipse(w * .5, h * .74, w * .27, h * .16, 0, 0, PI); g.fill(); for (const [x, y, s, c] of [[.4, .6, .12, '#d8432f'], [.55, .57, .13, '#e8a02c'], [.64, .65, .1, '#7fae3c'], [.48, .67, .11, '#c93b52'], [.33, .67, .09, '#f0c33c']]) { circ(g, w * x, h * y, h * s, c); circ(g, w * x - h * s * .3, h * y - h * s * .35, h * s * .28, 'rgba(255,255,255,.45)'); } for (let i = 0; i < 9; i++) circ(g, w * r(.72, .84), h * r(.68, .82), h * .035, '#6b3a78'); },
  (g, w, h) => { grad(g, w, h, ['#8fb8a8', '#d6e2c4']); g.fillStyle = '#d98b3f'; g.beginPath(); g.ellipse(w * .5, h * 1.02, w * .26, h * .42, 0, 0, TAU); g.fill(); circ(g, w * .5, h * .45, h * .25, '#e39a4c'); tri(g, w * .36, h * .34, w * .37, h * .1, w * .47, h * .22, '#d98b3f'); tri(g, w * .64, h * .34, w * .63, h * .1, w * .53, h * .22, '#d98b3f'); for (const s of [-1, 1]) { circ(g, w * .5 + s * h * .1, h * .43, h * .05, '#f6f0b4'); circ(g, w * .5 + s * h * .1, h * .43, h * .025, '#222'); } circ(g, w * .5, h * .52, h * .025, '#c25b6a'); g.strokeStyle = '#fff6e4'; g.lineWidth = 2; for (const s of [-1, 1]) for (let i = 0; i < 3; i++) { g.beginPath(); g.moveTo(w * .5 + s * h * .06, h * (.53 + i * .015)); g.lineTo(w * .5 + s * h * .3, h * (.48 + i * .05)); g.stroke(); } g.fillStyle = '#fff3df'; g.beginPath(); g.ellipse(w * .5, h * .9, w * .1, h * .2, 0, 0, TAU); g.fill(); },
  (g, w, h, r) => { grad(g, w, h, ['#efe2cc', '#e4cfb0']); g.fillStyle = '#6b8fb5'; g.beginPath(); g.moveTo(w * .42, h * .58); g.lineTo(w * .58, h * .58); g.quadraticCurveTo(w * .66, h * .8, w * .55, h * .95); g.lineTo(w * .45, h * .95); g.quadraticCurveTo(w * .34, h * .8, w * .42, h * .58); g.fill(); g.strokeStyle = '#4f7d3e'; g.lineWidth = 3; const F = []; for (let i = 0; i < 12; i++) { const x = w * r(.25, .75), y = h * r(.1, .48); g.beginPath(); g.moveTo(w * .5, h * .6); g.quadraticCurveTo(w * .5, h * .4, x, y); g.stroke(); F.push([x, y]); } F.forEach(([x, y], i) => { const c = ['#d9485f', '#f0b43c', '#f7f0e4', '#9a5fb0'][i % 4]; for (let k = 0; k < 6; k++) circ(g, x + cos(k * TAU / 6) * 9, y + sin(k * TAU / 6) * 9, 7, c); circ(g, x, y, 6, '#e8a02c'); }); },
  (g, w, h) => { g.fillStyle = '#f2e8d8'; g.fillRect(0, 0, w, h); circ(g, w * .34, h * .42, h * .3, '#d9704a'); g.fillStyle = '#2f5d62'; g.fillRect(w * .42, h * .3, w * .3, h * .52); g.fillStyle = '#e8b04a'; g.beginPath(); g.arc(w * .72, h * .78, h * .26, PI, 0); g.fill(); g.strokeStyle = '#33302c'; g.lineWidth = 4; g.beginPath(); g.moveTo(w * .1, h * .85); g.bezierCurveTo(w * .3, h * .5, w * .5, h, w * .92, h * .2); g.stroke(); circ(g, w * .8, h * .22, h * .07, '#33302c'); },
  (g, w, h, r) => { grad(g, w, h, ['#7fb8e0', '#dff0ee']); for (let i = 0; i < 5; i++) circ(g, w * r(.05, .5), h * r(.12, .25), h * r(.05, .1), '#fff'); hills(g, w, h, .6, .1, '#7fae4a', r, 3); g.fillStyle = '#e8c24a'; g.fillRect(0, h * .76, w, h * .24); for (let i = 0; i < 90; i++) { g.fillStyle = i % 2 ? '#c99a2c' : '#f4dc78'; g.fillRect(r(0, w), h * r(.76, .98), 2, 9); } g.fillStyle = '#f0e6d4'; g.beginPath(); g.moveTo(w * .62, h * .78); g.lineTo(w * .66, h * .4); g.lineTo(w * .76, h * .4); g.lineTo(w * .8, h * .78); g.fill(); tri(g, w * .64, h * .41, w * .71, h * .26, w * .78, h * .41, '#a8432f'); g.save(); g.translate(w * .71, h * .4); g.rotate(.4); g.fillStyle = '#7a4a2a'; for (let i = 0; i < 4; i++) { g.rotate(PI / 2); g.fillRect(-2, 0, 4, h * .3); g.globalAlpha = .7; g.fillRect(2, h * .06, 10, h * .23); g.globalAlpha = 1; } g.restore(); },
  (g, w, h) => { grad(g, w, h, ['#3d4a3a', '#5e6b4c']); g.fillStyle = '#7a2f3a'; g.beginPath(); g.ellipse(w * .5, h * 1.08, w * .26, h * .42, 0, 0, TAU); g.fill(); g.fillStyle = '#4a2a1c'; g.beginPath(); g.ellipse(w * .5, h * .44, h * .28, h * .34, 0, 0, TAU); g.fill(); g.fillStyle = '#efc19c'; g.fillRect(w * .465, h * .6, w * .07, h * .14); g.beginPath(); g.ellipse(w * .5, h * .46, h * .19, h * .23, 0, 0, TAU); g.fill(); g.fillStyle = '#4a2a1c'; g.beginPath(); g.ellipse(w * .5, h * .29, h * .22, h * .1, 0, 0, TAU); g.fill(); for (const s of [-1, 1]) { circ(g, w * .5 + s * h * .075, h * .46, h * .022, '#2c2420'); circ(g, w * .5 + s * h * .11, h * .54, h * .03, 'rgba(220,110,100,.5)'); } g.strokeStyle = '#a8443f'; g.lineWidth = 3; g.beginPath(); g.arc(w * .5, h * .54, h * .05, .3, PI - .3); g.stroke(); circ(g, w * .5, h * .76, h * .03, '#f0d890'); },
  (g, w, h, r) => { grad(g, w, h, ['#f0e2b8', '#b8d08c']); g.fillStyle = '#8fae5a'; g.fillRect(0, h * .74, w, h * .26); for (let i = 0; i < 11; i++) { const x = w * (i + r(.2, .8)) / 11, t = r(4, 9); g.fillStyle = '#f4f0e6'; g.fillRect(x, 0, t, h * r(.74, .92)); g.fillStyle = '#3c3630'; for (let k = 0; k < 9; k++) g.fillRect(x + r(0, t * .5), r(0, h * .8), t * .5, 2); } for (let i = 0; i < 130; i++) circ(g, r(0, w), r(0, h * .45), r(3, 8), ['#e0b83c', '#c9d060', '#9ab848', '#f0cc5c'][i % 4]); },
  (g, w, h, r) => { grad(g, w, h, ['#1c2a4a', '#3a4a7a']); circ(g, w * .8, h * .2, h * .09, '#fbf2cc'); for (let i = 0; i < 40; i++) g.fillRect(r(0, w), r(0, h * .5), 1.5, 1.5), g.fillStyle = '#dfe6ff'; let x = 4; while (x < w - 10) { const ww = r(26, 44), hh = h * r(.3, .55); g.fillStyle = ['#a8574a', '#c98a4a', '#5a7a8a', '#8a5a7a', '#d0b080'][floor(r(0, 5))]; g.fillRect(x, h * .92 - hh, ww, hh); tri(g, x - 2, h * .93 - hh, x + ww / 2, h * .8 - hh, x + ww + 2, h * .93 - hh, '#4a2f2c'); g.fillStyle = '#ffd976'; for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++) if (r() > .25) g.fillRect(x + 6 + i * ww * .45, h * .97 - hh + j * 17, 7, 9); x += ww + 2; } g.fillStyle = '#2a2c3c'; g.fillRect(0, h * .92, w, h * .08); },
  (g, w, h, r) => { g.fillStyle = '#fdfaf0'; g.fillRect(0, 0, w, h); circ(g, w * .85, h * .18, h * .1, '#ffcf3a'); g.strokeStyle = '#ffcf3a'; g.lineWidth = 3; for (let i = 0; i < 9; i++) { const a = i * TAU / 9; g.beginPath(); g.moveTo(w * .85 + cos(a) * h * .13, h * .18 + sin(a) * h * .13); g.lineTo(w * .85 + cos(a) * h * .19, h * .18 + sin(a) * h * .19); g.stroke(); } g.lineWidth = 4; g.strokeStyle = '#d8432f'; g.strokeRect(w * .3, h * .45, w * .26, h * .38); g.beginPath(); g.moveTo(w * .26, h * .46); g.lineTo(w * .43, h * .2); g.lineTo(w * .6, h * .46); g.closePath(); g.stroke(); g.strokeStyle = '#3f77b8'; g.strokeRect(w * .35, h * .53, w * .07, h * .1); g.strokeStyle = '#4f9a3c'; for (let i = 0; i < 44; i++) { const x = w * i / 44; g.beginPath(); g.moveTo(x, h * .95); g.lineTo(x + 4, h * r(.8, .87)); g.stroke(); } g.strokeStyle = '#7a4aa0'; for (const x of [.16, .72]) { circ(g, w * x, h * .52, h * .06, '#f5c7a0'); g.beginPath(); g.moveTo(w * x, h * .58); g.lineTo(w * x, h * .74); g.lineTo(w * (x - .03), h * .86); g.moveTo(w * x, h * .74); g.lineTo(w * (x + .03), h * .86); g.moveTo(w * (x - .05), h * .64); g.lineTo(w * (x + .05), h * .64); g.stroke(); } },
  (g, w, h) => { g.fillStyle = '#f3ecdb'; g.fillRect(0, 0, w, h); g.strokeStyle = g.fillStyle = '#5d7a52'; g.lineWidth = 3; g.beginPath(); g.moveTo(w * .5, h * .95); g.quadraticCurveTo(w * .47, h * .5, w * .5, h * .1); g.stroke(); for (let i = 0; i < 7; i++) for (const s of [-1, 1]) { g.save(); g.translate(w * .49, h * (.82 - i * .1)); g.rotate(s * (1.05 - i * .07)); g.fillStyle = i % 2 ? '#6f8f5f' : '#87a673'; g.beginPath(); g.ellipse(0, -h * (.2 - i * .014), h * .05, h * (.17 - i * .012), 0, 0, TAU); g.fill(); g.restore(); } },
];
const circ = (g, x, y, r, c) => { g.fillStyle = c; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); };
const tri = (g, a, b, c, d, e, f, k) => { g.fillStyle = k; g.beginPath(); g.moveTo(a, b); g.lineTo(c, d); g.lineTo(e, f); g.fill(); };
const grad = (g, w, h, cs) => { const q = g.createLinearGradient(0, 0, 0, h); cs.forEach((c, i) => q.addColorStop(i / (cs.length - 1), c)); g.fillStyle = q; g.fillRect(0, 0, w, h); };
const hills = (g, w, h, y, a, c, r, n, sharp) => { g.fillStyle = c; g.beginPath(); g.moveTo(0, h); const P = []; for (let i = 0; i <= n * 2; i++) P.push([w * i / n / 2, h * (y - (i % 2 ? a : 0) * r(.6, 1.2))]); g.lineTo(...P[0]); for (let i = 1; i < P.length; i++) sharp ? g.lineTo(...P[i]) : g.quadraticCurveTo((P[i - 1][0] + P[i][0]) / 2, P[i][1], ...P[i]); g.lineTo(w, h); g.fill(); };
const fir = (g, x, y, s, c) => { for (let i = 0; i < 3; i++) tri(g, x - s * (.3 - i * .07), y - s * i * .27, x, y - s * (.5 + i * .25), x + s * (.3 - i * .07), y - s * i * .27, c); };

function paintings(g, S, first) { for (let i = 0; i < 6; i++) { g.save(); const w = S / 2, h = S / 3; g.translate((i % 2) * w, floor(i / 2) * h); g.beginPath(); g.rect(0, 0, w, h); g.clip(); PAINT[first + i](g, w, h, R(first + i + 3)); g.globalAlpha = .05; for (let k = 0; k < 160; k++) { g.fillStyle = k % 2 ? '#fff' : '#000'; g.fillRect((k * 53) % w, (k * 31) % h, 26, 1.5); } g.restore(); } }

function rug(g, S, kind) {
  const f = S / 512; g.save(); g.scale(f, f);
  if (kind === 0) { // classic oriental
    const A = '#9c2f2a', B = '#e8cfa0', C = '#2c3f5c', D = '#c96a3a'; g.fillStyle = A; g.fillRect(0, 0, 512, 512);
    const band = (m, t, c) => { g.strokeStyle = c; g.lineWidth = t; g.strokeRect(m, m, 512 - 2 * m, 512 - 2 * m); };
    band(12, 8, B); band(42, 42, C); band(68, 5, B); band(78, 5, D);
    for (let i = 0; i < 16; i++) for (const [x, y] of [[i * 28 + 46, 42], [i * 28 + 46, 470], [42, i * 28 + 46], [470, i * 28 + 46]]) { g.save(); g.translate(x, y); g.rotate(PI / 4); g.fillStyle = i % 2 ? D : B; g.fillRect(-7, -7, 14, 14); g.fillStyle = A; g.fillRect(-3, -3, 6, 6); g.restore(); }
    const med = (x, y, s) => { for (const [k, c] of [[1, C], [.84, B], [.74, D], [.52, A], [.38, B], [.24, C]]) { g.fillStyle = c; g.beginPath(); for (let i = 0; i < 32; i++) { const a = i * TAU / 32, r = s * k * (i % 2 ? 1 : .86); g.lineTo(x + cos(a) * r, y + sin(a) * r); } g.fill(); } };
    med(256, 256, 118); for (const x of [120, 392]) for (const y of [120, 392]) med(x, y, 34);
    g.strokeStyle = B; g.lineWidth = 4; for (const s of [-1, 1]) for (const t of [-1, 1]) for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(256 + s * (100 + i * 26), 256 + t * (120 + i * 12), 16, 0, 4.4); g.stroke(); }
    for (let i = 0; i < 26; i++) { const a = i * TAU / 26; circ(g, 256 + cos(a) * 146, 256 + sin(a) * 146, 6, i % 2 ? B : D); }
  } else if (kind === 1) { // scandinavian
    g.fillStyle = '#e9dfca'; g.fillRect(0, 0, 512, 512); g.strokeStyle = '#6a6258'; g.lineWidth = 6;
    for (let i = -8; i < 16; i++) for (const s of [1, -1]) { g.beginPath(); g.moveTo(i * 64, 0); g.lineTo(i * 64 + s * 512, 512); g.stroke(); }
    g.fillStyle = '#c98a5a'; for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) if ((i + j) % 2 === 0) { g.save(); g.translate(i * 64, j * 64 + 32 * 0); g.rotate(PI / 4); g.fillRect(-9, -9, 18, 18); g.restore(); }
    g.strokeStyle = '#b8a98c'; g.lineWidth = 26; g.strokeRect(8, 8, 496, 496);
  } else { // folk stripes
    const c = ['#c8553d', '#f0e2c4', '#2f6f73', '#e8a83c', '#f0e2c4', '#7a4a6a', '#d98b5a', '#f0e2c4']; for (let i = 0; i < 32; i++) { g.fillStyle = c[i % 8]; g.fillRect(i * 16, 0, 16.5, 512); if (i % 8 === 0 || i % 8 === 3) for (let j = 0; j < 22; j++) tri(g, i * 16 + 2, j * 24, i * 16 + 14, j * 24 + 12, i * 16 + 2, j * 24 + 24, '#f7ecd4'); }
  }
  g.globalAlpha = .12; for (let y = 0; y < 512; y += 4) { g.fillStyle = y % 8 ? '#000' : '#fff'; g.fillRect(0, y, 512, 1.5); }
  g.restore();
}

/** 8x8 cells: rows 0-1 cans/jars, 2-3 boxes, 4 milk/bottles, 5 book covers, 6 papers/posters, 7 parcels & misc */
function goods(g, S) {
  const c = S / 8, r = R(5), P = ['#d8432f', '#e8a02c', '#3f8f5a', '#3f77b8', '#8a4a9a', '#e46a8a', '#2f8f96', '#7a4a2a'];
  const T = (t, x, y, s, col, a = 'center') => { g.fillStyle = col; g.font = `bold ${s * c}px sans-serif`; g.textAlign = a; g.textBaseline = 'middle'; g.fillText(t, x * c, y * c); };
  for (let i = 0; i < 64; i++) {
    const row = i >> 3, k = i % 8; g.save(); g.translate(k * c, row * c); g.beginPath(); g.rect(0, 0, c, c); g.clip(); const a = P[k], b = P[(k + 3) % 8];
    if (row < 2) { g.fillStyle = a; g.fillRect(0, 0, c, c); g.fillStyle = '#fbf4e4'; g.fillRect(0, c * .28, c, c * .44); circ(g, c * .5, c * .5, c * .19, b); circ(g, c * .45, c * .44, c * .05, 'rgba(255,255,255,.6)'); T(['ТОМАТ', 'МЁД', 'ГОРОХ', 'РЫБА', 'СЛИВА', 'ЯГОДЫ', 'КРАБ', 'КОФЕ'][k], .5, .14, .15, '#fff'); g.fillStyle = b; g.fillRect(0, c * .82, c, c * .05); } else if (row < 4) { g.fillStyle = row === 2 ? a : '#f7efdc'; g.fillRect(0, 0, c, c); T(['РИС', 'ЧАЙ', 'СОЛЬ', 'МУКА', 'ГРЕЧА', 'ОВЁС', 'САХАР', 'КАКАО'][k], .5, .24, .24, row === 2 ? '#fff' : a); g.fillStyle = row === 2 ? '#fbf4e4' : a; g.beginPath(); g.ellipse(c * .5, c * .64, c * .34, c * .22, 0, 0, TAU); g.fill(); for (let q = 0; q < 6; q++) circ(g, c * r(.3, .7), c * r(.54, .74), c * .05, b); } else if (row === 4) { g.fillStyle = '#fbfaf4'; g.fillRect(0, 0, c, c); g.fillStyle = a; g.beginPath(); g.moveTo(0, c * .62); g.quadraticCurveTo(c * .5, c * .45, c, c * .7); g.lineTo(c, c); g.lineTo(0, c); g.fill(); T(['МОЛОКО', 'КЕФИР', 'СОК', 'МОРС', 'ЛИМОН', 'ВОДА', 'КВАС', 'СЛИВКИ'][k], .5, .3, .17, a); } else if (row === 5) { g.fillStyle = a; g.fillRect(0, 0, c, c); g.strokeStyle = '#f0d898'; g.lineWidth = 2; g.strokeRect(c * .1, c * .08, c * .8, c * .84); circ(g, c * .5, c * .58, c * .17, '#f0d898'); g.fillStyle = '#f0d898'; g.fillRect(c * .22, c * .2, c * .56, c * .06); g.fillRect(c * .3, c * .3, c * .4, c * .04); } else if (row === 6) { g.fillStyle = ['#fffdf4', '#fff6c8', '#e4f0fb', '#fbe4dc', '#fffdf4', '#e8f6dc', '#fffdf4', '#f6e6fb'][k]; g.fillRect(0, 0, c, c); if (k % 3 === 0) { T(['ОБЪЯВЛЕНИЕ', '', '', 'КОНЦЕРТ', '', '', 'ЯРМАРКА'][k] || '', .5, .13, .12, '#a83c2f'); } else { g.fillStyle = b; g.fillRect(c * .12, c * .1, c * .5, c * .08); } if (k % 2) { g.fillStyle = a; g.fillRect(c * .15, c * .55, c * .7, c * .35); circ(g, c * .5, c * .72, c * .1, '#fff'); } g.fillStyle = '#6a6a72'; for (let q = 0; q < (k % 2 ? 3 : 7); q++) g.fillRect(c * .12, c * (.27 + q * .09), c * r(.45, .76), c * .025); } else { const col = ['#c99a62', '#b8895a', '#d4a878', '#c4935c'][k % 4]; g.fillStyle = col; g.fillRect(0, 0, c, c); g.fillStyle = 'rgba(240,224,180,.75)'; g.fillRect(c * .42, 0, c * .16, c); if (k % 2) { g.fillStyle = '#fbf6ea'; g.fillRect(c * .08, c * .5, c * .4, c * .3); g.fillStyle = '#555'; for (let q = 0; q < 3; q++) g.fillRect(c * .12, c * (.56 + q * .07), c * .28, c * .025); } g.fillStyle = '#c23b2f'; if (k % 3 === 0) g.fillRect(c * .7, c * .1, c * .2, c * .16); }
    g.restore();
  }
}

function misc(g, S) {
  const f = S / 512; g.save(); g.scale(f, f); g.fillStyle = '#fff'; g.fillRect(0, 0, 512, 512); g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const [x, bg, ink, rom] of [[128, '#fbf5e6', '#3a2c20', 0], [384, '#f4e6c4', '#5a3a1c', 1]]) {
    g.fillStyle = bg; g.fillRect(x - 128, 0, 256, 256); circ(g, x, 128, 126, bg); g.strokeStyle = ink; g.lineWidth = 3; g.beginPath(); g.arc(x, 128, 112, 0, TAU); g.stroke();
    for (let i = 0; i < 60; i++) { const a = i * TAU / 60, l = i % 5 ? 5 : 12; g.lineWidth = i % 5 ? 2 : 5; g.beginPath(); g.moveTo(x + sin(a) * 110, 128 - cos(a) * 110); g.lineTo(x + sin(a) * (110 - l), 128 - cos(a) * (110 - l)); g.stroke(); }
    g.fillStyle = ink; g.font = `bold ${rom ? 24 : 30}px Georgia,serif`; for (let i = 1; i <= 12; i++) { const a = i * TAU / 12; g.fillText(rom ? ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'][i - 1] : String(i), x + sin(a) * 82, 130 - cos(a) * 82); }
  }
  g.save(); g.translate(0, 256); g.beginPath(); g.rect(0, 0, 512, 128); g.clip(); g.fillStyle = '#5a9ec4'; g.fillRect(0, 0, 512, 128); // globe map
  const lands = [[70, 30, 46, 22], [100, 48, 26, 18], [135, 86, 22, 30], [128, 70, 14, 12], [260, 34, 34, 14], [270, 72, 34, 26], [282, 94, 16, 18], [350, 30, 76, 20], [372, 50, 44, 16], [340, 54, 16, 12], [440, 92, 26, 14], [400, 66, 12, 10], [180, 16, 20, 10], [256, 124, 256, 9]]; lands.forEach(([x, y, a, b], i) => { g.fillStyle = i === 13 ? '#f4f6f4' : ['#8fae5a', '#c9b060', '#a8b85c', '#d0a060'][i % 4]; g.beginPath(); for (let k = 0; k < 14; k++) { const t = k * TAU / 14, q = .75 + .35 * tab[(i * 17 + k) % 999]; g.lineTo(x + cos(t) * a * q, y + sin(t) * b * q); } g.fill(); }); g.strokeStyle = 'rgba(255,255,255,.25)'; g.lineWidth = 1; for (let i = 0; i < 12; i++) { g.beginPath(); g.moveTo(i * 43, 0); g.lineTo(i * 43, 128); g.stroke(); } g.restore();
  for (let i = 0; i < 64; i++) { g.fillStyle = (i + (i >> 3)) % 2 ? '#7a4a28' : '#efd8a8'; g.fillRect((i % 8) * 16, 384 + (i >> 3) * 16, 16, 16); }
  g.fillStyle = '#1c1c20'; g.fillRect(128, 384, 256, 64); for (let i = 0; i < 14; i++) { g.fillStyle = '#fbf8f0'; g.fillRect(129 + i * 18.3, 386, 17, 60); } for (let i = 0; i < 14; i++) if (![2, 6, 9, 13].includes(i)) { g.fillStyle = '#17171a'; g.fillRect(141 + i * 18.3, 386, 11, 36); }
  g.fillStyle = '#fff'; g.fillRect(128, 448, 64, 64); g.strokeStyle = '#333'; g.lineWidth = 3; g.beginPath(); g.arc(160, 480, 26, 0, TAU); g.stroke(); g.beginPath(); g.moveTo(160, 480); g.lineTo(176, 462); g.strokeStyle = '#c33'; g.stroke();
  g.fillStyle = '#fffdf6'; g.fillRect(192, 448, 64, 64); g.fillStyle = '#7a7a86'; for (let i = 0; i < 9; i++) g.fillRect(198, 454 + i * 6, 30 + (i * 13) % 22, 2);
  g.fillStyle = '#e8dcb8'; g.fillRect(256, 448, 128, 64); circ(g, 300, 480, 20, '#9abf7a'); circ(g, 345, 472, 14, '#d8b070'); g.strokeStyle = '#a8553f'; g.setLineDash([5, 4]); g.beginPath(); g.moveTo(266, 500); g.quadraticCurveTo(310, 450, 372, 490); g.stroke(); g.setLineDash([]);
  g.fillStyle = '#fbfbf8'; g.fillRect(384, 384, 64, 128); g.fillStyle = '#222'; [['Ш Б', 24], ['М Н К', 18], ['Ы М Б Ш', 13], ['Б Ы Н К М', 10], ['И Н Ш М К', 7], ['Н Ш Ы И К Б', 5]].forEach(([t, s], i) => { g.font = `bold ${s}px sans-serif`; g.fillText(t, 416, 404 + [0, 26, 48, 66, 82, 96][i]); });
  g.fillStyle = '#fff'; g.fillRect(448, 384, 64, 64); g.fillStyle = '#d23b3b'; g.fillRect(472, 392, 16, 48); g.fillRect(456, 408, 48, 16);
  g.fillStyle = '#fff'; g.fillRect(448, 448, 64, 64); for (let i = 0; i < 16; i++) { g.fillStyle = ['#8a9ab0', '#c9d2dc', '#dfe5ea'][i % 3]; g.fillRect(450 + (i % 4) * 15, 450 + (i >> 2) * 15, 13, 13); }
  g.restore();
}
function board(g, S) {
  const f = S / 512; g.save(); g.scale(f, f); g.fillStyle = '#2f5a48'; g.fillRect(0, 0, 512, 512); g.globalAlpha = .07; for (let i = 0; i < 60; i++) { g.fillStyle = '#fff'; g.beginPath(); g.ellipse((i * 97) % 512, (i * 61) % 512, 70, 14, .3, 0, TAU); g.fill(); } g.globalAlpha = .92; g.fillStyle = g.strokeStyle = '#f4f2e6'; g.lineWidth = 2.5; g.textBaseline = 'middle';
  const t = (s, x, y, z, c = '#f4f2e6') => { g.fillStyle = c; g.font = `${z}px "Comic Sans MS","Segoe Print",cursive`; g.fillText(s, x, y); };
  t('Классная работа', 150, 30, 26); t('7 × 8 = 56', 34, 84, 32); t('24 : 6 = 4', 34, 130, 32); t('15 + 27 = 42', 34, 176, 32, '#f6dc8a'); t('a² + b² = c²', 268, 212, 28, '#a8dcf0'); g.beginPath(); g.moveTo(290, 180); g.lineTo(290, 78); g.lineTo(420, 180); g.closePath(); g.stroke(); t('a', 272, 132, 22); t('b', 348, 194, 22); t('c', 364, 118, 22);
  t('Мой город', 176, 290, 30, '#f6dc8a'); t('Мама мыла раму.', 34, 346, 28); t('Река течёт к морю.', 34, 390, 28); t('А а  Б б  В в  Г г', 34, 440, 30, '#a8dcf0'); g.strokeStyle = '#f0b0a0'; g.strokeRect(366, 356, 84, 66); g.beginPath(); g.moveTo(356, 358); g.lineTo(408, 312); g.lineTo(460, 358); g.stroke(); g.strokeRect(396, 384, 22, 38); g.restore();
}

/** Builds the array texture. size 512 (256 on low quality). ~150–250 ms once. */
export function buildTextures(size = 512, anisotropy = 4) {
  const S = size, N = NAMES.length, data = new Uint8Array(S * S * 4 * N), o = [0, 0, 0, 0];
  const cv = document.createElement('canvas'); cv.width = cv.height = S; const g = cv.getContext('2d', { willReadFrequently: true });
  NAMES.forEach((name, l) => {
    const base = l * S * S * 4;
    if (name === 'plain') { data.fill(255, base, base + S * S * 4); return; }
    if (DETAIL[name]) { // computed at 256 and tiled up: the detail is finer than a texel anyway for repeating layers
      const f = DETAIL[name], q = name === 'wood' || name === 'marble' || name === 'straw' ? S : S / 2;
      for (let y = 0; y < q; y++) for (let x = 0; x < q; x++) { f(x / q, y / q, o); const i = base + (y * S + x) * 4; data[i] = o[0] * 255; data[i + 1] = o[1] * 255; data[i + 2] = o[2] * 255; data[i + 3] = max(0, min(1, o[3])) * 255; }
      if (q < S) { for (let y = 0; y < q; y++) { const r = base + y * S * 4; data.copyWithin(r + q * 4, r, r + q * 4); } data.copyWithin(base + q * S * 4, base, base + q * S * 4); }
      return;
    }
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.clearRect(0, 0, S, S);
    if (name.startsWith('rug')) rug(g, S, +name[3]); else if (name === 'pic0') paintings(g, S, 0); else if (name === 'pic1') paintings(g, S, 6); else if (name === 'goods') goods(g, S); else if (name === 'misc') misc(g, S); else board(g, S);
    const im = g.getImageData(0, 0, S, S).data;
    for (let y = 0; y < S; y++) data.set(im.subarray((S - 1 - y) * S * 4, (S - y) * S * 4), base + y * S * 4);
    for (let i = base + 3; i < base + S * S * 4; i += 4) data[i] = 128;
  });
  const t = new THREE.DataArrayTexture(data, S, S, N);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = anisotropy; t.needsUpdate = true;
  return t;
}
