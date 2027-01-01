/** Interior shell: inner wall faces, floors, ceilings, partition walls, stairs, rails, inner doors, cut caps. */
import { L } from './textures.js';
import { F } from './mesher.js';
import { skin, reveal, spandrel, gaps, shade, mixc, pane, ATTIC } from './facade.js';
import { enter } from './plan.js';

const CAP = '#6e5542', FLOOR = { wood: L.PLANKS, parquet: L.PARQUET, tile: L.CERAMIC, checker: L.CHECKER, carpet: L.CARPET, stone: L.FLAG };
const subRect = (r, h) => { if (h[0] >= r[2] || h[2] <= r[0] || h[1] >= r[3] || h[3] <= r[1]) return [r]; const o = [], z0 = Math.max(r[1], h[1]), z1 = Math.min(r[3], h[3]); if (h[1] > r[1]) o.push([r[0], r[1], r[2], h[1]]); if (h[3] < r[3]) o.push([r[0], h[3], r[2], r[3]]); if (h[0] > r[0]) o.push([r[0], z0, h[0], z1]); if (h[2] < r[2]) o.push([h[2], z0, r[2], z1]); return o; };
const cutAll = (rects, holes) => { for (const h of holes || []) rects = rects.flatMap((r) => subRect(r, h)); return rects.filter((r) => r[2] - r[0] > 1e-3 && r[3] - r[1] > 1e-3); };

function room(m, rm) { m.flags = F.ROOM; m.aux = rm ? rm.i : ATTIC; }
const rustic = (S) => !S.modern;

const OWN = { paint: 'PAINT', plaster: 'PLASTER', wallpaper: 'WALLPAPER', wainscot: 'PAINT', tile: 'WTILE', brick: 'BRICK', wood: 'WOOD' };
/** Look of one room's walls. */
function finish(rm, S) {
  const t = rm?.type, c = rm?.wallColor || '#efe6d4', bed = t === 'bedroom_main' || t === 'bedroom_2' || t === 'guest_room';
  const own = rm?.wallMat; // chosen by the owner of the home
  if (own && OWN[own]) return { lay: L[OWN[own]], c, low: own === 'wainscot' ? { lay: L.WAINSCOT, c: rustic(S) ? mixc(S.trim, '#b98452', 0.55) : mixc(c, '#ffffff', 0.6), h: 0.95, cap: rustic(S) ? S.trim : '#f3efe6' } : null };
  if (rm?.name === 'Подъезд') return { lay: L.PLASTER, c: '#e4e0d2', low: { lay: L.PAINT, c: '#7d9a8c', h: 1.5, cap: '#5f7a6c' } }; // painted lower half of every staircase of the city
  if (t === 'bath') return { lay: L.PAINT, c, low: { lay: L.WTILE, c: mixc(c, '#ffffff', 0.45), h: 1.45, cap: mixc(c, '#5b8fa0', 0.4) } };
  if (t === 'kitchen') return { lay: L.PAINT, c, low: null };
  if (['workshop', 'barn', 'storage'].includes(t)) return { lay: L.PLASTER, c, low: null };
  if (bed) return { lay: L.WALLPAPER, c, low: null };
  if (['hall', 'corridor', 'dining', 'library', 'study', 'office', 'lobby', 'cafe_hall'].includes(t)) return { lay: t === 'dining' || t === 'study' ? L.WALLPAPER : L.PAINT, c, low: { lay: L.WAINSCOT, c: rustic(S) ? mixc(S.trim, '#b98452', 0.55) : mixc(c, '#ffffff', 0.6), h: 0.95, cap: rustic(S) ? S.trim : '#f3efe6' } };
  return { lay: rustic(S) ? L.PLASTER : L.PAINT, c, low: null };
}

