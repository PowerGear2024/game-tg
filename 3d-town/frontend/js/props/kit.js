/** Geometry kit: every prop is written with these primitives and lands in one vertex format shared by one material.
 *  Attributes: position, normal, uv (metres, or sign-atlas uv), color, aMat(rough, metal, emissive, detail), aFx(paint, sway, always-lit, flow). */
import * as THREE from 'three';
import { rng } from '../lib/shared.js';

export const DETAIL = { none: 0, wood: 1, stone: 2, cloth: 3, worn: 4, sign: 5 };
const _c = new THREE.Color();
const cache = new Map();
/** Surface description. o: r roughness, m metal, d detail, e emissive, always (lit by day too), paint (takes the instance colour), layer 'solid'|'clear', sway, flow, a alpha */
export function mat(color, o = {}) {
  const key = color + JSON.stringify(o);
  let m = cache.get(key);
  if (!m) {
    _c.set(color);
    m = { cr: _c.r, cg: _c.g, cb: _c.b, r: 0.8, m: 0, d: 0, e: 0, always: 0, paint: 0, layer: 'solid', sway: 0, flow: 0, ds: 0.5, j: 0.05, ...o };
    cache.set(key, m);
  }
  return m;
}
export const wood = (c = '#8a5a34', o) => mat(c, { r: 0.78, d: DETAIL.wood, j: 0.1, ...o });
export const stone = (c = '#a39a8c', o) => mat(c, { r: 0.9, d: DETAIL.stone, j: 0.08, ...o });
export const iron = (c = '#2b2d33', o) => mat(c, { r: 0.45, m: 0.35, d: DETAIL.worn, j: 0.03, ...o });
export const paint = (c = '#c9402f', o) => mat(c, { r: 0.42, d: DETAIL.worn, j: 0.03, ...o });
export const cloth = (c = '#e8e0d0', o) => mat(c, { r: 0.95, d: DETAIL.cloth, j: 0.04, ...o });
export const plain = (c, o) => mat(c, { r: 0.7, j: 0.05, ...o });
export const glow = (c = '#ffc46b', e = 0.55, o) => mat(c, { r: 0.35, e, j: 0, ...o });
export const glass = (c = '#bfe0ec', o) => mat(c, { r: 0.08, m: 0, layer: 'clear', j: 0, ...o });
export const leafm = (c = '#5d9a3a', o) => mat(c, { r: 0.75, j: 0.14, sway: 0.03, ...o });

class Buf {
  constructor() { this.p = []; this.n = []; this.t = []; this.c = []; this.m = []; this.f = []; this.i = []; }
  get count() { return this.p.length / 3; }
  /** Drop vertices no triangle uses (faces skipped at range). */
  _tight() {
    const n = this.count, to = new Int32Array(n).fill(-1); let k = 0; for (const i of this.i) if (to[i] < 0) to[i] = k++; if (k === n) return;
    for (const [q, s] of [['p', 3], ['n', 3], ['t', 2], ['c', 3], ['m', 4], ['f', 4]]) { const A = this[q], B = new Array(k * s); for (let i = 0; i < n; i++) if (to[i] >= 0) for (let j = 0; j < s; j++) B[to[i] * s + j] = A[i * s + j]; this[q] = B; }
    for (let i = 0; i < this.i.length; i++) this.i[i] = to[this.i[i]];
  }
  geometry() {
    this._tight(); const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.p), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.n), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.t), 2));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.c), 3));
    g.setAttribute('aMat', new THREE.BufferAttribute(new Uint8Array(this.m), 4, true));
    g.setAttribute('aFx', new THREE.BufferAttribute(new Uint8Array(this.f), 4, true));
    g.setIndex(this.i);
    g.computeBoundingBox(); g.computeBoundingSphere();
    return g;
  }
}

const _m = new THREE.Matrix4(), _l = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const U8 = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));

export class Kit {
  /** signs: SignAtlas used by text(). */
  constructor({ lod = 0, seed = 1, signs = null, winter = false, bare = false } = {}) { // bare: the snow shader leaves it alone (things lying on top of the snow)
    this.bare = bare; // lod 3 = the lod-2 model with only what is visible from 55 m on (merged chunks)
    this.winter = !!winter; this.far = lod > 2; if (this.far) lod = 2; this.lod = lod; this.signs = signs; this.R = rng(seed);
    this.solid = new Buf(); this.clear = new Buf();
    this.stack = [new THREE.Matrix4()]; this.movers = []; this.lights = []; this.emitters = [];
    this.aoH = 0.45; this.ao = 0.74; this.minVis = this.far ? 0.21 : [0, 0.045, 0.13][lod];
  }
  // --- transforms
  push(at = [0, 0, 0], rot = [0, 0, 0], s = 1) {
    this._local({ at, rot, s }); this.stack.push(new THREE.Matrix4().multiplyMatrices(this.top, _l)); return this;
  }
  pop() { this.stack.pop(); return this; }
  get top() { return this.stack[this.stack.length - 1]; }
  /** Scoped transform. */
  g(at, rot, fn, s = 1) { this.push(at, rot || [0, 0, 0], s); fn(this); this.pop(); return this; }
  /** Repeat fn around y. */
  ring(n, fn, r0 = 0) { for (let i = 0; i < n; i++) { this.push([0, 0, 0], [0, r0 + (i / n) * Math.PI * 2, 0]); fn(i, this); this.pop(); } return this; }
  _local(o) {
    const a = o.at || [0, 0, 0], r = o.rot || [0, 0, 0], s = o.s ?? 1;
    _q.setFromEuler(_e.set(r[0], r[1], r[2], o.order || 'YXZ'));
    Array.isArray(s) ? _s.set(s[0], s[1], s[2]) : _s.set(s, s, s);
    _l.compose(_p.set(a[0], a[1], a[2]), _q, _s);
    return _l;
  }
  /** Animated part: fn draws around the pivot. */
  mover(name, at, fn, extra = {}) {
    if (this.bake) return extra.driver ? this : this.g(at, null, fn);
    const save = [this.solid, this.clear, this.stack, this.ao];
    this.solid = new Buf(); this.clear = new Buf(); this.stack = [new THREE.Matrix4()]; this.ao = 1;
    fn(this);
    const pivot = new THREE.Matrix4().multiplyMatrices(save[2][save[2].length - 1], _m.makeTranslation(at[0], at[1], at[2]));
    this.movers.push({ name, pivot, solid: this.solid, clear: this.clear, ...extra });
    [this.solid, this.clear, this.stack, this.ao] = save;
    return this;
  }
  light(at, o = {}) { const v = V(at).applyMatrix4(this.top); this.lights.push({ pos: v, color: '#ffb866', intensity: 1, range: 9, halo: 1, ...o }); return this; }
  emitter(kind, at, o = {}) { this.emitters.push({ kind, pos: V(at).applyMatrix4(this.top), ...o }); return this; }

