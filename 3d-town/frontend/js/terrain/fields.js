/** Signed distance fields of every outdoor surface on one CPU grid: the ground texture masks, bank relief, contours and meshes all read them. */
import { terrainHeight, toWorld, clamp } from '../lib/shared.js';

export const RANGE = 2.5;          // metres kept around paved surfaces
export const SHORE_RANGE = 7;      // metres kept on both sides of a shoreline
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export { smooth };

const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
export function noise2(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y); let fx = x - ix, fy = y - iy;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** Round polyline corners without moving straight parts more than ~maxCut metres. */
export function roundCorners(pts, closed, maxCut = 1.6, iter = 2) {
  let p = pts.map((q) => [q[0], q[1]]);
  if (closed && p.length > 2) { const a = p[0], b = p[p.length - 1]; if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01) p.pop(); }
  for (let it = 0; it < iter; it++) {
    const cut = maxCut / (it + 1), out = [], n = p.length;
    for (let i = 0; i < n; i++) {
      if (!closed && (i === 0 || i === n - 1)) { out.push(p[i]); continue; }
      const a = p[(i + n - 1) % n], b = p[i], c = p[(i + 1) % n];
      const la = Math.hypot(a[0] - b[0], a[1] - b[1]), lc = Math.hypot(c[0] - b[0], c[1] - b[1]);
      if (la < 0.05 || lc < 0.05) continue;
      const cos = ((a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1])) / (la * lc);
      if (cos < -0.996) { out.push(b); continue; }
      const ta = Math.min(cut, la * 0.33) / la, tc = Math.min(cut, lc * 0.33) / lc;
      out.push([b[0] + (a[0] - b[0]) * ta, b[1] + (a[1] - b[1]) * ta], [b[0] + (c[0] - b[0]) * tc, b[1] + (c[1] - b[1]) * tc]);
    }
    p = out;
  }
  if (closed) p.push([p[0][0], p[0][1]]);
  return p;
}

export class Fields {
  /** rect {x0, z0, w, h, step, pool}: one part of a bigger world (city.js) instead of a whole island; `pool` = arrays to reuse. */
  constructor(world, quality = 'high', rect = null) {
    this.world = world; this.rect = rect;
    if (rect) { Object.assign(this, rect); this.sx = this.w * this.step; this.sz = this.h * this.step; this._n = this.w * this.h; this._shoreLines = null; return; }
    let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
    for (const [x, z] of world.edge) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
    const pad = 8; x0 -= pad; z0 -= pad; x1 += pad; z1 += pad;
    const span = Math.max(x1 - x0, z1 - z0);
    this.step = Math.max(quality === 'low' ? 0.4 : 0.25, span / 2040);
    this.x0 = x0; this.z0 = z0;
    this.w = Math.ceil((x1 - x0) / this.step) + 1; this.h = Math.ceil((z1 - z0) / this.step) + 1;
    this.sx = this.w * this.step; this.sz = this.h * this.step;
    const n = this.w * this.h;
    this._n = n; this._shoreLines = null;
  }