/** One face of a wall in the current frame; side=1 looks to +z. */
function face(m, W, x0, x1, z, side, rm, S, fy, top) {
  const f = finish(rm, S), holes = W.openings, p = side; room(m, rm); const base = f.low ? fy + f.low.h : fy;
  m.mat(f.lay, f.c); skin(m, W, { x0, x1, y0: base, y1: top, z, holes, side, aoLo: f.low ? 1 : 0.82, aoHi: 0.86 });
  if (f.low) { m.mat(f.low.lay, f.low.c); skin(m, W, { x0, x1, y0: fy, y1: base, z, holes, side, aoLo: 0.8 }); }
  const strip = (y0, y1, d, c, lay = L.PLAIN) => { m.mat(lay, c, 0.02); for (const [a, b] of gaps(W, x0, x1, y0, y1, 0.09)) side > 0 ? m.box(a, y0, z, b, y1, z + d, { skip: 'klrb' }) : m.box(a, y0, z - d, b, y1, z, { skip: 'flrb' }); };
  const skc = rustic(S) ? shade(mixc(S.trim, '#8a5a35', 0.45), 1.05) : '#f2eee6'; strip(fy, fy + 0.12, 0.022, skc, rustic(S) ? L.WOOD : L.PLAIN); if (f.low) strip(base - 0.02, base + 0.045, 0.035, f.low.cap);
  if (rustic(S) && rm?.type !== 'bath') strip(top - 0.16, top, 0.05, S.beam, L.WOOD); else strip(top - 0.07, top, 0.04, '#f6f2ea');
  void p;
}

/** Casing around an opening on one face. */
function casing(m, o, z, side, c, lay, fy) {
  const w = 0.085, d = 0.03, y0 = o.kind === 'window' ? o.y0 : fy, a = side > 0 ? [z - 0.004, z + d] : [z - d, z + 0.004], sk = side > 0 ? 'k' : 'f', top = o.rise ? o.y1 - o.rise : o.y1; m.mat(lay, c, 0.04);
  m.box(o.x0 - w, y0, a[0], o.x0, top, a[1], { skip: sk }); m.box(o.x1, y0, a[0], o.x1 + w, top, a[1], { skip: sk });
  if (!o.rise) m.box(o.x0 - w - 0.02, o.y1, a[0], o.x1 + w + 0.02, o.y1 + 0.1, a[1] + (side > 0 ? 0.008 : 0), { skip: sk });
  else { const n = 8, R = (i, r) => { const t = Math.PI * (1 - i / n), k = o.rise + r; return [(o.x0 + o.x1) / 2 + Math.cos(t) * ((o.x1 - o.x0) / 2 + r), top + Math.sin(t) * k]; }; for (let i = 0; i < n; i++) m.prism([R(i, 0), R(i + 1, 0), R(i + 1, w), R(i, w)], a[0], a[1], side > 0 ? { noBack: true } : { noFront: true }); }
  if (o.kind === 'window') { m.box(o.x0 - w - 0.04, o.y0 - 0.045, side > 0 ? z - 0.004 : z - 0.1, o.x1 + w + 0.04, o.y0, side > 0 ? z + 0.1 : z + 0.004, { skip: sk }); }
}

