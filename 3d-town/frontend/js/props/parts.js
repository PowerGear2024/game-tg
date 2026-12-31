/** Palette and sub-assemblies shared by the kinds. */
import { wood, stone, iron, paint, cloth, plain, glow, glass, mat, DETAIL } from './kit.js';

export const T = {
  oak: wood('#96613a'), oakD: wood('#6b4226'), oakL: wood('#b98a55'), honey: wood('#ad7440'), grey: wood('#8f8271'), pale: wood('#d1ab77'), bark: wood('#6a4a33', { r: 0.95, j: 0.15 }),
  stone: stone('#aaa093'), stoneD: stone('#857c72'), stoneL: stone('#c6bcac'), stoneW: stone('#b7a48c'), concrete: stone('#b4b1ab'), brick: stone('#b25a41', { j: 0.16 }),
  iron: iron('#2e3037'), ironL: iron('#5a5f69'), steel: iron('#9aa1aa', { m: 0.45, r: 0.35 }), rust: iron('#8a5638', { m: 0.1, r: 0.8 }), brass: iron('#d3a043', { m: 0.45, r: 0.32 }), copper: iron('#c07a4b', { m: 0.35 }), verdigris: iron('#6f9f8c', { m: 0.1, r: 0.6 }),
  rubber: plain('#24252a', { r: 0.92 }), chrome: iron('#cfd5db', { m: 0.5, r: 0.2 }), black: plain('#1c1d21', { r: 0.6 }), white: paint('#f2ede2'), cream: paint('#efe0bd'),
  soil: plain('#4d3626', { r: 1, d: DETAIL.stone }), sand: plain('#e2c48c', { r: 1, d: DETAIL.stone }), hay: mat('#ddb352', { r: 1, d: DETAIL.cloth, j: 0.1 }), hayD: mat('#b98a35', { r: 1, d: DETAIL.cloth, j: 0.12 }),
  rope: cloth('#c4a06a'), burlap: cloth('#c2a071', { j: 0.1 }), snow: plain('#f3f7ff', { r: 0.8, j: 0.02 }), lamp: glow('#ffc874', 0.62), lampOff: plain('#4a4640', { r: 0.25 }), windowG: glass('#a9d2e2'),
};
export const FLOWERS = { spring: ['#f7d34a', '#f28ab2', '#ffffff', '#b689e0'], warm: ['#ef5a3c', '#f7a02f', '#f9d14b', '#e23b58'], cool: ['#6f86e8', '#a879de', '#ffffff', '#5fb4e8'], rose: ['#e5486f', '#f48aa8', '#ffd3df', '#c22a50'], mixed: ['#ef5a6f', '#f9c440', '#ffffff', '#a86fd8', '#f58a3c', '#f29ac0'] };

