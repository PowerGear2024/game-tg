/** Tree and bush geometry: species -> variants -> [LOD0, LOD1, LOD2] Geo. Metres at scale 1. */
import * as THREE from 'three';
import { rng } from '../lib/shared.js';
import { Geo, PAL, GROW } from './geo.js';

const V = THREE.Vector3, sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const TAU = Math.PI * 2;

/** Lumpy crown: puffs = [{x,y,z,r}] around centre C with radii R; returns shading callbacks. */
function crownShade(C, R, puffs) {
  let cur = puffs[0];
  const nf = (p, n) => {
    let ax = p.x - cur.x, ay = p.y - cur.y, az = p.z - cur.z; const l = Math.hypot(ax, ay, az) || 1;
    let bx = (p.x - C.x) / R.x, by = (p.y - C.y) / R.y, bz = (p.z - C.z) / R.z; const m = Math.hypot(bx, by, bz) || 1;
    n.set(ax / l * 0.62 + bx / m * 0.42 + n.x * 0.12, ay / l * 0.62 + by / m * 0.42 + 0.3 + n.y * 0.12, az / l * 0.62 + bz / m * 0.42 + n.z * 0.12).normalize();
  };
  const aof = (p) => {
    const d = Math.hypot((p.x - C.x) / R.x, (p.y - C.y) / R.y, (p.z - C.z) / R.z);
    let a = 0.24 + 0.76 * sm(0.45, 1.0, d);
    a *= 0.62 + 0.38 * sm(-1, 0.55, (p.y - C.y) / R.y);
    a *= 0.42 + 0.58 * sm(-0.9, 0.55, (p.y - cur.y) / cur.r);
    for (const q of puffs) if (q !== cur) { const e = Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) / q.r; if (e < 1.05) a *= 0.5 + 0.5 * sm(0.6, 1.05, e); }
    return a;
  };
  return { nf, aof, use: (p) => { cur = p; } };
}
const fib = (i, n) => { const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y), a = i * 2.399963; return [Math.cos(a) * r, y, Math.sin(a) * r]; };

/** Dark heart of a far crown, hides the gaps between leaf cards */
function coreBlob(g, sh, C, R, lod) {
  const { nf, aof } = g; g.nf = null; g.aof = (p) => 0.2 + 0.25 * sm(-0.4, 1, (p.y - C.y) / R.y); g.set({ rand: 0, ao: 1, flutter: 0, mode: 2 });
  g.blob(C.x, C.y, C.z, R.x * 0.74, R.y * 0.76, R.z * 0.74, lod === 1 ? 1 : 0, 'box', { rep: 2.4, fn: (x, y, z) => 1 + 0.1 * Math.sin(x * 5 + y * 3) * Math.sin(z * 5) }); g.set({ mode: 1 }); g.nf = nf; g.aof = aof;
}
/** Leaf shell of one puff */
function leafPuff(g, r, p, { cards, size, tile, flat = 0.55, droop = 0, sq = 1, inner = true, coreK = 0.74, core = 0, coreTile = 'box' }) {
  if (inner) {
    g.set({ rand: 0.05, flutter: 0, ao: 0.42, mode: 2 });
    const f = (x, y, z) => 1 + 0.12 * Math.sin(x * 5 + p.x * 3) + 0.1 * Math.sin(y * 6 + z * 4 + p.z);
    g.blob(p.x, p.y, p.z, p.r * coreK, p.r * coreK * sq, p.r * coreK, core, coreTile, { rep: 1.6, fn: f });
  }
  g.set({ mode: 1 });
  const o = r() * 6;
  for (let i = 0; i < cards; i++) {
    let [x, y, z] = fib(i, cards); const c = Math.cos(o), s = Math.sin(o); [x, z] = [x * c + z * s, z * c - x * s];
    const k = p.r * r.range(0.74, 0.95), t = flat;
    g.set({ rand: r(), flutter: 1, ao: r.range(0.88, 1) });
    const w = size * r.range(0.82, 1.2);
    g.card(p.x + x * k, p.y + y * k * sq - droop * w * 0.3, p.z + z * k, x + r.range(-t, t), y * (1 - droop) + r.range(-t, t) + 0.12, z + r.range(-t, t), r() * TAU, w, w, tile, { bb: true });
  }
}

