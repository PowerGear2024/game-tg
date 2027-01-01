/** Arches, domes, crosses, flower beds: parts of the churches, theatres and garden pavilions. */
import { mix } from './parts.js';
/** The same thing on the four sides of a square: fn draws with +z looking outwards. */
export function sides4(P, x, z, fn, list = [0, 1, 2, 3]) { const K = [P.shell, P.core, P.fine]; for (const i of list) { K.forEach((k) => k.push(x, 0, z, i * Math.PI / 2)); fn(i); K.forEach((k) => k.pop()); } }
/** Wall with n real arched openings along x (front face at z, thickness t behind it). o = { back, soffit, seg, pier (style), glow } */
export function arcade(k, x0, x1, z, y0, y1, n, w, ys, t, col, o = {}) {
  if (k.q < 1) o = { ...o, back: false };
  const bay = (x1 - x0) / n, r = w / 2, S = k._n(o.seg || 6, 4), q = { s: o.s || 'plain', glow: o.glow }, dark = o.in || mix(col, '#40342a', 0.3);
  for (let i = 0; i <= n; i++) { const a = i ? x0 + i * bay - (bay - w) / 2 : x0, b = i < n ? x0 + i * bay + (bay - w) / 2 : x1; if (b - a < 0.02) continue; k.wall(a, z, b, z, y0, y1, col, q); if (o.back !== false) k.wall(b, z - t, a, z - t, y0, y1, dark); if (i) k.wall(a, z - t, a, z, y0, ys, dark); if (i < n) k.wall(b, z, b, z - t, y0, ys, dark); }
  for (let i = 0; i < n; i++) { const c = x0 + (i + 0.5) * bay; for (let j = 0; j < S; j++) { const a = Math.PI - j / S * Math.PI, b = Math.PI - (j + 1) / S * Math.PI, xa = c + Math.cos(a) * r, xb = c + Math.cos(b) * r, ya = ys + Math.sin(a) * r * (o.pt || 1), yb = ys + Math.sin(b) * r * (o.pt || 1); k.quad([[xa, ya, z], [xb, yb, z], [xb, y1, z], [xa, y1, z]], col, { ...q, xy: 1 }); if (o.back !== false) k.quad([[xb, yb, z - t], [xa, ya, z - t], [xa, y1, z - t], [xb, y1, z - t]], dark); if (o.soffit !== false) k.quad([[xa, ya, z - t], [xb, yb, z - t], [xb, yb, z], [xa, ya, z]], dark, { glow: o.inGlow }); } }
}
/** Archivolt: moulding around an arched window or door; w, h = clear opening from y. */
export function archTrim(k, x, z, y, w, h, t, d, col, o = {}) {
  const r = w / 2, ys = y + h - r, S = k._n(o.seg || (w < 1.2 ? 5 : 7), 4), q = { glow: o.glow }, f = z + d; for (const s of [-1, 1]) { k.box(x + s * (r + t / 2), z + d / 2, t, d, y, ys, col, { ...q, s: k.q < 1 ? { f: 'plain', b: false, l: false, r: false } : { f: 'plain', b: false, l: 'plain', r: 'plain' }, top: false }); }
  for (let j = 0; j < S; j++) { const a = Math.PI - j / S * Math.PI, b = Math.PI - (j + 1) / S * Math.PI, p = (g, R) => [x + Math.cos(g) * R, ys + Math.sin(g) * R]; const A = p(a, r), B = p(b, r), C = p(b, r + t), D = p(a, r + t); k.quad([[...A, f], [...B, f], [...C, f], [...D, f]], col, q); if (k.q < 1) continue; k.quad([[...D, f], [...C, f], [...C, z], [...D, z]], col, q); k.quad([[...A, z], [...B, z], [...B, f], [...A, f]], col, q); }
  if ((o.key ?? w >= 1.2) && k.q === 1) k.box(x, z + d * 0.7, t * 1.1, d * 1.6, y + h - 0.06, y + h + t * 1.5, col, { bot: true });
}
/** One arched window or door leaf set in a plain wall, with its trim. */
export function archWin(P, x, z, y, w, h, col, o = {}) { P.shell.wall(x - w / 2 - 0.02, z + 0.03, x + w / 2 + 0.02, z + 0.03, y, y + h + 0.02, o.wall || col, { s: o.s || 'archOne', n: 1, m: 1, glow: o.glow }); if (o.leaf) { const b = h - w / 2, L = o.leaf === true ? '#6a4529' : o.leaf; P.shell.box(x, z + 0.05, w * 0.93, 0.08, y, y + b, L); if (P.shell.q === 1) for (const s of [-1, 1]) { P.core.box(x + s * w * 0.24, z + 0.1, w * 0.36, 0.05, y + b * 0.08, y + b * 0.42, '#7d5433', { bot: true }); P.core.box(x + s * w * 0.24, z + 0.1, w * 0.36, 0.05, y + b * 0.5, y + b * 0.93, '#7d5433', { bot: true }); } P.core.box(x, z + 0.1, 0.09, 0.08, y, y + b, '#4b3020'); if (P.shell.q === 1) P.core.box(x, z + 0.09, w * 0.95, 0.1, y + b - 0.06, y + b + 0.06, '#4b3020', { bot: true }); } if (o.trim !== false) archTrim(P.core, x, z, y, w - 0.04, h, o.t || 0.2, o.d || 0.12, col, { glow: o.glow, key: o.key, seg: o.seg }); }
/** Triangular pediment on a wall, base at y. */
export function pediment(k, x, z, w, h, d, y, col, o = {}) {
  const a = x - w / 2, b = x + w / 2, f = z + d, q = { glow: o.glow }; k.quad([[a, y, f], [b, y, f], [x, y + h, f], [x, y + h, f]], o.fill || col, { s: o.s || 'plain', ...q, uv: [a, y, b, y + h] }); if (o.back) k.quad([[b, y, z], [a, y, z], [x, y + h, z], [x, y + h, z]], o.fill || col, q);
  const e = o.over ?? 0.25, t = 0.24, hh = h * (1 + 2 * e / w); for (const s of [-1, 1]) { const X = x + s * (w / 2 + e), A = [X, y], T = [x, y + hh]; const pts = s > 0 ? [A, T] : [T, A]; const [p, r] = pts; k.quad([[p[0], p[1], f + e], [p[0], p[1], z], [r[0], r[1], z], [r[0], r[1], f + e]].map((v) => [v[0], v[1] + t, v[2]]), o.roof || col, { s: 'plain' }); k.quad(s > 0 ? [[A[0], A[1], f + e], [A[0], A[1] + t, f + e], [T[0], T[1] + t, f + e], [T[0], T[1], f + e]] : [[A[0], A[1] + t, f + e], [A[0], A[1], f + e], [T[0], T[1], f + e], [T[0], T[1] + t, f + e]], col, q); k.quad(s > 0 ? [[A[0], A[1], z], [A[0], A[1], f + e], [T[0], T[1], f + e], [T[0], T[1], z]] : [[A[0], A[1], f + e], [A[0], A[1], z], [T[0], T[1], z], [T[0], T[1], f + e]], mix(col, '#40342a', 0.35)); }
  k.box(x, z + (d + e) / 2, w + e * 2, d + e, y - 0.16, y + 0.06, col, { bot: true, glow: o.glow });
}
export const ngon = (x, z, r, n, ph = Math.PI / n) => Array.from({ length: n }, (_, i) => { const a = ph + i / n * Math.PI * 2; return [x + Math.sin(a) * r, z + Math.cos(a) * r]; });
/** Orthodox cross with a ball, looking along z, h = full height. */
export function cross(k, x, y, z, h, col = '#f0bf4a', o = {}) { const g = { s: 'gold', glow: [o.glow ?? 0.7, o.glow ?? 0.7] }, t = h * 0.05; if (k.q === 1) k.loft([[x, y, z, h * 0.02, h * 0.02], [x, y + h * 0.05, z, h * 0.085, h * 0.085], [x, y + h * 0.12, z, h * 0.085, h * 0.085], [x, y + h * 0.17, z, h * 0.02, h * 0.02]], 8, col, g); k.box(x, z, t, t, y + h * 0.15, y + h, col, g); k.box(x, z, h * 0.42, t, y + h * 0.66, y + h * 0.66 + t, col, { ...g, bot: true }); k.box(x, z, h * 0.2, t, y + h * 0.83, y + h * 0.83 + t, col, { ...g, bot: true }); k.bar([x - h * 0.12, y + h * 0.44, z], [x + h * 0.12, y + h * 0.36, z], t, col, g); }
const TAU = Math.PI * 2;
/** Profiles of domes in units of the drum radius, bottom to top. */
export const DOME = {
  half: (n = 7) => Array.from({ length: n + 1 }, (_, i) => { const a = i / n * Math.PI / 2; return [Math.max(0.02, Math.cos(a)) * 1.04, Math.sin(a) * 1.0]; }),
  onion: [[0.62, 0], [0.86, 0.16], [1.0, 0.42], [0.98, 0.68], [0.8, 0.95], [0.5, 1.2], [0.24, 1.42], [0.1, 1.66], [0.05, 1.9]],
  // Ukrainian baroque: a wide lower bell, a waist and a small pear on top of it
  pear: [[1.12, 0], [1.19, 0.12], [1.15, 0.36], [0.97, 0.64], [0.7, 0.88], [0.5, 1.08], [0.4, 1.3], [0.37, 1.46]],
  head: [[0.5, 0], [0.78, 0.18], [0.92, 0.45], [0.84, 0.75], [0.55, 1.05], [0.24, 1.32], [0.1, 1.6], [0.05, 1.85]],
};
export function dome(k, x, z, y, r, prof, n, col, o = {}) { k.lathe(x, z, prof.map(([a, b]) => [a * r, y + b * r * (o.h || 1)]), n, col, { s: o.s || 'copper', glow: o.glow || 0 }); return y + prof[prof.length - 1][1] * r * (o.h || 1); }
/** Ball of radius r, centre at y. */
export function ball(k, x, y, z, r, n, col, o = {}) { const m = o.m || 5; k.loft(Array.from({ length: m + 1 }, (_, i) => { const a = (i / m - 0.5) * Math.PI, q = Math.max(0.004, Math.cos(a) * r); return [x, y + Math.sin(a) * r, z, q, q]; }), n, col, o); }
/** Bed of flowers: only in the warm season, in rows; lawn-green cushions keep some colour in winter. */
export function flowers(k, x, z, w, d, y, step, cols, seed = 0) { const a = Math.max(1, Math.round(w / step)), b = Math.max(1, Math.round(d / step)); for (let j = 0; j < b; j++) for (let i = 0; i < a; i++) { const X = x - w / 2 + (i + 0.5 + (j % 2) * 0.3 - 0.15) * w / a, Z = z - d / 2 + (j + 0.5) * d / b, c = cols[(j + ((i / 3) | 0) + seed) % cols.length]; k.lathe(X, Z, [[0.15, y], [0.19, y + 0.13], [0.11, y + 0.25], [0.02, y + 0.28]], 5, c, { s: 'summer', cols: ['#4e7a34', '#5f8f3e', c, c] }); } }
/** Granite planter with soil. */
export function planter(P, x, z, w, d, h, col = '#8d8480') { const { shell: k } = P; k.box(x, z, w, d, 0, h, col, { s: 'granite', top: false }); k.flat([[x - w / 2, z - d / 2], [x + w / 2, z - d / 2], [x + w / 2, z + d / 2], [x - w / 2, z + d / 2]], h, col, { s: 'granite' }); k.flat([[x - w / 2 + 0.2, z - d / 2 + 0.2], [x + w / 2 - 0.2, z - d / 2 + 0.2], [x + w / 2 - 0.2, z + d / 2 - 0.2], [x - w / 2 + 0.2, z + d / 2 - 0.2]], h + 0.02, '#54432f'); }
/** Round lamp on a post. */
export function globeLamp(P, x, z, h = 3.4, col = '#2f3235') { const { shell: k, core: c } = P; c.cyl(x, z, 0.16, 0.1, 0, 0.5, 8, col, { s: 'metal' }); k.cyl(x, z, 0.06, 0.05, 0.4, h, 6, col, { s: 'metal' }); ball(k, x, h + 0.2, z, 0.23, 10, '#ffe9c4', { s: 'lampN' }); }
export { TAU };
