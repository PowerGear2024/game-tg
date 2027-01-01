/** Independence monument (2012, sculptors Ridnyi and Ivanova): a grey granite pier of strict form, a bronze ball and on it a winged Nike, 16.5 m in all (14 m here). */
import { figure } from './figures.js';
import { ball } from './classic.js';
import { bed } from './house.js';
const G = '#8f8d8c', G2 = '#a5a3a1', BR = '#c89a4c', Y = 6.9, RB = 1.06;
export function* build(P) {
  const { shell: k, core: c, fine: f } = P, g = { s: 'granite', topS: 'granite' }, low = k.q < 1; k.g0 = c.g0 = f.g0 = 0.58;
  // three steps, a die with a slab, the pier of polished blocks
  for (let i = 0; i < 3; i++) k.box(0, 0, 5.4 - i * 0.8, 5.4 - i * 0.8, i * 0.17, (i + 1) * 0.17, i % 2 ? G2 : '#7d7977', { ...g, glow: [0.6, 0.6] }); k.box(0, 0, 3.0, 3.0, 0.5, 1.5, '#77736f', { s: 'labr', glow: [0.9, 0.9] }); c.box(0, 0, 3.24, 3.24, 1.5, 1.7, G2, { bot: true, glow: [0.9, 0.9] });
  k.box(0, 0, 2.4, 2.4, 1.5, Y - 0.5, G, { s: 'labr', top: false, glow: [1, 0.55] }); for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) c.box(a * 1.08, b * 1.08, 0.5, 0.5, 1.7, Y - 0.5, G2, { s: 'labr', top: false, glow: [1, 0.55] }); k.box(0, 0, 2.95, 2.95, Y - 0.5, Y - 0.16, G2, { bot: '#6b6866', glow: [0.7, 0.7] }); c.box(0, 0, 2.3, 2.3, Y - 0.16, Y, G, { glow: [0.6, 0.6] });
  for (let i = 0; i < 4; i++) { f.push(0, 0, 0, i * Math.PI / 2); for (let j = 1; j < 5; j++) f.box(0, 1.215, 1.7, 0.03, 1.7 + j * 0.95, 1.73 + j * 0.95, '#5c5957', { top: false }); f.pop(); } yield;
  const q = { s: 'bronze', glow: [0.75, 0.75] }; ball(k, 0, Y + RB - 0.06, 0, RB, 12, BR, { ...q, m: 6 }); for (const t of [0, Math.PI / 3, -Math.PI / 3]) for (let i = 0; i < 20; i++) { const a = i / 20 * Math.PI * 2, b = (i + 1) / 20 * Math.PI * 2, p = (u) => [Math.sin(u) * (RB + 0.01) * Math.cos(t), Y + RB - 0.06 + Math.cos(u) * (RB + 0.01), Math.sin(u) * (RB + 0.01) * Math.sin(t)]; f.bar(p(a), p(b), 0.05, '#d9b25c', q); } yield;
  // Nike lands on the ball: flowing dress, one leg forward, a wreath in the raised hand, high wings
  const y = Y + RB * 2 - 0.42, H = 4.3, n = low ? 6 : 9; const s = H / 1.8;
  figure(k, 0, y, 0, 0, H, { s: 'bronze', col: BR, n, hem: 0.02, step: 1, lean: [0, 0.12], scarf: 1, glow: [0.75, 0.75], l: [[0.3, 1.52, 0.14], [0.36, 1.83, 0.26]], r: [[-0.38, 1.2, 0.0], [-0.62, 1.16, 0.14]] });
  for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2, b = (i + 1) / 12 * Math.PI * 2, p = (u) => [0.37 * s + Math.sin(u) * 0.34, y + 1.99 * s + Math.cos(u) * 0.34, 0.33 * s]; c.bar(p(a), p(b), 0.1, '#e2bd62', q); } yield;
  // wings: three rows of feathers on a strong leading edge
  for (const d of [-1, 1]) {
    const root = [d * 0.16 * s, y + 1.3 * s, -0.1 * s], tip = (t) => [root[0] + d * (0.25 + t * 1.55), root[1] + 0.5 + t * 2.1 - t * t * 0.35, root[2] - 0.35 - t * 0.35]; let o = root; for (let i = 1; i <= 5; i++) { const p = tip(i / 5); k.limb(o, p, 0.2 - i * 0.022, 0.18 - i * 0.022, 6, BR, { ...q, cap: i === 5 }); o = p; }
    const row = (kit, N, len, w, back, col) => { for (let i = 0; i < N; i++) { const t = (i + 0.4) / N, A = tip(t), L = len * (0.62 + 0.38 * Math.sin(Math.PI * (0.2 + t * 0.75))), ang = 0.15 + t * 0.95, dx = d * Math.sin(ang) * L * 0.75, dy = -Math.cos(ang * 0.75) * L, B = [A[0] + dx, A[1] + dy, A[2] - back], nx = Math.cos(ang) * w, ny = Math.sin(ang) * w * d, E = [A[0] - nx * 0.5, A[1] - ny * 0.5, A[2] - back * 0.4], F = [A[0] + nx * 0.5, A[1] + ny * 0.5, A[2] - back * 0.4], M = [A[0] + dx * 0.8 + nx * 0.55, A[1] + dy * 0.8 + ny * 0.55, B[2]], K = [A[0] + dx * 0.8 - nx * 0.55, A[1] + dy * 0.8 - ny * 0.55, B[2]], z = (v, e) => [v[0], v[1], v[2] + e]; kit.quad([K, M, F, E].map((v) => z(v, 0.05)), col, q); kit.quad([M, K, E, F].map((v) => z(v, -0.05)), col, q); kit.quad([K, B, B, M].map((v) => z(v, 0.05)), col, q); kit.quad([M, B, B, K].map((v) => z(v, -0.05)), col, q); } };
    row(k, low ? 6 : 9, 2.35, 0.36, 0.1, BR); row(c, 9, 1.5, 0.34, -0.04, '#d3a95a'); row(f, 9, 0.85, 0.3, -0.14, '#dfb96c');
  } yield;
  for (const [x, z] of [[3.9, 0], [-3.9, 0]]) bed(P, x, z, 1.1, 4.6, 0.5);
  for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { c.box(a * 2.35, b * 2.35, 0.3, 0.3, 0, 0.42, '#3b3d40', { s: 'metal' }); c.box(a * 2.35, b * 2.35, 0.2, 0.2, 0.42, 0.45, '#ffe9c4', { s: 'lampN' }); }
}
export const solids = () => [[0, 0, 1.9, 1.9, 0, 0, 0.5], [0, 0, 1.62, 1.62, 0, 0, Y + 2], [3.9, 0, 0.55, 2.3, 0, 0, 0.5], [-3.9, 0, 0.55, 2.3, 0, 0, 0.5]];
export const supports = () => [[2.7, 0.17], [2.3, 0.34]].map(([h, y]) => ({ kind: 'flat', x: 0, z: 0, hw: h, hd: h, y }));
export const doors = [];
export const lamps = [{ pos: [0, 1.2, 4], color: '#ffdca0', intensity: 30, range: 12 }, { pos: [0, 9, 2.4], color: '#ffdca0', intensity: 22, range: 9 }];
export const light = { by: 'none', flood: [1.0, 0.85, 0.55], power: 1.0 };
