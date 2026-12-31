/** Turns a Building record into wall frames, cut groups and shared style constants. */
import { rng } from '../lib/shared.js';
import { shade, mixc, ATTIC } from './facade.js';

export const STUB = 0.35;
const near = (a, b, e = 0.02) => Math.abs(a - b) < e;

export function styleOf(b) {
  const s = b.style, r = rng(b.id + '/style'), modern = s.family === 'modern' || s.wall === 'panel' || s.roof === 'flat', dark = shade(s.trimColor || '#5a3a22', 1);
  const wallC = s.wall === 'brick' ? mixc(s.wallColor || '#b0583f', '#a87460', 0.4) : s.wall === 'panel' ? mixc(s.wallColor || '#e8e4da', '#8d8a90', 0.18) : s.wallColor || '#efe2c6', roofC = s.roofMat === 'thatch' ? mixc(s.roofColor || '#b8924a', '#a08a62', 0.6) : s.roofColor || '#b8432f';
  const stone = r.pick(['#b3a48f', '#a99e90', '#b8a68a', '#a59a8c']);
  return {
    modern, family: s.family, wall: s.wall, base: s.wallBase, color: wallC, trim: dark, beam: s.wall === 'timber' ? dark : mixc(dark, '#6b4527', 0.35), sash: modern ? '#33363b' : lumin(dark) > 0.55 ? dark : mixc(dark, '#b98452', 0.32),
    shutter: s.shutterColor || '#5d7a52', shutters: !!s.shutters, stone, stoneLight: shade(stone, 1.18), stoneDark: shade(stone, 0.82), brick: s.wall === 'brick' ? wallC : '#b0583f', log: s.wall === 'logs' ? s.wallColor : '#a8703f', soffit: modern ? '#d8d2c6' : mixc(dark, '#9b6a3d', 0.55),
    window: s.windowStyle || 'cross', roofColor: roofC, roofMat: s.roofMat || 'tile', stoneSill: s.wall === 'stone' || s.wall === 'brick', stoneArch: s.wall === 'stone', boxColor: mixc(dark, '#8a5a33', 0.5), overhang: s.overhang ?? 0.45, pitch: s.roofPitch, r,
  };
}
export const lumin = (h) => { const n = parseInt(h.slice(1), 16); return ((n >> 16 & 255) * 0.3 + (n >> 8 & 255) * 0.59 + (n & 255) * 0.11) / 255; };

/** Cut groups. type: static | wall | inner | stack | slab | roof | att */
export class Groups {
  constructor() { this.list = [{ type: 'static', level: -1 }]; }
  add(g) { g.id = this.list.length; g.t = 0; g.lower = false; this.list.push(g); if (g.id > 126) { console.warn('buildings: too many groups'); return 0; } return g.id; }
}

