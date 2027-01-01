/** Geometry builder of the landmarks: walls with "window cells", boxes, prisms, lathes. Everything ends in one indexed buffer. */
import * as THREE from 'three';
import { STYLE } from './material.js';

const _c = new THREE.Color(), cache = new Map();
const rgb = (hex) => { let v = cache.get(hex); if (!v) { _c.set(hex); cache.set(hex, v = [_c.r, _c.g, _c.b].map((x) => Math.round(Math.sqrt(Math.min(1, x)) * 255))); } return v; };   // stored as sqrt, squared in the shader

class Grow {
  constructor(T, n) { this.a = new T(n); this.n = 0; }
  need(k) { if (this.n + k > this.a.length) { const b = new this.a.constructor(Math.max(this.a.length * 2, this.n + k)); b.set(this.a); this.a = b; } }
}

export class Kit {
  /** id = number of the landmark in the lighting table of the material */
  constructor(id = 0, q = 1) {
    this.id = id; this.q = q; this.seed = 1; this.g0 = 0; this.F = new Grow(Float32Array, 9000 * 9); this.B = new Grow(Uint8Array, 9000 * 8); this.I = new Grow(Uint32Array, 16000); this.v = 0;
    this.X = 0; this.Y = 0; this.Z = 0; this.C = 1; this.S = 0; this.stack = [];
  }
  /** Local frame: forward (+z) looks along rot, like everything in the game. */
  push(x, y, z, rot = 0) {
    this.stack.push([this.X, this.Y, this.Z, this.C, this.S]); const c = Math.cos(rot), s = Math.sin(rot), X = this.X + x * this.C + z * this.S, Z = this.Z - x * this.S + z * this.C;
    this.X = X; this.Z = Z; this.Y += y; const C = this.C * c - this.S * s, S = this.S * c + this.C * s; this.C = C; this.S = S; return this;
  }
  pop() { [this.X, this.Y, this.Z, this.C, this.S] = this.stack.pop(); return this; }
  at(x, y, z, rot, fn) { this.push(x, y, z, rot); fn(this); return this.pop(); }
  _v(x, y, z, nx, ny, nz, u, w, dw, dh, st, col, a) {
    if (a < this.g0 && ny < 0.7) a = this.g0;   // flood light that every wall and moulding gets at least
    const F = this.F, B = this.B; F.need(9); B.need(8); const f = F.a, b = B.a; let i = F.n, j = B.n;
    f[i++] = this.X + x * this.C + z * this.S; f[i++] = this.Y + y; f[i++] = this.Z - x * this.S + z * this.C; f[i++] = u; f[i++] = w; f[i++] = dw; f[i++] = dh; f[i++] = st + this.id * 64; f[i++] = this.seed; F.n = i;
    b[j++] = Math.round((nx * this.C + nz * this.S) * 127) & 255; b[j++] = Math.round(ny * 127) & 255; b[j++] = Math.round((-nx * this.S + nz * this.C) * 127) & 255; b[j++] = 0; b[j++] = col[0]; b[j++] = col[1]; b[j++] = col[2]; b[j++] = Math.max(0, Math.min(255, a * 255)); B.n = j; return this.v++;
  }
  _t(a, b, c) { const I = this.I; I.need(3); I.a[I.n++] = a; I.a[I.n++] = b; I.a[I.n++] = c; }
  get tris() { return this.I.n / 3; }