/** Square lantern hanging/standing on its base. s = width at the top. */
export function lantern(k, at, s = 0.3, o = {}) {
  const I = o.metal || T.iron, h = s * 1.35, b = s * 0.62;
  return k.g(at, [0, 0, o.tilt || 0], () => {
    k.box(b * 0.72, s * 0.1, b * 0.72, I, { at: [0, -s * 0.1, 0] }).box(b * 1.12, s * 0.09, b * 1.12, I, { keep: true });
    const y = s * 0.09;
    if (k.far) return void k.box(b * 0.95, h, b * 0.95, o.broken ? T.lampOff : T.lamp, { at: [0, y, 0], tx: s / b * 0.98, tz: s / b * 0.98, keep: true }).box(s * 1.22, s * 0.5, s * 1.22, I, { at: [0, y + h, 0], tx: 0.25, tz: 0.25, keep: true });
    k.box(b * 0.86, h, b * 0.86, o.broken ? T.lampOff : T.lamp, { at: [0, y, 0], tx: s / b * 0.98, tz: s / b * 0.98, b: 0, keep: true });
    if (k.lod < 2) for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.bar([sx * b * 0.47, y, sz * b * 0.47], [sx * s * 0.47, y + h, sz * s * 0.47], s * 0.085, s * 0.085, I, { b: 0.004 });
    if (!k.lod) for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { k.bar([x * b * 0.44, y, z * b * 0.44], [x * s * 0.455, y + h, z * s * 0.455], s * 0.035, s * 0.035, I, { b: 0 }); k.box(x ? 0.012 : s * 0.8, s * 0.035, z ? 0.012 : s * 0.8, I, { at: [x * s * 0.4, y + h * 0.62, z * s * 0.4], b: 0 }); }
    k.box(s * 1.1, s * 0.09, s * 1.1, I, { at: [0, y + h, 0] }).box(s * 1.22, s * 0.42, s * 1.22, I, { at: [0, y + h + s * 0.09, 0], tx: 0.3, tz: 0.3, b: 0.012, keep: true });
    k.box(s * 0.32, s * 0.12, s * 0.32, I, { at: [0, y + h + s * 0.5, 0] }).sphere(s * 0.09, I, { at: [0, y + h + s * 0.7, 0], s: [1, 1.5, 1], seg: 7, rings: 5 });
  });
}
/** Spoked cart wheel, axle along x. */
export function cartWheel(k, at, r, w = 0.07, o = {}) {
  const W = o.wood || T.oak;
  return k.g(at, o.z ? [Math.PI / 2, 0, 0] : [0, 0, Math.PI / 2], () => {
    k.hoop(r * 0.8, r * 0.965, w, W, { at: [0, -w / 2, 0], seg: 20 }).hoop(r * 0.95, r, w * 0.86, T.iron, { at: [0, -w * 0.43, 0], seg: 20 });
    k.cyl(r * 0.17, r * 0.17, w * 1.9, W, { at: [0, -w * 0.95, 0], seg: 10 }).cyl(r * 0.09, r * 0.09, w * 2.4, T.iron, { at: [0, -w * 1.2, 0], seg: 8 });
    const n = o.spokes || 8; for (let i = 0; i < n; i++) k.g([0, 0, 0], [0, (i / n) * Math.PI * 2 + 0.2, 0], () => k.box(w * 0.55, w * 0.6, r * 0.7, W, { at: [0, -w * 0.3, r * 0.48], b: 0.008, keep: k.lod < 2 }));
  });
}
/** Rubber tyre + rim, axle along x; outward = +x */
export function tyre(k, at, r, w, o = {}) {
  return k.g(at, [0, 0, -Math.PI / 2], () => {
    k.lathe([[r * 0.62, -w / 2], [r * 0.9, -w / 2], [r, -w * 0.28], [r, w * 0.28], [r * 0.9, w / 2], [r * 0.62, w / 2], [r * 0.56, w * 0.3]], T.rubber, { seg: 20, keep: true });
    const c = o.rim || T.chrome;
    k.lathe([[r * 0.6, w * 0.3], [r * 0.52, w * 0.22], [r * 0.2, w * 0.34], [r * 0.16, w * 0.42], [0, w * 0.44]], c, { seg: 16, keep: true, crease: 0.5 }).cyl(r * 0.6, r * 0.6, 0.01, T.black, { at: [0, -w * 0.4, 0], seg: 12, b: 0 });
    if (!k.lod) k.ring(5, () => k.cyl(r * 0.05, r * 0.05, w * 0.05, T.black, { at: [0, w * 0.27, r * 0.38], seg: 6, b: 0 }));
    if (o.white && !k.lod) k.hoop(r * 0.66, r * 0.76, 0.006, T.white, { at: [0, w / 2, 0], seg: 20, b: 0 });
  });
}
/** Row of upright/lying planks filling w×h in the xy plane. dir 'h' boards along x, 'v' along y */
export function planks(k, w, h, n, th, m, o = {}) {
  const hv = o.dir === 'v', step = (hv ? w : h) / n, gap = o.gap ?? 0.008;
  if (k.lod === 2) return k.box(w, h, th, m, { at: o.at, rot: o.rot, keep: true });
  return k.g(o.at || [0, 0, 0], o.rot || null, () => { for (let i = 0; i < n; i++) { if (o.miss && o.miss.includes(i)) continue; const t = -(hv ? w : h) / 2 + step * (i + 0.5), z = (k.R() - 0.5) * (o.uneven ?? 0.006); hv ? k.box(step - gap, h + (k.R() - 0.5) * (o.ragged || 0), th, m, { at: [t, 0, z] }) : k.box(w + (k.R() - 0.5) * (o.ragged || 0), step - gap, th, m, { at: [0, t + h / 2 - (step - gap) / 2, z] }); } });
}
export function barrel(k, at, r, h, o = {}) {
  const W = o.wood || T.oak, seg = 16, bulge = (t) => r * (0.83 + 0.17 * Math.sin(Math.PI * t));
  return k.g(at, o.rot || null, () => {
    const pr = []; const n = k.lod ? 4 : 8; for (let i = 0; i <= n; i++) pr.push([bulge(i / n), (h * i) / n]);
    const shade = (p, a) => 0.86 + 0.24 * (Math.abs(Math.sin(a * 8.0 + 0.4)) > 0.25 ? 1 : 0.2);
    k.lathe(pr, W, { seg: 32, grainY: true, shade: k.lod ? null : shade, keep: true });
    const top = h - 0.035; k.lathe([[bulge(1), h], [bulge(1) - 0.03, h], [bulge(1) - 0.035, top], [0, top]], o.fill || T.oakL, { seg });
    for (const t of [0.09, 0.3, 0.7, 0.91]) { const a = bulge(t - 0.03), b = bulge(t + 0.03); k.lathe([[a + 0.002, h * (t - 0.03)], [a + 0.012, h * (t - 0.03)], [b + 0.012, h * (t + 0.03)], [b + 0.002, h * (t + 0.03)]], T.iron, { seg: 24, keep: true }); }
  });
}
export function crate(k, at, w, h, d, o = {}) {
  const W = o.wood || T.honey, t = 0.03;
  return k.g(at, o.rot || null, () => {
    const n = Math.max(2, Math.round(h / 0.17));
    k.box(w - 0.02, 0.03, d - 0.02, W, { at: [0, 0.01, 0] });
    if (o.solid !== false && k.lod) { k.box(w - 0.03, h - 0.01, d - 0.03, W, { keep: true }); }
    else { for (const s of [-1, 1]) { planks(k, w - 0.04, h, n, t * 0.7, W, { at: [0, 0, s * (d / 2 - t)], gap: 0.02 }); planks(k, d - 0.04, h, n, t * 0.7, W, { at: [s * (w / 2 - t), 0, 0], rot: [0, Math.PI / 2, 0], gap: 0.02 }); }
      if (!o.open) planks(k, w - 0.02, d - 0.02, 4, t * 0.8, W, { at: [0, h - 0.012, -(d - 0.02) / 2 + 0], rot: [Math.PI / 2, 0, 0], gap: 0.014 }); }
    for (const x of [-1, 1]) for (const z of [-1, 1]) k.box(0.055, h, 0.055, T.oakD, { at: [x * (w / 2 - 0.03), 0, z * (d / 2 - 0.03)], b: 0.008 });
    if (!k.lod) for (const z of [-1, 1]) if (o.brace !== false) k.bar([-w / 2 + 0.05, 0.06, z * (d / 2 - 0.008)], [w / 2 - 0.05, h - 0.06, z * (d / 2 - 0.008)], 0.05, 0.016, W, { roll: 0, b: 0.004 });
  });
}
/** Heap of produce in a w×d tray. kind: apple tomato carrot cabbage orange pumpkin bread potato fish cucumber grape eggs */
export function produce(k, at, w, d, kind, o = {}) {
  const S = { apple: ['#d23a2c', 0.045], greenapple: ['#8fbf3f', 0.045], tomato: ['#e0432b', 0.045], orange: ['#f2922c', 0.048], potato: ['#b98d58', 0.045], cabbage: ['#8fc062', 0.068], pumpkin: ['#e8832a', 0.085], onion: ['#d69a4a', 0.042], lemon: ['#f4d34a', 0.042], plum: ['#6d4a94', 0.036], eggs: ['#f1e0c4', 0.03], beet: ['#9c2f56', 0.05] }[kind];
  return k.g(at, o.rot || null, () => {
    if (k.lod === 2) return k.sphere(1, plain(S ? S[0] : '#d68a3a'), { s: [w * 0.46, 0.09, d * 0.44], half: true, seg: 7, keep: true });
    if (kind === 'carrot' || kind === 'bread' || kind === 'fish' || kind === 'cucumber') {
      const n = kind === 'bread' ? 6 : 12;
      for (let i = 0; i < n; i++) { const x = -w / 2 + (w * (i % (n / 2) + 0.5)) / (n / 2), row = i < n / 2 ? 0 : 1, y = 0.03 + row * 0.05, r = k.R() * 0.3 - 0.15;
        if (kind === 'carrot') k.g([x, y, 0], [Math.PI / 2, r, 0], () => { k.cyl(0.006, 0.026, d * 0.5, plain('#ee7e28', { j: 0.1 }), { at: [0, -d * 0.25, 0], seg: 7 }); for (let q = 0; q < 3; q++) k.leaf([0, d * 0.25, 0], [q * 0.4 - 0.4, 1, 0.15], 0.13, 0.04, plain('#5a9a35', { j: 0.15 }), { n: [0, 0, -1] }); });
        else if (kind === 'cucumber') k.sphere(1, plain('#4f8a3a', { j: 0.12 }), { at: [x, y, 0], s: [0.028, 0.028, d * 0.32], seg: 7, rot: [0, r, 0] });
        else if (kind === 'fish') k.g([x, y, 0], [0, r, 0], () => { k.sphere(1, paint('#93a9b8', { r: 0.25 }), { s: [0.022, 0.04, d * 0.3], seg: 8 }); k.slab([[0, 0], [0.09, 0.05], [0.09, -0.05]], 0.012, paint('#7690a3'), { at: [0, 0, -d * 0.27], rot: [0, Math.PI / 2, 0] }); });
        else k.sphere(1, plain('#d19047', { j: 0.12 }), { at: [x, y + 0.02, 0], s: [w / n * 0.8, 0.055, d * 0.4], seg: 9, rot: [0, r, 0] }); }
      return;
    }
    const [c, r] = S, nx = Math.max(1, Math.floor(w / (r * 2.02))), nz = Math.max(1, Math.floor(d / (r * 2.02)));
    k.box(w, r * 0.9, d, r > 0.06 ? T.hay : plain(c, { j: 0.02, r: 0.9 }), { b: 0 });
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) { const u = nx > 1 ? (i / (nx - 1)) * 2 - 1 : 0, v = nz > 1 ? (j / (nz - 1)) * 2 - 1 : 0, hh = (1 - 0.6 * u * u) * (1 - 0.6 * v * v) * r * 1.6; const x = (u * (w - 2 * r)) / 2 + (k.R() - 0.5) * r * 0.5, z = (v * (d - 2 * r)) / 2 + (k.R() - 0.5) * r * 0.5;
      k.sphere(r * k.R.range(0.9, 1.1), plain(c, { j: 0.16, r: 0.45 }), { at: [x, r + hh, z], seg: kind === 'pumpkin' || kind === 'cabbage' ? 10 : 7, rings: 4, s: kind === 'pumpkin' ? [1, 0.75, 1] : 1 });
      if (kind === 'cabbage' && !k.lod) for (let q = 0; q < 5; q++) k.leaf([x + Math.sin(q * 1.26) * r * 0.5, r + hh, z + Math.cos(q * 1.26) * r * 0.5], [Math.sin(q * 1.26), 0.9, Math.cos(q * 1.26)], r * 1.3, r * 1.4, plain('#6fa84a', { j: 0.12 }), { n: [Math.sin(q * 1.26), 0.2, Math.cos(q * 1.26)], double: true }); 
      if (kind === 'pumpkin' && !k.lod) k.cyl(0.02, 0.012, 0.05, T.bark, { at: [x, r * 1.75 + hh, z], seg: 5 }); }
  });
}
export function sack(k, at, w, h, o = {}) {
  return k.g(at, o.rot || null, () => {
    const c = o.mat || T.burlap;
    k.lathe([[0, 0], [w * 0.4, 0], [w * 0.5, h * 0.14], [w * 0.52, h * 0.4], [w * 0.42, h * 0.72], [w * 0.2, h * 0.84], [w * 0.16, h * 0.87], [w * 0.25, h], [w * 0.1, h * 0.96], [0, h * 0.94]], c, { seg: 12, crease: 0.1, s: [1, 1, o.flat ?? 0.8], shade: (p, a) => 0.9 + 0.12 * Math.sin(a * 5 + p[1] * 9) });
    k.hoop(w * 0.13, w * 0.19, 0.025, T.rope, { at: [0, h * 0.84, 0], seg: 10 });
  });
}
/** Terracotta or stone pot with rim. */
export function pot(k, at, r, h, m, o = {}) {
  return k.g(at, null, () => { k.lathe([[0, 0], [r * 0.66, 0], [r * 0.7, h * 0.05], [r * 0.9, h * 0.72], [r * 0.94, h * 0.76], [r, h * 0.78], [r, h * 0.98], [r * 0.95, h], [r * 0.84, h], [r * 0.8, h * 0.86], [0, h * 0.86]], m, { seg: 16, keep: true, ...o }); k.cyl(r * 0.8, r * 0.8, 0.02, T.soil, { at: [0, h * 0.86, 0], b: 0, seg: 10 }); });
}
/** Coiled rope lying flat. */
export function coil(k, at, r, n = 3) { for (let i = 0; i < n; i++) k.lathe([[r - 0.018, 0], [r, 0.018], [r - 0.018, 0.036], [r - 0.036, 0.018], [r - 0.018, 0]], T.rope, { at: [at[0], at[1] + i * 0.034, at[2]], seg: 14, crease: -1 }); return k; }

