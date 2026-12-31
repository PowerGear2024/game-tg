/** Derzhprom: three blocks of radial concrete slabs on an arc, 7 to 13 storeys, tied by bridges over two streets. Local origin 76 m from the centre of the round square, front +z. */
import { balcony } from './parts.js';
const R0 = 76, W = '#c0b7a4', W2 = '#ada391', T = '#d2cab8', ROOF = '#5a5d61', GR = '#6f625e', FH = 2.66, PL = 0.7, rad = Math.PI / 180;
const top = (f) => PL + f * FH + 0.75;
// radial slabs: angle, then parts [r from, r to, storeys, width, sideways shift (+ = away from the axis)]
const FINS = [
  { a: 9.9, k: 'c', p: [[61.4, 68.4, 8, 7, 0], [67.4, 78.6, 13, 9.4, 0], [68.8, 77.4, 10, 3.9, -5.9], [70.6, 77.8, 9, 2.6, 5.3], [78, 85, 10, 7.4, 0.2], [84.4, 91, 8, 7, 0.5]] },
  { a: 22.6, k: 'i', p: [[61.6, 67.8, 8, 6.6, 0], [66.8, 77.4, 11, 8.6, 0], [69.6, 76.4, 9, 2.6, 4.6], [77, 83.6, 9, 7, 0], [83, 89, 7, 6.8, 0]] },
  { a: 31.8, k: 'm', p: [[62.6, 83, 7, 6, 0], [70.5, 80, 8, 6, 0], [80, 85, 6, 6.6, 0]] },
  { a: 38.3, k: 'o', p: [[65.4, 88, 7, 5.9, 0], [74.5, 84, 8, 5.9, 0], [64.2, 66, 6, 4.4, 0]] },
];
// bridges over the two streets: r from, r to, first storey, storeys
const BRIDGES = [[62.6, 66.8, 5, 2], [73.4, 77.2, 4, 2], [85, 88.6, 2, 2]];
const polar = (a, r) => [Math.sin(a * rad) * r, R0 - Math.cos(a * rad) * r];

