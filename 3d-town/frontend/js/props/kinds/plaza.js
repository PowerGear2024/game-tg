/** Fountains, landmarks and the market. */
import { def } from '../registry.js';
import { wood, stone, iron, paint, cloth, plain, glow, glass, mat, leafm } from '../kit.js';
import { T, FLOWERS, WATER, lantern, planks, cartWheel, barrel, crate, produce, sack, pot, coil, pool, curtain, course, coneRoof } from '../parts.js';
import { awning } from './street.js';
const PI = Math.PI;
/** Break a phrase into short lines. */
const wrap = (t, n = 11) => String(t).split('\n').flatMap((l) => l.split(' ').reduce((a, w) => { const q = a[a.length - 1]; if (q !== undefined && (q + ' ' + w).length <= n) a[a.length - 1] = q + ' ' + w; else a.push(w); return a; }, [])).join('\n');

function bowl(k, y, r, h, m) { k.lathe([[r * 0.18, y - h], [r * 0.42, y - h * 0.86], [r * 0.78, y - h * 0.5], [r * 0.95, y - h * 0.18], [r * 1.0, y - 0.06], [r * 1.03, y - 0.05], [r * 1.03, y + 0.03], [r * 0.96, y + 0.045], [r * 0.9, y - 0.02], [r * 0.6, y - h * 0.3], [0, y - h * 0.4]], m, { seg: 26, crease: 0.6, keep: true }); if (!k.lod) k.ring(Math.round(r * 18), () => k.box(0.05, h * 0.36, 0.03, m, { at: [0, y - h * 0.62, r * 0.86], rot: [0.62, 0, 0], b: 0.008 })); }
/** Ice sheet with snow blown against the rim, y = water level. */
const ICE = plain('#b4d8e6', { r: 0.14, j: 0.02, flow: 1 });
function ice(k, y, r, seg = 22) { k.lathe([[r, y], [r * 0.6, y + 0.004], [0, y]], ICE, { seg, keep: true }); k.lathe([[r, y + 0.07], [r * 0.9, y + 0.055], [r * 0.74, y + 0.004], [r * 0.72, y - 0.01]], T.snow, { seg, crease: -1, keep: k.lod < 2 }); }
/** Snow lying on a ring-shaped rim (radius r, half width w). */
const rimSnow = (k, y, r, w, seg = 26) => k.lathe([[r + w, y - 0.01], [r + w * 0.85, y + 0.045], [r, y + 0.075], [r - w * 0.85, y + 0.045], [r - w, y - 0.01]], T.snow, { seg, crease: -1, keep: true });
function icicles(k, y, r, n) { if (k.lod < 2) for (let i = 0; i < n; i++) { const a = (i / n) * PI * 2 + k.R() * 0.3, h = 0.09 + k.R() * 0.2; k.lathe([[0, -h], [0.009, -h * 0.55], [0.02, 0]], ICE, { at: [Math.sin(a) * r, y, Math.cos(a) * r], seg: 5, crease: -1, keep: true }); } }
def('fountain_main', (k, p) => {
  const S = T.stone, L = T.stoneL; k.aoH = 0.3;
  course(k, 34, 3.06, 0, 0.2, 0.28, T.stoneD, { irr: 0.03 }); course(k, 30, 2.95, 0.18, 0.24, 0.32, S, { a0: 0.1, irr: 0.03 }); course(k, 26, 2.93, 0.4, 0.11, 0.46, L, { a0: 0.05, irr: 0.018, b: 0.028 });
  k.lathe([[2.76, 0.45], [2.74, 0.05]], T.stoneD, { seg: 36 }); k.lathe([[2.8, 0.06], [0, 0.06]], stone('#5f8f98'), { seg: 24, keep: true }); if (p.w) { ice(k, 0.3, 2.74, 36); rimSnow(k, 0.51, 2.93, 0.22, 36); } else pool(k, 0.37, 2.76, { seg: 36 });
  k.lathe([[0.75, 0.05], [0.75, 0.3], [0.66, 0.36], [0.5, 0.42], [0.42, 0.55], [0.36, 0.8], [0.4, 0.95], [0.3, 1.02], [0.3, 1.1]], S, { seg: 18, crease: 0.6, keep: true }); if (!k.lod) k.ring(8, () => k.box(0.1, 0.34, 0.1, L, { at: [0, 0.46, 0.4], tz: 0.7, b: 0.02 }));
  bowl(k, 1.42, 1.5, 0.42, L); const cap = (y, r, n) => { rimSnow(k, y + 0.035, r * 0.98, 0.07); k.lathe([[r * 0.93, y - 0.01], [r * 0.6, y + 0.05], [0.1, y + 0.13], [0, y + 0.13]], T.snow, { seg: 22, crease: -1, keep: true }); icicles(k, y - 0.05, r * 1.0, n); }; p.w ? cap(1.42, 1.5, 30) : pool(k, 1.4, 1.38);
  k.lathe([[0.34, 1.2], [0.36, 1.45], [0.26, 1.52], [0.2, 1.7], [0.18, 1.95], [0.22, 2.05], [0.18, 2.15]], S, { seg: 16, crease: 0.6, keep: true }); bowl(k, 2.32, 0.95, 0.32, L); p.w ? cap(2.32, 0.95, 20) : pool(k, 2.3, 0.86);
  k.lathe([[0.22, 2.1], [0.23, 2.34], [0.16, 2.4], [0.12, 2.6], [0.12, 2.75], [0.15, 2.82]], S, { seg: 14, crease: 0.6, keep: true }); bowl(k, 2.98, 0.5, 0.22, L); p.w ? cap(2.98, 0.5, 11) : pool(k, 2.965, 0.45);
  k.lathe([[0.1, 2.9], [0.11, 3.05], [0.07, 3.1], [0.06, 3.3], [0.1, 3.38], [0.11, 3.45], [0.05, 3.52], [0, 3.54]], L, { seg: 12, crease: 0.5, keep: true });
  if (p.w) { if (!k.lod) k.ring(8, () => k.cyl(0.05, 0.03, 0.09, T.brass, { at: [0, 0.45, 2.66], rot: [-0.4, 0, 0], seg: 8 }), 0.2); k.lathe([[0.1, 3.44], [0.09, 3.52], [0.05, 3.6], [0, 3.62]], T.snow, { seg: 10, crease: -1, keep: true }); return; }
  curtain(k, 1.54, 1.43, 1.78, 0.38, { seg: 44 }); curtain(k, 0.97, 2.33, 1.14, 1.42, { seg: 32 }); curtain(k, 0.51, 3.0, 0.64, 2.32, { seg: 20 });
  k.lathe([[0, 4.14], [0.05, 4.05], [0.05, 3.6], [0.09, 3.5], [0.2, 3.25], [0.28, 2.98]], WATER.fall, { seg: 12, crease: -1, keep: true }); k.lathe([[0.02, 4.18], [0.13, 4.06], [0.2, 3.7], [0.26, 3.0]], WATER.fall, { seg: 14, crease: -1, keep: true });
  if (k.lod < 2) k.ring(8, () => k.tube([[0, 0.5, 2.62], [0, 1.15, 2.3], [0, 1.25, 2.0], [0, 0.95, 1.66], [0, 0.4, 1.5]], 0.022, WATER.fall, { curve: 4, seg: 5, r1: 0.05, keep: true }), 0.2); if (!k.lod) k.ring(8, () => k.cyl(0.05, 0.03, 0.09, T.brass, { at: [0, 0.45, 2.66], rot: [-0.4, 0, 0], seg: 8 }), 0.2);
  k.light([0, 1.5, 0], { color: '#58b8ff', range: 9, intensity: 1.1, halo: 0 }); k.emitter('splash', [0, 0.4, 0], { r: 1.75, n: 110, h: 0.42 }); k.emitter('splash', [0, 3.0, 0], { r: 0.3, n: 40, h: 1.3, jet: 1 });
});
def('fountain_small', (k, p) => {
  course(k, 14, 0.93, 0, 0.34, 0.24, T.stone, { irr: 0.025 }); course(k, 12, 0.93, 0.33, 0.09, 0.32, T.stoneL, { a0: 0.12, irr: 0.012 });
  k.lathe([[0.84, 0.06], [0, 0.06]], stone('#5f8f98'), { seg: 16, keep: true }); k.lathe([[0.83, 0.4], [0.82, 0.04]], T.stoneD, { seg: 20 }); if (p.w) { ice(k, 0.27, 0.82, 20); rimSnow(k, 0.42, 0.92, 0.14, 24); } else pool(k, 0.31, 0.83);
  k.lathe([[0.2, 0.05], [0.2, 0.3], [0.13, 0.38], [0.09, 0.6], [0.12, 0.78], [0.08, 0.85]], T.stone, { seg: 14, crease: 0.6 }); bowl(k, 1.0, 0.5, 0.2, T.stoneL); if (!p.w) { pool(k, 0.985, 0.45); curtain(k, 0.51, 1.01, 0.6, 0.32, { seg: 20 }); }
  if (p.w) { k.lathe([[0.07, 0.9], [0.06, 1.12], [0.1, 1.2], [0.08, 1.28], [0, 1.32]], T.stoneL, { seg: 10 }); k.lathe([[0.52, 1.01], [0.49, 1.07], [0.3, 1.13], [0.08, 1.16], [0, 1.16]], T.snow, { seg: 18, crease: -1, keep: true }).lathe([[0.1, 1.26], [0.085, 1.33], [0.04, 1.38], [0, 1.39]], T.snow, { seg: 10, crease: -1, keep: true }); icicles(k, 0.95, 0.505, 13); return; }
  k.lathe([[0.07, 0.9], [0.06, 1.12], [0.1, 1.2], [0.08, 1.28], [0, 1.32]], T.stoneL, { seg: 10 }).lathe([[0, 1.58], [0.05, 1.5], [0.08, 1.35], [0.16, 1.0]], WATER.fall, { seg: 10, crease: -1, keep: true });
  k.light([0, 0.9, 0], { color: '#58b8ff', range: 5, intensity: 0.6, halo: 0 }); k.emitter('splash', [0, 0.33, 0], { r: 0.6, n: 40, h: 0.25 });
});
def('statue', (k, p) => { // founder with a hammer and a key, verdigris bronze on a pedestal
  k.box(1.4, 0.16, 1.4, T.stoneD, { b: 0.03, irr: 0.01 }).box(1.12, 0.14, 1.12, T.stone, { at: [0, 0.16, 0], b: 0.03 }).box(0.86, 0.78, 0.86, T.stoneL, { at: [0, 0.3, 0], tx: 0.92, tz: 0.92, keep: true }).box(0.98, 0.1, 0.98, T.stone, { at: [0, 1.08, 0], b: 0.03 });
  k.box(0.56, 0.34, 0.02, T.brass, { at: [0, 0.5, 0.42], rot: [-0.045, 0, 0] }).text(wrap(p.text || 'Основателям городка', 12), 0.5, 0.28, { at: [0, 0.67, 0.424], rot: [-0.045, 0, 0], bg: '#b98b38', fg: '#3a2510', style: 'serif', res: 96 });
  const B = iron('#5f9482', { m: 0.2, r: 0.55 }), D = iron('#4b7a6c', { m: 0.2, r: 0.55 });
  k.g([0, 1.18, 0], null, () => {
    k.cyl(0.32, 0.3, 0.06, D, { seg: 14 }); for (const s of [-1, 1]) { k.sphere(1, D, { at: [s * 0.1, 0.11, 0.05], s: [0.075, 0.065, 0.13], seg: 9 }); k.cyl(0.075, 0.095, 0.42, B, { at: [s * 0.095, 0.12, 0], seg: 9 }); }
    k.lathe([[0.2, 0.44], [0.24, 0.4], [0.235, 0.62], [0.2, 0.78], [0.22, 0.95], [0.15, 1.05], [0.07, 1.1], [0.07, 1.16]], B, { seg: 14, crease: 0.4, s: [1, 1, 0.72], keep: true });
    k.sphere(0.225, B, { at: [0, 1.36, 0.01], seg: 14, s: [1, 1.02, 0.96] }).lathe([[0.36, 0], [0.37, 0.02], [0.25, 0.05], [0.215, 0.09], [0.2, 0.2], [0.12, 0.24], [0, 0.245]], D, { at: [0, 1.47, 0], seg: 16, crease: 0.4 }); k.sphere(0.03, B, { at: [0, 1.33, 0.225], seg: 6 }).sphere(1, D, { at: [0, 1.25, 0.16], s: [0.13, 0.08, 0.08], seg: 9 });
    k.tube([[-0.21, 0.94, 0], [-0.33, 0.74, 0.05], [-0.28, 0.6, 0.2]], 0.058, B, { curve: 3, seg: 8 }).tube([[0.21, 0.94, 0], [0.37, 1.02, 0.08], [0.42, 1.22, 0.14]], 0.058, B, { curve: 3, seg: 8 }); k.sphere(0.065, B, { at: [-0.28, 0.6, 0.22], seg: 8 }).sphere(0.065, B, { at: [0.42, 1.25, 0.15], seg: 8 });
    k.rod([0.42, 1.0, 0.15], [0.42, 1.52, 0.15], 0.018, D).hoop(0.05, 0.085, 0.03, T.brass, { at: [0.42, 1.6, 0.135], rot: [PI / 2, 0, 0], seg: 12 }).box(0.08, 0.05, 0.025, T.brass, { at: [0.46, 1.03, 0.15] });
    k.rod([-0.28, 0.62, 0.24], [-0.28, 0.08, 0.26], 0.018, D).box(0.18, 0.1, 0.1, D, { at: [-0.28, 0.07, 0.26] });
  });
});
def('well', (k, p) => {
  course(k, 12, 0.66, 0, 0.26, 0.24, T.stoneD, { irr: 0.04 }); course(k, 11, 0.65, 0.24, 0.24, 0.23, T.stone, { a0: 0.3, irr: 0.04 }); course(k, 12, 0.65, 0.46, 0.22, 0.23, T.stone, { a0: 0.1, irr: 0.04 }); course(k, 10, 0.65, 0.67, 0.09, 0.3, T.stoneL, { a0: 0.2, irr: 0.02 });
  k.lathe([[0.55, 0.74], [0.54, 0.1]], T.stoneD, { seg: 14 }); pool(k, 0.42, 0.54); k.lathe([[0.54, 0.12], [0, 0.12]], T.black, { seg: 12 });
  for (const s of [-1, 1]) { k.box(0.11, 1.35, 0.13, T.oakD, { at: [s * 0.66, 0.7, 0], irr: 0.012, keep: true }); k.bar([s * 0.66, 1.6, 0], [s * 0.66, 1.98, 0.4], 0.07, 0.07, T.oakD).bar([s * 0.66, 1.6, 0], [s * 0.66, 1.98, -0.4], 0.07, 0.07, T.oakD); }
  k.cyl(0.075, 0.075, 1.2, T.oak, { at: [-0.6, 1.42, 0], rot: [0, 0, -PI / 2], seg: 10 }); if (k.lod < 2) for (let i = 0; i < 6; i++) k.hoop(0.07, 0.092, 0.03, T.rope, { at: [-0.1 + i * 0.033, 1.42, 0], rot: [0, 0, -PI / 2], seg: 10 });
  k.tube([[0.72, 1.42, 0], [0.8, 1.42, 0], [0.8, 1.2, 0.05], [0.88, 1.2, 0.05]], 0.016, T.iron); k.tube([[0.03, 1.42, 0.085], [0.03, 1.05, 0.085]], 0.012, T.rope, { seg: 5 });
  bucketG(k, [0.03, 0.78, 0.085], 0.11, 0.2, p.v);
  for (const s of [-1, 1]) k.g([0, 2.2, s * 0.32], [s * 0.72, 0, 0], () => { const n = [4, 3, 1][k.lod]; for (let i = 0; i < n; i++) { const m = k.lod === 2 ? 1 : 7, hh = 0.86 / n; for (let j = 0; j < m; j++) k.box(1.66 / m - 0.008, 0.04, hh + 0.05, paint(['#a8482f', '#b8553a', '#993e2a'][(k.R() * 3) | 0], { r: 0.75, j: 0.08 }), { at: [-0.83 + (1.66 / m) * (j + 0.5), 0.02, s * (-0.43 + hh * (i + 0.5))], rot: [s * 0.07, 0, 0], b: 0.008, keep: true }); } });
  k.box(1.7, 0.07, 0.1, T.oakD, { at: [0, 2.4, 0], rot: [0, 0, 0] }); k.bar([-0.66, 1.98, 0], [0.66, 1.98, 0], 0.08, 0.08, T.oakD);
});
function bucketG(k, at, r, h, v = 0) { k.g(at, null, () => { const W = v === 1 ? T.steel : T.oakL; k.lathe([[0, 0], [r * 0.78, 0], [r, h], [r * 0.9, h], [r * 0.75, 0.03]], W, { seg: 14, grainY: true, keep: true, shade: k.lod || v === 1 ? null : (q, a) => 0.8 + 0.25 * (Math.abs(Math.sin(a * 6)) > 0.25 ? 1 : 0) }); for (const t of [0.2, 0.78]) k.hoop(r * (0.76 + 0.22 * t), r * (0.81 + 0.22 * t), h * 0.09, T.iron, { at: [0, h * t, 0], seg: 14 }); k.tube([[-r, h * 0.9, 0], [-r * 0.8, h * 1.5, 0], [0, h * 1.75, 0], [r * 0.8, h * 1.5, 0], [r, h * 0.9, 0]], 0.008, T.iron, { curve: 4, seg: 5 }); }); }
def('bucket', (k, p) => { bucketG(k, [0, 0, 0], 0.165, 0.27, p.v); if (p.v === 0) k.lathe([[0.15, 0.2], [0, 0.2]], WATER.basin, { seg: 12, keep: true }); }, { variants: 2 });