function branchPath(from, to, r0, r1, seg, sag, r) {
  const pts = [], dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z, l = Math.hypot(dx, dz) + 0.01, jx = r.range(-0.08, 0.08), jz = r.range(-0.08, 0.08);
  for (let i = 0; i <= seg; i++) { const t = i / seg, h = Math.sin(t * Math.PI); pts.push([from.x + dx * t + h * jx * l, from.y + dy * t + sag * h * l, from.z + dz * t + h * jz * l, r0 + (r1 - r0) * t]); }
  return pts;
}

const BARK = { oak: ['#c2a283', 'bark'], maple: ['#bfa48c', 'bark'], birch: ['#ffffff', 'birchbark'], willow: ['#bda98a', 'bark'], apple: ['#c4a284', 'bark'], cherry: ['#a98a78', 'bark'], linden: ['#bba893', 'bark'], sapling: ['#c8a47a', 'bark'] };

/** cfg: {th trunk height to first fork, tr trunk radius, C, R, n puffs, pr [lo,hi] puff radius, tile, card size, cards, yMin lowest puff dir} */
function broadleaf(species, cfg, seed) {
  const r = rng(species + seed), C = new V(cfg.lean ? r.range(-1, 1) * cfg.lean : 0, cfg.cy, cfg.lean ? r.range(-1, 1) * cfg.lean : 0), R = new V(...cfg.R).multiplyScalar(r.range(0.95, 1.05));
  const pal = PAL[cfg.pal || species], [bc, bt] = BARK[species], puffs = [];
  for (let i = 0; i < cfg.n; i++) {
    let [x, y0, z] = fib(i, cfg.n); x += r.range(-0.16, 0.16); z += r.range(-0.16, 0.16); const pr = r.range(...cfg.pr), y = Math.max(cfg.yMin ?? -0.6, y0 + r.range(-0.1, 0.1)), k = r.range(0.84, 1.14);
    puffs.push({ x: C.x + x * (R.x - pr * 0.78) * k, y: C.y + y * (R.y - pr * 0.72) * k, z: C.z + z * (R.z - pr * 0.78) * k, r: pr });
  }
  if (cfg.top) puffs.push({ x: C.x, y: C.y + R.y - cfg.pr[0] * 0.7, z: C.z, r: cfg.pr[0] });
  const sh = crownShade(C, R, puffs), H = C.y + R.y, height = H;
  const fork = new V(C.x * 0.5, cfg.th, C.z * 0.5), out = [];
  const trunkPts = [];
  const bend = [r.range(-0.06, 0.06), r.range(-0.06, 0.06)];
  for (let i = 0; i <= 5; i++) { const t = i / 5, y = t * (C.y + R.y * 0.25); trunkPts.push([C.x * t * t + Math.sin(t * 3) * bend[0] * cfg.th, y - (i ? 0 : 0.25), C.z * t * t + Math.sin(t * 3 + 1) * bend[1] * cfg.th, cfg.tr * (i ? 1 - t * 0.72 : 1.0)]); }
  trunkPts.splice(1, 0, [trunkPts[0][0], cfg.tr * 1.1, trunkPts[0][2], cfg.tr * 0.98]);
  const flareA = r() * 6, nb = 5, flare = (a, i) => (i === 0 ? 1.55 + 0.42 * Math.cos(a * nb + flareA) : i === 1 ? 1.12 + 0.16 * Math.cos(a * nb + flareA) : 1 + 0.06 * Math.cos(a * 3 + i));
  const at = (y) => { for (let i = 1; i < trunkPts.length; i++) if (trunkPts[i][1] >= y) { const a = trunkPts[i - 1], b = trunkPts[i], t = (y - a[1]) / (b[1] - a[1]); return a.map((v, k) => v + (b[k] - v) * t); } return trunkPts.at(-1); };
  for (let lod = 0; lod < 3; lod++) {
    const g = new Geo(), q = rng(species + seed + 'l' + lod); g.swayH = height;
    g.set({ pal, mode: 0, flutter: 0 });
    // bare twigs, visible only when leaves are gone
    g.set({ grow: GROW.bare }).color(species === 'birch' ? '#6b5a50' : bc, species === 'birch' ? 1 : 0.8);
    const tw = lod === 0 ? 3 : 1, ts = [2.0, 2.3, 2.6][lod];
    for (const p of puffs) for (let i = 0; i < tw; i++) {
      const dx = p.x - C.x + q.range(-0.5, 0.5) * p.r * 1.6, dy = p.y - fork.y + q.range(0, 0.6), dz = p.z - C.z + q.range(-0.5, 0.5) * p.r * 1.6, up = new V(dx, dy, dz).normalize();
      if (cfg.weep) up.y = -0.25; g.set({ rand: q() * 0.3 });
      g.nf = (_, n) => { const h = Math.hypot(up.x, up.z) || 1; n.set(up.x / h, 0.42, up.z / h).normalize(); }
      g.card(p.x - up.x * p.r * 0.9, p.y - up.y * p.r * 0.9, p.z - up.z * p.r * 0.9, q.range(-1, 1), q.range(-0.4, 0.4), q.range(-1, 1), 0, p.r * ts, p.r * ts, 'twig', { anchor: 1, up }); g.nf = null;
    }
    g.mark('wood').set({ grow: 0, rand: 0 }).color(bc);
    g.aof = (p) => 0.55 + 0.45 * (1 - sm(cfg.th * 0.8, C.y, p.y)) * sm(-0.1, 0.5, p.y + 0.12);
    g.tube(lod === 2 ? [trunkPts[0], trunkPts[2], trunkPts.at(-1)] : lod === 1 ? trunkPts.filter((_, i) => i !== 3 && i !== 5) : trunkPts, [9, 6, 4][lod], bt, { flare: lod < 2 ? flare : null });
    if (lod < 2) for (const [bi, p] of puffs.entries()) {
      if (lod && bi % 2) continue;
      const f = at(Math.max(cfg.th * r.range(0.86, 1), Math.min(C.y, p.y - p.r * 0.9 - q.range(0.2, 0.7))));
      g.tube(branchPath(new V(f[0], f[1], f[2]), p, Math.min(f[3] * 0.62, cfg.tr * 0.5), cfg.tr * 0.1, lod ? 2 : 4, cfg.sag ?? 0.12, q), lod ? 3 : 5, bt);
    }
    g.aof = null; g.mark('leaf').set({ mode: 1, grow: 0 }); g.s.r = g.s.g = g.s.b = 1; g.nf = sh.nf; g.aof = sh.aof;
    const mul = [1, 0.36, 0.2][lod], sz = [1, 1.5, 2.05][lod];
    if (lod) coreBlob(g, sh, C, R, lod);
    for (const [i, p] of puffs.entries()) { if (lod === 2 && i % 2 && i < puffs.length - 1) continue; const P = lod === 2 ? { ...p, r: p.r * 1.2 } : p; sh.use(P); leafPuff(g, q, P, { cards: Math.max(4, Math.round(cfg.cards * mul)), size: cfg.size * sz, tile: cfg.tile, inner: !lod, droop: cfg.droop || 0 }); }
    if (cfg.weep) weep(g, q, C, R, lod, cfg);
    if (cfg.extra) cfg.extra(g, q, puffs, lod, sh);
    out.push(g.build());
  }
  return out;
}
function weep(g, r, C, R, lod, cfg) {
  const n = [84, 34, 14][lod], w = [0.62, 1.0, 1.7][lod]; g.nf = (p, k) => k.set((p.x - C.x) / R.x, 0.35 + (p.y - C.y) / R.y * 0.4, (p.z - C.z) / R.z).normalize();
  g.aof = (p) => 0.5 + 0.5 * sm(0.45, 1.05, Math.hypot((p.x - C.x) / R.x, (p.z - C.z) / R.z));
  for (let i = 0; i < n; i++) {
    const a = i * 2.4 + r.range(-0.2, 0.2), k = r.range(0.62, 1.0), x = Math.cos(a), z = Math.sin(a), X = C.x + x * R.x * k, Z = C.z + z * R.z * k, y = C.y + R.y * Math.sqrt(Math.max(0, 1 - k * k)) * 0.7 + 0.1, l = Math.min(y - 0.5, r.range(2.1, 3.3));
    g.set({ rand: r(), flutter: 1 }); const pts = [[X, y, Z], [X + x * 0.32, y - l * 0.35, Z + z * 0.32], [X + x * 0.4, y - l, Z + z * 0.4]], t = r.range(-0.5, 0.5);
    g.strip(lod === 2 ? [pts[0], pts[2]] : pts, -Math.sin(a + t), 0, Math.cos(a + t), w, 'willow', { flip: true });
  }
}
const blossoms = (grow, tint, per) => (g, r, puffs, lod, sh) => {
  g.set({ mode: 0, grow, flutter: 0.6 }).color(tint);
  const n = [per, Math.round(per * 0.42), Math.round(per * 0.2)][lod], s = [0.78, 1.15, 1.7][lod];
  for (const p of puffs) { sh.use(p); for (let i = 0; i < n; i++) { const [x, y, z] = fib(i, n), k = p.r * r.range(0.9, 1.06); g.set({ rand: r(), ao: r.range(0.9, 1) }); g.card(p.x + x * k, p.y + y * k, p.z + z * k, x + r.range(-0.3, 0.3), y + 0.2 + r.range(-0.3, 0.3), z + r.range(-0.3, 0.3), r() * TAU, s, s, 'blossom', { bb: true }); } }
};
const fruits = (grow, col, size, per) => (g, r, puffs, lod, sh) => {
  if (lod === 2) return; g.set({ mode: 0, grow, flutter: 0 });
  for (const p of puffs) { sh.use(p); for (let i = 0; i < (lod ? per >> 1 : per); i++) { const a = r() * TAU, y = r.range(-0.65, 0.5), k = p.r * 1.02, c = Math.sqrt(1 - y * y); g.set({ rand: r(), ao: 1 }).color(r.pick(col)); const s = size * (lod ? 1.3 : 1) * r.range(0.85, 1.1); g.blob(p.x + Math.cos(a) * c * k, p.y + y * k, p.z + Math.sin(a) * c * k, s, s, s, 0, 'solid'); } }
};

