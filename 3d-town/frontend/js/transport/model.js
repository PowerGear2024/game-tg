/**
 * The tram: a low-floor car of three sections, a cab at both ends, doors on both sides. Own design, everything by code. Owner: TRANSPORT.
 * Section space: x to the left, y up from the rails, z along the track; the cab section has its nose at +z, its coupling at -2.4.
 * Every vertex says to what it belongs (aP.x) so that one draw call shows open doors, lamps and the cutaway of the car the player rides in:
 */
import * as THREE from 'three';
import { G, weatherize } from '../lib/shared.js';

export const PART = { body: 0, roof: 1, left: 2, right: 3, front: 4, door: 5, head: 6, tail: 7, inner: 8, pane: 9, cabin: 10, leaf: 11 };
export const FLOOR = 0.36;
const P = PART, DARK = '#2b2f35', GREY = '#8f959b';
/** Three dresses of one body: street tram, Kharkiv emerald-green low-floor trolleybus (boxy bus silhouette, rubber tires, mirrors, twin poles), and metro train (flat face, no collector). */
const DRESS = { tram: ['#b8342a', '#f0e4cb', '#e6e1d4', '#6d7276', '#2f5f9e', '#f2b21c', false, false], trolley: ['#1f7a44', '#f4f6f7', '#e6e1d4', '#6d7276', '#2f5f9e', '#f2b21c', false, true], metro: ['#2a6a9c', '#dfe6ea', '#e9e4d6', '#7b6a5c', '#8c4a34', '#c3c8cc', true, false] };
let [RED, CREAM, INNER, LINO, SEAT, YELLOW, METRO, TROLLEY] = DRESS.tram;
export function dress(name, make) { [RED, CREAM, INNER, LINO, SEAT, YELLOW, METRO, TROLLEY] = DRESS[name] || DRESS.tram; try { return make(); } finally { [RED, CREAM, INNER, LINO, SEAT, YELLOW, METRO, TROLLEY] = DRESS.tram; } }
const SIDE = [[0.24, 1.15], [0.42, 1.2], [1.05, 1.2], [2.15, 1.175], [2.44, 1.1]], ROOF = [[2.44, 1.1], [2.6, 0.93], [2.7, 0.62], [2.75, 0]];
const _c = new THREE.Color();

