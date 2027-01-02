/**
 * Architecture of the apartment blocks. Families: center (ornate houses of Sumska), center2 (merchant houses of Podil and Zalopan), stalin, khru, panel (Saltivka).
 * Wall frame of a face: x to the right seen from outside, y up from the floor of the storey, z outwards, wall at z = 0. Detail D: 0 middle distance, 1 near on phones, 2 near.
 * The openings come from the parts (shared/world/templates.json), so that outside and inside always fit.
 */
import { L } from './textures.js';
import { F } from './mesher.js';
import { shade, mixc } from './facade.js';
import { rng } from '../lib/shared.js';
import { TYPES, units } from './expand.js';
import { PAT, FRAME, TINT } from './blockmat.js';

export const STO = 3, BASE = 0.2, HD = 5.5, WALLG = 254;
const fract = (v) => v - Math.floor(v), dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Same hash as bh1 in the shaders: a window is lit or dark at every distance alike. */
export function bh1(x, y) { const q = [fract(x * 0.1031), fract(y * 0.1031), fract(x * 0.1031)], d = dot3(q, [q[1] + 33.33, q[2] + 33.33, q[0] + 33.33]); return fract((q[0] + q[1] + 2 * d) * (q[2] + d)); }
export const seedOf = (id) => Math.floor(rng(id + '/lit')() * 97);
const tileRank = (side, k) => 0.06 + fract(k * 0.381 + side * 0.17) * 0.92;

const SHOP = { grocery: ['Продукти', '#2f6b3c', '#fff3d6'], clothes: ['Одяг', '#5b2f45', '#f7e3d8'], cafe: ['Кав’ярня', '#5a3a26', '#f6dfb4'], salon: ['Перукарня', '#8a3f5e', '#fdeef2'], bakery: ['Пекарня', '#a2622a', '#fff1d2'], flowers: ['Квіти', '#3f6b58', '#fbe9ef'], furniture: ['Меблі', '#3c4654', '#f1e7d2'], workshop: ['Ремонт взуття', '#4a4238', '#f4dfb0'], cinema: ['Кінотеатр', '#6e2230', '#ffe9b8'] };
/** Kinds that only the real map knows; their signs are painted when first needed. */
const SHOP_REAL = { pharmacy: ['Аптека', '#1f7a4d', '#ffffff'], bank: ['Банк', '#23456b', '#f2ead8'], post: ['Пошта', '#a8402f', '#fff3d6'], clinic: ['Клініка', '#2f6f86', '#ffffff'], books: ['Книгарня', '#4a3a5c', '#f6ead0'] };
const reddish = (c) => { const n = parseInt(c.slice(1), 16); return (n >> 16) > (n & 255) * 1.42 && (n >> 8 & 255) < 160; };

/** Everything the painters need to know about one house. bake = draw the house wall white (colour comes from the instance). */
export function context(b, tpl, D, o = {}) {
  const T = TYPES[b.type], S = b.style, fam = S.family, v = S.variant || 0, r = rng(b.id), at = new Map(); for (const [no, e, f, name] of units(b)) { const k = e * 100 + f; if (!at.has(k)) at.set(k, []); at.get(k).push({ no, name }); }
  const wall = o.bake ? '#ffffff' : fam === 'center' || fam === 'center2' ? shade(S.wallColor || '#d8c6a0', 0.88) : S.wallColor || '#d8c6a0', brick = fam !== 'panel' && fam !== 'stalin' && (fam === 'khru' ? v % 2 === 0 : !o.bake ? reddish(S.wallColor) : false);
  const C = { b, tpl, T, w: T.w, W: b.w, E: b.entrances, n: b.floors, D, fam, v, S, r, at, bake: !!o.bake, H: BASE + STO * b.floors, wall, trim: fam === 'panel' || fam === 'khru' ? S.trimColor || '#f0e6d0' : mixc(S.trimColor || '#f0e6d0', '#ffffff', 0.35), brick, seed: seedOf(b.id), signs: o.signs, cache: o.cache || new Map() };
  C.lay = brick ? L.BRICK : fam === 'panel' ? L.PLAIN : L.PLASTER; C.pat = fam === 'panel' ? (v % 2 ? PAT.TILE : PAT.SEAM) : fam === 'khru' && !brick ? PAT.SEAM : 0;
  C.stone = mixc(o.bake ? '#cfc6b4' : wall, '#8f8a80', fam === 'stalin' ? 0.45 : 0.35); C.plinth = fam === 'panel' ? '#7d7f80' : fam === 'khru' ? '#8b8780' : '#7c746a';
  C.accent = fam === 'panel' ? ['#7492a6', '#b8936a', '#8a9f84', '#a8736a'][v] : fam === 'khru' ? ['#7f97a5', '#ad9270', '#8a9a84', '#a07a6c'][v] : mixc(C.trim, '#8a7a60', 0.2);
  C.doorColor = r.pick(['#5a2f26', '#3b4a42', '#4a3a30', '#2f3f52', '#5c5a54']); return C;
}
const NONE = [];
/** Openings of a face of one section, x in the frame of the face, sorted. side 0 front, 1 back. */
export function openings(C, e, f, side) {
  if (C.ops) return C.ops(e, f, side);           // walls of the real map bring their own
  const names = [`core${C.b.type}_${f === 0 ? 'ground' : 'mid'}`, ...C.at.get(e * 100 + f).map((q) => q.name)], key = names.join() + side, hit = C.cache.get(key); if (hit) return hit; const out = [], want = side ? 'back' : 'front';
  for (const nm of names) for (const w of C.tpl[nm]?.walls || []) if (w.side === want) for (const p of w.openings) { const c = w.ax + p.t, x = side ? C.w / 2 - c : c + C.w / 2; out.push({ x0: x - p.w / 2, x1: x + p.w / 2, y0: p.sill || 0, y1: (p.sill || 0) + p.h, kind: p.kind, id: p.id, door: p.door, room: w.room, part: nm, stair: nm.startsWith('core'), shop: nm[0] === 'U' ? nm.split('_')[1] : null }); }
  out.sort((a, b) => a.x0 - b.x0); out.forEach((o, k) => { o.k = k; }); C.cache.set(key, out); return out;
}

/** Go to a face of the house: 0 front, 1 back, 2 left, 3 right. */
export function toFace(m, C, side) { m.push(); const W = C.W / 2; if (side === 0) m.move(-W, BASE, HD); else if (side === 1) m.move(W, BASE, -HD).rot('y', Math.PI); else if (side === 2) m.move(-W, BASE, -HD).rot('y', -Math.PI / 2); else m.move(W, BASE, HD).rot('y', Math.PI / 2); return m; }
export const paint = (m, C, k = 1, pat = C.pat, lay = C.lay) => { m.mat(lay, k === 1 ? C.wall : shade(C.wall, k)); m.aux = pat; if (C.bake) m.group = WALLG; return m; };
export const plain = (m, C, lay, col, pat = 0, j = 0) => { m.mat(lay, col, C.bake ? 0 : j); m.aux = pat; if (C.bake) m.group = 0; return m; };
export const Q = (m, x0, y0, x1, y1, z, ou = 0, ov = 0, a = 1, b = a) => m.quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], [x0 + ou, y0 + ov, x1 + ou, y1 + ov], a, b);