function spruce(seed) {
  const r = rng('spruce' + seed), H = [8.2, 7.2, 9][seed % 3], W = [2.0, 2.15, 1.85][seed % 3], out = [];
  for (let lod = 0; lod < 3; lod++) {
    const g = new Geo(), q = rng('spr' + seed + lod), tiers = [17, 14, 11][lod]; g.swayH = H; g.set({ pal: PAL.spruce }).mark('wood').color('#b08a6c');
    g.tube([[0, -0.25, 0, 0.2], [0, 0.3, 0, 0.17], [0, H * 0.5, 0, 0.1], [0, H * 0.97, 0, 0.02]], [7, 5, 3][lod], 'bark', { flare: (a, i) => (i ? 1 : 1.5 + 0.3 * Math.cos(a * 4)) });
    g.mark('leaf').set({ mode: 1 }); g.s.r = g.s.g = g.s.b = 1;
    const radAt = (y) => W * Math.pow(1 - (y - 0.55) / (H - 0.45), 0.86);
    g.nf = (p, n) => { const l = Math.hypot(p.x, p.z) || 1; n.set(p.x / l * 0.85 + n.x * 0.2, 0.44, p.z / l * 0.85 + n.z * 0.2).normalize(); };
    g.aof = (p) => { const k = Math.hypot(p.x, p.z) / Math.max(0.12, radAt(Math.min(H - 0.2, p.y))); return 0.24 + 0.76 * sm(0.15, 1, k); };
    for (let i = 0; i < 3; i++) { const y0 = 0.7 + i * H * 0.3, y1 = Math.min(H - 0.3, y0 + H * 0.36); g.set({ rand: 0, ao: [0.3, 0.3, 0.36][lod], flutter: 0, mode: 2 }); const ck = [0.4, 0.42, 0.46][lod] * (1 - i * 0.22); g.tube([[0, y0, 0, radAt(y0) * ck], [0, y1, 0, radAt(y1) * ck * 0.55]], [7, 6, 5][lod], 'box'); }
    g.set({ mode: 1 });
    for (let i = 0; i < tiers; i++) {
      const t = i / (tiers - 1), y = 0.75 + (H - 1.35) * Math.pow(t, [0.86, 0.78, 0.74][lod]), L = radAt(y) * r.range(0.93, 1.07) + 0.12, n = Math.max(4, Math.round([10, 7, 5][lod] * (1 - t * 0.45))), o = i * 1.13;
      for (let k = 0; k < n; k++) {
        const a = o + k / n * TAU + q.range(-0.14, 0.14), l = L * q.range(0.86, 1.1), c = Math.cos(a), s = Math.sin(a), dr = l * q.range(0.3, 0.42) * [1.15, 1.35, 1.6][lod] + t * [0.06, 0.16, 0.26][lod], w = Math.min(l * 1.0, TAU * l / n * [1.35, 1.35, 1.6][lod]) + 0.16;
        g.set({ rand: q(), flutter: 0.5, ao: q.range(0.88, 1) }); const y1 = y + q.range(-0.1, 0.1);
        const pts = lod === 2 ? [[c * 0.05, y1, s * 0.05], [c * l, y1 - dr, s * l]] : [[c * 0.05, y1, s * 0.05], [c * l * 0.55, y1 - dr * 0.3, s * l * 0.55], [c * l, y1 - dr * 0.82, s * l]];
        g.strip(pts, -s, 0, c, w, 'spruce');
        if (lod === 0) { const h = l * 0.42; g.strip([[c * l * 0.2, y1 - 0.02, s * l * 0.2], [c * l * 0.97, y1 - dr * 0.95, s * l * 0.97]], 0, 1, 0, h, 'spruce', { n: [c, 0.4, s] }); }
      }
    }
    g.set({ rand: 0.5, flutter: 0.2, ao: 1 }); for (let k = 0; k < 3; k++) g.card(0, H - 0.85, 0, Math.cos(k * 1.05), 0, Math.sin(k * 1.05), 0, 0.62, 1.15, 'spruce', { anchor: 1 });
    out.push(g.build());
  }
  return out;
}
function pine(seed) {
  const r = rng('pine' + seed), H = [8.6, 7.4, 9.2][seed % 3], lean = [r.range(-0.7, 0.7), r.range(-0.7, 0.7)], puffs = [], out = [], n = 9 + seed % 3;
  for (let i = 0; i < n; i++) { const t = i / (n - 1), a = i * 2.4 + seed, d = (1 - t) * 1.55 + 0.15, y = H * (0.5 + 0.47 * t); puffs.push({ x: Math.cos(a) * d + lean[0] * t, y, z: Math.sin(a) * d + lean[1] * t, r: 1.12 - 0.3 * t }); }
  const C = new V(lean[0] * 0.5, H * 0.74, lean[1] * 0.5), R = new V(2.5, H * 0.31, 2.5), sh = crownShade(C, R, puffs);
  const pts = [0, 0.04, 0.3, 0.6, 0.98].map((t, i) => [lean[0] * t * t, H * t - (i ? 0 : 0.25), lean[1] * t * t, 0.25 * (1 - t * 0.8)]);
  for (let lod = 0; lod < 3; lod++) {
    const g = new Geo(), q = rng('pn' + seed + lod); g.swayH = H; g.set({ pal: PAL.pine }).mark('wood').color('#d9905f');
    g.tube(lod === 2 ? [pts[0], pts[2], pts[4]] : pts, [9, 6, 4][lod], 'bark', { flare: (a, i) => (i ? 1 : 1.5 + 0.35 * Math.cos(a * 4 + seed)) });
    if (lod < 2) { puffs.forEach((p) => { const t = p.y / H - 0.07; g.tube(branchPath(new V(lean[0] * t * t, t * H, lean[1] * t * t), p, 0.075, 0.025, lod ? 2 : 3, 0.05, q), lod ? 3 : 5, 'bark'); }); for (let i = 0; i < 3; i++) { const a = q() * 6, y = H * q.range(0.25, 0.42); g.tube([[lean[0] * 0.1, y, lean[1] * 0.1, 0.04], [Math.cos(a) * 0.7, y + 0.12, Math.sin(a) * 0.7, 0.012]], 3, 'bark'); } }
    g.mark('leaf').set({ mode: 1 }); g.s.r = g.s.g = g.s.b = 1; g.nf = sh.nf; g.aof = sh.aof;
    for (const p of puffs) { sh.use(p); leafPuff(g, q, p, { cards: [34, 13, 6][lod], size: [0.92, 1.4, 1.85][lod], tile: 'pine', sq: 0.6, flat: 0.85, inner: !lod, coreK: 0.72 }); }
    out.push(g.build());
  }
  return out;
}