function slab(P, x, z, w, d, f, o = {}) {
  const { shell: k, core: c, fine: e } = P, y0 = o.y0 ?? 0, H = top(f), g = o.glow ?? [0.95, 0.0], hs = o.hide || '';
  const st = (q) => (hs.includes(q) ? false : o.st?.[q] || 'dz');
  if (!y0) k.box(x, z, w + 0.12, d + 0.12, 0, PL, GR, { s: 'granite', top: false });
  k.box(x, z, w, d, y0 || PL, H - 0.75, o.col || W, { s: { f: st('f'), b: st('b'), l: st('l'), r: st('r') }, nf: o.nf || 2, bay: 2.55, fh: FH, top: false, glow: g });
  k.box(x, z, w, d, H - 0.75, H, o.col || W, { top: ROOF });
  if (o.line !== false) for (const [bx, bz, bw, bd] of [[x, z + d / 2 + 0.12, w + 0.3, 0.12], [x - w / 2 - 0.12, z, 0.12, d + 0.3], [x + w / 2 + 0.12, z, 0.12, d + 0.3]]) k.box(bx, bz, bw, bd, H - 0.1, H + 0.06, '#ffffff', { s: 'line' });
  // coping and the shadow line under the parapet
  c.box(x, z, w + 0.34, d + 0.34, H - 0.16, H + 0.02, T, { bot: '#8d8b86', top: '#bdbab3', topS: 'plain' }); c.box(x, z, w - 0.5, d - 0.5, H - 0.5, H + 0.025, ROOF, { s: { f: false, b: false, l: false, r: false }, top: ROOF });
  // flat concrete grid standing proud of the wall: corner piers and the floor bands of the end faces
  if (!hs.includes('f') && !y0) for (let n = o.nf || 2, i = 0; i <= n; i++) e.box(x - w / 2 + (i ? i < n ? i * w / n : w - 0.13 : 0.13), z + d / 2 + 0.05, i % n ? 0.4 : 0.3, 0.14, PL, H - 0.2, T, { s: { f: 'plain', l: 'plain', r: 'plain', b: false }, top: false, glow: g });
  for (const q of [-1, 1]) if (!hs.includes(q < 0 ? 'l' : 'r') && d > 5) for (let i = 1; i < f; i++) e.box(x + q * (w / 2 + 0.02), z, 0.08, d, PL + i * FH - 0.1, PL + i * FH + 0.1, T, { s: { f: false, b: false, l: q < 0 ? 'plain' : false, r: q > 0 ? 'plain' : false }, top: T, topS: 'plain', bot: '#85817a' });
  if (!hs.includes('f') && !y0) for (let i = 1; i < f; i++) e.box(x, z + d / 2 + 0.03, w, 0.1, PL + i * FH - 0.12, PL + i * FH + 0.12, T, { s: { f: 'plain', l: false, r: false, b: false }, top: T, topS: 'plain', bot: '#8f8c86' });
}
function roofKit(k, x, z, y, w, d, seed) {
  k.box(x - w * 0.16, z - d * 0.2, w * 0.42, Math.min(2.6, d * 0.3), y, y + 1.9, W2, { top: ROOF }); k.box(x + w * 0.24, z + d * 0.16, 0.8, 0.8, y, y + 1.15, '#9a9892', { top: '#4d4f53' }); k.cyl(x - w * 0.28, z + d * 0.26, 0.16, 0.16, y, y + 1.5, 6, '#7c7f84', { s: 'metal' }); k.cyl(x - w * 0.28, z + d * 0.26, 0.3, 0.05, y + 1.5, y + 1.75, 6, '#6b6e73', { s: 'metal' });
  if (seed % 2) k.box(x + w * 0.1, z - d * 0.32, 1.3, 0.7, y, y + 0.7, '#8b8f94', { s: 'metal' });
}
function railing(k, x, z, w, d, y, col = '#54585e') {
  const n = Math.max(2, Math.round(w / 1.6)), m = Math.max(2, Math.round(d / 1.6)), a = w / 2 - 0.15, b = d / 2 - 0.15, o = { s: 'metal' };
  for (const h of [0.5, 0.95]) { k.bar([x - a, y + h, z + b], [x + a, y + h, z + b], 0.05, col, o); k.bar([x - a, y + h, z - b], [x + a, y + h, z - b], 0.05, col, o); k.bar([x - a, y + h, z - b], [x - a, y + h, z + b], 0.05, col, o); k.bar([x + a, y + h, z - b], [x + a, y + h, z + b], 0.05, col, o); }
  for (let i = 0; i <= n; i++) for (const s of [-1, 1]) k.bar([x - a + 2 * a * i / n, y, z + s * b], [x - a + 2 * a * i / n, y + 0.95, z + s * b], 0.05, col, o); for (let i = 1; i < m; i++) for (const s of [-1, 1]) k.bar([x + s * a, y, z - b + 2 * b * i / m], [x + s * a, y + 0.95, z - b + 2 * b * i / m], 0.05, col, o);
}
/** The 45 m television mast of 1955: red and white lattice on the north tower. */
function mast(P, x, z, y) {
  const { shell: k, core: c, fine: f } = P, seg = [[0, 2.7], [2.6, 1.4], [6, 1.0], [10, 0.86], [14, 0.74], [17.5, 0.6]], red = '#c2452f', wh = '#e6e2da', S = { s: 'metal' };
  k.box(x, z, 1.5, 1.5, y, y + 0.5, '#8b8f94', { s: 'metal' });
  for (let i = 0; i < seg.length - 1; i++) {
    const [h0, w0] = seg[i], [h1, w1] = seg[i + 1], col = i % 2 ? wh : red, C = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (const [sx, sz] of C) k.bar([x + sx * w0 / 2, y + h0, z + sz * w0 / 2], [x + sx * w1 / 2, y + h1, z + sz * w1 / 2], 0.21, col, S);
    const n = i ? 3 : 2; for (let j = 0; j < n; j++) for (let q = 0; q < 4; q++) { const a = C[q], b = C[(q + 1) % 4], t = j / n, u = (j + 1) / n, ha = h0 + (h1 - h0) * t, hb = h0 + (h1 - h0) * u, wa = (w0 + (w1 - w0) * t) / 2, wb = (w0 + (w1 - w0) * u) / 2; c.bar([x + a[0] * wa, y + ha, z + a[1] * wa], [x + b[0] * wb, y + hb, z + b[1] * wb], 0.08, col, S); f.bar([x + b[0] * wa, y + ha, z + b[1] * wa], [x + a[0] * wb, y + hb, z + a[1] * wb], 0.08, col, S); f.bar([x + a[0] * wb, y + hb, z + a[1] * wb], [x + b[0] * wb, y + hb, z + b[1] * wb], 0.08, col, S); }
  }
  const t = y + 17.5; k.cyl(x, z, 0.85, 0.85, t - 0.5, t - 0.3, 8, '#8d9196', { s: 'metal' }); k.cyl(x, z, 0.34, 0.34, t - 0.3, t + 1.5, 8, wh, S); k.cyl(x, z, 0.62, 0.62, t + 0.5, t + 0.68, 8, red, S);
  k.cyl(x, z, 0.16, 0.12, t + 1.5, t + 5, 6, red, S); k.cyl(x, z, 0.09, 0.05, t + 5, t + 9.5, 5, wh, S); for (const h of [2.2, 3.2, 4.2, 6]) for (const q of [0, Math.PI / 2]) c.bar([x - Math.cos(q) * 0.75, t + h, z - Math.sin(q) * 0.75], [x + Math.cos(q) * 0.75, t + h, z + Math.sin(q) * 0.75], 0.06, '#d8d4cc', S);
  for (const h of [17.7, 27]) k.box(x, z, 0.34, 0.34, y + h, y + h + 0.32, '#ff5a3c', { s: 'lampR' });
}