  /** Generator: every `yield` is a point where the browser may take over. */
  *steps() {
    const { world, _n: n } = this;
    const pool = this.pool || {}, arr = (k, v) => ((pool[k]?.length === n ? pool[k] : (pool[k] = new Float32Array(n))).fill(v)), rim = !this.rect;
    this._tmp = arr('_tmp', Infinity); this._touched = pool._touched?.length === n ? pool._touched : (pool._touched = new Int32Array(n)); this._nt = 0; yield;
    for (const [k, v] of [['asphalt', RANGE], ['wide', RANGE], ['cobble', RANGE], ['street', RANGE], ['slab', RANGE], ['gravel', RANGE], ['dirt', RANGE], ['shore', SHORE_RANGE], ['edge', -6], ['build', RANGE]]) { if (rim || k !== 'edge') this[k] = arr(k, v); if (rim) yield; }

    // island outline (positive inside)
    if (rim) { yield* this.poly(world.edge, 6); yield; yield* this.flush(this.edge, 0, -1); } yield;
    // water; polygon caps that sit on a waterfall mouth must not become a bank
    for (const b of world.water?.bodies || []) { yield* this.poly(b.poly, SHORE_RANGE); yield; yield* this.flush(this.shore, 0); yield; }
    this.falls = (world.water?.falls || []).map((f) => ({ ...f }));
    for (const f of this.falls) {
      const hw = f.width / 2, q = [[-hw, -5], [hw, -5], [hw, 8], [-hw, 8]].map(([a, b]) => toWorld(f, a, b));
      yield* this.poly(q, SHORE_RANGE); yield* this.flush(this.shore, 1.5); yield;
    }
    this.roads = (world.roads || []).map((r) => (r.pts ? r : { ...r, pts: roundCorners(r.points, r.closed, r.kind === 'road' ? 3 : 1.4, 3) }));
    for (const r of this.roads) {
      const hw = r.width / 2, k = r.surface === 'asphalt' ? 3 : 1.2;
      const g = { asphalt: this.asphalt, cobble: this.cobble, slab: this.slab, gravel: this.gravel, dirt: this.dirt }[r.surface] || this.slab;
      yield* this.path(r.pts, hw, RANGE); yield* this.flush(g, k); yield;
      if (r.surface === 'asphalt') { yield* this.path(r.pts, hw + (r.sidewalk || 0), RANGE); yield* this.flush(this.wide, k); }
      else if (r.kind !== 'path' && r.width >= 4.5) { yield* this.path(r.pts, hw, RANGE); yield* this.flush(this.street, 0); }   // wide side streets interrupt the raised walk
      yield;
    }
    for (const z of world.zones || []) if (z.type === 'parking') { yield* this.poly(z.poly, RANGE); yield* this.flush(this.asphalt, 3); yield* this.poly(z.poly, RANGE); yield* this.flush(this.wide, 3); yield; }
    // `circles`: discs paved with the concentric pattern; a polygonal plaza gets the largest disc that fits around its centre
    this.circles = plazaDiscs(world);
    for (const p of world.plazas || []) {
      const round = p.shape === 'circle' || !p.poly, self = this, put = function* () { if (round) self.disc(p.x, p.z, p.r, RANGE); else yield* self.poly(p.poly, RANGE); };
      const g = { asphalt: this.asphalt, slab: this.slab, gravel: this.gravel, dirt: this.dirt }[p.surface] || this.cobble; yield;
      yield* put(); yield* this.flush(g, p.surface === 'asphalt' ? 3 : 1);
      if (p.surface === 'asphalt') { this.disc(p.x, p.z, p.r + 1.4, RANGE); yield* this.flush(this.wide, 3); continue; }
      yield* put(); yield* this.flush(this.street, 0);
    }
    for (const b of world.buildings || []) {
      const q = [[-b.w / 2, -b.d / 2], [b.w / 2, -b.d / 2], [b.w / 2, b.d / 2], [-b.w / 2, b.d / 2]].map(([a, c]) => toWorld(b, a, c));
      yield* this.poly(q, RANGE); yield* this.flush(this.build, 0); yield;
    }
    this._tmp = this._touched = null;
    yield* this._bankWeights();
    yield* this._zones();
  }