/** Door leaf with panels and handles, written closed; the shader turns it about its hinge. */
export function doorLeaf(m, g, d, x0, x1, y0, y1, z, col, style, idx, roomI, iron = '#3a3230') {
  const f0 = m.flags, a0 = m.aux, w = x1 - x0, h = y1 - y0, t = 0.025, dk = shade(col, 0.8), lt = shade(col, 1.12), hs = d.hs; m.flags = F.DOOR; m.aux = idx; void a0;
  const slab = (a, b, c, e, tt, sk = '') => m.box(a, c, z - tt, b, e, z + tt, { skip: sk, grain: 'y' });
  if (style === 'plank') {
    const n = Math.max(3, Math.round(w / 0.17)); for (let i = 0; i < n; i++) { m.mat(L.WOOD, col, 0.12); slab(x0 + w * i / n + 0.003, x0 + w * (i + 1) / n - 0.003, y0, y1, t, ''); }
    m.mat(L.WOOD, dk, 0.05); for (const s of [1, -1]) for (const k of [0.14, 0.84]) { const y = y0 + h * k; s > 0 ? m.box(x0 + 0.03, y - 0.05, z + t, x1 - 0.03, y + 0.05, z + t + 0.018, { skip: 'k' }) : m.box(x0 + 0.03, y - 0.05, z - t - 0.018, x1 - 0.03, y + 0.05, z - t, { skip: 'f' }); }
    m.mat(L.PLAIN, iron); for (const k of [0.14, 0.84]) { const y = y0 + h * k, e = hs < 0 ? x0 + w * 0.72 : x1 - w * 0.72; m.box(Math.min(e, hs < 0 ? x0 : x1), y - 0.022, z + t + 0.016, Math.max(e, hs < 0 ? x0 : x1), y + 0.022, z + t + 0.026, { skip: 'k' }); }
  } else {
    const glass = style === 'glass', st = 0.11, ry = glass ? [y0 + 0.24, y1 - st] : [y0 + 0.2, y0 + h * 0.46, y0 + h * 0.46 + 0.13, y1 - st]; m.mat(L.WOOD, col, 0.05);
    slab(x0, x0 + st, y0, y1, t); slab(x1 - st, x1, y0, y1, t); slab(x0 + st, x1 - st, y0, ry[0], t, 'lr'); slab(x0 + st, x1 - st, y1 - st, y1, t, 'lr'); if (!glass) slab(x0 + st, x1 - st, ry[1], ry[2], t, 'lr');
    if (glass) { pane(m, g, x0 + st, ry[0], x1 - st, ry[1], z, roomI, undefined, idx); m.flags = F.DOOR; m.aux = idx; m.mat(L.WOOD, col); m.box((x0 + x1) / 2 - 0.016, ry[0], z - 0.018, (x0 + x1) / 2 + 0.016, ry[1], z + 0.018, { skip: 'tb' }); for (let i = 1; i < 4; i++) { const y = ry[0] + (ry[1] - ry[0]) * i / 4; m.box(x0 + st, y - 0.014, z - 0.016, x1 - st, y + 0.014, z + 0.016, { skip: 'lr' }); } }
    else for (const [a, b] of [[ry[0], ry[1]], [ry[2], ry[3]]]) { m.mat(L.WOOD, dk, 0.04); m.quad([x0 + st, a, z + 0.006], [x1 - st, a, z + 0.006], [x1 - st, b, z + 0.006], [x0 + st, b, z + 0.006], undefined, 0.8, 0.7, true); m.quad([x1 - st, a, z - 0.006], [x0 + st, a, z - 0.006], [x0 + st, b, z - 0.006], [x1 - st, b, z - 0.006], undefined, 0.8, 0.7, true); m.mat(L.WOOD, lt, 0.04); m.box(x0 + st + 0.05, a + 0.05, z - 0.02, x1 - st - 0.05, b - 0.05, z + 0.02, { grain: 'y' }); }
  }
  // handles on both sides at the free edge
  const hx = hs < 0 ? x1 - 0.075 : x0 + 0.075, hy = y0 + 1.0; m.mat(L.PLAIN, '#d8a850'); for (const s of [1, -1]) { m.tube([hx, hy, z + s * t], [hx, hy, z + s * (t + 0.05)], 0.014, 0.012, 5); m.tube([hx, hy, z + s * (t + 0.05)], [hx + hs * 0.1, hy, z + s * (t + 0.05)], 0.012, 0.01, 5, { caps: true }); }
  m.mat(L.PLAIN, CAP); m.flags = F.DOOR | F.CAP; m.quad([x0, y1, z + t], [x1, y1, z + t], [x1, y1, z - t], [x0, y1, z - t]); m.flags = f0; m.aux = a0;
}

/** Leaves of a door placed in the wall frame where the opening is [x0,x1]; flip = the door's own +x runs against the wall's x. */
export function doorUnit(m, g, D, o, z, flip, roomI, colour) {
  const sw = (D.swing || 1), cx = (o.x0 + o.x1) / 2, pad = 0.012, x0 = o.x0 + pad, x1 = o.x1 - pad; void sw; void colour;
  if (D.dbl) { doorLeaf(m, g, { hs: -1 }, x0, cx - 0.004, o.y0 + 0.012, o.y1 - 0.01, z, D.color, 'panel', D.i + (flip ? 1 : 0), roomI); doorLeaf(m, g, { hs: 1 }, cx + 0.004, x1, o.y0 + 0.012, o.y1 - 0.01, z, D.color, 'panel', D.i + (flip ? 0 : 1), roomI); }
  else doorLeaf(m, g, { hs: ((D.hinge || -1) < 0) !== flip ? -1 : 1 }, x0, x1, o.y0 + 0.012, o.y1 - 0.01, z, D.color, D.style, D.i, roomI);
}
/** Shader pose: pivot in building space and signed angle for open=1. */
export function doorPose(d) {
  const h = d.dbl ? (d.second ? 1 : -1) : (d.hinge || -1) < 0 ? -1 : 1, s = (d.swing || 1) < 0 ? -1 : 1, c = Math.cos(d.rotY), q = Math.sin(d.rotY); // open leaf direction = (-h cos100, swing sin100) in door space
  return { x: d.x + h * d.w / 2 * c, z: d.z - h * d.w / 2 * q, a: h * s * 100 * Math.PI / 180 };
}