def('windmill', (k, p) => {
  const n = 16; k.aoH = 0.8;
  const rAt = (y) => 2.75 - 0.95 * (y / 9);
  for (let j = 0; j < (k.lod === 2 ? 0 : 7); j++) course(k, 22 - j, rAt(j * 0.42) - 0.16, j * 0.42, 0.42, 0.36, [T.stoneD, T.stone, T.stoneW][j % 3], { a0: j * 0.13, irr: 0.05, b: 0.035 }); if (k.lod === 2) k.lathe([[2.75, 0], [rAt(2.94), 2.94]], T.stone, { seg: 24, keep: true });
  k.lathe([[2.44, 2.9], [rAt(9) - 0.04, 9]], plain('#ecdcb8', { r: 0.95, d: 2 }), { seg: 26, keep: true }); k.lathe([[2.45, 2.9], [0, 2.9]], T.oak, { seg: 16 });
  // timber frame
  if (k.lod < 2) { for (let i = 0; i < 8; i++) k.g([0, 0, 0], [0, i * PI / 4 + PI / 8, 0], () => { k.bar([0, 2.95, rAt(2.95) - 0.02], [0, 9, rAt(9)], 0.17, 0.1, T.oakD); }); for (const y of [2.98, 5.0, 7.0, 8.85]) k.hoop(rAt(y) - 0.08, rAt(y) + 0.05, 0.16, T.oakD, { at: [0, y, 0], seg: 26 });
    if (!k.lod) for (let i = 0; i < 8; i++) k.g([0, 0, 0], [0, i * PI / 4, 0], () => { const s = i % 2 ? 1 : -1, w = 0.62; const P = (x, y) => { const r = rAt(y) - 0.005, a = x / r; return [r * Math.sin(a), y, r * Math.cos(a)]; }, B = (x0, y0, x1, y1) => { for (let j = 0; j < 3; j++) k.bar(P(x0 + ((x1 - x0) * j) / 3, y0 + ((y1 - y0) * j) / 3), P(x0 + ((x1 - x0) * (j + 1)) / 3, y0 + ((y1 - y0) * (j + 1)) / 3), 0.12, 0.09, T.oakD, { ext: 0.03 }); }; B(-s * 0.82, 3.12, s * 0.74, 5.0); B(s * 0.74, 5.12, -s * 0.62, 7.0); }); }
  // gallery
  k.hoop(2.35, 3.0, 0.09, T.oak, { at: [0, 2.94, 0], seg: 26, keep: true }); if (k.lod < 2) { k.ring(14, () => { k.bar([0, 2.4, 2.45], [0, 2.93, 2.9], 0.08, 0.08, T.oakD); k.box(0.07, 0.75, 0.07, T.oakD, { at: [0, 3.0, 2.93] }); }); for (const y of [3.35, 3.72]) k.hoop(2.9, 2.97, 0.05, T.oak, { at: [0, y, 0], seg: 28 }); }
  // door + steps + windows
  k.g([0, 0, 2.72], null, () => { k.box(1.5, 0.14, 0.6, T.stoneL, { at: [0, 0, 0.25] }); k.box(1.26, 2.2, 0.62, T.oakD, { at: [0, 0.1, -0.19], b: 0.03 }); planks(k, 0.96, 1.95, 5, 0.06, T.honey, { at: [0, 0.14, 0.12], dir: 'v' }); for (const y of [0.55, 1.65]) k.box(0.86, 0.07, 0.03, T.iron, { at: [0, y, 0.16] }); k.hoop(0.03, 0.05, 0.02, T.brass, { at: [0.32, 1.1, 0.17], rot: [PI / 2, 0, 0], seg: 8 }); });
  for (const [a, y] of [[0, 5.9], [PI / 2, 4.4], [-PI / 2, 5.9], [PI, 4.4], [PI, 7.8], [PI / 2, 7.6]]) k.g([0, 0, 0], [0, a, 0], () => { const r = rAt(y); k.box(0.86, 1.1, 0.14, T.oakD, { at: [0, y - 0.55, r - 0.02], b: 0.02, rot: [-0.1, 0, 0] }).box(0.62, 0.84, 0.05, T.lamp, { at: [0, y - 0.42, r + 0.04], b: 0, rot: [-0.1, 0, 0], keep: true }).box(0.05, 0.84, 0.05, T.oakD, { at: [0, y - 0.42, r + 0.07], b: 0, rot: [-0.1, 0, 0] }).box(0.62, 0.05, 0.05, T.oakD, { at: [0, y, r + 0.03], b: 0 }).box(0.98, 0.08, 0.26, T.oak, { at: [0, y - 0.62, r + 0.12] }); });
  // cap
  k.hoop(1.6, 2.1, 0.16, T.oakD, { at: [0, 8.98, 0], seg: 26, keep: true }); coneRoof(k, 2.2, 9.1, 0.12, 11.2, 9, ['#a8472f', '#b85539', '#96402b'], { tile: 0.36, curve: 1.35 }); k.lathe([[0.16, 11.1], [0.1, 11.3], [0.04, 11.4], [0.03, 11.9], [0, 11.9]], T.iron, { seg: 8 });
  k.mover('vane', [0, 11.9, 0], () => { k.sphere(0.07, T.brass, { seg: 8 }).rod([0, 0.1, -0.45], [0, 0.1, 0.5], 0.02, T.iron).slab([[0, 0], [0.18, -0.12], [0.18, 0.12]], 0.02, T.iron, { at: [0, 0.1, 0.62], rot: [0, PI / 2, 0] }).slab([[0, 0], [0.12, 0.2], [0.34, 0.24], [0.4, 0.06], [0.2, -0.04]], 0.02, T.iron, { at: [0, 0.1, -0.2], rot: [0, PI / 2, 0] }); }, { range: 90 });
  // axle + sails
  k.g([0, 8.55, 1.75], [-0.08, 0, 0], () => { k.box(0.75, 0.75, 0.7, T.oakD, { at: [0, -0.37, -0.05], b: 0.05 }); k.cyl(0.17, 0.15, 1.3, T.oak, { rot: [PI / 2, 0, 0], at: [0, 0, 0], seg: 10 });
    k.mover('sails', [0, 0, 1.25], () => { k.cyl(0.3, 0.22, 0.3, T.oakD, { rot: [PI / 2, 0, 0], at: [0, 0, -0.12], seg: 12, keep: true }).sphere(0.13, T.iron, { at: [0, 0, 0.2], seg: 8 });
      for (let i = 0; i < 4; i++) k.g([0, 0, 0], [0, 0, i * PI / 2 + 0.35], () => { const L = 4.25, W = 0.95; k.box(0.13, L, 0.11, T.oak, { keep: true }); 
        const bars = [11, 6, 3][k.lod]; for (let j = 0; j <= bars; j++) k.box(W + 0.1, 0.05, 0.05, T.oak, { at: [W / 2 - 0.02, 0.75 + (j / bars) * (L - 0.85), 0.02], b: 0.008, keep: true }); for (const x of [W * 0.5, W]) k.box(0.05, L - 0.8, 0.05, T.oak, { at: [x, 0.75, 0.02], b: 0.008, keep: true }); k.box(0.2, L - 0.8, 0.03, T.oak, { at: [-0.14, 0.75, 0.03], keep: k.lod < 2 });
        k.sheet((u, v) => [0.07 + u * (W - 0.09), 0.8 + v * (L - 0.95), 0.06 + 0.12 * Math.sin(u * PI) * Math.sin(v * PI)], 3, 5, cloth('#f0e2c2'), { double: true, uv: (u, v) => [u, v * 3], keep: true }); }); }, { range: 400 }); });
  for (const s of [-1, 1]) lantern(k, [s * 0.95, 1.85, 2.85], 0.2); k.light([0.95, 2.2, 2.95], { range: 7, intensity: 0.7 }); k.light([-0.95, 2.2, 2.95], { range: 1, intensity: 0 });
});