export const WATER = { basin: mat('#3fb4d4', { r: 0.08, layer: 'clear', flow: 0.25, j: 0 }), fall: mat('#a8e6fb', { r: 0.15, layer: 'clear', flow: 0.6, j: 0 }) };
/** Water surface disc, origin at its centre. */
export const pool = (k, y, r, o = {}) => k.lathe([[r, y], [r * 0.5, y], [0, y]], WATER.basin, { seg: 24, keep: true, ...o });
/** Curtain falling from a rim (r0,y0) to (r1,y1), bulging outwards. */
export function curtain(k, r0, y0, r1, y1, o = {}) { const n = k.lod ? 4 : 8, pr = []; for (let i = 0; i <= n; i++) { const t = i / n; pr.push([r0 + (r1 - r0) * Math.sqrt(t), y0 + 0.02 + 0.05 * Math.sin(Math.min(1, t * 4) * Math.PI) - (y0 - y1) * t * t]); } return k.lathe(pr, WATER.fall, { seg: o.seg || 28, crease: -1, keep: true, ...o }); }
/** Ring of rough blocks, one course. */
export function course(k, n, r, y, h, d, m, o = {}) {
  if (k.lod === 2) return k.hoop(r - d / 2, r + d / 2, h, m, { at: [0, y, 0], seg: 28, keep: true });
  const w = (2 * Math.PI * (r + d * 0.3)) / n; return k.ring(n, () => k.box(w - 0.015, h, d, m, { at: [0, y, r], irr: o.irr ?? 0.025, b: o.b ?? 0.03, keep: true, tz: o.tz }), o.a0 || 0);
}
/** Conical shingled roof. */
export function coneRoof(k, r0, y0, r1, y1, rows, cols, o = {}) {
  const C = cols.map((c) => paint(c, { r: 0.72, j: 0.09 })), pf = (t) => (o.curve ? Math.pow(t, o.curve) : t);
  { const u = []; for (let j = 4; j >= 0; j--) u.push([Math.max(0.001, r0 + (r1 - r0) * pf(j / 4) - 0.03), y0 + ((y1 - y0) * j) / 4 - 0.015]); k.lathe(u, T.oakD, { seg: 22, keep: true }); } // underside: ceiling + shadow caster
  for (let j = 0; j < rows; j++) { const f = j / rows, g = (j + 1) / rows, prof = o.curve ? (t) => Math.pow(t, o.curve) : (t) => t; const ra = r0 + (r1 - r0) * prof(f), rb = r0 + (r1 - r0) * prof(g), ya = y0 + (y1 - y0) * f, yb = y0 + (y1 - y0) * g;
    if (k.lod) { if (k.lod === 2 && j % 2) continue; const s = k.lod === 2 ? 2 : 1, rc = r0 + (r1 - r0) * prof(Math.min(1, (j + s) / rows)), yc = y0 + (y1 - y0) * Math.min(1, (j + s) / rows); k.lathe([[ra, ya], [ra, ya + 0.05], [Math.max(0.001, rc), yc + 0.02]], C[j % C.length], { seg: 22, keep: true }); continue; }
    k.lathe([[ra - 0.02, ya], [Math.max(0.001, rb - 0.03), yb]], C[0], { seg: 22 });
    const n = Math.max(6, Math.round((2 * Math.PI * ra) / (o.tile || 0.3))), L = Math.hypot(ra - rb, yb - ya) * 1.25, sl = Math.atan2(yb - ya, ra - rb);
    k.ring(n, () => k.box(((2 * Math.PI * ra) / n) * 0.97, 0.035, L, C[Math.floor(k.R() * C.length)], { at: [0, (ya + yb) / 2 + 0.02 + k.R() * 0.012, (ra + rb) / 2 - 0.0], rot: [sl + 0.05, 0, 0], b: 0, skip: 'YZ' }), (j % 2) * (Math.PI / n));
  }
}
