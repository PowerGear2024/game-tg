/**
 * Roof solver. A roof is a union of convex volumes; the surface of a volume is the minimum of its planes y = a·x + b·z + c.
 * Visible faces = plane regions minus everything covered by other volumes, so any mix of wings, dormers and towers joins exactly.
 */
import { V } from './mesher.js';
import { L, TILE } from './textures.js';

const EPS = 1e-4;
/** Clip convex polygon [[x,z]..] by a·x+b·z+c >= 0. */
export function clip(poly, a, b, c) {
  const out = [], n = poly.length;
  for (let i = 0; i < n; i++) {
    const p = poly[i], q = poly[(i + 1) % n], f = a * p[0] + b * p[1] + c, g = a * q[0] + b * q[1] + c;
    if (f >= 0) out.push(p); if ((f > 0 && g < 0) || (f < 0 && g > 0)) { const t = f / (f - g); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  return area(out) > 1e-4 ? out : [];
}
export function area(p) { let s = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s) / 2; }
const rectPoly = (r) => [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
/** Inward half-planes of a convex polygon (any winding). */
function halfplanes(p) {
  let cx = 0, cz = 0; p.forEach((q) => { cx += q[0] / p.length; cz += q[1] / p.length; });
  return p.map((q, i) => { const r = p[(i + 1) % p.length], l = Math.hypot(r[0] - q[0], r[1] - q[1]); let a = (r[1] - q[1]) / l, b = -(r[0] - q[0]) / l, c = -(a * q[0] + b * q[1]); if (a * cx + b * cz + c < 0) { a = -a; b = -b; c = -c; } return [a, b, c]; });
}

export class Roof {
  constructor() { this.vols = []; }
  /**
   * rect volume. o: {type, ridge:'x'|'z', pitch (tangent), eave, over:[x0,z0,x1,z1 overhangs], ends:[bool,bool] (exterior ends along the ridge), thick, tag, group}
   */
  add(rect, o) {
    const [x0, z0, x1, z1] = rect, p = o.pitch, e = o.eave, ov = o.over, rx = o.ridge === 'x', planes = [];
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, half = (rx ? z1 - z0 : x1 - x0) / 2, ends = o.ends || [true, true];
    // dist-from-wall planes: side i of 0:x0 1:z0 2:x1 3:z1
    const side = (i, k, h0) => i === 0 ? [k, 0, h0 - k * x0] : i === 1 ? [0, k, h0 - k * z0] : i === 2 ? [-k, 0, h0 + k * x1] : [0, -k, h0 + k * z1];
    const S = rx ? [1, 3] : [0, 2], E = rx ? [0, 2] : [1, 3], add = (i, k, h) => planes.push(side(i, k, h));
    const t = o.type;
    if (t === 'flat') planes.push([0, 0, e]);
    else if (t === 'shed') { const lo = o.low ?? S[1], hi = (lo + 2) % 4, span = lo % 2 ? z1 - z0 : x1 - x0; void hi; void span; add(lo, p, e); }
    else if (t === 'gambrel' || t === 'mansard') {
      const pl = o.lowPitch ?? 1.9, b = half * (o.brk ?? 0.3), pu = o.pitch, h1 = e + pl * b - pu * b;
      for (const s of S) { add(s, pl, e); add(s, pu, h1); }
      if (t === 'mansard') E.forEach((s, i) => { if (ends[i]) { add(s, pl, e); add(s, pu, h1); } });
    } else {
      for (const s of S) add(s, p, e);
      if (t === 'hip') E.forEach((s, i) => ends[i] && add(s, p * (o.endK ?? 1), e));
      if (t === 'halfhip') E.forEach((s, i) => ends[i] && add(s, p * 1.15, e + p * half * 0.55));
    }
    const foot = [[x0 - ov[0], z0 - ov[1]], [x1 + ov[2], z0 - ov[1]], [x1 + ov[2], z1 + ov[3]], [x0 - ov[0], z1 + ov[3]]];
    return this.addRaw({ planes, foot, wall: rectPoly(rect), ext: [ov[1] > 0, ov[2] > 0, ov[3] > 0, ov[0] > 0], eave: e, rect, ...o });
  }
  /** Raw volume {planes, foot, wall, ext[] (per foot edge i→i+1: exterior?), eave, thick, tag}. */
  addRaw(v) { v.i = this.vols.length; v.thick ??= 0.13; v.hw = halfplanes(v.wall); v.hf = halfplanes(v.foot); this.vols.push(v); return v; }
  hOf(v, x, z) { let h = 1e9; for (const p of v.planes) h = Math.min(h, p[0] * x + p[1] * z + p[2]); return h; }
  inside(hp, x, z, e = 1e-3) { for (const h of hp) if (h[0] * x + h[1] * z + h[2] < -e) return false; return true; }
  /** Roof underside height above a point of the walls; -Infinity when uncovered. */
  height(x, z, filter) { let h = -Infinity; for (const v of this.vols) if ((!filter || filter(v)) && this.inside(v.hw, x, z)) h = Math.max(h, this.hOf(v, x, z)); return h; }
  /** Profile of the underside along a segment: [[t, y]..], breakpoints exact. */
  profile(ax, az, bx, bz, filter) {
    const L0 = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / L0, dz = (bz - az) / L0, ts = [0, L0], pl = [], vs = this.vols.filter((v) => !filter || filter(v));
    for (const v of vs) { for (const p of v.planes) pl.push([p[0] * dx + p[1] * dz, p[0] * ax + p[1] * az + p[2]]); for (const h of v.hw) { const s = h[0] * dx + h[1] * dz, c = h[0] * ax + h[1] * az + h[2]; if (Math.abs(s) > 1e-6) { const t = -c / s; if (t > 0.01 && t < L0 - 0.01) ts.push(t - 1e-3, t + 1e-3); } } }
    for (let i = 0; i < pl.length; i++) for (let j = 0; j < i; j++) { const d = pl[i][0] - pl[j][0]; if (Math.abs(d) > 1e-6) { const t = (pl[j][1] - pl[i][1]) / d; if (t > 1e-3 && t < L0 - 1e-3) ts.push(t); } }
    ts.sort((a, b) => a - b); const pts = [];
    for (const t of ts) { const tt = Math.min(L0 - 1e-4, Math.max(1e-4, t)), y = this.height(ax + dx * tt, az + dz * tt, filter); if (y === -Infinity) continue; if (pts.length && t - pts[pts.length - 1][0] < 5e-4) continue; pts.push([t, y]); }
    for (let i = pts.length - 2; i > 0; i--) { const [t0, y0] = pts[i - 1], [t1, y1] = pts[i], [t2, y2] = pts[i + 1]; if (Math.abs(y0 + (y2 - y0) * (t1 - t0) / (t2 - t0) - y1) < 2e-3) pts.splice(i, 1); }
    return pts;
  }
  /** Convex visible faces: [{v, pl, poly:[[x,z]..]}]. */
  faces() {
    const out = [];
    for (const v of this.vols) v.planes.forEach((pj, j) => {
      let base = v.foot.slice(); v.planes.forEach((pk, k) => { if (k !== j && base.length) base = clip(base, pk[0] - pj[0], pk[1] - pj[1], pk[2] - pj[2] + (k < j ? -EPS * 0.01 : 0)); });
      if (!base.length) return; let list = [base];
      for (const w of this.vols) {
        if (w === v) continue; const near = Math.abs(w.eave - v.eave) < 0.5, bias = w.i < v.i ? EPS : -EPS, hs = [...(near ? w.hf : w.hw), ...w.planes.map((q) => [q[0] - pj[0], q[1] - pj[1], q[2] - pj[2] + bias])], next = [];
        for (let poly of list) { for (const h of hs) { if (!poly.length) break; const o = clip(poly, -h[0], -h[1], -h[2]); if (o.length) next.push(o); poly = clip(poly, h[0], h[1], h[2]); } if (poly.length && !hs.length) next.push(poly); }
        list = next;
      }
      for (const poly of list) out.push({ v, pl: pj, j, poly });
    });
    return out;
  }
  /** Classified edges of the visible faces: eave / rake (outer boundary) and ridge / hip lines. */
  edges(faces) {
    const eave = [], ridge = [], valley = [];
    for (const f of faces) {
      const { v, pl, poly } = f, y = (p) => pl[0] * p[0] + pl[1] * p[1] + pl[2], sgn = signed(poly);
      for (let i = 0; i < poly.length; i++) {
        let a = poly[i], b = poly[(i + 1) % poly.length]; if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.02) continue; if (sgn < 0) [a, b] = [b, a];
        const k = v.hf.findIndex((h) => Math.abs(h[0] * a[0] + h[1] * a[1] + h[2]) < 2e-3 && Math.abs(h[0] * b[0] + h[1] * b[1] + h[2]) < 2e-3), A = [a[0], y(a), a[1]], B = [b[0], y(b), b[1]];
        if (k >= 0) { if (v.ext[k]) eave.push({ v, f, a: A, b: B, out: [-v.hf[k][0], -v.hf[k][1]], level: Math.abs(A[1] - B[1]) < 0.02, down: -(pl[0] * -v.hf[k][0] + pl[1] * -v.hf[k][1]) }); continue; }
        const j2 = v.planes.findIndex((q, j) => j !== f.j && Math.abs(q[0] * a[0] + q[1] * a[1] + q[2] - A[1]) < 3e-3 && Math.abs(q[0] * b[0] + q[1] * b[1] + q[2] - B[1]) < 3e-3);
        if (j2 >= 0) { if (j2 > f.j) ridge.push({ v, a: A, b: B, p: pl, q: v.planes[j2] }); continue; }
        const w = this.vols.find((q) => q !== v && Math.abs(this.hOf(q, a[0], a[1]) - A[1]) < 4e-3 && Math.abs(this.hOf(q, b[0], b[1]) - B[1]) < 4e-3); if (w && w.i > v.i) valley.push({ v, a: A, b: B });
      }
    }
    return { eave, ridge, valley };
  }
}
function signed(p) { let s = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; } return s; }
/** Orient a (x,z) polygon so that it is ccw seen from above in 3D (normal up). */
export const upward = (p) => (signed(p) > 0 ? [...p].reverse() : p);

