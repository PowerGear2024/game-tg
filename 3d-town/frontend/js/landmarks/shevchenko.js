/** Taras Shevchenko monument (M. Manizer, 1935) and the entrance of the garden: three-sided pylon of dark labradorite, sixteen bronze figures climbing around it against the clock, the poet on top. Front +z = Sumska. */
import { figure } from './figures.js';
import { text } from './letters.js';
import { ngon, planter, flowers, globeLamp, ball } from './classic.js';
const G = '#40434a', G2 = '#4b4e55', B = '#6d6049', rd = Math.PI / 180, N = 16, STEP = 20.4;
// height of the ledge under every figure and its outer radius
const H = [0.95, 1.45, 1.75, 2.05, 2.6, 3.05, 3.3, 3.55, 4.0, 4.2, 4.4, 4.6, 4.8, 5.15, 5.35, 5.55], RO = H.map((h, i) => 3.75 - i * 0.075), TH = (i) => (i * STEP - 6) * rd;
const box = (x, y, z, w, h, d) => (k, s, P, q, col) => { const p = P([x, y, z]); k.box(p[0], p[2], w * s, d * s, p[1], p[1] + h * s, col, { ...q, bot: true }); };
const stick = (a, b, r = 0.022) => (k, s, P, q, col) => k.limb(P(a), P(b), r * s, r * s, 5, col, q);
const POSE = [
  { hem: 0.02, scarf: true, lean: [0.03, 0.1], head: [0.3, 0.7], l: [[0.27, 1.14, 0.1], [0.02, 1.08, 0.26]], r: [[-0.27, 1.14, 0.1], [-0.02, 1.02, 0.27]], prop: (k, s, P, q, c) => { k.limb(P([-0.16, 1.12, 0.22]), P([0.16, 1.2, 0.2]), 0.075 * s, 0.085 * s, 6, c, { ...q, cap: true }); } },
  { hem: 0.6, lean: [-0.5, 0.05], head: [-1, 0.5], h: 1.15, l: [[0.24, 1.1, 0.12], [0.02, 0.85, 0.2]], r: [[-0.4, 1.12, 0.0], [-0.5, 0.75, 0.05]] },
  { hem: 0.6, step: 1, lean: [0.05, 0.2], hat: true, l: [[0.33, 1.2, 0.12], [0.24, 1.0, 0.32]], r: [[-0.36, 1.35, 0.1], [-0.2, 1.5, 0.3]], prop: (k, s, P, q, c) => { k.limb(P([0.35, 0.6, 0.3]), P([-0.42, 2.1, 0.32]), 0.02 * s, 0.02 * s, 5, c, q); k.limb(P([-0.42, 2.1, 0.32]), P([-0.02, 2.32, 0.34]), 0.045 * s, 0.01 * s, 4, c, q); } },
  { hem: 0.86, step: 1, wide: 1.08, head: [0.2, -0.6], l: [[0.45, 1.3, 0.05], [0.4, 1.62, 0.2]], r: [[-0.45, 1.25, 0.05], [-0.5, 0.95, 0.2]] },
  { hem: 0.8, lean: [0.1, 0.28], wide: 1.08, head: [-0.3, 0.9], beard: true, l: [[0.3, 1.15, -0.14], [0.06, 1.0, -0.24]], r: [[-0.3, 1.15, -0.14], [-0.06, 1.0, -0.24]] },
  { hem: 0.02, scarf: true, head: [0.2, 0.8], lean: [0, 0.12], l: [[0.26, 1.12, 0.04], [0.12, 0.92, 0.22]], r: [[-0.26, 1.12, 0.04], [-0.06, 0.9, 0.24]] },
  { hem: 0.55, lean: [0.0, 0.45], step: 1, wide: 1.1, head: [0.2, 0.5], l: [[0.38, 1.42, -0.02], [0.24, 1.6, -0.12]], r: [[-0.38, 1.42, -0.02], [-0.24, 1.6, -0.12]], prop: (k, s, P, q, c) => { const p = P([0, 1.46, -0.3]); k.cyl(p[0], p[2], 0.34 * s, 0.34 * s, p[1], p[1] + 0.17 * s, 12, c, q); } },
  { hem: 0.42, head: [0, 0.4], hat: true, l: [[0.28, 1.15, 0.1], [0.1, 1.2, 0.24]], prop: box(-0.05, 1.0, -0.26, 0.34, 0.42, 0.18) },
  { hem: 0.86, step: 1, wide: 1.06, l: [[0.33, 1.16, 0.1], [0.26, 0.95, 0.3]], r: [[-0.33, 1.18, 0.05], [-0.36, 0.9, 0.16]], prop: (k, s, P, q, c) => { k.limb(P([-0.36, 0.95, 0.16]), P([-0.36, 0.25, 0.2]), 0.02 * s, 0.02 * s, 5, c, q); const p = P([-0.36, 0.15, 0.2]); k.box(p[0], p[2], 0.24 * s, 0.12 * s, p[1], p[1] + 0.13 * s, c, q); } },
  { hem: 0.55, head: [0, 0.6], l: [[0.27, 1.12, 0.08], [0.08, 1.1, 0.28]], prop: box(0.06, 1.08, 0.3, 0.22, 0.05, 0.3) },
  { hem: 0.86, step: 1, lean: [0, 0.1], l: [[0.38, 1.3, 0.12], [0.5, 1.45, 0.35]] },
  { hem: 0.02, step: 1, l: [[0.3, 1.2, 0.05], [0.4, 1.0, 0.2]], r: [[-0.28, 1.15, 0.08], [-0.1, 1.28, 0.24]] },
  { hem: 0.6, step: 1, wide: 1.05, hat: true, r: [[-0.36, 1.32, 0.05], [-0.26, 1.6, 0.18]] },
  { hem: 0.55, l: [[0.3, 1.16, 0.08], [0.16, 1.1, 0.26]], prop: (k, s, P, q, c) => k.loft([[0.06, 0.55, 0.3, 0.13, 0.12], [0.06, 1.0, 0.3, 0.07, 0.07], [0.06, 1.35, 0.3, 0.16, 0.15], [0.06, 1.5, 0.3, 0.1, 0.1]].map(([X, Y, Z, a, b]) => { const p = P([X, Y, Z]); return [...p, a * s, b * s]; }), 7, c, q) },
  { hem: 0.86, wide: 1.08, step: 1, hat: true, l: [[0.33, 1.14, 0.08], [0.34, 0.9, 0.24]], prop: box(0.34, 0.66, 0.24, 0.12, 0.22, 0.12) },
  { hem: 0.02, head: [0, -0.2], step: 1, l: [[0.28, 1.14, 0.12], [0.1, 1.12, 0.32]], r: [[-0.34, 1.35, 0.06], [-0.3, 1.66, 0.2]], prop: box(0.08, 1.12, 0.34, 0.3, 0.04, 0.22) },
];
export function* build(P) {
  const { shell: k, core: c, fine: f } = P, S = { s: 'labr' };
  // round terrace of two steps and the ledges of the spiral
  k.prism(ngon(0, 0, 4.7, 16), 0, 0.17, '#8d8480', { s: 'granite', topS: 'granite' }); k.prism(ngon(0, 0, 4.25, 16), 0.17, 0.5, G2, { ...S, topS: 'labr' });
  for (let i = 0; i < N; i++) { const a = TH(i) - STEP / 2 * rd, b = TH(i) + STEP / 2 * rd, r = RO[i], p = (t, q) => [Math.sin(t) * q, Math.cos(t) * q], poly = [p(a, 0.7), p(a, r), p((a + b) / 2, r * 1.012), p(b, r), p(b, 0.7)]; k.prism(poly, 0.5, H[i], i % 2 ? G : G2, { ...S, topS: 'labr', glow: [0.5, 0.42] }); } yield;
  // pylon: a triangle with cut corners, tapering
  const tri = (R, cut) => { const o = []; for (let i = 0; i < 3; i++) { const t = (60 + i * 120) * rd; for (const s of [-1, 1]) o.push([Math.sin(t) * R - Math.cos(t) * cut * -s, Math.cos(t) * R + Math.sin(t) * cut * -s]); } return o; };
  k.taper(tri(1.95, 0.42), 0.5, tri(1.62, 0.36), 8.35, G, { ...S, glow: [0.55, 0.75], top: false }); k.prism(tri(1.76, 0.4), 8.35, 8.62, G2, { ...S, topS: 'labr', bot: true, glow: [0.7, 0.7] }); k.prism(tri(1.5, 0.36), 8.62, 8.86, G, { ...S, topS: 'labr', glow: [0.7, 0.7] }); yield;
  text(c, 0, 5.1, 1.165, 'ШЕВЧЕНКО', 0.34, '#c79a4c', { s: 'gold', depth: 0.07, sides: false, glow: [0.8, 0.8], gap: 0.2 }); yield;
  // the poet: long coat, head bent a little, right hand stretched forward, left fist closed
  figure(k, 0, 8.86, 0, 0, 3.5, { n: 14, col: B, hem: 0.36, step: 0.8, wide: 1.1, head: [0.12, 0.55], beard: true, glow: [1, 1], l: [[0.33, 1.13, -0.04], [0.33, 0.87, 0.1]], r: [[-0.34, 1.2, 0.1], [-0.3, 1.13, 0.42]], prop: (q, s, p, o, col) => { q.loft([[0, 0.34, -0.12, 0.35, 0.2, 0.13], [0, 0.8, -0.1, 0.3, 0.15, 0.1], [0, 1.2, -0.06, 0.29, 0.13, 0.04], [0, 1.43, -0.02, 0.255, 0.125], [0, 1.53, 0, 0.12, 0.1]].map((r) => [...p(r.slice(0, 3)), r[3] * s, r[4] * s, r[5]]), 18, col, { ...o, k: 8, tw: 1.5, ph: 0.4 }); for (const a of [-1, 1]) { q.limb(p([a * 0.07, 1.5, 0.09]), p([a * 0.13, 1.2, 0.17]), 0.03 * s, 0.035 * s, 5, col, o); q.limb(p([a * 0.13, 1.2, 0.17]), p([a * 0.17, 0.42, 0.18]), 0.035 * s, 0.05 * s, 5, col, { ...o, cap: true }); } } }); yield;
  for (let i = 0; i < N; i++) { const o = POSE[i], r = RO[i] - 0.52, t = TH(i); figure(c, Math.sin(t) * r, H[i], Math.cos(t) * r, t, o.h || 1.72, { ...o, n: 7, col: B, glow: [0.85, 0.7] }); if (i % 4 === 3) yield; }
  // entrance of the garden: granite beds, posts with globes, a low chain in front
  for (const s of [-1, 1]) { planter(P, s * 8.5, 4.1, 3.6, 2, 0.42); flowers(c, s * 8.5, 4.1, 3, 1.4, 0.42, 0.62, ['#d8456a', '#f0b63c', '#f4e6d6']); flowers(f, s * 8.5 + 0.3, 4.1, 3, 1.4, 0.4, 0.62, ['#c84fa8', '#e87038', '#f4e6d6'], 1); yield; k.box(s * 6, 4.1, 0.62, 0.62, 0, 1.9, G2, { ...S, topS: 'labr' }); k.box(s * 6, 4.1, 0.8, 0.8, 1.9, 2.05, G2, { ...S, topS: 'labr', bot: true }); ball(k, s * 6, 2.38, 4.1, 0.34, 12, '#ffe9c4', { s: 'lampN', m: 6 }); globeLamp(P, s * 10.9, 4.1); }
}
export const solids = () => [[0, 0, 4.3, 2.4, 0, 0, 0.5], [0, 0, 2.4, 4.3, 0, 0, 0.5], [0, 0, 3.6, 3.6, Math.PI / 4, 0, 0.5], [0, 0, 3.6, 1.6, 0, 0, 6], [0, 0, 1.6, 3.6, 0, 0, 6], [0, 0, 2.6, 2.6, Math.PI / 4, 0, 12], ...[-1, 1].flatMap((s) => [[s * 8.5, 4.1, 1.8, 1, 0, 0, 0.42], [s * 6, 4.1, 0.35, 0.35, 0, 0, 2.8], [s * 10.9, 4.1, 0.15, 0.15, 0, 0, 3.4]])];
export const doors = [];
export const lamps = [-1, 1].map((s) => ({ pos: [s * 6, 2.4, 4.6], color: '#ffdcae', intensity: 18, range: 11 }));
export const light = { by: 'none', flood: [1.0, 0.86, 0.64], power: 1.6 };