  _seg(ax, az, bx, bz, hw, range) {
    const s = this.step, m = hw + range, t = this._tmp, w = this.w;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - m - this.x0) / s)), i1 = Math.min(w - 1, Math.ceil((Math.max(ax, bx) + m - this.x0) / s));
    const j0 = Math.max(0, Math.floor((Math.min(az, bz) - m - this.z0) / s)), j1 = Math.min(this.h - 1, Math.ceil((Math.max(az, bz) + m - this.z0) / s));
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1e-9, m2 = m * m;
    for (let j = j0; j <= j1; j++) {
      const pz = this.z0 + j * s - az;
      for (let i = i0; i <= i1; i++) {
        const px = this.x0 + i * s - ax;
        let u = (px * dx + pz * dz) / l2; u = u < 0 ? 0 : u > 1 ? 1 : u;
        const ex = px - dx * u, ez = pz - dz * u, d2 = ex * ex + ez * ez;
        if (d2 > m2) continue;
        const d = Math.sqrt(d2) - hw, k = j * w + i, o = t[k];
        if (o === Infinity) this._touched[this._nt++] = k;
        if (d < o) t[k] = d;
      }
    }
  }
  *path(pts, hw, range) { for (let i = 1; i < pts.length; i++) { if (i % 3 === 0) yield; this._seg(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], hw, range); } }
  disc(x, z, r, range) { this._seg(x, z, x, z, r, range); }
  *poly(p, range) {
    const n = p.length, s = this.step, t = this._tmp;
    for (let i = 0; i < n; i++) { if (i % 2 === 1) yield; this._seg(p[i][0], p[i][1], p[(i + 1) % n][0], p[(i + 1) % n][1], 0, range); }
    let z0 = 1e9, z1 = -1e9; for (const q of p) { z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
    const xs = [];
    for (let j = Math.max(0, Math.ceil((z0 - this.z0) / s)); j <= Math.min(this.h - 1, Math.floor((z1 - this.z0) / s)); j++) {
      if (j % 12 === 0) yield;
      const z = this.z0 + j * s; xs.length = 0;
      for (let i = 0; i < n; i++) { const a = p[i], b = p[(i + 1) % n]; if ((a[1] > z) !== (b[1] > z)) xs.push(a[0] + (z - a[1]) / (b[1] - a[1]) * (b[0] - a[0])); }
      xs.sort((a, b) => a - b);
      for (let q = 0; q + 1 < xs.length; q += 2) {
        const i0 = Math.max(0, Math.ceil((xs[q] - this.x0) / s)), i1 = Math.min(this.w - 1, Math.floor((xs[q + 1] - this.x0) / s));
        for (let i = i0; i <= i1; i++) { const k = j * this.w + i; if (t[k] === Infinity) { this._touched[this._nt++] = k; t[k] = -range; } else t[k] = -Math.abs(t[k]); }
      }
    }
  }
  /** Union the scratch shape into g; k = fillet radius of the union; sign -1 stores an inside-positive field. */
  *flush(g, k, sign = 1) {
    const t = this._tmp, l = this._touched;
    for (let q = 0; q < this._nt; q++) {
      if ((q & 16383) === 16383) yield;
      const i = l[q], d = t[i]; t[i] = Infinity;
      if (sign < 0) { if (-d > g[i]) g[i] = -d; continue; }
      const a = g[i];
      if (k > 0) { const h = Math.max(k - Math.abs(a - d), 0) / k; g[i] = Math.min(a, d) - h * h * k * 0.25; } else if (d < a) g[i] = d;
    }
    this._nt = 0;
  }
  at(g, x, z) {
    if (!g) return 6;                                            // no rim in a part of a bigger world
    let u = (x - this.x0) / this.step, v = (z - this.z0) / this.step;
    u = clamp(u, 0, this.w - 1.001); v = clamp(v, 0, this.h - 1.001);
    const i = u | 0, j = v | 0, fx = u - i, fz = v - j, k = j * this.w + i;
    return (g[k] * (1 - fx) + g[k + 1] * fx) * (1 - fz) + (g[k + this.w] * (1 - fx) + g[k + this.w + 1] * fx) * fz;
  }
  /** Distance to the nearest paved surface (≤ RANGE). */
  paved(x, z) { return Math.min(this.at(this.cobble, x, z), this.at(this.slab, x, z), this.at(this.wide, x, z), this.at(this.gravel, x, z)); }

  /** Coarse 2 m grid: how "built" the bank is (1 = stone wall, 0 = natural shore) and beach weight. */
  *_bankWeights() {
    const c = 2, w = Math.ceil(this.sx / c) + 1, h = Math.ceil(this.sz / c) + 1;
    let g = new Float32Array(w * h), beach = new Float32Array(w * h);
    const riverW = (this.world.water?.bodies || []).filter((b) => b.kind !== 'lake' && !b.natural).map((b) => b.poly), beaches = (this.world.zones || []).filter((z) => z.type === 'beach').map((z) => z.poly);
    for (let j = 0; j < h; j++) { if (j % 8 === 0) yield; for (let i = 0; i < w; i++) {
      const x = this.x0 + i * c, z = this.z0 + j * c, k = j * w + i;
      if (this.paved(x, z) < 1.8) g[k] = 1;
      if (g[k] < 1 && riverW.some((p) => inPoly(p, x, z))) g[k] = 0.75;
      if (beaches.some((p) => inPoly(p, x, z))) beach[k] = 1;
    } }
    for (const line of this.world.granite || []) for (const [x, z] of line) { const i = Math.round((x - this.x0) / c), j = Math.round((z - this.z0) / c); for (let a = -1; a <= 1; a++) for (let q = -1; q <= 1; q++) if (i + a >= 0 && i + a < w && g[(j + q) * w + i + a] !== undefined) g[(j + q) * w + i + a] = 1; }
    for (const b of this.world.bridges || []) for (const s of [-1, 1]) {
      const [x, z] = toWorld(b, 0, s * b.length / 2), i = Math.round((x - this.x0) / c), j = Math.round((z - this.z0) / c); if (i < 1 || i > w - 2) continue;
      for (let a = -1; a <= 1; a++) for (let q = -1; q <= 1; q++) if (g[(j + q) * w + i + a] !== undefined) g[(j + q) * w + i + a] = 1;
    }
    const spread = (src, n, f) => { let a = src; for (let it = 0; it < n; it++) { const o = new Float32Array(a.length); for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) { const k = j * w + i; o[k] = Math.max(a[k], f * Math.max(a[k - 1], a[k + 1], a[k - w], a[k + w])); } a = o; } return a; };
    this.cw = w; this.ch = h; this.cs = c;
    this.beach = spread(beach, 4, 0.92); yield; this.built = spread(g, 3, 0.88); yield;
    for (let k = 0; k < g.length; k++) this.built[k] *= 1 - smooth(0.3, 0.7, this.beach[k]);
  }
  coarse(g, x, z) {
    const u = clamp((x - this.x0) / this.cs, 0, this.cw - 1.001), v = clamp((z - this.z0) / this.cs, 0, this.ch - 1.001), i = u | 0, j = v | 0, fx = u - i, fz = v - j, k = j * this.cw + i;
    return (g[k] * (1 - fx) + g[k + 1] * fx) * (1 - fz) + (g[k + this.cw] * (1 - fx) + g[k + this.cw + 1] * fx) * fz;
  }

  /** Soft zone weights: sand, forest, meadow(farm), tilled soil. ~0.6 m grid, blurred. */
  *_zones() {
    const s = this.rect ? 0.5 : Math.max(0.6, Math.max(this.sx, this.sz) / 510), w = Math.ceil(this.sx / s), h = Math.ceil(this.sz / s), d = new Uint8Array(w * h * 4);
    const fill = (poly, ch, v = 255) => {
      let z0 = 1e9, z1 = -1e9; for (const q of poly) { z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
      for (let j = Math.max(0, Math.floor((z0 - this.z0) / s)); j < Math.min(h, (z1 - this.z0) / s); j++) {
        const z = this.z0 + (j + 0.5) * s, xs = [];
        poly.forEach((a, i) => { const b = poly[(i + 1) % poly.length]; if ((a[1] > z) !== (b[1] > z)) xs.push(a[0] + (z - a[1]) / (b[1] - a[1]) * (b[0] - a[0])); });
        xs.sort((a, b) => a - b);
        for (let q = 0; q + 1 < xs.length; q += 2) for (let i = Math.max(0, Math.floor((xs[q] - this.x0) / s)); i < Math.min(w, (xs[q + 1] - this.x0) / s); i++) d[(j * w + i) * 4 + ch] = v;
      }
    };
    const CH = { beach: 0, forest: 1, farm: 2, site: 3 };
    for (const z of this.world.zones || []) if (CH[z.type] !== undefined) { fill(z.poly, CH[z.type], z.type === 'site' ? 110 : 255); yield; }
    let out = d;
    for (let it = 0; it < 4; it++) {        // separable 1-2-1 blur → soft, noise-warped transitions in the shader
      const src = out, dst = new Uint8Array(src.length), hor = it % 2 === 0, o = hor ? 4 : w * 4;
      const n = src.length, step = w * 4 * 40, m = 2 * o;
      for (let a = 0; a < n; a += step) {
        for (let k = a, e = Math.min(n, a + step); k < e; k++) { const v = src[k]; dst[k] = ((k >= m ? src[k - m] : v) + 2 * (k >= o ? src[k - o] : v) + 2 * v + 2 * (k + o < n ? src[k + o] : v) + (k + m < n ? src[k + m] : v)) >> 3; }
        yield;
      }
      out = dst;
    }
    // the beach runs right down into the water even where its zone stops short
    for (let j = 0; j < h; j++) { if (j % 24 === 0) yield; for (let i = 0; i < w; i++) { const x = this.x0 + (i + 0.5) * s, z = this.z0 + (j + 0.5) * s, b = this.coarse(this.beach, x, z); if (b > 0.3 && this.at(this.shore, x, z) < 3) { const k = (j * w + i) * 4; out[k] = Math.max(out[k], 255 * smooth(0.3, 0.7, b) * smooth(3, 1.2, this.at(this.shore, x, z))); } } }
    // crops stay crisp
    d.fill(0);
    for (const f of this.world.forbid || []) if (f.kind === 'crop') {
      const poly = f.poly || (f.r ? Array.from({ length: 16 }, (_, i) => [f.x + f.r * Math.cos(i * Math.PI / 8), f.z + f.r * Math.sin(i * Math.PI / 8)])
        : [[-f.w / 2, -f.d / 2], [f.w / 2, -f.d / 2], [f.w / 2, f.d / 2], [-f.w / 2, f.d / 2]].map(([a, b]) => toWorld({ x: f.x, z: f.z, rotY: f.rotY || 0 }, a, b)));
      fill(poly, 3);
    }
    for (let k = 3; k < d.length; k += 4) out[k] = Math.max(out[k], d[k]);
    this.zoneTex = { data: out, w, h };
  }

  /** Visible land reaches a little past the playable edge with a ragged lip. Positive = land. */
  land(x, z) { return this.at(this.edge, x, z) + 0.75 + (noise2(x * 0.45, z * 0.45) - 0.4) * 0.7; }

  /** Ground without river beds: hills plus the relief grid of the city. */
  ground(x, z) { const W = this.world, y = terrainHeight(W, x, z); return W.reliefAt ? y + W.reliefAt(x, z) : y; }
  /** Visual ground height. Equals the physics terrain everywhere a body can stand. */
  height(x, z) {
    let y = this.ground(x, z);
    const s = this.at(this.shore, x, z);
    if (s < 0) {
      const t = -s, b = this.coarse(this.built, x, z), sand = this.coarse(this.beach, x, z);
      const stone = -1.75 * smooth(0.05, 0.75, t), nat = -0.95 * smooth(-0.1, 1.9, t) - 0.9 * smooth(1.2, 5, t), bch = -0.5 * smooth(0, 3.2, t) - 1.2 * smooth(2.4, 6.8, t);
      let dy = nat + (stone - nat) * smooth(0.35, 0.8, b); dy += (bch - dy) * sand;
      const e = this.at(this.edge, x, z);                         // shallow sill at a waterfall mouth
      y += dy + (Math.max(dy, -0.72) - dy) * smooth(3.5, 0.5, e);
      y += (noise2(x * 0.9, z * 0.9) - 0.5) * 0.16 * smooth(0.8, 2, t);
    } else {
      const e = this.at(this.edge, x, z);
      if (e < 0) y -= smooth(0, 1.4, -e) * 0.35;
    }
    return y;
  }
  normal(x, z, out = [0, 1, 0]) {
    const e = 0.35, a = (this.height(x - e, z) - this.height(x + e, z)) / (2 * e), b = (this.height(x, z - e) - this.height(x, z + e)) / (2 * e), l = 1 / Math.hypot(a, 1, b);
    out[0] = a * l; out[1] = l; out[2] = b * l; return out;
  }

  /** Iso-contours f(x,z)=0 as polylines [{pts:[[x,z]..],closed}], f<0 on the left… orientation is not guaranteed. */
  *contours(f, cell = 1, box = this) {
    const X0 = box.x0, Z0 = box.z0, nx = Math.ceil(box.sx / cell - 1e-6), nz = Math.ceil(box.sz / cell - 1e-6), v = new Float32Array((nx + 1) * (nz + 1)), W = nx + 1;
    for (let j = 0; j <= nz; j++) { if (j % 16 === 0) yield; for (let i = 0; i <= nx; i++) v[j * W + i] = f(X0 + i * cell, Z0 + j * cell) || 1e-5; }
    const pt = new Map(), link = new Map();
    const P = (i, j, dir) => {              // edge id: 2*k horizontal, 2*k+1 vertical
      const k = j * W + i, id = 2 * k + dir; if (!pt.has(id)) { const a = v[k], b = v[dir ? k + W : k + 1], t = a / (a - b); pt.set(id, [X0 + (i + (dir ? 0 : t)) * cell, Z0 + (j + (dir ? t : 0)) * cell]); } return id;
    };
    const add = (a, b) => { (link.get(a) || link.set(a, []).get(a)).push(b); (link.get(b) || link.set(b, []).get(b)).push(a); };
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      if (i === 0 && j % 64 === 0) yield;
      const k = j * W + i, c = (v[k] < 0 ? 1 : 0) | (v[k + 1] < 0 ? 2 : 0) | (v[k + W + 1] < 0 ? 4 : 0) | (v[k + W] < 0 ? 8 : 0);
      if (!c || c === 15) continue;
      const T = () => P(i, j, 0), R = () => P(i + 1, j, 1), B = () => P(i, j + 1, 0), L = () => P(i, j, 1);
      switch (c) {
        case 1: case 14: add(L(), T()); break; case 2: case 13: add(T(), R()); break; case 4: case 11: add(R(), B()); break; case 8: case 7: add(B(), L()); break;
        case 3: case 12: add(L(), R()); break; case 6: case 9: add(T(), B()); break;
        case 5: add(L(), T()); add(R(), B()); break; case 10: add(T(), R()); add(B(), L()); break;
      }
    }
    const out = [], seen = new Set();
    const walk = (start, closed) => {
      const ids = [start]; seen.add(start); let cur = start;
      for (;;) { const nx2 = (link.get(cur) || []).find((q) => !seen.has(q)); if (nx2 === undefined) break; seen.add(nx2); ids.push(nx2); cur = nx2; }
      const pts = ids.map((id) => pt.get(id)); if (closed) pts.push(pts[0].slice()); if (pts.length > 2) out.push({ pts, closed });
    };
    for (const [id, l] of link) if (l.length === 1 && !seen.has(id)) walk(id, false);
    for (const [id] of link) if (!seen.has(id)) walk(id, true);
    return out;
  }
  /** Shorelines at 1 m, computed once. */
  *shoreLines() { return (this._shoreLines ||= yield* this.contours((x, z) => this.at(this.shore, x, z), 1, this.box || this)); }
  /** Drop the big grids once meshes and textures are baked (height() keeps working). */
  shrink(step = 0.5) {
    const k = Math.max(1, Math.round(step / this.step)), w = Math.floor((this.w - 1) / k) + 1, h = Math.floor((this.h - 1) / k) + 1, o = new Float32Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) o[j * w + i] = this.shore[j * k * this.w + i * k];
    this.release(); this.shore = o; this.step *= k; this.w = w; this.h = h; this.pool = this.roads = this._shoreLines = this.zoneTex = null;
  }
  release() { this.asphalt = this.wide = this.cobble = this.street = this.slab = this.gravel = this.dirt = this.build = null; }
}