export const ROOF_LAYER = { tile: L.RTILE, slate: L.SLATE, shingle: L.SHINGLE, thatch: L.THATCH, metal: L.METAL, membrane: L.GRAVEL };

/** Horizontal/upslope axes of a plane for texture and tile layout. */
export function planeAxes(pl) {
  const g = Math.hypot(pl[0], pl[1]), sl = Math.sqrt(1 + g * g); let ux, uz; if (g < 1e-4) { ux = 1; uz = 0; } else { ux = -pl[1] / g; uz = pl[0] / g; }
  // up-slope horizontal dir (sx,sz); u × v must give the upward normal
  const sx = g < 1e-4 ? 0 : pl[0] / g, sz = g < 1e-4 ? -1 : pl[1] / g; if (g < 1e-4) return { ux: 1, uz: 0, sx: 0, sz: -1, sl: 1, g: 0 };
  // u × v (3D) y-component = uz*sx - ux*sz must be > 0
  if (uz * sx - ux * sz < 0) { ux = -ux; uz = -uz; } return { ux, uz, sx, sz, sl, g };
}

/** Flat covered deck + underside + edge strip. thick is vertical. */
export function deck(m, faces, layer, color, soffit) {
  for (const f of faces) {
    const pl = f.pl, ax = planeAxes(pl), t = f.v.thick * ax.sl, P = upward(f.poly), y = (p) => pl[0] * p[0] + pl[1] * p[1] + pl[2];
    const v0 = f.v.v0 ??= {}; const key = f.j; if (v0[key] === undefined) v0[key] = Math.min(...f.v.foot.map((p) => p[0] * ax.sx + p[1] * ax.sz)) * ax.sl;
    m.mat(layer, color); const eaveY = Math.min(...P.map(y));
    m.polyW(P.map((p) => [p[0], y(p) + t, p[1]]), P.map((p) => [p[0] * ax.ux + p[1] * ax.uz, (p[0] * ax.sx + p[1] * ax.sz) * ax.sl - v0[key]]), P.map((p) => 0.86 + 0.14 * Math.min(1, (y(p) - eaveY) / 1.5)));
    const D = [...P].reverse(); m.mat(L.PLANKS, soffit); m.polyW(D.map((p) => [p[0], y(p), p[1]]), D.map((p) => [p[0] * ax.ux + p[1] * ax.uz, (p[0] * ax.sx + p[1] * ax.sz) * ax.sl]), D.map(() => 0.62));
  }
}

