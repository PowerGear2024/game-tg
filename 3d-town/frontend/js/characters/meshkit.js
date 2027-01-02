/** Skinned geometry builder: grids, lofts, conforming patches, swept ribbons. Everything a character wears goes into one Geo. */
import * as THREE from 'three';

const V = THREE.Vector3;
export const TAU = Math.PI * 2;
export const lerp = (a, b, t) => a + (b - a) * t;
export const sat = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smooth = (a, b, x) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const gauss = (x, s) => Math.exp(-(x * x) / (2 * s * s));
export const KIND = { cloth: 0, skin: 1, hair: 2, eye: 3, leather: 4, metal: 5, glow: 6, knit: 7 };

const hexCache = new Map();
export function rgb(c) {
  if (Array.isArray(c)) return c;
  let v = hexCache.get(c);
  if (!v) {
    let h = String(c || '#888888').trim().replace('#', '');
    if (h.length === 3) h = h.replace(/./g, '$&$&');
    const n = parseInt(h, 16);
    v = Number.isFinite(n) && h.length === 6 ? [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255] : [0.6, 0.6, 0.6];
    hexCache.set(c, v);
  }
  return v;
}
export const mixc = (a, b, t) => { a = rgb(a); b = rgb(b); return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]; };
export const mulc = (a, k) => { a = rgb(a); return [sat(a[0] * k), sat(a[1] * k), sat(a[2] * k)]; };
export const lum = (a) => { a = rgb(a); return a[0] * 0.3 + a[1] * 0.59 + a[2] * 0.11; };

/** Smooth interpolation over keys [[x, v0, v1...]...] (monotone-ish cubic). */
export function keyed(keys) {
  const n = keys.length, m = keys[0].length - 1;
  return (x, out = []) => {
    if (x <= keys[0][0]) { for (let k = 0; k < m; k++) out[k] = keys[0][k + 1]; return out; }
    if (x >= keys[n - 1][0]) { for (let k = 0; k < m; k++) out[k] = keys[n - 1][k + 1]; return out; }
    let i = 0; while (x > keys[i + 1][0]) i++;
    const a = keys[i], b = keys[i + 1], p = keys[Math.max(0, i - 1)], q = keys[Math.min(n - 1, i + 2)];
    const h = b[0] - a[0], t = (x - a[0]) / h, t2 = t * t, t3 = t2 * t;
    for (let k = 1; k <= m; k++) {
      const s = (b[k] - a[k]) / h, s0 = i ? (a[k] - p[k]) / (a[0] - p[0]) : s, s1 = i < n - 2 ? (q[k] - b[k]) / (q[0] - b[0]) : s;
      const m0 = s0 * s <= 0 ? 0 : (2 * s0 * s) / (s0 + s), m1 = s1 * s <= 0 ? 0 : (2 * s1 * s) / (s1 + s);
      out[k - 1] = (2 * t3 - 3 * t2 + 1) * a[k] + (t3 - 2 * t2 + t) * h * m0 + (-2 * t3 + 3 * t2) * b[k] + (t3 - t2) * h * m1;
    }
    return out;
  };
}

const _p = new V(), _n = new V(), _du = new V(), _dv = new V(), _c = new V(), _t = new V();

/**
 * Style: { c, c2, layer, rough, kind, us, vs, w, shade }
 *  c/c2 colour or fn(u,v,p) · layer texture layer · us/vs uv repeat · w weights array or fn(u,v,p)->[bone,weight,...] · shade fn or number (AO)
 */
