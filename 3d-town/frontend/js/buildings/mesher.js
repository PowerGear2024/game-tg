/** Growable packed geometry writer. All primitives work in the current local frame (origin + basis). */
import * as THREE from 'three';
import { SCALE } from './textures.js';

export const F = { CAP: 1, DOOR: 2, PANE: 4, LAMP: 8, ROOM: 16, SUMMER: 64, WINTER: 128, SNOW: 192 }; // SUMMER/WINTER/SNOW: seasonal plants, aux = when this piece changes
const _c = new THREE.Color();
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
/** Polygon normal from all edges: safe when the first points lie on one line. */
const newell = (p) => { let x = 0, y = 0, z = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; x += (a[1] - b[1]) * (a[2] + b[2]); y += (a[2] - b[2]) * (a[0] + b[0]); z += (a[0] - b[0]) * (a[1] + b[1]); } return norm([x, y, z]); };
export const V = { sub, cross, norm };

export class Mesher {
  constructor(cap = 6000) {
    this.n = 0; this.ni = 0; this.cap = cap; this.icap = cap * 2;
    this.pos = new Float32Array(cap * 3); this.nor = new Int8Array(cap * 4); this.uv = new Float32Array(cap * 2); this.col = new Uint8Array(cap * 4); this.meta = new Uint8Array(cap * 4); this.idx = new Uint32Array(this.icap);
    this.o = [0, 0, 0]; this.x = [1, 0, 0]; this.y = [0, 1, 0]; this.z = [0, 0, 1]; this.stack = [];
    this.layer = 0; this.group = 0; this.flags = 0; this.aux = 0; this.r = this.g = this.b = 1; this.ao = 1; this.seed = 1;
  }
  rand() { this.seed = (this.seed * 16807) % 2147483647; return this.seed / 2147483647; }
  grow(nv, ni) {
    if (this.n + nv > this.cap) {
      this.cap = Math.max(this.cap * 2, this.n + nv);
      const up = (a, k) => { const b = new a.constructor(this.cap * k); b.set(a); return b; };
      this.pos = up(this.pos, 3); this.nor = up(this.nor, 4); this.uv = up(this.uv, 2); this.col = up(this.col, 4); this.meta = up(this.meta, 4);
    }
    if (this.ni + ni > this.icap) { this.icap = Math.max(this.icap * 2, this.ni + ni); const b = new Uint32Array(this.icap); b.set(this.idx); this.idx = b; }
  }
  /** Surface: layer + tint; jitter varies brightness per call. */
  mat(layer, color, jitter = 0) {
    this.layer = layer; _c.set(color); const k = 1 + (jitter ? (this.rand() - 0.5) * 2 * jitter : 0);
    this.r = Math.min(255, Math.sqrt(_c.r * k) * 255); this.g = Math.min(255, Math.sqrt(_c.g * k) * 255); this.b = Math.min(255, Math.sqrt(_c.b * k) * 255); return this;
  }
  push() { this.stack.push(this.o, this.x, this.y, this.z); return this; }
  pop() { this.z = this.stack.pop(); this.y = this.stack.pop(); this.x = this.stack.pop(); this.o = this.stack.pop(); return this; }
  P(x, y, z) { const { o, x: a, y: b, z: c } = this; return [o[0] + a[0] * x + b[0] * y + c[0] * z, o[1] + a[1] * x + b[1] * y + c[1] * z, o[2] + a[2] * x + b[2] * y + c[2] * z]; }
  D(x, y, z) { const { x: a, y: b, z: c } = this; return [a[0] * x + b[0] * y + c[0] * z, a[1] * x + b[1] * y + c[1] * z, a[2] * x + b[2] * y + c[2] * z]; }
  move(x, y, z) { this.o = this.P(x, y, z); return this; }
  /** Rotate the frame about its own axis ('x' | 'y' | 'z'), right-handed. */
  rot(axis, a) {
    const c = Math.cos(a), s = Math.sin(a), mix = (p, q, u, v) => [p[0] * u + q[0] * v, p[1] * u + q[1] * v, p[2] * u + q[2] * v], { x, y, z } = this;
    if (axis === 'x') { this.y = mix(y, z, c, s); this.z = mix(z, y, c, -s); }
    else if (axis === 'y') { this.x = mix(x, z, c, -s); this.z = mix(z, x, c, s); }
    else { this.x = mix(x, y, c, s); this.y = mix(y, x, c, -s); }
    return this;
  }
  /** Raw vertex in world(building) space. */
  vert(p, n, u, v, ao = this.ao) {
    const i = this.n++, a = i * 3, b = i * 4, q = i * 2;
    this.pos[a] = p[0]; this.pos[a + 1] = p[1]; this.pos[a + 2] = p[2]; this.nor[b] = n[0] * 127; this.nor[b + 1] = n[1] * 127; this.nor[b + 2] = n[2] * 127;
    const s = SCALE[this.layer]; this.uv[q] = u / s[0]; this.uv[q + 1] = v / s[1];
    this.col[b] = this.r; this.col[b + 1] = this.g; this.col[b + 2] = this.b; this.col[b + 3] = Math.max(0, Math.min(255, ao * 255));
    this.meta[b] = this.layer; this.meta[b + 1] = this.group; this.meta[b + 2] = this.flags; this.meta[b + 3] = this.aux; return i;
  }
  tri3(a, b, c) { this.idx[this.ni++] = a; this.idx[this.ni++] = b; this.idx[this.ni++] = c; }
  /** Convex polygon given in building space, ccw seen from outside. uvs = [[u,v]..] metres; aos optional. */
  polyW(pts, uvs, aos, n) {
    const k = pts.length; if (k < 3) return; this.grow(k, (k - 2) * 3); n = n || newell(pts);
    const s = this.n; for (let i = 0; i < k; i++) this.vert(pts[i], n, uvs[i][0], uvs[i][1], aos ? aos[i] : this.ao); for (let i = 2; i < k; i++) this.tri3(s, s + i - 1, s + i);
  }
  /** Quad in the local frame, ccw from outside. uv = [u0,v0,u1,v1] (metres) mapped a→b along u, a→d along v; grain swaps axes. */
  quad(a, b, c, d, uv, aoLo = this.ao, aoHi = aoLo, swap = false) {
    this.grow(4, 6); const A = this.P(...a), B = this.P(...b), C = this.P(...c), D = this.P(...d); let n = cross(sub(B, A), sub(C, A)); if (n[0] * n[0] + n[1] * n[1] + n[2] * n[2] < 1e-14) n = cross(sub(C, A), sub(D, A)); n = norm(n);
    let [u0, v0, u1, v1] = uv || [0, 0, Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2])];
    const s = this.n;
    if (swap) { this.vert(A, n, v0, u0, aoLo); this.vert(B, n, v0, u1, aoLo); this.vert(C, n, v1, u1, aoHi); this.vert(D, n, v1, u0, aoHi); }
    else { this.vert(A, n, u0, v0, aoLo); this.vert(B, n, u1, v0, aoLo); this.vert(C, n, u1, v1, aoHi); this.vert(D, n, u0, v1, aoHi); }
    this.tri3(s, s + 1, s + 2); this.tri3(s, s + 2, s + 3);
  }
  /**
   * Box between two corners. o.skip: string of faces to omit ('l' -x, 'r' +x, 'b' -y, 't' +y, 'k' -z, 'f' +z).
   * o.bevel: chamfer of the front (+z) edges, or of all vertical+top edges when o.round. Wood grain follows the longest side.
   */
  box(x0, y0, z0, x1, y1, z1, o = {}) {
    const w = x1 - x0, h = y1 - y0, d = z1 - z0, sk = o.skip || '', u = this.rand() * 7, v = this.rand() * 5, long = o.grain || (w >= h && w >= d ? 'x' : h >= d ? 'y' : 'z'), lo = this.ao * (o.lo ?? 1), hi = this.ao;
    const c = o.bevel || 0;
    if (c) {
      const X0 = x0 + c, X1 = x1 - c, Y0 = y0 + c, Y1 = y1 - c, Z = z1 - c, g = long === 'y';
      this.quad([X0, Y0, z1], [X1, Y0, z1], [X1, Y1, z1], [X0, Y1, z1], [u, v, u + w, v + h], lo, hi, g);
      const e = [u, v, u + (g ? h : w), v + c * 1.4];
      this.quad([x0, y0, Z], [x1, y0, Z], [X1, Y0, z1], [X0, Y0, z1], [u, v, u + w, v + c], lo, lo, g); this.quad([X0, Y1, z1], [X1, Y1, z1], [x1, y1, Z], [x0, y1, Z], [u, v + h, u + w, v + h + c], hi, hi, g);
      this.quad([x0, y0, Z], [X0, Y0, z1], [X0, Y1, z1], [x0, y1, Z], [u, v, u + c, v + h], lo, hi, g); this.quad([X1, Y0, z1], [x1, y0, Z], [x1, y1, Z], [X1, Y1, z1], [u + w, v, u + w + c, v + h], lo, hi, g); void e;
      z1 = Z;
    } else if (!sk.includes('f')) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [u, v, u + w, v + h], lo, hi, long === 'y');
    const D = z1 - z0;
    if (!sk.includes('k')) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [u, v, u + w, v + h], lo, hi, long === 'y');
    if (!sk.includes('l')) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [u, v, u + D, v + h], lo, hi, long === 'y');
    if (!sk.includes('r')) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [u, v, u + D, v + h], lo, hi, long === 'y');
    if (!sk.includes('t')) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [u, v, u + w, v + D], hi, hi, long === 'z');
    if (!sk.includes('b')) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [u, v, u + w, v + D], lo * 0.8, lo * 0.8, long === 'z');
  }
  /** Fully chamfered block centred at the frame origin (stones, posts). */
  block(w, h, d, c, o = {}) {
    const sk = o.skip || '', u = this.rand() * 7, v = this.rand() * 5, x = w / 2, y = h / 2, z = d / 2, a = x - c, b = y - c, e = z - c, q = (p0, p1, p2, p3, uw, vh, s) => this.quad(p0, p1, p2, p3, [u, v, u + uw, v + vh], this.ao, this.ao, s), g = o.grain === 'y';
    if (!sk.includes('f')) q([-a, -b, z], [a, -b, z], [a, b, z], [-a, b, z], w, h, g); if (!sk.includes('k')) q([a, -b, -z], [-a, -b, -z], [-a, b, -z], [a, b, -z], w, h, g);
    if (!sk.includes('l')) q([-x, -b, -e], [-x, -b, e], [-x, b, e], [-x, b, -e], d, h, g); if (!sk.includes('r')) q([x, -b, e], [x, -b, -e], [x, b, -e], [x, b, e], d, h, g);
    if (!sk.includes('t')) q([-a, y, e], [a, y, e], [a, y, -e], [-a, y, -e], w, d); if (!sk.includes('b')) q([-a, -y, -e], [a, -y, -e], [a, -y, e], [-a, -y, e], w, d);
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) { if (sk.includes(sx > 0 ? 'r' : 'l') || sk.includes(sz > 0 ? 'f' : 'k')) continue; const p = [sx * a, sz * z], r = [sx * x, sz * e]; const A = sx * sz > 0 ? p : r, B = sx * sz > 0 ? r : p; q([A[0], -b, A[1]], [B[0], -b, B[1]], [B[0], b, B[1]], [A[0], b, A[1]], c, h, g); }
    for (const s of [1, -1]) {
      if (sk.includes(s > 0 ? 't' : 'b')) continue;
      const E = [[[-a, s * b, z], [a, s * b, z], [a, s * y, e], [-a, s * y, e]], [[x, s * b, e], [x, s * b, -e], [a, s * y, -e], [a, s * y, e]], [[a, s * b, -z], [-a, s * b, -z], [-a, s * y, -e], [a, s * y, -e]], [[-x, s * b, -e], [-x, s * b, e], [-a, s * y, e], [-a, s * y, -e]]];
      for (let i = 0; i < 4; i++) { if (sk.includes('frkl'[i])) continue; const f = E[i]; s > 0 ? q(f[0], f[1], f[2], f[3], w, c) : q(f[1], f[0], f[3], f[2], w, c); }
    }
  }
  /** Squared timber from p0 to p1 (local frame); w = width, d = depth along `out`, chamfered on the outer edges. */
  beam(p0, p1, w, d, out = [0, 0, 1], o = {}) {
    const dir = sub(p1, p0), len = Math.hypot(...dir), x = norm(dir), z = norm(sub(out, [x[0] * (x[0] * out[0] + x[1] * out[1] + x[2] * out[2]), x[1] * (x[0] * out[0] + x[1] * out[1] + x[2] * out[2]), x[2] * (x[0] * out[0] + x[1] * out[1] + x[2] * out[2])])), y = cross(z, x);
    this.push(); const X = this.D(...x), Y = this.D(...y), Z = this.D(...z); this.o = this.P(...p0); this.x = X; this.y = Y; this.z = Z;
    this.box(0, -w / 2, o.back ?? -d / 2, len, w / 2, (o.back ?? -d / 2) + d, { bevel: o.bevel ?? 0.014, grain: 'x', skip: o.skip }); this.pop();
  }
  /** Round or n-gonal tube from p0 to p1, smooth shaded. a0..a1 limits the arc (0 = +z side of `out`). */
  tube(p0, p1, r0, r1, seg = 8, o = {}) {
    const dir = sub(p1, p0), len = Math.hypot(...dir), ax = norm(dir), ref = o.out || (Math.abs(ax[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0]), s = norm(cross(ref, ax)), t = norm(cross(ax, s)), a0 = o.a0 ?? 0, a1 = o.a1 ?? Math.PI * 2;
    this.grow((seg + 1) * 2 + (seg + 2) * 2, seg * 12); const base = this.n, u = this.rand() * 5, slope = (r0 - r1) / len;
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (a1 - a0) * i / seg, c = Math.cos(a), q = Math.sin(a), n = [t[0] * c + s[0] * q, t[1] * c + s[1] * q, t[2] * c + s[2] * q], N = norm(this.D(n[0] + ax[0] * slope, n[1] + ax[1] * slope, n[2] + ax[2] * slope)), v = (a - a0) * Math.max(r0, r1);
      this.vert(this.P(p0[0] + n[0] * r0, p0[1] + n[1] * r0, p0[2] + n[2] * r0), N, u, v, this.ao * (o.lo ?? 1)); this.vert(this.P(p1[0] + n[0] * r1, p1[1] + n[1] * r1, p1[2] + n[2] * r1), N, u + len, v);
    }
    for (let i = 0; i < seg; i++) { const k = base + i * 2; this.tri3(k, k + 1, k + 2); this.tri3(k + 1, k + 3, k + 2); }
    for (const e of [0, 1]) {
      if (!(e ? o.cap1 : o.cap0) && !o.caps) continue; const R = e ? r1 : r0; if (R < 1e-3) continue; const p = e ? p1 : p0, N = this.D(ax[0] * (e ? 1 : -1), ax[1] * (e ? 1 : -1), ax[2] * (e ? 1 : -1)), b = this.n;
      for (let i = 0; i <= seg; i++) { const a = a0 + (a1 - a0) * i / seg, c = Math.cos(a) * R, q = Math.sin(a) * R; this.vert(this.P(p[0] + t[0] * c + s[0] * q, p[1] + t[1] * c + s[1] * q, p[2] + t[2] * c + s[2] * q), N, c, q); }
      for (let i = 2; i <= seg; i++) e ? this.tri3(b, b + i, b + i - 1) : this.tri3(b, b + i - 1, b + i);
    }
  }
  /** Surface of revolution about local y at (x,z): prof = [[r,y]..] bottom→top. */
  lathe(x, z, prof, seg = 8) {
    for (let i = 1; i < prof.length; i++) { const [r0, y0] = prof[i - 1], [r1, y1] = prof[i]; if (Math.abs(y1 - y0) < 1e-5 || (r0 < 1e-4 && r1 < 1e-4)) { this.ring(x, y0, z, r0, r1, seg); continue; } this.tube([x, y0, z], [x, y1, z], r0, r1, seg); }
  }
  ring(x, y, z, r0, r1, seg) { const up = r1 < r0; this.grow(seg * 2 + 2, seg * 6); const b = this.n, N = this.D(0, up ? 1 : -1, 0); for (let i = 0; i <= seg; i++) { const a = i / seg * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); this.vert(this.P(x + c * r0, y, z + s * r0), N, c * r0, s * r0); this.vert(this.P(x + c * r1, y, z + s * r1), N, c * r1, s * r1); } for (let i = 0; i < seg; i++) { const k = b + i * 2; this.tri3(k, k + 1, k + 2); this.tri3(k + 1, k + 3, k + 2); } }
  /** Lumpy leaf/flower ball (octahedron subdivided once), cheap and round looking. */
  blob(x, y, z, r, sy = 1, lump = 0.25, ao0 = 0.45) {
    this.grow(18, 96); const b = this.n;
    for (const p of BLOB_V) { const k = r * (1 + (this.rand() - 0.5) * lump * 2), P = this.P(x + p[0] * k, y + p[1] * k * sy, z + p[2] * k); this.vert(P, norm(this.D(p[0], p[1] / sy + 0.15, p[2])), p[0] * r + x, p[1] * r + p[2] * r + y, this.ao * (ao0 + (1 - ao0) * (p[1] * 0.5 + 0.5))); }
    for (let i = 0; i < BLOB_I.length; i++) this.idx[this.ni++] = b + BLOB_I[i];
  }
  /** Extruded convex polygon (local xy, ccw) from z0 to z1. */
  prism(pts, z0, z1, o = {}) {
    const k = pts.length, W = (p, z) => this.P(p[0], p[1], z);
    if (!o.noFront) this.polyW(pts.map((p) => W(p, z1)), pts.map((p) => o.swap ? [p[1], p[0]] : p));
    if (!o.noBack) this.polyW([...pts].reverse().map((p) => W(p, z0)), [...pts].reverse().map((p) => o.swap ? [p[1], p[0]] : p));
    let u = 0; for (let i = 0; i < k; i++) { const a = pts[i], b = pts[(i + 1) % k], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > 1e-5 && !(o.skipEdges || []).includes(i)) this.quad([a[0], a[1], z1], [a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [u, 0, u + 0.001, l], this.ao, this.ao); u += l; }
  }
  build() { const g = this.buildSliced(); let r; do r = g.next(); while (!r.done); return r.value; }
  /** The same with pauses between the copies of a big mesh. */
  * buildSliced() {
    const g = new THREE.BufferGeometry(), n = this.n; if (!n) return null;
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.slice(0, n * 3), 3)); g.setAttribute('normal', new THREE.BufferAttribute(this.nor.slice(0, n * 4), 4, true)); g.setAttribute('aUv', new THREE.BufferAttribute(this.uv.slice(0, n * 2), 2));
    if (n > 9000) yield; g.setAttribute('aCol', new THREE.BufferAttribute(this.col.slice(0, n * 4), 4, true)); g.setAttribute('aMeta', new THREE.BufferAttribute(this.meta.slice(0, n * 4), 4));
    if (n > 9000) yield; g.setIndex(new THREE.BufferAttribute(n < 65536 ? new Uint16Array(this.idx.subarray(0, this.ni)) : this.idx.slice(0, this.ni), 1)); if (n > 9000) yield; g.computeBoundingSphere(); return g;
  }
}
const BLOB_V = [], BLOB_I = [];
{
  const v = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], f = [[0, 2, 4], [4, 2, 1], [1, 2, 5], [5, 2, 0], [4, 3, 0], [1, 3, 4], [5, 3, 1], [0, 3, 5]], mid = new Map();
  v.forEach((p) => BLOB_V.push(p));
  const m = (a, b) => { const k = a < b ? a * 9 + b : b * 9 + a; if (!mid.has(k)) { BLOB_V.push(norm([v[a][0] + v[b][0], v[a][1] + v[b][1], v[a][2] + v[b][2]])); mid.set(k, BLOB_V.length - 1); } return mid.get(k); };
  for (const [a, b, c] of f) { const x = m(a, b), y = m(b, c), z = m(c, a); BLOB_I.push(a, x, z, x, b, y, z, y, c, x, y, z); }
}