  // --- core emit
  _skip(a, b, c, o) {
    if (o.keep || this.minVis === 0) return false;
    const s = [Math.abs(a), Math.abs(b), Math.abs(c)].sort((x, y) => y - x);
    return Math.sqrt(s[0] * s[1]) < this.minVis || (this.lod === 2 && s[1] < (this.far ? 0.06 : 0.035));
  }
  _begin(m, o) {
    this.buf = m.layer === 'clear' ? this.clear : this.solid;
    this._m = new THREE.Matrix4().multiplyMatrices(this.top, this._local(o));
    this._nm = new THREE.Matrix3().getNormalMatrix(this._m);
    const j = 1 + (this.R() - 0.5) * 2 * (o.j ?? m.j), h = (this.R() - 0.5) * (o.j ?? m.j) * 0.5;
    this._col = [m.cr * j * (1 + h), m.cg * j, m.cb * j * (1 - h)];
    this._mat = m; this._ou = this.R() * 7; this._ov = this.R() * 7; if (m.flow) this._ou = this._ov = 0;
    this._sway = o.sway; this._flipDet = m.layer === 'solid' && this._m.determinant() < 0;
    this._base = this.buf.count;
  }
  _v(x, y, z, nx, ny, nz, u, v, shade = 1, sway) {
    const b = this.buf, m = this._mat, e = this._m.elements, n = this._nm.elements, c = this._col;
    const wx = e[0] * x + e[4] * y + e[8] * z + e[12], wy = e[1] * x + e[5] * y + e[9] * z + e[13], wz = e[2] * x + e[6] * y + e[10] * z + e[14];
    let ax = n[0] * nx + n[3] * ny + n[6] * nz, ay = n[1] * nx + n[4] * ny + n[7] * nz, az = n[2] * nx + n[5] * ny + n[8] * nz;
    const l = Math.hypot(ax, ay, az) || 1; ax /= l; ay /= l; az /= l;
    let k = shade;
    if (this.ao < 1 && m.layer === 'solid' && !m.e) { const t = Math.max(0, Math.min(1, wy / this.aoH)); k *= this.ao + (1 - this.ao) * t * (2 - t); if (ay < -0.5) k *= 0.8; }
    b.p.push(wx, wy, wz); b.n.push(ax, ay, az); b.t.push(u, v);
    b.c.push(c[0] * k, c[1] * k, c[2] * k);
    b.m.push(U8(m.r), U8(m.m), U8(m.e), m.d * 32);
    b.f.push(U8(m.paint), U8(sway ?? this._sway ?? m.sway), U8(m.always), this.bare && m.layer === 'solid' ? 255 : U8(m.flow));
    return b.count - 1;
  }
  _t(a, b, c) { this._flipDet ? this.buf.i.push(a, c, b) : this.buf.i.push(a, b, c); }
  _q4(a, b, c, d) { this._t(a, b, c); this._t(a, c, d); }

