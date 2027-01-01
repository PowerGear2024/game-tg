/** Concert hall in Shevchenko Garden (1963): an oval hall under a saddle-shaped concrete roof hung on cables, high over the glazed foyer and low over the sides. Front +z. */
import { lantern, steps, mix } from './parts.js';
import { front, rect, TAU } from './house.js';
import { text } from './letters.js';
const A = 10.0, D = 7.3, C = '#d8d2c4', W = '#f0ece2', ST = '#8b8580', WD = '#a5764b', N = 32, PL = 0.45;
const roofY = (u, v) => 6.3 + 2.1 * v * v - 1.5 * u * u;   // u, v = -1..1 along x and z
const pt = (i, r = 1) => { const a = i / N * TAU; return [Math.sin(a) * A * r, Math.cos(a) * D * r, Math.sin(a), Math.cos(a)]; };
export function* build(P) {
  const { shell: k, core: c, fine: f } = P; k.g0 = c.g0 = f.g0 = 0.5; const step = k.q < 1 ? 2 : 1;
  // floor plate and wall: glass in front, vertical ribs of light concrete behind
  const oval = (r, n = N / step) => Array.from({ length: n }, (_, i) => pt(i * step, r).slice(0, 2)); k.prism(oval(1.07), 0, PL, ST, { s: 'granite', topS: 'granite' }); yield;
  for (let i = 0; i < N; i += step) { const a = pt(i), b = pt(i + step), m = (i + step / 2) / N, front1 = Math.cos(m * TAU) > 0.15, r = 0.985, ya = roofY(a[2] * r, a[3] * r), yb = roofY(b[2] * r, b[3] * r), w = Math.hypot(a[0] - b[0], a[1] - b[1]); k.quad([[a[0], PL, a[1]], [b[0], PL, b[1]], [b[0], yb, b[1]], [a[0], ya, a[1]]], front1 ? W : C, { s: front1 ? 'curtain' : 'plain', uv: front1 ? [i, 0, i + step, 3] : undefined, cell: [w / step, (ya + yb) / 2 / 3], glow: [0.9, 0.5] }); }
  // inner wall of warm wood shines behind the glass: shown as a band on its foot and head
  for (let i = 0; i < N; i += step) { const a = pt(i), front1 = Math.cos(i / N * TAU) > 0.1, q = front1 ? 1.0 : 1.008, y = roofY(a[2], a[3]); (front1 ? k : c).bar([a[0] * q, PL, a[1] * q], [a[0] * q, y, a[1] * q], front1 ? 0.2 : 0.34, front1 ? W : mix(C, '#40342a', 0.12), { glow: [0.9, 0.5] }); } yield;
  // saddle roof: three rings, edge beam, soffit
  const R = [0, 0.4, 0.75, 1.1], T = 0.42; for (let j = 0; j < 3; j++) { for (let i = 0; i < N; i += step) { const p = (q, r) => { const e = pt(q, r); return [e[0], roofY(e[2] * r, e[3] * r) + T, e[1]]; }; if (j) k.quad([p(i, R[j + 1]), p(i + step, R[j + 1]), p(i + step, R[j]), p(i, R[j])], '#9aa0a2', { s: 'copper' }); else k.quad([p(i, R[1]), p(i + step, R[1]), p(0, 0), p(0, 0)], '#9aa0a2', { s: 'copper' }); } }
  for (let i = 0; i < N; i += step) { const E = (q, r, y) => { const e = pt(q, r); return [e[0], roofY(e[2] * r, e[3] * r) + y, e[1]]; }; k.quad([E(i, 1.1, -0.25), E(i + step, 1.1, -0.25), E(i + step, 1.1, T + 0.06), E(i, 1.1, T + 0.06)], W, { glow: [0.8, 0.8] }); k.quad([E(i + step, 1.1, -0.25), E(i, 1.1, -0.25), E(i, 0.97, 0), E(i + step, 0.97, 0)], WD, { glow: [0.9, 0.9] }); } yield;
  // heavy buttresses that take the pull of the cables
  for (const s of [-1, 1]) for (const z of [-3.2, 0, 3.2]) { const x = s * A * Math.sqrt(1 - (z / D) ** 2), y = roofY(x / A, z / D); k.taper(rect(x + s * 0.25, z, 1.5, 0.55), 0, rect(x + s * 0.35, z, 0.7, 0.5), y + 0.1, mix(C, '#40342a', 0.08), { glow: [0.9, 0.5], top: false }); }
  front(P, 0, D, 0, () => {
    k.wall(-3.2, 0.12, 3.2, 0.12, PL, PL + 2.7, W, { s: 'door', n: 4, m: 1, glow: [1, 1] }); k.box(0, 0.85, 8.2, 2.1, PL + 2.75, PL + 3.0, W, { bot: true, glow: [1, 1] }); for (const q of [-3.8, 3.8]) k.cyl(q, 1.55, 0.09, 0.09, PL, PL + 2.75, 8, '#70757a', { s: 'metal', top: false }); text(c, 0, PL + 3.1, 1.75, 'КОНЦЕРТНА ЗАЛА', 0.62, '#b5483a', { depth: 0.14, t: 0.17, gap: 0.26, glow: [1, 1] });
    for (let i = 0; i < 7; i++) f.box(-3.3 + i * 1.1, 0.9, 0.3, 0.3, PL + 2.66, PL + 2.76, '#ffe2b0', { s: 'lampW', bot: true }); });
  steps(k, 0, D + 1.95, 9.0, 3, PL); k.box(0, D + 0.95, 9.0, 2.0, 0, PL, ST, { s: 'granite', topS: 'granite' });
  for (const s of [-1, 1]) { c.box(s * 5.6, D - 0.2, 1.5, 0.16, PL + 0.5, PL + 2.1, '#4b4f54', { bot: true }); f.box(s * 5.6, D - 0.1, 1.3, 0.04, PL + 0.6, PL + 2.0, s > 0 ? '#c98f3a' : '#2f6c74', { bot: true }); }
}
export const solids = () => [[0, 0, A * 0.72, D * 0.985, 0, 0, 7], [0, 0, A * 0.92, D * 0.72, 0, 0, 6.5], [0, 0, A + 0.7, D * 0.52, 0, 0, 6]];
export const supports = () => [{ kind: 'flat', x: 0, z: D + 0.95, hw: 4.5, hd: 1.0, y: PL }, { kind: 'ramp', x: 0, z: D + 2.46, hw: 4.5, hd: 0.51, y: PL, y1: 0 }];
export const doors = [{ id: 'main', x: 0, y: PL, z: D + 0.14, rotY: 0, w: 3, h: 2.5, kind: 'double' }];
export const lamps = [{ pos: [0, 2.9, D + 2.4], color: '#ffd9a4', intensity: 34, range: 14 }];
export const light = { by: 'stage', flood: [1.0, 0.86, 0.66], power: 0.9 };