const TREES = {
  oak: (s) => broadleaf('oak', { th: [2.0, 1.8, 2.2][s], tr: 0.34, cy: [4.35, 4.0, 4.7][s], R: [[2.5, 1.95, 2.5], [2.75, 1.7, 2.5], [2.25, 2.2, 2.3]][s], n: 21, pr: [0.66, 1.02], tile: 'oak', size: 0.92, cards: 25, lean: 0.3, top: true }, s),
  maple: (s) => broadleaf('maple', { th: [2.0, 2.2, 1.9][s], tr: 0.27, cy: [4.3, 4.7, 4.1][s], R: [[2.1, 2.1, 2.1], [2.0, 2.4, 2.0], [2.25, 1.95, 2.1]][s], n: 20, pr: [0.6, 0.92], tile: 'maple', size: 0.88, cards: 24, lean: 0.2, top: true }, s),
  linden: (s) => broadleaf('linden', { th: 1.9, tr: 0.3, cy: [4.6, 4.9, 4.5][s], R: [[1.95, 2.6, 1.95], [2.05, 2.85, 2.05], [2.2, 2.5, 2.1]][s], n: 22, pr: [0.6, 0.9], tile: 'birch', size: 0.86, cards: 24, lean: 0.15, top: true }, s),
  birch: (s) => broadleaf('birch', { th: 2.3, tr: 0.17, cy: [4.9, 5.3, 4.6][s], R: [[1.5, 2.5, 1.5], [1.4, 2.8, 1.45], [1.6, 2.3, 1.5]][s], n: 18, pr: [0.44, 0.72], tile: 'birch', size: 0.76, cards: 20, lean: 0.45, top: true, droop: 0.4, sag: 0.05 }, s),
  willow: (s) => broadleaf('willow', { th: 1.9, tr: 0.36, cy: 4.1, R: [2.6, 1.55, 2.6], n: 10, pr: [0.9, 1.2], tile: 'birch', size: 0.95, cards: 24, lean: 0.35, top: true, weep: true, yMin: -0.1 }, s),
  apple: (s) => broadleaf('apple', { th: 1.25, tr: 0.2, cy: [2.75, 2.6, 2.9][s], R: [[1.7, 1.25, 1.7], [1.85, 1.15, 1.65], [1.5, 1.35, 1.6]][s], n: 14, pr: [0.48, 0.72], tile: 'oak', size: 0.7, cards: 24, lean: 0.25, top: true, extra: (...a) => { blossoms(GROW.appleBlossom, '#fff0f3', 13)(...a); fruits(GROW.fruit, ['#d8281c', '#e2531f', '#c81f2a'], 0.085, 4)(...a); } }, s),
  cherry: (s) => broadleaf('cherry', { th: 1.35, tr: 0.2, cy: [3.0, 3.2, 2.85][s], R: [[1.8, 1.35, 1.8], [1.65, 1.55, 1.7], [2.0, 1.2, 1.8]][s], n: 15, pr: [0.5, 0.76], tile: 'oak', size: 0.7, cards: 22, lean: 0.35, top: true, extra: (...a) => { blossoms(GROW.cherryBlossom, '#ffb4cc', 22)(...a); fruits(GROW.fruit, ['#b01028', '#7d0f22'], 0.05, 4)(...a); } }, s),
  sapling: (s) => broadleaf('sapling', { pal: ['linden', 'maple', 'birch'][s], th: 0.95, tr: 0.055, cy: 1.75, R: [0.62, 0.78, 0.62], n: 6, pr: [0.34, 0.44], tile: ['birch', 'maple', 'birch'][s], size: 0.5, cards: 16, lean: 0.05, top: true }, s),
  spruce, pine,
};