export function* build(P) {
  const { shell: k, core: c, fine: f } = P;
  for (const s of [-1, 1]) for (const F of FINS) {
    k.push(...polar3(s * F.a), -s * F.a * rad); c.push(...polar3(s * F.a), -s * F.a * rad); f.push(...polar3(s * F.a), -s * F.a * rad);
    F.p.forEach(([r0, r1, fl, w, dt], i) => {
      const x = s * dt, z = R0 - (r0 + r1) / 2, d = r1 - r0; slab(P, x, z, w, d, fl, { col: ['#c0b7a4', '#c6bda9', '#b8ae9b'][(i + (F.a | 0)) % 3], nf: w > 8 ? 3 : w < 4.5 ? 1 : 2, line: d > 5, st: F.k === 'm' ? { l: 'dzLong', r: 'dzLong' } : F.k === 'o' ? { f: 'dzLong' } : i > 2 ? { b: 'dzPair', l: 'dzPair', r: 'dzPair' } : i === 0 && F.k === 'i' ? { f: 'dzPair' } : null });
      if (fl > 8) roofKit(c, x, z, top(fl) - 0.4, w, d, i + F.a | 0);
      if (F.k === 'c' && i === 1) { // the two 13-storey towers: set-back top storey, mast on the northern one
        k.box(x, z - 0.6, w - 2.6, d - 3.4, top(13) - 0.4, top(13) + 2.5, W, { s: 'dz', nf: 2, bay: 2.4, fh: 2.8, top: ROOF }); c.box(x, z - 0.6, w - 2.3, d - 3.1, top(13) + 2.3, top(13) + 2.5, T, { bot: true }); railing(f, x, z, w, d, top(13));
        if (s > 0) mast(P, x, z - 0.6, top(13) + 2.5); else { const y = top(13) + 2.5; for (let q = 0; q < 5; q++) c.bar([x - 2 + q, y, z - 0.6], [x - 2 + q, y + 2.2, z - 0.6], 0.09, '#8f5a4c', { s: 'metal' }); for (const h of [0.8, 1.5, 2.2]) c.bar([x - 2.2, y + h, z - 0.6], [x + 2.2, y + h, z - 0.6], 0.09, '#8f5a4c', { s: 'metal' }); }
      }
      if (F.k === 'i' && i === 1) { k.box(x, z - 1.5, w - 2.2, d - 5, top(11) - 0.4, top(11) + 2, W, { s: 'dz', nf: 2, fh: 2.4, top: ROOF }); railing(f, x, z, w, d, top(11)); }
      // balconies of the setbacks and stair towers standing out of the long walls
      if (F.k !== 'o' && i === 2 && F.k !== 'm') for (let q = 2; q < fl; q += 2) balcony(P, x, z + d / 2, w * 0.72, 0.8, PL + q * FH + 0.08, T, { solid: q % 4 ? T : null, rail: '#55585c' });
      if ((F.k === 'm' || F.k === 'o') && i === 0) { const X = x + s * (F.k === 'o' ? 1 : -1) * (w / 2 + 0.35), Z = z - d * 0.12, h = top(fl) + 2.1; k.box(X, Z, 1, 3, 0.02, h, '#c6bda9', { s: { f: 'plain', b: 'plain', l: 'plain', r: 'plain' }, top: ROOF, glow: [0.9, 0] }); const u = X + s * (F.k === 'o' ? 1 : -1) * 0.53; k.wall(...((F.k === 'o' ? s : -s) > 0 ? [u, Z + 1.1, u, Z - 1.1] : [u, Z - 1.1, u, Z + 1.1]), PL + FH, h - 0.6, '#c6bda9', { s: 'dzStair', n: 1, m: fl }); c.box(X, Z, 1.24, 3.24, h - 0.1, h + 0.1, T, { bot: true }); }
      // tall stair glazing on the flank of the towers
      if (i === 1 && (F.k === 'c' || F.k === 'i')) k.wall(...(s > 0 ? [x - w / 2 - 0.05, z + d / 2 - 2.6, x - w / 2 - 0.05, z + d / 2 - 0.6] : [x + w / 2 + 0.05, z + d / 2 - 0.6, x + w / 2 + 0.05, z + d / 2 - 2.6]), PL, top(fl) - 1.2, W, { s: 'dzStair', n: 1, m: fl });
    });
    k.pop(); c.pop(); f.pop(); yield;
  }
  // centre link with the main entrance
  {
    const z = R0 - 74.6, d = 6, w = 15.5, H = top(7); k.box(0, z, w, d, 0, PL + 0.02, GR, { s: 'granite', top: false });
    k.box(0, z, w, d, PL, H - 0.75, W, { s: { f: false, b: 'dz', l: false, r: false }, fh: FH, top: false }); k.box(0, z, w, d, H - 0.75, H, W, { top: ROOF }); c.box(0, z, w + 0.2, d + 0.36, H - 0.16, H + 0.02, T, { bot: '#8d8b86' });
    const e = z + d / 2, g = [1, 0.15]; k.wall(-w / 2, e, -4, e, PL, H - 0.75, W, { s: 'dz', n: 1, fh: FH, glow: g }); k.wall(4, e, w / 2, e, PL, H - 0.75, W, { s: 'dz', n: 1, fh: FH, glow: g });
    k.wall(-4, e, 4, e, PL + FH * 1.55, PL + FH * 6, W, { s: 'dzTall', n: 4, m: 5, glow: g }); k.wall(-4, e, 4, e, PL + FH * 6, H - 0.75, W, { s: 'dz', n: 3, fh: FH }); k.wall(-4, e, 4, e, 0.3, PL + FH * 1.55, W2, { s: 'plain', glow: g });
    for (let i = 0; i <= 4; i++) c.box(-4 + i * 2, e + 0.22, 0.44, 0.5, PL + FH * 1.55, PL + FH * 6.2, T, { glow: g });
    k.box(0, e + 1.5, 8.8, 3, PL + FH * 1.3, PL + FH * 1.3 + 0.35, T, { bot: '#a9a69e' }); for (const x of [-4, -1.4, 1.4, 4]) k.box(x, e + 2.4, 0.5, 0.5, 0.3, PL + FH * 1.3, T, { top: false, glow: g });
    for (const x of [-2.8, 0, 2.8]) { k.wall(x - 1.05, e + 0.04, x + 1.05, e + 0.04, 0.3, 3.3, W, { s: 'door', n: 1, m: 1 }); c.box(x, e + 0.06, 2.4, 0.12, 3.3, 3.5, '#8d8b86', { bot: true }); c.box(x, e + 0.9, 1.5, 0.12, PL + FH * 1.3 - 0.07, PL + FH * 1.3 - 0.01, '#fff1d6', { s: 'lampW', bot: true }); }
    for (let i = 0; i < 2; i++) k.box(0, e + 1.9 + i * 0.2, 9.4 + i * 0.5, 3.8 + i * 0.45, 0, 0.3 - i * 0.15, '#a39c96', { s: 'granite', top: '#b0a9a3', topS: 'granite' });
    for (const x of [-4, 4]) roofKit(c, x, z, H - 0.4, 5, d, x + 5);
  } yield;
  // side blocks: links between the slabs, the tall windows of their staircases
  for (const s of [-1, 1]) for (const [a, w, r0, r1, fl, tall] of [[27.6, 6.4, 70, 75.6, 7, 1], [35.1, 3.6, 72.4, 79, 6, 0]]) {
    k.push(...polar3(s * a), -s * a * rad); c.push(...polar3(s * a), -s * a * rad); f.push(...polar3(s * a), -s * a * rad);
    const z = R0 - (r0 + r1) / 2, d = r1 - r0, H = top(fl), e = z + d / 2, g = [0.9, 0.1]; k.box(0, z, w, d, 0, PL, GR, { s: 'granite', top: false }); k.box(0, z, w, d, PL, H - 0.75, W, { s: { f: tall ? false : 'dz', b: 'dz', l: false, r: false }, bay: 2.6, fh: FH, top: false, glow: g }); k.box(0, z, w, d, H - 0.75, H, W, { top: ROOF }); c.box(0, z, w, d + 0.36, H - 0.16, H + 0.02, T, { bot: '#8d8b86' });
    if (tall) { k.wall(-w / 2, e, w / 2, e, PL, PL + FH, W, { s: 'dz', n: 2, m: 1, glow: g }); k.wall(-w / 2, e, w / 2, e, PL + FH, PL + FH * 5, W, { s: 'dzTall', n: 4, m: 4, glow: g }); k.wall(-w / 2, e, w / 2, e, PL + FH * 5, H - 0.75, W, { s: 'dz', n: 2, fh: FH }); for (let i = 1; i < 4; i++) c.box(-w / 2 + i * w / 4, e + 0.16, 0.34, 0.36, PL + FH, PL + FH * 5.1, T, { glow: g }); }
    k.wall(-1, e + 0.05, 1, e + 0.05, 0.2, 2.9, W, { s: 'door', n: 1, m: 1 }); c.box(0, e + 0.9, 3, 1.8, 3.05, 3.3, T, { bot: '#a9a69e' }); c.box(0, e + 0.8, 3, 1.6, 0, 0.2, '#a39c96', { s: 'granite' });
    k.pop(); c.pop(); f.pop(); yield;
  }
  // low curved wings closing the courtyards at the back
  for (const [a0, a1, r0, r1, fl, n] of [[-7, 7, 86.6, 91.6, 4, 3], [24.6, 36.2, 84.6, 89.2, 4, 3], [-36.2, -24.6, 84.6, 89.2, 4, 3]]) {
    for (let i = 0; i < n; i++) { const p = a0 + (a1 - a0) * i / n, q = a0 + (a1 - a0) * (i + 1) / n, A = polar(p, r0), B = polar(q, r0), C = polar(q, r1), D = polar(p, r1), H = top(fl), o = { bay: 2.55, fh: FH };
      k.wall(...A, ...B, PL, H - 0.75, W, { s: 'dz', ...o }); k.wall(...C, ...D, PL, H - 0.75, W, { s: 'dz', ...o, glow: [0.8, 0.2] }); k.wall(...A, ...B, H - 0.75, H, W); k.wall(...C, ...D, H - 0.75, H, W); k.wall(...A, ...B, 0, PL, GR, { s: 'granite' }); k.wall(...C, ...D, 0, PL, GR, { s: 'granite' }); k.flat([A, B, C, D], H, ROOF); }
  } yield;
  // bridges
  for (const s of [-1, 1]) {
    const a = s * 16.45; k.push(...polar3(a), -a * rad); c.push(...polar3(a), -a * rad); f.push(...polar3(a), -a * rad);
    for (const [r0, r1, f0, n] of BRIDGES) { const z = R0 - (r0 + r1) / 2, d = r1 - r0, w = 2 * Math.tan(3.5 * rad) * r1 + (r0 > 80 ? 1.6 : 0.8), y0 = PL + f0 * FH, H = y0 + n * FH;
      k.box(0, z, w, d, y0, y0 + 0.9, W, { top: false, bot: '#8f8c86', glow: [0.7, 0.4] }); k.box(0, z, w, d, y0 + 0.9, H - 0.6, W, { s: { f: 'dz', b: 'dz', l: false, r: false }, bay: 2.3, m: n - 0 > 1 ? 1 : 1, top: false, glow: [0.4, 0.1] }); k.box(0, z, w, d, H - 0.6, H + 0.35, W, { top: ROOF });
      c.box(0, z, w, d + 0.36, H + 0.2, H + 0.38, T, { bot: '#8d8b86' }); c.box(0, z, w, d + 0.2, y0 + 0.78, y0 + 0.92, T, { bot: '#8d8b86' }); k.box(0, z + d / 2 + 0.12, w, 0.12, H + 0.2, H + 0.36, '#ffffff', { s: 'line' });
      for (const q of [-1, 0, 1]) f.box(q * w * 0.3, z, 0.4, d - 0.2, y0 - 0.45, y0, '#b7b4ad', { top: false, bot: true }); for (const q of [-1, 1]) f.box(q * w * 0.22, z, 0.5, 0.5, y0 - 0.12, y0 - 0.04, '#fff1d6', { s: 'lampW', bot: true, top: false }); }
    k.pop(); c.pop(); f.pop(); yield;
  }
}
const polar3 = (a) => { const [x, z] = polar(a, R0); return [x, 0, z]; };

