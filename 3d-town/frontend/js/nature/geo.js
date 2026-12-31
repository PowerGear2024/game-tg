/** Growable geometry with the foliage vertex layout (see material.js). */
import * as THREE from 'three';
import { uvOf } from './atlas.js';

export const PAL = { oak: 0, maple: 1, birch: 2, pine: 3, spruce: 4, willow: 5, apple: 6, cherry: 7, linden: 8, box: 9, shrub: 10, berry: 11, juniper: 12, herb: 13, fern: 14, grass: 15 };
/** uGrow slots: 0 = constant, 1..16 = leaf density of palette i-1, then seasonal growth of parts */
export const GROW = { none: 0, bare: 17, cherryBlossom: 18, appleBlossom: 19, fruit: 20, shrubFlower: 21, berries: 22, tulip: 23, rose: 24, daisy: 25, lavender: 26, sunflower: 27, pansy: 28, hydrangea: 29, aster: 30, herb: 31, winter: 32, flora: 33, snow: 34 };
/** Seasonal presence for whole batch objects (not leaf palettes): winter dress, warm-season plants */
export const SHOW = { winter: 31, flora: 32 };

const _c = new THREE.Color(), V = THREE.Vector3;
const _n = new V(), _t = new V(), _b = new V(), _p = new V(), _q = new V();
const ico = [0, 1, 2, 3, 4].map((d) => {
  const g = new THREE.IcosahedronGeometry(1, d), p = g.attributes.position, map = new Map(), v = [], f = [];
  for (let i = 0; i < p.count; i++) { const k = [p.getX(i), p.getY(i), p.getZ(i)].map((q) => q.toFixed(4)).join(); if (!map.has(k)) { map.set(k, v.length); v.push([p.getX(i), p.getY(i), p.getZ(i)]); } f.push(map.get(k)); }
  return { v, f };
});
export const icosphere = (d) => ico[d];