class Bag {
  constructor() { this.p = []; this.n = []; this.c = []; this.a = []; }
  v(p, n, col, part, arg = 0) { _c.set(col); this.p.push(p[0], p[1], p[2]); this.n.push(n[0], n[1], n[2]); this.c.push(_c.r, _c.g, _c.b); this.a.push(part, arg); }
  /** a b c d against the clock seen from outside; normals: one for all or one per corner */
  quad(a, b, c, d, col, part = 0, arg = 0, n = null) {
    if (!n) { const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [d[0] - a[0], d[1] - a[1], d[2] - a[2]], q = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...q) || 1; n = q.map((e) => e / l); }
    const N = Array.isArray(n[0]) ? n : [n, n, n, n], C = Array.isArray(col) ? col : [col, col, col, col], V = [a, b, c, d];
    for (const i of [0, 1, 2, 0, 2, 3]) this.v(V[i], N[i], C[i], part, arg);
  }
  box(x0, x1, y0, y1, z0, z1, col, part = 0, arg = 0, skip = '') {
    const f = (k, ...q) => { if (!skip.includes(k)) this.quad(...q, col, part, arg); };
    f('r', [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]); f('l', [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
    f('t', [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]); f('b', [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
    f('f', [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]); f('k', [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
  }
  rod(a, b, r, col, part = 0, sides = 6) {
    const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize(), u = new THREE.Vector3(Math.abs(d.y) > 0.9 ? 1 : 0, Math.abs(d.y) > 0.9 ? 0 : 1, 0).cross(d).normalize(), w = d.clone().cross(u);
    const at = (o, i) => { const t = (i / sides) * Math.PI * 2, n = [u.x * Math.cos(t) + w.x * Math.sin(t), u.y * Math.cos(t) + w.y * Math.sin(t), u.z * Math.cos(t) + w.z * Math.sin(t)]; return [[o[0] + n[0] * r, o[1] + n[1] * r, o[2] + n[2] * r], n]; };
    for (let i = 0; i < sides; i++) { const [p0, n0] = at(a, i), [p1, n1] = at(a, i + 1), [q0] = at(b, i), [q1] = at(b, i + 1); this.quad(p0, p1, q1, q0, col, part, 0, [n0, n1, n1, n0]); }
  }
  disc(o, n, r, col, part, k = 12) {
    const N = new THREE.Vector3(...n).normalize(), u = new THREE.Vector3(0, 1, 0).cross(N).normalize(), w = N.clone().cross(u), at = (i) => { const t = (i / k) * Math.PI * 2; return [o[0] + (u.x * Math.cos(t) + w.x * Math.sin(t)) * r, o[1] + (u.y * Math.cos(t) + w.y * Math.sin(t)) * r, o[2] + (u.z * Math.cos(t) + w.z * Math.sin(t)) * r]; };
    for (let i = 0; i < k; i++) for (const q of [o, at(i), at(i + 1)]) this.v(q, [N.x, N.y, N.z], col, part);
  }
  wheel(x, z) { const s = Math.sign(x); this.disc([x + s * 0.07, 0.31, z], [s, 0, 0], 0.31, '#4a4e54', 0, 14); this.disc([x + s * 0.08, 0.31, z], [s, 0, 0], 0.12, '#7b8087', 0, 8); }
  /** Rubber wheel of the trolleybus in its dark arch, on the outside of the body. */
  tyre(x, z) { const s = Math.sign(x); for (const [o, y, r, c, k] of [[0, 0.5, 0.52, '#1b1d20', 20], [0.012, 0.44, 0.44, '#33363b', 20], [0.024, 0.44, 0.24, '#b9bdc1', 16], [0.036, 0.44, 0.09, '#5b6066', 8]]) this.disc([x + s * o, y, z], [s, 0, 0], r, c, 0, k); }
  busWheel(x, z) { const s = Math.sign(x), r = 0.45, w = 0.24, xIn = x - s * w * 0.5, xOut = x + s * w * 0.5; this.rod([xIn, r, z], [xOut, r, z], r, '#1d2024', 0, 16); this.disc([xOut + s * 0.004, r, z], [s, 0, 0], r * 0.98, '#202429', 0, 16); this.disc([xOut + s * 0.009, r, z], [s, 0, 0], r * 0.56, '#cfd6dc', 0, 14); this.disc([xOut + s * 0.013, r, z], [s, 0, 0], r * 0.22, '#5e656d', 0, 10); this.box(Math.min(xIn - s * 0.02, xOut + s * 0.03), Math.max(xIn - s * 0.02, xOut + s * 0.03), r + 0.36, r + 0.47, z - 0.52, z + 0.52, '#22262b', 0); }
  geometry() {
    const g = new THREE.BufferGeometry(), set = (k, a, n) => g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(a), n));
    set('position', this.p, 3); set('normal', this.n, 3); set('color', this.c, 3); set('aP', this.a, 2); g.computeBoundingSphere(); return g;
  }
}

/** One wall of a section between z0 and z1; s = +1 left, -1 right. holes = doors (middle), win = windows [from, to]. */
function wall(B, W, s, z0, z1, door, win, low) {
  const up = s > 0 ? P.left : P.right, X = (x) => x * s;
  const strip = (i, za, zb, col, part) => { // one band of the outside, normals follow the curve of the side
    const [y0, x0] = SIDE[i], [y1, x1] = SIDE[i + 1], n = (k) => { const a = SIDE[Math.max(0, k - 1)], b = SIDE[Math.min(SIDE.length - 1, k + 1)], ny = a[1] - b[1], nx = b[0] - a[0], l = Math.hypot(nx, ny); return [(s * nx) / l, ny / l, 0]; };
    const a = [X(x0), y0, s > 0 ? zb : za], b = [X(x0), y0, s > 0 ? za : zb], c = [X(x1), y1, b[2]], d = [X(x1), y1, a[2]]; B.quad(a, b, c, d, col, part, 0, [n(i), n(i), n(i + 1), n(i + 1)]);
  };
  const inside = (y0, y1, za, zb, col, part, x = 1.11) => { const a = s > 0 ? za : zb, b = s > 0 ? zb : za; B.quad([X(x), y0, a], [X(x), y0, b], [X(x), y1, b], [X(x), y1, a], col, part, 1); };
  const parts = door === null ? [[z0, z1]] : [[z0, door - 0.62], [door + 0.62, z1]];
  for (const [a, b] of parts) {
    strip(0, a, b, DARK, 0); strip(1, a, b, RED, 0);
    if (low) { strip(2, a, b, '#39434f', P.pane); continue; }
    inside(FLOOR, 1.05, a, b, INNER, P.inner); B.quad([X(1.11), 1.05, s > 0 ? b : a], [X(1.2), 1.05, s > 0 ? b : a], [X(1.2), 1.05, s > 0 ? a : b], [X(1.11), 1.05, s > 0 ? a : b], CREAM, 0);
    let from = a; const post = (p, q) => { if (q - p < 0.02) return; strip(2, p, q, CREAM, up); inside(1.05, 2.15, p, q, INNER, up); for (const z of [p, q]) { const f = z === q ? 1 : -1, l = [X(1.11), 1.05, z], r = [X(1.19), 1.05, z], R = [X(1.17), 2.15, z], L = [X(1.11), 2.15, z]; B.quad(...(f * s > 0 ? [l, r, R, L] : [r, l, L, R]), '#4a4d50', up); } };
    for (const [p, q] of win.filter((w) => w[0] >= a - 1e-6 && w[1] <= b + 1e-6)) {
      post(from, p); from = q; const A = s > 0 ? q : p, C = s > 0 ? p : q;
      W.quad([X(1.175), 1.05, A], [X(1.175), 1.05, C], [X(1.155), 2.15, C], [X(1.155), 2.15, A], '#9fb4c0', up); // the upper fifth opens: a line in the glass
      B.box(Math.min(X(1.15), X(1.19)), Math.max(X(1.15), X(1.19)), 1.83, 1.86, p, q, '#3c4045', up);
    }
    post(from, b);
  }
  strip(3, z0, z1, CREAM, low ? 0 : up); if (low) { if (door !== null) { strip(0, door - 0.62, door + 0.62, DARK, 0); strip(1, door - 0.62, door + 0.62, '#9c2c24', 0); strip(2, door - 0.62, door + 0.62, '#39434f', P.pane); } return; }
  inside(2.15, 2.5, z0, z1, INNER, up); B.quad(...(s > 0 ? [[X(1.19), 2.15, z0], [X(1.11), 2.15, z0], [X(1.11), 2.15, z1], [X(1.19), 2.15, z1]].reverse() : [[X(1.19), 2.15, z0], [X(1.11), 2.15, z0], [X(1.11), 2.15, z1], [X(1.19), 2.15, z1]]), '#4a4d50', up);
  if (door === null) return;
  for (const e of [-1, 1]) { // two leaves that slide apart
    const a = door + (e < 0 ? -0.6 : 0.005), b = door + (e < 0 ? -0.005 : 0.6), x0 = X(1.155), x1 = X(1.195), lo = Math.min(x0, x1), hi = Math.max(x0, x1);
    B.box(lo, hi, 0.3, 0.82, a, b, RED, P.door, e); B.box(lo, hi, 2.02, 2.15, a, b, RED, P.leaf, e); B.box(lo, hi, 0.82, 2.02, a, a + 0.07, RED, P.leaf, e, 'tb'); B.box(lo, hi, 0.82, 2.02, b - 0.07, b, RED, P.leaf, e, 'tb');
    const A = s > 0 ? b : a, C = s > 0 ? a : b; W.quad([X(1.18), 0.82, A], [X(1.18), 0.82, C], [X(1.18), 2.02, C], [X(1.18), 2.02, A], '#9fb4c0', P.leaf, e);
    const h = e < 0 ? b - 0.1 : a + 0.1; B.rod([X(1.13), 0.95, h], [X(1.13), 1.55, h], 0.014, YELLOW, P.leaf, 5); for (let i = this_last(B, 30); i < B.a.length; i += 2) B.a[i + 1] = e;
  }
  const S = s > 0 ? [[X(1.19), 0.32, door + 0.62], [X(1.19), 0.32, door - 0.62], [X(1.0), FLOOR + 0.002, door - 0.62], [X(1.0), FLOOR + 0.002, door + 0.62]] : [[X(1.19), 0.32, door - 0.62], [X(1.19), 0.32, door + 0.62], [X(1.0), FLOOR + 0.002, door + 0.62], [X(1.0), FLOOR + 0.002, door - 0.62]];
  B.quad(...S, YELLOW, 0); const lo = Math.min(X(1.0), X(1.18)), hi = Math.max(X(1.0), X(1.18)); B.box(lo, hi, 0.24, 0.32, door - 0.62, door + 0.62, DARK, 0, 0, 't');
}
const this_last = (B, verts) => B.a.length - verts * 2;

function roof(B, z0, z1, low, col = '#d9d2c2', k = 1) {
  const pts = low ? [[2.44, 1.1], [2.7, 0.62]] : ROOF, L = [...pts.map(([y, x]) => [x, y]), ...pts.slice(0, low ? 2 : -1).reverse().map(([y, x]) => [-x, y])];
  const n = L.map((_, i) => { const a = L[Math.max(0, i - 1)], b = L[Math.min(L.length - 1, i + 1)], x = b[1] - a[1], y = a[0] - b[0], l = Math.hypot(x, y); return [-x / l * -1, y / l, 0]; });
  n[0] = [0.8, 0.6, 0]; n[n.length - 1] = [-0.8, 0.6, 0]; if (k !== 1) for (const q of L) { q[0] *= k; q[1] -= 0.05; }
  for (let i = 0; i + 1 < L.length; i++) B.quad([L[i][0], L[i][1], z1], [L[i][0], L[i][1], z0], [L[i + 1][0], L[i + 1][1], z0], [L[i + 1][0], L[i + 1][1], z1], col, low ? 0 : P.roof, 0, [n[i], n[i], n[i + 1], n[i + 1]]);
}
/** The open end of a roof towards the coupling. */
function shut(B, z, d, low) {
  const pts = [...ROOF.map(([y, x]) => [x, y]), ...ROOF.slice(0, -1).reverse().map(([y, x]) => [-x, y])];
  for (let i = 0; i + 1 < pts.length; i++) { const t = d > 0 ? [[0, 2.44], pts[i], pts[i + 1]] : [[0, 2.44], pts[i + 1], pts[i]]; for (const q of t) B.v([q[0], q[1], z], [0, 0, d], '#b9b2a2', low ? 0 : P.roof); }
}
function seat(B, x, z, back) { // back = -1: the passenger looks along +z
  const w = 0.215, k = (d) => z + d * -back, b0 = Math.min(k(-0.24), k(-0.18)), b1 = Math.max(k(-0.24), k(-0.18)), s0 = Math.min(k(-0.2), k(0.2)), s1 = Math.max(k(-0.2), k(0.2));
  B.box(x - w, x + w, 0.76, 0.83, s0, s1, SEAT, P.inner); B.box(x - w, x + w, 0.83, 1.28, b0, b1, SEAT, P.inner); B.box(x - w, x + w, 1.28, 1.33, b0, b1, YELLOW, P.inner); B.box(x - 0.13, x + 0.13, FLOOR, 0.76, z - 0.09, z + 0.09, GREY, P.inner, 0, 'tb');
}
function pole(B, x, z) { B.rod([x, FLOOR, z], [x, 1.35, z], 0.019, YELLOW, P.inner); B.rod([x, 1.35, z], [x, 2.5, z], 0.019, YELLOW, P.roof); }
/** Floor, ceiling with its lamps, rails for the hands. */
function room(B, z0, z1) {
  B.box(-1.12, 1.12, 0.28, FLOOR, z0, z1, LINO, P.inner); B.quad([1.11, 2.5, z0], [1.11, 2.5, z1], [-1.11, 2.5, z1], [-1.11, 2.5, z0], '#f4f1e8', P.roof, 1);
  for (const x of [-0.55, 0.55]) { B.box(x - 0.06, x + 0.06, 2.47, 2.49, z0 + 0.15, z1 - 0.15, '#fffbe8', P.roof, 1, 't'); B.rod([x, 2.02, z0 + 0.05], [x, 2.02, z1 - 0.05], 0.017, YELLOW, P.roof, 5); }
}

const NOSE = 1.05, seg = (low) => (low ? 4 : 12);
/** Point of the nose: a = 0 (left) .. 1 (right) round the front, at height y; flat = how far forward at this height. */
const nose = (a, y, half, front) => { const t = a * Math.PI, c = Math.cos(t), s = Math.sin(t); if (TROLLEY) return [Math.sign(c) * half * Math.abs(c) ** 0.22, y, NOSE + (front - NOSE) * s ** 0.12]; return METRO ? [Math.sign(c) * half * Math.abs(c) ** 0.32, y, NOSE + (Math.min(front, 2.5) - NOSE) * s ** 0.16] : [Math.sign(c) * half * Math.sqrt(Math.abs(c)), y, NOSE + (front - NOSE) * s ** 0.72]; };
const FLAT = [[0.24, 1.15, 2.46], [0.42, 1.2, 2.5], [1.02, 1.2, 2.5], [1.12, 1.2, 2.5], [2.1, 1.177, 2.46], [2.44, 1.1, 2.4], [2.6, 0.93, 2.32], [2.7, 0.62, 2.2], [2.75, 0.02, 2.0]];
const BUSFACE = [[0.26, 1.18, 2.46], [0.48, 1.22, 2.5], [1.0, 1.22, 2.5], [1.12, 1.22, 2.49], [2.18, 1.19, 2.44], [2.5, 1.13, 2.38], [2.66, 0.98, 2.28], [2.73, 0.66, 2.16], [2.76, 0.02, 2.02]];
const LEVELS = [[0.24, 1.15, 2.42], [0.42, 1.2, 2.56], [1.02, 1.2, 2.6], [1.12, 1.2, 2.58], [2.1, 1.177, 2.24], [2.44, 1.1, 2.06], [2.6, 0.93, 1.86], [2.7, 0.62, 1.6], [2.75, 0.02, 1.1]];
function front(B, W, low) {
  const roofCol = TROLLEY ? '#eef1f3' : '#d9d2c2';
  const col = [DARK, RED, CREAM, 'glass', CREAM, roofCol, roofCol, roofCol], n = seg(low), Q = TROLLEY ? BUSFACE : METRO ? FLAT : LEVELS, L = low ? [Q[0], Q[2], Q[4], Q[5], Q[7]] : Q, C = low ? [RED, '#39434f', CREAM, roofCol] : col;
  const grid = L.map(([y, h, f]) => Array.from({ length: n + 1 }, (_, i) => nose(i / n, y, h, f)));
  const N = grid.map((row, j) => row.map((_, i) => { const a = row[Math.max(0, i - 1)], b = row[Math.min(n, i + 1)], d = grid[Math.max(0, j - 1)][i], u = grid[Math.min(L.length - 1, j + 1)][i], t = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [u[0] - d[0], u[1] - d[1], u[2] - d[2]], q = [w[1] * t[2] - w[2] * t[1], w[2] * t[0] - w[0] * t[2], w[0] * t[1] - w[1] * t[0]], l = Math.hypot(...q) || 1; return q.map((v) => v / l); }));
  for (let j = 0; j + 1 < L.length; j++) for (let i = 0; i < n; i++) {
    const V = [grid[j][i + 1], grid[j][i], grid[j + 1][i], grid[j + 1][i + 1]], M = [N[j][i + 1], N[j][i], N[j + 1][i], N[j + 1][i + 1]], lv = L[j][0], part = low ? (C[j] === '#39434f' ? P.pane : 0) : lv >= 2.44 ? P.roof : lv >= 1.1 ? P.front : 0;
    if (C[j] === 'glass') { if (i === 0 || i === n - 1) B.quad(...V, TROLLEY ? '#24282e' : CREAM, part, 0, M); else W.quad(...V, '#6f8490', part, 0, M); } else B.quad(...V, C[j], part, 0, M);
  }
  if (TROLLEY) {
    B.box(-1.16, 1.16, 0.24, 0.48, 2.44, 2.55, '#22262b', 0); // rubber bus bumper
    if (low) {
      for (const s of [-1, 1]) { B.box(s > 0 ? 0.68 : -1.04, s > 0 ? 1.04 : -0.68, 0.56, 0.72, 2.49, 2.53, '#fff6dd', P.head); B.box(s > 0 ? 0.76 : -1.04, s > 0 ? 1.04 : -0.76, 0.76, 0.9, 2.49, 2.53, '#c41f1a', P.tail); }
      return;
    }
    B.box(-0.56, 0.56, 0.56, 0.84, 2.48, 2.52, '#1f2328', 0); // front service grille
    B.box(-0.14, 0.14, 0.68, 0.74, 2.52, 2.538, '#e3e8ec', 0); // front emblem
    for (const s of [-1, 1]) {
      const x0 = s > 0 ? 0.66 : -1.04, x1 = s > 0 ? 1.04 : -0.66;
      B.box(x0 - 0.02, x1 + 0.02, 0.54, 0.74, 2.48, 2.515, '#1d2126', 0);
      B.box(x0, x1, 0.57, 0.71, 2.51, 2.53, '#fff6dd', P.head); // rectangular LED bus headlight
      B.box(s > 0 ? 0.98 : -1.1, s > 0 ? 1.1 : -0.98, 0.57, 0.71, 2.49, 2.525, '#f2a424', 0); // amber turn indicator
      B.box(s > 0 ? 0.76 : -1.04, s > 0 ? 1.04 : -0.76, 0.78, 0.9, 2.49, 2.525, '#c41f1a', P.tail); // rear tail light
      // external bus side mirrors on stalks
      B.rod([s * 1.18, 2.12, 2.34], [s * 1.44, 2.04, 2.44], 0.018, '#1e2227', P.front, 5);
      B.box(s > 0 ? 1.38 : -1.5, s > 0 ? 1.5 : -1.38, 1.62, 2.06, 2.38, 2.5, '#1e2227', P.front);
    }
    B.rod([-0.14, 1.16, 2.51], [-0.58, 1.62, 2.49], 0.012, '#1d2024', P.front, 4);
    B.rod([0.14, 1.16, 2.51], [0.58, 1.62, 2.49], 0.012, '#1d2024', P.front, 4);
    return;
  }
  const on = (a, y, h, f, out) => { const p = nose(a, y, h, f), q = nose(a + 0.01, y, h, f), r = nose(a - 0.01, y, h, f), nx = -(q[2] - r[2]), nz = q[0] - r[0], l = Math.hypot(nx, nz) || 1, s = nz < 0 ? -1 : 1; const k = [(nx / l) * s, 0, (nz / l) * s]; return [[p[0] + k[0] * out, y, p[2] + k[2] * out], k]; };
  if (low) { for (const a of [0.34, 0.66]) { const [p, k] = on(a, 0.74, 1.2, 2.5, 0.03); B.disc(p, k, 0.13, '#fff6dd', P.head, 6); p[0] *= 1.35; p[2] -= 0.1; B.disc(p, k, 0.08, '#c41f1a', P.tail, 5); } return; }
  for (const a of [0.415, 0.585]) { const [p, k] = on(a, 0.74, 1.2, 2.585, 0.012); B.disc(p, k, 0.15, '#31353a', 0, 14); p[0] += k[0] * 0.008; p[2] += k[2] * 0.008; B.disc(p, k, 0.115, '#fff6dd', P.head, 14); }
  for (const a of [0.3, 0.7]) { const [p, k] = on(a, 0.74, 1.2, 2.585, 0.012); B.disc(p, k, 0.075, '#c41f1a', P.tail, 10); }
  if (METRO) { B.box(-0.2, 0.2, -0.1, 0.16, 1.9, 2.98, '#2c3036', 0); B.box(-0.34, 0.34, 0.5, 2.06, 2.49, 2.525, CREAM, P.front, 0, 'k'); return; } // coupling; the door in the face
  B.box(-0.42, 0.42, 0.3, 0.46, 2.45, 2.72, '#3a3e44', 0); // coupling behind a cover
  B.rod([0.16, 1.14, 2.62], [0.62, 1.72, 2.42], 0.012, '#1d2024', P.front, 4);
}

/** geometries: near solid + glass, far solid. */
export function cab() {
  const B = new Bag(), W = new Bag(), F = new Bag();
  for (const s of [-1, 1]) { wall(B, W, s, -2.1, NOSE, -0.15, [[-2.02, -0.85], [0.55, 0.98]], false); wall(F, null, s, -2.1, NOSE, -0.15, [], true); }
  for (const [b, l] of [[B, false], [F, true]]) { roof(b, -2.1, NOSE, l); front(b, W, l); }
  room(B, -2.1, NOSE); B.box(-1.0, 1.0, 0.28, FLOOR, NOSE, 2.1, '#4a4e52', P.inner); B.quad([1.05, 2.44, NOSE], [0.8, 2.44, 2.0], [-0.8, 2.44, 2.0], [-1.05, 2.44, NOSE], '#cfc8b8', P.roof, 1);
  for (const [b, l] of [[B, 0], [F, 1]]) { b.box(-0.85, 0.85, 0.13, 0.28, -1.9, 1.9, '#22252a', 0); if (!METRO) b.box(-0.58, 0.58, 2.7, 2.93, -1.75, -0.45, TROLLEY ? '#e6ebee' : '#c9c3b4', l ? 0 : P.roof, 0, 'b'); }
  if (METRO) under(B, [-1.3, 0.7]); else if (TROLLEY) { for (const x of [-1.14, 1.14]) { B.busWheel(x, 0.55); F.busWheel(x, 0.55); } } else for (const x of [-0.76, 0.76]) for (const z of [-1.2, 0.3]) B.wheel(x, z);
  for (const z of [-1.85, -1.2]) { seat(B, -0.82, z, -1); seat(B, 0.82, z, 1); }
  pole(B, -0.56, -0.82); pole(B, 0.56, -0.82); pole(B, -0.56, 0.52); pole(B, 0.56, 0.52);
  // the driver's place behind a half-high partition
  B.box(-1.1, 0.25, FLOOR, 1.15, 0.94, 0.99, '#b9b4a6', P.cabin); B.box(0.25, 1.1, FLOOR, 1.15, 0.94, 0.99, '#a8a395', P.cabin); W.quad([-1.1, 1.15, 0.965], [1.1, 1.15, 0.965], [1.1, 2.2, 0.965], [-1.1, 2.2, 0.965], '#9fb4c0', P.front);
  B.box(-0.92, 0.92, FLOOR, 0.98, 2.0, 2.25, '#3b4046', P.cabin); B.box(-0.8, 0.8, 0.98, 1.06, 1.9, 2.25, '#2c3036', P.cabin); B.quad([-0.5, 1.062, 2.02], [0.5, 1.062, 2.02], [0.5, 1.09, 2.2], [-0.5, 1.09, 2.2], '#9ff0c0', P.inner, 1);
  B.rod([0.45, 1.05, 1.98], [0.45, 1.2, 1.95], 0.02, '#15171a', P.cabin); B.box(-0.24, 0.24, 0.76, 0.83, 1.3, 1.7, '#24282e', P.cabin); B.box(-0.22, 0.22, 0.83, 1.4, 1.24, 1.3, '#24282e', P.cabin); B.box(-0.1, 0.1, FLOOR, 0.76, 1.42, 1.58, GREY, P.cabin);
  portal(B, -2.1, -1); shut(B, -2.1, -1, false); shut(F, -2.1, -1, true);
  return { near: B.geometry(), glass: W.geometry(), far: F.geometry() };
}
/** Running gear of the metro cars, below the edge of the platform. */
function under(B, Z) { for (const z of Z) for (const x of [-0.76, 0.76]) { const s = Math.sign(x); B.disc([x + s * 0.07, -0.32, z], [s, 0, 0], 0.42, '#4a4e54', 0, 14); B.disc([x + s * 0.09, -0.32, z], [s, 0, 0], 0.15, '#8b9096', 0, 8); } for (const s of [-1, 1]) B.box(s * 0.98 - 0.05, s * 0.98 + 0.05, -0.38, -0.12, Z[0] - 0.55, Z[1] + 0.55, '#2b2f35', 0); B.box(-0.7, 0.7, -0.3, 0.13, Z[0] - 0.4, Z[1] + 0.4, '#1c1f23', 0); }
/** End of a section at the coupling: a frame to walk through. */
function portal(B, z, d) {
  for (const s of [-1, 1]) { const a = Math.min(s * 0.78, s * 1.11), b = Math.max(s * 0.78, s * 1.11); B.box(a, b, FLOOR, 1.05, z, z + 0.04, INNER, P.inner); B.box(a, b, 1.05, 2.5, z, z + 0.04, INNER, s > 0 ? P.left : P.right); }
  B.box(-0.78, 0.78, 2.15, 2.5, z, z + 0.04, INNER, P.roof);
}
export function middle() {
  const B = new Bag(), W = new Bag(), F = new Bag(), Z = 1.8;
  for (const s of [-1, 1]) { wall(B, W, s, -Z, Z, 0, [[-1.72, -0.7], [0.7, 1.72]], false); wall(F, null, s, -Z, Z, 0, [], true); }
  roof(B, -Z, Z, false); roof(F, -Z, Z, true); room(B, -Z, Z); portal(B, -Z); portal(B, Z - 0.04); for (const [b, l] of [[B, false], [F, true]]) { shut(b, -Z, -1, l); shut(b, Z, 1, l); }
  for (const z of [-1.55, -0.95, 0.95, 1.55]) { seat(B, -0.82, z, -1); seat(B, 0.82, z, 1); }
  for (const x of [-0.56, 0.56]) for (const z of [-0.66, 0.66]) pole(B, x, z);
  for (const b of [B, F]) b.box(-0.85, 0.85, 0.13, 0.28, -1.6, 1.6, '#22252a', 0);
  // round bellows over the couplings: the sections turn inside of them
  for (const e of [-1, 1]) for (const s of [-1, 1]) {
    const k = 6, part = s > 0 ? P.left : P.right, at = (i, r, y) => { const t = (-38 + (76 * i) / k) * (Math.PI / 180); return [s * r * Math.cos(t), y, e * 2.1 + r * Math.sin(t) * 0.62]; };
    for (let i = 0; i < k; i++) for (const [r, f, lo, hi, pt] of [[1.1, 1, 0.26, 1.05, 0], [1.1, 1, 1.05, 2.5, part], [1.06, -1, FLOOR, 1.05, P.inner], [1.06, -1, 1.05, 2.5, part]]) {
      const a = at(i, r, lo), b = at(i + 1, r, lo), c = at(i + 1, r, hi), d = at(i, r, hi), dark = i % 2 ? '#3a3d42' : '#484c52'; B.quad(...(f * s > 0 ? [b, a, d, c] : [a, b, c, d]), dark, pt);
    }
    if (s > 0) for (const b of [B, F]) { if (b === F) { b.box(-1.06, 1.06, 0.26, 2.52, e * 2.1 - 0.4, e * 2.1 + 0.4, '#43474d', 0, 0, 'fkb'); continue; } roof(b, e * 2.1 - 0.42, e * 2.1 + 0.42, false, '#3d4147', 0.95); b.disc([0, FLOOR + 0.003, e * 2.1], [0.0001, 1, 0], 0.72, '#555a5f', P.inner, 20); b.box(-1.06, 1.06, 0.24, FLOOR, e * 2.1 - 0.38, e * 2.1 + 0.38, '#3a3d42', P.inner); }
  }
  if (METRO) { for (const s of [-1, 1]) B.box(s * 0.8 - 0.25, s * 0.8 + 0.25, -0.35, 0.13, -1.5, 1.5, '#262a2f', 0); return { near: B.geometry(), glass: W.geometry(), far: F.geometry() }; }
  // current collector up to the wire: twin trolley poles or tram pantograph
  if (TROLLEY) {
    for (const x of [-1.14, 1.14]) { B.busWheel(x, 0); F.busWheel(x, 0); }
    for (const [b, n] of [[B, 5], [F, 3]]) { const r = b === F ? 0 : P.roof; b.box(-0.56, 0.56, 2.74, 2.95, -0.95, 0.75, '#e6ebee', r, 0, 'b'); b.box(-0.34, 0.34, 2.95, 3.04, -0.1, 0.42, '#495057', r, 0, 'b'); for (const x of [-0.28, 0.28]) { b.rod([x, 3.02, 0.2], [x, 5.68, -2.35], 0.026, '#2b2f35', r, n); b.box(x - 0.05, x + 0.05, 5.62, 5.74, -2.45, -2.25, '#d08a1f', r); } }
  } else {
    for (const [b, n] of [[B, 5], [F, 3]]) { const r = b === F ? 0 : P.roof; b.box(-0.45, 0.45, 2.74, 2.9, -1.1, 0.2, '#b6b1a4', r, 0, 'b'); for (const x of [-0.2, 0.2]) { b.rod([x, 2.9, -0.9], [x * 0.5, 4.25, 0.75], 0.03, '#a9332a', r, n); b.rod([x * 0.5, 4.25, 0.75], [x * 1.2, 5.68, -0.35], 0.022, '#a9332a', r, n); } b.rod([-0.62, 5.7, -0.35], [0.62, 5.7, -0.35], 0.03, '#2b2f35', r, n); }
  }
  return { near: B.geometry(), glass: W.geometry(), far: F.geometry() };
}

const HEAD = 'attribute vec2 aP; attribute vec4 aCar; varying float vPart; varying float vArg; varying float vLead; varying float vOut;\n';
/** Hide the parts between the viewer and the passenger, slide the doors. aCar = cut (0 | 1 + 2 left + 4 right + 8 front), door left, door right, lead */
const MOVE = `
  { int k = int(aP.x + 0.5), c = int(aCar.x + 0.5); bool cut = c > 0; int b = c - 1; bool L = cut && (b & 2) != 0, R = cut && (b & 4) != 0, N = cut && (b & 8) != 0, gone = false;
    if (k == 1) gone = cut; else if (k == 2) gone = L; else if (k == 3) gone = R; else if (k == 4) gone = N;
    else if (k == 5 || k == 11) { bool l = position.x > 0.0; float o = l ? aCar.y : aCar.z; gone = (l ? L : R) && k == 11; transformed.z += aP.y * 0.57 * o; transformed.x += (l ? 1.0 : -1.0) * 0.055 * smoothstep(0.0, 0.25, o); }
    if (gone) transformed = vec3(0.0, 1.0, 0.0);
    vPart = aP.x; vArg = aP.y; vLead = aCar.w; vOut = ((k >= 8 && k < 11) || (k >= 1 && k <= 3 && aP.y > 0.5)) ? 0.0 : 1.0; }
#include <project_vertex>`;
const GLOW = `#include <emissivemap_fragment>
  { float l = gLamps; if (vPart > 5.5 && vPart < 6.5) totalEmissiveRadiance += vLead > 0.0 ? vec3(1.0, 0.95, 0.82) * (0.5 + 2.6 * l) : vec3(0.0);
    else if (vPart > 6.5 && vPart < 7.5) totalEmissiveRadiance += vLead < 0.0 ? vec3(1.0, 0.07, 0.04) * (0.35 + 1.5 * l) : vec3(0.0);
    else if (vPart > 8.5 && vPart < 9.5) totalEmissiveRadiance += vec3(1.0, 0.8, 0.5) * 0.85 * l;
    else if (vPart > 7.5 && vPart < 8.5 || vPart > 0.5 && vPart < 3.5 && vArg > 0.5) totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.86, 0.62) * (0.08 + 0.9 * l) * (vPart < 1.5 ? 1.6 : 1.0); }`;
function patch(mat, snow, key) {
  return weatherize(mat, { snow, wet: 0.7, extraKey: key, extra: (sh) => {
    sh.uniforms.gLamps = G.lamps;
    sh.vertexShader = HEAD + sh.vertexShader.replace('#include <project_vertex>', MOVE);
    sh.fragmentShader = 'uniform float gLamps; varying float vPart; varying float vArg; varying float vLead; varying float vOut;\n' + sh.fragmentShader.replaceAll('clamp(wzS,0.0,1.0)', 'clamp(wzS * vOut,0.0,1.0)').replace('gWet *', 'gWet * vOut *').replace('#include <emissivemap_fragment>', GLOW);
  } });
}
export const solidMaterial = () => patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.08 }), 0.85, 'tram1');
export const glassMaterial = () => patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.12, metalness: 0.2, transparent: true, opacity: 0.3, depthWrite: false }), 0, 'tramglass1');
