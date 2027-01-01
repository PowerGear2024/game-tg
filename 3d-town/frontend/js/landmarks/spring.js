/** Spring of Sarzhyn Yar (pavilion of 1960 by V. Vasilyev): a concrete star on three pillars over the place where people draw water, beside it the open bathing pool with handrails. Front +z = the path. */
import { lantern, steps, mix } from './parts.js';
import { front, rect, TAU } from './house.js';
import { rail } from './park_common.js';
import { water } from './water.js';
const C = '#d6d0c3', W = '#eeeae0', ST = '#8d8680', BL = '#3f8fa6', X = -2.6, Z = -0.1, R = 3.1, PX = 3.2, PZ = -0.35;
const arm = (i) => { const a = i / 10 * TAU, r = i % 2 ? R * 0.52 : R; return [X + Math.sin(a) * r, Z + Math.cos(a) * r * 0.86]; };
export function* build(P) {
  const { shell: k, core: c, fine: f } = P; k.g0 = c.g0 = f.g0 = 0.6;
  k.flat(rect(0, -0.1, 12, 4.8), 0.03, '#a9a198', { s: 'tiles' });
  // folded star roof: every ray has a ridge
  const top = [X, 4.15, Z], lo = (i) => (i % 2 ? 3.35 : 3.75); for (let i = 0; i < 10; i++) { const a = arm(i), b = arm(i + 1), A = [a[0], lo(i), a[1]], B = [b[0], lo(i + 1), b[1]], dn = ([x, y, z], e = 0.24) => [x, y - e, z]; k.quad([A, B, top, top], i % 2 ? W : C, { glow: [0.8, 0.8] }); k.quad([dn(B), dn(A), dn(top, 0.5), dn(top, 0.5)], i % 2 ? '#dfe7e4' : '#cbd8d6', { glow: [0.95, 0.95] }); k.quad([dn(A), dn(B), B, A], W, { glow: [0.9, 0.9] }); } c.lathe(X, Z, [[0.34, 4.05], [0.3, 4.3], [0.06, 4.45], [0.03, 5.0]], 8, BL, { s: 'copper', glow: 0.5 });
  for (let i = 0; i < 3; i++) { const a = (i + 0.5) / 3 * TAU, x = X + Math.sin(a) * 1.45, z = Z + Math.cos(a) * 1.2; k.cyl(x, z, 0.17, 0.26, 0, 3.5, 8, W, { top: false, glow: [0.95, 0.95] }); } yield;
  // stone with taps, bowl around it
  k.cyl(X, Z, 0.95, 1.0, 0, 0.5, 14, ST, { s: 'granite', top: ST }); c.cyl(X, Z, 0.8, 0.8, 0.5, 0.52, 14, '#4f7f8c'); k.lathe(X, Z, [[0.42, 0.5], [0.36, 1.2], [0.44, 1.55], [0.2, 1.75], [0.05, 1.85]], 10, W, { s: 'granite', glow: 0.8 }); for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; c.limb([X + Math.sin(a) * 0.38, 1.25, Z + Math.cos(a) * 0.38], [X + Math.sin(a) * 0.62, 1.2, Z + Math.cos(a) * 0.62], 0.05, 0.04, 6, '#b88a4a', { s: 'bronze', cap: true }); }
  // bathing pool: rim, blue floor, steps into the water, handrails
  k.box(PX, PZ - 1.55, 5.4, 0.35, 0, 0.42, ST, { s: 'granite' }); for (const s of [-1, 1]) k.box(PX + s * 2.53, PZ, 0.35, 2.75, 0, 0.42, ST, { s: 'granite' }); for (const s of [-1, 1]) k.box(PX + s * 1.72, PZ + 1.55, 1.97, 0.35, 0, 0.42, ST, { s: 'granite' }); k.flat(rect(PX, PZ, 4.75, 2.8), 0.06, '#5fb0c0', { s: 'plain', glow: 0.7 }); for (let i = 0; i < 2; i++) c.box(PX, PZ + 1.35 - i * 0.3, 1.4, 0.3, 0, 0.26 - i * 0.1, ST, { s: 'granite', topS: 'granite' }); for (const q of [-0.74, 0.74]) { const p = [[PX + q, 0.0, PZ + 1.95], [PX + q, 1.05, PZ + 1.85], [PX + q, 1.0, PZ + 1.2], [PX + q, 0.15, PZ + 0.75]]; for (let i = 0; i < 3; i++) c.limb(p[i], p[i + 1], 0.035, 0.035, 6, '#c9d0d3', { s: 'metal', cap: true }); } for (const s of [-1, 1]) c.bar([PX + s * 2.53, 1.0, PZ + 1.5], [PX + s * 2.53, 1.0, PZ - 1.5], 0.06, '#c9d0d3', { s: 'metal' }); for (const s of [-1, 1]) for (const z of [-1.5, 0, 1.5]) c.bar([PX + s * 2.53, 0.42, PZ + z], [PX + s * 2.53, 1.0, PZ + z], 0.06, '#c9d0d3', { s: 'metal' }); yield;
  // back wall with a mosaic of waves, benches
  k.box(0.2, -2.35, 11.4, 0.3, 0, 1.9, C, { s: 'blocks', top: W, glow: [0.9, 0.7] }); for (let j = 0; j < 3; j++) for (let i = 0; i < 22; i++) { const x = -5.2 + i * 0.5, y = 0.6 + j * 0.36, h = Math.sin(i * 0.9 + j) * 0.1, h2 = Math.sin((i + 1) * 0.9 + j) * 0.1; (j === 1 ? c : f).quad([[x, y + h, -2.18], [x + 0.5, y + h2, -2.18], [x + 0.5, y + h2 + 0.14, -2.18], [x, y + h + 0.14, -2.18]], ['#3f8fa6', '#7cc0c8', '#d9b25a'][j], { glow: [0.8, 0.8] }); } k.box(-5.4, -0.2, 0.5, 2.0, 0.36, 0.46, '#8a6443', { bot: true }); for (const z of [-0.9, 0.5]) c.box(-5.4, z, 0.4, 0.2, 0, 0.36, ST, { s: 'granite' });
  for (const x of [-4.6, 0.3]) lantern(P, x, 1.35, -2.2, 0.9);
}
export const extra = water((w) => { w.pool(rect(PX, PZ, 4.72, 2.76), 0.33); for (let i = 0; i < 6; i++) { const a = i / 6 * TAU, s = Math.sin(a), q = Math.cos(a); w.jet(X + s * 0.62, 1.2, Z + q * 0.62, s * 0.16, q * 0.16, 0.0, 0.035, 5); } }, 'spring-water', { deep: '#2f8296' });
export const solids = () => [[0.2, -2.35, 5.7, 0.15, 0, 0, 1.9], [X, Z, 0.9, 0.9, 0, 0, 1.6], ...[0, 1, 2].map((i) => { const a = (i + 0.5) / 3 * TAU; return [X + Math.sin(a) * 1.45, Z + Math.cos(a) * 1.2, 0.18, 0.18, 0, 0, 3.4]; }), [PX, PZ, 2.7, 1.72, 0, 0, 0.9], [-5.4, -0.2, 0.25, 1, 0, 0, 0.46]];
export const supports = () => [];
export const doors = [];
export const lamps = [{ pos: [X, 2.9, Z + 1.6], color: '#ffe2b8', intensity: 13, range: 11 }];
export const light = { by: 'none', flood: [0.9, 0.96, 1.0], power: 0.85 };
