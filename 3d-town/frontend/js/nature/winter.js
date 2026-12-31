/** Winter dress of the flower beds: a smooth snow mound and what sticks out of it (dry stems, sprigs, berry twigs, small firs). */
import * as THREE from 'three';
import { rng } from '../lib/shared.js';
import { Geo, PAL, GROW } from './geo.js';
import { makePlant } from './trees.js';

const TAU = Math.PI * 2, sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const half = (b) => (b.shape === 'circle' ? [b.r, b.r] : [b.w / 2, b.d / 2]);
/** Snow surface above the bed, k = 0 centre .. 1 rim */
function drift(b, seed, x, z, k) {
  const w = 0.5 + 0.3 * Math.sin(x * 2.1 + seed) * Math.cos(z * 2.4 - seed * 1.3) + 0.2 * Math.sin(x * 4.3 - z * 3.1 + seed * 2);
  return 0.265 + Math.min(0.2, Math.min(...half(b)) * 0.16) * (1 - k * k) + 0.085 * w * (1 - k ** 6) - 0.17 * sm(0.93, 1, k);
}
const seedOf = (b) => rng('snow' + b.id)() * 9;
export const snowTop = (b, x, z) => { const [hw, hd] = half(b), k = b.shape === 'circle' ? Math.hypot(x, z) / hw : Math.max(Math.abs(x) / hw, Math.abs(z) / hd); return drift(b, seedOf(b), x, z, Math.min(1, k)); };

export function mound(b) {
  const [hw, hd] = half(b), seed = seedOf(b), circle = b.shape === 'circle', rim = 1 - 0.05 / Math.min(hw, hd), e = 0.02;
  // point for ring k (0..1) and angle a; rectangles use a rounded superellipse
  const at = (k, a) => { const c = Math.cos(a), s = Math.sin(a), q = circle ? 1 : (Math.abs(c) ** 16 + Math.abs(s) ** 16) ** (-1 / 16); return [c * q * hw * rim * k, s * q * hd * rim * k]; };
  return [0, 1].map((lod) => {
    const g = new Geo(), n = lod ? 16 : circle ? 30 : 40, rings = lod ? [0.5, 0.92, 1] : [0.2, 0.42, 0.62, 0.8, 0.9, 0.96, 1], h = (x, z, k) => drift(b, seed, x, z, k);
    g.set({ mode: 0, grow: GROW.snow });
    const put = (k, a) => {
      const [x, z] = at(k, a), y = h(x, z, k), [x2, z2] = at(Math.min(1, k + e), a), k0 = Math.min(1, k + e) - e, [x1, z1] = at(k0, a), dr = Math.hypot(x2 - x1, z2 - z1) || 1, sl = (h(x1, z1, k0) - h(x2, z2, k0 + e)) / dr;
      const gx = (h(x - 0.05, z, k) - h(x + 0.05, z, k)) * 10, gz = (h(x, z - 0.05, k) - h(x, z + 0.05, k)) * 10, l = Math.hypot(x, z) || 1, c = 0.9 + 0.1 * sm(0.28, 0.42, y);
      g.color('#e9f0fa', c); g.v(x, y, z, x / l * sl + gx, 1, z / l * sl + gz, 0.95, 0.95, x, 0.1, z);
    };
    put(0, 0); for (const k of rings) for (let i = 0; i < n; i++) put(k, i / n * TAU);
    g.solid();
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; g.tri(0, 1 + j, 1 + i); for (let r = 0; r < rings.length - 1; r++) { const o = 1 + r * n; g.tri(o + i, o + j, o + n + j); g.tri(o + i, o + n + j, o + n + i); } }
    return g.build();
  });
}

