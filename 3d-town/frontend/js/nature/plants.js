/** Flower clumps, beds, hedges, rocks, ferns, mushrooms. */
import * as THREE from 'three';
import { rng } from '../lib/shared.js';
import { Geo, PAL, GROW, icosphere } from './geo.js';
import { uvOf } from './atlas.js';

const TAU = Math.PI * 2, sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const white = (g) => { g.s.r = g.s.g = g.s.b = 1; return g; };

/* ---------- flower clumps ---------- */
const COL = {
  tulip: [['#e8262f', '#f0434a'], ['#ffc31f', '#ffd84d'], ['#f35c9d', '#ff8dbb'], ['#8c3fb8', '#a95bd0']],
  rose: [['#e01f4a', '#f03a62'], ['#ff86ab', '#ffa9c4'], ['#fff4ee', '#ffe3dc'], ['#ff7a3c', '#ff9a55']],
  daisy: [['#ffffff', '#fffaf0'], ['#ffd0e2', '#ffe6ef']],
  lavender: [['#9a78ec', '#8463dc'], ['#7f8cf2', '#6c78e8']],
  sunflower: [['#ffffff', '#fff2d8']],
  pansy: [['#8a4fe0', '#a270ee'], ['#ffd23a', '#ffe06a'], ['#f2567e', '#ff86a4']],
  hydrangea: [['#7fa4ff', '#98b8ff'], ['#f58fc4', '#ffabd6'], ['#b792f5', '#c9abff']],
  aster: [['#ff8a24', '#ffa53c'], ['#e54fa8', '#f278c0'], ['#ffd12e', '#ffe05c'], ['#b45cf0', '#c983fa']],
};
export const CLUMPS = Object.entries(COL).flatMap(([t, c]) => c.map((_, i) => [t, i]));

