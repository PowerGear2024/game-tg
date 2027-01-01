/** Round fountain on the main alley of the Central Park: a wide low basin of light granite, a bowl in the middle, a ring of arcs and one high jet, lit at night; four curved flower beds between the alleys. */
import { G } from './park_common.js';
import { ball, flowers, TAU } from './classic.js';
import { vase } from './house.js';
import { water } from './water.js';
const R = 5.2, W = '#e9e3d6', ST = '#a59d97', BED = [[0.3, 1.15], [1.95, 2.85], [3.45, 4.3], [5.1, 5.95]];
const ring = (r, n, a0 = 0, a1 = TAU) => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + (a1 - a0) * i / n; return [Math.sin(a) * r, Math.cos(a) * r]; });
export function* build(P) {
  const { shell: k, core: c, fine: f } = P; k.g0 = c.g0 = f.g0 = 0.45; const n = k.q < 1 ? 16 : 26;
  const A = ring(R + 0.55, n), B = ring(R, n); for (let i = 0; i < n; i++) { const a = A[i], b = A[i + 1], p = B[i], q = B[i + 1]; k.wall(...a, ...b, 0, 0.5, ST, G); k.quad([[a[0], 0.5, a[1]], [b[0], 0.5, b[1]], [q[0], 0.5, q[1]], [p[0], 0.5, p[1]]], W, { ...G, glow: [0.8, 0.8] }); k.wall(...q, ...p, 0.1, 0.5, '#6f9ea4'); } k.flat(B.slice(0, -1), 0.14, '#2e7280', { s: 'tiles', convex: true }); k.flat(ring(9.4, n).slice(0, -1), 0.045, '#b6ada4', { s: 'tiles', convex: true }); yield;
  k.lathe(0, 0, [[1.1, 0.1], [1.1, 0.6], [0.6, 0.75], [0.42, 1.05], [0.5, 1.3], [1.5, 1.62], [1.72, 1.78], [1.72, 1.86], [1.5, 1.84], [0.3, 1.7]], k.q < 1 ? 12 : 18, W, { glow: 0.8 }); c.lathe(0, 0, [[0.3, 1.7], [0.3, 2.0], [0.16, 2.1], [0.16, 2.35], [0.62, 2.55], [0.7, 2.66], [0.6, 2.66], [0.1, 2.6]], 12, W, { glow: 0.8 }); for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; f.push(Math.sin(a) * 1.05, 0, Math.cos(a) * 1.05, a); f.box(0, 0.1, 0.24, 0.3, 0.15, 0.68, W); f.pop(); ball(c, Math.sin(a + 0.39) * (R - 0.35), 0.3, Math.cos(a + 0.39) * (R - 0.35), 0.13, 6, '#cfeaff', { s: 'lampC', m: 3 }); } yield;
  // flower beds of box and roses, a vase on every second one
  for (const [i, [a0, a1]] of BED.entries()) { const m = k.q < 1 ? 4 : 8, o = ring(8.3, m, a0, a1), q = ring(6.95, m, a0, a1); for (let j = 0; j < m; j++) { k.wall(...o[j], ...o[j + 1], 0, 0.34, ST, G); k.wall(...q[j + 1], ...q[j], 0, 0.34, ST, G); k.quad([[o[j][0], 0.34, o[j][1]], [o[j + 1][0], 0.34, o[j + 1][1]], [q[j + 1][0], 0.34, q[j + 1][1]], [q[j][0], 0.34, q[j][1]]], '#4f7a3a', { s: 'leaf' }); } k.wall(...q[0], ...o[0], 0, 0.34, ST, G); k.wall(...o[m], ...q[m], 0, 0.34, ST, G);
    for (let j = 0; j < 11; j++) { const a = a0 + 0.06 + (a1 - a0 - 0.12) * (j + 0.5) / 11, r = 7.62; if (Math.abs(j - 5) < 1) continue; for (const e of [-0.34, 0, 0.34]) flowers(j % 2 ? f : c, Math.sin(a) * (r + e), Math.cos(a) * (r + e), 0.3, 0.3, 0.34, 0.6, [['#d8456a', '#f4e6d6', '#f0b63c'][(j + i) % 3]], j); } const a = (a0 + a1) / 2; k.cyl(Math.sin(a) * 7.62, Math.cos(a) * 7.62, 0.34, 0.34, 0.34, 0.7, 8, W, { top: W }); vase(c, Math.sin(a) * 7.62, 0.7, Math.cos(a) * 7.62, 1.05, W); } yield;
}
export const extra = water((w) => {
  const C = (r, n) => ring(r, n).slice(0, -1), P3 = (r, y, n) => ring(r, n).map(([x, z]) => [x, y, z]); w.pool(C(R - 0.01, 28), 0.38); w.pool(C(1.6, 18), 1.83); w.pool(C(0.62, 12), 2.65);
  w.sheet([P3(1.7, 1.86, 24), P3(1.8, 1.82, 24), P3(1.9, 1.5, 24), P3(1.98, 0.9, 24), P3(2.02, 0.38, 24)], 0.2); w.sheet([P3(0.68, 2.66, 16), P3(0.76, 2.6, 16), P3(0.84, 2.3, 16), P3(0.88, 1.84, 16)], 0.6);
  w.jet(0, 2.6, 0, 0, 0, 3.4, 0.2); for (let i = 0; i < 16; i++) { const a = (i + 0.5) / 16 * TAU, s = Math.sin(a), q = Math.cos(a); w.jet(s * (R - 0.3), 0.4, q * (R - 0.3), -s * 2.5, -q * 2.5, 2.1, 0.07); } for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; w.jet(Math.sin(a) * 3.3, 0.4, Math.cos(a) * 3.3, 0, 0, 1.5, 0.12); }
}, 'park-fountain-water', { deep: '#2a7f8c' });
export const solids = () => [...Array.from({ length: 4 }, (_, i) => [0, 0, 5.72, 2.4, i * Math.PI / 4, 0, 0.5]), [0, 0, 1.3, 1.3, 0, 0, 2.6], ...BED.flatMap(([a0, a1]) => [0.25, 0.75].map((t) => { const a = a0 + (a1 - a0) * t; return [Math.sin(a) * 7.6, Math.cos(a) * 7.6, (a1 - a0) * 7.7 / 4 + 0.05, 0.68, a, 0, 0.34]; }))];
export const doors = [];
export const lamps = [{ pos: [0, 1.2, 3.4], color: '#bfe6ff', intensity: 26, range: 12 }, { pos: [0, 1.2, -3.4], color: '#ffe2b8', intensity: 20, range: 11 }];
export const light = { by: 'none', flood: [0.9, 0.93, 1.0], power: 0.8 };