  // --- primitives (origin = bottom centre unless c:true)
  /** o: at, rot, b bevel, c centred, tx/tz top taper factors, irr corner irregularity, face uv along the longest side */
  box(w, h, d, m, o = {}) {
    if (this._skip(w, h, d, o)) return this;
    this._begin(m, o);
    const mn = Math.min(w, h, d), b = this.lod > 0 ? 0 : Math.min(o.b ?? Math.min(0.022, mn * 0.22), mn * 0.49);
    const y0 = o.c ? -h / 2 : 0, W = w / 2, H = h / 2, D = d / 2, tx = o.tx ?? 1, tz = o.tz ?? 1, irr = o.irr || 0;
    const pts = [];
    for (let i = 0; i < 8; i++) {
      const sx = i & 1 ? 1 : -1, sy = i & 2 ? 1 : -1, sz = i & 4 ? 1 : -1, kx = sy > 0 ? tx : 1, kz = sy > 0 ? tz : 1;
      const jx = irr * (this.R() - 0.5), jy = irr * (this.R() - 0.5), jz = irr * (this.R() - 0.5);
      const P = (ax, ay, az) => [ax * kx + jx, ay + H + y0 + jy, az * kz + jz];
      pts.push([P(sx * W, sy * (H - b), sz * (D - b)), P(sx * (W - b), sy * H, sz * (D - b)), P(sx * (W - b), sy * (H - b), sz * D)]);
    }
    const ax = w >= h && w >= d ? 0 : h >= d ? 1 : 2; // grain axis
    const face = (axis, s, ids, skipB) => {
      const nn = [0, 0, 0]; nn[axis] = s;
      const out = ids.map((id) => {
        const q = pts[id][axis], rest = [0, 1, 2].filter((k) => k !== axis);
        const ua = rest.includes(ax) ? ax : rest[0], va = rest.find((k) => k !== ua);
        return this._v(q[0], q[1], q[2], nn[0], nn[1], nn[2], q[ua] + this._ou, q[va] + this._ov);
      });
      if (!skipB) this._q4(...out);
      return out;
    };
    let skip = o.skip || '';
    if (this.lod === 2 && !o.irr3) { const t = this.far ? 0.12 : 0.055, f = [[Math.min(h, d), 'xX'], [Math.min(w, d), 'yY'], [Math.min(w, h), 'zZ']], big = Math.max(f[0][0], f[1][0], f[2][0]); for (const [q, s] of f) if (q < t && q < big * 0.75) skip += s; } // slivers are invisible at range
    const X1 = face(0, 1, [1, 3, 7, 5], skip.includes('x')), X0 = face(0, -1, [0, 4, 6, 2], skip.includes('X'));
    const Y1 = face(1, 1, [2, 6, 7, 3], skip.includes('y')), Y0 = face(1, -1, [0, 1, 5, 4], skip.includes('Y') || (o.floor && this.lod > 0));
    const Z1 = face(2, 1, [4, 5, 7, 6], skip.includes('z')), Z0 = face(2, -1, [0, 2, 3, 1], skip.includes('Z'));
    if (b > 0) {
      const at = [[], [], []]; // vertex index per axis per corner
      [[0, X1, [1, 3, 7, 5]], [0, X0, [0, 4, 6, 2]], [1, Y1, [2, 6, 7, 3]], [1, Y0, [0, 1, 5, 4]], [2, Z1, [4, 5, 7, 6]], [2, Z0, [0, 2, 3, 1]]].forEach(([a, vs, ids]) => ids.forEach((id, k) => { at[a][id] = vs[k]; }));
      const edge = (a1, a2, c0, c1, fl) => { const q = [at[a1][c0], at[a2][c0], at[a2][c1], at[a1][c1]]; fl ? this._q4(...q) : this._q4(q[3], q[2], q[1], q[0]); };
      for (const [c0, c1] of [[0, 4], [1, 5], [2, 6], [3, 7]]) { const sx = c0 & 1, sy = (c0 >> 1) & 1; edge(0, 1, c0, c1, !(sx ^ sy)); }
      for (const [c0, c1] of [[0, 2], [1, 3], [4, 6], [5, 7]]) { const sx = c0 & 1, sz = (c0 >> 2) & 1; edge(0, 2, c0, c1, !!(sx ^ sz)); }
      for (const [c0, c1] of [[0, 1], [2, 3], [4, 5], [6, 7]]) { const sy = (c0 >> 1) & 1, sz = (c0 >> 2) & 1; edge(1, 2, c0, c1, !(sy ^ sz)); }
      for (let i = 0; i < 8; i++) { const s = (i & 1 ? 1 : -1) * (i & 2 ? 1 : -1) * (i & 4 ? 1 : -1); s > 0 ? this._t(at[0][i], at[1][i], at[2][i]) : this._t(at[0][i], at[2][i], at[1][i]); }
    }
    return this;
  }
  /** Beam between two points, section w (sideways) × h. */
  bar(a, b, w, h, m, o = {}) {
    const p = V(a), q = V(b), d = q.clone().sub(p), L = d.length();
    const yaw = Math.atan2(d.x, d.z), pitch = -Math.asin(Math.max(-1, Math.min(1, d.y / L)));
    return this.g([(p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2], [pitch, yaw, o.roll || 0], () => this.box(w, h, L + (o.ext || 0), m, { ...o, at: [0, 0, 0], c: true, rot: undefined }));
  }
  _seg(s) { return this.lod === 0 ? s : this.lod === 1 ? Math.max(6, Math.round(s * 0.55)) : Math.max(4, Math.round(s * (this.far ? 0.26 : s >= 26 ? 0.6 : 0.34))); }
  cyl(r0, r1, h, m, o = {}) {
    const b = this.lod ? 0 : o.b ?? Math.min(0.012, h * 0.2, Math.max(r0, r1) * 0.2), pr = [];
    if (!o.open) pr.push([0, 0]);
    if (b) pr.push([r0 - b, 0], [r0, b], [r1, h - b], [r1 - b, h]); else pr.push([r0, 0], [r1, h]);
    if (!o.open && r1 > 0.001) pr.push([0, h]);
    return this.lathe(pr, m, { seg: 12, ...o, h });
  }
  /** Horizontal rod between two points (round section). */
  rod(a, b, r, m, o = {}) { return this.tube([a, b], r, m, o); }
  /** profile [[r,y]..] bottom→top; smooth where the angle is shallow. */
  lathe(prof, m, o = {}) {
    let R = 0, y0 = 1e9, y1 = -1e9;
    for (const [r, y] of prof) { R = Math.max(R, r); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    if (this._skip(R * 2, y1 - y0, R * 2, o)) return this;
    const s = o.s && Array.isArray(o.s) ? o.s : null;
    this._begin(m, { ...o, s: s || o.s });
    const n = this._seg(o.seg || 14), arc = o.arc || Math.PI * 2, a0 = o.a0 || 0, dy = o.c ? -(y0 + y1) / 2 : 0;
    const segs = [];
    for (let i = 0; i < prof.length - 1; i++) { const dr = prof[i + 1][0] - prof[i][0], d = prof[i + 1][1] - prof[i][1], l = Math.hypot(dr, d); if (l > 1e-6) segs.push({ a: prof[i], b: prof[i + 1], nr: d / l, ny: -dr / l, l }); }
    let vlen = 0;
    const crease = o.crease ?? 0.72;
    for (let i = 0; i < segs.length; i++) {
      const g = segs[i], P = segs[i - 1], N = segs[i + 1];
      const na = P && P.nr * g.nr + P.ny * g.ny > crease ? [P.nr + g.nr, P.ny + g.ny] : [g.nr, g.ny];
      const nb = N && N.nr * g.nr + N.ny * g.ny > crease ? [N.nr + g.nr, N.ny + g.ny] : [g.nr, g.ny];
      const base = this.buf.count, vert = Math.abs(g.nr) > 0.5;
      for (let k = 0; k <= n; k++) {
        const a = a0 + (k / n) * arc, c = Math.cos(a), t = Math.sin(a);
        for (const [p, nn, vv] of [[g.a, na, vlen], [g.b, nb, vlen + g.l]]) {
          const u = vert ? (o.grainY ? vv : a * R) : p[0] * c, v = vert ? (o.grainY ? a * R : vv) : p[0] * t;
          const sh = o.shade ? o.shade(p, a) : 1;
          this._v(p[0] * t, p[1] + dy, p[0] * c, nn[0] * t, nn[1], nn[0] * c, u + this._ou, v + this._ov, sh);
        }
      }
      for (let k = 0; k < n; k++) { const q = base + k * 2; if (g.a[0] > 1e-5) this._t(q, q + 2, q + (g.b[0] > 1e-5 ? 3 : 1)); if (g.b[0] > 1e-5) this._t(q, q + 3, q + 1); }
      vlen += g.l;
    }
    return this;
  }
  /** Solid ring with rectangular section, axis y. */
  hoop(ri, ro, h, m, o = {}) { const b = this.lod ? 0 : Math.min(o.b ?? 0.01, h * 0.3, (ro - ri) * 0.3); return this.lathe(b ? [[ro - b, 0], [ro, b], [ro, h - b], [ro - b, h], [ri, h], [ri, 0], [ro - b, 0]] : [[ro, 0], [ro, h], [ri, h], [ri, 0], [ro, 0]], m, { seg: 20, ...o }); }
  sphere(r, m, o = {}) {
    const n = this.lod === 0 ? o.rings || 8 : this.lod === 1 ? 5 : 3, pr = [], a0 = o.half ? 0 : -Math.PI / 2;
    for (let i = 0; i <= n; i++) { const a = a0 + (i / n) * (Math.PI / 2 - a0); pr.push([Math.cos(a) * r, Math.sin(a) * r]); }
    pr[pr.length - 1][0] = 0; if (!o.half) pr[0][0] = 0;
    return this.lathe(pr, m, { seg: 12, crease: -1, ...o, c: false });
  }
  /** Bent bar / rope / pipe through points. o: curve subdivisions, closed, r1 end radius, seg, flat [w,h] rectangular */
  tube(points, r, m, o = {}) {
    let len = 0; for (let i = 1; i < points.length; i++) len += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1], points[i][2] - points[i - 1][2]);
    if (!o.keep && this.minVis && Math.sqrt(len * r * 2) < this.minVis) return this;
    if (this.lod === 2 && r < (this.far ? 0.02 : 0.012) && !o.keep) return this;
    this._begin(m, o);
    let P = points.map(V);
    if (o.curve && P.length > 2) { const c = new THREE.CatmullRomCurve3(P, !!o.closed, 'centripetal'); P = c.getPoints(Math.max(2, Math.round((P.length - 1) * o.curve * [1, 0.6, 0.35][this.lod]))); if (o.closed) P.pop(); }
    const n = P.length, seg = Math.max(3, this._seg(o.seg || 7)), closed = !!o.closed;
    const T = P.map((p, i) => { const a = closed ? P[(i - 1 + n) % n] : P[Math.max(0, i - 1)], b = closed ? P[(i + 1) % n] : P[Math.min(n - 1, i + 1)]; return b.clone().sub(a).normalize(); });
    let N = new THREE.Vector3(0, 1, 0); if (Math.abs(T[0].y) > 0.9) N.set(1, 0, 0);
    N.sub(T[0].clone().multiplyScalar(N.dot(T[0]))).normalize();
    const base = this.buf.count; let L = 0;
    for (let i = 0; i < n + (closed ? 1 : 0); i++) {
      const k = i % n; if (i) { L += P[k].distanceTo(P[(k - 1 + n) % n]); N = N.clone().sub(T[k].clone().multiplyScalar(N.dot(T[k]))).normalize(); }
      const B = T[k].clone().cross(N), rr = o.r1 != null ? r + (o.r1 - r) * (i / (n - 1)) : r;
      for (let j = 0; j <= seg; j++) { const a = (j / seg) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), x = N.x * c + B.x * s, y = N.y * c + B.y * s, z = N.z * c + B.z * s; this._v(P[k].x + x * rr, P[k].y + y * rr, P[k].z + z * rr, x, y, z, L + this._ou, a * rr + this._ov); }
    }
    const m2 = n + (closed ? 1 : 0);
    for (let i = 0; i < m2 - 1; i++) for (let j = 0; j < seg; j++) { const a = base + i * (seg + 1) + j, b = a + seg + 1; this._q4(a, a + 1, b + 1, b); }
    if (!closed && !o.open) for (const e of [0, n - 1]) { const d = e ? 1 : -1, t = T[e], c0 = this._v(P[e].x, P[e].y, P[e].z, t.x * d, t.y * d, t.z * d, 0, 0), st = base + e * (seg + 1), ring = [];
      for (let j = 0; j <= seg; j++) { const q = (st + j) * 3, bp = this.buf; bp.p.push(bp.p[q], bp.p[q + 1], bp.p[q + 2]); const c3 = c0 * 3; bp.n.push(bp.n[c3], bp.n[c3 + 1], bp.n[c3 + 2]); bp.t.push(0, 0); bp.c.push(bp.c[q], bp.c[q + 1], bp.c[q + 2]); for (let w = 0; w < 4; w++) { bp.m.push(bp.m[c0 * 4 + w]); bp.f.push(bp.f[c0 * 4 + w]); } ring.push(bp.count - 1); }
      for (let j = 0; j < seg; j++) d > 0 ? this._t(c0, ring[j], ring[j + 1]) : this._t(c0, ring[j + 1], ring[j]); }
    return this;
  }
  /** Extrude an xy polygon (ccw) along z, centred on z=0. o: smooth (angle cos), uvRot */
  slab(pts, depth, m, o = {}) {
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    if (this._skip(x1 - x0, y1 - y0, depth, o)) return this;
    this._begin(m, o);
    const v2 = pts.map((p) => new THREE.Vector2(p[0], p[1])); if (THREE.ShapeUtils.isClockWise(v2)) v2.reverse();
    const b = this.lod || !o.b ? 0 : o.b, D = depth / 2, tris = THREE.ShapeUtils.triangulateShape(v2, []), n = v2.length, vert = y1 - y0 > x1 - x0;
    const en = v2.map((p, i) => { const q = v2[(i + 1) % n], l = p.distanceTo(q) || 1; return [(q.y - p.y) / l, -(q.x - p.x) / l]; });
    const inset = b ? v2.map((p, i) => { const a = en[(i - 1 + n) % n], c = en[i], mx = a[0] + c[0], my = a[1] + c[1], k = b / Math.max(0.3, (mx * mx + my * my) / 2); return new THREE.Vector2(p.x - mx * k, p.y - my * k); }) : v2;
    const uv = (x, y) => (vert ? [y + this._ou, x + this._ov] : [x + this._ou, y + this._ov]);
    for (const s of o.oneSide ? [1] : [1, -1]) { const ids = inset.map((p) => this._v(p.x, p.y, s * D, 0, 0, s, ...uv(p.x, p.y))); for (const [i, j, k] of tris) s > 0 ? this._t(ids[i], ids[j], ids[k]) : this._t(ids[i], ids[k], ids[j]); }
    let run = 0;
    const sm = o.smooth ?? 0.8, pn = (i, j) => { const a = en[i], c = en[j]; return a[0] * c[0] + a[1] * c[1] > sm ? [a[0] + c[0], a[1] + c[1]] : a; };
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, l = v2[i].distanceTo(v2[j]), na = pn(i, (i - 1 + n) % n), nb = pn(i, j), rows = b ? [[inset, D, 0.7], [v2, D - b, 0], [v2, -D + b, 0], [inset, -D, -0.7]] : [[v2, D, 0], [v2, -D, 0]];
      const ids = rows.map(([q, z, nz]) => [this._v(q[i].x, q[i].y, z, na[0], na[1], nz, run + this._ou, z + this._ov), this._v(q[j].x, q[j].y, z, nb[0], nb[1], nz, run + l + this._ou, z + this._ov)]);
      for (let k = 0; k < ids.length - 1; k++) this._q4(ids[k][0], ids[k + 1][0], ids[k + 1][1], ids[k][1]);
      run += l;
    }
    return this;
  }
  /** Parametric surface f(u,v)->[x,y,z]; normals computed. o: double, sway(u,v)->0..1, shade(u,v), uv(u,v), closedU, flip, size (for lod skip) */
  sheet(f, nu, nv, m, o = {}) {
    if (o.size && this.minVis && o.size < this.minVis && !o.keep) return this;
    const nU = this.lod === 0 ? nu : Math.max(o.minU || 1, Math.round(nu * (this.lod === 1 ? 0.6 : 0.35))), nV = this.lod === 0 ? nv : Math.max(o.minV || 1, Math.round(nv * (this.lod === 1 ? 0.6 : 0.35)));
    this._begin(m, o);
    const P = [], e = 1e-3, W = nU + 1;
    for (let j = 0; j <= nV; j++) for (let i = 0; i <= nU; i++) P.push(f(i / nU, j / nV));
    const N = P.map((_, k) => {
      const i = k % W, j = (k / W) | 0, cl = o.closedU, a = P[j * W + (i ? i - 1 : cl ? nU - 1 : 0)], b = P[j * W + (i < nU ? i + 1 : cl ? 1 : nU)], c = P[Math.max(0, j - 1) * W + i], d = P[Math.min(nV, j + 1) * W + i];
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - c[0], vy = d[1] - c[1], vz = d[2] - c[2];
      const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], l = Math.hypot(...n); return l < e * e ? [0, 1, 0] : [n[0] / l, n[1] / l, n[2] / l];
    });
    for (const s of o.double ? [1, -1] : [o.flip ? -1 : 1]) {
      const base = this.buf.count;
      P.forEach((p, k) => { const u = (k % W) / nU, v = ((k / W) | 0) / nV, t = o.uv ? o.uv(u, v) : [u * (o.lu || 1), v * (o.lv || 1)]; const off = o.double ? 0.002 * s : 0;
        this._v(p[0] + N[k][0] * off, p[1] + N[k][1] * off, p[2] + N[k][2] * off, N[k][0] * s, N[k][1] * s, N[k][2] * s, t[0], t[1], o.shade ? o.shade(u, v) : 1, o.swayF ? o.swayF(u, v) : undefined); });
      for (let j = 0; j < nV; j++) for (let i = 0; i < nU; i++) { const a = base + j * W + i, b = a + 1, c = b + W, d = a + W; s > 0 ? this._q4(a, b, c, d) : this._q4(a, d, c, b); }
    }
    return this;
  }
  /** Rounded body lofted along z. sections: {z,w,y0,y1,r,tw?,x?}; n points per corner. caps closed. */
  hull(sec, m, o = {}) {
    const n = this.lod ? (this.lod === 1 ? 2 : 1) : o.n || 4, ring = [];
    const mk = (s) => { const out = [], W = s.w / 2, H = (s.y1 - s.y0) / 2, cy = (s.y0 + s.y1) / 2, r = Math.min(s.r, W * 0.99, H * 0.99), rb = Math.min(s.rb ?? r, W * 0.99, H * 0.99), tw = s.tw ?? 1;
      for (const [sx, sy, a0] of [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]]) { const rr = sy > 0 ? r : rb; for (let i = 0; i <= n; i++) { const a = (a0 + i / n) * Math.PI / 2; const y = sy * (H - rr) + Math.sin(a) * rr, k = 1 + (tw - 1) * ((y / H + 1) / 2); out.push([(sx * (W - rr) + Math.cos(a) * rr) * k + (s.x || 0), cy + y, s.z]); } }
      return out; };
    const S = sec.map(mk), K = S[0].length; this._begin(m, o);
    // normals: ring tangent × length tangent
    const Nn = S.map((R, j) => R.map((p, i) => { const a = R[(i - 1 + K) % K], b = R[(i + 1) % K], c = S[Math.max(0, j - 1)][i], d = S[Math.min(S.length - 1, j + 1)][i];
      const ux = b[0] - a[0], uy = b[1] - a[1], vz = d[2] - c[2] || 1e-3, vx = d[0] - c[0], vy = d[1] - c[1]; const nx = uy * vz, ny = -ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1; return [nx / l, ny / l, nz / l]; }));
    S.forEach((R, j) => { const row = []; let run = 0; for (let i = 0; i <= K; i++) { const k = i % K, p = R[k]; if (i) run += Math.hypot(p[0] - R[(k - 1 + K) % K][0], p[1] - R[(k - 1 + K) % K][1]); row.push(this._v(p[0], p[1], p[2], ...Nn[j][k], p[2], run)); } ring.push(row); });
    for (let j = 0; j < ring.length - 1; j++) for (let i = 0; i < K; i++) this._q4(ring[j][i], ring[j][i + 1], ring[j + 1][i + 1], ring[j + 1][i]);
    if (!o.open) for (const e of [0, S.length - 1]) { const d = e ? 1 : -1, R = S[e]; let cx = 0, cy = 0; R.forEach((p) => { cx += p[0] / K; cy += p[1] / K; });
      const c = this._v(cx, cy, R[0][2], 0, 0, d, cx, cy), v = R.map((p, i) => { const nn = Nn[e][i]; return this._v(p[0], p[1], p[2], nn[0] * 0.5, nn[1] * 0.5, d, p[0], p[1]); });
      for (let i = 0; i < K; i++) d > 0 ? this._t(c, v[i], v[(i + 1) % K]) : this._t(c, v[(i + 1) % K], v[i]); }
    return this;
  }
  /** Rough boulder. */
  rock(r, m, o = {}) {
    if (this._skip(r * 2, r * 2, r * 2, o)) return this;
    this._begin(m, o);
    const g = new THREE.IcosahedronGeometry(r, this.lod === 0 ? o.detail ?? 1 : o.detail > 1 ? 1 : 0), p = g.attributes.position, seen = new Map(), irr = o.irr ?? 0.22;
    for (let i = 0; i < p.count; i++) { const k = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`; if (!seen.has(k)) seen.set(k, 1 + (this.R() - 0.5) * 2 * irr); const f = seen.get(k); p.setXYZ(i, p.getX(i) * f, p.getY(i) * f, p.getZ(i) * f); }
    g.computeVertexNormals(); const n = g.attributes.normal;
    for (let i = 0; i < p.count; i += 3) { const id = [0, 1, 2].map((k) => { const q = i + k, x = p.getX(q), y = p.getY(q), z = p.getZ(q), l = Math.hypot(x, y, z), s = o.smooth ?? 0; return this._v(x, y, z, n.getX(q) * (1 - s) + (x / l) * s, n.getY(q) * (1 - s) + (y / l) * s, n.getZ(q) * (1 - s) + (z / l) * s, x + z * 0.5, y + z * 0.5, o.top ? 0.85 + 0.25 * (y / r) : 1); }); this._t(...id); }
    g.dispose(); return this;
  }
  /** Printed panel facing +z. style: see SignAtlas.draw */
  text(label, w, h, o = {}) {
    if (!this.signs) return this;
    const m = mat('#ffffff', { r: o.r ?? 0.6, d: DETAIL.sign, j: 0, e: o.e || 0, always: o.always || 0 }), r = this.signs.get(label, w / h, o);
    this._begin(m, o);
    const poly = o.disc ? Array.from({ length: this._seg(24) }, (_, i, a = (i / this._seg(24)) * Math.PI * 2) => [Math.cos(a) / 2, Math.sin(a) / 2]) : o.poly || [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
    const ids = poly.map(([x, y]) => this._v(x * w, y * h, 0, 0, 0, 1, r.u0 + (r.u1 - r.u0) * (x + 0.5), r.v0 + (r.v1 - r.v0) * (y + 0.5)));
    for (let i = 1; i < ids.length - 1; i++) this._t(ids[0], ids[i], ids[i + 1]);
    return this;
  }

  // --- plants
  /** Leaf blade from p along dir, folded; normal hint n. */
  leaf(p, dir, len, w, m, o = {}) {
    if (this.winter) return this;
    if (!o.keep && this.lod && this.R() < (this.far ? 0.88 : [0, 0.35, 0.72][this.lod])) return this;
    const gl = this.lod ? 1 + this.lod * (this.far ? 0.5 : 0.3) : 1; len *= gl; w *= gl;
    this._begin(m, {}); const d = V(dir).normalize(), up = o.n ? V(o.n).normalize() : new THREE.Vector3(0, 1, 0);
    let s = d.clone().cross(up); if (s.lengthSq() < 1e-4) s.set(1, 0, 0); s.normalize().multiplyScalar(w / 2);
    const P = V(p), mid = P.clone().addScaledVector(d, len * 0.45), tip = P.clone().addScaledVector(d, len); tip.y -= len * (o.droop ?? 0.18); const f = up.clone().multiplyScalar(-w * 0.12);
    const n = up; const a = this._v(P.x, P.y, P.z, n.x, n.y, n.z, 0, 0, 0.72), b = this._v(mid.x + s.x - f.x, mid.y + s.y - f.y, mid.z + s.z - f.z, n.x + s.x * 4, n.y, n.z + s.z * 4, 0, 0), c = this._v(tip.x, tip.y, tip.z, n.x, n.y, n.z, 0, 0, 1.12), e = this._v(mid.x - s.x - f.x, mid.y - s.y - f.y, mid.z - s.z - f.z, n.x - s.x * 4, n.y, n.z - s.z * 4, 0, 0);
    this._t(a, b, c); this._t(a, c, e); if (o.double) { this._t(a, c, b); this._t(a, e, c); }
    return this;
  }
  /** Open blossom facing n. */
  flower(p, r, m, n = [0, 1, 0], o = {}) {
    if (this.winter) return this; // nothing blooms in the snow
    if (this.lod === 2 && !o.keep && this.R() < 0.35) return this;
    const N = V(n).normalize(), t = Math.abs(N.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0), A = t.clone().cross(N).normalize(), B = N.clone().cross(A), k = o.petals || 5, P = V(p), k0 = this.R() * 6;
    this._begin(m, {}); if (this.lod) r *= 1.2;
    const at = (a, rr, h) => [P.x + (A.x * Math.cos(a) + B.x * Math.sin(a)) * rr + N.x * h, P.y + (A.y * Math.cos(a) + B.y * Math.sin(a)) * rr + N.y * h, P.z + (A.z * Math.cos(a) + B.z * Math.sin(a)) * rr + N.z * h];
    if (this.lod === 2) { const q = [0, 1, 2, 3].map((i) => this._v(...at(k0 + i * 1.5708, r, 0), N.x, N.y, N.z, 0, 0)); this._q4(...q); return this; }
    const c = this._v(...at(0, 0, 0), N.x, N.y, N.z, 0, 0, 0.62);
    for (let i = 0; i < k; i++) { const a = k0 + (i / k) * 6.283, w = 3.0 / k; const x = this._v(...at(a - w, r * 0.72, r * 0.3), N.x, N.y, N.z, 0, 0, 0.95), y = this._v(...at(a, r, r * 0.22), N.x, N.y, N.z, 0, 0, 1.15), z = this._v(...at(a + w, r * 0.72, r * 0.3), N.x, N.y, N.z, 0, 0, 0.95); this._t(c, x, y); this._t(c, y, z); }
    if (this.lod === 0) { this._begin(o.eye || plain('#f6c33c', { sway: m.sway }), {}); const q = [0, 1, 2, 3].map((i) => this._v(...at(i * 1.57, r * 0.26, r * 0.22), N.x, N.y, N.z, 0, 0)); this._q4(...q); }
    return this;
  }
  /** Leafy mound with blossoms inside an ellipsoid. o: n leaves, flowers count, colors[], r flower radius */
  foliage(at, rx, ry, rz, o = {}) {
    if (this.winter) return this._bare(at, rx, ry, rz, o);
    const g = o.greens || ['#4f8a34', '#679f3d', '#3f7a30', '#7fb04a'], R = this.R, sw = o.sway ?? 0.05;
    this.rock(1, plain(o.core || '#3b6e2b', { r: 0.9, sway: sw * 0.5, j: 0.06 }), { at, s: [rx, ry, rz].map((q) => q * (this.lod ? 0.86 : 0.76)), irr: 0.12, smooth: 0.8, top: true, keep: true, detail: rx > 0.35 ? 2 : 1 });
    const pt = () => { const a = R() * 6.283, y = R.range(o.low ?? -0.15, 1), c = Math.sqrt(1 - y * y); return [Math.cos(a) * c, y, Math.sin(a) * c]; };
    const n = Math.round((o.n ?? 60) * (this.lod ? 1 : 2)), ls = (o.leaf ?? 0.09) * (this.lod ? 1 : 1.1);
    for (let i = 0; i < n; i++) { const d = pt(), p = [at[0] + d[0] * rx * 0.88, at[1] + d[1] * ry * 0.88, at[2] + d[2] * rz * 0.88], t = [d[0] + R.range(-0.7, 0.7), d[1] * 0.4 + R.range(-0.2, 0.7), d[2] + R.range(-0.7, 0.7)]; this.leaf(p, t, ls * R.range(0.8, 1.5), ls * R.range(0.55, 0.8), leafm(g[i % g.length], { sway: sw }), { n: [d[0], d[1] + 0.35, d[2]], double: !this.lod }); }
    const cs = o.colors || [];
    for (let i = 0; i < (o.flowers || 0); i++) { const d = pt(), c = cs[Math.floor(R() * cs.length)]; this.flower([at[0] + d[0] * rx * 1.02, at[1] + d[1] * ry * 1.02, at[2] + d[2] * rz * 1.02], (o.r ?? 0.045) * R.range(0.8, 1.25), plain(c, { sway: sw, j: 0.1 }), [d[0], d[1] + 0.3, d[2]]); }
    return this;
  }
  /** What a planting looks like under snow: tubs get a mound with fir sprigs and berry twigs, climbers bare stems, box trees stay green. */
  _bare(at, rx, ry, rz, o) {
    const R = this.R, SN = plain('#f3f7ff', { r: 0.85, j: 0.02 }), low = o.low ?? -0.15, L = this.lod; this.winter = false;
    if (low < -0.5 && o.flowers === 0) { this.foliage(at, rx, ry, rz, { ...o, greens: ['#35603a', '#2c5232', '#40693f'], core: '#27452c' }); this.sphere(1, SN, { at: [at[0], at[1] + ry * 0.62, at[2]], s: [rx * 0.8, ry * 0.5, rz * 0.8], seg: 10, rings: 5, half: true, keep: true }); }
    else if (low < -0.5) {
      const W = plain('#6b4a35', { r: 0.9, j: 0.12 }), n = [6, 4, 2][L]; for (let i = 0; i < n; i++) { const a = R() * 6.28, h = R.range(-0.8, 0.5), x = Math.cos(a) * rx, z = Math.sin(a) * rz, b = [at[0] + x * 0.7, at[1] + ry * h, at[2] + z * 0.7], e = [at[0] - x * R.range(0.1, 0.6), at[1] + ry * Math.min(1, h + R.range(0.7, 1.3)), at[2] - z * R.range(0.1, 0.6)]; this.tube([b, [at[0] + x * 0.9, (b[1] + e[1]) / 2, at[2] + z * 0.9], e], L === 2 ? 0.014 : 0.009, W, { seg: 4, r1: 0.004, keep: L < 2 || i === 0 }); if (L < 2 && i % 2) this._berries(e, 3); }
      this.sphere(1, SN, { at: [at[0], at[1] + ry * 0.55, at[2]], s: [rx * 0.55, Math.min(0.06, ry * 0.3), rz * 0.55], seg: 8, rings: 4, keep: L < 2 });
    } else {
      const h = Math.min(0.2, ry * 0.52), W = o.wide || 1, y = at[1] - 0.07; this.lathe([[0.98, 0], [0.95, h * 0.4], [0.8, h * 0.74], [0.52, h * 0.94], [0, h]], SN, { at: [at[0], y, at[2]], s: [rx * W, 1, rz], seg: 18, crease: -1, keep: true });
      const top = (x, z) => y + h * (1 - (x * x + z * z) * 0.75), n = [7, 5, 3][L], a0 = R() * 6.28;
      for (let i = 0; i < n; i++) { const a = a0 + i * 2.4, q = 0.12 + 0.4 * (i / n), x = Math.cos(a) * q, z = Math.sin(a) * q; this._sprig([at[0] + x * rx, top(x, z) - 0.02, at[2] + z * rz], [Math.cos(a), 0.62 - 0.3 * (i / n), Math.sin(a)], Math.max(0.17, Math.min(rx, rz) * R.range(0.75, 1))); }
      const m = [4, 3, 2][L]; for (let i = 0; i < m; i++) { const a = a0 + 1 + i * 1.9, x = Math.cos(a) * 0.3, z = Math.sin(a) * 0.3, b = [at[0] + x * rx, top(x, z) - 0.03, at[2] + z * rz], H = Math.max(0.2, ry * R.range(0.95, 1.4)), e = [b[0] + Math.cos(a) * H * 0.35, b[1] + H, b[2] + Math.sin(a) * H * 0.35]; this.tube([b, [b[0] + (e[0] - b[0]) * 0.3, b[1] + H * 0.55, b[2] + (e[2] - b[2]) * 0.3], e], L === 2 ? 0.012 : 0.007, plain('#6b3f30', { r: 0.9 }), { seg: 4, r1: 0.004, keep: true }); this._berries(e, [7, 5, 2][L], H); }
    }
    this.winter = true; return this;
  }
  /** Red berries down a twig from its tip. */
  _berries(e, n, H = 0.2) { const R = this.R, r = [0.017, 0.021, 0.034][this.lod]; for (let i = 0; i < n; i++) { const a = i * 2.4, d = 0.022 + 0.006 * i; this.sphere(r, plain(i % 3 ? '#d3212d' : '#b51522', { r: 0.35 }), { at: [e[0] + Math.cos(a) * d, e[1] - (i / n) * H * 0.55, e[2] + Math.sin(a) * d], seg: 6, rings: 4, keep: true }); } }
  /** Cut fir branch: stem and two rows of needles; sideways normals keep it green under the snow shader. */
  _sprig(b, dir, len) {
    const d = V(dir).normalize(), s = d.clone().cross(new THREE.Vector3(0, 1, 0)).normalize(), P = V(b), L = this.lod, n = [9, 5, 1][L], G = ['#2f5f3c', '#3b7048', '#28523a'], out = [d.x, 0.05, d.z];
    if (L < 2) this.tube([b, P.clone().addScaledVector(d, len).toArray()], 0.007, plain('#5c4031'), { seg: 4, r1: 0.003, keep: L < 1 });
    if (L === 2) { this.leaf(b, d.toArray(), len * 0.75, len * 0.32, plain(G[0], { r: 0.8 }), { n: out, double: true, keep: true, droop: 0.05 }); return; }
    for (let i = 0; i < n; i++) { const t = 0.12 + 0.85 * (i / n), q = P.clone().addScaledVector(d, len * t).toArray(), w = len * (0.42 - 0.26 * t); for (const k of [-1, 1]) this.leaf(q, [d.x * 0.8 + s.x * k, d.y * 0.8 + 0.06, d.z * 0.8 + s.z * k], w, L ? 0.05 : 0.032, plain(G[(i + (k > 0 ? 1 : 0)) % 3], { r: 0.8, j: 0.1 }), { n: out, double: true, keep: true, droop: 0.08 }); }
    this.leaf(P.clone().addScaledVector(d, len * 0.9).toArray(), d.toArray(), len * 0.2, 0.035, plain(G[1], { r: 0.8 }), { n: out, double: true, keep: true, droop: 0 });
  }
  /** Result as geometries. */
  build() { const it = this.buildSteps(); let s = it.next(); while (!s.done) s = it.next(); return s.value; }
  *buildSteps() {
    const pack = (b) => (b.i.length ? b.geometry() : null);
    const solid = pack(this.solid); yield; const clear = pack(this.clear), movers = []; for (const m of this.movers) { movers.push({ ...m, solid: pack(m.solid), clear: pack(m.clear) }); if (movers.length % 4 === 0) yield; }
    return { solid, clear, movers, lights: this.lights, emitters: this.emitters };
  }
}
