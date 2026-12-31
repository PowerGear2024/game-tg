/**
 * Kit: a tiny geometry kernel. Every furniture kind is written with these primitives and compiled to a compact
 * template (positions, int8 normals, uv, sRGB8 colours, surface bytes) that index.js merges into one mesh per level.
 * Coordinates: x,z = centre of the primitive, y = its BOTTOM (balls and tubes: centre). Metres.
 */
import { ShapeUtils, Vector2 } from 'three';
import { L } from './textures.js';

export const TAU = Math.PI * 2;
const { sin, cos, abs, sqrt, min, max, PI, floor, sign, pow, hypot } = Math;

const _hex = new Map();
export function rgb(c) {
  if (Array.isArray(c)) return c;
  let v = _hex.get(c);
  if (!v) {
    let h = String(c).replace('#', ''); if (h.length === 3) h = [...h].map((a) => a + a).join('');
    const n = parseInt(h, 16) || 0; v = [(n >> 16) & 255, (n >> 8) & 255, n & 255]; _hex.set(c, v);
  }
  return v;
}
/** f<1 darkens, f>1 lightens towards white. */
export const lum = (c, f) => rgb(c).map((v) => (f <= 1 ? v * f : v + (255 - v) * (f - 1)));
export const mix = (a, b, t) => { const p = rgb(a), q = rgb(b); return p.map((v, i) => v + (q[i] - v) * t); };

class Buf { constructor() { this.p = []; this.n = []; this.t = []; this.c = []; this.s = []; this.i = []; } }