  /** Number of sides of a round part: fewer on weak devices. */
  _n(n, min = 5) { return this.q === 1 ? n : Math.max(Math.min(n, min), Math.round(n * this.q)); }
  /** Any quad, corners counter-clockwise from outside. uv in cells: uv = [u0, v0, u1, v1]. */
  quad(p, col, o = {}) {
    const [a, b, c, d] = p, e = Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2]) < 1e-5 ? c : d /* corners fall together at the end of an arch */, ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = e[0] - a[0], vy = e[1] - a[1], vz = e[2] - a[2]; let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const w = Math.hypot(ux, uy, uz), h = Math.hypot(vx, vy, vz), st = STYLE[o.s || 'plain'], C = rgb(col), g = o.glow || [0, 0], uv = o.uv || [0, 0, w, h], dw = o.cell ? o.cell[0] : 1, dh = o.cell ? o.cell[1] : 1;
    const i = this._v(...a, nx, ny, nz, uv[0], uv[1], dw, dh, st, C, g[0]); this._v(...b, nx, ny, nz, uv[2], uv[1], dw, dh, st, C, g[0]); this._v(...c, nx, ny, nz, uv[2], uv[3], dw, dh, st, C, g[1]); this._v(...d, nx, ny, nz, uv[0], uv[3], dw, dh, st, C, g[1]);
    if (o.xy) { const F = this.F.a, e = this.F.n - 36; p.forEach((v, j) => { F[e + j * 9 + 3] = v[0]; F[e + j * 9 + 4] = v[1]; }); }
    this._t(i, i + 1, i + 2); this._t(i, i + 2, i + 3);
  }
  /** Vertical wall from a to b (outside is on the right hand when walking from b to a, i.e. a is the left end seen from outside). s = style, bay = wished cell width, fh = storey height. */
  wall(ax, az, bx, bz, y0, y1, col, o = {}) {
    const L = Math.hypot(bx - ax, bz - az), H = y1 - y0; if (L < 0.01 || H < 0.01) return this; const s = o.s || 'plain', win = STYLE.windows.has(s);
    if (!win) { const u0 = o.u || 0; this.quad([[ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az]], col, { s, glow: o.glow, uv: [u0, y0, u0 + L, y1] }); return this; }
    const pad = o.pad || 0, n = o.n || Math.max(1, Math.round((L - pad * 2) / (o.bay || 2.6))), m = o.m || Math.max(1, Math.round(H / (o.fh || 3))), cw = (L - pad * 2) / n, ch = H / m; this.seed = (this.seed * 7 + 3) % 251;
    const dx = (bx - ax) / L, dz = (bz - az) / L; if (pad) { const e = { s: o.ps || 'plain', glow: o.glow }; this.wall(ax, az, ax + dx * pad, az + dz * pad, y0, y1, col, e); this.wall(bx - dx * pad, bz - dz * pad, bx, bz, y0, y1, col, e); ax += dx * pad; az += dz * pad; bx -= dx * pad; bz -= dz * pad; }
    this.quad([[ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az]], col, { s, glow: o.glow, uv: [0, 0, n, m], cell: [cw, ch] }); return this;
  }
  /** Horizontal polygon (local [x,z] list, any winding, convex or not). */
  flat(poly, y, col, o = {}) {
    const area = poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0), P = area > 0 ? poly.slice().reverse() : poly, st = STYLE[o.s || 'roof'], C = rgb(col), up = o.down ? -1 : 1, i0 = this.v;
    for (const p of P) this._v(p[0], y, p[1], 0, up, 0, p[0], p[1], 1, 1, st, C, o.glow || 0);
    if (P.length <= 4 || o.convex) for (let i = 1; i < P.length - 1; i++) up > 0 ? this._t(i0, i0 + i, i0 + i + 1) : this._t(i0, i0 + i + 1, i0 + i);
    else for (const t of THREE.ShapeUtils.triangulateShape(P.map((p) => new THREE.Vector2(p[0], -p[1])), [])) up > 0 ? this._t(i0 + t[0], i0 + t[1], i0 + t[2]) : this._t(i0 + t[0], i0 + t[2], i0 + t[1]);
    return this;
  }
  /** Box centred at x,z. o.s = wall style or {f,b,l,r}; o.top/o.bot = false|colour; o.glow = [bottom, top] flood light. */
  box(x, z, w, d, y0, y1, col, o = {}) {
    const a = x - w / 2, b = x + w / 2, c = z - d / 2, e = z + d / 2, side = (k) => { const s = o.s && typeof o.s === 'object' ? o.s[k] : o.s; return s === false ? null : { ...o, s: s || 'plain', n: o.nf && (k === 'f' || k === 'b') ? o.nf : o.ns && (k === 'l' || k === 'r') ? o.ns : undefined }; }; let q;
    if ((q = side('f'))) this.wall(a, e, b, e, y0, y1, col, q); if ((q = side('b'))) this.wall(b, c, a, c, y0, y1, col, q); if ((q = side('r'))) this.wall(b, e, b, c, y0, y1, col, q); if ((q = side('l'))) this.wall(a, c, a, e, y0, y1, col, q);
    if (o.top !== false) this.flat([[a, c], [b, c], [b, e], [a, e]], y1, o.top || col, { s: o.topS || (o.top ? 'roof' : 'plain') }); if (o.bot) this.flat([[a, c], [b, c], [b, e], [a, e]], y0, o.bot === true ? col : o.bot, { s: 'plain', down: true }); return this;
  }
  /** Closed vertical prism over a polygon given clockwise seen from above with +z down the page (same order as box corners a,c→b,c→b,e→a,e). */
  prism(poly, y0, y1, col, o = {}) {
    const n = poly.length, area = poly.reduce((s, p, i) => { const q = poly[(i + 1) % n]; return s + p[0] * q[1] - q[0] * p[1]; }, 0), P = area > 0 ? poly : poly.slice().reverse();
    for (let i = 0; i < n; i++) { const p = P[(i + 1) % n], q = P[i], s = o.sides ? o.sides(i, p, q) : o.s; if (s !== false) this.wall(p[0], p[1], q[0], q[1], y0, y1, col, { ...o, s: s || 'plain' }); }
    if (o.top !== false) this.flat(P, y1, o.top || col, { s: o.topS || (o.top ? 'roof' : 'plain') }); if (o.bot) this.flat(P, y0, col, { s: 'plain', down: true }); return this;
  }
  /** Upright cylinder or cone frustum with smooth shading. */
  cyl(x, z, r0, r1, y0, y1, n, col, o = {}) {
    n = this._n(n);     const st = STYLE[o.s || 'plain'], C = rgb(col), g = o.glow || [0, 0], k = (r0 - r1) / Math.max(1e-3, y1 - y0), l = 1 / Math.hypot(1, k), i0 = this.v, ph = o.ph || 0, per = Math.PI * 2 * Math.max(r0, r1) / (o.cell ? o.cell[0] : 1), arc = o.arc || Math.PI * 2;
    for (let i = 0; i <= n; i++) { const a = ph + i / n * arc, s = Math.sin(a), c = Math.cos(a), u = o.cell ? (i / n) * Math.round(per) : i / n * per; this._v(x + s * r0, y0, z + c * r0, s * l, k * l, c * l, u, o.cell ? 0 : y0, o.cell ? o.cell[0] : 1, o.cell ? y1 - y0 : 1, st, C, g[0]); this._v(x + s * r1, y1, z + c * r1, s * l, k * l, c * l, u, o.cell ? 1 : y1, o.cell ? o.cell[0] : 1, o.cell ? y1 - y0 : 1, st, C, g[1]); if (i < n) { const j = i0 + i * 2; this._t(j, j + 2, j + 3); this._t(j, j + 3, j + 1); } }
    if (o.top !== false && r1 > 0.01) this.disc(x, z, r1, y1, n, o.top || col, { s: o.top ? 'roof' : o.s && !STYLE.windows.has(o.s) ? o.s : 'plain', ph }); return this;
  }
  disc(x, z, r, y, n, col, o = {}) { const p = []; for (let i = 0; i < n; i++) { const a = (o.ph || 0) + i / n * Math.PI * 2; p.push([x + Math.sin(a) * r, z + Math.cos(a) * r]); } return this.flat(p, y, col, { convex: true, s: o.s || 'plain', glow: o.glow, down: o.down }); }
  /** Surface of revolution; prof = [[r, y], …] from bottom to top. */
  lathe(x, z, prof, n, col, o = {}) {
    n = this._n(n);     const st = STYLE[o.s || 'plain'], i0 = this.v, m = prof.length, sx = o.sx || 1;
    for (let k = 0; k < m; k++) {
      const p = prof[k], a = prof[Math.max(0, k - 1)], b = prof[Math.min(m - 1, k + 1)], C = rgb(o.cols ? o.cols[k] : col); let nr = b[1] - a[1], ny = a[0] - b[0]; const l = Math.hypot(nr, ny) || 1; nr /= l; ny /= l;
      for (let i = 0; i <= n; i++) { const t = i / n * Math.PI * 2, s = Math.sin(t), c = Math.cos(t); this._v(x + s * p[0] * sx, p[1], z + c * p[0], s * nr, ny, c * nr, i / n * 6 * prof[0][0], p[1], 1, 1, st, C, o.glow || 0); }
    }
    for (let k = 0; k < m - 1; k++) for (let i = 0; i < n; i++) { const j = i0 + k * (n + 1) + i, u = j + n + 1; this._t(j, j + 1, u + 1); this._t(j, u + 1, u); } return this;
  }
  /** Straight bar between two points, square section. */
  bar(a, b, t, col, o = {}) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d) || 1, D = d.map((v) => v / l), up = Math.abs(D[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]; const s = [D[1] * up[2] - D[2] * up[1], D[2] * up[0] - D[0] * up[2], D[0] * up[1] - D[1] * up[0]], sl = Math.hypot(...s); for (let i = 0; i < 3; i++) s[i] /= sl;
    const u = [s[1] * D[2] - s[2] * D[1], s[2] * D[0] - s[0] * D[2], s[0] * D[1] - s[1] * D[0]], h = t / 2, P = (e, i, j) => [e[0] + (s[0] * i + u[0] * j) * h, e[1] + (s[1] * i + u[1] * j) * h, e[2] + (s[2] * i + u[2] * j) * h], R = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let k = 0; k < 4; k++) { const p = R[k], q = R[(k + 1) % 4]; this.quad([P(a, ...q), P(a, ...p), P(b, ...p), P(b, ...q)], col, o); } if (o.caps) { this.quad(R.map((r) => P(b, ...r)), col, o); this.quad(R.slice().reverse().map((r) => P(a, ...r)), col, o); } return this;
  }
  /** Smooth skin over horizontal ellipses: rings = [[x, y, z, rx, rz, fold?]] from bottom to top; fold = depth of k drapery folds. For figures, urns, coats. */
  loft(rings, n, col, o = {}) {
    n = this._n(n);     const st = STYLE[o.s || 'plain'], C = rgb(col), i0 = this.v, m = rings.length, K = o.k || 7, g = o.glow || [0, 0], y0 = rings[0][1], dy = rings[m - 1][1] - y0 || 1; const at = (r, i) => { const t = i / n * Math.PI * 2 + (o.ph || 0), f = 1 + (r[5] || 0) * Math.sin(t * K + r[1] * (o.tw || 0)); return [r[0] + Math.sin(t) * r[3] * f, r[1], r[2] + Math.cos(t) * r[4] * f]; };
    for (let k = 0; k < m; k++) for (let i = 0; i <= n; i++) { const p = at(rings[k], i), a = at(rings[k], i - 1), b = at(rings[k], i + 1), c = at(rings[Math.max(0, k - 1)], i), d = at(rings[Math.min(m - 1, k + 1)], i), ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - c[0], vy = d[1] - c[1], vz = d[2] - c[2]; let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz); if (l < 1e-9) { nx = 0; ny = k ? 1 : -1; nz = 0; } else { nx /= l; ny /= l; nz /= l; } this._v(p[0], p[1], p[2], nx, ny, nz, i / n * 4, p[1], 1, 1, st, C, g[0] + (g[1] - g[0]) * (rings[k][1] - y0) / dy); }
    for (let k = 0; k < m - 1; k++) for (let i = 0; i < n; i++) { const j = i0 + k * (n + 1) + i, u = j + n + 1; this._t(j, j + 1, u + 1); this._t(j, u + 1, u); } return this;
  }
  /** Round tapered bar between any two points, smooth; round end cap at b when o.cap. */
  limb(a, b, r0, r1, n, col, o = {}) {
    n = this._n(n, 4);     const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d) || 1, D = d.map((v) => v / l), up = Math.abs(D[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], s = [D[1] * up[2] - D[2] * up[1], D[2] * up[0] - D[0] * up[2], D[0] * up[1] - D[1] * up[0]], sl = Math.hypot(...s); for (let i = 0; i < 3; i++) s[i] /= sl; const u = [s[1] * D[2] - s[2] * D[1], s[2] * D[0] - s[0] * D[2], s[0] * D[1] - s[1] * D[0]], st = STYLE[o.s || 'plain'], C = rgb(col), g = o.glow || [0, 0], i0 = this.v, R = [[a, r0, 0], [b, r1, 0]]; if (o.cap) R.push([b.map((v, i) => v + D[i] * r1 * 0.9), 0.001, 1]);
    for (const [p, r, e] of R) for (let i = 0; i <= n; i++) { const t = i / n * Math.PI * 2, c = Math.cos(t), q = Math.sin(t), N = [0, 1, 2].map((j) => e ? D[j] : s[j] * c + u[j] * q); this._v(p[0] + (s[0] * c + u[0] * q) * r, p[1] + (s[1] * c + u[1] * q) * r, p[2] + (s[2] * c + u[2] * q) * r, N[0], N[1], N[2], i / n, p[1], 1, 1, st, C, g[0]); }
    for (let k = 0; k < R.length - 1; k++) for (let i = 0; i < n; i++) { const j = i0 + k * (n + 1) + i, w = j + n + 1; this._t(j, w + 1, j + 1); this._t(j, w, w + 1); } return this;
  }
  /** Walls between two polygons with the same number of corners (tapering or leaning); order as in prism. */
  taper(p0, y0, p1, y1, col, o = {}) {
    const n = p0.length, area = p0.reduce((s, p, i) => { const q = p0[(i + 1) % n]; return s + p[0] * q[1] - q[0] * p[1]; }, 0), A = area > 0 ? p0 : p0.slice().reverse(), B = area > 0 ? p1 : p1.slice().reverse();
    for (let i = 0; i < n; i++) { const j = (i + 1) % n, L = Math.hypot(A[j][0] - A[i][0], A[j][1] - A[i][1]); if (L < 1e-3 && Math.hypot(B[j][0] - B[i][0], B[j][1] - B[i][1]) < 1e-3) continue; this.quad([[A[j][0], y0, A[j][1]], [A[i][0], y0, A[i][1]], [B[i][0], y1, B[i][1]], [B[j][0], y1, B[j][1]]], col, { ...o, uv: o.cell ? o.uv : [0, y0, L, y1] }); }
    if (o.top !== false) this.flat(B, y1, o.top || col, { s: o.topS || 'plain' }); if (o.bot) this.flat(A, y0, o.bot === true ? col : o.bot, { s: 'plain', down: true, glow: o.botGlow }); return this;
  }
  /** Joins kits into one geometry. userData.ends[i] = index count that shows kits 0..i, so one draw call serves every level of detail. */
  static *geometry(kits) {
    let v = 0, n = 0; const ends = []; for (const k of kits) { v += k.v; n += k.I.n; ends.push(n); }
    const f = new Float32Array(v * 9), b = new Uint8Array(v * 8), ix = v > 65535 ? new Uint32Array(n) : new Uint16Array(n), lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; let V = 0, N = 0;
    for (const k of kits) {
      f.set(k.F.a.subarray(0, k.F.n), V * 9); b.set(k.B.a.subarray(0, k.B.n), V * 8); const I = k.I.a, m = k.I.n; yield;
      for (let i = 0; i < m; i++) { ix[N + i] = I[i] + V; if (i % 60000 === 59999) yield; } yield;
      for (let i = V * 9, e = (V + k.v) * 9; i < e; i += 9) for (let q = 0; q < 3; q++) { const w = f[i + q]; if (w < lo[q]) lo[q] = w; if (w > hi[q]) hi[q] = w; } V += k.v; N += m; k.F = k.B = k.I = null; yield;
    }
    const g = new THREE.BufferGeometry(), F = new THREE.InterleavedBuffer(f, 9), nb = new THREE.InterleavedBuffer(new Int8Array(b.buffer), 8), cb = new THREE.InterleavedBuffer(b, 8);
    g.setAttribute('position', new THREE.InterleavedBufferAttribute(F, 3, 0)); g.setAttribute('aUv', new THREE.InterleavedBufferAttribute(F, 2, 3)); g.setAttribute('aDim', new THREE.InterleavedBufferAttribute(F, 4, 5));
    g.setAttribute('normal', new THREE.InterleavedBufferAttribute(nb, 3, 0, true)); g.setAttribute('aCol', new THREE.InterleavedBufferAttribute(cb, 4, 4, true)); g.setIndex(new THREE.BufferAttribute(ix, 1));
    g.boundingBox = new THREE.Box3(new THREE.Vector3(...lo), new THREE.Vector3(...hi)); g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere()); g.userData = { ends }; return g;
  }
}
