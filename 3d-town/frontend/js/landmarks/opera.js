/** Opera and ballet theatre (1970-1990, «the aircraft carrier»): a giant overhanging slab of pinkish Artik tuff on massive piers, a tall glazed foyer in its shade, wide stairs down to Sumska. Front +z. */
import { steps, door, roofBits, mix } from './parts.js';
import { text } from './letters.js';
import { planter, flowers, ball } from './classic.js';
import { figure } from './figures.js';
const T = '#cbb6a6', T2 = '#bda594', T3 = '#ddccbe', D = '#8d7b70', GR = '#9c918b', Y = 2.55;   // Y = terrace
const rect = (x, z, w, d) => [[x - w / 2, z - d / 2], [x + w / 2, z - d / 2], [x + w / 2, z + d / 2], [x - w / 2, z + d / 2]];
/** Tall folded stone panels around a rectangle: every module is a vertical wedge, so the wall lives by light and shade. e = lean outwards at the top. */
function folds(k, x, z, w, d, y0, y1, e, m, dep, col, g) {
  const p = rect(x, z, w, d), q = rect(x, z, w + e * 2, d + e * 2), H = y1 - y0; for (let i = 0; i < 4; i++) { const a = p[(i + 1) % 4], b = p[i], A = q[(i + 1) % 4], B = q[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.round(L / m), nx = -(b[1] - a[1]) / L, nz = (b[0] - a[0]) / L, at = (P, Q, t, o, y) => [P[0] + (Q[0] - P[0]) * t + nx * o, y, P[1] + (Q[1] - P[1]) * t + nz * o];
    for (let j = 0; j < n; j++) { const t0 = j / n, t1 = (j + 0.5) / n, t2 = (j + 1) / n, h = H; const y2 = y0 + h * 0.2, lo = (t, o) => at(a, b, t, o, y0), mi = (t, o) => { const s = 0.2, u = at(a, b, t, o, y2), v = at(A, B, t, o, y2); return [u[0] + (v[0] - u[0]) * s, y2, u[2] + (v[2] - u[2]) * s]; }, up = (t, o) => at(A, B, t, o, y1); for (const [s0, o0, s1, o1, c] of [[t0, 0, t1, dep, col], [t1, dep, t2, 0, mix(col, D, 0.12)]]) { if (k.far) { k.quad([lo(s0, o0), lo(s1, o1), up(s1, o1), up(s0, o0)], c, { s: 'plain', glow: g }); continue; } k.quad([lo(s0, 0), lo(s1, 0), mi(s1, o1), mi(s0, o0)], c, { s: 'plain', glow: [g[0], g[0]] }); k.quad([mi(s0, o0), mi(s1, o1), up(s1, o1), up(s0, o0)], c, { s: 'plain', glow: g }); } } }
}
export function* build(P) {
  const { shell: k, core: c, fine: f } = P, G = { s: 'granite', topS: 'granite' };
  // terrace and stairs between two stepped cheeks
  k.box(0, -4.2, 40, 36, 0, Y, T2, { s: 'blocks', top: GR, topS: 'granite' }); steps(k, 0, 13.8, 25, 12, Y, '#a89d96'); k.box(0, 16, 25, 0.05, 0, 0.02, GR); for (const s of [-1, 1]) { k.box(s * 14.2, 16.2, 3.4, 4.8, 0, 1.5, T2, { s: 'blocks', top: GR, topS: 'granite' }); planter(P, s * 14.2, 16.2, 3.4, 4.8, 1.75, T2); flowers(f, s * 14.2, 16.2, 2.8, 4.2, 1.75, 0.5, ['#d8456a', '#f4e6d6', '#f0b63c']); k.box(s * 18, 14.2, 4.2, 0.8, 0, 3.2, T3, { s: 'blocks' }); } yield;
  for (const x of [-4.2, 4.2]) { const h = (z) => Y * (1 - (z - 13.8) / 4.08); for (let i = 0; i < 4; i++) { const z = 13.9 + i * 1.28; c.bar([x, h(z) - 0.2, z], [x, h(z) + 0.9, z], 0.06, '#54585c', { s: 'metal' }); } c.bar([x, h(13.8) + 0.9, 13.8], [x, h(17.8) + 0.9, 17.8], 0.08, '#54585c', { s: 'metal' }); }
  // recessed foyer: glass between blind volumes, all in the shade of the slab
  const F = 8.4, y1 = 9.6; k.wall(-12.6, F, 12.6, F, Y, y1, '#7a6a5e', { s: 'foyer', n: 12, m: 2, glow: [0.2, 0.5] }); k.wall(12.6, F, 12.6, -18, Y, y1, '#7a6a5e', { s: 'foyer', n: 12, m: 2 }); k.wall(-12.6, -18, -12.6, F, Y, y1, '#7a6a5e', { s: 'foyer', n: 12, m: 2 }); k.wall(12.6, -18, -12.6, -18, Y, y1, T, { s: 'blocks' }); c.box(0, F + 0.1, 25.2, 0.3, 5.9, 6.25, T3, { bot: true });
  yield; for (let i = 0; i < 6; i++) door(P, -5 + i * 2, F + 0.08, 1.5, 2.7, Y, '#5d5047', { lamps: false }); yield;
  // six giant piers, 3 x 6 m in the real building, flaring under the load
  for (const s of [-1, 1]) for (const z of [11.4, 0.4, -10.6]) { const X = s * 15.4, a = rect(X, z, 2, 3.4), b = rect(X, z, 3.6, 4.8); k.box(X, z, 2, 3.4, Y, 6.9, T, { s: 'tiles', top: false, glow: [1, 0.55] }); k.taper(a, 6.9, b, y1, T, { s: 'tiles', top: false, glow: [0.55, 0.35] }); c.box(X, z, 2.3, 3.7, Y, Y + 0.35, D, { s: 'granite' }); }
  yield;
  // blind stair towers standing beside the foyer
  for (const s of [-1, 1]) for (const z of [-5.1, -16]) { k.box(s * 15.6, z, 5, 4.4, Y, y1, T2, { s: 'tiles', top: false, glow: [0.7, 0.2] }); } yield;
  // the slab: a dark slot, a coffered soffit with lamps, leaning folded panels, a plain rim
  k.box(0, -3, 39, 34, y1, y1 + 0.5, D, { bot: '#6e625a', top: false }); k.flat(rect(0, -3, 41, 36), y1 + 0.5, '#8c7d72', { s: 'plain', down: true, glow: 0.35 }); yield; folds(k, 0, -3, 41, 36, y1 + 0.5, 15.1, 0.5, 1.75, 0.42, T, [0.75, 0.3]); yield;
  k.box(0, -3, 42.6, 37.6, 15.1, 16.1, T3, { bot: mix(T, D, 0.5), top: '#8a857f', glow: [0.45, 0.3] }); c.box(0, -3, 41.9, 36.9, 15.75, 16.15, D, { s: { f: false, b: false, l: false, r: false }, top: '#77726d' }); for (let i = 0; i < 9; i++) for (const z of [9.4, 12.2]) c.disc(-15 + i * 3.75, z, 0.24, y1 - 0.01, 8, '#ffe9c4', { s: 'lampW', down: true }); for (let i = 0; i < 9; i++) c.box(-15 + i * 3.75, 10.8, 0.22, 6, y1 - 0.35, y1 + 0.02, D, { bot: true, top: false });
  // band of narrow windows of the upper lobby in the middle of the front
  k.wall(-9.4, 15.62, 9.4, 15.62, 11.2, 14.2, D, { s: 'foyer', n: 11, m: 1, glow: [0.3, 0.3] }); for (const [a, b, y, h] of [[0, 19.4, 10.9, 0.35], [0, 19.4, 14.15, 0.35]]) c.box(a, 15.75, b, 0.7, y, y + h, T3, { bot: true, glow: [0.6, 0.6] }); for (let i = 0; i <= 11; i++) c.box(-9.4 + i * 18.8 / 11, 15.8, 0.3, 0.62, 11.2, 14.2, T3, { top: false, glow: [0.7, 0.3] }); yield;
  // auditorium and the stage tower above the roof, walls leaning in
  k.taper(rect(0, -1, 25, 21), 16.1, rect(0, -1, 23, 19), 17.6, T2, { s: 'tiles', top: '#77726d', topS: 'roof' }); yield; folds(k, 0, -9, 21, 15, 16.1, 20.4, -0.7, 1.75, 0.35, T, [0.5, 0.2]); k.box(0, -9, 20.4, 14.4, 20.3, 21, T3, { bot: mix(T, D, 0.5), top: '#77726d', glow: [0.3, 0.2] }); roofBits(P, -13, -14, 10, 8, 16.1, 4); roofBits(P, 14, -12, 9, 8, 16.1, 7); yield;
  text(c, 0, 16.35, 15.5, 'ОПЕРА ТА БАЛЕТ', 1.0, '#fff0d0', { s: 'lampW', edge: 'metal', edgeCol: '#7d6a4c', depth: 0.2 }); for (let i = 0; i < 8; i++) c.bar([-6 + i * 1.7, 16.1, 15.4], [-6 + i * 1.7, 17.3, 15.4], 0.07, '#5a5d61', { s: 'metal' }); yield;
  // «Music»: relief figures with a lyre over the lower ticket entrance on the left cheek; entrances in the base
  k.box(-14.6, F + 5.55, 3.4, 0.3, Y, Y + 0.02, T); for (const s of [-1, 1]) { k.push(s * 20, 0, 4, s * Math.PI / 2); k.wall(-3, 0.05, 3, 0.05, 0.1, 2.4, '#7a6a5e', { s: 'door', n: 3, m: 1 }); k.box(0, 0.7, 7, 1.5, 2.45, 2.75, T3, { bot: true }); k.pop(); }
  for (let i = 0; i < 3; i++) figure(f, -18.9 + i * 0.95, 1.2, 14.68, 0, 1.75, { s: 'bronze', col: '#77694f', hem: 0.02, n: 7, step: 0.6, l: i === 1 ? [[0.32, 1.35, 0.1], [0.2, 1.62, 0.16]] : undefined, r: i === 1 ? [[-0.32, 1.35, 0.1], [-0.2, 1.62, 0.16]] : [[-0.3, 1.2, 0.05], [-0.12, 1.1, 0.24]], prop: i === 1 ? (q, s, p, o, col) => { for (const a of [-1, 1]) { q.limb(p([a * 0.05, 1.62, 0.18]), p([a * 0.2, 1.85, 0.18]), 0.03 * s, 0.025 * s, 5, col, o); q.limb(p([a * 0.2, 1.85, 0.18]), p([a * 0.13, 2.12, 0.18]), 0.025 * s, 0.02 * s, 5, col, o); } q.limb(p([-0.18, 2.02, 0.18]), p([0.18, 2.02, 0.18]), 0.018 * s, 0.018 * s, 5, col, o); } : undefined }); k.box(-18, 14.75, 3.6, 0.9, 0, 1.2, GR, G);
  for (const s of [-1, 1]) for (const [x, z] of [[s * 12.1, 19.2], [s * 16.3, 19.2]]) { c.cyl(x, z, 0.13, 0.09, 0, 3.6, 8, '#3a3d42', { s: 'metal' }); ball(k, x, 3.8, z, 0.28, 10, '#ffe9c4', { s: 'lampN' }); }
}
export const solids = () => [[0, -4.2, 20, 18, 0, 0, Y - 0.45], [0, -4.8, 12.6, 13.2, 0, 0, 16], ...[-1, 1].flatMap((s) => [[s * 14.2, 16.2, 1.7, 2.4, 0, 0, 1.8], [s * 18, 14.4, 2.1, 0.75, 0, 0, 3.2], ...[11.4, 0.4, -10.6].map((z) => [s * 15.4, z, 1.1, 1.8, 0, 0, 9.6]), ...[-5.1, -16].map((z) => [s * 15.6, z, 2.5, 2.2, 0, 0, 9.6]), [s * 12.1, 19.2, 0.13, 0.13, 0, 0, 4], [s * 16.3, 19.2, 0.13, 0.13, 0, 0, 4]])];
export const supports = () => [{ kind: 'flat', x: 0, z: -4.2, hw: 20, hd: 18, y: Y }, { kind: 'ramp', x: 0, z: 13.8 + 2.04, hw: 12.5, hd: 2.04, y: Y, y1: 0 }];
export const doors = [{ id: 'main', x: 1, y: Y, z: 8.4, rotY: 0, w: 1.5, h: 2.7, kind: 'double' }, { id: 'tickets', x: 20, y: 0, z: 4, rotY: Math.PI / 2, w: 2, h: 2.3, kind: 'double' }];
export const lamps = [[-9, 11], [0, 11], [9, 11]].map(([x, z]) => ({ pos: [x, 8.6, z], color: '#ffd9a4', intensity: 60, range: 18 }));
export const light = { by: 'stage', flood: [1.0, 0.82, 0.6], power: 0.75 };