function pavilion(k, R, n, H, top, o) {
  const f = o.floor; k.lathe([[0, 0], [R, 0], [R, f - 0.06], [R - 0.03, f - 0.05]], T.stone, { seg: n * 2, keep: true }).lathe([[R + 0.06, f - 0.07], [R + 0.06, f], [0, f]], T.oakL, { seg: n * 2, keep: true });
  const a0 = PI / n, pr = R - 0.22;
  k.ring(n, (i) => { const open = o.open.includes(i); k.box(0.15, H - f, 0.15, o.post, { at: [0, f, pr], b: 0.02, keep: true }).box(0.24, 0.12, 0.24, o.post, { at: [0, f, pr] }).box(0.24, 0.1, 0.24, o.post, { at: [0, H - 0.1, pr] });
    k.g([0, 0, 0], [0, PI / n, 0], () => { const ap = pr * Math.cos(PI / n), w = 2 * pr * Math.sin(PI / n) - 0.15; k.box(w + 0.18, 0.18, 0.13, o.post, { at: [0, H - 0.05, ap] });
      if (k.lod < 2) for (const s of [-1, 1]) k.tube([[s * w / 2, H - 0.6, ap], [s * w * 0.42, H - 0.25, ap], [s * w * 0.2, H - 0.06, ap]], 0.03, o.post, { curve: 4, seg: 5 });
      if (!open) { k.box(w, 0.07, 0.09, o.rail, { at: [0, f + 0.8, ap] }).box(w, 0.05, 0.06, o.rail, { at: [0, f + 0.12, ap] }); const m = [Math.round(w / 0.17), 5, 0][k.lod]; for (let j = 0; j < m; j++) { const x = -w / 2 + (w * (j + 0.5)) / m; k.box(0.045, 0.66, 0.045, o.rail, { at: [x, f + 0.15, ap], b: 0.006, keep: true }); } if (o.seat) { k.box(w * 0.94, 0.05, 0.36, T.honey, { at: [0, f + 0.4, ap - 0.24] }).box(w * 0.8, 0.38, 0.05, T.oakD, { at: [0, f, ap - 0.24] }); } } }); }, a0);
  k.hoop(R - 0.35, R + 0.05, 0.1, T.oakD, { at: [0, H + 0.1, 0], seg: 24, keep: true });
}
def('gazebo', (k) => {
  pavilion(k, 2.52, 6, 2.55, 4, { floor: 0.15, open: [5], post: T.oak, rail: T.oak, seat: true });
  coneRoof(k, 2.5, 2.7, 0.35, 3.72, 8, ['#b14b34', '#c05a40', '#a0412c'], { tile: 0.28 }); k.cyl(0.36, 0.3, 0.12, T.oakD, { at: [0, 3.68, 0], seg: 10 }).lathe([[0.3, 3.78], [0.05, 3.95], [0.02, 4.0], [0, 4.0]], paint('#b14b34'), { seg: 10 });
  lantern(k, [0, 2.1, 0], 0.22); k.rod([0, 2.4, 0], [0, 3.6, 0], 0.01, T.iron); k.light([0, 2.2, 0], { range: 8, intensity: 0.9 });
  
});
def('bandstand', (k) => {
  pavilion(k, 2.97, 8, 2.9, 4, { floor: 0.35, open: [0, 6, 7], post: paint('#f1ead8'), rail: paint('#f1ead8') });
  k.box(2.0, 0.17, 0.34, T.stoneL, { at: [0, 0, 2.86], b: 0.02 });
  coneRoof(k, 3.0, 3.05, 0.5, 4.0, 8, ['#3f7f7a', '#4a8c86', '#376f6a'], { tile: 0.32 }); k.cyl(0.5, 0.42, 0.14, T.cream, { at: [0, 3.95, 0], seg: 12 }).lathe([[0.44, 4.08], [0.3, 4.2], [0.06, 4.28], [0.03, 4.36], [0, 4.4]], T.brass, { seg: 12 });
  if (k.lod < 2) k.ring(16, (i) => k.slab([[-0.28, 0], [0.28, 0], [0, -0.26]], 0.012, cloth(['#d9483b', '#f3e7c9', '#3f7f7a', '#f0b63c'][i % 4]), { at: [0, 2.94, 2.98], rot: [0, 0, 0] }), 0.1);
  k.ring(8, () => k.sphere(0.05, T.lamp, { at: [0, 2.72, 2.5], seg: 7, rings: 5 })); k.light([0, 2.6, 0], { range: 10, intensity: 1, halo: 0 }); k.light([0, 2.75, 2.5], { range: 4, intensity: 0.2, halo: 0.5 });
  // music stand + stool on the stage
  k.g([-1.0, 0.36, -0.9], [0, 0.5, 0], () => { k.ring(3, () => k.rod([0, 0.18, 0], [0, 0.0, 0.22], 0.012, T.iron)).rod([0, 0.1, 0], [0, 1.0, 0], 0.012, T.iron).box(0.42, 0.3, 0.02, T.iron, { at: [0, 0.98, 0], rot: [-0.35, 0, 0] }).box(0.34, 0.24, 0.008, T.white, { at: [0, 1.01, 0.02], rot: [-0.35, 0, 0] }); });
});
def('picnic_table', (k, p) => {
  const W = [T.honey, T.oak][p.v]; for (let i = 0; i < 5; i++) k.box(1.8, 0.045, 0.145, W, { at: [0, 0.73, -0.3 + i * 0.15], irr: 0.006 });
  for (const s of [-1, 1]) { for (let i = 0; i < 2; i++) k.box(1.8, 0.045, 0.14, W, { at: [0, 0.405, s * (0.58 + i * 0.148)], irr: 0.006 }); for (const x of [-0.62, 0.62]) k.bar([x, 0.72, s * 0.2], [x, 0, s * 0.62], 0.05, 0.1, T.oakD); }
  for (const x of [-0.62, 0.62]) k.box(0.05, 0.09, 1.52, T.oakD, { at: [x + 0.05, 0.31, 0] }).box(0.05, 0.08, 0.72, T.oakD, { at: [x + 0.05, 0.65, 0] }); k.bar([-0.6, 0.38, 0], [0, 0.7, 0], 0.05, 0.07, T.oakD).bar([0.6, 0.38, 0], [0, 0.7, 0], 0.05, 0.07, T.oakD);
  if (p.v === 0) { k.sheet((u, v) => [-0.35 + u * 0.7, 0.782, -0.38 + v * 0.76], 1, 1, cloth('#e25a4a'), { flip: true }); k.g([0.12, 0.785, 0.02], null, () => { k.lathe([[0, 0], [0.13, 0], [0.17, 0.12], [0.15, 0.12], [0.12, 0.02]], cloth('#c79a5a'), { seg: 12, s: [1.2, 1, 0.8] }); for (let i = 0; i < 5; i++) k.sphere(0.045, plain(['#d23a2c', '#8fbf3f'][i % 2]), { at: [Math.cos(i * 1.26) * 0.08, 0.1, Math.sin(i * 1.26) * 0.05], seg: 7, rings: 5 }); }); }
}, { variants: 2 });
def('chess_table_out', (k) => {
  k.lathe([[0, 0], [0.24, 0], [0.22, 0.06], [0.1, 0.12], [0.08, 0.6], [0.16, 0.7], [0, 0.7]], T.stone, { seg: 12, keep: true }).box(0.74, 0.065, 0.74, T.stoneL, { at: [0, 0.69, 0], b: 0.02, keep: true }).text('', 0.56, 0.56, { at: [0, 0.7565, 0], rot: [-PI / 2, 0, 0], style: 'chess', res: 128 });
  for (const s of [-1, 1]) k.g([s * 0.6, 0, 0], null, () => k.lathe([[0, 0], [0.16, 0], [0.13, 0.05], [0.1, 0.3], [0.19, 0.39], [0.2, 0.45], [0, 0.45]], T.stone, { seg: 14, keep: true }));
  if (k.lod < 2) { const c = 0.07, P = [['r', -3.5, -3.5], ['k', 0.5, -3.5], ['q', -0.5, -2.5], ['b', 1.5, -1.5], ['p', -3.5, -2.5], ['p', -2.5, -2.5], ['p', -0.5, 0.5], ['p', 2.5, -2.5], ['p', 3.5, -1.5]]; for (const s of [1, -1]) for (const [t, x, z] of P) { const m = s > 0 ? plain('#f3e4c2', { r: 0.4 }) : plain('#3a251a', { r: 0.4 }), h = { p: 0.05, r: 0.06, b: 0.075, q: 0.09, k: 0.095 }[t]; k.g([x * c * s, 0.757, z * c * s], null, () => { k.lathe([[0, 0], [0.022, 0], [0.018, 0.01], [0.009, h * 0.5], [0.014, h * 0.7], [0.012, h * 0.9], [0, h]], m, { seg: 7, crease: 0.2, keep: !k.lod }); }); } }
});
const GOODS = { vegetables: 0, fruit: 1, fruits: 1, fish: 2, bread: 3, bakery: 3 };
def('market_stall', (k, p) => {
  if (p.goods in GOODS) p.v = GOODS[p.goods];
  const C = [['#d9443a', '#f8efdc'], ['#3f8a58', '#f8efdc'], ['#2f6ea8', '#f8efdc'], ['#e59a2c', '#f8efdc']][p.v].map((c, i) => [p.color, p.color2][i] || c);
  for (const x of [-1.2, 1.2]) { k.box(0.09, 2.5, 0.09, T.oakD, { at: [x, 0, -0.72], keep: true }).box(0.09, 2.1, 0.09, T.oakD, { at: [x, 0, 0.55], keep: true }); k.bar([x, 2.42, -0.75], [x, 2.0, 0.86], 0.06, 0.06, T.oakD); }
  k.bar([-1.25, 2.46, -0.74], [1.25, 2.46, -0.74], 0.07, 0.07, T.oakD).bar([-1.25, 2.05, 0.86], [1.25, 2.05, 0.86], 0.05, 0.05, T.oakD); awning(k, 2.6, 2.58, -0.82, 2.12, 0.89, C[1], C[0], 10, { sag: 0.03 });
  planks(k, 2.3, 0.62, 4, 0.035, T.oak, { at: [0, 0.08, 0.5], uneven: 0.015 }); for (const s of [-1, 1]) planks(k, 1.1, 0.62, 4, 0.035, T.oak, { at: [s * 1.17, 0.08, -0.03], rot: [0, PI / 2, 0] });
  k.box(2.5, 0.05, 0.72, T.honey, { at: [0, 0.72, -0.05] }).box(2.5, 0.05, 0.5, T.honey, { at: [0, 0.62, 0.42], rot: [0.35, 0, 0] });
  const goods = [['tomato', 'cabbage', 'carrot', 'greenapple', 'potato', 'apple', 'cucumber', 'orange'], ['apple', 'lemon', 'plum', 'orange', 'pumpkin', 'greenapple', 'beet', 'onion'], ['fish', 'fish', 'lemon', 'fish', 'eggs', 'fish', 'cucumber', 'eggs'], ['bread', 'bread', 'eggs', 'bread', 'potato', 'bread', 'apple', 'bread']][p.v];
  for (let i = 0; i < 4; i++) { const x = -0.93 + i * 0.62; k.g([x, 0.68, 0.43], [0.35, 0, 0], () => { tray(k, 0.56, 0.42); produce(k, [0, 0.03, 0], 0.48, 0.34, goods[i]); }); k.g([x, 0.77, -0.1], null, () => { tray(k, 0.56, 0.4); produce(k, [0, 0.03, 0], 0.48, 0.32, goods[i + 4]); }); if (k.lod < 2) k.g([x + 0.18, 0.86, 0.27], [-0.25, 0, 0], () => { k.text(['6 мон.', '4 мон.', '8 мон.', '3 мон.'][i], 0.15, 0.09, { style: 'chalk', res: 48 }); k.box(0.17, 0.11, 0.008, T.oakD, { at: [0, -0.055, -0.006], b: 0 }); }); }
  k.box(1.5, 0.3, 0.035, T.oakD, { at: [0, 0.24, 0.525] }).text(p.text || p.name || ['ОВОЧІ', 'ФРУКТИ', 'РИБА', 'ВИПІЧКА'][p.v], 1.42, 0.24, { at: [0, 0.39, 0.5435], style: 'board', bg: '#5a3720', fg: '#ffe2a6', res: 96 });
  k.g([0.72, 1.9, 0.6], null, () => { k.rod([0, 0, 0], [0, 0.18, 0], 0.006, T.iron).cyl(0.1, 0.02, 0.05, T.brass, { at: [0, -0.35, 0], seg: 10 }).cyl(0.07, 0.07, 0.16, T.brass, { at: [0, -0.16, -0.08], rot: [PI / 2, 0, 0], seg: 12 }); k.ring(3, () => k.rod([0, -0.1, 0], [0, -0.32, 0.09], 0.003, T.iron)); });
  crate(k, [-1.0, 0, -0.5], 0.42, 0.34, 0.36, { open: true }); sack(k, [0.95, 0, -0.55], 0.36, 0.5); 
  k.sphere(0.05, T.lamp, { at: [-0.7, 1.9, 0.5], seg: 7 }).rod([-0.7, 1.94, 0.5], [-0.7, 2.1, 0.5], 0.005, T.iron); k.light([0, 1.85, 0.4], { range: 6, intensity: 0.6, halo: 0.5 });
}, { variants: 4 });
function tray(k, w, d) { const W = T.oakL; k.box(w, 0.02, d, W, { b: 0 }); for (const s of [-1, 1]) { k.box(w, 0.1, 0.018, W, { at: [0, 0, s * (d / 2 - 0.009)], b: 0.004 }); k.box(0.018, 0.1, d, W, { at: [s * (w / 2 - 0.009), 0, 0], b: 0.004 }); } }
def('cafe_table', (k, p) => {
  k.lathe([[0, 0.02], [0.05, 0.02], [0.035, 0.08], [0.025, 0.4], [0.035, 0.66], [0.08, 0.71], [0, 0.71]], T.iron, { seg: 10, keep: true }); k.ring(3, () => k.tube([[0, 0.12, 0.02], [0, 0.1, 0.16], [0, 0.02, 0.3]], 0.016, T.iron, { curve: 4, seg: 6 }));
  k.lathe([[0, 0.71], [0.44, 0.71], [0.5, 0.715], [0.5, 0.74], [0.485, 0.75], [0, 0.75]], p.v ? T.honey : T.stoneL, { seg: 24, keep: true }); k.hoop(0.495, 0.505, 0.022, T.brass, { at: [0, 0.716, 0], seg: 24 });
  if (p.v === 0 && k.lod < 2) { pot(k, [0, 0.75, 0], 0.06, 0.09, plain('#e9e2d2')); if (k.winter) { k.winter = false; for (let i = 0; i < 4; i++) k._sprig([0, 0.83, 0], [Math.cos(i * 1.6), 1.1, Math.sin(i * 1.6)], 0.15); k._berries([0, 0.96, 0], 4, 0.05); k.winter = true; } k.g([0, 0.85, 0], null, () => { for (let i = 0; i < 6; i++) k.flower([Math.cos(i) * 0.03, 0.06 + (i % 2) * 0.03, Math.sin(i) * 0.03], 0.028, plain(FLOWERS.rose[i % 4]), [Math.cos(i) * 0.5, 1, Math.sin(i) * 0.5]); }); }
  if (p.v === 1 && k.lod < 2) { k.g([0.18, 0.75, 0.1], null, () => k.lathe([[0, 0], [0.085, 0.004], [0.09, 0.012], [0, 0.01]], T.white, { seg: 12, keep: true }).lathe([[0, 0.012], [0.025, 0.012], [0.042, 0.06], [0.036, 0.06], [0.03, 0.05], [0, 0.05]], T.white, { seg: 12, keep: true })); }
}, { variants: 2 });
def('cafe_chair', (k, p) => {
  const F = [T.iron, paint('#3f7f6b'), paint('#e9e2d2')][p.v], S = [T.honey, T.oakL, T.oak][p.v];
  for (const s of [-1, 1]) { k.tube([[s * 0.19, 0, 0.21], [s * 0.18, 0.43, 0.17]], 0.012, F).tube([[s * 0.19, 0, -0.22], [s * 0.18, 0.43, -0.17], [s * 0.17, 0.72, -0.2], [s * 0.1, 0.87, -0.215], [0, 0.885, -0.215]], 0.012, F, { curve: 4 }); }
  k.lathe([[0, 0.42], [0.2, 0.42], [0.22, 0.435], [0.21, 0.455], [0, 0.45]], S, { seg: 16, keep: true }); k.hoop(0.205, 0.225, 0.02, F, { at: [0, 0.415, 0], seg: 16 });
  if (k.lod < 2) { k.tube([[0, 0.45, -0.18], [-0.09, 0.62, -0.195], [0, 0.78, -0.21], [0.09, 0.62, -0.195], [0, 0.45, -0.18]], 0.008, F, { curve: 4, seg: 5 }); k.tube([[-0.17, 0.2, 0.19], [0, 0.24, 0.0], [0.17, 0.2, -0.19]], 0.007, F, { curve: 3, seg: 5 }).tube([[0.17, 0.2, 0.19], [0, 0.24, 0.0], [-0.17, 0.2, -0.19]], 0.007, F, { curve: 3, seg: 5 }); }
}, { variants: 3 });
def('parasol', (k, p) => {
  const C = [['#d9443a', '#f8efdc'], ['#f8efdc', '#e8b24a'], ['#3f8a7a', '#f8efdc']][p.v].map((c, i) => [p.color, p.color2][i] || c), n = 8, R = 1.18;
  k.lathe([[0, 0], [0.24, 0], [0.24, 0.06], [0.06, 0.1], [0.05, 0.3], [0.024, 0.32]], T.stoneD, { seg: 14, keep: true }).cyl(0.022, 0.02, 2.4, T.oakL, { seg: 8, keep: true }).sphere(0.04, T.oakD, { at: [0, 2.56, 0], seg: 8 });
  for (let i = 0; i < n; i++) { const a = (i / n) * PI * 2, b = ((i + 1) / n) * PI * 2, m = cloth(C[i % 2]); const f = (u, v) => { const t = a + (b - a) * u, r = R * v * (1 - 0.05 * Math.sin(u * PI)), y = 2.52 - 0.5 * v * v - 0.12 * v + Math.sin(u * PI) * 0.0 - (0.04 * Math.sin(u * PI)) * v; return [Math.sin(t) * r, y, Math.cos(t) * r]; }; k.sheet(f, 3, 4, m, { double: true, uv: (u, v) => [u * v, v], keep: true, minU: 1 }); k.sheet((u, v) => { const q = f(u, 1); return [q[0], q[1] - v * (0.1 + 0.04 * Math.sin(u * PI)), q[2]]; }, 3, 1, m, { double: true, uv: (u, v) => [u, v * 0.2], swayF: (u, v) => v * 0.08, keep: true }); if (!k.lod) k.bar([Math.sin(a) * 0.03, 2.05, Math.cos(a) * 0.03], [Math.sin(a) * 0.62, 2.3, Math.cos(a) * 0.62], 0.012, 0.012, T.oakL, { b: 0 }); }
  k.cyl(0.04, 0.04, 0.08, T.brass, { at: [0, 2.0, 0], seg: 8 });
}, { variants: 3 });