export class Geo {
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; this.c2 = []; this.m = []; this.si = []; this.sw = []; this.i = []; this.tg = []; this.tag = 0; }
  get n0() { return this.p.length / 3; }
  /** reading the size finishes everything that waits in the queue */
  get count() { if (this.q && !this.busy) this.flush(); return this.n0; }
  /** with a queue (this.q = []) every grid waits for drain(): a body is built in small slices */
  then(f) { if (this.q && !this.busy) this.q.push(f); else f(); return this; }
  drain() { const f = this.q.shift(); if (!f) return false; this.busy = true; try { f(); } finally { this.busy = false; } return this.q.length > 0; }
  flush() { while (this.q.length) this.drain(); }

  vert(p, n, u, v, st) {
    this.tg.push(this.tag); this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z);
    this.uv.push(u * (st.us ?? 1) + (st.u0 ?? 0) + (st.shear ? v * st.shear : 0), v * (st.vs ?? 1) + (st.v0 ?? 0));
    const c = rgb(typeof st.c === 'function' ? st.c(u, v, p) : st.c), c2 = st.c2 ? rgb(typeof st.c2 === 'function' ? st.c2(u, v, p) : st.c2) : c;
    const sh = typeof st.shade === 'function' ? st.shade(u, v, p) : st.shade ?? 1;
    this.c.push(c[0], c[1], c[2]); this.c2.push(c2[0], c2[1], c2[2]);
    this.m.push((st.rough ?? 0.85) * 255, st.layer ?? 0, st.kind ?? 0, sat(sh * 0.8) * 255);
    const w = typeof st.w === 'function' ? st.w(u, v, p) : st.w || [0, 1];
    let s = 0; for (let k = 1; k < w.length && k < 8; k += 2) s += w[k];
    for (let k = 0; k < 4; k++) { this.si.push(w[k * 2] ?? 0); this.sw.push((w[k * 2 + 1] ?? 0) / (s || 1)); }
  }

  /**
   * fn(u,v,out) -> position. wrap = closed in u. mat = extra transform. out = V|fn to orient normals; default: away from the row centroid.
   * capA/capB close the first/last row with a fan.
   */
  grid(fn, nu, nv, st, o = {}) {
    if (this.q && !this.busy) { if (o.out && o.out.isVector3) o = { ...o, out: o.out.clone() }; const tag = this.tag; this.q.push(() => { this.tag = tag; this.grid(fn, nu, nv, st, o); }); return this; }
    const W = nu + 1, Hh = nv + 1, P = new Array(W * Hh), base = this.n0;
    for (let j = 0; j < Hh; j++) for (let i = 0; i < W; i++) {
      const p = new V(); fn(o.uk ? o.uk(i / nu) : i / nu, o.vk ? o.vk(j / nv) : j / nv, p); if (o.mat) p.applyMatrix4(o.mat); P[j * W + i] = p;
    }
    if (o.wrap) for (let j = 0; j < Hh; j++) P[j * W + nu].copy(P[j * W]);
    const at = (i, j) => { if (o.wrap) i = (i + nu) % nu; else i = Math.max(0, Math.min(nu, i)); return P[Math.max(0, Math.min(nv, j)) * W + i]; };
    const N = new Array(W * Hh);
    for (let j = 0; j < Hh; j++) for (let i = 0; i < W; i++) {
      const n = new V();
      _du.subVectors(at(i + 1, j), at(i - 1, j)); _dv.subVectors(at(i, j + 1), at(i, j - 1));
      if (_du.lengthSq() < 1e-10) _du.subVectors(at(i + 1, j ? j - 1 : 1), at(i - 1, j ? j - 1 : 1));
      if (_du.lengthSq() < 1e-10) _du.subVectors(at(i + 1, Math.min(nv, j + 1)), at(i - 1, Math.min(nv, j + 1)));
      if (_dv.lengthSq() < 1e-10) _dv.subVectors(at(i, j + 2), at(i, j - 2));
      N[j * W + i] = n.crossVectors(_du, _dv).normalize();
    }
    // pole rows: every vertex shares one normal
    for (const j of [0, nv]) if (P[j * W].distanceToSquared(P[j * W + (nu >> 1)]) < 1e-9 && P[j * W].distanceToSquared(P[j * W + (nu >> 2)]) < 1e-9) {
      _n.set(0, 0, 0); for (let i = 0; i < nu; i++) _n.add(N[j * W + i]); _n.normalize(); for (let i = 0; i < W; i++) N[j * W + i].copy(_n);
    }
    let sgn = 0;
    if (o.flip !== undefined) sgn = o.flip ? -1 : 1;
    else for (let j = 0; j < Hh; j++) {
      _c.set(0, 0, 0); if (!o.out) { for (let i = 0; i < W; i++) _c.add(P[j * W + i]); _c.multiplyScalar(1 / W); }
      for (let i = 0; i < W; i++) {
        const q = P[j * W + i];
        if (!o.out) _t.subVectors(q, _c); else if (typeof o.out === 'function') o.out(i / nu, j / nv, q, _t); else _t.copy(o.out);
        sgn += N[j * W + i].dot(_t);
      }
    }
    sgn = sgn < 0 ? -1 : 1;
    for (let j = 0; j < Hh; j++) for (let i = 0; i < W; i++) {
      const n = N[j * W + i]; n.multiplyScalar(sgn); if (o.nfn) o.nfn(i / nu, j / nv, P[j * W + i], n);
      this.vert(P[j * W + i], n, o.uk ? o.uk(i / nu) : i / nu, o.vk ? o.vk(j / nv) : j / nv, st);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = base + j * W + i, b = a + 1, c = a + W, d = c + 1;
      if (sgn > 0) this.i.push(a, b, d, a, d, c); else this.i.push(a, d, b, a, c, d);
    }
    if (o.capA) this.fan(P, N, 0, W, nu, st, sgn, -1);
    if (o.capB) this.fan(P, N, nv * W, W, nu, st, sgn, 1);
    return this;
  }
  fan(P, N, off, W, nu, st, sgn, dir) {
    const c = new V(); for (let i = 0; i < nu; i++) c.add(P[off + i]); c.multiplyScalar(1 / nu);
    const n = new V().crossVectors(_du.subVectors(P[off + 1], c), _dv.subVectors(P[off + Math.min(nu, 1 + (nu >> 2))], c)).normalize();
    const nb = off ? P[off - W] : P[off + W]; _t.subVectors(c, nb); const flip = n.dot(_t) < 0; if (flip) n.negate();
    const b = this.n0, v = off ? 1 : 0; this.vert(c, n, 0.5, v, st);
    for (let i = 0; i <= nu; i++) this.vert(P[off + i], n, i / nu, v, st);
    for (let i = 0; i < nu; i++) if (flip) this.i.push(b, b + 2 + i, b + 1 + i); else this.i.push(b, b + 1 + i, b + 2 + i);
  }

  /** Rounded plaque on a surface: surf(u,v,off,out). edge = fraction of rounded rim. */
  patch(surf, nu, nv, thick, st, o = {}) {
    const e = o.edge ?? 0.18;
    const prof = (t) => { const d = Math.min(t, 1 - t) / e; return d >= 1 ? 1 : Math.sqrt(sat(1 - (1 - d) * (1 - d))); };
    const k = (n) => (t) => { if (n < 3) return t; const i = Math.round(t * n); return i === 0 ? 0 : i === n ? 1 : lerp(e * 0.45, 1 - e * 0.45, (i - 1) / (n - 2)); };
    return this.grid((u, v, p) => surf(u, v, (o.sink ?? -0.003) + (thick - (o.sink ?? -0.003)) * Math.min(prof(u), prof(v)), p), nu, nv, st, { uk: k(nu), vk: k(nv), ...o });
  }

  /** Sweep a section along points. pts: V[], ups: V[]|V (thickness dir), sec(u,t)->[across, out] in metres. */
  sweep(pts, ups, sec, nu, nv, st, o = {}) {
    if (!Array.isArray(ups)) ups = ups.clone(); const cp = curve(pts), cu = Array.isArray(ups) ? curve(ups) : null, T = new V(), S = new V(), U = new V(), a = new V(), b = new V();
    let last = -1; const O = new V();
    const frame = (t) => { if (t === last) return; last = t; cp(t, O); cp(Math.min(1, t + 0.01), a); cp(Math.max(0, t - 0.01), b); T.subVectors(a, b).normalize(); if (cu) cu(t, U); else U.copy(ups); S.crossVectors(U, T).normalize(); U.crossVectors(T, S).normalize(); };
    return this.grid((u, v, p) => { frame(v); const q = sec(u, v); p.copy(O).addScaledVector(S, q[0]).addScaledVector(U, q[1]); }, nu, nv, st, { wrap: true, ...o });
  }

  tube(pts, r, nu, nv, st, o = {}) {
    const up = o.up || new V(0.13, 0.21, 0.97);
    return this.sweep(pts, up, (u, t) => { const R = typeof r === 'function' ? r(t) : r, a = u * TAU; return [Math.cos(a) * R * (o.fx ?? 1), Math.sin(a) * R * (o.fy ?? 1)]; }, nu, nv, st, o);
  }

  ellipsoid(c, r, nu, nv, st, o = {}) {
    const [rx, ry, rz] = Array.isArray(r) ? r : [r, r, r], q = o.q && o.q.clone(); c = c.clone();
    return this.grid((u, v, p) => {
      const a = u * TAU, e = lerp(o.e0 ?? -Math.PI / 2, o.e1 ?? Math.PI / 2, v);
      p.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)); if (o.dis) p.multiplyScalar(o.dis(p));
      p.set(p.x * rx, p.y * ry, p.z * rz); if (q) p.applyQuaternion(q); p.add(c);
    }, nu, nv, st, { wrap: true, ...o });
  }

  /** Lathe around y at c. prof: [[r,y],...]; shape(a)->radius multiplier. */
  lathe(c, prof, nu, st, o = {}) {
    c = c.clone(); const nv = o.nv || prof.length - 1, f = curve(prof.map(([r, y]) => new V(r, y, 0)), o.sharp), q = new V();
    return this.grid((u, v, p) => { f(v, q); const a = u * TAU, k = o.shape ? o.shape(a, v) : 1; p.set(Math.sin(a) * q.x * k * (o.sx ?? 1), q.y, Math.cos(a) * q.x * k * (o.sz ?? 1)); if (o.q) p.applyQuaternion(o.q); p.add(c); }, nu, nv, st, { wrap: true, ...o });
  }

  box(c, s, st, o = {}) {
    const r = o.r ?? Math.min(...s) * 0.18, h = s.map((x) => x / 2), q = o.q && o.q.clone(); c = c.clone();
    // rounded box as a superellipsoid-like grid of 3 bands
    const ring = [[-1, 0], [-1, 1], [1, 1], [1, 0]];
    return this.grid((u, v, p) => {
      const j = Math.round(v * 3), i = Math.round(u * 8) % 8, [sy, full] = ring[j];
      const cx = [1, 1, 1, -1, -1, -1, -1, 1][i], cz = [-1, 1, 1, 1, 1, -1, -1, -1][i], ex = [1, 1, 0, 0, 1, 1, 0, 0][i];
      const inx = full ? (ex ? 0 : r) : r, inz = full ? (ex ? r : 0) : r;
      p.set(cx * (h[0] - inx), sy * (h[1] - (full ? r : 0)), cz * (h[2] - inz)); if (q) p.applyQuaternion(q); p.add(c);
    }, 8, 3, st, { wrap: true, capA: true, capB: true, ...o });
  }

  /** Append another Geo transformed by a matrix with rigid weight. */
  append(g, mat) {
    const b = this.count, nm = mat && new THREE.Matrix3().getNormalMatrix(mat);
    for (let k = 0; k < g.count; k++) {
      _p.fromArray(g.p, k * 3); _n.fromArray(g.n, k * 3); if (mat) { _p.applyMatrix4(mat); _n.applyMatrix3(nm).normalize(); }
      this.p.push(_p.x, _p.y, _p.z); this.n.push(_n.x, _n.y, _n.z);
    }
    for (const key of ['uv', 'c', 'c2', 'm', 'si', 'sw']) for (const x of g[key]) this[key].push(x);
    for (const x of g.i) this.i.push(x + b);
    return this;
  }

  build(skinned = true) { const it = this.buildSteps(skinned); for (;;) { const r = it.next(); if (r.done) return r.value; } }
  /** Convert growing JS arrays to compact typed arrays once a reusable mesh is finished. */
  compact() {
    if (!(this.p instanceof Float32Array)) {
      this.p = new Float32Array(this.p);
      this.n = new Float32Array(this.n);
      this.uv = new Float32Array(this.uv);
      this.c = new Float32Array(this.c);
      this.c2 = new Float32Array(this.c2);
      this.sw = new Float32Array(this.sw);
      this.m = new Uint8Array(this.m);
      this.si = new Uint8Array(this.si);
      this.i = this.n0 > 65535 ? new Uint32Array(this.i) : new Uint16Array(this.i);
      this.tg = null;
    }
    return this;
  }
  *buildSteps(skinned = true) {
    const g = new THREE.BufferGeometry(), n = this.n0, B4 = (a, k = 4, norm = true) => new THREE.BufferAttribute(a, k, norm);
    const pad = (a) => { const r = new Uint8Array(n * 4); for (let i = 0; i < n; i++) { for (let k = 0; k < 3; k++) r[i * 4 + k] = Math.max(0, Math.min(255, Math.round(a[i * 3 + k] * 255))); r[i * 4 + 3] = 255; } return r; };
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.p), 3));
    const i8 = new Int8Array(n * 4); for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) i8[i * 4 + k] = Math.round((this.n[i * 3 + k] || 0) * 127); g.setAttribute('normal', B4(i8)); g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2)); yield;
    g.setAttribute('aCol', B4(pad(this.c))); g.setAttribute('aCol2', B4(pad(this.c2))); yield;
    const m = new Uint8Array(n * 4); for (let i = 0; i < m.length; i++) m[i] = Math.max(0, Math.min(255, Math.round(this.m[i]))); g.setAttribute('aMat', B4(m, 4, false));
    if (skinned) {
      const sw = new Uint8Array(n * 4); for (let i = 0; i < n; i++) { let b = i * 4, s = 0; for (let k = 0; k < 4; k++) { const x = (sw[i * 4 + k] = Math.max(0, Math.min(255, Math.round(this.sw[i * 4 + k] * 255)))); s += x; if (x > sw[b]) b = i * 4 + k; } sw[b] += 255 - s; }
      g.setAttribute('skinIndex', B4(new Uint8Array(this.si), 4, false)); g.setAttribute('skinWeight', B4(sw));
    }
    g.setIndex(new THREE.BufferAttribute(n > 65535 ? new Uint32Array(this.i) : new Uint16Array(this.i), 1));
    g.boundingSphere = new THREE.Sphere(new V(0, 0.8, 0), 1.3);
    return g;
  }

  /**
   * Fewer triangles by merging vertices that share a cell. size(i) = cell in metres for vertex i.
   * Position and bones are per cell (no cracks), colour, normal and pattern per cell and look (edges stay sharp).
   * part(i): vertices of different parts never share a cell (left and right leg, a coat and the trousers under it).
   */
  *simplify(size, hid, part) {
    const o = new Geo(), n = this.n0, cells = new Map(), verts = new Map(), cl = new Int32Array(n), vt = new Int32Array(n), P = this.p, C = this.c, N = this.n, M = this.m;
    const sum = [], cp = [], cn = [];
    if (hid) { const I = this.i, h = Uint8Array.from(hid); for (let t = 0; t < I.length; t += 3) { const a = I[t], b = I[t + 1], c = I[t + 2]; if (!(hid[a] && hid[b] && hid[c])) h[a] = h[b] = h[c] = 0; } hid = h; yield; } // the edge of a covered area stays: else there is a hole beside the hat
    for (let i = 0; i < n; i++) {
      if (i % 700 === 699) yield; if (hid && hid[i]) { cl[i] = -1; continue; }
      const a = i * 3, s = size(i), q = Math.round(s * 1000), k = ((Math.round(P[a] / s) + 256) * 512 + Math.round(P[a + 1] / s) + 128) * 512 + Math.round(P[a + 2] / s) + 256 + (q + (part ? part(i) : 0) * 256) * 134217728 * 2;
      let c = cells.get(k); if (c === undefined) { cells.set(k, (c = cn.length)); cn.push(0); cp.push(0, 0, 0); } cn[c]++; cp[c * 3] += P[a]; cp[c * 3 + 1] += P[a + 1]; cp[c * 3 + 2] += P[a + 2]; cl[i] = c;
      const oc = (N[a] > 0 ? 1 : 0) + (N[a + 1] > 0.3 ? 2 : N[a + 1] < -0.3 ? 4 : 0) + (N[a + 2] > 0 ? 8 : 0), bk = Math.min(3, C[a] * 4 | 0) + 4 * Math.min(3, C[a + 1] * 4 | 0) + 16 * Math.min(3, C[a + 2] * 4 | 0), kk = ((c * 16 + oc) * 64 + bk) * 16 + M[i * 4 + 2];
      let v = verts.get(kk); if (v === undefined) { verts.set(kk, (v = o.uv.length / 2)); o.uv.push(this.uv[i * 2], this.uv[i * 2 + 1]); o.n.push(0, 0, 0); o.c.push(0, 0, 0); o.c2.push(this.c2[a], this.c2[a + 1], this.c2[a + 2]); o.m.push(M[i * 4], M[i * 4 + 1], M[i * 4 + 2], 0); sum.push([0, c, i]); }
      const S = sum[v]; S[0]++; for (let k2 = 0; k2 < 3; k2++) { o.n[v * 3 + k2] += N[a + k2]; o.c[v * 3 + k2] += C[a + k2]; } o.m[v * 4 + 3] += M[i * 4 + 3]; vt[i] = v;
    }
    yield;
    const rep = new Int32Array(cn.length).fill(-1); for (let i = 0; i < n; i++) if (cl[i] >= 0 && rep[cl[i]] < 0) rep[cl[i]] = i;
    sum.forEach(([k, c, i], v) => { const l = Math.hypot(o.n[v * 3], o.n[v * 3 + 1], o.n[v * 3 + 2]) || 1; for (let j = 0; j < 3; j++) { o.p.push(cp[c * 3 + j] / cn[c]); o.n[v * 3 + j] /= l; o.c[v * 3 + j] /= k; } o.m[v * 4 + 3] /= k; const r = rep[c]; for (let j = 0; j < 4; j++) { o.si.push(this.si[r * 4 + j]); o.sw.push(this.sw[r * 4 + j]); } });
    // of triangles on the same three cells the outer one stays
    const T = new Map(), I = this.i, K = cn.length; yield; for (let t = 0; t < I.length; t += 3) {
      if (t % 4500 === 4497) yield; const a = I[t], b = I[t + 1], c = I[t + 2], x = cl[a], y = cl[b], z = cl[c]; if (x === y || y === z || x === z || x < 0 || y < 0 || z < 0) continue;
      const lo = Math.min(x, y, z), hi = Math.max(x, y, z), key = (lo * K + (x + y + z - lo - hi)) * K + hi, w = (P[a * 3] + P[b * 3] + P[c * 3]) * (N[a * 3] + N[b * 3] + N[c * 3]) + (P[a * 3 + 2] + P[b * 3 + 2] + P[c * 3 + 2]) * (N[a * 3 + 2] + N[b * 3 + 2] + N[c * 3 + 2]) + 0.2 * (P[a * 3 + 1] - 1) * N[a * 3 + 1], q = T.get(key);
      if (!q) T.set(key, [w, vt[a], vt[b], vt[c]]); else if (w > q[0]) { q[0] = w; q[1] = vt[a]; q[2] = vt[b]; q[3] = vt[c]; }
    }
    for (const q of T.values()) o.i.push(q[1], q[2], q[3]);
    return o;
  }
}

/** Catmull-Rom over points, t in 0..1 uniform per segment. sharp = linear. */
export function curve(pts, sharp) {
  const n = pts.length - 1;
  return (t, out) => {
    if (n < 1) return out.copy(pts[0]);
    const x = sat(t) * n, i = Math.min(n - 1, Math.floor(x)), f = x - i, a = pts[i], b = pts[i + 1];
    if (sharp || n < 2) return out.lerpVectors(a, b, f);
    const p = i ? pts[i - 1] : _p.copy(a).multiplyScalar(2).sub(b), q = i < n - 1 ? pts[i + 2] : _n.copy(b).multiplyScalar(2).sub(a);
    const f2 = f * f, f3 = f2 * f, w0 = -0.5 * f3 + f2 - 0.5 * f, w1 = 1.5 * f3 - 2.5 * f2 + 1, w2 = -1.5 * f3 + 2 * f2 + 0.5 * f, w3 = 0.5 * f3 - 0.5 * f2;
    return out.set(p.x * w0 + a.x * w1 + b.x * w2 + q.x * w3, p.y * w0 + a.y * w1 + b.y * w2 + q.y * w3, p.z * w0 + a.z * w1 + b.z * w2 + q.z * w3);
  };
}