export function makePlan(b) {
  const P = { b, S: styleOf(b), groups: new Groups(), rooms: new Map(), roomList: [], walls: [], facades: [], inner: [], doors: new Map(), doorList: [], levels: b.levels, r: rng(b.id) }, G = P.groups;
  for (const lv of b.levels) for (const rm of lv.rooms) { const o = { ...rm, level: lv.level, i: Math.min(P.roomList.length, ATTIC - 1) }; P.rooms.set(rm.id, o); P.roomList.push(o); }
  for (const l of b.lights || []) { const rm = P.rooms.get(l.room); if (rm && !rm.light) rm.light = l; }
  for (const d of b.doors || []) { const dbl = d.style === 'double', o = { ...d, i: P.doorList.length, open: 0, dbl }; P.doors.set(d.id, o); P.doorList.push(o); if (dbl) P.doorList.push({ ...o, i: o.i + 1, second: true }); }
  P.gRoof = G.add({ type: 'roof', level: 9, y0: 5.5, y1: 12 });
  P.gSlab = b.levels.map((lv, i) => (i ? G.add({ type: 'slab', level: i, y0: lv.y - 0.3, y1: lv.y + 1.2 }) : 0)); P.gSlab.push(P.gRoof);
  for (const lv of b.levels) {
    const L = lv.level, y0 = L === 0 ? -0.2 : lv.y, y1 = L + 1 < b.levels.length ? b.levels[L + 1].y : lv.y + lv.h, ext = [];
    for (const w of lv.walls) {
      let { ax, az, bx, bz } = w; const len = Math.hypot(bx - ax, bz - az), ops = (w.openings || []).map((o) => ({ ...o })); let dx = (bx - ax) / len, dz = (bz - az) / len, rev = false;
      if (w.ext) {
        let n = w.nx !== undefined ? [w.nx, w.nz] : outward(lv.outline, (ax + bx) / 2, (az + bz) / 2, dz, -dx);
        if (-dz * n[0] + dx * n[1] < 0) { [ax, az, bx, bz] = [bx, bz, ax, az]; dx = -dx; dz = -dz; rev = true; }
        ext.push({ w, ax, az, bx, bz, dx, dz, n, len, ops: ops.map((o) => ({ ...o, t: rev ? len - o.t : o.t })) });
      } else {
        const g = G.add({ type: 'inner', level: L, y0: lv.y, y1, fy: lv.y, n: [-dz, dx], cx: (ax + bx) / 2, cz: (az + bz) / 2, half: len / 2 });
        // side +z' of the frame looks at (-dz, dx)
        P.inner.push({ w, level: L, fy: lv.y, y1, th: w.th || 0.12, len, g, ax, az, dx, dz, n: [-dz, dx], front: roomAt(lv, (ax + bx) / 2 - dz * 0.3, (az + bz) / 2 + dx * 0.3, w), back: roomAt(lv, (ax + bx) / 2 + dz * 0.3, (az + bz) / 2 - dx * 0.3, w), openings: ops.map((o) => opening(o, 0, lv.y, P)) });
      }
    }
    // merge collinear outer segments into facades
    const used = new Set();
    for (const s of ext) {
      if (used.has(s)) continue; const chain = [s]; used.add(s); let grow = true;
      while (grow) { grow = false; for (const q of ext) { if (used.has(q) || q.n[0] !== s.n[0] || q.n[1] !== s.n[1]) continue; const e = chain[chain.length - 1], f = chain[0]; if (near(q.ax, e.bx) && near(q.az, e.bz)) { chain.push(q); used.add(q); grow = true; } else if (near(q.bx, f.ax) && near(q.bz, f.az)) { chain.unshift(q); used.add(q); grow = true; } } }
      const A = chain[0], B = chain[chain.length - 1], th = A.w.th || 0.22, h = th / 2, turn = (x, z, e) => { for (const q of ext) { if (chain.includes(q) || Math.abs(q.dx * A.dx + q.dz * A.dz) > 0.1) continue; const o = near(q.ax, x) && near(q.az, z) ? [q.dx, q.dz] : near(q.bx, x) && near(q.bz, z) ? [-q.dx, -q.dz] : null; if (o) return o[0] * A.n[0] + o[1] * A.n[1] < 0 ? 1 : -1; } void e; return 0; };
      const s0 = turn(A.ax, A.az), s1 = turn(B.bx, B.bz), cl = chain.reduce((a, q) => a + q.len, 0), len = cl + (s0 + s1) * h, ox = A.ax + A.n[0] * h - A.dx * s0 * h, oz = A.az + A.n[1] * h - A.dz * s0 * h;
      const W = { level: L, fy: lv.y, y0, y1, th, len, s0, s1, dx: A.dx, dz: A.dz, n: A.n, ox, oz, openings: [], segs: [], axis: Math.abs(A.dx) > 0.5 ? 'x' : 'z', side: A.w.side || (A.n[1] > 0.5 ? 'front' : A.n[1] < -0.5 ? 'back' : A.n[0] > 0 ? 'right' : 'left') }; W.u0 = Math.abs(ox * A.dx + oz * A.dz) % 7;
      let x = s0 * h; for (const q of chain) { W.segs.push({ x0: x, x1: x + q.len, room: q.w.room, id: q.w.id }); for (const o of q.ops) W.openings.push(opening(o, x, lv.y, P, q.w.room)); x += q.len; }
      W.segs[0].x0 = Math.min(W.segs[0].x0, s0 * th); W.segs[W.segs.length - 1].x1 = Math.max(W.segs[W.segs.length - 1].x1, len - s1 * th); W.segs[0].x0 = s0 * th; W.segs[W.segs.length - 1].x1 = len - s1 * th;
      W.openings.sort((p, q) => p.x0 - q.x0);
      W.g = G.add({ type: 'wall', level: L, y0, y1: y1 + (L + 1 === b.levels.length ? 5 : 0), fy: lv.y, n: W.n, cx: ox + W.dx * len / 2, cz: oz + W.dz * len / 2, half: len / 2 }); P.facades.push(W);
    }
  }
  return P;
}
function opening(o, off, fy, P, room) {
  const kind = o.kind, y0 = fy + (o.sill || 0), q = { id: o.id, kind, door: o.door, room, x0: off + o.t - o.w / 2, x1: off + o.t + o.w / 2, y0, y1: y0 + o.h, rise: 0 };
  if (kind === 'window' && P.b.style.windowStyle === 'arched') q.rise = Math.min(o.w * 0.5, o.h * 0.4); if (kind === 'arch') q.rise = Math.min(0.32, o.w * 0.22); if (kind !== 'window') q.noSill = true; return q;
}
function roomAt(lv, x, z, w) { for (const r of lv.rooms) for (const q of r.rects) if (x > q[0] && x < q[2] && z > q[1] && z < q[3]) return r.id; return w.room; }
function outward(poly, x, z, nx, nz) { return inPoly(poly, x + nx * 0.3, z + nz * 0.3) ? [-nx, -nz] : [nx, nz]; }
export function inPoly(p, x, z) { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > z) !== (p[j][1] > z) && x < (p[j][0] - p[i][0]) * (z - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; }