const PAL = [FLOWERS.mixed, FLOWERS.rose, FLOWERS.warm, FLOWERS.cool, FLOWERS.spring];
def('flower_cart', (k, p) => {
  const W = p.v ? T.honey : T.oak; planks(k, 1.24, 0.72, 5, 0.03, W, { at: [0.08, 0.5, -0.36 + 0], rot: [PI / 2, 0, 0] });
  for (const s of [-1, 1]) { k.g([0.08, 0.5, s * 0.37], [s * 0.18, 0, 0], () => planks(k, 1.34, 0.32, 2, 0.03, W)); k.bar([-0.9, 0.62, s * 0.26], [0.75, 0.46, s * 0.3], 0.05, 0.06, T.oakD); }
  for (const s of [-1, 1]) k.g([0.08 + s * 0.65, 0.5, 0], [0, PI / 2, s * 0], () => planks(k, 0.76, 0.3, 2, 0.03, W)); for (const x of [-0.56, 0.08, 0.72]) for (const s of [-1, 1]) k.box(0.05, 0.38, 0.03, T.oakD, { at: [x, 0.48, s * 0.42], rot: [s * 0.18, 0, 0] });
  for (const s of [-1, 1]) cartWheel(k, [0.26, 0.37, s * 0.44], 0.37, 0.07, { wood: T.oakD, spokes: 10, z: true });
  k.box(0.06, 0.45, 0.06, T.oakD, { at: [-0.52, 0, 0.24] }).box(0.06, 0.45, 0.06, T.oakD, { at: [-0.52, 0, -0.24] }).bar([-0.9, 0.62, -0.28], [-0.9, 0.62, 0.28], 0.05, 0.05, T.oakD);
  const cs = PAL[p.v]; k.box(1.2, 0.2, 0.66, T.soil, { at: [0.08, 0.52, 0], b: 0 });
  for (let i = 0; i < 3; i++) k.foliage([-0.32 + i * 0.4, 0.86, (i % 2 ? -0.05 : 0.05)], 0.33, 0.33 + (i === 1 ? 0.08 : 0), 0.36, { n: 46, flowers: 30, colors: cs, r: 0.052, leaf: 0.1, low: 0, wide: 1.35 });
  if (k.lod < 2) for (let i = 0; i < 12; i++) { const s = i % 2 ? 1 : -1, x = -0.5 + (i / 11) * 1.15; k.leaf([x, 0.82, s * 0.4], [0.1, -0.5, s], 0.18, 0.08, leafm('#6da343'), { n: [0, 0.4, s] }); k.flower([x, 0.8, s * 0.47], 0.04, plain(cs[i % cs.length], { sway: 0.03 }), [0, 0.3, s]); }
}, { variants: 3 });
def('hand_cart', (k, p) => {
  const W = T.oak; planks(k, 1.1, 0.68, 5, 0.03, W, { at: [0.1, 0.46, -0.34], rot: [PI / 2, 0, 0] }); for (const s of [-1, 1]) { k.g([0.1, 0.46, s * 0.35], [s * 0.1, 0, 0], () => planks(k, 1.14, 0.28, 2, 0.028, W)); k.bar([-0.86, 0.6, s * 0.22], [0.66, 0.42, s * 0.28], 0.05, 0.06, T.oakD); cartWheel(k, [0.22, 0.34, s * 0.42], 0.34, 0.06, { wood: T.oakD, z: true }); } k.g([0.66, 0.46, 0], [0, PI / 2, 0], () => planks(k, 0.7, 0.28, 2, 0.028, W)); k.box(0.05, 0.42, 0.05, T.oakD, { at: [-0.4, 0, 0.2] }).box(0.05, 0.42, 0.05, T.oakD, { at: [-0.4, 0, -0.2] });
  if (p.load === 'flowers') { for (let i = 0; i < 3; i++) k.foliage([-0.26 + i * 0.36, 0.74, 0], 0.27, 0.26, 0.32, { n: 40, flowers: 26, colors: PAL[i], r: 0.05, low: 0, wide: 1.35 }); } else if (p.v === 0) { k.g([0.1, 0.49, 0], null, () => { produce(k, [-0.26, 0, 0], 0.46, 0.6, 'pumpkin'); produce(k, [0.26, 0.05, 0], 0.46, 0.58, 'cabbage'); }); } else { sack(k, [-0.15, 0.48, 0.08], 0.42, 0.46, { rot: [0, 0.4, 0] }); sack(k, [0.33, 0.48, -0.06], 0.42, 0.5, { rot: [0, -0.3, 0] }); }
}, { variants: 2 });
def('barrel', (k, p) => { if (p.v === 2) { barrel(k, [0, 0, 0], 0.32, 0.8, { fill: T.soil }); k.foliage([0, 0.84, 0], 0.3, 0.2, 0.3, { n: 34, flowers: 22, colors: FLOWERS.mixed, r: 0.045, low: 0 }); return; } barrel(k, [0, 0, 0], 0.32, 0.9, { wood: p.v ? T.oakD : T.oak }); if (p.v === 1) k.cyl(0.02, 0.025, 0.12, T.brass, { at: [0, 0.18, 0.3], rot: [PI / 2, 0, 0], seg: 7 }).box(0.05, 0.02, 0.02, T.brass, { at: [0, 0.2, 0.38] }); }, { variants: 3 });
def('crate', (k, p) => { if (p.v === 1) { crate(k, [0, 0, 0], 0.7, 0.42, 0.6, { open: true, brace: false }); produce(k, [0, 0.33, 0], 0.58, 0.48, 'apple'); } else if (p.v === 2) { crate(k, [0, 0, 0], 0.7, 0.42, 0.6, { open: true, brace: false, wood: T.oakL }); produce(k, [0, 0.3, 0], 0.58, 0.48, 'cabbage'); } else crate(k, [0, 0, 0], 0.7, 0.6, 0.6); }, { variants: 3 });
def('crate_stack', (k, p) => { crate(k, [-0.32, 0, 0.02], 0.7, 0.6, 0.6, { rot: [0, 0.08, 0] }); crate(k, [0.38, 0, -0.08], 0.62, 0.55, 0.56, { rot: [0, -0.12, 0], wood: T.oakL }); crate(k, [-0.05, 0.6, -0.02], 0.66, 0.52, 0.54, { rot: [0, 0.3, 0], wood: T.oak }); if (p.v) { sack(k, [0.45, 0.55, -0.1], 0.4, 0.42, { rot: [0, 0.6, 0] }); } else { crate(k, [0.45, 0.56, -0.08], 0.42, 0.26, 0.36, { open: true, brace: false, wood: T.oakL, rot: [0, 0.2, 0] }); produce(k, [0.45, 0.76, -0.08], 0.32, 0.26, 'tomato', { rot: [0, 0.2, 0] }); } }, { variants: 2 });
def('sacks', (k, p) => { sack(k, [-0.2, 0, 0.05], 0.44, 0.62, { rot: [0, 0.3, 0.04] }); sack(k, [0.22, 0, -0.06], 0.46, 0.58, { rot: [0, -0.5, -0.05], mat: cloth('#b79468', { j: 0.08 }) }); k.g([0.12, 0.0, 0.2], [0, 0.2, 0], () => { k.lathe([[0, 0], [0.15, 0], [0.19, 0.08], [0.18, 0.26], [0.2, 0.3], [0.17, 0.31], [0.15, 0.26], [0, 0.25]], T.burlap, { seg: 11, crease: 0.1 }); produce(k, [0, 0.2, 0], 0.26, 0.26, p.v ? 'onion' : 'potato'); }); }, { variants: 2 });
def('planter', (k, p) => {
  if (p.v === 0) { k.box(0.84, 0.42, 0.84, T.stone, { tx: 1.06, tz: 1.06, b: 0.025, irr: 0.01, keep: true }).box(0.9, 0.07, 0.9, T.stoneL, { at: [0, 0.4, 0], b: 0.02 }); } else { for (let i = 0; i < 4; i++) k.g([0, 0, 0], [0, i * PI / 2, 0], () => { planks(k, 0.8, 0.4, 3, 0.03, T.oak, { at: [0, 0.04, 0.4] }); k.box(0.08, 0.48, 0.08, T.oakD, { at: [0.4, 0, 0.4] }); }); }
  k.box(0.78, 0.05, 0.78, T.soil, { at: [0, 0.4, 0], b: 0 }); k.foliage([0, 0.48, 0], 0.4, 0.22, 0.4, { n: 60, flowers: 34, colors: PAL[p.v + (p.v ? 1 : 0)], r: 0.05, low: 0.02 });
}, { variants: 3 });
def('flower_pot', (k, p) => {
  const M = [plain('#bf6a42', { d: 4, r: 0.85 }), T.stoneL, plain('#4f7fa0', { r: 0.35, d: 4 })][p.v]; pot(k, [0, 0, 0], 0.23, 0.38, M);
  if (p.v === 1) { k.cyl(0.02, 0.016, 0.16, T.bark, { at: [0, 0.32, 0], seg: 6 }); k.foliage([0, 0.52, 0], 0.18, 0.18, 0.18, { n: 70, flowers: 0, leaf: 0.06, low: -1 }); } else k.foliage([0, 0.43, 0], 0.23, 0.2, 0.23, { n: 34, flowers: 20, colors: PAL[p.v], r: 0.042, low: 0 });
}, { variants: 3 });
def('boat', (k, p) => {
  const L = 3.5, H = T.oak; k.mover('hull', [0, 0, 0], () => {
    const W = (t) => 0.7 * Math.pow(Math.sin(Math.min(1, (t * 0.86 + 0.14)) * PI), 0.55) * (t > 0.97 ? 0.6 : 1), Y = (t) => 0.46 + 0.32 * Math.pow(Math.abs(t * 2 - 1), 2.4), Kz = (t) => -L / 2 + L * t;
    const wt = (t) => { const s = Math.sin(PI * (0.12 + 0.88 * t)); return 0.72 * Math.pow(Math.max(0, s), 0.6) + 0.02; };
    const shell = (inn) => (u, v) => { const a = (u - 0.5) * 2, w = wt(v) - inn, yt = Y(v), kY = 0.03 + 0.22 * Math.pow(Math.abs(v * 2 - 1), 4) + inn; const c = Math.sign(a) * Math.pow(Math.abs(a), 0.62); return [c * w * (0.55 + 0.45 * Math.pow(Math.abs(a), 1.5)) , kY + (yt - kY) * Math.pow(Math.abs(a), 1.9), Kz(v)]; };
    k.sheet(shell(0), 12, 16, H, { uv: (u, v) => [v * L, u * 2.0], keep: true, flip: true, minU: 6, shade: (u) => 0.82 + 0.25 * (Math.abs(Math.sin(u * PI * 7)) > 0.22 ? 1 : 0.1) }); k.sheet(shell(0.035), 12, 16, wood('#b57f4c'), { uv: (u, v) => [v * L, u * 2.0], keep: true, minU: 6 });
    for (const s of [-1, 1]) { const pt = []; for (let i = 0; i <= 8; i++) { const v = i / 8; pt.push([s * (wt(v) - 0.01), Y(v) + 0.01, Kz(v)]); } k.tube(pt, 0.032, T.oakD, { curve: 2, seg: 6, keep: true }); }
    for (const [t, y] of [[0.28, 0.36], [0.52, 0.34], [0.78, 0.4]]) k.box(wt(t) * 1.62, 0.04, 0.24, T.honey, { at: [0, y, Kz(t)] }); k.g([0, 0.1, -0.1], null, () => { for (let i = -1; i < 2; i++) k.box(0.18, 0.02, 2.0, T.oakL, { at: [i * 0.2, 0.02, 0] }); }); k.box(0.07, 0.62, 0.09, T.oakD, { at: [0, 0.26, L / 2 - 0.04], rot: [-0.2, 0, 0] }).box(0.52, 0.34, 0.04, T.oakD, { at: [0, 0.4, -L / 2 + 0.03] });
    for (const s of [-1, 1]) k.g([s * 0.34, 0.45, -0.25], [0, s * -0.12, 0], () => { k.rod([0, 0, 1.05], [0, 0.02, -0.75], 0.022, T.oakL).box(0.13, 0.025, 0.5, T.oakL, { at: [0, 0.01, -0.95], tx: 0.8 }); k.hoop(0.03, 0.045, 0.03, T.iron, { at: [s * 0.3, 0.05, 0.1] }); }); coil(k, [0, 0.42, 1.15], 0.12, 3); if (p.v) { k.g([0.05, 0.1, -1.1], null, () => bucketG(k, [0, 0, 0], 0.12, 0.2)); } }, { range: 160 });
}, { variants: 2 });
def('fishing_spot', (k) => {
  k.box(0.07, 0.62, 0.07, T.oakD, { at: [0.12, 0, 0.1], irr: 0.01 }).bar([0.12, 0.6, 0.1], [0.06, 0.74, 0.12], 0.035, 0.035, T.oakD).bar([0.12, 0.6, 0.1], [0.18, 0.74, 0.12], 0.035, 0.035, T.oakD); k.tube([[0.16, 0.12, -0.28], [0.12, 0.72, 0.1], [0.08, 1.12, 0.36], [0.02, 1.38, 0.62]], 0.016, T.oakL, { curve: 4, r1: 0.005, seg: 6, keep: true }).tube([[0.02, 1.38, 0.62], [0.01, 1.0, 0.74], [0, 0.2, 0.8]], 0.0025, T.white, { curve: 3, seg: 3 }); k.g([0.15, 0.34, -0.14], [0, 0, PI / 2], () => k.hoop(0.02, 0.05, 0.05, T.iron, { seg: 10 })); k.sphere(0.03, paint('#e2402e'), { at: [0, 0.2, 0.8], seg: 7 });
  bucketG(k, [-0.16, 0, -0.08], 0.13, 0.22, 1); k.g([-0.16, 0.16, -0.08], [0.6, 0, 0.3], () => produce(k, [0, 0, 0], 0.12, 0.2, 'fish')); k.box(0.24, 0.12, 0.15, paint('#3f7a5a'), { at: [-0.12, 0, 0.2] }).box(0.25, 0.03, 0.16, paint('#e0a83a'), { at: [-0.12, 0.12, 0.2] });
});
def('arch_gate', (k, p) => {
  for (const s of [-1, 1]) { for (const z of [-0.2, 0.2]) k.box(0.09, 2.2, 0.09, T.white, { at: [s * 1.1, 0, z], keep: true }); k.box(0.16, 0.12, 0.5, T.stone, { at: [s * 1.1, 0, 0] }); if (k.lod < 2) for (let i = 0; i < 7; i++) k.box(0.03, 0.03, 0.4, T.white, { at: [s * 1.1, 0.35 + i * 0.27, 0], b: 0 }); }
  for (const z of [-0.2, 0.2]) k.tube(Array.from({ length: 9 }, (_, i) => { const a = (i / 8) * PI; return [Math.cos(a) * 1.1, 2.18 + Math.sin(a) * 0.62, z]; }), 0.045, T.white, { seg: 6, curve: 2, keep: true }); if (k.lod < 2) for (let i = 1; i < 10; i++) { const a = (i / 10) * PI; k.box(0.03, 0.03, 0.42, T.white, { at: [Math.cos(a) * 1.1, 2.18 + Math.sin(a) * 0.62, 0], b: 0 }); }
  const cs = [FLOWERS.rose, FLOWERS.spring][p.v]; for (let i = 0; i < 17; i++) { const t = i / 16, a = t * PI, up = i < 5 ? i / 5 : i > 11 ? (16 - i) / 5 : 1; const P = i < 5 ? [1.1, 0.35 + i * 0.4, 0] : i > 11 ? [-1.1, 0.35 + (16 - i) * 0.4, 0] : [Math.cos(((i - 4) / 8) * PI) * 1.12, 2.2 + Math.sin(((i - 4) / 8) * PI) * 0.62, 0]; k.foliage(P, 0.17, 0.27, 0.27, { n: 22, flowers: 8, colors: cs, r: 0.05, leaf: 0.1, low: -1 }); }
  if (p.text) { k.box(1.1, 0.3, 0.05, T.oakD, { at: [0, 2.2, 0.27], b: 0.012 }); for (const x of [-0.4, 0.4]) k.rod([x, 2.5, 0.27], [x, 2.76, 0.24], 0.008, T.iron); k.text(p.text, 1.0, 0.23, { at: [0, 2.35, 0.297], style: 'board', bg: '#5a3720', fg: '#ffe2a6', res: 96 }); }
}, { variants: 2 });
def('pergola_out', (k, p) => {
  for (const x of [-1.75, 1.75]) for (const z of [-0.95, 0.95]) { k.box(0.24, 0.35, 0.24, T.stone, { at: [x, 0, z], irr: 0.02 }).box(0.13, 2.1, 0.13, T.oak, { at: [x, 0.33, z], keep: true }); if (k.lod < 2) k.bar([x, 1.95, z], [x - Math.sign(x) * 0.42, 2.38, z], 0.07, 0.07, T.oak); }
  for (const z of [-0.95, 0.95]) k.box(4.0, 0.15, 0.1, T.oakD, { at: [0, 2.4, z], keep: true }); for (let i = 0; i < 9; i++) k.box(0.07, 0.12, 2.4, T.oak, { at: [-1.8 + i * 0.45, 2.55, 0], keep: true });
  for (let i = 0; i < 7; i++) k.foliage([-1.7 + i * 0.55, 2.62 + (i % 2) * 0.03, (i % 3 - 1) * 0.55], 0.36, 0.13, 0.4, { n: 22, flowers: 6, colors: p.v ? FLOWERS.warm : FLOWERS.cool, r: 0.05, leaf: 0.12, low: -0.6 }); for (const [x, z] of [[-1.75, 0.95], [1.75, -0.95]]) for (let i = 0; i < 4; i++) k.foliage([x, 0.6 + i * 0.5, z], 0.16, 0.36, 0.16, { n: 22, flowers: 4, colors: FLOWERS.cool, low: -1, leaf: 0.1 });
  if (k.lod < 2) for (let i = 0; i < 9; i++) k.g([-1.5 + i * 0.38, 2.42, (i % 3 - 1) * 0.6], null, () => { for (let j = 0; j < 7; j++) k.flower([Math.cos(j * 2.4) * 0.04 * (1 - j / 9), -j * 0.045, Math.sin(j * 2.4) * 0.04], 0.036, plain(p.v ? '#f3a23c' : ['#9a77d8', '#b699ea'][j % 2], { sway: 0.06 }), [Math.cos(j * 2.4), -0.2, Math.sin(j * 2.4)], { petals: 4 }); });
  for (let i = 0; i < 6; i++) k.sphere(0.03, T.lamp, { at: [-1.5 + i * 0.6, 2.36, 0.95], seg: 6, rings: 4 }); k.light([0, 2.3, 0.6], { range: 7, intensity: 0.6, halo: 0.5 });
}, { variants: 2 });
def('memorial_stone', (k, p) => {
  const S = stone(['#9aa0a3', '#a89d8f', '#8b9498'][p.v]), pr = [[-0.3, 0], [0.3, 0], [0.3, 0.72]]; for (let i = 1; i < 10; i++) { const a = (i / 10) * PI; pr.push([Math.cos(a) * 0.3, 0.72 + Math.sin(a) * 0.24]); } pr.push([-0.3, 0.72]);
  k.box(0.7, 0.12, 0.25, T.stoneD, { b: 0.02, irr: 0.012 }).slab(pr, 0.14, S, { at: [0, 0.11, 0], b: 0.02, smooth: 0.7, keep: true }); k.text(wrap(p.text || p.label || 'Пам’ятаємо'), 0.48, 0.44, { at: [0, 0.58, 0.0712], bg: ['#8f9699', '#9d9285', '#80898d'][p.v], fg: '#2b2d2f', style: 'serif', res: 160 });
  if (k.winter && k.lod < 2) { k.winter = false; for (const [x, a] of [[-0.18, -0.5], [-0.12, 0.3], [-0.15, 0]]) k._sprig([x, 0.13, 0.09], [a, 0.55, 0.45], 0.2); k._berries([-0.13, 0.27, 0.14], 4, 0.06); k.winter = true; }
  if (k.lod < 2) { for (let i = 0; i < 5; i++) { k.flower([-0.2 + i * 0.045, 0.16 + (i % 2) * 0.02, 0.1], 0.035, plain(FLOWERS.rose[i % 4]), [0, 0.8, 1]); k.leaf([-0.2 + i * 0.045, 0.12, 0.09], [0.4, 0.5, 0.6], 0.09, 0.04, leafm()); } k.cyl(0.03, 0.03, 0.06, glow('#e7452e', 0.5), { at: [0.2, 0.12, 0.09], seg: 8 }); }
}, { variants: 3 });
def('birdbath', (k, p) => { k.lathe([[0, 0], [0.26, 0], [0.25, 0.06], [0.14, 0.12], [0.1, 0.25], [0.085, 0.6], [0.13, 0.76], [0.36, 0.86], [0.4, 0.95], [0.4, 1.0], [0.37, 1.0], [0.3, 0.92], [0, 0.89]], T.stoneL, { seg: 20, crease: 0.55, keep: true }); if (p.w) { k.lathe([[0.4, 1.0], [0.36, 1.05], [0.2, 1.1], [0, 1.115]], T.snow, { seg: 16, crease: -1, keep: true }); return; } pool(k, 0.96, 0.345); k.g([0.27, 1.02, 0.2], [0, 0.7, 0], () => { k.sphere(1, plain('#5f7fae'), { s: [0.035, 0.035, 0.055], seg: 8 }).sphere(0.028, plain('#5f7fae'), { at: [0, 0.04, 0.045], seg: 7 }).sphere(1, plain('#e9935a'), { at: [0, -0.005, 0.03], s: [0.025, 0.025, 0.03], seg: 6 }).cyl(0.008, 0.001, 0.025, plain('#e8b23b'), { at: [0, 0.04, 0.07], rot: [PI / 2, 0, 0], seg: 5 }).box(0.03, 0.008, 0.06, plain('#46618c'), { at: [0, 0.0, -0.07] }); }); });
def('snowman', (k, p) => {
  if (!p.snow) { // out of season the spot is a painted tub with flowers
    barrel(k, [0, 0, 0], 0.42, 0.55, { fill: T.soil, wood: T.oakL }); k.foliage([0, 0.62, 0], 0.42, 0.32, 0.42, { n: 60, flowers: 36, colors: FLOWERS.mixed, r: 0.055, low: 0 }); return; }
  const S = T.snow; k.sphere(0.45, S, { at: [0, 0.38, 0], s: [1, 0.9, 1], seg: 18, rings: 10, keep: true }).sphere(0.32, S, { at: [0, 0.93, 0], seg: 16, keep: true }).sphere(0.24, S, { at: [0, 1.33, 0], seg: 14, keep: true });
  k.cyl(0.035, 0.004, 0.24, plain('#ee7e28'), { at: [0, 1.33, 0.21], rot: [PI / 2, 0, 0], seg: 8 }); for (const s of [-1, 1]) { k.sphere(0.028, T.black, { at: [s * 0.085, 1.4, 0.215], seg: 6 }); k.tube([[s * 0.28, 1.0, 0], [s * 0.42, 1.12, 0.03], [s * 0.45, 1.26, 0.03]], 0.014, T.bark, { r1: 0.007 }).tube([[s * 0.41, 1.11, 0.03], [s * 0.45, 1.13, 0.1]], 0.008, T.bark); } for (let i = 0; i < 5; i++) k.sphere(0.014, T.black, { at: [(i - 2) * 0.04, 1.245 - Math.cos((i - 2) * 0.5) * 0.02 + 0.01, 0.222], seg: 5, rings: 3 }); for (let i = 0; i < 3; i++) k.sphere(0.022, T.black, { at: [0, 0.82 + i * 0.11, 0.315 - Math.abs(i - 1) * 0.015], seg: 6 });
  k.hoop(0.17, 0.235, 0.085, cloth('#c9342f'), { at: [0, 1.11, 0], seg: 16 }).box(0.09, 0.32, 0.035, cloth('#c9342f'), { at: [0.12, 0.82, 0.29], rot: [-0.18, 0, 0.1] }).box(0.09, 0.05, 0.037, cloth('#f2e8d8'), { at: [0.115, 0.86, 0.29], rot: [-0.18, 0, 0.1] }); k.g([0.03, 1.5, -0.02], [0, 0, -0.12], () => k.cyl(0.13, 0.15, 0.2, cloth('#2f3a48'), { seg: 14 }).cyl(0.23, 0.23, 0.022, cloth('#2f3a48'), { seg: 16 }).hoop(0.13, 0.142, 0.045, cloth('#c9342f'), { at: [0, 0.02, 0], seg: 14 }));
}, { variants: 1, seasonal: true });
def('campfire', (k, p) => {
  k.lathe([[0.42, 0.01], [0.3, 0.03], [0, 0.04]].reverse().reverse(), plain('#3a322d', { r: 1, d: 2 }), { seg: 14 }); const n = 11; k.ring(n, (i) => k.rock(0.105, [T.stoneD, T.stone][i % 2], { at: [0, 0.07, 0.48], s: [1.15, 0.85, 1], irr: 0.18, keep: true }));
  k.ring(5, (i) => k.g([0, 0, 0], null, () => k.cyl(0.045, 0.04, 0.5, T.bark, { at: [0, 0.03, 0.27], rot: [-0.95, 0, 0], seg: 8 }).cyl(0.03, 0.035, 0.012, T.pale, { at: [0, 0.32, -0.137], rot: [-0.95, 0, 0], seg: 8, b: 0 })), 0.3);
  if (p.on !== false) { k.sphere(1, mat('#ff6a1c', { e: 0.45, always: 1, j: 0 }), { at: [0, 0.06, 0], s: [0.22, 0.06, 0.22], seg: 9, half: true }); k.emitter('fire', [0, 0.1, 0], { s: 0.55 }); k.emitter('smoke', [0, 0.7, 0], { s: 0.5 }); k.light([0, 0.5, 0], { color: '#ff8b3a', range: 8, intensity: 1.2, flicker: 1, always: true, halo: 1.2 }); }
}, { states: ['on'] });
def('log', (k, p) => { k.cyl(0.21, 0.225, 1.8, T.bark, { at: [-0.9, 0.225, 0], rot: [0, 0, -PI / 2], seg: 12, shade: (q, a) => 0.85 + 0.25 * Math.abs(Math.sin(a * 5)), keep: true, grainY: true, open: true }); for (const s of [-1, 1]) { k.cyl(0.21, 0.215, 0.012, T.pale, { at: [s * 0.9 - (s > 0 ? 0 : 0.012), 0.225, 0], rot: [0, 0, -PI / 2], seg: 12, b: 0, keep: true }); for (const r of [0.07, 0.14]) k.hoop(r, r + 0.012, 0.004, T.oak, { at: [s * 0.905 + (s > 0 ? 0.006 : -0.006), 0.225, 0], rot: [0, 0, -PI / 2], seg: 12, b: 0 }); } k.cyl(0.06, 0.05, 0.14, T.bark, { at: [0.35, 0.36, 0.08], rot: [0.6, 0, 0], seg: 7 }); for (let i = 0; i < 6; i++) k.sphere(1, plain('#7a9a48', { j: 0.15 }), { at: [-0.7 + i * 0.22, 0.4, -0.06 + (i % 3) * 0.05], s: [0.1, 0.045, 0.07], seg: 7, rings: 4 }); if (p.v) for (let i = 0; i < 3; i++) k.g([-0.6 + i * 0.09, 0.1, 0.22], null, () => k.cyl(0.012, 0.012, 0.05 + i * 0.02, T.white, { seg: 5 }).sphere(0.035, paint('#c9402f'), { at: [0, 0.05 + i * 0.02, 0], half: true, seg: 7, rings: 3 })); }, { variants: 2 });
def('tent', (k, p) => {
  const C = cloth(p.color || ['#d98236', '#4f8f7c', '#4a75a8'][p.v]), D = cloth(p.color ? '#8a6a44' : ['#b9652a', '#3e7565', '#3a5f8c'][p.v]), H = 1.6, W = 1.15, L = 1.35;
  for (const s of [-1, 1]) k.sheet((u, v) => { const t = v, z = -L + u * 2 * L; return [s * W * t, H * (1 - t) - Math.sin(t * PI) * 0.09 - 0.05 * Math.sin(u * PI) * (1 - t), z]; }, 6, 5, C, { double: true, uv: (u, v) => [u * 2, v * 2], keep: true, minU: 2, minV: 2, swayF: (u, v) => Math.sin(u * PI) * Math.sin(v * PI) * 0.06 });
  k.sheet((u, v) => { const x = (u * 2 - 1) * W * v; return [x, H * (1 - v) + 0.0, -L + 0.01]; }, 4, 3, D, { double: true, keep: true }); for (const s of [-1, 1]) { k.sheet((u, v) => { const x0 = s * W * v, x1 = s * (0.04 + 0.42 * v); return [x0 + (x1 - x0) * u, H * (1 - v), L - 0.02 + Math.sin(u * PI) * 0.05 + u * v * 0.12]; }, 3, 3, D, { double: true, keep: true }); k.bar([0, H + 0.05, s * (L - 0.03)], [0, 0, s * (L - 0.03)], 0.04, 0.04, T.oakL); for (const x of [-1, 1]) { k.tube([[x * W * 0.4, H * 0.62, s * L], [x * (W + 0.02), 0.02, s * (L + 0.03)]], 0.006, T.rope, { seg: 3 }); k.box(0.03, 0.14, 0.03, T.oakD, { at: [x * (W + 0.02), 0, s * (L + 0.03)] }); } }
  k.box(1.9, 0.03, 2.5, cloth('#5d6b58'), { at: [0, 0.0, 0], b: 0 }).box(0.6, 0.1, 1.7, cloth('#c84f45'), { at: [-0.35, 0.03, -0.2], b: 0.04 }).box(0.5, 0.12, 0.3, cloth('#f0e6d2'), { at: [-0.35, 0.1, -0.85], b: 0.05 }).bar([0, H, -L], [0, H, L], 0.035, 0.035, T.oakL);
}, { variants: 3 });
