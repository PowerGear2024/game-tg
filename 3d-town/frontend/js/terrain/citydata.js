/**
 * The city index (world with `relief`) cut into 64 m tiles once, so that a chunk is built from the few things that touch it.
 * `chunkWorld(ix, iz, near)` returns a small world in the format that Fields, bridges.js and rocks.js already understand.
 */
import { clamp } from '../lib/shared.js';
import { roundCorners, inPoly } from './fields.js';
import { rail, crossings } from '../transport/path.js';

export const TILE_M = 64, REACH = 10;             // metres around a tile that can influence it
const key = (i, j) => `${i}:${j}`;

export class CityData {
  constructor(world) {
    this.world = world; const r = world.relief; this.r = r;
    this.h = r.h instanceof Float32Array ? r.h : Float32Array.from(r.h, (v) => v / 100);
    this.x0 = r.x0; this.z0 = r.z0; this.x1 = r.x0 + (r.nx - 1) * r.step; this.z1 = r.z0 + (r.nz - 1) * r.step;
    this.tiles = new Map(); this.reliefAt = this.reliefAt.bind(this);
  }
  /** Exactly the surface that bodies walk on: bilinear between the 4 m nodes. */
  reliefAt(x, z) {
    const { r, h } = this, u = (x - r.x0) / r.step, v = (z - r.z0) / r.step; if (u < 0 || v < 0 || u > r.nx - 1 || v > r.nz - 1) return 0;
    const i = Math.min(u | 0, r.nx - 2), j = Math.min(v | 0, r.nz - 2), fx = u - i, fz = v - j, k = j * r.nx + i;
    return (h[k] * (1 - fx) + h[k + 1] * fx) * (1 - fz) + (h[k + r.nx] * (1 - fx) + h[k + r.nx + 1] * fx) * fz;
  }
  _t(i, j) { const k = key(i, j); let t = this.tiles.get(k); if (!t) this.tiles.set(k, t = { roads: [], plazas: [], bodies: [], zones: [], bridges: [], piers: [], forbid: [], granite: [], rails: [], tracks: [], parkings: [] }); return t; }
  _box(x0, z0, x1, z1, m, fn) { for (let j = Math.floor((z0 - m) / TILE_M); j <= Math.floor((z1 + m) / TILE_M); j++) for (let i = Math.floor((x0 - m) / TILE_M); i <= Math.floor((x1 + m) / TILE_M); i++) fn(i, j); }
  /** Pieces of a line that pass near each tile: {pts, s0} with s0 = running length at the first point. */
  *_line(pts, m, put) {
    const open = new Map(); let s = 0;
    for (let i = 1; i < pts.length; i++) {
      if (i % 200 === 0) yield; const a = pts[i - 1], b = pts[i];
      this._box(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]), m, (I, J) => {
        const k = key(I, J), o = open.get(k); if (o && o.last === i - 1) { o.pts.push(b); o.last = i; } else { const n = { pts: [a, b], s0: s, last: i }; open.set(k, n); put(I, J, n); }
      });
      s += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
  }
  _poly(p, m, put) {
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const [x, z] of p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    if ((x1 - x0) * (z1 - z0) < 3e4) { this._box(x0, z0, x1, z1, m, put); return; }
    const on = new Set(), done = (i, j) => { const k = key(i, j); if (!on.has(k)) { on.add(k); put(i, j); } };      // big outlines: tiles on the border, then tiles inside
    p.forEach((a, i) => { const b = p[(i + 1) % p.length]; this._box(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]), m, done); });
    this._box(x0, z0, x1, z1, 0, (i, j) => { if (!on.has(key(i, j)) && inPoly(p, (i + 0.5) * TILE_M, (j + 0.5) * TILE_M)) put(i, j); });
  }

  *steps() {
    const W = this.world, quarter = W.quarter; let n = 0;
    this.roadOf = new Map();
    for (const r0 of W.roads || []) {
      if (n++ % 6 === 0) yield; const r = { ...r0, pts: roundCorners(r0.points, r0.closed, r0.kind === 'road' ? 3 : 1.4, 3) }; this.roadOf.set(r.id.replace(/^(st|pa)_/, ''), r);
      yield* this._line(r.pts, r.width / 2 + (r.sidewalk || 0) + REACH, (i, j, c) => this._t(i, j).roads.push({ ...r, pts: c.pts, points: c.pts, s0: c.s0, closed: false }));
    }
    for (const p of W.plazas || []) { if (n++ % 20 === 0) yield; const put = (i, j) => this._t(i, j).plazas.push(p); if (p.shape === 'circle' || !p.poly) this._box(p.x, p.z, p.x, p.z, p.r + REACH, put); else this._poly(p.poly, REACH, put); }
    this.bodies = (W.water?.bodies || []).map((b) => ({ ...b, natural: /^(riv|pond)_/.test(b.id) }));
    for (const b of this.bodies) { yield; this._poly(b.poly, REACH, (i, j) => this._t(i, j).bodies.push(b)); }
    for (const z of W.zones || []) if (['beach', 'forest', 'farm', 'site', 'parking'].includes(z.type)) { yield; this._poly(z.poly, REACH, (i, j) => this._t(i, j).zones.push(z)); }
    for (const f of W.forbid || []) if (f.kind === 'crop' && f.poly) this._poly(f.poly, REACH, (i, j) => this._t(i, j).forbid.push(f));
    for (const k of ['bridges', 'piers']) for (const b of W[k] || []) { const r = Math.hypot(b.width, b.length) / 2, road = this.roadOf.get(b.road); this._box(b.x, b.z, b.x, b.z, r + REACH, (i, j) => this._t(i, j)[k].push(road && road.surface === 'asphalt' ? { ...b, city: road.width } : b)); }
    for (const p of W.parkings || []) this._box(p.x, p.z, p.x, p.z, 6, (i, j) => this._t(i, j).parkings.push(p));
    yield; yield* this._granite(); yield* this._rails();
    this.discs = this._patterns(); this.quarter = quarter;
  }
  /** Walled banks: the stretch of the river outline next to an embankment street (the entry only names the stretch). */
  *_granite() {
    const rivers = this.bodies.filter((b) => b.id.startsWith('riv_') && !b.id.startsWith('riv_yar'));
    for (const e of this.world.embankments || []) for (const b of rivers) {
      yield; const p = b.poly, n = p.length, near = new Uint8Array(n);
      for (let i = 0; i < n; i++) { if (i % 60 === 59) yield; let d = 1e9; for (const q of e.points) d = Math.min(d, (q[0] - p[i][0]) ** 2 + (q[1] - p[i][1]) ** 2); near[i] = d < 27 * 27 ? 1 : 0; }
      const half = n / 2;                                  // outline = one bank forth, the other back: keep the bank that is closer
      for (const [a, z] of [[0, half | 0], [half | 0, n]]) {
        let run = []; const score = [0, 0]; for (let i = a; i < z; i++) if (near[i]) { const o = p[n - 1 - i], c = (q) => e.points.reduce((m, w) => Math.min(m, Math.hypot(w[0] - q[0], w[1] - q[1])), 1e9); score[c(p[i]) < c(o) ? 0 : 1]++; }
        yield; if (score[0] <= score[1]) continue;
        for (let i = a; i <= z; i++) { if (i < z && near[i]) run.push(p[i]); else { if (run.length > 4) yield* this._line(run, REACH, (I, J, c) => this._t(I, J).granite.push(c)); run = []; } }
      }
    }
  }
  /** Tram tracks (one entry per street even when lines share it) and railways, as offset-ready pieces. */
  *_rails() {
    const seen = new Set(), norm = (pts) => pts.map((p, i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]; });
    const add = (pts, kind, tracks) => { const N = norm(pts); let s = 0; for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], x = (a[0] + b[0]) / 2, z = (a[1] + b[1]) / 2, k = kind + Math.round(x / 2) + ',' + Math.round(z / 2), l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > 0.01 && !seen.has(k)) { seen.add(k); this._t(Math.floor(x / TILE_M), Math.floor(z / TILE_M)).tracks.push({ a, b, na: N[i - 1], nb: N[i], kind, tracks, s, l }); } s += l; } };
    const dense = (pts, d) => { const o = [pts[0]]; for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / d)); for (let k = 1; k <= n; k++) o.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]); } return o; };
    for (const t of this.world.transit || []) if (t.kind === 'tram' && t.path?.length > 1) { yield; add(dense(rail(t.path), 2.5), 'tram', t.tracks || 2); if (t.stops?.length > 1) for (const p of crossings(t)) add(p, 'tramx', 1); }
    for (const t of this.world.tracks || []) { yield; add(dense(t.points, 2.5), 'tram', 1); }              // rails of the real map: one entry per track
    for (const r of this.world.railways || []) { yield; const pts = dense(r.points, 4); add(pts, r.kind, r.tracks || 1); yield* this._line(pts, r.width / 2 + REACH, (i, j, c) => this._t(i, j).rails.push({ id: r.id, kind: 'path', surface: 'gravel', width: r.width, points: c.pts, pts: c.pts, closed: false })); }
  }
  /** Squares with a laid pattern: rings and spokes in round ones, a grid along the axis elsewhere. [x, z, r, angle]; r < 0 = grid reaching |r|. */
  _patterns() {
    const out = [], big = (this.world.plazas || []).filter((p) => p.id?.startsWith('sq_') && p.surface === 'cobble');
    for (const p of big) {
      let x = p.x, z = p.z, r = p.r;
      if (p.poly) { x = p.poly.reduce((a, q) => a + q[0], 0) / p.poly.length; z = p.poly.reduce((a, q) => a + q[1], 0) / p.poly.length; const d = p.poly.map((q) => Math.hypot(q[0] - x, q[1] - z)); r = Math.max(...d); if (r - Math.min(...d) > 2) r = -r; }
      out.push({ x, z, r, a: 0, p });
    }
    const round = out.find((d) => d.r > 0); for (const d of out) if (d.r < 0 && round) d.a = Math.atan2(d.z - round.z, d.x - round.x);      // the straight part points at the round one
    return out.sort((a, b) => b.r - a.r).slice(0, 2);
  }

  /** near = {crossings, buildings, hills, parkings} known around the tile. */
  chunkWorld(ix, iz, near) {
    const t = this.tiles.get(key(ix, iz)) || this._t(ix, iz), W = this.world;
    return { edge: [], roads: [...t.rails, ...t.roads], plazas: t.plazas, zones: t.zones, forbid: t.forbid, water: { level: W.water?.level ?? -0.45, bodies: t.bodies, falls: [] }, bridges: t.bridges, piers: t.piers, granite: t.granite.map((g) => g.pts), parkings: [...t.parkings, ...near.parkings], crossings: near.crossings, buildings: near.buildings, hills: near.hills, tracks: t.tracks, reliefAt: this.reliefAt, nodes: { r: this.r, h: this.h }, pieces: t.granite };
  }
  waterAt(x, z) { const t = this.tiles.get(key(Math.floor(x / TILE_M), Math.floor(z / TILE_M))); return t && t.bodies.some((b) => inPoly(b.poly, x, z)) ? this.world.water.level : null; }
  /** Deck height over the ground on city bridges and old ones, or null. */
  static deck(bridges, x, z) {
    for (const b of bridges) { if (b.material !== 'stone') continue; const c = Math.cos(b.rotY), s = Math.sin(b.rotY), v = (x - b.x) * s + (z - b.z) * c, t = 2 * v / b.length; if (Math.abs(t) < 1 && Math.abs((x - b.x) * c - (z - b.z) * s) < b.width / 2) return (b.y || 0) + 0.05 * clamp((1 - Math.abs(t)) * b.length / 2.4, 0, 1) + b.rise * (1 - t * t); }
    return null;
  }
}