/* ---------- bushes ---------- */
function shrub(seed, cfg) {
  const r = rng('shrub' + cfg.key + seed), C = new V(0, cfg.R[1] * 0.72, 0), R = new V(...cfg.R), puffs = [], out = [];
  for (let i = 0; i < cfg.n; i++) { const a = i * 2.4 + seed, t = i / cfg.n, d = Math.sqrt(1 - t) * 0.62, pr = r.range(...cfg.pr); puffs.push({ x: Math.cos(a) * d * R.x, z: Math.sin(a) * d * R.z, y: Math.max(pr * 0.62, C.y * (0.55 + 0.95 * t) + r.range(-0.05, 0.08)), r: pr }); }
  const sh = crownShade(C, R, puffs), S0 = { ...sh, aof: (p) => sh.aof(p) * (0.55 + 0.45 * sm(0, R.y * 0.7, p.y)) };
  for (let lod = 0; lod < 3; lod++) {
    const g = new Geo(), q = rng('sb' + cfg.key + seed + lod); g.swayH = R.y * 4; g.set({ pal: PAL[cfg.pal], mode: 0, grow: cfg.evergreen ? 0 : GROW.bare }).color('#7d6350');
    if (!cfg.evergreen) for (let i = 0; i < [12, 6, 3][lod]; i++) { const a = i * 2.4; g.set({ rand: q() * 0.3 }); g.nf = (_, n) => n.set(Math.cos(a), 0.45, Math.sin(a)).normalize(); g.card(Math.cos(a) * 0.12, 0, Math.sin(a) * 0.12, Math.sin(a), 0, Math.cos(a), q.range(-0.5, 0.5), R.x * 1.5, R.y * 1.35, 'twig', { anchor: 1 }); g.nf = null; }
    g.mark('wood').mark('leaf').set({ mode: 1, grow: 0 }); g.s.r = g.s.g = g.s.b = 1; g.nf = sh.nf; g.aof = S0.aof;
    if (lod) coreBlob(g, sh, C, R, lod);
    for (const [i, p] of puffs.entries()) { if (lod === 2 && i % 2) continue; const P = lod === 2 ? { ...p, r: p.r * 1.2 } : p; sh.use(P); leafPuff(g, q, P, { cards: Math.max(4, Math.round(cfg.cards * [1, 0.36, 0.22][lod])), size: cfg.size * [1, 1.5, 1.9][lod], tile: cfg.tile, flat: 0.6, inner: !lod, coreK: 0.78, sq: cfg.sq || 1 }); }
    if (cfg.flowers) {
      const [tile, cols, size, per] = cfg.flowers; g.set({ mode: 0, grow: GROW.shrubFlower, flutter: 0.5 });
      for (const p of puffs) { sh.use(p); const n = [per, per >> 1, 2][lod]; for (let i = 0; i < n; i++) { const a = q() * TAU, y = q.range(-0.05, 1), c = Math.sqrt(1 - y * y), k = p.r * 1.06, s = size * [1, 1.35, 2.1][lod] * q.range(0.85, 1.15); g.set({ rand: q(), ao: 1 }).color(q.pick(cols)); g.card(p.x + Math.cos(a) * c * k, p.y + y * k, p.z + Math.sin(a) * c * k, Math.cos(a) * c, y + 0.35, Math.sin(a) * c, q() * 6, s, s, tile, tile === 'hydrangea' ? { bb: true } : { dome: lod ? 0 : s * 0.24 }); } }
    }
    if (cfg.berries && lod < 2) { g.set({ mode: 0, grow: GROW.berries }).color(cfg.berries); for (const p of puffs) { sh.use(p); for (let i = 0; i < (lod ? 3 : 10); i++) { const a = q() * TAU, y = q.range(-0.2, 0.95), c = Math.sqrt(1 - y * y), k = p.r * 1.03; g.set({ rand: q(), ao: 1 }); g.blob(p.x + Math.cos(a) * c * k, p.y + y * k, p.z + Math.sin(a) * c * k, 0.035, 0.035, 0.035, 0, 'solid'); } } }
    out.push(g.build());
  }
  return out;
}
function topiary(seed) {
  const out = [];
  for (let lod = 0; lod < 3; lod++) {
    const g = new Geo(), q = rng('top' + seed + lod); g.swayH = 8; g.mark('wood').color('#8a6a4c'); g.tube([[0, -0.1, 0, 0.055], [0, 1.0, 0, 0.045]], 5, 'bark');
    g.mark('leaf').set({ pal: PAL.box, mode: 1 }); g.s.r = g.s.g = g.s.b = 1;
    const parts = seed === 0 ? [[0, 1.15, 0, 0.5, 0.5]] : seed === 1 ? [[0, 0.32, 0, 0.5, 0.42], [0, 0.95, 0, 0.36, 0.34], [0, 1.45, 0, 0.23, 0.24]] : null;
    const sz = [0.36, 0.55, 0.85][lod], k = [1, 0.4, 0.17][lod];
    const put = (n, fn) => { for (let i = 0; i < n; i++) { const [x, y, z, nx, ny, nz] = fn(i, n); g.set({ rand: q(), flutter: 0.25, ao: q.range(0.8, 1) }); g.card(x, y, z, nx + q.range(-0.35, 0.35), ny + q.range(-0.35, 0.35), nz + q.range(-0.35, 0.35), q() * 6, sz, sz, 'box', { bb: true }); } };
    if (parts) for (const [x, y, z, R, Ry] of parts) {
      g.nf = (p, n) => n.set(p.x - x, (p.y - y) + 0.06, p.z - z).normalize(); g.aof = (p) => 0.5 + 0.5 * sm(-Ry, Ry * 0.5, p.y - y);
      g.set({ rand: 0, ao: 0.6, mode: 2 }); g.blob(x, y, z, R * 0.93, Ry * 0.93, R * 0.93, 1, 'box', { rep: 2 }); g.set({ mode: 1 }); put(Math.round(150 * R / 0.5 * k), (i, n) => { const [a, b, c] = fib(i, n); return [x + a * R * 0.92, y + b * Ry * 0.92, z + c * R * 0.92, a, b, c]; });
    } else {
      const H = 1.9, R = 0.55; g.nf = (p, n) => { const l = Math.hypot(p.x, p.z) || 1; n.set(p.x / l, 0.4, p.z / l).normalize(); }; g.aof = (p) => 0.5 + 0.5 * sm(0, 0.8, p.y);
      g.set({ rand: 0, ao: 0.6, mode: 2 }); g.tube([[0, 0.05, 0, R * 0.92], [0, H * 0.5, 0, R * 0.48], [0, H * 0.96, 0, 0.03]], 9, 'box'); g.set({ mode: 1 });
      put(Math.round(210 * k), (i, n) => { const t = 1 - Math.sqrt(1 - (i + 0.5) / n), a = i * 2.4, rr = R * (1 - t) * 0.96; return [Math.cos(a) * rr, 0.06 + t * H, Math.sin(a) * rr, Math.cos(a), 0.3, Math.sin(a)]; });
    }
    out.push(g.build());
  }
  return out;
}
const PINKS = [['#f0508c', '#ff86b0', '#d93a7c'], ['#ffffff', '#ffe9ef', '#ffd3df'], ['#c653c9', '#e07ae0', '#a54cc0'], ['#ffb43c', '#ff8a3a', '#ffd45e']];
const BUSHES = {
  round: (s) => shrub(s, { key: 'r', pal: 'box', evergreen: false, R: [[0.8, 0.85, 0.8], [0.9, 0.72, 0.75], [0.7, 0.98, 0.7]][s], n: 7, pr: [0.36, 0.48], cards: 24, size: 0.46, tile: ['birch', 'box', 'oak'][s] }),
  flowering: (s) => shrub(s, { key: 'f', pal: 'shrub', R: [[0.85, 0.85, 0.85], [0.8, 0.95, 0.8], [0.9, 0.78, 0.8], [0.75, 0.85, 0.75]][s], n: 7, pr: [0.36, 0.48], cards: 20, size: 0.48, tile: 'oak', flowers: [['hydrangea', 'rose', 'hydrangea', 'aster'][s], PINKS[s], [0.31, 0.21, 0.29, 0.2][s], [9, 14, 10, 16][s]] }),
  berry: (s) => shrub(s, { key: 'b', pal: 'berry', R: [[0.72, 0.9, 0.72], [0.8, 0.8, 0.7]][s], n: 6, pr: [0.34, 0.46], cards: 22, size: 0.44, tile: 'birch', berries: ['#d3202a', '#e0561c'][s] }),
  juniper: (s) => shrub(s, { key: 'j', pal: 'juniper', evergreen: true, R: [[1.0, 0.5, 0.9], [0.45, 1.45, 0.45]][s], n: s ? 8 : 9, pr: s ? [0.3, 0.38] : [0.32, 0.42], cards: 26, size: 0.4, tile: 'pine', sq: s ? 1.25 : 0.7 }),
  topiary,
};
export const VARIANTS = { oak: 3, maple: 3, birch: 3, linden: 3, willow: 2, apple: 3, cherry: 3, sapling: 3, spruce: 3, pine: 3, round: 3, flowering: 4, berry: 2, juniper: 2, topiary: 3 };
export const makePlant = (kind, variant) => (TREES[kind] || BUSHES[kind])(variant);
export const isTree = (k) => k in TREES;
export const palOf = (k, v) => ({ round: PAL.box, flowering: PAL.shrub, topiary: PAL.box, sapling: PAL[['linden', 'maple', 'birch'][v]] }[k] ?? PAL[k]);