function head(g, x, y, z, nx, ny, nz, s, tile, dish, roll = 0) { g.card(x, y, z, nx, ny, nz, roll, s, s, tile, { dome: dish * s }); }
const [_a, _b, _c, _d] = uvOf('blade'), STEM = [_a * 0.55 + _c * 0.45, _b * 0.5 + _d * 0.5, _a * 0.45 + _c * 0.55, _b * 0.3 + _d * 0.7];
function stem(g, x0, z0, x, y, z, w = 0.012) {
  const s = g.s, k = [s.grow, s.mode, s.r, s.g, s.b]; g.set({ mode: 1, pal: PAL.herb, grow: GROW.herb }); white(g);
  const a = Math.atan2(z, x) + 1.57, [u0, v0, u1, v1] = STEM, i = g.count, c = Math.cos(a) * w, d = Math.sin(a) * w, n = [Math.cos(a - 1.57) * 0.5, 0.6, Math.sin(a - 1.57) * 0.5];
  g.v(x0 - c, 0, z0 - d, ...n, u0, v1, x0, 0, z0); g.v(x0 + c, 0, z0 + d, ...n, u1, v1, x0, 0, z0); g.v(x, y, z, ...n, u1, v0, x0, 0, z0); g.tri(i, i + 1, i + 2);
  [s.grow, s.mode, s.r, s.g, s.b] = k;
}
/** lod 0 = close-up, 1 = mid, 2 = far */
export function clump(type, ci, lod) {
  const g = new Geo(), r = rng(type + ci + 'c' + lod), cols = COL[type][ci], tall = { sunflower: 1.25, lavender: 0.5, rose: 0.44, hydrangea: 0.46, tulip: 0.46, aster: 0.34, daisy: 0.32, pansy: 0.19 }[type];
  g.swayH = 1.6; g.set({ flutter: 0.5 });
  // foliage mound
  const base = { pansy: 0.13, daisy: 0.16, tulip: 0.14, sunflower: 0.26, lavender: 0.2 }[type] ?? tall * 0.72, nl = lod === 0 ? { tulip: 5, lavender: 6 }[type] ?? 11 : lod === 1 ? 4 : 1, ls = [0.27, 0.36, 0.52][lod];
  g.set({ mode: 1, pal: PAL.herb, grow: GROW.herb }); white(g); g.nf = (p, n) => { n.set(p.x * 2.2, 0.75, p.z * 2.2).normalize(); }; g.aof = (p) => 0.34 + 0.66 * sm(0, base, p.y);
  for (let i = 0; i < nl; i++) {
    const a = i * 2.4 + r.range(-0.3, 0.3), t = (i + 0.5) / nl, d = 0.19 * Math.sqrt(t), y = base * (1.02 - t * 0.6);
    g.set({ rand: r() }); g.card(Math.cos(a) * d, y, Math.sin(a) * d, Math.cos(a) * t * 1.3, 0.8, Math.sin(a) * t * 1.3, r() * 6, ls, ls, 'herb'); g.piv.splice(-12, 12, ...Array(4).fill([Math.cos(a) * d, 0, Math.sin(a) * d]).flat());
  }
  if (type === 'tulip' && lod === 0) for (let i = 0; i < 9; i++) { const a = i * 2.4, d = 0.13, l = r.range(0.24, 0.36), c = Math.cos(a), s = Math.sin(a); g.set({ rand: r() }); g.strip([[c * 0.05 + c * d * 0.4, 0, s * 0.05 + s * d * 0.4], [c * d * 1.1, l * 0.62, s * d * 1.1], [c * d * 1.9, l, s * d * 1.9]], -s, 0, c, 0.075, 'blade', {}); }
  g.nf = null; g.aof = null;
  // blossoms
  const cnt = { tulip: 7, rose: 6, daisy: 9, lavender: 4, sunflower: 2, pansy: 9, hydrangea: 4, aster: 8 }[type], n = lod === 0 ? cnt : lod === 1 ? Math.min(5, Math.ceil(cnt * 0.6)) : Math.min(2, cnt);
  for (let i = 0; i < n; i++) {
    const a = i * 2.4 + ci + r.range(-0.25, 0.25), d = 0.185 * Math.sqrt((i + 0.35) / n), x = Math.cos(a) * d, z = Math.sin(a) * d, y = tall * r.range(0.86, 1.06) * (1 - d * 0.55);
    const K = [1, 1.25, 1.9][lod], ox = x * 3.2, oz = z * 3.2;
    g.set({ mode: 0, grow: GROW[type], rand: r(), ao: r.range(0.9, 1), flutter: 0.35 }).color(r.pick(cols));
    if (lod === 0 && type !== 'lavender') stem(g, x * 0.45, z * 0.45, x, y - 0.01, z, type === 'sunflower' ? 0.024 : 0.011);
    if (type === 'tulip') {
      if (lod) { g.nf = (p, k) => k.set(x * 3, 0.7, z * 3).normalize(); g.card(x, y, z, x + 0.01, 0.12, z, 0, 0.14 * K, 0.16 * K, 'tulip'); if (lod === 1) g.card(x, y, z, -z, 0.12, x + 0.01, 0, 0.14 * K, 0.16 * K, 'tulip'); g.nf = null; }
      else { // three-petal cup, two rings of quads
        const [u0, v0, u1, v1] = uvOf('tulip'), S = 4;
        for (let k = 0; k < S; k++) {
          const a0 = k / S * TAU + a, a1 = (k + 1) / S * TAU + a, ring = [[0.018, 0, 1], [0.062, 0.06, 0.6], [0.05, 0.155, 0.02]], i0 = g.count;
          for (const [R, h, v] of ring) for (const [b, u] of [[a0, 0.08], [a1, 0.92]]) { const c = Math.cos(b), s = Math.sin(b); g.v(x + c * R + x * h * 0.6, y - 0.02 + h, z + s * R + z * h * 0.6, c, 0.35, s, u0 + (u1 - u0) * u, v0 + (v1 - v0) * v, x, y, z); }
          for (const q of [0, 2]) { g.tri(i0 + q, i0 + q + 1, i0 + q + 3); g.tri(i0 + q, i0 + q + 3, i0 + q + 2); }
        }
      }
    } else if (type === 'lavender') {
      const w = 0.24 * [1, 1.2, 1.6][lod], h = 0.44; g.nf = (p, k) => k.set(ox * 0.7, 0.7, oz * 0.7).normalize(); g.aof = (p) => 0.45 + 0.55 * sm(0.05, 0.3, p.y);
      for (let k = 0; k < (lod === 0 ? 2 : 1); k++) { const b = a + k * 1.57; g.card(x, 0.07, z, Math.cos(b) + ox * 0.2, 0.05, Math.sin(b) + oz * 0.2, r.range(-0.16, 0.16), w, h * r.range(0.9, 1.1), 'lavender', { anchor: 1 }); } g.nf = g.aof = null;
    } else if (type === 'sunflower') {
      const b = a * 1.3, c = Math.cos(b), s = Math.sin(b); head(g, x + c * 0.04, y, z + s * 0.04, c, 0.55, s, 0.36 * (lod ? 1.15 : 1), 'sunflower', lod ? 0 : -0.08, 0);
      if (lod < 2) { g.set({ mode: 1, pal: PAL.herb, grow: GROW.herb }); white(g); for (let k = 0; k < (lod ? 2 : 5); k++) { const e = b + k * 2.2, yy = y * (0.28 + 0.13 * k), l = 0.26; g.strip([[x * 0.7, yy, z * 0.7], [x * 0.7 + Math.cos(e) * l * 0.6, yy + 0.05, z * 0.7 + Math.sin(e) * l * 0.6], [x * 0.7 + Math.cos(e) * l, yy - 0.04, z * 0.7 + Math.sin(e) * l]], -Math.sin(e), 0, Math.cos(e), 0.2, 'blade', {}); } }
    } else if (type === 'hydrangea') {
      g.nf = (p, k) => k.set(p.x - x + ox * 0.03, p.y - y + 0.07, p.z - z + oz * 0.03).normalize(); g.aof = (p) => 0.55 + 0.45 * sm(-0.12, 0.05, p.y - y);
      for (let k = 0; k < (lod ? 1 : 3); k++) { g.set({ rand: r() }); g.card(x + r.range(-0.03, 0.03) * (lod ? 0 : 1), y + (k - 1) * 0.02, z + r.range(-0.03, 0.03) * (lod ? 0 : 1), 0, 1, 0, r() * 6, 0.27 * [1, 1.1, 1.6][lod], 0.27 * [1, 1.1, 1.6][lod], 'hydrangea', { bb: true }); } g.nf = g.aof = null;
    } else if (type === 'rose') { const s = 0.18 * K; head(g, x, y, z, ox, 0.85, oz, s, 'rose', lod === 0 ? 0.3 : 0, r() * 6); if (lod === 0) { g.set({ ao: 0.72 }); head(g, x, y - 0.02, z, ox, 0.85, oz, s * 1.12, 'rose', 0.12, r() * 6); } }
    else { const s = { daisy: 0.15, pansy: 0.145, aster: 0.16 }[type] * K, u = type === 'pansy' ? 0.6 : 0.95; head(g, x, y, z, ox, u, oz, s, type, lod === 0 ? { daisy: -0.1, pansy: -0.12, aster: 0.22 }[type] : 0, type === 'pansy' ? r.range(-0.3, 0.3) : r() * 6); }
  }
  return g;
}