export function* buildInterior(m, g, P) {
  const { b, S } = P, wood = rustic(S) ? mixc(S.trim, '#b07a48', 0.45) : '#f1ece2', lay = rustic(S) ? L.WOOD : L.PLAIN;
  // floors and ceilings
  for (const lv of b.levels) {
    const i = lv.level, y = lv.y, top = y + lv.h, up = b.levels[i + 1]; m.ao = 1;
    for (const rm0 of lv.rooms) {
      const rm = P.rooms.get(rm0.id), rects = cutAll(rm.rects, lv.holes); room(m, rm); m.group = P.gSlab[i]; m.mat(FLOOR[rm.floorMat] ?? L.PLANKS, rm.floorColor || '#b98a5a');
      const alongX = (rm.rects[0][2] - rm.rects[0][0]) >= (rm.rects[0][3] - rm.rects[0][1]);
      for (const [x0, z0, x1, z1] of rects) { const uv = alongX ? [x0, -z1, x1, -z0] : [x0, -z1, x1, -z0]; m.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], alongX ? uv : [uv[0], uv[1], uv[2], uv[3]], 1, 1, !alongX); }
      m.group = P.gSlab[i + 1]; m.mat(rustic(S) ? L.PLANKS : L.PAINT, rustic(S) ? mixc('#e8d5b2', S.trim, 0.18) : '#f7f4ec');
      for (const [x0, z0, x1, z1] of cutAll(rm.rects, up?.holes)) m.quad([x0, top, z0], [x1, top, z0], [x1, top, z1], [x0, top, z1], [x0, z0, x1, z1], 0.8, 0.8);
      if (rustic(S)) { m.mat(L.WOOD, S.beam, 0.06); for (const [x0, z0, x1, z1] of cutAll(rm.rects, up?.holes)) { const w = x1 - x0, d = z1 - z0; if (w < 0.8 || d < 0.8) continue; const ax = w < d, n = Math.max(1, Math.round((ax ? d : w) / 1.5)); for (let k = 0; k < n; k++) { const t = (k + 0.5) / n; ax ? m.box(x0, top - 0.14, z0 + d * t - 0.07, x1, top, z0 + d * t + 0.07, { skip: 'tlr' }) : m.box(x0 + w * t - 0.07, top - 0.14, z0, x0 + w * t + 0.07, top, z1, { skip: 'tkf' }); } } }
    }
    m.flags = 0;
    if (i && lv.holes?.length) { // stairwell edge
      m.group = P.gSlab[i]; m.mat(lay, wood, 0.03); const inH = (x, z) => lv.holes.some((h) => x > h[0] && x < h[2] && z > h[1] && z < h[3]);
      for (const h of lv.holes) for (const [ax, az, bx, bz, nx, nz] of [[h[0], h[1], h[2], h[1], 0, 1], [h[2], h[3], h[0], h[3], 0, -1], [h[0], h[3], h[0], h[1], 1, 0], [h[2], h[1], h[2], h[3], -1, 0]]) {
        const n = 12; let s = -1; for (let k = 0; k <= n; k++) { const t = (k + 0.5) / n, open = k < n && inH(ax + (bx - ax) * t - nx * 0.05, az + (bz - az) * t - nz * 0.05); if (k < n && !open && s < 0) s = k; if ((k === n || open) && s >= 0) { const p = (q) => [ax + (bx - ax) * q / n, az + (bz - az) * q / n], A = p(s), B = p(k); m.quad([A[0], y - 0.2, A[1]], [B[0], y - 0.2, B[1]], [B[0], y, B[1]], [A[0], y, A[1]]); s = -1; } }
      }
    }
    yield;
  }
  // inner side of outer walls
  for (const W of P.facades) {
    enter(m, W); const top = W.fy + b.levels[W.level].h, zi = -W.th; m.ao = 1;
    for (const s of W.segs) face(m, W, s.x0, s.x1, zi, -1, P.rooms.get(s.room), S, W.fy, top);
    for (const o of W.openings) {
      const rm = P.rooms.get(o.room); room(m, rm); m.mat(lay, wood, 0.03); reveal(m, o, -0.13, zi, 0.85); if (o.rise) { const f = finish(rm, S); m.push(); m.move(0, 0, 0); m.mat(f.lay, f.c); spanBack(m, o, zi); m.pop(); } casing(m, o, zi, -1, wood, lay, W.fy);
    }
    m.flags = 0; m.mat(L.PLASTER, '#a08a70'); // mitred ends + top caps
    const yb = W.fy - 0.2, yt = W.y1 - 0.01, a = W.s0 * W.th, c = W.len - W.s1 * W.th;
    m.quad([a, yb, zi], [0, yb, 0], [0, yt, 0], [a, yt, zi]); m.quad([W.len, yb, 0], [c, yb, zi], [c, yt, zi], [W.len, yt, 0]); m.mat(L.PLAIN, CAP); { const f = W.level === 0 && S.base !== 'none' ? 0.06 : S.wall === 'logs' ? 0.09 : 0; caps(m, W, [[W.s0 > 0 ? -f : 0, f], [W.len + (W.s1 > 0 ? f : 0), f], [c, zi], [a, zi]], yt, W.fy); }
    m.pop(); yield;
  }
  // partitions
  for (const W of P.inner) {
    enter(m, W); const h = W.th / 2, top = W.fy + b.levels[W.level].h, A = P.rooms.get(W.front), B = P.rooms.get(W.back); m.ao = 1;
    face(m, W, 0, W.len, h, 1, A, S, W.fy, top); face(m, W, 0, W.len, -h, -1, B, S, W.fy, top);
    for (const o of W.openings) {
      room(m, A); m.mat(lay, wood, 0.03); reveal(m, o, h, -h, 0.88); if (o.rise) { const f = finish(A, S), f2 = finish(B, S); m.mat(f.lay, f.c); spandrel(m, o, h, -h); m.mat(f2.lay, f2.c); spanBack(m, o, -h); } casing(m, o, h, 1, wood, lay, W.fy); room(m, B); casing(m, o, -h, -1, wood, lay, W.fy);
      if (o.door) { const D = P.doors.get(o.door); if (D) doorUnit(m, g, D, o, 0, Math.cos(D.rotY) * W.dx - Math.sin(D.rotY) * W.dz < 0, A ? A.i : ATTIC); }
    }
    m.flags = 0; m.mat(L.PLAIN, CAP); const yt = W.y1 - 0.01; m.quad([0, W.fy, -h], [0, W.fy, h], [0, yt, h], [0, yt, -h]); m.quad([W.len, W.fy, h], [W.len, W.fy, -h], [W.len, yt, -h], [W.len, yt, h]); caps(m, W, [[0, h], [W.len, h], [W.len, -h], [0, -h]], yt, W.fy);
    m.pop(); yield;
  }
  for (const s of b.stairs || []) { stairs(m, s, P, wood); yield; }
}
function spanBack(m, o, z) { const n = 8, w = o.x1 - o.x0, y = (x) => { const k = (x - (o.x0 + o.x1) / 2) / (w / 2); return o.y1 - o.rise + o.rise * Math.sqrt(Math.max(0, 1 - k * k)); }; for (let i = 0; i < n; i++) { const a = o.x0 + w * i / n, b = a + w / n; m.quad([b, y(b), z], [a, y(a), z], [a, o.y1, z], [b, o.y1, z], [b, y(b), a, o.y1]); } }