/** All parts grow out of the root together */
const root = (g) => { for (let i = 0; i < g.piv.length; i += 3) { g.piv[i] = g.piv[i + 2] = 0; g.piv[i + 1] = -0.05; } g.mark('x'); g.marks.wood = g.marks.leaf = 0; return g.build(); };
const WOOD = ['#6b4a35', '#7a5238', '#5c4031'], STRAW = ['#a98a55', '#b89a63', '#937546'];
function twig(g, r, a, tilt, len, w, col, fork, ends) {
  const go = (x, y, z, a, t, l, w, d) => {
    const dx = Math.cos(a) * Math.sin(t), dy = Math.cos(t), dz = Math.sin(a) * Math.sin(t), m = [x + dx * l * 0.5 + r.range(-0.012, 0.012), y + dy * l * 0.52, z + dz * l * 0.5 + r.range(-0.012, 0.012)], e = [x + dx * l, y + dy * l, z + dz * l];
    g.color(col); g.tube([[x, y, z, w], [...m, w * 0.8], [...e, w * 0.45]], d ? 3 : 4, 'solid'); ends?.(m, d); ends?.(e, d + 1);
    if (d < fork) for (const s of [-1, 1]) go(...(d ? m : m), a + s * r.range(0.7, 1.5), t + r.range(0.18, 0.4), l * r.range(0.5, 0.68), w * 0.68, d + 1);
  };
  go(0, -0.05, 0, a, tilt, len, w, 0);
}
const cap = (g, x, y, z, s) => { g.color('#eef4fc'); g.blob(x, y, z, s, s * 0.55, s, 0, 'solid', { up: 0.8 }); };
const KINDS = {
  berry(g, r, lod) {
    g.swayH = 2.4; for (let i = 0; i < (lod ? 3 : 5); i++) twig(g, r, i * 2.4 + r(), 0.12 + 0.07 * i, r.range(0.42, 0.62), 0.011, r.pick(WOOD), lod ? 0 : 1, (p, d) => {
      const n = lod ? 1 : d ? 2 : 1, R = lod ? 0.036 : 0.023; for (let k = 0; k < n; k++) { const b = k * 2.1 + i, o = lod ? 0 : 0.026; g.color(r.pick(['#d81e2c', '#c21526', '#e8343a'])).set({ ao: 1 }); g.blob(p[0] + Math.cos(b) * o, p[1] + (k - 1) * 0.018, p[2] + Math.sin(b) * o, R, R, R, 0, 'solid'); }
      if (!lod && d && r.chance(0.6)) cap(g, p[0], p[1] + 0.035, p[2], 0.03);
    });
  },
  stem(g, r, lod) {
    g.swayH = 1.6; for (let i = 0; i < (lod ? 4 : 7); i++) { const a = i * 2.4 + r(), l = r.range(0.24, 0.44); twig(g, r, a, r.range(0.05, 0.36), l, 0.007, r.pick(STRAW), !lod && i % 3 === 0 ? 1 : 0, (p, d) => { if (d < 1) return; g.color(r.pick(['#7a5a38', '#8b683f', '#6a4c30'])); g.blob(...p, 0.022, 0.03, 0.022, 0, 'solid'); if (!lod && r.chance(0.5)) cap(g, p[0], p[1] + 0.028, p[2], 0.026); }); }
  },
  sprig(g, r, lod) { // cut evergreen branches laid on the snow
    g.set({ mode: 1, pal: PAL.spruce, flutter: 0.1 }); g.s.r = g.s.g = g.s.b = 1; const n = lod ? 4 : 7, o = r() * 6;
    for (let i = 0; i < n; i++) { const a = o + i / n * TAU + r.range(-0.2, 0.2), l = r.range(0.3, 0.42), h = r.range(0.05, 0.16), c = Math.cos(a), s = Math.sin(a); g.set({ rand: r(), ao: r.range(0.75, 1) }); g.strip([[c * 0.02, 0.02, s * 0.02], [c * l * 0.55, h, s * l * 0.55], [c * l, h * 0.55, s * l]], -s, 0, c, 0.2, 'spruce', { n: [c * 0.75, 0.55, s * 0.75] }); }
    g.set({ mode: 0, ao: 1 }); for (let i = 0; i < 3; i++) { const a = o + i * 2.1; g.color(lod || i ? '#8a5a35' : '#9b6840'); g.blob(Math.cos(a) * 0.07, 0.085, Math.sin(a) * 0.07, 0.034, 0.052, 0.034, 1, 'solid'); }
  },
  lavender(g, r, lod) {
    g.swayH = 1.6; for (let i = 0; i < (lod ? 5 : 12); i++) { const a = i * 2.4, t = 0.12 + 0.42 * Math.sqrt(i / 12), l = r.range(0.3, 0.4); twig(g, r, a, t, l, 0.006, r.pick(['#8f8468', '#a2946f']), 0, (p, d) => { if (!d) return; const c = Math.cos(a) * Math.sin(t), s = Math.sin(a) * Math.sin(t); g.color(r.pick(['#7d6f7c', '#8c7c80', '#75685f'])); for (let k = 0; k < (lod ? 1 : 3); k++) g.blob(p[0] + c * 0.035 * k, p[1] + 0.034 * k, p[2] + s * 0.035 * k, 0.017 - 0.003 * k, lod ? 0.055 : 0.023, 0.017 - 0.003 * k, 0, 'solid'); if (!lod && i % 2) cap(g, p[0] + c * 0.1, p[1] + 0.098, p[2] + s * 0.1, 0.02); }); }
  },
  hydrangea(g, r, lod) { // dry tan globes, each under its own cap of snow
    g.swayH = 1.8; for (let i = 0; i < 5; i++) { const a = i * 2.4 + r(); twig(g, r, a, 0.1 + 0.11 * i, r.range(0.32, 0.46), 0.01, r.pick(WOOD), 0, (p, d) => {
      if (!d) return; const R = r.range(0.085, 0.11); g.nf = (q, n) => n.set(q.x - p[0], q.y - p[1], q.z - p[2]).normalize(); g.aof = (q) => 0.5 + 0.5 * sm(-R, R * 0.4, q.y - p[1]); g.color(r.pick(['#b58f66', '#a67f5c', '#c09c74']));
      if (lod) g.blob(...p, R, R * 0.85, R, 0, 'solid'); else for (let k = 0; k < 11; k++) { const y = 1 - 2 * (k + 0.5) / 11, c = Math.sqrt(1 - y * y), b = k * 2.4; g.card(p[0] + Math.cos(b) * c * R * 0.72, p[1] + y * R * 0.62, p[2] + Math.sin(b) * c * R * 0.72, Math.cos(b) * c, y, Math.sin(b) * c, r() * 6, R * 1.25, R * 1.25, 'hydrangea', { dome: R * 0.25 }); }
      g.nf = g.aof = null; g.color('#eef4fc'); g.blob(p[0], p[1] + R * 0.72, p[2], R * 0.86, R * 0.36, R * 0.86, lod ? 0 : 1, 'solid', { up: 0.5 }); }); }
  },
};
export const DECOR = { berry: 3, stem: 3, sprig: 2, lavender: 2, hydrangea: 2, fir: 3 };
export function decor(kind, v) {
  if (kind === 'fir') return makePlant('spruce', v).map((g) => { // town spruce geometry, rooted and seasonal
    const p = g.attributes.aPivot.array, a = g.attributes.aA.array; for (let i = 0; i < p.length; i += 3) { p[i] = p[i + 2] = 0; p[i + 1] = -0.3; } for (let i = 1; i < a.length; i += 4) a[i] = GROW.winter; g.userData.wood = g.userData.leaf = 0; return g; });
  return [0, 1].map((lod) => { const g = new Geo(); g.set({ mode: 0, grow: GROW.winter, flutter: 0 }); KINDS[kind](g, rng('w' + kind + v), lod); return root(g); });
}
/** What sticks out of the snow, derived from the flower plan. taken: a shrub or tree stands in the middle */
export function winterPlan(b, plan, taken) {
  const r = rng('winter' + b.id), [hw, hd] = half(b), out = [], free = (x, z, d) => out.every((o) => Math.hypot(o.x - x, o.z - z) > d + o.d), m = Math.min(hw, hd);
  const put = (kind, x, z, s, d) => out.push({ kind, v: r.int(0, DECOR[kind] - 1), x, z, y: snowTop(b, x, z) - 0.03, s, d, rot: r() * TAU });
  if (!taken && m > 0.42 && r.chance(0.5)) { if (b.shape === 'circle') put('fir', 0, 0, Math.min(0.24, 0.1 + m * 0.07), 0.3); else for (const x of hw > 0.9 && r.chance(0.6) ? [-hw * 0.5, hw * 0.5] : [r.range(-0.4, 0.4) * hw]) put('fir', x, 0, r.range(0.12, 0.155), 0.22); }
  const max = Math.max(3, Math.round((b.shape === 'circle' ? Math.PI * hw * hd : 4 * hw * hd) * 1.7));
  for (let n = 0; n < plan.length * 2 && out.length < max; n++) {
    const p = plan[r.int(0, plan.length - 1)]; if (taken && Math.hypot(p.x, p.z) < taken) continue;
    const dry = p.t === 'lavender' || p.t === 'hydrangea', k = dry ? p.t : r.pick(['berry', 'berry', 'sprig', 'stem', 'stem']); if (free(p.x, p.z, 0.2)) put(k, p.x, p.z, r.range(0.85, 1.12), 0.16);
  }
  return out;
}
