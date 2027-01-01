/** «Зеркальная струя» (1947): tall white pavilion with a ribbed dome and a spire; water slides as one mirror film over a round step into a basin and further into the pond. Front +z = Sumska and the opera. */
import { column, mix } from './parts.js';
import { ngon, dome, ball, planter, flowers, TAU } from './classic.js';
import { water } from './water.js';
const W = '#f4f0e6', W2 = '#e6dfd0', Z = -1.0, R = 2.55, A = [[Math.PI / 4 - 0.17, Math.PI / 4 + 0.17], [Math.PI * 0.75 - 0.17, Math.PI * 0.75 + 0.17], [-Math.PI * 0.75 - 0.17, -Math.PI * 0.75 + 0.17], [-Math.PI / 4 - 0.17, -Math.PI / 4 + 0.17]].flat();
const RIM = 1.05, YR = 2.35, YB = 0.95, RB = 3.1;   // upper step, its height, basin in front, its radius
// pond: rectangle with a round front
const pond = (e) => { const p = [[-5 - e, 1.4], [-5 - e, 5.2]]; for (let i = 1; i < 12; i++) { const a = Math.PI - i / 12 * Math.PI; p.push([Math.cos(a) * (5 + e), 5.2 + Math.sin(a) * (3 + e)]); } p.push([5 + e, 5.2], [5 + e, 1.4]); return p; };
const ringAt = (r, y, a0, a1, n) => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + (a1 - a0) * i / n; return [Math.sin(a) * r, y, Z + Math.cos(a) * r]; });
export function* build(P) {
  const { shell: k, core: c, fine: f } = P, G = { s: 'granite' };
  // pond with a granite rim
  const O = pond(0.45), I = pond(0); for (let i = 0; i < O.length - 1; i++) { const a = O[i], b = O[i + 1], p = I[i], q = I[i + 1]; k.wall(...a, ...b, 0, 0.45, '#8d8480', G); k.quad([[a[0], 0.45, a[1]], [b[0], 0.45, b[1]], [q[0], 0.45, q[1]], [p[0], 0.45, p[1]]], '#a29892', G); k.wall(...q, ...p, 0.1, 0.45, '#5f8f95'); } k.flat(I, 0.12, '#2e6a72', { s: 'tiles' }); yield;
  // terrace, basin of the lower step
  k.cyl(0, Z, 3.7, 3.7, 0, 0.5, 28, '#a29892', { ...G, top: '#a59d97' }); k.cyl(0, Z, RB, RB + 0.12, 0.5, YB, 28, W, { top: false, glow: [0.5, 0.7] }); { const n = 28; for (let i = 0; i < n; i++) { const p = (a, r) => [Math.sin(a) * r, YB, Z + Math.cos(a) * r], a = i / n * TAU, b = (i + 1) / n * TAU; k.quad([p(a, RB + 0.12), p(b, RB + 0.12), p(b, RB - 0.22), p(a, RB - 0.22)], W, { glow: [0.7, 0.7] }); } } k.disc(0, Z, RB - 0.2, YB - 0.14, 24, '#3a7780', { s: 'tiles' }); yield;
  // the mirror step: a smooth drum widening downwards, a bowl on top
  k.lathe(0, Z, [[RIM + 0.62, YB - 0.1], [RIM + 0.34, YB + 0.18], [RIM + 0.14, YB + 0.5], [RIM + 0.04, YB + 0.9], [RIM, YR - 0.1], [RIM + 0.02, YR], [RIM - 0.12, YR + 0.02]], 24, '#cfdcd9', { glow: 0.6 }); k.disc(0, Z, RIM, YR - 0.02, 24, '#3a7780'); c.lathe(0, Z, [[0.1, YR], [0.14, YR + 0.3], [0.42, YR + 0.52], [0.46, YR + 0.58], [0.1, YR + 0.56]], 14, W, { glow: 0.7 }); yield;
  // four pairs of columns, ring, arches of plaster between them, dome
  const ct = 5.25; for (const a of A) { const x = Math.sin(a) * R, z = Z + Math.cos(a) * R; k.box(x, z, 0.66, 0.66, 0.5, 1.35, W, { glow: [0.9, 0.9] }); column(k, x, z, 0.205, 1.35, ct, W, { n: 10, glow: [0.95, 0.7] }); } yield;
  k.lathe(0, Z, [[R - 0.36, ct], [R + 0.34, ct], [R + 0.34, ct + 0.3], [R + 0.4, ct + 0.32], [R + 0.4, ct + 0.55], [R + 0.72, ct + 0.62], [R + 0.72, ct + 0.76], [R + 0.3, ct + 0.8]], 32, W, { glow: 0.75 }); k.lathe(0, Z, [[R - 0.36, ct + 0.6], [R - 0.36, ct]], 24, W2, { glow: 0.95 }); for (let i = 0; i < 40; i++) { const a = i / 40 * TAU; f.push(Math.sin(a) * (R + 0.52), 0, Z + Math.cos(a) * (R + 0.52), a); f.box(0, 0, 0.16, 0.24, ct + 0.44, ct + 0.6, W, { bot: true, top: false }); f.pop(); } yield;
  // inner vault, seen from below, and the ribbed dome
  { const n = 20, pr = [[0.02, ct + 1.55], [1.1, ct + 1.36], [1.8, ct + 1.0], [R - 0.3, ct + 0.5]]; for (let j = 0; j < 3; j++) for (let i = 0; i < n; i++) { const p = (q, t) => [Math.sin(t / n * TAU) * q[0], q[1], Z + Math.cos(t / n * TAU) * q[0]]; k.quad([p(pr[j], i), p(pr[j], i + 1), p(pr[j + 1], i + 1), p(pr[j + 1], i)], '#e8eef0', { glow: [1, 0.9] }); } }
  const D = [[R + 0.12, ct + 0.78], [R + 0.1, ct + 0.98], [R - 0.12, ct + 1.3], [R - 0.62, ct + 1.62], [R - 1.3, ct + 1.86], [0.42, ct + 1.98], [0.3, ct + 2.02]]; k.lathe(0, Z, D, 32, W2, { glow: 0.35 }); for (const a of [...A, 0, Math.PI / 2, Math.PI, -Math.PI / 2]) for (let i = 0; i < D.length - 2; i++) c.bar([Math.sin(a) * D[i][0], D[i][1] + 0.03, Z + Math.cos(a) * D[i][0]], [Math.sin(a) * D[i + 1][0], D[i + 1][1] + 0.03, Z + Math.cos(a) * D[i + 1][0]], 0.13, W, { glow: [0.4, 0.3] });
  k.lathe(0, Z, [[0.36, ct + 1.96], [0.3, ct + 2.12], [0.12, ct + 2.2], [0.07, ct + 2.42], [0.012, ct + 3.25]], 10, '#efc65a', { s: 'gold', glow: 0.8 }); ball(k, 0, ct + 2.3, Z, 0.15, 10, '#efc65a', { s: 'gold', glow: [0.8, 0.8] }); for (const a of A) { const x = Math.sin(a) * (R + 0.4), z = Z + Math.cos(a) * (R + 0.4); c.loft([[x, ct + 0.76, z, 0.1, 0.1], [x, ct + 0.86, z, 0.07, 0.07], [x, ct + 1.02, z, 0.17, 0.17], [x, ct + 1.2, z, 0.12, 0.12], [x, ct + 1.42, z, 0.02, 0.02]], 8, W, { glow: [0.6, 0.5] }); } yield;
  // hedges and flowers around the pond, steps at the back
  for (const s of [-1, 1]) { k.box(s * 6.15, 3.4, 0.6, 3.6, 0, 0.62, '#4f7a3a', { s: 'leaf' }); for (let i = 0; i < 6; i++) { const a = Math.PI / 2 - 0.16 - i * 0.18, p = (t, r) => [s * Math.sin(t) * (r + 2) * 0.9, 5.2 + Math.cos(t) * r]; const q = p(a, 4.2); flowers(i % 2 ? f : c, q[0], q[1], 0.9, 0.7, 0.02, 0.45, ['#d8456a', '#f4e6d6', '#f0b63c', '#c84fa8'], i); } planter(P, s * 4.9, Z - 0.6, 1.3, 1.3, 0.55); flowers(c, s * 4.9, Z - 0.6, 1, 1, 0.55, 0.42, ['#e87038', '#f4e6d6', '#d8456a']); }
}
const FA = 2.25;
export const extra = water((w) => {
  w.pool(pond(0.02), 0.36); w.pool(ringAt(RB - 0.2, 0, 0, TAU, 24).slice(0, -1).map((p) => [p[0], p[2]]), YB - 0.04);
  // the film all round the mirror step, then the overflow of the basin into the pond
  const T = [[RIM + 0.03, YR + 0.05], [RIM + 0.05, YR - 0.12], [RIM + 0.09, YB + 0.9], [RIM + 0.19, YB + 0.5], [RIM + 0.4, YB + 0.18], [RIM + 0.68, YB - 0.03]]; w.sheet(T.map(([r, y]) => ringAt(r, y, 0, TAU, 28)), 0.1); w.pool(ringAt(RIM + 0.02, 0, 0, TAU, 20).slice(0, -1).map((p) => [p[0], p[2]]), YR + 0.045);
  const a0 = -0.86, a1 = 0.86; w.sheet([[RB - 0.22, YB + 0.012], [RB + 0.14, YB + 0.02], [RB + 0.24, YB - 0.08], [RB + 0.27, 0.36]].map(([r, y]) => ringAt(r, y, a0, a1, 14)), 0.4);
  w.jet(0, YR + 0.55, Z, 0, 0, 0.7, 0.12); for (const s of [-1, 1]) for (let i = 0; i < 6; i++) { const a = 0.35 + i * 0.2; w.jet(s * Math.cos(a) * 4.7, 0.36, 5.2 + Math.sin(a) * 2.75, -s * Math.cos(a) * 1.9, -Math.sin(a) * 1.5, 1.15, 0.055); } w.jet(-2.2, 0.36, 5.4, 0, 0, 1.7, 0.12); w.jet(2.2, 0.36, 5.4, 0, 0, 1.7, 0.12);
}, 'mirror-water', { deep: '#2a7884' });
export const solids = () => [[0, Z, 3.7, 1.8, 0, 0, 1], [0, Z, 1.8, 3.7, 0, 0, 1], [0, Z, 2.7, 2.7, Math.PI / 4, 0, 1], [0, Z, 1.2, 1.2, 0, 0, 2.4], ...A.map((a) => [Math.sin(a) * R, Z + Math.cos(a) * R, 0.33, 0.33, 0, 0, 5.4]), [0, 3.5, 5.45, 2.1, 0, 0, 0.45], [0, 5.6, 4.7, 2.1, 0, 0, 0.45], [0, 5.6, 3, 3.05, 0, 0, 0.45], ...[-1, 1].flatMap((s) => [[s * 6.15, 3.4, 0.35, 1.85, 0, 0, 0.62], [s * 4.9, Z - 0.6, 0.65, 0.65, 0, 0, 0.55]])];
export const doors = [];
export const lamps = [{ pos: [0, 4.4, Z + 1], color: '#ffe2b8', intensity: 34, range: 14 }, { pos: [0, 1.4, 5.4], color: '#bfe6ff', intensity: 12, range: 9 }];
export const light = { by: 'none', flood: [1.0, 0.87, 0.66], power: 0.85 };
