/** Television tower (1981, 240.7 m in life, 92 m here): a steel lattice of four legs that narrows in curves to a thin trunk, built of sections, red and white, with platforms, dishes and red warning lights. */
import { lantern, mix } from './parts.js';
import { front, rect } from './house.js';
const RD = '#c6453a', W = '#eef0ee', ST = '#7c848a';
// half width of the square at every height
const PR = [[0, 5.0], [5, 4.15], [11, 3.3], [18, 2.6], [26, 2.05], [34, 1.65], [42, 1.32], [50, 1.08], [58, 0.86], [65, 0.66], [71, 0.5]];
export function* build(P) {
  const { shell: k, core: c, fine: f } = P; k.g0 = c.g0 = f.g0 = 0.6; const o = { s: 'metal', glow: [0.35, 0.35] }, cor = (h, y) => [[-h, y, h], [h, y, h], [h, y, -h], [-h, y, -h]];
  for (let i = 0; i < PR.length - 1; i++) { const [y0, a] = PR[i], [y1, b] = PR[i + 1], A = cor(a, y0), B = cor(b, y1), col = i % 2 ? W : RD, t = Math.max(0.14, 0.44 - i * 0.032); for (let s = 0; s < 4; s++) { const n = (s + 1) % 4; k.bar(A[s], B[s], t, col, o); (i < 5 ? k : c).bar(B[s], B[n], t * 0.6, col, o); (i % 2 || i > 5 ? c : k).bar(A[s], B[n], t * 0.5, col, o); c.bar(A[n], B[s], t * 0.5, col, o); const m = [(A[s][0] + B[s][0]) / 2, (y0 + y1) / 2, (A[s][2] + B[s][2]) / 2], m2 = [(A[n][0] + B[n][0]) / 2, (y0 + y1) / 2, (A[n][2] + B[n][2]) / 2]; f.bar(m, m2, t * 0.4, col, o); if (i < 5) { const q = A[s].map((v, e) => (v + A[n][e]) / 2); f.bar(q, m, t * 0.35, col, o); f.bar(q, m2, t * 0.35, col, o); } } if (i % 3 === 2) yield; }
  // inner lift shaft
  for (const [x, z] of [[-0.45, -0.45], [0.45, -0.45], [0.45, 0.45], [-0.45, 0.45]]) c.bar([x, 3, z], [x, 58, z], 0.1, ST, { s: 'metal' }); for (let i = 0; i < 14; i++) f.box(0, 0, 0.9, 0.9, 4 + i * 4, 4.15 + i * 4, ST, { s: 'metal', bot: true }); yield;
  // platforms with rails and dishes
  for (const [y, h] of [[26, 2.9], [42, 2.1], [58, 1.5]]) { k.box(0, 0, h * 2, h * 2, y, y + 0.22, W, { bot: true, top: ST, glow: [0.4, 0.4] }); for (let s = 0; s < 4; s++) { const A = cor(h - 0.05, y + 1.1), n = (s + 1) % 4; c.bar(A[s], A[n], 0.07, W, o); for (let j = 0; j < 5; j++) { const q = A[s].map((v, e) => v + (A[n][e] - v) * j / 5); f.bar([q[0], y + 0.2, q[2]], q, 0.05, W, o); } front(P, 0, 0, s * Math.PI / 2 + 0.25, () => { c.cyl(0, h - 0.1, 0.05, 0.05, y + 0.2, y + 2.0, 5, ST, { s: 'metal', top: false }); dish(c, 0, y + 1.5, h + 0.1, 0.65); }); } yield; }
  // mast: solid sections, antennas, lights
  const M = [[71, 0.34, W], [76, 0.28, RD], [81, 0.2, W], [86, 0.13, RD], [91, 0.05, RD]]; for (let i = 0; i < 4; i++) k.cyl(0, 0, M[i][1], M[i + 1][1], M[i][0], M[i + 1][0], 8, M[i][2], { ...o, top: i === 3 ? RD : false }); k.box(0, 0, 1.3, 1.3, 70.9, 71.1, W, { bot: true }); for (let i = 0; i < 9; i++) for (let s = 0; s < 4; s++) { const a = s * Math.PI / 2, y = 72 + i * 1.5; (i % 2 ? f : c).bar([0, y, 0], [Math.sin(a) * 0.75, y, Math.cos(a) * 0.75], 0.07, W, o); } for (const [y, h] of [[91.1, 0], [71.4, 0.72], [58.6, 1.5], [42.6, 2.1], [26.6, 2.9]]) { if (!h) { k.cyl(0, 0, 0.22, 0.22, y - 0.2, y + 0.3, 6, '#ff5340', { s: 'lampR' }); continue; } for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) c.box(a * h, b * h, 0.26, 0.26, y, y + 0.34, '#ff5340', { s: 'lampR' }); } yield;
  // feet and a small technical house under the tower
  for (const [x, , z] of cor(5, 0)) { k.box(x, z, 1.3, 1.3, 0, 0.7, '#a39d95', { s: 'granite' }); } k.box(0, -0.4, 4.6, 3.6, 0, 3.0, '#d8d0be', { s: { f: 'plain', b: 'st', l: 'st', r: 'st' }, m: 1, top: '#5c6266', glow: [1, 0.7] }); c.box(0, -0.4, 5.0, 4.0, 3.0, 3.2, W, { bot: true, top: '#5c6266' }); front(P, 0, 1.4, 0, () => { k.wall(-0.55, 0.03, 0.55, 0.03, 0.1, 2.3, '#5f6b72', { s: 'door', n: 1, m: 1, glow: [1, 1] }); c.box(0, 0.4, 1.7, 0.8, 2.4, 2.52, W, { bot: true }); k.wall(0.9, 0.03, 2.1, 0.03, 1.0, 2.2, W, { s: 'foyer', n: 2, m: 1, glow: [1, 0.9] }); lantern(P, -1.2, 2.1, 0, 1); });
}
const dish = (k, x, y, z, r) => { const n = 9; for (let i = 0; i < n; i++) { const a = i / n * 6.2832, b = (i + 1) / n * 6.2832, p = (t) => [x + Math.cos(t) * r, y + Math.sin(t) * r, z + 0.28]; k.quad([p(a), p(b), [x, y, z], [x, y, z]], '#e6e9e8', { glow: [0.4, 0.4] }); k.quad([p(b), p(a), [x, y, z], [x, y, z]], '#c5cacb'); } k.bar([x, y, z], [x, y, z + 0.5], 0.05, '#7c848a', { s: 'metal' }); };
export const solids = () => [...[-1, 1].flatMap((a) => [-1, 1].map((b) => [a * 4.9, b * 4.9, 0.66, 0.66, 0, 0, 6])), [0, -0.4, 2.3, 1.8, 0, 0, 3.2]];
export const supports = () => [];
export const doors = [{ id: 'main', x: 0, y: 0, z: 1.44, rotY: 0, w: 1.0, h: 2.2, kind: 'single' }];
export const lamps = [{ pos: [0, 2.8, 3.4], color: '#ffe2b8', intensity: 22, range: 11 }];
export const light = { by: 'office', share: 1, flood: [1.0, 0.72, 0.6], power: 0.6 };