// bevelled box: 8 corners x 3 face vertices
const BV = [], BI = [];
for (let c = 0; c < 8; c++) for (let a = 0; a < 3; a++) BV.push([c & 1 ? 1 : -1, c & 2 ? 1 : -1, c & 4 ? 1 : -1, a]);
{
  const id = (sx, sy, sz, a) => ((sx > 0 ? 1 : 0) | (sy > 0 ? 2 : 0) | (sz > 0 ? 4 : 0)) * 3 + a;
  const tri = (a, b, c) => { // orient outwards
    const P = [a, b, c].map((i) => { const [x, y, z, k] = BV[i]; const e = .8; return [x * (k === 0 ? 1 : e), y * (k === 1 ? 1 : e), z * (k === 2 ? 1 : e)]; });
    const u = P[1].map((v, i) => v - P[0][i]), w = P[2].map((v, i) => v - P[0][i]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const d = n[0] * (P[0][0] + P[1][0] + P[2][0]) + n[1] * (P[0][1] + P[1][1] + P[2][1]) + n[2] * (P[0][2] + P[1][2] + P[2][2]);
    d > 0 ? BI.push(a, b, c) : BI.push(a, c, b);
  };
  const quad = (a, b, c, d) => { tri(a, b, c); tri(a, c, d); };
  const S = [-1, 1];
  for (const s of S) {
    quad(id(s, -1, -1, 0), id(s, 1, -1, 0), id(s, 1, 1, 0), id(s, -1, 1, 0));
    quad(id(-1, s, -1, 1), id(1, s, -1, 1), id(1, s, 1, 1), id(-1, s, 1, 1));
    quad(id(-1, -1, s, 2), id(1, -1, s, 2), id(1, 1, s, 2), id(-1, 1, s, 2));
  }
  for (const s of S) for (const t of S) {
    quad(id(-1, s, t, 1), id(1, s, t, 1), id(1, s, t, 2), id(-1, s, t, 2));
    quad(id(s, -1, t, 0), id(s, 1, t, 0), id(s, 1, t, 2), id(s, -1, t, 2));
    quad(id(s, t, -1, 0), id(s, t, 1, 0), id(s, t, 1, 1), id(s, t, -1, 1));
    for (const u of S) tri(id(s, t, u, 0), id(s, t, u, 1), id(s, t, u, 2));
  }
}

const spow = (v, e) => sign(v) * pow(abs(v), e);

export class Kit {
  /** q: 1 = full segments, 0.6 = low quality. r: rng */
  constructor(q, r) {
    this.q = q; this.r = r; this.b = { o: new Buf(), d: new Buf(), g: new Buf() };
    this.M = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]; this.flip = false;
    this.parts = []; this.fx = []; this.decor = []; this.shadows = null; this.lights = []; this.anim = null;
    this.tg = 'o'; this.col = [255, 255, 255]; this.a = 255; this.sf = [200, 0, 0, 0]; this.us = 1; this.vs = 1; this.jit = 0; this.lv = L;
  }
  seg(n) { return max(4, Math.round(n * this.q)); }

  // ---- surfaces -------------------------------------------------------------------------------------------------
  surf(c, layer, rough, metal, us, vs, jit = 0, tg = 'o', emis = 0, alpha = 1) {
    this.col = rgb(c); this.sf = [rough * 255, metal * 255, emis * 255, layer]; this.us = us; this.vs = vs; this.jit = jit; this.tg = tg; this.a = alpha * 255; return this;
  }
  wood(c = '#a8693a', rough = .58) { return this.surf(c, L.wood, rough, 0, 1, 2, .07); }
  paint(c = '#ece4d6', rough = .5) { return this.surf(c, L.paint, rough, 0, 1, 2, .02); }
  fab(c, rough = .95) { return this.surf(c, L.weave, rough, 0, 4, 4, .015); }
  knit(c) { return this.surf(c, L.knit, 1, 0, 4, 4); }
  quilt(c) { return this.surf(c, L.quilt, .95, 0, 1.6, 1.6); }
  check(c) { return this.surf(c, L.check, .95, 0, 3, 3); }
  leather(c = '#7a4427') { return this.surf(c, L.leather, .5, 0, 3, 3); }
  cer(c = '#f7f4ee', rough = .16) { return this.surf(c, L.plain, rough, 0, 1, 1); }
  plas(c, rough = .42) { return this.surf(c, L.plain, rough, 0, 1, 1); }
  matt(c, rough = .85) { return this.surf(c, L.plain, rough, 0, 1, 1); }
  met(c = '#c3c8ce', rough = .3) { return this.surf(c, L.plain, rough, .85, 1, 1); }
  brass(c = '#d9a648') { return this.surf(c, L.plain, .28, .85, 1, 1); }
  iron(c = '#3a3a40') { return this.surf(c, L.plain, .5, .55, 1, 1); }
  stone(c = '#a39a8c') { return this.surf(c, L.stone, .9, 0, 1.5, 1.5, .09); }
  wicker(c = '#c79a5c') { return this.surf(c, L.wicker, .85, 0, 4, 4); }
  straw(c = '#dcb95c') { return this.surf(c, L.straw, 1, 0, 2, 2); }
  paper(c = '#f6f0e2') { return this.surf(c, L.plain, .95, 0, 1, 1); }
  leafy(c = '#4f9a3c') { return this.surf(c, L.plain, .62, 0, 1, 1, .1, 'd'); }
  cloth(c) { return this.surf(c, L.weave, .95, 0, 4, 4, 0, 'd'); } // thin two-sided fabric
  glow(c = '#ffd890', e = .8) { return this.surf(c, L.plain, .7, 0, 1, 1, 0, 'o', e); }
  glass(c = '#cfe8ee', a = .22) { return this.surf(c, L.plain, .06, 0, 1, 1, 0, 'g', 0, a); }

  // ---- transforms / parts ----------------------------------------------------------------------------------------
  /** Rigid placement (rotation order Y·X·Z) with optional uniform scale. */
  at(x, y, z, ...q) {
    const f0 = q.findIndex((e) => typeof e === 'function'), fn = q[f0], [ry = 0, rx = 0, rz = 0] = q.slice(0, f0), s = q[f0 + 1] ?? 1;
    const o = this.M, a = cos(ry), b = sin(ry), c = cos(rx), d = sin(rx), e = cos(rz), f = sin(rz);
    const R = [a * e + b * d * f, -a * f + b * d * e, b * c, c * f, c * e, -d, -b * e + a * d * f, b * f + a * d * e, a * c].map((v) => v * s);
    const N = new Array(12);
    for (let i = 0; i < 3; i++) {
      const p = o[i * 4], q = o[i * 4 + 1], r = o[i * 4 + 2];
      N[i * 4] = p * R[0] + q * R[3] + r * R[6]; N[i * 4 + 1] = p * R[1] + q * R[4] + r * R[7]; N[i * 4 + 2] = p * R[2] + q * R[5] + r * R[8];
      N[i * 4 + 3] = p * x + q * y + r * z + o[i * 4 + 3];
    }
    this.M = N; fn(this); this.M = o; return this;
  }
  /** Movable / switchable range. pivot in template space. opt.lit: its emissive byte is switched by state. */
  part(name, pivot, fn, opt = {}) {
    const p = { name, pivot, ...opt, rg: {} }, b = this.b;
    for (const t in b) p.rg[t] = [b[t].p.length / 3, 0, b[t].i.length, 0];
    fn(this);
    for (const t in b) { p.rg[t][1] = b[t].p.length / 3; p.rg[t][3] = b[t].i.length; if (p.rg[t][1] === p.rg[t][0]) delete p.rg[t]; }
    this.parts.push(p); return this;
  }
  lit(name, fn) { return this.part(name, null, fn, { lit: true }); }
  /** Loose things standing on a surface: skipped when another furniture item stands at that spot. */
  deco(x, z, r, fn) { return this.part('decor', null, () => this.lo(fn, .8), { decor: [x, z, r] }); }
  /** Build small or mostly hidden things with fewer segments. */
  lo(fn, f = .6) { const q = this.q; this.q = q * f; fn(this); this.q = q; return this; }

  /** fx sprite: see fx.js for types. ori: 'y' cylindrical billboard, 's' spherical, 'q' oriented quad facing +z of the current frame, 'h' horizontal quad */
  sprite(group, type, x, y, z, w, h, { color = '#fff', a = 1, ph, ori = 'y', p = 0 } = {}) {
    const m = this.M, T = (a, b, c) => [m[0] * a + m[1] * b + m[2] * c + m[3], m[4] * a + m[5] * b + m[6] * c + m[7], m[8] * a + m[9] * b + m[10] * c + m[11]];
    let q;
    if (ori === 'q') q = [T(x - w / 2, y, z), T(x + w / 2, y, z), T(x + w / 2, y + h, z), T(x - w / 2, y + h, z)];
    else if (ori === 'h') q = [T(x - w / 2, y, z + h / 2), T(x + w / 2, y, z + h / 2), T(x + w / 2, y, z - h / 2), T(x - w / 2, y, z - h / 2)];
    else { const c = T(x, y, z); q = [c, c, c, c]; }
    this.fx.push({ group, type, q, w, h, color: rgb(color), a, ph: ph ?? this.r() * 10, ori: ori === 'y' ? 0 : ori === 's' ? 1 : 2, p }); return this;
  }

  // ---- vertex sink -----------------------------------------------------------------------------------------------
  begin() { this.k = this.jit ? 1 + (this.r() - .5) * 2 * this.jit : 1; this.ou = this.r(); this.ov = this.r(); this.B = this.b[this.tg]; return this.B.p.length / 3; }
  v(x, y, z, nx, ny, nz, u, v, k = 1) {
    const m = this.M, B = this.B, c = this.col, s = this.sf, f = this.k * k;
    B.p.push(m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11]);
    let a = m[0] * nx + m[1] * ny + m[2] * nz, b = m[4] * nx + m[5] * ny + m[6] * nz, d = m[8] * nx + m[9] * ny + m[10] * nz;
    const q = hypot(a, b, d); if (q < 1e-7) { a = d = 0; b = 1; } const l = 127 / (q < 1e-7 ? 1 : q); B.n.push(a * l, b * l, d * l, 0);
    B.t.push(u, v); B.c.push(min(255, c[0] * f), min(255, c[1] * f), min(255, c[2] * f), this.a); B.s.push(s[0], s[1], s[2], s[3]);
  }
  /** Box-projected uv for a face normal axis; grain runs along axis g (0,1,2). */
  uv(ax, g, x, y, z) {
    let u, v;
    if (ax === 0) { u = g === 1 ? y : z; v = g === 1 ? z : y; } else if (ax === 1) { u = g === 2 ? z : x; v = g === 2 ? x : z; } else { u = g === 1 ? y : x; v = g === 1 ? x : y; }
    return [u * this.us + this.ou, v * this.vs + this.ov];
  }

  // ---- primitives ------------------------------------------------------------------------------------------------
  /** Bevelled box. r = bevel size (normals are smoothed over the bevel, so it reads as a rounded edge). g = grain axis. */
  box(x, y, z, w, h, d, r = .008, g = w >= h && w >= d ? 0 : h >= d ? 1 : 2) {
    if (r < .0065 || max(w, h, d) < .075 || (r < .0101 && this.q < .8)) return this.slab(x, y, z, w, h, d, 'xXyYzZ', g); // bevel would be under a pixel
    const s = this.begin(), H = [w / 2, h / 2, d / 2]; y += h / 2;
    r = min(r, H[0] * .95, H[1] * .95, H[2] * .95);
    for (const [sx, sy, sz, a] of BV) {
      const px = sx * (a === 0 ? H[0] : H[0] - r), py = sy * (a === 1 ? H[1] : H[1] - r), pz = sz * (a === 2 ? H[2] : H[2] - r);
      const [u, v] = this.uv(a, g, px, py, pz);
      this.v(x + px, y + py, z + pz, a === 0 ? sx : 0, a === 1 ? sy : 0, a === 2 ? sz : 0, u, v);
    }
    for (const i of BI) this.B.i.push(s + i);
    return this;
  }
  /** Front-only bevelled tile facing +z (bricks, stones, buttons): 10 triangles. */
  tile(x, y, z, w, h, b = .012, f = 1, g = 0) {
    this.begin(); const B = this.B, s = B.p.length / 3, a = w / 2, c = h / 2; y += c; const U = (p, q) => (g ? [q * this.us + this.ou, p * this.vs + this.ov] : [p * this.us + this.ou, q * this.vs + this.ov]);
    for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const p = i * (a - b), q = j * (c - b); this.v(x + p, y + q, z, i * .12, j * .12, 1, ...U(p, q)); }
    for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const p = i * a, q = j * c; this.v(x + p, y + q, z - b * f, i * .7, j * .7, .35, ...U(p, q), .82); }
    B.i.push(s, s + 1, s + 2, s, s + 2, s + 3); for (let i = 0; i < 4; i++) { const n = (i + 1) % 4; B.i.push(s + 4 + i, s + 4 + n, s + n, s + 4 + i, s + n, s + i); } return this;
  }
  /** Cheap flat box: faces is a subset of 'xXyYzZ' (upper case = positive side). */
  slab(x, y, z, w, h, d, faces = 'xXYZ', g = w >= h && w >= d ? 0 : h >= d ? 1 : 2) {
    this.begin(); const a = w / 2, b = h, c = d / 2, B = this.B;
    const f = (q, nx, ny, nz, ax) => { const s = B.p.length / 3; for (const [px, py, pz] of q) { const [u, v] = this.uv(ax, g, px, py, pz); this.v(x + px, y + py, z + pz, nx, ny, nz, u, v); } B.i.push(s, s + 1, s + 2, s, s + 2, s + 3); };
    for (const e of faces) {
      if (e === 'Z') f([[-a, 0, c], [a, 0, c], [a, b, c], [-a, b, c]], 0, 0, 1, 2);
      else if (e === 'z') f([[a, 0, -c], [-a, 0, -c], [-a, b, -c], [a, b, -c]], 0, 0, -1, 2);
      else if (e === 'X') f([[a, 0, c], [a, 0, -c], [a, b, -c], [a, b, c]], 1, 0, 0, 0);
      else if (e === 'x') f([[-a, 0, -c], [-a, 0, c], [-a, b, c], [-a, b, -c]], -1, 0, 0, 0);
      else if (e === 'Y') f([[-a, b, c], [a, b, c], [a, b, -c], [-a, b, -c]], 0, 1, 0, 1);
      else f([[-a, 0, -c], [a, 0, -c], [a, 0, c], [-a, 0, c]], 0, -1, 0, 1);
    }
    return this;
  }
  /** Surface of revolution. prof: [[radius, y]...] walked so that the outside is on the right (bottom → top for outer walls). */
  lathe(x, y, z, prof, { s = 16, a0 = 0, a1 = TAU, sx = 1, sz = 1, hard = .72, uvw = 0 } = {}) {
    this.begin(); s = this.seg(s); const B = this.B, n = prof.length;
    const N = []; for (let i = 0; i < n - 1; i++) { const dr = prof[i + 1][0] - prof[i][0], dy = prof[i + 1][1] - prof[i][1], l = hypot(dr, dy) || 1; N.push([dy / l, -dr / l]); }
    const ring = (i, nn, len, flat) => {
      const st = B.p.length / 3, [r, py] = prof[i];
      for (let j = 0; j <= s; j++) {
        const a = a0 + (a1 - a0) * j / s, c = sin(a), e = cos(a);
        const u = uvw ? j / s * uvw : flat ? c * r * sx * this.us + this.ou : len * this.us + this.ou, v = uvw ? len : flat ? e * r * sz * this.vs + this.ov : a * .12 * this.vs + this.ov;
        this.v(x + c * r * sx, y + py, z + e * r * sz, nn[0] * c / sx, nn[1], nn[0] * e / sz, u, v);
      } return st;
    };
    let prev = -1, len = 0;
    for (let i = 0; i < n - 1; i++) {
      const flat = abs(N[i][1]) > .97, isF = (q) => !!N[q] && abs(N[q][1]) > .97, smooth = (a, b) => isF(a) === isF(b) && N[a] && N[b] && N[a][0] * N[b][0] + N[a][1] * N[b][1] > hard;
      const nA = smooth(i - 1, i) ? [N[i][0] + N[i - 1][0], N[i][1] + N[i - 1][1]] : N[i];
      const a = i && smooth(i - 1, i) ? prev : ring(i, nA, len, flat);
      len += hypot(prof[i + 1][0] - prof[i][0], prof[i + 1][1] - prof[i][1]);
      const nB = smooth(i, i + 1) ? [N[i][0] + N[i + 1][0], N[i][1] + N[i + 1][1]] : N[i];
      const b = ring(i + 1, nB, len, flat); prev = b;
      for (let j = 0; j < s; j++) {
        if (prof[i][0] > 1e-5) B.i.push(a + j, a + j + 1, b + j);
        if (prof[i + 1][0] > 1e-5) B.i.push(a + j + 1, b + j + 1, b + j);
      }
    }
    return this;
  }
  /** Vertical (tapered) cylinder with bevelled rims. */
  cyl(x, y, z, r0, r1, h, { s = 14, b = min(.006, h * .3), cap = 3, ...o } = {}) {
    const p = []; b = min(b, r0 * .6 || b, r1 * .6 || b);
    if (cap & 1) p.push([0, 0], [r0 - b, 0]); p.push([r0, cap & 1 ? b : 0]);
    p.push([r1, cap & 2 ? h - b : h]); if (cap & 2) p.push([r1 - b, h], [0, h]);
    return this.lathe(x, y, z, p, { s, ...o });
  }
  ball(x, y, z, rx, ry = rx, rz = rx, s = 12) { return this.quadric(x, y, z, rx, ry, rz, 1, 1, s, max(4, floor(s * .55))); }
  /** Superellipsoid centred at x,y,z: e1 vertical, e2 horizontal squareness (1 = round, 0.2 = boxy). */
  quadric(x, y, z, rx, ry, rz, e1 = .5, e2 = .4, s = 16, n = 8, { y0 = -1, top = 0 } = {}) {
    this.begin(); s = this.seg(s); n = this.seg(n); const B = this.B, st = B.p.length / 3, f0 = y0 <= -1 ? -PI / 2 : Math.asin(sign(y0) * pow(abs(y0), 1 / e1));
    for (let i = 0; i <= n; i++) {
      const f = f0 + (PI / 2 - f0) * i / n, cf = max(0, cos(f)), sf = sin(f), R = pow(cf, e1), Y = spow(sf, e1);
      const NR = pow(cf, 2 - e1), NY = spow(sf, 2 - e1);
      for (let j = 0; j <= s; j++) {
        const t = TAU * j / s, ct = cos(t), sn = sin(t), X = R * spow(sn, e2), Z = R * spow(ct, e2);
        const px = X * rx, py = Y * ry + (top ? top * (1 - X * X) * (1 - Z * Z) * (Y > 0 ? 1 : 0) : 0), pz = Z * rz;
        const nx = NR * spow(sn, 2 - e2) / rx, ny = NY / ry + (NR < 1e-4 ? sign(Y) * 1e-3 : 0), nz = NR * spow(ct, 2 - e2) / rz;
        const l = hypot(nx, ny, nz) || 1, U = abs(ny / l) > .6 ? [px, pz] : abs(nx / l) > abs(nz / l) ? [pz, py] : [px, py];
        this.v(x + px, y + py, z + pz, nx, ny, nz, U[0] * this.us + this.ou, U[1] * this.vs + this.ov);
      }
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < s; j++) {
      const a = st + i * (s + 1) + j, b = a + s + 1;
      if (i || y0 > -1) B.i.push(a, a + 1, b); if (i < n - 1) B.i.push(a + 1, b + 1, b);
    }
    return this;
  }
  /** Upholstered cushion (y = bottom). seam: colour of the piping or false. */
  cush(x, y, z, w, h, d, { e1 = .55, e2 = .28, seam, s = 16, n = 7 } = {}) {
    this.quadric(x, y + h / 2, z, w / 2, h / 2, d / 2, e1, e2, s, n);
    if (seam) { const o = this.save(); this.col = rgb(seam); this.loop(x, y + h / 2, z, w / 2 - .001, d / 2 - .001, e2, .006); this.load(o); }
    return this;
  }
  save() { return [this.tg, this.col, this.a, this.sf, this.us, this.vs, this.jit]; }
  load(o) { [this.tg, this.col, this.a, this.sf, this.us, this.vs, this.jit] = o; return this; }
  /** Horizontal superelliptic ring tube (piping, rims). */
  loop(x, y, z, rx, rz, e = 1, r = .006, s = 18, t = 4) {
    const p = []; s = this.seg(s); for (let i = 0; i < s; i++) { const a = TAU * i / s; p.push([x + rx * spow(sin(a), e), y, z + rz * spow(cos(a), e)]); }
    return this.tube(p, r, t, { closed: true });
  }
  /** Throw pillow standing in the xy plane, centred, thickness t, pinched corners. */
  pillow(x, y, z, w, h, t, { seam, n = 5 } = {}) {
    this.begin(); n = this.seg(n); const B = this.B;
    for (const sd of [1, -1]) {
      const st = B.p.length / 3, P = [];
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
        const u = -cos(PI * i / n), v = -cos(PI * j / n), k = 1 - .06 * (1 - v * v) * u * u, q = 1 - .06 * (1 - u * u) * v * v;
        P.push([u * w / 2 * k, v * h / 2 * q, sd * t / 2 * pow((1 - u * u) * (1 - v * v), .42), u, v]);
      }
      for (const [px, py, pz, u, v] of P) { const f = max(.08, (1 - u * u) * (1 - v * v)); this.v(x + px, y + py, z + pz, u * .9 * (1 - f) , v * .9 * (1 - f), sd * (.25 + f), px * this.us + .5, py * this.vs + .5, .86 + .14 * f); }
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = st + j * (n + 1) + i, b = a + n + 1; sd > 0 ? B.i.push(a, a + 1, b, a + 1, b + 1, b) : B.i.push(a, b, a + 1, a + 1, b, b + 1); }
    }
    if (seam) { // piping follows the pinched outline
      const o = this.save(), p = [], e = (u, v) => p.push([x + u * w / 2 * (1 - .06 * (1 - v * v) * u * u), y + v * h / 2 * (1 - .06 * (1 - u * u) * v * v), z]); this.col = rgb(seam);
      for (const t of [-1, -.4, .4]) e(t, -1); for (const t of [-1, -.4, .4]) e(1, t); for (const t of [1, .4, -.4]) e(t, 1); for (const t of [1, .4, -.4]) e(-1, t); this.tube(p, .005, 4, { closed: true }); this.load(o);
    }
    return this;
  }
  /** Tube along points; r number or fn(t). */
  tube(pts, r, s = 6, { closed = false, cap = true } = {}) {
    this.begin(); s = max(3, Math.round(s * (this.q < .8 ? .75 : 1))); if (typeof r === 'number') s = min(s, r < .0065 ? 3 : r < .0105 ? 4 : r < .0145 ? 5 : 99); const B = this.B, n = pts.length, st = B.p.length / 3;
    const R = typeof r === 'function' ? r : () => r; let U = null, len = 0; const m = closed ? n + 1 : n;
    const T = (i) => { const a = closed ? pts[(i - 1 + n) % n] : pts[max(0, i - 1)], b = closed ? pts[(i + 1) % n] : pts[min(n - 1, i + 1)]; const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = hypot(...d) || 1; return [d[0] / l, d[1] / l, d[2] / l]; };
    const ringN = [];
    for (let i = 0; i < m; i++) {
      const p = pts[i % n], t = T(i % n);
      if (!U) U = abs(t[1]) > .9 ? [1, 0, 0] : [0, 1, 0];
      const d = U[0] * t[0] + U[1] * t[1] + U[2] * t[2]; U = [U[0] - t[0] * d, U[1] - t[1] * d, U[2] - t[2] * d]; const l = hypot(...U) || 1; U = [U[0] / l, U[1] / l, U[2] / l];
      const V = [t[1] * U[2] - t[2] * U[1], t[2] * U[0] - t[0] * U[2], t[0] * U[1] - t[1] * U[0]], rr = R(i / (m - 1));
      if (i) { const q = pts[(i - 1) % n]; len += hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); }
      for (let j = 0; j <= s; j++) { const a = TAU * j / s, c = cos(a), e = sin(a), nx = U[0] * c + V[0] * e, ny = U[1] * c + V[1] * e, nz = U[2] * c + V[2] * e; this.v(p[0] + nx * rr, p[1] + ny * rr, p[2] + nz * rr, nx, ny, nz, len * this.us + this.ou, j / s * .08 * this.vs + this.ov); }
      ringN.push(t);
    }
    for (let i = 0; i < m - 1; i++) for (let j = 0; j < s; j++) { const a = st + i * (s + 1) + j, b = a + s + 1; B.i.push(a, a + 1, b, a + 1, b + 1, b); }
    if (cap && !closed) for (const e of [0, n - 1]) if (R(e ? 1 : 0) > .006) {
      const t = ringN[e], g = e ? 1 : -1, c = B.p.length / 3, p = pts[e], b0 = st + e * (s + 1), rr = R(e ? 1 : 0) * .55;
      this.v(p[0] + t[0] * rr * g, p[1] + t[1] * rr * g, p[2] + t[2] * rr * g, t[0] * g, t[1] * g, t[2] * g, 0, 0);
      for (let j = 0; j < s; j++) g > 0 ? B.i.push(b0 + j, b0 + j + 1, c) : B.i.push(b0 + j + 1, b0 + j, c);
    }
    return this;
  }
  /** Straight rod. */
  rod(a, b, r, s = 8, r2) { return this.tube([a, b], r2 === undefined ? r : (t) => r + (r2 - r) * t, s); }
  /** Square bar between two points (for slanted legs, braces). */
  bar(a, b, w, d = w, r = .006) {
    const v = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = hypot(...v), ry = Math.atan2(v[0], v[2]), rx = Math.acos(max(-1, min(1, v[1] / l)));
    return this.at(a[0], a[1], a[2], ry, rx, 0, () => this.at(0, 0, 0, -ry * (abs(rx) < .5 ? 1 : 0), 0, 0, () => this.box(0, 0, 0, w, l, d, r, 1)));
  }
  /** Extruded polygon: pts ccw in the xy plane, from z0 to z1, bevel b. smooth: threshold cos for rounded outlines. */
  prism(pts, z0, z1, b = .008, { hard = .6, back = true, g = 0 } = {}) {
    this.begin(); const B = this.B, n = pts.length; let area = 0;
    for (let i = 0; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; area += p[0] * q[1] - q[0] * p[1]; }
    if (area < 0) pts = pts.slice().reverse();
    const E = pts.map((p, i) => { const q = pts[(i + 1) % n], dx = q[0] - p[0], dy = q[1] - p[1], l = hypot(dx, dy) || 1; return [dy / l, -dx / l]; });
    const In = pts.map((p, i) => { const a = E[(i - 1 + n) % n], c = E[i], k = max(.35, 1 + a[0] * c[0] + a[1] * c[1]); return [p[0] - (a[0] + c[0]) / k * b, p[1] - (a[1] + c[1]) / k * b]; });
    const tr = ShapeUtils.triangulateShape(In.map((p) => new Vector2(p[0], p[1])), []);
    const uv = (x, y) => (g ? [y * this.us + this.ou, x * this.vs + this.ov] : [x * this.us + this.ou, y * this.vs + this.ov]);
    const f = B.p.length / 3; for (const p of In) this.v(p[0], p[1], z1, 0, 0, 1, ...uv(...p)); for (const t of tr) B.i.push(f + t[0], f + t[1], f + t[2]);
    const k = B.p.length / 3; for (const p of In) this.v(p[0], p[1], z0, 0, 0, -1, ...uv(...p)); if (back) for (const t of tr) B.i.push(k + t[0], k + t[2], k + t[1]);
    let len = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, a = E[(i - 1 + n) % n], c = E[i], d = E[j], p = pts[i], q = pts[j];
      const nA = a[0] * c[0] + a[1] * c[1] > hard ? [a[0] + c[0], a[1] + c[1]] : c, nB = d[0] * c[0] + d[1] * c[1] > hard ? [d[0] + c[0], d[1] + c[1]] : c;
      const s = B.p.length / 3, l = hypot(q[0] - p[0], q[1] - p[1]), U = (e, z) => [(len + e) * this.us + this.ou, z * this.vs + this.ov];
      this.v(p[0], p[1], z1 - b, nA[0], nA[1], 0, ...U(0, z1)); this.v(q[0], q[1], z1 - b, nB[0], nB[1], 0, ...U(l, z1));
      this.v(p[0], p[1], z0 + b, nA[0], nA[1], 0, ...U(0, z0)); this.v(q[0], q[1], z0 + b, nB[0], nB[1], 0, ...U(l, z0)); len += l;
      B.i.push(s + 2, s + 3, s + 1, s + 2, s + 1, s, s, s + 1, f + j, s, f + j, f + i, s + 3, s + 2, k + i, s + 3, k + i, k + j);
    }
    return this;
  }
  /** Parametric surface: fn(u,v)→[x,y,z], u,v in 0..1. Normal = dv × du flipped by opt.flip. uw,vw: size in metres for uv. */
  sheet(fn, nu, nv, { uw = 1, vw = 1, flip = false, uvr = null, shade } = {}) {
    this.begin(); nu = max(1, Math.round(nu * (this.q < .8 ? .7 : 1))); nv = max(1, Math.round(nv * (this.q < .8 ? .7 : 1))); const B = this.B, st = B.p.length / 3, P = [];
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) P.push(fn(i / nu, j / nv));
    const at = (i, j) => P[max(0, min(nv, j)) * (nu + 1) + max(0, min(nu, i))];
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const a = at(i - 1, j), b = at(i + 1, j), c = at(i, j - 1), d = at(i, j + 1), p = at(i, j);
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - c[0], vy = d[1] - c[1], vz = d[2] - c[2], f = flip ? -1 : 1;
      const u = i / nu, v = j / nv;
      this.v(p[0], p[1], p[2], (uy * vz - uz * vy) * f, (uz * vx - ux * vz) * f, (ux * vy - uy * vx) * f,
        uvr ? uvr[0] + (uvr[2] - uvr[0]) * u : u * uw * this.us, uvr ? uvr[1] + (uvr[3] - uvr[1]) * v : v * vw * this.vs, shade ? shade(u, v) : 1);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = st + j * (nu + 1) + i, b = a + nu + 1; flip ? B.i.push(a, b, a + 1, a + 1, b, b + 1) : B.i.push(a, a + 1, b, a + 1, b + 1, b); }
    return this;
  }
  /** Picture quad facing +z: atlas = [layer,u0,v0,u1,v1] (v0 = bottom). Centre x, bottom y. */
  img(x, y, z, w, h, [layer, u0, v0, u1, v1], { c = '#fff', rough = .7, emis = 0, horiz = false } = {}) {
    this.surf(c, layer, rough, 0, 1, 1, 0, 'o', emis); this.begin(); const B = this.B, s = B.p.length / 3;
    if (horiz) for (const [a, b, u, v] of [[-1, 1, u0, v0], [1, 1, u1, v0], [1, -1, u1, v1], [-1, -1, u0, v1]]) this.v(x + a * w / 2, y, z + b * h / 2, 0, 1, 0, u, v);
    else for (const [a, b, u, v] of [[-1, 0, u0, v0], [1, 0, u1, v0], [1, 1, u1, v1], [-1, 1, u0, v1]]) this.v(x + a * w / 2, y + b * h, z, 0, 0, 1, u, v);
    B.i.push(s, s + 1, s + 2, s, s + 2, s + 3); return this;
  }
  /** Curved leaf blade starting at (x,y,z): yaw around y, pitch up from horizontal, bending down by `bend` radians along its length. */
  leaf(x, y, z, yaw, pitch, len, wid, { bend = .8, fold = .35, n = 4, tip = .5, c2 } = {}) {
    this.begin(); n = max(2, Math.round(n * (this.q < .8 ? .7 : 1))); const B = this.B, st = B.p.length / 3, sy = sin(yaw), cy = cos(yaw);
    let r = 0, h = 0, a = pitch; const base = this.col, tipc = c2 ? rgb(c2) : lum(base, 1.18);
    for (let i = 0; i <= n; i++) {
      const t = i / n, w = wid / 2 * (i === n ? 0 : pow(sin(PI * pow(min(1, t * .93 + .07), tip + .25)), .75)), up = [-sin(a) * sy, cos(a), -sin(a) * cy], px = cy, pz = -sy;
      this.col = mix(base, tipc, t);
      const f = fold * w, cx = x + sy * r, cyy = y + h, cz = z + cy * r;
      this.v(cx, cyy, cz, up[0], up[1] + .3, up[2], 0, t, .82);
      if (i < n) for (const s of [-1, 1]) this.v(cx + px * w * s + up[0] * f, cyy + up[1] * f, cz + pz * w * s + up[2] * f, up[0] - s * px * .45, up[1] + .3, up[2] - s * pz * .45, s, t);
      if (i < n) { r += cos(a) * len / n; h += sin(a) * len / n; a -= bend / n; }
    }
    this.col = base;
    for (let i = 0; i < n; i++) {
      const o = st + i * 3, e = i === n - 1; // o centre, o+1 left, o+2 right
      if (e) B.i.push(o, o + 1, o + 3, o, o + 3, o + 2);
      else B.i.push(o, o + 1, o + 3, o + 1, o + 4, o + 3, o, o + 3, o + 2, o + 2, o + 3, o + 5);
    }
    return this;
  }
  /** Rounded petal (5 vertices): yaw, pitch from horizontal, slightly cupped. */
  petal(x, y, z, yaw, pitch, len, wid, c2) {
    this.begin(); const B = this.B, s = B.p.length / 3, sy = sin(yaw), cy = cos(yaw), cp = cos(pitch), sp = sin(pitch), base = this.col, tip = c2 ? rgb(c2) : lum(base, 1.25), nx = -sp * sy, nz = -sp * cy;
    for (const [t, w, h] of [[0, 0, 0], [.55, -.5, .1], [.55, .5, .1], [1, -.24, .04], [1, .24, .04]]) { this.col = t > .9 ? tip : t ? mix(base, tip, .45) : lum(base, .75); const r = t * len * cp - h * len * sp, q = t * len * sp + h * len * cp; this.v(x + sy * r + cy * w * wid, y + q, z + cy * r - sy * w * wid, nx, cp + .35, nz, w, t); }
    this.col = base; B.i.push(s, s + 1, s + 2, s + 1, s + 3, s + 2, s + 2, s + 3, s + 4); return this;
  }
}

/** Rounded rectangle outline (ccw), for prism(). r: radius or [bl,br,tr,tl]. */
export function rrect(x, y, w, h, r, n = 3) {
  const R = Array.isArray(r) ? r : [r, r, r, r], o = [], c = [[x - w / 2, y, PI, 1, 1], [x + w / 2, y, PI * 1.5, -1, 1], [x + w / 2, y + h, 0, -1, -1], [x - w / 2, y + h, PI / 2, 1, -1]];
  c.forEach(([cx, cy, a, sx, sy], i) => { const q = R[i]; if (q < .001) return o.push([cx, cy]); for (let j = 0; j <= n; j++) { const t = a + PI / 2 * j / n; o.push([cx + sx * q + cos(t) * q, cy + sy * q + sin(t) * q]); } });
  return o;
}
/** Panel with an arched top: rises from h0 at the sides to h in the middle. */
export function archPts(x, y, w, h0, h, n = 10, p = 2) {
  const o = [[x - w / 2, y], [x + w / 2, y]];
  for (let i = 0; i <= n; i++) { const t = 1 - 2 * i / n; o.push([x + t * w / 2, y + h0 + (h - h0) * (1 - pow(abs(t), p))]); }
  return o;
}