/* ---------- beds ---------- */
const PALETTES = { // [edge, middle, centre] of [type, colour index]
  spring: [[['pansy', 0], ['daisy', 0], ['pansy', 1], ['daisy', 1]], [['tulip', 0], ['tulip', 1], ['tulip', 2], ['daisy', 0]], [['tulip', 3], ['tulip', 2], ['tulip', 0], ['hydrangea', 1]]],
  warm: [[['aster', 0], ['pansy', 1], ['aster', 2], ['daisy', 0]], [['rose', 0], ['rose', 3], ['aster', 0], ['tulip', 1]], [['sunflower', 0], ['rose', 0], ['aster', 2], ['rose', 3]]],
  cool: [[['pansy', 0], ['daisy', 0], ['lavender', 1]], [['lavender', 0], ['hydrangea', 0], ['aster', 3], ['lavender', 1]], [['hydrangea', 2], ['hydrangea', 0], ['lavender', 0]]],
  rose: [[['daisy', 0], ['pansy', 2], ['lavender', 0], ['daisy', 1]], [['rose', 1], ['rose', 0], ['rose', 2]], [['rose', 0], ['rose', 1], ['hydrangea', 1]]],
  mixed: [[['pansy', 0], ['daisy', 0], ['aster', 2], ['pansy', 2]], [['rose', 1], ['lavender', 0], ['aster', 1], ['tulip', 0], ['daisy', 0]], [['rose', 0], ['hydrangea', 0], ['aster', 3], ['rose', 2]]],
};
const size = (b) => (b.shape === 'circle' ? [b.r, b.r] : [b.w / 2, b.d / 2]);
const borderW = (b) => (b.border === 'wood' ? 0.09 : Math.min(0.22, Math.min(...size(b)) * 0.3));
const SOIL = 0.15;
const soilY = (b, x, z) => { const [hw, hd] = size(b), e = b.shape === 'circle' ? Math.hypot(x, z) / hw : Math.max(Math.abs(x) / hw, Math.abs(z) / hd); return SOIL + 0.13 * (1 - e * e); };
/** Deterministic clump placement in bed-local coordinates */
export function bedPlan(b) {
  const r = rng('bed' + b.id), [hw, hd] = size(b), m = borderW(b) + 0.08, sp = 0.34, out = [], P = PALETTES[b.palette] || PALETTES.mixed, ph = r() * 9;
  const put = (x, z) => {
    const e = b.shape === 'circle' ? (hw - Math.hypot(x, z)) : Math.min(hw - Math.abs(x), hd - Math.abs(z)), k = e - m < 0.18 ? 0 : e - m < Math.max(0.5, Math.min(hw, hd) * 0.55) ? 1 : 2, set = P[k];
    const v = 0.5 + 0.5 * Math.sin(x * 2.6 + ph) * Math.cos(z * 2.9 + ph * 1.7), [t, c] = set[Math.min(set.length - 1, Math.floor((v * 0.7 + r() * 0.3) * set.length))];
    out.push({ t, c, x, z, y: soilY(b, x, z) - 0.02, rot: r() * TAU, s: r.range(0.92, 1.14) });
  };
  if (b.shape === 'circle') {
    for (let R = hw - m - 0.02; R > -0.1; R -= 0.31) { const q = Math.max(0, R), n = q < 0.14 ? 1 : Math.max(3, Math.round(TAU * q / 0.36)), o = r() * 6; for (let i = 0; i < n; i++) put(Math.cos(o + i / n * TAU) * q + r.range(-0.03, 0.03), Math.sin(o + i / n * TAU) * q + r.range(-0.03, 0.03)); }
    return out;
  }
  const nz = Math.max(1, Math.round((hd - m) * 2 / (sp * 0.87)) + 1), nx = Math.max(1, Math.round((hw - m) * 2 / sp) + 1);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    let x = nx > 1 ? -hw + m + (i + (j % 2 ? 0.25 : -0.25)) * 2 * (hw - m) / (nx - 1) : 0, z = nz > 1 ? -hd + m + j * 2 * (hd - m) / (nz - 1) : 0; x += r.range(-0.06, 0.06); z += r.range(-0.05, 0.05);
    x = Math.max(-hw + m, Math.min(hw - m, x));
    put(x, z);
  }
  return out;
}
const STONES = ['#c9bdaf', '#b8aca1', '#d3c6b5', '#aca39c', '#c8b6a4'];
/** Rounded block: tangent (tx,tz), length l, width w, height h */
function block(g, x, y, z, tx, tz, l, w, h, tile, lod, r) {
  const nx = tz, nz = -tx, [u0, v0, u1, v1] = uvOf(tile), us = u0 + (u1 - u0) * r() * 0.6, vs = v0 + (v1 - v0) * r() * 0.6, U = (u1 - u0) * 0.4, W = (v1 - v0) * 0.4;
  const prof = lod ? [[-0.5, 0], [-0.4, 1], [0.4, 1], [0.5, 0]] : [[-0.5, 0], [-0.5, 0.72], [-0.33, 1], [0.33, 1], [0.5, 0.72], [0.5, 0]], len = lod ? [[-0.5, 1], [0.5, 1]] : [[-0.5, 0.74], [-0.38, 1], [0.38, 1], [0.5, 0.74]], m = prof.length, i0 = g.count;
  len.forEach(([t, k], i) => prof.forEach(([a, b], j) => {
    const A = a * w * k, B = b * h * (0.8 + 0.2 * k), T = t * l; g.s.ao = 0.55 + 0.45 * b;
    const nT = t * 1.1 * (Math.abs(t) > 0.45 ? 1 : 0.35), nA = a * 1.9, nB = b > 0.9 ? 1 : 0.25;
    g.v(x + tx * T + nx * A, y + B, z + tz * T + nz * A, tx * nT + nx * nA, nB, tz * nT + nz * nA, us + U * (t + 0.5), vs + W * j / m);
    if (i && j) { const q = i0 + i * m + j; g.tri(q - 1, q, q - m); g.tri(q - 1, q - m, q - m - 1); }
  }));
  if (!lod) for (const e of [0, (len.length - 1) * m]) for (let j = 1; j < m - 1; j++) g.tri(i0 + e, i0 + e + (e ? j : j + 1), i0 + e + (e ? j + 1 : j));
  g.s.ao = 1;
}
function border(g, b, lod) {
  const r = rng('bd' + b.id), [hw, hd] = size(b), W = borderW(b), wood = b.border === 'wood', L = wood ? 0.9 : 0.36 * (lod ? 1.8 : 1), h = wood ? 0.24 : 0.23;
  g.set({ mode: 0, grow: 0, flutter: 0, rand: 0 }); g.swayH = 0; g.s.sway = 0;
  const put = (x, z, tx, tz, l) => { g.set({ mode: wood ? 0 : 9 }); g.color(wood ? r.pick(['#c08a58', '#b07a48', '#cc9864']) : r.pick(STONES), 1); block(g, x, -0.04, z, tx, tz, l * (wood ? 1 : 0.97), W * (wood ? 1 : r.range(0.92, 1)), (h + 0.04) * (wood ? 1 : r.range(0.86, 1.08)), wood ? 'bark' : 'stone', lod, r); };
  const post = (x, z, tx, tz) => { if (!wood) return; g.color('#a06c40'); block(g, x, -0.04, z, tx, tz, 0.11, 0.11, 0.38, 'bark', 1, r); };
  if (b.shape === 'circle') {
    const R = hw - W / 2, n = Math.max(6, Math.round(TAU * R / L)); for (let i = 0; i < n; i++) { const a = i / n * TAU, l = 2 * hw * Math.sin(Math.PI / n) * (wood ? 0.98 : 1); put(Math.cos(a) * R * Math.cos(Math.PI / n * 0.6), Math.sin(a) * R * Math.cos(Math.PI / n * 0.6), -Math.sin(a), Math.cos(a), l); post(Math.cos(a + Math.PI / n) * (R - 0.02), Math.sin(a + Math.PI / n) * (R - 0.02), -Math.sin(a), Math.cos(a)); }
  } else for (const [len, off, ax] of [[hw * 2, hd - W / 2, 0], [hd * 2 - W * 2, hw - W / 2, 1]]) for (const s of [-1, 1]) {
    const n = Math.max(1, Math.round(len / L)); for (let i = 0; i < n; i++) { const t = -len / 2 + (i + 0.5) * len / n; ax ? put(s * off, t, 0, 1, len / n) : put(t, s * off, 1, 0, len / n); if (!ax && (i === 0 || i === n - 1)) { const e = (i ? 1 : -1) * (hw - 0.055); post(e, s * (hd - 0.055), 1, 0); } }
  }
}
function soil(g, b, lod) {
  const [hw, hd] = size(b), W = borderW(b) * 0.6, [u0, v0, u1, v1] = uvOf('soil'), i0 = g.count; g.set({ mode: 0, grow: 0, ao: 0.72 }).color('#ffffff');
  const put = (x, z) => g.v(x, soilY(b, x, z), z, x / hw * 0.2, 1, z / hd * 0.2, u0 + (u1 - u0) * (x / hw * 0.5 + 0.5), v0 + (v1 - v0) * (z / hd * 0.5 + 0.5));
  if (b.shape === 'circle') { const n = lod === 2 ? 10 : 16; put(0, 0); for (const k of [0.55, 1]) for (let i = 0; i < n; i++) { const a = i / n * TAU; put(Math.cos(a) * (hw - W) * k, Math.sin(a) * (hw - W) * k); } for (let i = 0; i < n; i++) { const j = (i + 1) % n; g.tri(i0, i0 + 1 + j, i0 + 1 + i); g.tri(i0 + 1 + i, i0 + 1 + j, i0 + 1 + n + j); g.tri(i0 + 1 + i, i0 + 1 + n + j, i0 + 1 + n + i); } }
  else { const n = 4; for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) put((i / n * 2 - 1) * (hw - W), (j / n * 2 - 1) * (hd - W)); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const q = i0 + j * (n + 1) + i; g.tri(q, q + n + 1, q + 1); g.tri(q + 1, q + n + 1, q + n + 2); } }
  g.s.ao = 1;
}
const clumpGeo = new Map(); export const cg = (t, c, l) => { const k = t + c + l; if (!clumpGeo.has(k)) clumpGeo.set(k, clump(t, c, l)); return clumpGeo.get(k); };
/** [near border only, mid with flowers, far with flowers] */
export function bed(b, plan, lods = [0, 1, 2]) {
  return lods.map((lod) => {
    const g = new Geo(); border(g, b, lod); soil(g, b, lod); g.mark('leaf').mark('wood'); g.marks.wood = 0; const base = g.idx.length; // flowers after this mark, skipped in winter
    if (lod) plan.forEach((p, i) => { if (lod === 2 && i % 2 && plan.length > 6) return; g.add(cg(p.t, p.c, lod), p.x, p.y, p.z, p.rot, p.s * (lod === 2 ? 1.3 : 1), p.s); });
    const out = g.build(); out.userData.leaf = base; return out;
  });
}