/** Decompose a rectilinear outline into maximal rectangles, largest first; later ones may overlap earlier ones. */
export function outlineRects(poly, skip) {
  const u = (a) => [...new Set(a.map((v) => Math.round(v * 1000) / 1000))].sort((p, q) => p - q), xs = u(poly.map((p) => p[0])), zs = u(poly.map((p) => p[1])), nx = xs.length - 1, nz = zs.length - 1, cell = [];
  for (let i = 0; i < nx; i++) { cell.push([]); for (let j = 0; j < nz; j++) cell[i].push(inPoly(poly, (xs[i] + xs[i + 1]) / 2, (zs[j] + zs[j + 1]) / 2) && !skip?.((xs[i] + xs[i + 1]) / 2, (zs[j] + zs[j + 1]) / 2) ? 1 : 0); }
  const out = []; for (let guard = 0; guard < 8; guard++) {
    let best = null; for (let i0 = 0; i0 < nx; i0++) for (let i1 = i0; i1 < nx; i1++) for (let j0 = 0; j0 < nz; j0++) for (let j1 = j0; j1 < nz; j1++) { let ok = true, fresh = 0; for (let i = i0; i <= i1 && ok; i++) for (let j = j0; j <= j1; j++) { if (!cell[i][j]) { ok = false; break; } if (cell[i][j] === 1) fresh += (xs[i + 1] - xs[i]) * (zs[j + 1] - zs[j]); } if (ok && fresh > 1e-3) { const a = (xs[i1 + 1] - xs[i0]) * (zs[j1 + 1] - zs[j0]), sc = guard ? fresh + a * 0.001 : a; if (!best || sc > best.sc + 1e-6) best = { sc, r: [i0, j0, i1, j1] }; } }
    if (!best) break; const [i0, j0, i1, j1] = best.r; for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) cell[i][j] = 2; out.push([xs[i0], zs[j0], xs[i1 + 1], zs[j1 + 1]]);
  }
  return out;
}
/** Enter the frame of a wall (facade or inner wall centre line). */
export function enter(m, W) { m.push(); m.o = [W.ox ?? W.ax, 0, W.oz ?? W.az]; m.x = [W.dx, 0, W.dz]; m.y = [0, 1, 0]; m.z = [-W.dz, 0, W.dx]; m.group = W.g; return m; }