/** Discs with the concentric stone pattern, largest first. */
export function plazaDiscs(world) {
  const out = [];
  for (const p of world.plazas || []) if (!['asphalt', 'slab', 'gravel', 'dirt'].includes(p.surface)) { const r = p.shape === 'circle' || !p.poly ? p.r : Math.min(15.4, inradius(p.poly, p.x, p.z) - 0.7); if (r > 2.5) out.push({ x: p.x, z: p.z, r }); }
  return out.sort((a, b) => b.r - a.r);
}
function inradius(p, x, z) {
  let r = 1e9;
  for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length], dx = b[0] - a[0], dz = b[1] - a[1], u = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1e-9), 0, 1); r = Math.min(r, Math.hypot(x - a[0] - dx * u, z - a[1] - dz * u)); }
  return r;
}
export function inPoly(p, x, z) {
  let r = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > z) !== (p[j][1] > z) && x < (p[j][0] - p[i][0]) * (z - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) r = !r;
  return r;
}
/** Even resampling of a polyline: calls cb(x, z, tx, tz, s). */
export function walkLine(pts, step, cb, jitter = null) {
  let left = 0, s = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1], dx = pts[i][0] - ax, dz = pts[i][1] - az, l = Math.hypot(dx, dz);
    if (l < 1e-6) continue;
    let t = left;
    while (t < l) { cb(ax + dx * t / l, az + dz * t / l, dx / l, dz / l, s + t); t += jitter ? step * jitter() : step; }
    left = t - l; s += l;
  }
}
/** Central moving average smoothing for contour lines. */
export function smoothLine(line, it = 2) {
  let p = line.pts; const n = p.length, c = line.closed;
  for (let k = 0; k < it; k++) p = p.map((q, i) => {
    if (!c && (i === 0 || i === n - 1)) return q;
    const a = p[i === 0 ? n - 2 : i - 1], b = p[i === n - 1 ? 1 : i + 1]; return [(a[0] + 2 * q[0] + b[0]) / 4, (a[1] + 2 * q[1] + b[1]) / 4];
  });
  return p;
}