/* ---------- hedge: 1 m along x, 1 m high ---------- */
export function hedge(v) {
  return [0, 1, 2].map((lod) => {
    const g = new Geo(), r = rng('hedge' + v + lod); g.swayH = 6; g.mark('wood').mark('leaf').set({ pal: PAL.box, mode: 1 }); white(g);
    const W = 0.27; g.nf = (p, n) => n.set(p.x * 0.25 * (Math.abs(p.x) > 0.46 ? 3 : 0.4), Math.max(0, p.y - 0.62) * 2.6 + 0.12, p.z * 3).normalize(); g.aof = (p) => (0.42 + 0.58 * sm(0.02, 0.62, p.y)) * (0.75 + 0.25 * sm(0.1, 0.26, Math.max(Math.abs(p.z), p.y - 0.7)));
    g.set({ rand: 0, ao: 0.68, mode: 2 }); const [u0, v0, u1, v1] = uvOf('box'), prof = [[-W * 0.86, 0], [-W * 0.9, 0.72], [-W * 0.55, 0.92], [W * 0.55, 0.92], [W * 0.9, 0.72], [W * 0.86, 0]], i0 = g.count;
    for (const x of [-0.5, 0.5]) prof.forEach(([z, y], j) => g.v(x, y, z, 0, 0, z, x < 0 ? u0 + 0.02 : u1 - 0.02, v0 + (v1 - v0) * (0.1 + 0.16 * j)));
    for (let j = 1; j < 6; j++) { const q = i0 + j; g.tri(q - 1, q, q + 5); g.tri(q, q + 6, q + 5); }
    for (const e of [0, 6]) for (let j = 1; j < 5; j++) g.tri(i0 + e, i0 + e + j, i0 + e + j + 1);
    g.set({ mode: 1 }); const n = [120, 36, 15][lod], s = [0.32, 0.5, 0.78][lod];
    for (let i = 0; i < n; i++) {
      const t = ((i * 0.5698403) % 1) * 2.45, x = ((i * 0.7548777) % 1) - 0.5; let y, z, ny, nz;
      if (t < 0.85) { y = 0.06 + t; z = -W; ny = 0.15; nz = -1; } else if (t < 1.6) { y = 0.95; z = -W + (t - 0.85) / 0.75 * 2 * W; ny = 1; nz = z * 1.5; } else { y = 0.06 + t - 1.6; z = W; ny = 0.15; nz = 1; }
      g.set({ rand: r(), flutter: 0.35, ao: r.range(0.82, 1) }); g.card(x, y, z * 0.96, r.range(-0.4, 0.4), ny + r.range(-0.4, 0.4), nz + r.range(-0.3, 0.3), r() * 6, s, s, 'box', { bb: true });
    }
    return g.build();
  });
}