/** Horizontal lids: a CAP lid that sinks with the cut, broken at doorways, and a fixed lintel lid above them. poly = [front-left, front-right, back-right, back-left] (x,z). */
function caps(m, W, q, y, fy) {
  const low = W.openings.filter((o) => o.y0 < fy + 0.36), lim = (x, front) => { const [a, b] = front ? [q[0][0], q[1][0]] : [q[3][0], q[2][0]]; return Math.max(a, Math.min(b, x)); }, lid = (x0, x1, f) => { m.flags = f; m.quad([lim(x0, 1), y - (f ? 0 : 0.004), q[0][1]], [lim(x1, 1), y - (f ? 0 : 0.004), q[1][1]], [lim(x1, 0), y - (f ? 0 : 0.004), q[2][1]], [lim(x0, 0), y - (f ? 0 : 0.004), q[3][1]]); };
  let x = -1e3; for (const o of [...low].sort((a, b) => a.x0 - b.x0)) { lid(x, o.x0, F.CAP); lid(o.x0, o.x1, 0); x = o.x1; } lid(x, 1e3, F.CAP); m.flags = 0;
}

function stairs(m, s, P, wood) {
  const { S, b } = P, g = P.gStairs ??= P.groups.add({ type: 'static', level: 0 }), y0 = b.levels[s.from].y, total = b.levels[s.to].y - y0, tread = mixc(wood, '#8a5a35', 0.5), side = rustic(S) ? mixc(wood, '#c89a68', 0.35) : '#f2eee6'; m.flags = 0; m.group = g; m.ao = 1;
  for (const p of s.parts) {
    m.push().move(p.x, 0, p.z).rot('y', p.rotY || 0); const { hw, hd } = p;
    if (p.kind === 'landing') { m.mat(L.PLANKS, tread, 0.02); m.box(-hw, p.y - 0.05, -hd, hw, p.y, hd, { grain: 'x' }); m.mat(L.WAINSCOT, side); m.box(-hw + 0.02, y0, -hd + 0.02, hw - 0.02, p.y - 0.05, hd - 0.02, { skip: 'tb', lo: 0.75 }); m.pop(); continue; }
    const n = Math.max(2, Math.round(s.steps * (p.y1 - p.y) / total)), dz = 2 * hd / n, dy = (p.y1 - p.y) / n;
    for (let i = 0; i < n; i++) {
      const z = -hd + i * dz, y = p.y + (i + 1) * dy; m.mat(L.WOOD, tread, 0.05); m.box(-hw + 0.02, y - 0.045, z - 0.025, hw - 0.02, y, z + dz + 0.002, { grain: 'x', skip: 'k' + (i === n - 1 ? '' : '') }); m.quad([hw - 0.02, y - 0.045, z - 0.025], [-hw + 0.02, y - 0.045, z - 0.025], [-hw + 0.02, y, z - 0.025], [hw - 0.02, y, z - 0.025], undefined, 1, 1);
      m.mat(L.PLAIN, rustic(S) ? shade(side, 0.95) : '#ffffff'); m.quad([hw - 0.02, y - dy, z], [-hw + 0.02, y - dy, z], [-hw + 0.02, y - 0.04, z], [hw - 0.02, y - 0.04, z], undefined, 0.8, 0.7);
    }
    // panelled sides down to the floor + cut stringer following the pitch
    for (const q of [-1, 1]) {
      const x = q * (hw - 0.03), x2 = q * (hw - 0.001), st = (z) => p.y + (z + hd) / (2 * hd) * (p.y1 - p.y), Q = (a, b, c, d) => q > 0 ? m.quad(d, c, b, a) : m.quad(a, b, c, d); m.mat(L.WAINSCOT, side); const zs = [-hd, hd]; Q([x, y0, zs[0]], [x, y0, zs[1]], [x, st(zs[1]) + 0.06, zs[1]], [x, Math.max(y0, st(zs[0]) + 0.06), zs[0]]);
      m.mat(L.WOOD, wood, 0.03); const lo = 0.2, hi = 0.075; Q([x2, Math.max(y0, st(-hd) - lo), -hd], [x2, st(hd) - lo, hd], [x2, st(hd) + hi, hd], [x2, st(-hd) + hi, -hd]); Q([x - q * 0.02, st(-hd) + hi, -hd], [x2, st(-hd) + hi, -hd], [x2, st(hd) + hi, hd], [x - q * 0.02, st(hd) + hi, hd]); Q([x2, Math.max(y0, st(-hd) - lo), -hd], [x, Math.max(y0, st(-hd) - lo), -hd], [x, st(hd) - lo, hd], [x2, st(hd) - lo, hd]); const e = 1e-3; void e;
    }
    m.mat(L.WAINSCOT, side); if (p.y1 - y0 > 0.3) m.quad([-hw + 0.03, y0, hd], [hw - 0.03, y0, hd], [hw - 0.03, p.y1 - 0.045, hd], [-hw + 0.03, p.y1 - 0.045, hd], undefined, 0.8, 1); if (p.y - y0 > 0.1) m.quad([hw - 0.03, y0, -hd], [-hw + 0.03, y0, -hd], [-hw + 0.03, p.y, -hd], [hw - 0.03, p.y, -hd], undefined, 0.8, 1);
    m.pop();
  }
  for (const r of s.rails || []) { m.group = Math.min(r.ay, r.by) > b.levels[s.to].y - 0.05 ? P.gSlab[s.to] : g; railing(m, [r.ax, r.ay, r.az], [r.bx, r.by, r.bz], 0.92, S.modern ? 'modern' : 'turned', wood, S); }
}