/** Solid boxes, local frame of the landmark: [x, z, half width, half depth, turn, y0, y1] */
export function solids() {
  const out = [], put = (a, r, dt, w, d, h, y0 = -1) => { const t = a * rad, x = Math.sin(t) * r + Math.cos(t) * dt, z = R0 - Math.cos(t) * r + Math.sin(t) * dt; out.push([x, z, w / 2, d / 2, -t, y0, h]); };
  for (const s of [-1, 1]) for (const F of FINS) { const r0 = Math.min(...F.p.map((p) => p[0])), r1 = Math.max(...F.p.map((p) => p[1])); put(s * F.a, (r0 + r1) / 2, 0, F.p[0][3] + 0.1, r1 - r0, 24); if (F.k === 'c' || F.k === 'i') { const p = F.p[1]; put(s * F.a, (p[0] + p[1]) / 2, s * p[4], p[3], p[1] - p[0], top(p[2])); } if (F.k === 'c' || F.k === 'i') for (const p of F.k === 'c' ? [F.p[2], F.p[3]] : [F.p[2]]) { put(s * F.a, (p[0] + p[1]) / 2, s * p[4], p[3], p[1] - p[0], top(p[2])); } }
  put(0, 74.6, 0, 15.5, 6, top(7)); for (const s of [-1, 1]) { put(s * 27.6, 73, 0, 6.4, 5.2, top(7)); put(s * 35.1, 76.2, 0, 3.6, 5.6, top(6)); for (const q of [-1, 0, 1]) { put(s * (30.4 + q * 3.87), 86.9, 0, 6.2, 4.6, top(4)); if (s > 0) put(q * 4.67, 89.1, 0, 7.6, 5, top(4)); } }
  for (const x of [-4, -1.4, 1.4, 4]) out.push([x, R0 - 74.6 + 5.4, 0.25, 0.25, 0, -1, 4.2]); return out;
}
/** Doors: local position of the threshold, turn = direction out of the building. */
export const doors = [{ id: 'main', x: 0, y: 0.3, z: R0 - 71.6, rotY: 0, w: 2.1, h: 3, kind: 'double' }, { id: 'left', x: polar(-27.6, 70)[0], y: 0.2, z: polar(-27.6, 70)[1], rotY: 27.8 * rad, w: 2, h: 2.7, kind: 'double' }, { id: 'right', x: polar(27.6, 70)[0], y: 0.2, z: polar(27.6, 70)[1], rotY: -27.8 * rad, w: 2, h: 2.7, kind: 'double' }];
export const light = { office: 1, share: 0.72, flood: [1.0, 0.86, 0.62], power: 0.85, line: 0 };