/* ---------- rocks ---------- */
export function rock(v) {
  const r = rng('rock' + v), planes = [], noise = r() * 9, sq = r.range(0.66, 0.86), ax = r.range(0.9, 1.12);
  for (let i = 0; i < 11; i++) { const y = 1 - 2 * (i + 0.5) / 11, a = i * 2.4 + noise, c = Math.sqrt(1 - y * y); planes.push([Math.cos(a) * c + r.range(-0.2, 0.2), y + r.range(-0.2, 0.2), Math.sin(a) * c + r.range(-0.2, 0.2), r.range(0.7, 0.96)]); }
  planes.forEach((p) => { const l = Math.hypot(p[0], p[1], p[2]); p[0] /= l; p[1] /= l; p[2] /= l; });
  const rad = (x, y, z) => { let m = 0; for (const [a, b, c, d] of planes) m += Math.exp(30 * (a * x + b * y + c * z) / d); return 30 / Math.log(m) * (1 + 0.025 * Math.sin(x * 9 + noise) * Math.sin(y * 8 + z * 7)); };
  const base = new THREE.Color(['#cdbfae', '#bdb3a9', '#d3c4ac', '#b5aea6', '#c9b59e'][v % 5]), moss = new THREE.Color('#71922f'), top = new THREE.Color('#efe6d6'), c = new THREE.Color();
  return [4, 2, 0].map((d) => {
    const g = new Geo(), { v: vs, f } = icosphere(d); g.mark('wood').set({ mode: 9 });
    const P = vs.map(([x, y, z]) => { const k = rad(x, y, z); return new THREE.Vector3(x * k * ax, Math.max(-0.35, y * k * sq), z * k); }), N = P.map(() => new THREE.Vector3()), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
    for (let i = 0; i < f.length; i += 3) { const [a, b, q] = [P[f[i]], P[f[i + 1]], P[f[i + 2]]]; e1.subVectors(b, a); e2.subVectors(q, a); e1.cross(e2); N[f[i]].add(e1); N[f[i + 1]].add(e1); N[f[i + 2]].add(e1); }
    const [u0, v0, u1, v1] = uvOf('stone');
    P.forEach((p, i) => {
      const n = N[i].normalize(), m = sm(0.35, 0.85, n.y + 0.45 * Math.sin(p.x * 4.1 + noise) * Math.sin(p.z * 3.7 + noise * 2)) * 0.6 + 0.65 * (1 - sm(-0.1, 0.2, p.y));
      c.copy(base).lerp(top, sm(0.2, 1, n.y) * 0.5).lerp(moss, Math.min(0.85, m * (v % 3 ? 1.15 : 0.6))); g.s.r = c.r; g.s.g = c.g; g.s.b = c.b; g.s.ao = 0.42 + 0.58 * sm(-0.2, 0.42, p.y);
      g.v(p.x, p.y + 0.1, p.z, n.x, n.y, n.z, u0 + (u1 - u0) * (0.5 + 0.5 * Math.sin(p.x * 1.4 + p.y)), v0 + (v1 - v0) * (0.5 + 0.5 * Math.sin(p.z * 1.4 - p.y * 1.3)));
    });
    for (let i = 0; i < f.length; i += 3) g.tri(f[i], f[i + 1], f[i + 2]);
    return g.build();
  });
}

