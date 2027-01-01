/** Street fronts of the town houses around the squares: everything is drawn in the frame of one wall (x along it, y up, +z out of it, wall at z = 0). */
import { at, mix } from './parts.js';
import { ball, planter, flowers, TAU } from './classic.js';
const SH = '#40342a';
/** fn draws one front; (x, z) = middle of the wall, rot = where it looks (0 = +z). */
export const front = (P, x, z, rot, fn) => at(P, x, 0, z, rot, () => fn(P));
const SIDES = { f: 'plain', b: false, l: 'plain', r: 'plain' };
/** Moulding along a wall: front, ends, top and dark underside. */
export const band = (k, x, w, d, y0, y1, col, o = {}) => k.box(x, d / 2, w, d, y0, y1, col, { s: o.ends === false ? { f: o.s || 'plain', b: false, l: false, r: false } : o.s ? { f: o.s, b: false, l: o.s, r: o.s } : SIDES, bot: o.bot ?? mix(col, SH, 0.4), top: o.top, glow: o.glow });
/** Sills, lintels and side strips round the painted windows of a wall with n × m cells. ow = width of an opening, sill/head = its share of a storey. */
export function windows(P, L, n, y0, y1, m, col, o = {}) {
  const { core: c, fine: f } = P, cw = L / n, ch = (y1 - y0) / m, w = cw - 2 * (o.pier ?? 0.62), g = { glow: o.glow, top: false }; if (f.q < 1) return;
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
    const x = (o.x || 0) - L / 2 + (i + 0.5) * cw, a = y0 + (j + (o.sill ?? 0.2)) * ch, b = y0 + (j + (o.head ?? 0.8)) * ch; if (o.skip?.(i, j)) continue; const E = { f: 'plain', b: false, l: false, r: false };
    f.box(x, 0.09, w + 0.34, 0.18, a - 0.13, a, col, { s: SIDES, glow: o.glow, bot: mix(col, SH, 0.4) }); if (o.lintel !== false) f.box(x, 0.08, w + (o.hood?.(i, j) ? 0.6 : 0.3), o.hood?.(i, j) ? 0.28 : 0.16, b, b + 0.2, col, { s: SIDES, glow: o.glow, bot: mix(col, SH, 0.4) });
    if (o.jamb !== false) for (const s of [-1, 1]) f.box(x + s * (w / 2 + 0.08), 0.04, 0.16, 0.08, a, b, col, { ...g, s: E }); if (o.key?.(i, j)) c.box(x, 0.13, 0.26, 0.26, b - 0.1, b + 0.34, col, { s: SIDES, bot: true, glow: o.glow });
    if (o.tri?.(i, j)) { const t = w / 2 + 0.34; c.quad([[x - t, b + 0.2, 0.2], [x + t, b + 0.2, 0.2], [x, b + 0.62, 0.2], [x, b + 0.62, 0.2]], col, { glow: o.glow }); for (const s of [-1, 1]) { const A = [x + s * t, b + 0.2], T = [x, b + 0.62]; c.quad(s > 0 ? [[...A, 0.2], [...A, 0], [...T, 0], [...T, 0.2]] : [[...A, 0], [...A, 0.2], [...T, 0.2], [...T, 0]], col); } }
  }
}
/** Flat pilaster with base and capital. */
export function pilaster(k, x, w, d, y0, y1, col, o = {}) { const g = o.glow || [0, 0], E = { s: SIDES, top: false }; k.box(x, d / 2, w, d, y0, y1, col, { ...E, glow: g }); if (o.caps === false || k.q < 1) return; k.box(x, d / 2 + 0.05, w + 0.16, d + 0.1, y0, y0 + w * 0.55, col, { s: SIDES, glow: [g[0], g[0]] }); k.box(x, d / 2 + 0.03, w + 0.08, d + 0.06, y1 - w * 0.95, y1 - w * 0.75, col, { s: SIDES, bot: true, glow: [g[1], g[1]] }); k.box(x, d / 2 + 0.07, w + 0.24, d + 0.14, y1 - w * 0.5, y1, col, { ...E, bot: mix(col, SH, 0.35), glow: [g[1], g[1]] }); }
/** Small blocks under a cornice. */
export function dentils(k, L, y0, y1, z, d, col, step = 0.6, w = 0.24) { if (k.q < 1) return; const n = Math.round(L / step); for (let i = 0; i <= n; i++) k.box(-L / 2 + i * L / n, z + d / 2, w, d, y0, y1, col, { s: SIDES, top: false, bot: mix(col, SH, 0.35) }); }
/** Cornice all round a box: lower fillet, main slab. */
export function cornice(P, x, z, w, d, y, out, col, o = {}) { const { shell: k, core: c } = P, g = o.glow || [0, 0], dk = mix(col, SH, 0.42); k.box(x, z, w + out * 2, d + out * 2, y + 0.18, y + (o.h || 0.5), col, { bot: dk, top: o.roof || col, glow: g }); c.box(x, z, w + out, d + out, y - 0.08, y + 0.18, col, { bot: dk, top: false, glow: g }); return y + (o.h || 0.5); }
/** Stone obelisk on a die: the corner ornament of the towers of the 1950s. */
export function obelisk(k, x, y, z, w, h, col, o = {}) { const r = (e) => [[x - e, z - e], [x + e, z - e], [x + e, z + e], [x - e, z + e]], g = { glow: o.glow }; k.box(x, z, w, w, y, y + h * 0.24, col, g); if (k.q === 1) k.box(x, z, w * 1.2, w * 1.2, y + h * 0.24, y + h * 0.3, col, { ...g, bot: true }); k.taper(r(w * 0.36), y + h * 0.3, r(w * 0.17), y + h * 0.86, col, { ...g, top: false }); k.taper(r(w * 0.17), y + h * 0.86, r(0.01), y + h, col, { ...g, top: false }); }
/** Vase for attics and gate posts. */
export function vase(k, x, y, z, h, col, o = {}) { k.lathe(x, z, [[0.2, 0], [0.2, 0.07], [0.08, 0.14], [0.08, 0.24], [0.26, 0.42], [0.34, 0.66], [0.3, 0.76], [0.38, 0.82], [0.38, 0.88], [0.05, 0.98]].map(([r, t]) => [r * h * 0.9, y + t * h]), 8, col, { glow: o.glow ?? 0.4 }); }
/** Shop front in a ground floor: glass with a frame, a strip for a sign that stays empty, an awning. */
export function shop(P, x, w, y0, y1, o = {}) { const { shell: k, core: c } = P, fr = o.frame || '#4b3a2e'; k.wall(x - w / 2, 0.05, x + w / 2, 0.05, y0, y1, fr, { s: 'shop', n: 1, m: 1 }); for (const s of [-1, 1]) c.box(x + s * w / 2, 0.1, 0.14, 0.2, y0, y1, fr, { s: SIDES, top: false }); c.box(x, 0.12, w + 0.14, 0.24, y1 - 0.12, y1 + 0.3, o.board || '#5d4636', { s: SIDES, bot: true }); if (o.awning) { const a = w / 2 + 0.1, n = 6; for (let i = 0; i < n; i++) { const p = x - a + i * 2 * a / n, q = x - a + (i + 1) * 2 * a / n, col = i % 2 ? '#f2eadb' : o.awning; c.quad([[p, y1 - 0.55, 1.05], [q, y1 - 0.55, 1.05], [q, y1 - 0.05, 0.1], [p, y1 - 0.05, 0.1]], col); c.quad([[q, y1 - 0.57, 1.05], [p, y1 - 0.57, 1.05], [p, y1 - 0.07, 0.1], [q, y1 - 0.07, 0.1]], mix(col, SH, 0.3)); c.quad([[p, y1 - 0.77, 1.05], [q, y1 - 0.77, 1.05], [q, y1 - 0.55, 1.05], [p, y1 - 0.55, 1.05]], col); } } }
/** Long granite box with flowers in summer. */
export function bed(P, x, z, w, d, h, cols = ['#d8456a', '#f4e6d6', '#f0b63c']) { planter(P, x, z, w, d, h); flowers(P.core.q < 1 ? P.fine : P.core, x, z, w - 0.35, d - 0.35, h, 0.62, cols); }
/** Rectangle with round corners, seen from above; e = offset outwards. */
export function rounded(w, d, r, e = 0, n = 3) { const p = [], a = w / 2 - r, b = d / 2 - r, R = r + e; for (const [sx, sz, t0] of [[1, 1, 0], [1, -1, 1], [-1, -1, 2], [-1, 1, 3]]) for (let i = 0; i <= n; i++) { const t = t0 * Math.PI / 2 + i / n * Math.PI / 2; p.push([sx * a + Math.sin(t) * R, sz * b + Math.cos(t) * R]); } return p; }
export { ball, TAU, SIDES, SH };