/** Handrail with newels and balusters between two floor points. style: turned | wood | iron | glass | modern | rustic */
export function railing(m, a, b, h, style, color, S, o = {}) {
  const dx = b[0] - a[0], dz = b[2] - a[2], len = Math.hypot(dx, dz); if (len < 0.05) return; const y = (t) => a[1] + (b[1] - a[1]) * t, at = (t, k) => [a[0] + dx * t, y(t) + k, a[2] + dz * t], iron = style === 'iron', metal = iron || style === 'modern' || style === 'glass', mat = () => m.mat(metal ? L.PLAIN : L.WOOD, metal ? (iron ? '#2e2b2b' : '#5b6168') : color, 0.05);
  const post = (t) => { mat(); const p = at(t, 0), r = metal ? 0.022 : 0.048, d0 = o.drop ?? (Math.abs(b[1] - a[1]) > 0.1 ? 0.12 : 0); m.push().move(p[0], p[1], p[2]); if (!metal) m.rot('y', Math.atan2(dx, dz)); m.box(-r, -d0, -r, r, h + (metal ? 0 : 0.05), r, { skip: 'b', grain: 'y' }); if (!metal) { m.box(-r - 0.014, h + 0.05, -r - 0.014, r + 0.014, h + 0.075, r + 0.014); m.lathe(0, 0, [[0.03, h + 0.075], [0.042, h + 0.11], [0.03, h + 0.145], [0.004, h + 0.16]], 6); } m.pop(); };
  const nP = Math.max(1, Math.round(len / (o.bay || 1.7))); for (let i = 0; i <= nP; i++) if (!(o.skip0 && i === 0) && !(o.skip1 && i === nP)) post(i / nP);
  mat(); const rail = (k, w, d) => m.beam(at(0, k), at(1, k), d, w, [-dz / len, 0, dx / len], { bevel: 0 }); rail(h - 0.02, metal ? 0.04 : 0.075, metal ? 0.03 : 0.055); if (style !== 'rustic') rail(0.1, metal ? 0.025 : 0.04, metal ? 0.02 : 0.04);
  if (style === 'glass') { m.mat(L.PLAIN, '#bcd6de'); const n = [-dz / len, dx / len]; void n; rail(h * 0.52, 0.012, h * 0.72); return; }
  if (style === 'rustic') { rail(h * 0.5, 0.05, 0.07); rail(0.16, 0.05, 0.07); return; }
  const n = Math.max(1, Math.round(len / (metal ? 0.13 : 0.15)));
  for (let i = 0; i < n; i++) { const t = (i + 0.5) / n; if (Math.abs(t * nP - Math.round(t * nP)) * len / nP < 0.055) continue; mat(); const p = at(t, 0.11); m.push().move(p[0], p[1], p[2]); if (metal) m.box(-0.008, 0, -0.008, 0.008, h - 0.14, 0.008, { skip: 'tb', grain: 'y' }); else if (style === 'wood') { m.rot('y', Math.atan2(dx, dz)); m.box(-0.012, 0, -0.045, 0.012, h - 0.15, 0.045, { skip: 'tb', grain: 'y' }); } else m.lathe(0, 0, [[0.016, 0], [0.026, 0.12], [0.014, 0.24], [0.028, 0.44], [0.014, h - 0.14]], 5); m.pop(); }
}