export class Geo {
  constructor() {
    this.pos = []; this.nor = []; this.uv = []; this.piv = []; this.A = []; this.B = []; this.col = []; this.idx = [];
    this.marks = {}; this.s = { pal: 0, grow: 0, mode: 0, rand: 0, ao: 1, sway: 0, flutter: 0, r: 1, g: 1, b: 1 };
    this.nf = null; this.aof = null; this.swayH = 0;
  }
  get count() { return this.pos.length / 3; }
  set(o) { Object.assign(this.s, o); return this; }
  color(hex, k = 1) { _c.set(hex); this.s.r = _c.r * k; this.s.g = _c.g * k; this.s.b = _c.b * k; return this; }
  /** nf(p) -> writes normal into n; aof(p) -> 0..1 */
  shade(nf, aof) { this.nf = nf; this.aof = aof; return this; }
  mark(name) { this.marks[name] = this.idx.length; return this; }
  v(x, y, z, nx, ny, nz, u, v, px, py, pz) {
    const s = this.s; _p.set(x, y, z);
    let ao = s.ao;
    if (this.nf) { _n.set(nx, ny, nz); this.nf(_p, _n); nx = _n.x; ny = _n.y; nz = _n.z; }
    if (this.aof) ao *= this.aof(_p);
    const sway = this.swayH ? Math.min(1, Math.max(0, y / this.swayH)) ** 1.6 : s.sway;
    this.pos.push(x, y, z); this.nor.push(nx, ny, nz); this.uv.push(u, v); this.piv.push(px ?? x, py ?? y, pz ?? z);
    this.A.push(s.pal, s.grow, s.mode, Math.round(s.rand * 255)); this.B.push(Math.round(Math.min(1, Math.max(0, ao)) * 255), Math.round(sway * 255), Math.round(s.flutter * 255), this.bb || 0);
    this.col.push(Math.min(255, s.r * 255), Math.min(255, s.g * 255), Math.min(255, s.b * 255));
    return this.count - 1;
  }
  /** Point every uv at the plain white tile */
  solid() { const [u0, v0, u1, v1] = uvOf('solid'); for (let i = 0; i < this.uv.length; i += 2) { this.uv[i] = (u0 + u1) / 2; this.uv[i + 1] = (v0 + v1) / 2; } return this; }
  tri(a, b, c) { this.idx.push(a, b, c); }
  /** Flat card facing dir n; anchor 0 = centred, 1 = grows from its bottom edge */
  card(cx, cy, cz, nx, ny, nz, roll, w, h, tile, { anchor = 0, up = null, dome = 0, bb = false } = {}) {
    const n = _q.set(nx, ny, nz).normalize();
    if (up) _b.copy(up).addScaledVector(n, -up.dot(n)).normalize(); else { _b.set(0, 1, 0); if (Math.abs(n.y) > 0.95) _b.set(0, 0, 1); _b.addScaledVector(n, -_b.dot(n)).normalize(); }
    if (roll) _b.applyAxisAngle(n, roll);
    _t.crossVectors(_b, n);
    const [u0, v0, u1, v1] = uvOf(tile), tx = _t.x, ty = _t.y, tz = _t.z, bx = _b.x, by = _b.y, bz = _b.z, X = n.x, Y = n.y, Z = n.z, i0 = this.count, y0 = anchor ? 0 : -0.5;
    for (const [i, j] of [[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]]) {
      const a = i * w, b = (j + y0) * h;
      if (bb) { const q = (Math.atan2(b, a) + roll) / (Math.PI * 2); this.bb = 1 + Math.round((q - Math.floor(q)) * 254); } // corner angle for camera-facing cards
      this.v(cx + tx * a + bx * b, cy + ty * a + by * b, cz + tz * a + bz * b, X, Y, Z, i < 0 ? u0 : u1, j ? v0 : v1, cx, cy, cz);
    }
    this.bb = 0;
    if (dome) { // 4-triangle dished card
      const b = (0.5 + y0) * h; this.v(cx + bx * b + X * dome, cy + by * b + Y * dome, cz + bz * b + Z * dome, X, Y, Z, (u0 + u1) / 2, (v0 + v1) / 2, cx, cy, cz);
      for (let i = 0; i < 4; i++) this.tri(i0 + i, i0 + (i + 1) % 4, i0 + 4);
    } else { this.tri(i0, i0 + 1, i0 + 2); this.tri(i0, i0 + 2, i0 + 3); }
    return this;
  }
  /** Card following a polyline [[x,y,z]...]; width direction = side vector */
  strip(pts, sx, sy, sz, w, tile, { taper = 1, flip = false, n = [0, 1, 0] } = {}) {
    const [u0, v0, u1, v1] = uvOf(tile), i0 = this.count, m = pts.length - 1, P = pts[0];
    pts.forEach(([x, y, z], i) => {
      const t = i / m, k = w * 0.5 * (1 + (taper - 1) * t), v = flip ? v0 + (v1 - v0) * t : v1 + (v0 - v1) * t;
      this.v(x - sx * k, y - sy * k, z - sz * k, ...n, u0, v, ...P); this.v(x + sx * k, y + sy * k, z + sz * k, ...n, u1, v, ...P);
      if (i) { const q = i0 + i * 2; this.tri(q - 2, q - 1, q + 1); this.tri(q - 2, q + 1, q); }
    });
    return this;
  }
  /** Tube through [x,y,z,r] points; flare(ang, i) scales the radius */
  tube(pts, sides, tile, { flare = null, uvLen = 1.2, cap = false } = {}) {
    const [u0, v0, u1, v1] = uvOf(tile), i0 = this.count, d = new V(), a = new V(), b = new V(), ref = new V(0.13, 0.05, 0.99); let len = 0;
    pts.forEach(([x, y, z, r], i) => {
      const p = pts[Math.max(0, i - 1)], q = pts[Math.min(pts.length - 1, i + 1)]; d.set(q[0] - p[0], q[1] - p[1], q[2] - p[2]).normalize();
      if (Math.abs(d.dot(ref)) > 0.9) ref.set(0.99, 0.05, 0.1);
      a.crossVectors(d, ref).normalize(); b.crossVectors(d, a);
      if (i) len += Math.hypot(x - pts[i - 1][0], y - pts[i - 1][1], z - pts[i - 1][2]);
      const m = (len / uvLen) % 2, f = m > 1 ? 2 - m : m; // mirrored repeat inside the tile
      for (let s = 0; s <= sides; s++) {
        const an = s / sides * Math.PI * 2, c = Math.cos(an), n = Math.sin(an), R = r * (flare ? flare(an, i) : 1);
        this.v(x + (a.x * c + b.x * n) * R, y + (a.y * c + b.y * n) * R, z + (a.z * c + b.z * n) * R, a.x * c + b.x * n, a.y * c + b.y * n, a.z * c + b.z * n, u0 + (u1 - u0) * s / sides, v0 + (v1 - v0) * f);
      }
      if (i) for (let s = 0; s < sides; s++) { const o = i0 + (i - 1) * (sides + 1) + s, e = o + sides + 1; this.tri(o, e, o + 1); this.tri(o + 1, e, e + 1); }
    });
    if (cap) { const o = i0 + (pts.length - 1) * (sides + 1); for (let s = 1; s < sides - 1; s++) this.tri(o, o + s + 1, o + s); }
    return this;
  }
  /** Icosphere deformed by fn(unit)->radius multiplier */
  blob(cx, cy, cz, rx, ry, rz, detail, tile, { fn = null, rep = 1, up = 0 } = {}) {
    const { v, f } = ico[detail], [u0, v0, u1, v1] = uvOf(tile), i0 = this.count;
    for (const [x, y, z] of v) {
      const k = fn ? fn(x, y, z) : 1, u = 0.5 + 0.5 * Math.sin((x * 1.7 + z * 0.9) * rep), w = 0.5 + 0.5 * Math.sin((y * 1.8 + z * 1.1 - x * 0.5) * rep);
      _n.set(x / rx, y / ry + up, z / rz).normalize(); this.v(cx + x * rx * k, cy + y * ry * k, cz + z * rz * k, _n.x, _n.y, _n.z, u0 + (u1 - u0) * u, v0 + (v1 - v0) * w, cx, cy, cz);
    }
    for (let i = 0; i < f.length; i += 3) this.tri(i0 + f[i], i0 + f[i + 1], i0 + f[i + 2]);
    return this;
  }
  /** Append another Geo (rotated around y, moved, scaled) */
  add(o, x = 0, y = 0, z = 0, rot = 0, s = 1, sy = s) {
    const c = Math.cos(rot), n = Math.sin(rot), i0 = this.count, P = o.pos, N = o.nor, Q = o.piv;
    for (let i = 0; i < P.length; i += 3) {
      this.pos.push(x + (P[i] * c + P[i + 2] * n) * s, y + P[i + 1] * sy, z + (-P[i] * n + P[i + 2] * c) * s);
      this.nor.push(N[i] * c + N[i + 2] * n, N[i + 1], -N[i] * n + N[i + 2] * c);
      this.piv.push(x + (Q[i] * c + Q[i + 2] * n) * s, y + Q[i + 1] * sy, z + (-Q[i] * n + Q[i + 2] * c) * s);
    }
    for (const k of ['uv', 'A', 'B', 'col']) for (let i = 0, a = o[k], t = this[k]; i < a.length; i++) t.push(a[i]);
    for (let i = 0; i < o.idx.length; i++) this.idx.push(o.idx[i] + i0);
    return this;
  }
  build() {
    const n = this.count, nor = new Int8Array(n * 4), col = new Uint8Array(n * 4), g = new THREE.BufferGeometry();
    for (let i = 0; i < n; i++) {
      const x = this.nor[i * 3], y = this.nor[i * 3 + 1], z = this.nor[i * 3 + 2], l = 127 / (Math.hypot(x, y, z) || 1); nor[i * 4] = x * l; nor[i * 4 + 1] = y * l; nor[i * 4 + 2] = z * l;
      for (let k = 0; k < 3; k++) col[i * 4 + k] = this.col[i * 3 + k]; col[i * 4 + 3] = 255;
    }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2)); g.setAttribute('aPivot', new THREE.BufferAttribute(new Float32Array(this.piv), 3));
    g.setAttribute('aA', new THREE.BufferAttribute(new Uint8Array(this.A), 4)); g.setAttribute('aB', new THREE.BufferAttribute(new Uint8Array(this.B), 4, true)); g.setAttribute('tintc', new THREE.BufferAttribute(col, 4, true));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(this.idx), 1));
    let r = 0; for (let i = 0; i < n * 3; i += 3) r = Math.max(r, Math.hypot(this.pos[i], this.pos[i + 1], this.pos[i + 2]));
    const top = this.pos.reduce((m, y, i) => (i % 3 === 1 ? Math.max(m, y) : m), 0);
    g.userData = { wood: this.marks.wood ?? 0, leaf: this.marks.leaf ?? this.idx.length, r, top };
    return g;
  }
}