/* ---------- forest floor ---------- */
export function fern(v) {
  return [0, 1].map((lod) => {
    const g = new Geo(), r = rng('fern' + v); g.swayH = 2.2; g.mark('wood').mark('leaf').set({ pal: PAL.fern, mode: 1, flutter: 0.6 }); white(g); g.aof = (p) => 0.4 + 0.6 * sm(0, 0.4, Math.hypot(p.x, p.z));
    const n = lod ? 5 : 9; for (let i = 0; i < n; i++) { const a = i / n * TAU + r.range(-0.25, 0.25), l = r.range(0.55, 0.8), c = Math.cos(a), s = Math.sin(a), h = r.range(0.3, 0.46); g.set({ rand: r() }); const pts = [[c * 0.03, 0, s * 0.03], [c * l * 0.45, h, s * l * 0.45], [c * l, h * 0.62, s * l]]; g.strip(lod ? [pts[0], [c * l * 0.9, h, s * l * 0.9]] : pts, -s, 0, c, 0.34, 'fern', { n: [c * 0.4, 0.9, s * 0.4] }); }
    return g.build();
  });
}
export function mushrooms(v) {
  const g = new Geo(), r = rng('mush' + v); g.mark('wood').mark('leaf').set({ grow: GROW.flora });
  for (let i = 0; i < 4; i++) {
    const a = i * 2.2 + v, d = i ? r.range(0.12, 0.2) : 0, x = Math.cos(a) * d, z = Math.sin(a) * d, h = r.range(0.1, 0.2) * (i ? 0.7 : 1), R = h * 0.62; g.color('#f3e6cf'); const p0 = g.piv.length; g.set({ ao: 0.85 }); g.tube([[x, -0.02, z, R * 0.34], [x + 0.01, h, z, R * 0.24]], 5, 'solid');
    g.color(['#d62d20', '#a8683a', '#d9943a'][v]).set({ ao: 1 }); const i0 = g.count, S = 8; g.v(x + 0.01, h + R * 0.72, z, 0, 1, 0, 0.95, 0.95);
    for (const [k, y, ao] of [[0.7, 0.5, 1], [1, 0.02, 0.85], [0.25, -0.04, 0.5]]) for (let q = 0; q < S; q++) { const b = q / S * TAU; g.s.ao = ao; if (ao === 0.5) g.color('#e9d8bd'); g.v(x + 0.01 + Math.cos(b) * R * k, h + y * R, z + Math.sin(b) * R * k, Math.cos(b), ao === 0.5 ? -1 : 0.7, Math.sin(b), 0.95, 0.95); }
    for (let q = 0; q < S; q++) { const p = (q + 1) % S; g.tri(i0, i0 + 1 + p, i0 + 1 + q); for (let k = 0; k < 2; k++) { const o = i0 + 1 + k * S; g.tri(o + q, o + p, o + S + p); g.tri(o + q, o + S + p, o + S + q); } }
    if (v === 0) { g.color('#fff6ea').set({ ao: 1 }); for (let q = 0; q < 6; q++) { const b = q * 2.4, k = 0.25 + 0.45 * (q / 6), y = h + R * (0.72 - k * k * 0.55); g.card(x + 0.01 + Math.cos(b) * R * k, y, z + Math.sin(b) * R * k, Math.cos(b) * k, 0.9, Math.sin(b) * k, 0, R * 0.24, R * 0.24, 'solid'); } }
    for (let q = p0; q < g.piv.length; q += 3) { g.piv[q] = x; g.piv[q + 1] = -0.03; g.piv[q + 2] = z; }
  }
  return [g.build()];
}