/** Individually modelled roof tiles laid over the deck and clipped exactly to every face. */
export function* tiles(m, faces, kind, color) {
  const curved = kind === 'tile', tw = TILE.w, th = TILE.h, lay = curved ? L.PLASTER : kind === 'slate' ? L.STONE : L.WOOD, R = m;
  let cnt = 0;
  for (const f of faces) {
    const pl = f.pl, ax = planeAxes(pl); if (ax.g < 0.08) continue; const t = f.v.thick * ax.sl, n0 = V.norm([-pl[0], 1, -pl[1]]), v0 = f.v.v0?.[f.j] ?? 0;
    const vy = ax.g / ax.sl, U = [ax.ux, 0, ax.uz], W = [ax.sx / ax.sl, vy, ax.sz / ax.sl], c0 = pl[2] + t;
    // plane coords: u horizontal, v along the slope measured from the eave of the volume
    const poly = f.poly.map((p) => [p[0] * ax.ux + p[1] * ax.uz, (p[0] * ax.sx + p[1] * ax.sz) * ax.sl - v0]); if (signed(poly) < 0) poly.reverse();
    const hp = halfplanes(poly), us = poly.map((p) => p[0]), vs = poly.map((p) => p[1]), umin = Math.min(...us), umax = Math.max(...us), vmin = Math.min(...vs), vmax = Math.max(...vs);
    const pt = (u, v, h) => { const s = (v + v0) / ax.sl, x = u * ax.ux + s * ax.sx, z = u * ax.uz + s * ax.sz; return [x + n0[0] * h, pl[0] * x + pl[1] * z + c0 + n0[1] * h, z + n0[2] * h]; };
    const emit = (q) => { // q: ccw [u,v,h,nu,nv,ao]
      let inside = true, p = q; for (const h of hp) { let all = true, none = true; for (const k of p) { if (h[0] * k[0] + h[1] * k[1] + h[2] < -1e-5) all = false; else none = false; } if (none) return; if (!all) { inside = false; const o = []; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length], fa = h[0] * a[0] + h[1] * a[1] + h[2], fb = h[0] * b[0] + h[1] * b[1] + h[2]; if (fa >= 0) o.push(a); if ((fa > 0 && fb < 0) || (fa < 0 && fb > 0)) { const s = fa / (fa - fb); o.push(a.map((w, j) => w + (b[j] - w) * s)); } } p = o; if (p.length < 3) return; } }
      void inside; m.grow(p.length, (p.length - 2) * 3); const s = m.n;
      for (const k of p) { const N = V.norm([n0[0] + U[0] * k[3] + W[0] * k[4], n0[1] + W[1] * k[4], n0[2] + U[2] * k[3] + W[2] * k[4]]); m.vert(pt(k[0], k[1], k[2]), N, k[0], k[1], k[5]); }
      for (let i = 2; i < p.length; i++) m.tri3(s, s + i - 1, s + i);
    };
    for (let r = Math.floor(vmin / th); r * th < vmax; r++) {
      const v = r * th, off = (r & 1) * 0.5 * tw + (curved ? 0 : (R.rand() - 0.5) * 0.1); let u = Math.floor((umin - off) / tw) * tw + off;
      while (u < umax) {
        const w = curved ? tw : tw * (0.72 + R.rand() * 0.56), k = R.rand(), ex = k < 0.08 ? -0.16 : k > 0.93 ? 0.16 : 0;
        // quick reject of tiles completely outside
        if (!hp.some((h) => Math.max(h[0] * u, h[0] * (u + w)) + Math.max(h[1] * v, h[1] * (v + th)) + h[2] < 0)) {
          m.mat(lay, color, 0.13); if (ex) { const q = 1 + ex; m.r = Math.min(255, m.r * q); m.g = Math.min(255, m.g * q); m.b = Math.min(255, m.b * q); }
          if (curved) {
            const lift = 0.046 + R.rand() * 0.012, Q = [0, 0.24, 0.76, 1], B = [0.0, 0.040, 0.040, 0.0], NU = [-0.62, -0.26, 0.26, 0.62], cut = [0.022, 0, 0, 0.022];
            for (let i = 0; i < 3; i++) {
              const a = u + Q[i] * w, b = u + Q[i + 1] * w, ca = v + cut[i], cb = v + cut[i + 1];
              emit([[a, ca, B[i] + lift, NU[i], -0.1, i ? 1 : 0.72], [b, cb, B[i + 1] + lift, NU[i + 1], -0.1, i < 2 ? 1 : 0.72], [b, v + th + 0.03, B[i + 1] + 0.006, NU[i + 1], 0.05, i < 2 ? 0.8 : 0.5], [a, v + th + 0.03, B[i] + 0.006, NU[i], 0.05, i ? 0.8 : 0.5]]);
              const d = 0.004; emit([[a, ca - d, B[i] * 0.55, NU[i], -2.2, 0.32], [b, cb - d, B[i + 1] * 0.55, NU[i + 1], -2.2, 0.32], [b, cb, B[i + 1] + lift, NU[i + 1], -1.1, 0.85], [a, ca, B[i] + lift, NU[i], -1.1, 0.85]]);
            }
          } else {
            const g = 0.007, lift = 0.026 + R.rand() * 0.02, a = u + g, b = u + w - g, j = (R.rand() - 0.5) * (kind === 'shingle' ? 0.07 : 0.025), vb = v + j, sk = (R.rand() - 0.5) * 0.008;
            emit([[a, vb, lift, 0, 0, 1], [b, vb + sk, lift, 0, 0, 1], [b, v + th + 0.05, 0.004, 0, 0, 0.66], [a, v + th + 0.05, 0.004, 0, 0, 0.66]]);
            emit([[a, vb - 0.003, 0, 0, -2, 0.35], [b, vb + sk - 0.003, 0, 0, -2, 0.35], [b, vb + sk, lift, 0, -1.4, 0.8], [a, vb, lift, 0, -1.4, 0.8]]);
          }
        }
        u += w; if (++cnt % 160 === 0) yield;
      }
    }
  }
}