export function pane(m, x0, y0, x1, y1, z, code, rank, kind = 0, sub = [0, 0, 1, 1]) {
  const f = m.flags, a = m.aux; m.flags = F.PANE; m.aux = kind; m.layer = L.PLAIN; m.grow(4, 6); const s = m.n, n = m.D(0, 0, 1); m.b = code;
  for (const [i, j] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { m.r = 255 * (i ? sub[2] : sub[0]); m.g = 255 * (j ? sub[3] : sub[1]); m.vert(m.P(i ? x1 : x0, j ? y1 : y0, z), n, i ? x1 : x0, j ? y1 : y0, rank); }
  m.tri3(s, s + 1, s + 2); m.tri3(s, s + 2, s + 3); m.flags = f; m.aux = a;
}
const code = (st, col) => st + 8 * col;
/** Wall with holes from full-height piers and pieces above and below the openings. */
function wallHoles(m, ops, x0, x1, y0, y1, ou, ov) {
  let x = x0; for (const o of ops) { if (o.x1 <= x0 || o.x0 >= x1 || o.y1 <= y0 || o.y0 >= y1) continue; if (o.x0 > x + 1e-3) Q(m, x, y0, o.x0, y1, 0, ou, ov); if (o.y0 > y0 + 1e-3) Q(m, o.x0, y0, o.x1, o.y0, 0, ou, ov); if (o.y1 < y1 - 1e-3) Q(m, o.x0, o.y1, o.x1, y1, 0, ou, ov); x = o.x1; }
  if (x < x1 - 1e-3) Q(m, x, y0, x1, y1, 0, ou, ov);
}
function strip(m, x0, x1, y0, y1, p, sk = 'k') { m.box(x0, y0, -0.01, x1, y1, p, { skip: sk, grain: 'x' }); }

/** Surround and head of a window by family and storey. */
function dress(m, C, o, f, side) {
  const { fam, v, D, n } = C, w = o.x1 - o.x0, y0 = Math.min(o.y0, 0.9), y1 = Math.max(o.y1, 2.25), c = (o.x0 + o.x1) / 2, T = () => plain(m, C, L.PLAIN, C.trim, 0, 0.02), back = side === 1;
  if (fam === 'khru' || fam === 'panel') { if (D) { plain(m, C, L.METAL, '#c9ccce'); m.box(o.x0 - 0.04, o.y0 - 0.05, 0, o.x1 + 0.04, o.y0 - 0.02, 0.1, { skip: 'k' }); } return; }
  if (D) { T(); m.box(o.x0 - 0.12, y0 - 0.1, 0, o.x1 + 0.12, y0, 0.13, { skip: 'k' }); snowPad(m, C, o.x0 - 0.1, o.x1 + 0.1, y0, 0.12); }
  if (back) return; const p = 0.05, s = fam === 'stalin' ? 0.16 : 0.13, base = fam === 'stalin' && f < 2;
  T(); const J = D ? { skip: 'kbt' } : { skip: 'kbtlr' }; if (!base) { m.box(o.x0 - s, y0, 0, o.x0, y1, p, J); m.box(o.x1, y0, 0, o.x1 + s, y1, p, J); m.box(o.x0 - s, y1, 0, o.x1 + s, y1 + s, p + 0.01, D ? { skip: 'k' } : J); }
  const bel = f === 1, top = f === n - 1, hood = (h, d) => m.box(o.x0 - s - 0.12, h, 0, o.x1 + s + 0.12, h + 0.09, d, { skip: 'k' });
  if (fam === 'center' && w > 0.55) {
    if (bel && v !== 2) { hood(y1 + 0.24, 0.2); const a = o.x0 - s - 0.14, b = o.x1 + s + 0.14, h = Math.min(0.42, w * 0.3), y = y1 + 0.33; if (v !== 1) { m.prism([[a, y], [b, y], [c, y + h]], 0, 0.17, { noBack: true, skipEdges: [0] }); if (D) { paint(m, C, 0.9, 0); m.prism([[a + 0.24, y + 0.04], [b - 0.24, y + 0.04], [c, y + h - 0.09]], 0.165, 0.175, { noBack: true, skipEdges: [0, 1, 2] }); T(); } } else if (D) { for (const q of [o.x0 - s + 0.02, o.x1 + s - 0.16]) m.box(q, y1 + 0.02, 0, q + 0.14, y1 + 0.24, 0.16, { skip: 'kt' }); } }
    else if (v === 2 && !top) { const N = D > 1 ? 8 : 5, R = w / 2 + s, y = y1 + s - 0.02, pt = (i, k) => [c - Math.cos(Math.PI * i / N) * k, y + Math.sin(Math.PI * i / N) * k * 0.62]; plain(m, C, L.WTILE, ['#5f9a94', '#c39a4e'][f % 2]); const fan = []; for (let i = N; i >= 0; i--) fan.push(pt(i, R - 0.1)); m.prism(fan, 0, 0.03, { noBack: true, skipEdges: fan.map((_, i) => i) }); T(); for (let i = 0; i < N; i++) m.prism([pt(i, R - 0.1), pt(i + 1, R - 0.1), pt(i + 1, R + 0.03), pt(i, R + 0.03)], 0, 0.09, { noBack: true, skipEdges: D ? [1, 3] : [0, 1, 2, 3] }); }
    else if (f > 0 && !top) { hood(y1 + 0.2, 0.17); if (D > 1) for (const q of [o.x0 - s, o.x1 + s - 0.12]) m.box(q, y1 + 0.02, 0, q + 0.12, y1 + 0.2, 0.13, { skip: 'kt' }); }
    if (D && (top || v === 3) && f > 0) m.prism([[c - 0.09, y1 - 0.02], [c + 0.09, y1 - 0.02], [c + 0.14, y1 + s + 0.08], [c - 0.14, y1 + s + 0.08]], 0, 0.1, { noBack: true });
  } else if (fam === 'center2') { if (f > 0 && w > 0.55) { if (v % 2) hood(y1 + 0.16, 0.14); else m.prism([[c - 0.1, y1 - 0.02], [c + 0.1, y1 - 0.02], [c + 0.15, y1 + s + 0.1], [c - 0.15, y1 + s + 0.1]], 0, 0.1, { noBack: true }); } }
  else if (fam === 'stalin' && w > 0.55 && !base) { if (f === 2 || f === n - 1) hood(y1 + 0.2, 0.18); if (f === 3 && v % 2 === 0 && w > 1.2) m.prism([[o.x0 - s - 0.1, y1 + 0.2], [o.x1 + s + 0.1, y1 + 0.2], [c, y1 + 0.55]], 0, 0.16, { noBack: true }); if (D > 1 && y0 > 0.5) { plain(m, C, L.PLAIN, shade(C.trim, 0.96)); m.box(o.x0, y0 - 0.62, 0, o.x1, y0 - 0.2, 0.03, { skip: 'k' }); } }
}
/** Lies on sills and ledges only while snow lies. */
export function snowPad(m, C, x0, x1, y, d) { if (C.D < 2 || C.bake) return; const f = m.flags, a = m.aux; m.flags = F.SNOW; m.aux = 0; m.mat(L.PLAIN, '#f3f7ff'); m.box(x0, y - 0.01, 0.01, x1, y + 0.05, d, { skip: 'kblr' }); m.flags = f; m.aux = a; }

/** Balconies and loggias of a storey: [{x0, x1, d, kind, k}] in the frame of the face. */
export function balconies(C, ops, side, e, f) { if (C.office) return NONE;
  const { fam, v, n } = C, out = []; if (f < 1) return out;
  for (const o of ops) {
    if (o.stair || o.kind !== 'window') continue; const w = o.x1 - o.x0, c = (o.x0 + o.x1) / 2, big = w >= 1.45, h = bh1(o.k + e * 9 + f * 31 + side * 53, C.seed);
    if (fam === 'khru') { if (w > 1.7 && side === 1 || (big && side === 0 && v !== 3) || (side === 1 && w > 1.5 && v === 1)) out.push({ o, x0: c - 1.45, x1: c + 1.45, d: 0.95, kind: 'khru', h }); }
    else if (fam === 'panel') { if (w > 1.7 && side === 1 || (big && side === 0)) { const q = Math.min(1.6, o.x0 + w / 2 - 0.12, C.w - c - 0.12); out.push({ o, x0: c - q, x1: c + q, d: 1.15, kind: 'loggia', h }); } }
    else if (fam === 'stalin') { if (big && w < 1.7 && side === 0 && f >= 2 && f < n - 1 && (f + v) % 2 === 0 || (side === 1 && w > 1.7 && f % 2 === 1)) out.push({ o, x0: c - 1.4, x1: c + 1.4, d: 1.05, kind: 'stone', h }); }
    else if (fam === 'center') { if (side === 0 && w > 1.4 && (f === 1 || (f === 3 && v === 2)) && C.S.balcony !== null) out.push({ o, x0: c - 1.15, x1: c + 1.15, d: 0.9, kind: 'iron', h, bare: f === 1 && openings(C, e, 0, 0).some((q) => q.shop && q.x0 < c + 1.7 && q.x1 > c - 1.7) }); else if (side === 1 && w > 1.7 && f % 2) out.push({ o, x0: c - 1.3, x1: c + 1.3, d: 0.95, kind: 'khru', h }); }
  }
  return out;
}
const CLAD = ['#9aabb3', '#a9b09f', '#c4b795', '#b3937f', '#d8d8d2', '#a6b1ac', '#bda681', '#949ca4'];
function balcony(m, C, B, f, side, rank, unit) {
  const { x0, x1, d, kind, h } = B, { D } = C, w = x1 - x0, slab = kind === 'stone' || kind === 'iron' ? C.trim : '#b9b6ae';
  plain(m, C, L.PLASTER, slab); m.box(x0, -0.16, 0, x1, 0.02, d, { skip: 'k' }); const glazed = kind === 'khru' || kind === 'loggia' ? h < (kind === 'loggia' ? 0.72 : 0.62) : false, top = 2.82;
  if (kind === 'iron') {
    if (D && !B.bare) for (const q of [x0 + 0.15, x1 - 0.35]) // brackets would cover the sign of a shop
      m.box(q, -0.5, 0, q + 0.2, -0.16, 0.5, { skip: 'kt' });
    const c = '#22262a', bar = (a, b, y, z) => m.box(a, y, z - 0.02, b, y + 0.035, z + 0.02); plain(m, C, L.PLAIN, c); bar(x0, x1, 1.0, d - 0.04); bar(x0, x1, 0.1, d - 0.04); for (const x of [x0, x1 - 0.03]) { m.box(x, 0.98, 0, x + 0.03, 1.03, d); if (D) m.box(x, 0.1, 0, x + 0.03, 0.13, d); }
    const N = D > 1 ? 20 : D ? 11 : 6; for (let i = 0; i <= N; i++) { const x = x0 + 0.02 + (w - 0.04) * i / N; m.box(x - 0.012, 0.12, d - 0.05, x + 0.012, 1.0, d - 0.03, { skip: 'tb' }); if (D > 1 && i < N && i % 2 === 0) m.box(x + 0.02, 0.42, d - 0.046, x + w / N - 0.02, 0.6, d - 0.034, { skip: 'tb' }); }
    if (D > 1) for (const x of [x0, x1 - 0.02]) for (let i = 1; i < 6; i++) m.box(x, 0.12, d * i / 6 - 0.01, x + 0.02, 1.0, d * i / 6 + 0.01, { skip: 'tb' }); return;
  }
  const ph = kind === 'stone' ? 0.95 : 1.02, col = kind === 'stone' ? C.trim : kind === 'loggia' ? (h * 7 % 1 < 0.55 ? C.accent : CLAD[Math.floor(h * 97) % 8]) : CLAD[Math.floor(h * 89) % 8], pt = kind === 'stone' ? PAT.BALU : kind === 'loggia' ? (h * 7 % 1 < 0.55 ? 0 : PAT.RIB) : [PAT.RIB, PAT.RIB, PAT.SIDE, 0][Math.floor(h * 41) % 4], a = kind === 'loggia' ? 0.06 : 0;
  plain(m, C, L.PLAIN, col, pt); const P = (A, B2, C2, E2, len) => m.quad(A, B2, C2, E2, [0, 0, len, ph]);
  P([x0 + a, 0, d], [x1 - a, 0, d], [x1 - a, ph, d], [x0 + a, ph, d], w); if (kind !== 'loggia') { P([x0, 0, 0], [x0, 0, d], [x0, ph, d], [x0, ph, 0], d); P([x1, 0, d], [x1, 0, 0], [x1, ph, 0], [x1, ph, d], d); }
  if (!glazed && D) { const i = d - 0.06; P([x1 - a, 0, i], [x0 + a, 0, i], [x0 + a, ph, i], [x1 - a, ph, i], w); if (kind !== 'loggia') { P([x0 + 0.06, 0, d], [x0 + 0.06, 0, 0], [x0 + 0.06, ph, 0], [x0 + 0.06, ph, d], d); P([x1 - 0.06, 0, 0], [x1 - 0.06, 0, d], [x1 - 0.06, ph, d], [x1 - 0.06, ph, 0], d); } plain(m, C, L.PLAIN, kind === 'stone' ? C.trim : '#8d9194'); m.box(x0 + a, ph, d - 0.1, x1 - a, ph + 0.06, d + 0.03, { skip: 'k' }); if (kind !== 'loggia') for (const x of [x0 - 0.02, x1 - 0.06]) m.box(x, ph, 0, x + 0.08, ph + 0.06, d - 0.1, { skip: 'kf' }); if (kind === 'stone') for (const x of [x0 - 0.03, x1 - 0.17]) m.box(x, 0, d - 0.17, x + 0.2, ph + 0.1, d + 0.03, { skip: 'b' }); }
  if (glazed) {
    const t = [TINT.WHITE, TINT.WHITE, TINT.WHITE, TINT.BROWN, TINT.CREAM, TINT.BLUE][Math.floor(h * 61) % 6], cd = code(FRAME.LOGGIA, t); pane(m, x0 + a, ph, x1 - a, top, d - 0.02, cd, rank, unit ?? 0);
    if (kind !== 'loggia') { m.push().move(x0 + 0.02, 0, 0).rot('y', -Math.PI / 2); pane(m, 0, ph, d - 0.02, top, 0, code(FRAME.SIDE, t), rank, unit ?? 0); m.pop(); m.push().move(x1 - 0.02, 0, d - 0.02).rot('y', Math.PI / 2); pane(m, 0, ph, d - 0.02, top, 0, code(FRAME.SIDE, t), rank, unit ?? 0); m.pop(); plain(m, C, L.PLAIN, '#a9adb0'); m.box(x0 - 0.03, top, 0, x1 + 0.03, top + 0.06, d + 0.06, { skip: 'k' }); }
  } else if (D && kind !== 'stone' && h * 53 % 1 < 0.3) { plain(m, C, L.PLAIN, ['#c65b4a', '#e8e3d4', '#5f83a6'][Math.floor(h * 71) % 3]); m.quad([x0 + 0.4, 1.25, d * 0.6], [x0 + 1.1, 1.25, d * 0.6], [x0 + 1.1, 2.0, d * 0.6], [x0 + 0.4, 2.0, d * 0.6]); m.quad([x0 + 1.1, 1.25, d * 0.6], [x0 + 0.4, 1.25, d * 0.6], [x0 + 0.4, 2.0, d * 0.6], [x0 + 1.1, 2.0, d * 0.6]); }
}

/**
 * One storey of one section on the front (0) or the back (1). off = x of the section in the current frame, y = 0 at the floor.
 * unit = {room(o) → index for the lit state, g} for the wall of the open storey: no street doors (the interior brings its own).
 */
export function storey(m, C, side, e, f, off, unit) {
  if (!unit && !C.bake && C.D) { const D = C.D === 1 ? (f < 2 ? 1 : 0) : f < 3 && side === 0 ? 2 : f < 6 ? 1 : 0; if (D !== C.D) C = (C.less ||= {})[D] ||= Object.assign(Object.create(C), { D }); } // upper storeys are never seen from close by
  const { fam, D, v, n } = C, ops = openings(C, e, f, side), w = C.w, g0 = m.group, y0 = f === 0 ? -0.7 : 0, y1 = STO, ov = f * STO, base = fam === 'stalin' ? f < 2 : f === 0 && (fam === 'center' || (fam === 'center2' && v !== 1));
  m.push().move(off, 0, 0); const wallMat = () => { if (base) plain(m, C, L.PLASTER, C.stone, PAT.RUST); else paint(m, C); };
  if (D || unit) { wallMat(); wallHoles(m, ops, 0, w, y0, y1, off, ov); } else if (!C.flat) { wallMat(); Q(m, 0, y0, w, y1, 0, off, ov); } m.group = g0;
  const bal = balconies(C, ops, side, e, f), num = Math.floor(e);
  for (const o of ops) {
    const h = fract(tileRank(side, o.k) * 5.17 + bh1(e + f * 17 + side * 7, C.seed)), rank = C.bake ? tileRank(side, o.k) : Math.max(0.004, h), B = bal.find((q) => q.o === o), hh = bh1(num * 3 + f * 11 + side * 5 + (o.x0 > w / 2 ? 2 : 0), C.seed + 5), u = unit ? unit.room(o) : undefined;
    if (o.kind === 'door' && o.stair) { if (!unit) entrance(m, C, o, e, f); continue; } if (o.shop) { shopFront(m, C, o, ops, e, unit, rank, off); continue; }
    const z = D ? -0.13 : 0.035, white = hh < 0.6, st = o.stair ? (fam === 'panel' || fam === 'khru' ? FRAME.GRID : FRAME.WING) : o.x1 - o.x0 < 0.7 ? FRAME.PLAIN : white ? (hh < 0.3 ? FRAME.CROSS : FRAME.SIDE) : FRAME.WING, cd = code(st, white ? TINT.WHITE : hh < 0.8 ? TINT.BROWN : TINT.CREAM);
    const blind = o.y0 > 1.2 && side === 0 && (fam === 'center' || fam === 'center2' || fam === 'stalin'); if (blind) { pane(m, o.x0, 0.9, o.x1, 2.25, 0.02, code(FRAME.WING, white ? TINT.WHITE : TINT.BROWN), rank, u ?? 0); dress(m, C, o, f, side); continue; }
    pane(m, o.x0, o.y0, o.x1, o.y1, z, cd, rank, u ?? (o.stair ? 1 : 0));
    if (D) { plain(m, C, L.PLASTER, fam === 'panel' || fam === 'khru' ? '#d8d6cf' : C.trim); m.quad([o.x0, o.y0, 0], [o.x0, o.y0, z], [o.x0, o.y1, z], [o.x0, o.y1, 0], undefined, 0.8, 0.8); m.quad([o.x1, o.y0, z], [o.x1, o.y0, 0], [o.x1, o.y1, 0], [o.x1, o.y1, z], undefined, 0.8, 0.8); m.quad([o.x0, o.y1, z], [o.x1, o.y1, z], [o.x1, o.y1, 0], [o.x0, o.y1, 0], undefined, 0.62, 0.62); m.quad([o.x0, o.y0, 0], [o.x1, o.y0, 0], [o.x1, o.y0, z], [o.x0, o.y0, z]); }
    if (!B || B.kind === 'stone' || B.kind === 'iron') dress(m, C, o, f, side); if (B) balcony(m, C, B, f, side, rank, u);
    else if (D && !C.bake && !o.stair && (side === 1 || fam === 'khru' || fam === 'panel') && hh > 0.86 && o.x1 - o.x0 > 1.2) { const x = o.x1 + 0.2 + 0.85 < w ? o.x1 + 0.2 : o.x0 - 1.05; plain(m, C, L.PLAIN, '#e4e5e2'); m.box(x, 0.35, 0.05, x + 0.82, 0.92, 0.36, { skip: 'kf' }); plain(m, C, L.PLAIN, '#8f9496', PAT.GRATE); Q(m, x, 0.35, x + 0.82, 0.92, 0.36); }
  }
  ornament(m, C, side, e, f, ops, w); m.group = g0; m.pop();
}

/** Pilasters, loggia cheeks, coloured staircase strips: things that run along a storey. */
function ornament(m, C, side, e, f, ops, w) {
  const { fam, v, n, D } = C, stair = ops.find((o) => o.stair), pil = (x, wd, p, y0 = 0, y1 = STO) => m.box(x, y0, 0, x + wd, y1, p, { skip: 'kbt' });
  if (side === 0 && fam === 'center' && f > 0) { plain(m, C, L.PLASTER, C.trim); if (v !== 1) { const xs = [0.02, w - 0.4]; if (stair) xs.push(stair.x0 - 0.62, stair.x1 + 0.24); for (const x of xs) { pil(x, 0.38, 0.1); if (f === n - 1 && D) { m.box(x - 0.06, 2.3, 0, x + 0.44, 2.42, 0.16, { skip: 'k' }); m.box(x - 0.04, 2.5, 0, x + 0.42, 2.72, 0.2, { skip: 'k' }); } if (f === 1 && D) m.box(x - 0.05, 0, 0, x + 0.43, 0.26, 0.15, { skip: 'kb' }); } } else for (const x of [0.02, w - 0.5]) for (let i = 0; i < 6; i++) m.box(x, i * 0.5 + 0.03, 0, x + (i % 2 ? 0.34 : 0.48), i * 0.5 + 0.47, 0.05, { skip: 'k' }); }
  else if (side === 0 && fam === 'center2' && (e === 0 || e === C.E - 1) && f > 0) { plain(m, C, L.PLASTER, C.trim); const s = D ? 'k' : 'kbt', N = 6; if (e === 0) for (let i = 0; i < N; i++) m.box(0, i * 0.5 + 0.03, 0, i % 2 ? 0.34 : 0.5, i * 0.5 + 0.47, 0.05, { skip: s }); if (e === C.E - 1) for (let i = 0; i < N; i++) m.box(w - (i % 2 ? 0.34 : 0.5), i * 0.5 + 0.03, 0, w, i * 0.5 + 0.47, 0.05, { skip: s }); }
  else if (side === 0 && fam === 'stalin' && f >= 2) { plain(m, C, L.PLASTER, C.trim); const xs = [0.02, w - 0.52]; if (stair) xs.push(stair.x0 - 0.72, stair.x1 + 0.24); for (const x of xs) if (v !== 1 || x < 0.1 || x > w - 1) { pil(x, 0.48, 0.12); if (D && f === n - 1) { m.box(x - 0.06, 2.35, 0, x + 0.54, 2.5, 0.2, { skip: 'k' }); m.box(x - 0.03, 2.56, 0, x + 0.51, 2.86, 0.18, { skip: 'k' }); } } }
  else if (fam === 'panel') {
    if (side === 0 && stair && f > 0) { plain(m, C, L.PLAIN, C.accent, PAT.TILE); const a = stair.x0 - 0.42, b = stair.x1 + 0.42, z = D ? 0.05 : 0.02; wallStrip(m, stair, a, b, z); }
    if (f > 0) for (const B of balconies(C, ops, side, e, f)) { plain(m, C, L.PLASTER, '#c9c7c0'); for (const x of [B.x0 - 0.12, B.x1]) m.box(x, -0.16, 0, x + 0.12, STO - 0.16, B.d + 0.04, { skip: f === n - 1 ? 'kb' : 'kbt' }); if (f === n - 1) m.box(B.x0 - 0.12, STO - 0.2, 0, B.x1 + 0.12, STO - 0.04, B.d + 0.08, { skip: 'k' }); }
  } else if (fam === 'khru' && side === 0 && stair && f > 0 && v > 1) { plain(m, C, L.PLAIN, C.accent, PAT.TILE); wallStrip(m, stair, stair.x0 - 0.3, stair.x1 + 0.3, D ? 0.03 : 0.02); }
}
function wallStrip(m, o, a, b, z) { m.quad([a, 0, z], [o.x0, 0, z], [o.x0, STO, z], [a, STO, z], [a, 0, o.x0, STO]); m.quad([o.x1, 0, z], [b, 0, z], [b, STO, z], [o.x1, STO, z], [o.x1, 0, b, STO]); m.quad([o.x0, 0, z], [o.x1, 0, z], [o.x1, o.y0, z], [o.x0, o.y0, z], [o.x0, 0, o.x1, o.y0]); m.quad([o.x0, o.y1, z], [o.x1, o.y1, z], [o.x1, STO, z], [o.x0, STO, z], [o.x0, o.y1, o.x1, STO]); }

/** Street door of a staircase: leaf, frame, canopy, lamp. The leaf belongs to group e + 1, the open interior replaces it. */
function entrance(m, C, o, e) {
  const { fam, D } = C, c = (o.x0 + o.x1) / 2, g = m.group, z = D ? -0.1 : 0.03; if (!C.bake) m.group = e + 1; plain(m, C, L.PLAIN, C.doorColor); if (C.bake) m.group = 0; Q(m, o.x0, o.y0, o.x1, o.y1, z);
  if (D) { plain(m, C, L.PLAIN, shade(C.doorColor, 0.75)); if (!C.bake) m.group = e + 1; for (const [a, b] of [[0.15, 0.95], [1.1, 2.0]]) m.box(o.x0 + 0.16, a, z, o.x1 - 0.16, b, z + 0.02, { skip: 'k' }); plain(m, C, L.PLAIN, '#c9ccd0'); if (!C.bake) m.group = e + 1; m.box(o.x1 - 0.2, 0.95, z, o.x1 - 0.12, 1.15, z + 0.06, { skip: 'k' }); }
  m.group = g; if (D) { plain(m, C, L.PLASTER, '#c9c5bb'); m.quad([o.x0, 0, 0], [o.x0, 0, z], [o.x0, o.y1, z], [o.x0, o.y1, 0], undefined, 0.75, 0.75); m.quad([o.x1, 0, z], [o.x1, 0, 0], [o.x1, o.y1, 0], [o.x1, o.y1, z], undefined, 0.75, 0.75); m.quad([o.x0, o.y1, z], [o.x1, o.y1, z], [o.x1, o.y1, 0], [o.x0, o.y1, 0], undefined, 0.6, 0.6); m.mat(L.PLAIN, '#8f8c86'); m.box(o.x0 - 0.35, -0.2, 0, o.x1 + 0.35, -0.02, 0.75, { skip: 'kb' }); }
  if (fam === 'khru' || fam === 'panel') { plain(m, C, L.PLASTER, '#bdbab2'); m.box(c - 1.35, 2.42, 0, c + 1.35, 2.58, 1.35, { skip: 'k' }); if (D) { plain(m, C, L.PLAIN, C.accent); m.box(c - 1.37, 2.4, 1.33, c + 1.37, 2.62, 1.38, { skip: 'k' }); if (fam === 'panel') { plain(m, C, L.PLASTER, '#c4c1b9'); m.box(c - 1.35, -0.2, 0, c - 1.2, 2.42, 1.2, { skip: 'ktb' }); } } }
  else if (fam === 'stalin') { plain(m, C, L.PLASTER, C.trim); for (const x of [o.x0 - 0.5, o.x1 + 0.14]) { m.box(x, -0.2, 0, x + 0.36, 2.5, 0.22, { skip: 'kb' }); if (D) m.box(x - 0.05, 2.36, 0, x + 0.41, 2.5, 0.28, { skip: 'k' }); } m.box(o.x0 - 0.65, 2.5, 0, o.x1 + 0.65, 2.78, 0.34, { skip: 'k' }); if (D) m.prism([[o.x0 - 0.6, 2.78], [o.x1 + 0.6, 2.78], [c, 3.3]], 0, 0.26, { noBack: true }); }
  else { plain(m, C, L.PLASTER, C.trim); for (const x of [o.x0 - 0.3, o.x1 + 0.06]) m.box(x, -0.2, 0, x + 0.24, 2.4, 0.12, { skip: 'kb' }); m.box(o.x0 - 0.36, 2.34, 0, o.x1 + 0.36, 2.5, 0.2, { skip: 'k' }); if (D && C.v % 2 === 0) { plain(m, C, L.METAL, '#3a4a44', PAT.STAND); m.quad([c - 1.0, 2.62, 1.0], [c + 1.0, 2.62, 1.0], [c + 1.0, 2.9, 0], [c - 1.0, 2.9, 0]); m.quad([c - 1.0, 2.9, 0], [c + 1.0, 2.9, 0], [c + 1.0, 2.6, 1.0], [c - 1.0, 2.6, 1.0].map((v2) => v2)); plain(m, C, L.PLAIN, '#22262a'); m.box(c - 1.0, 2.52, 0.96, c + 1.0, 2.63, 1.0, {}); for (const x of [c - 0.95, c + 0.92]) m.box(x, 2.5, 0, x + 0.03, 2.54, 1.0, { skip: 'k' }); } }
  if (D && !C.bake) { m.flags = F.LAMP; m.mat(L.PLAIN, '#ffd9a0'); m.aux = 0; m.box(c - 0.09, 2.3, 0.06, c + 0.09, 2.38, 0.24, { skip: 'k' }); m.flags = 0; }
}

/** Shop signs get their place in the atlas first; the rest is for street plates, which can be exchanged. */
export function reserveSigns(signs) { for (const [use, [text, bg, fg]] of Object.entries(SHOP)) signs.once('s' + use, 500, 72, (q) => signs.paint(q, text, { bg, fg, border: null, size: 46 })); }

/** Ground floor premises: big windows, glass door, fascia with the kind of the shop, awning. */
function shopFront(m, C, o, ops, e, unit, rank, off) {
  const { D } = C, z = D ? -0.1 : 0.035, g = m.group, mine = ops.filter((q) => q.part === o.part && q.kind === 'window'), inFront = mine.length > 1, [text, bg, fg] = SHOP[o.shop] || SHOP_REAL[o.shop] || SHOP.grocery, dark = '#2e3336';
  if (!unit) { if (!C.bake) m.group = e + 1; const door = o.kind === 'door'; pane(m, o.x0, o.y0 + (door ? 0.02 : 0), o.x1, o.y1, z, code(o.y1 - o.y0 < 1 ? FRAME.PLAIN : door ? FRAME.CROSS : FRAME.SHOP, TINT.DARK), C.bake ? rank : 0.3 + rank * 0.6, inFront ? 2 : 0); m.group = g; if (door && D) { plain(m, C, L.PLAIN, '#c9ccd0'); if (!C.bake) m.group = e + 1; m.box(o.x1 - 0.2, 0.8, z, o.x1 - 0.16, 1.5, z + 0.06, { skip: 'k' }); m.group = g; m.mat(L.PLAIN, '#8f8c86'); m.box(o.x0 - 0.2, -0.2, 0, o.x1 + 0.2, -0.02, 0.6, { skip: 'kb' }); } }
  if (D) { plain(m, C, L.PLAIN, inFront ? shade(bg, 0.9) : '#cfcac0'); for (const [a, b, s] of [[o.x0, 0, 1], [o.x1, 0, -1]]) { void b; s > 0 ? m.quad([a, o.y0, 0], [a, o.y0, z], [a, o.y1, z], [a, o.y1, 0], undefined, 0.8, 0.8) : m.quad([a, o.y0, z], [a, o.y0, 0], [a, o.y1, 0], [a, o.y1, z], undefined, 0.8, 0.8); } m.quad([o.x0, o.y1, z], [o.x1, o.y1, z], [o.x1, o.y1, 0], [o.x0, o.y1, 0], undefined, 0.6, 0.6); if (o.kind === 'window') { m.quad([o.x0, o.y0, 0], [o.x1, o.y0, 0], [o.x1, o.y0, z], [o.x0, o.y0, z]); } }
  if (!inFront || o.kind !== 'door') return; const x0 = mine[0].x0 - 0.16, x1 = mine[mine.length - 1].x1 + 0.16, h = bh1(o.k + e * 5, C.seed + 3); plain(m, C, L.PLAIN, bg);
  for (const x of [x0 - 0.12, x1]) m.box(x, -0.2, 0, x + 0.12, 2.3, 0.07, { skip: 'kb' }); m.box(x0 - 0.12, 2.28, 0, x1 + 0.12, 2.82, 0.14, { skip: 'k' }); plain(m, C, L.PLAIN, shade(bg, 0.7)); m.box(x0 - 0.18, 2.82, 0, x1 + 0.18, 2.9, 0.22, { skip: 'k' });
  if (C.signs && D && !C.bake) { const r = C.signs.once('s' + o.shop, 500, 72, (q) => C.signs.paint(q, text, { bg, fg, border: null, size: 46 })), c = (o.x0 + o.x1) / 2, a = m.aux; m.aux = 1; C.signs.quad(m, r, c - 1.85, 2.31, c + 1.85, 2.8, 0.145); m.aux = a; }
  if (h < 0.55) { plain(m, C, L.PLAIN, bg, PAT.STRIPE); for (const q of mine) { const a = q.x0 - 0.1, b = q.x1 + 0.1; m.quad([a, 1.98, 0.85], [b, 1.98, 0.85], [b, 2.28, 0.1], [a, 2.28, 0.1], [a, 0, b, 0.9]); m.quad([b, 1.98, 0.85], [a, 1.98, 0.85], [a, 2.28, 0.1], [b, 2.28, 0.1], [a, 0, b, 0.9], 0.6, 0.6); m.quad([a, 1.84, 0.86], [b, 1.84, 0.86], [b, 1.98, 0.86], [a, 1.98, 0.86], [a, 0, b, 0.14]); } } void off; void dark;
}

/** Ledge around the whole house: y0..y1 above the ground floor, p = projection. */
function ledge(m, C, y0, y1, p, sides = [0, 1, 2, 3]) { for (const s of sides) { toFace(m, C, s); const len = s < 2 ? C.W : HD * 2, q = s < 2 ? p : 0; m.box(-q, y0, 0, len + q, y1, p, { skip: s < 2 ? 'k' : 'klr', grain: 'x' }); m.pop(); } }

/** Windows on the gables. f = storey; lit or dark by the same hash as the far view (both gables are face 2 there). */
export function niches(m, C, len, f = 0) {
  for (const [k, x] of [len * 0.27, len * 0.73].entries()) { const hh = C.bake ? 0 : bh1(f * 11 + 10 + k, C.seed + 5), white = hh < 0.6, r = tileRank(2, k); pane(m, x - 0.45, 0.9, x + 0.45, 2.25, 0.02, code(FRAME.WING, white ? TINT.WHITE : hh < 0.8 ? TINT.BROWN : TINT.CREAM), C.bake ? r : Math.max(0.004, fract(r * 5.17 + bh1(f * 17 + 14, C.seed)))); plain(m, C, L.PLAIN, C.trim); const J = { skip: C.D ? 'kbt' : 'kbtlr' }; m.box(x - 0.57, 0.9, 0, x - 0.45, 2.25, 0.05, J); m.box(x + 0.45, 0.9, 0, x + 0.57, 2.25, 0.05, J); m.box(x - 0.57, 2.25, 0, x + 0.57, 2.37, 0.06, { skip: 'k' }); m.box(x - 0.6, 0.8, 0, x + 0.6, 0.9, 0.1, { skip: 'k' }); }
}

/** Everything that belongs to the house as a whole: gables, plinth, ledges, cornice, roof, plates. */
export function* trimAll(m, C) {
  const { fam, v, n, D, W, b } = C, top = STO * n, base = fam === 'stalin' ? 2 : 1; m.group = 0; m.flags = 0; m.aux = 0; m.ao = 1;
  for (const s of [2, 3]) { // gables
    toFace(m, C, s); const len = HD * 2; if (fam === 'center' || fam === 'stalin' || (fam === 'center2' && v !== 1)) { plain(m, C, L.PLASTER, C.stone, PAT.RUST); Q(m, 0, -0.7, len, base * STO, 0); paint(m, C); Q(m, 0, base * STO, len, top, 0); } else { paint(m, C); Q(m, 0, -0.7, len, top, 0); }
    if (fam === 'panel') { const c2 = mixc(C.accent, '#f0ece0', 0.6), R = (x0, y0, x1, y1, col) => { plain(m, C, L.PLAIN, col, PAT.TILE); Q(m, x0, y0, x1, y1, 0.02); }; if (v === 0) { for (let i = 0; i < n; i++) R(i % 2 ? 3 : 0, i * 3, i % 2 ? len : 8, i * 3 + 1.5, i % 3 ? C.accent : c2); } else if (v === 1) { R(4, 0, 7, top, C.accent); R(3, top * 0.55, 8, top * 0.55 + 6, c2); } else if (v === 2) { for (let i = 0; i < n; i++) R(((i * 5) % 9), i * 3, ((i * 5) % 9) + 2, i * 3 + 3, i % 2 ? c2 : C.accent); } else { R(0, top - 6, len, top - 3, C.accent); R(0, top - 9, len, top - 7.5, c2); } }
    else if (fam === 'khru' && D && s === 3) { plain(m, C, L.PLAIN, '#a9b0b2'); m.box(5.2, 0.4, 0, 5.3, top, 0.12, { skip: 'k' }); }
    if (/^center|stalin/.test(fam)) for (let f = 0; f < n; f++) { m.push().move(0, f * STO, 0); niches(m, C, HD * 2, f); m.pop(); }
    m.pop();
  }
  for (const s of [0, 1]) { // plinth, pipes
    toFace(m, C, s); plain(m, C, L.PLAIN, C.plinth); const doors = []; for (let e = 0; e < C.E; e++) { const off = (s ? C.E - 1 - e : e) * C.w; for (const o of openings(C, e, 0, s)) if (o.kind === 'door') doors.push([off + o.x0 - 0.08, off + o.x1 + 0.08]); } let x = -0.05; for (const [a, z] of [...doors.sort((p, q) => p[0] - q[0]), [W + 0.05, 0]]) { if (a > x + 0.02) m.box(x, -0.7, 0, a, 0.3, 0.06, { skip: 'kb' }); x = z; }
    if (D && fam !== 'panel') { plain(m, C, L.PLAIN, fam === 'khru' ? '#9aa1a3' : '#6f6a62'); for (let e = 0; e <= C.E; e++) { const X = Math.min(W - 0.25, Math.max(0.14, e * C.w - (e === C.E ? 0.25 : -0.52))); m.box(X, 0.1, 0.1, X + 0.1, top - 0.05, 0.22, { skip: 'b' }); if (D > 1) m.box(X, -0.12, 0.1, X + 0.1, 0.12, 0.36, { skip: 'k' }); } }
    if (D && fam === 'khru' && s === 1) { plain(m, C, L.PLAIN, '#d9b23a'); m.box(0.3, 2.86, 0.1, W - 0.3, 2.92, 0.16, { skip: 'k' }); }
    m.pop();
  }
  for (const s of [2, 3]) { toFace(m, C, s); plain(m, C, L.PLAIN, C.plinth); m.box(0, -0.7, 0, HD * 2, 0.3, 0.05, { skip: 'kblr' }); m.pop(); } yield;
  plain(m, C, L.PLASTER, C.trim);
  if (fam === 'center') { ledge(m, C, STO - 0.16, STO + 0.08, 0.16); if (v === 2) { plain(m, C, L.WTILE, '#5f9a94'); ledge(m, C, top - 0.42, top - 0.2, 0.04, [0]); plain(m, C, L.PLASTER, C.trim); } else if (n > 3 && D) ledge(m, C, top - STO - 0.1, top - STO + 0.04, 0.1); }
  if (fam === 'center2') ledge(m, C, STO - 0.12, STO + 0.05, 0.1); if (fam === 'stalin') { ledge(m, C, STO * 2 - 0.2, STO * 2 + 0.12, 0.22); ledge(m, C, top - STO - 0.14, top - STO + 0.06, 0.14); }
  const co = { center: [[-0.12, 0.08, 0.16], [0.08, 0.26, 0.42], [0.26, 0.36, 0.56]], center2: [[-0.1, 0.08, 0.12], [0.08, 0.22, 0.36]], stalin: [[-0.16, 0.08, 0.2], [0.08, 0.3, 0.62], [0.3, 0.42, 0.78]] }[fam];
  if (co) { for (const [a, z, p] of D ? co : co.slice(1)) ledge(m, C, top + a, top + z, p); if (D > 1 || (D && fam === 'stalin')) for (const s of [0, 1]) { toFace(m, C, s); const p = co[1][2], step = fam === 'center2' ? 0.36 : 0.62, N = Math.round(W / step); plain(m, C, L.PLASTER, C.trim); for (let i = 0; i < N; i++) { const x = (i + 0.5) * W / N; m.box(x - 0.09, top - 0.16, 0.1, x + 0.09, top + 0.08, p - 0.06, { skip: 'kt' }); } m.pop(); yield; } }
  yield* roof(m, C, top, co ? co[co.length - 1] : null);
  if (D && C.signs && !C.bake) plates(m, C);
}

function* roof(m, C, top, co) {
  const { fam, v, D, W, S, n } = C, y0 = top + (co ? co[1] - 0.02 : 0), ov = co ? co[2] : 0;
  m.push().move(0, BASE, 0);
  if (S.roof === 'hip') {
    const h = fam === 'stalin' ? 1.7 : 2.3, a = W / 2 + ov, c = HD + ov, rx = Math.max(0, W / 2 - HD), sl = Math.hypot(c, h), P = (x, y, z) => m.P(x, y, z); plain(m, C, L.METAL, S.roofColor || '#5d6468', PAT.STAND);
    for (const s of [1, -1]) { m.polyW([P(-a * s, y0, c * s), P(a * s, y0, c * s), P(rx * s, y0 + h, 0), P(-rx * s, y0 + h, 0)], [[-a, 0], [a, 0], [rx, sl], [-rx, sl]]); m.polyW([P(a * s, y0, c * s), P(a * s, y0, -c * s), P(rx * s, y0 + h, 0)], [[-c, 0], [c, 0], [0, sl]]); }
    const N = Math.max(2, Math.round(W / 14)); if (D) for (let i = 0; i < N; i++) { const x = (i + 0.5) / N * 2 * rx - rx || 0; // dormers and chimneys
      if (fam !== 'stalin' || D > 1) { m.push().move(x, y0 + 0.62 * h / 2.3, c - 1.55); plain(m, C, L.PLASTER, C.trim); m.box(-0.62, -0.3, -1.4, 0.62, 0.72, 0, { skip: 'kbt' }); pane(m, -0.34, 0.0, 0.34, 0.58, 0.02, code(FRAME.WING, TINT.BROWN), 0.93); plain(m, C, L.METAL, shade(S.roofColor || '#5d6468', 0.9)); m.quad([-0.78, 0.66, 0.16], [0, 1.18, 0.16], [0, 1.18, -2.1], [-0.78, 0.66, -2.1]); m.quad([0, 1.18, 0.16], [0.78, 0.66, 0.16], [0.78, 0.66, -2.1], [0, 1.18, -2.1]); plain(m, C, L.PLASTER, C.trim); m.polyW([m.P(-0.62, 0.72, 0), m.P(0.62, 0.72, 0), m.P(0, 1.13, 0)], [[0, 0], [1, 0], [0.5, 0.5]]); m.pop(); }
      const cx = x + (i % 2 ? 2.1 : -2.3); plain(m, C, L.BRICK, '#a5604a'); m.box(cx - 0.4, y0 + 0.5, -1.7, cx + 0.4, y0 + h + 0.7, -1.1, { skip: 'b' }); plain(m, C, L.PLAIN, '#cfc8ba'); m.box(cx - 0.46, y0 + h + 0.7, -1.76, cx + 0.46, y0 + h + 0.8, -1.04, { skip: '' }); } yield;
    if (co && (fam === 'center' || fam === 'stalin')) { // attic over the middle of the street front
      const w = fam === 'stalin' ? Math.min(W * 0.5, 15) : Math.min(W * 0.36, 7), z = HD - 0.12; if (fam === 'stalin' || v !== 3) { plain(m, C, L.PLASTER, C.trim); m.box(-w / 2, y0, z - 0.25, w / 2, y0 + 0.95, z + 0.12, { skip: 'b' }); m.box(-w / 2 - 0.1, y0 + 0.95, z - 0.32, w / 2 + 0.1, y0 + 1.08, z + 0.22, {});
        if (fam === 'stalin') { plain(m, C, L.PLASTER, shade(C.trim, 0.97), PAT.BALU); const k = Math.round(w / 3); for (let i = 0; i < k; i++) { const x = -w / 2 + w * (i + 0.12) / k; m.quad([x, y0 + 0.12, z + 0.13], [x + w / k * 0.76, y0 + 0.12, z + 0.13], [x + w / k * 0.76, y0 + 0.86, z + 0.13], [x, y0 + 0.86, z + 0.13], [0, 0.02, w / k * 0.76, 0.98]); } plain(m, C, L.PLASTER, C.trim); if (D) for (let i = 0; i <= k; i++) { const x = -w / 2 + w * i / k; m.lathe(x, z - 0.06, [[0.12, y0 + 1.08], [0.2, y0 + 1.3], [0.24, y0 + 1.5], [0.1, y0 + 1.66], [0.02, y0 + 1.9]], D > 1 ? 7 : 4); } }
        else { const a = w / 2 + 0.12, y = y0 + 1.08, hh = v === 2 ? 1.3 : 1.05, N2 = v === 2 ? 8 : 2, pts = [[a, y]]; for (let i = 1; i < N2; i++) pts.push(v === 2 ? [Math.cos(Math.PI * i / N2) * a, y + Math.sin(Math.PI * i / N2) * hh] : [0, y + hh]); pts.push([-a, y]); m.prism(pts, z - 0.25, z + 0.16, {}); if (D) { plain(m, C, L.PLAIN, '#6d7f86'); m.push().move(0, y + hh * 0.38, z + 0.17); const c6 = []; for (let i = 0; i < 8; i++) c6.push([Math.cos(i * Math.PI / 4) * 0.27, Math.sin(i * Math.PI / 4) * 0.27]); m.prism(c6, 0, 0.03, { noBack: true }); m.pop(); } } } }
  } else {
    plain(m, C, L.GRAVEL, '#7b7d7e'); const z = HD - 0.2, a = W / 2 - 0.2, y = y0 + 0.02; m.quad([-a, y, z], [a, y, z], [a, y, -z], [-a, y, -z], [-a, -z, a, z]); const ph = 0.5; for (const s of [0, 1, 2, 3]) { m.pop(); toFace(m, C, s); const len = s < 2 ? W : HD * 2; paint(m, C, 0.94, 0); m.box(0, top, -0.2, len, top + ph, 0.0, { skip: s < 2 ? 'b' : 'blr' }); plain(m, C, L.METAL, '#8d9294'); m.box(s < 2 ? -0.05 : 0.2, top + ph, -0.25, s < 2 ? len + 0.05 : len - 0.2, top + ph + 0.05, 0.05, { skip: 'b' }); m.pop(); m.push().move(0, BASE, 0); }
    for (let e = 0; e < C.E; e++) { const x = -W / 2 + C.w * (e + 0.5) + C.T.xs; paint(m, C, 0.9, 0); const tall = fam === 'panel' ? 2.5 : 1.5, hw = fam === 'panel' ? 1.7 : 0.9; m.box(x - hw, y, -1.6, x + hw, y + tall, 1.5, { skip: 'b' }); plain(m, C, L.METAL, '#7d8284'); m.box(x - hw - 0.12, y + tall, -1.72, x + hw + 0.12, y + tall + 0.09, 1.62, { skip: 'b' }); if (D) { plain(m, C, L.PLAIN, '#5a5f60'); m.box(x - 0.4, y + 0.05, 1.5, x + 0.4, y + Math.min(1.35, tall - 0.1), 1.54, { skip: 'kb' }); plain(m, C, L.PLASTER, '#a7a59d'); for (const q of [-3.6, 3.4]) { m.box(x + q - 0.4, y, -2.6, x + q + 0.4, y + 0.9, -1.9, { skip: 'b' }); m.box(x + q - 0.5, y + 1.0, -2.7, x + q + 0.5, y + 1.08, -1.8, {}); } if (D > 1) { plain(m, C, L.PLAIN, '#6a6e70'); const q = x + 2.2; m.box(q - 0.015, y, -0.02, q + 0.015, y + 2.6, 0.02, { skip: 'b' }); for (const k of [1.7, 2.0, 2.3, 2.55]) m.box(q - 0.45 + k * 0.08, y + k, -0.01, q + 0.45 - k * 0.08, y + k + 0.02, 0.01); } } }
  } void n; m.pop(); yield;
}

/** Street name and house number on both corners of the street side and on the right gable. */
function plates(m, C) {
  const { b, signs } = C, street = String(b.address || '').replace(/,\s*[^,]*$/, ''), r = signs.once('p' + b.id, 248, 60, (q) => plate(signs, q, street, b.number)); m.group = 0; m.flags = 0;
  for (const [s, x] of [[0, 0.75], [0, C.W - 2.15], [1, 0.75], [3, 0.8]]) { toFace(m, C, s); m.mat(L.PLAIN, '#e9ecef'); m.aux = 0; const y = STO - 0.62; m.box(x - 0.02, y - 0.02, 0.05, x + 1.42, y + 0.35, 0.1, { skip: 'k' }); m.aux = 0; signs.quad(m, r, x, y, x + 1.4, y + 0.33, 0.105); m.pop(); }
}
function plate(signs, r, street, no) {
  const g = signs.g; g.save(); g.fillStyle = '#1f4f8f'; g.fillRect(r.x - 2, r.y - 2, r.w + 4, r.h + 4); g.strokeStyle = '#fff'; g.lineWidth = 2; g.strokeRect(r.x + 3, r.y + 3, r.w - 6, r.h - 6); g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.textAlign = 'center';
  let s = 38; const n = String(no ?? ''); g.font = `bold ${s}px "Trebuchet MS","Segoe UI",sans-serif`; while (g.measureText(n).width > 62 && s > 14) { s -= 2; g.font = `bold ${s}px "Trebuchet MS","Segoe UI",sans-serif`; } g.fillText(n, r.x + r.w - 38, r.y + r.h / 2 + 1); g.fillRect(r.x + r.w - 76, r.y + 9, 1.5, r.h - 18);
  const words = street.split(' '), lines = street.length > 15 && words.length > 1 ? [words.slice(0, Math.ceil(words.length / 2)).join(' '), words.slice(Math.ceil(words.length / 2)).join(' ')] : [street]; s = 24; const fit = () => { g.font = `600 ${s}px "Trebuchet MS","Segoe UI",sans-serif`; return Math.max(...lines.map((t) => g.measureText(t).width)) <= r.w - 90; }; while (!fit() && s > 9) s -= 1; lines.forEach((t, i) => g.fillText(t, r.x + (r.w - 76) / 2 + 2, r.y + r.h * (lines.length > 1 ? 0.3 + 0.4 * i : 0.52))); g.restore(); if (signs.uploaded()) signs.dirty.push(r); else signs.texture.needsUpdate = true;
}

/** Whole house in world coordinates, in portions. */
export function* buildBlock(m, C) {
  const { b } = C, c = Math.cos(b.rotY || 0), s = Math.sin(b.rotY || 0); m.push(); m.o = [b.x, b.y || 0, b.z]; m.x = [c, 0, -s]; m.y = [0, 1, 0]; m.z = [s, 0, c]; m.flags = 0; m.group = 0; m.ao = 1;
  if (!C.D) { // middle distance: one wall per height zone
    C.flat = true; const base = C.fam === 'stalin' ? 2 : C.fam === 'center' || (C.fam === 'center2' && C.v !== 1) ? 1 : 0; for (const q of [0, 1]) { toFace(m, C, q); if (base) { plain(m, C, L.PLASTER, C.stone, PAT.RUST); Q(m, 0, -0.7, C.W, base * STO, 0); } paint(m, C); Q(m, 0, base ? base * STO : -0.7, C.W, STO * C.n, 0); m.pop(); }
  }
  for (const side of [0, 1]) for (let e = 0; e < C.E; e++) for (let f = 0; f < C.n; f++) { toFace(m, C, side); m.move(0, f * STO, 0); storey(m, C, side, e, f, (side ? C.E - 1 - e : e) * C.w); m.pop(); yield; }
  yield* trimAll(m, C); m.pop();
}
