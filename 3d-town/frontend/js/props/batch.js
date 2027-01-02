/**
 * Growing BatchedMesh with cheap own culling: one real draw per pass, any mix of geometries. World matrix must stay identity.
 * Vertex data lives only on the GPU (own GL buffers, 36 bytes a vertex); nothing is kept in JS memory after upload.
 * After a lost context the page is reloaded by app.js, so no restore path is needed.
 */
import * as THREE from 'three';

/** First-fit allocator over [0, ∞) that merges neighbouring holes. */
class Ranges {
  constructor() { this.end = 0; this.used = 0; this.holes = []; } // holes: [start, length] sorted by start
  alloc(n) { this.used += n; const H = this.holes; for (let k = 0; k < H.length; k++) if (H[k][1] >= n) { const at = H[k][0]; H[k][0] += n; H[k][1] -= n; if (!H[k][1]) H.splice(k, 1); return at; } const at = this.end; this.end += n; return at; }
  free(at, n) {
    if (!n) return; this.used -= n; const H = this.holes; let k = 0; while (k < H.length && H[k][0] < at) k++; H.splice(k, 0, [at, n]);
    if (H[k + 1] && at + n === H[k + 1][0]) { H[k][1] += H[k + 1][1]; H.splice(k + 1, 1); } if (k && H[k - 1][0] + H[k - 1][1] === at) { H[k - 1][1] += H[k][1]; H.splice(k, 1); k--; }
    if (H.length && H[H.length - 1][0] + H[H.length - 1][1] === this.end) this.end = H.pop()[0];
  }
}
const EMPTY = new Uint8Array(0);
export const COLOR_MAX = 1.2; // vertex colours are stored as sqrt(c / COLOR_MAX), decoded in material.js
// name, components, bytes, GL type, bytes per component, normalized
const LAYOUT = [['position', 3, 12, 'FLOAT', 4, false], ['normal', 4, 4, 'BYTE', 1, true], ['uv', 2, 8, 'FLOAT', 4, false], ['color', 4, 4, 'UNSIGNED_BYTE', 1, true], ['aMat', 4, 4, 'UNSIGNED_BYTE', 1, true], ['aFx', 4, 4, 'UNSIGNED_BYTE', 1, true]];
const _m = new THREE.Matrix4(), _f = new THREE.Frustum(), _s = new THREE.Sphere();
export class Batch extends THREE.BatchedMesh {
  constructor(material, { gl, verts = 60000, index = 90000, inst = 256, sorted = false } = {}) {
    super(inst, 1, 1, material); this.gl = gl;
    this.sorted = sorted; this.cap = inst; this.n = 0; this.rv = new Ranges(); this.ri = new Ranges(); this.freeG = []; this.capV = 0; this.capI = 0;
    this.sph = new Float32Array(inst * 4); this.geo = new Int32Array(inst); this.geoSh = new Int32Array(inst); this.vis = new Uint8Array(inst); this.shadow = new Uint8Array(inst).fill(1);
    this.gs = []; this.frustumCulled = false; this.matrixAutoUpdate = false; this.name = material.name + '-batch'; this.order = []; this._geometryInitialized = true; this.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
    this._resize(verts, index);
  }
  /** (Re)allocate the GL buffers, copying old contents on the GPU. New attribute objects make three rebuild its VAOs. They come in a new geometry: three registers the attributes
   *  of one geometry once per frame number, and a shadow pass uses up the number of the next frame; buffers grown in between stayed unknown, and everything was drawn from an empty VAO for ever. */
  _resize(capV, capI) {
    const gl = this.gl, was = this.geometry, g = new THREE.BufferGeometry();
    const make = (name, old, cap, oldCap, bytes, type, size, el, norm) => {
      const buf = gl.createBuffer(); if (name === 'index') { const vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING); gl.bindVertexArray(null); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null); gl.bindVertexArray(vao); } // the first bind fixes the buffer's role in WebGL
      gl.bindBuffer(gl.COPY_WRITE_BUFFER, buf); gl.bufferData(gl.COPY_WRITE_BUFFER, cap * bytes, gl.STATIC_DRAW);
      if (old) { gl.bindBuffer(gl.COPY_READ_BUFFER, old.buffer); gl.copyBufferSubData(gl.COPY_READ_BUFFER, gl.COPY_WRITE_BUFFER, 0, 0, oldCap * bytes); gl.bindBuffer(gl.COPY_READ_BUFFER, null); gl.deleteBuffer(old.buffer); }
      gl.bindBuffer(gl.COPY_WRITE_BUFFER, null); const a = new THREE.GLBufferAttribute(buf, type, size, el, cap); a.normalized = norm; a.array = EMPTY; return a;
    };
    for (const [name, size, bytes, t, el, norm] of LAYOUT) g.setAttribute(name, make(name, was.attributes[name], capV, this.capV, bytes, gl[t], size, el, norm));
    g.setIndex(make('index', was.index, capI, this.capI, 4, gl.UNSIGNED_INT, 1, 4, false)); this.capV = capV; this.capI = capI; this.geometry = g; was.dispose(); if (was.index && !this._whole()) this.onlost?.(this);
  }
  /** Some phones lose what was copied between two big buffers: models uploaded earlier (the body of a taxi) are no longer seen, later ones are. Compare the first corner of a few models with what was sent. */
  _whole() {
    const gl = this.gl, L = this.gs.filter((s) => s?.h && s.v && s.count), at = this.geometry.attributes.position.buffer, out = new Float32Array(3); let ok = true; if (!L.length) return true;
    gl.bindBuffer(gl.COPY_READ_BUFFER, at); for (let i = 0; i < 6 && ok; i++) { const s = L[Math.floor((i * (L.length - 1)) / 5)]; gl.getBufferSubData(gl.COPY_READ_BUFFER, s.vs * 12, out); ok = out[0] === s.h[0] && out[1] === s.h[1] && out[2] === s.h[2]; } gl.bindBuffer(gl.COPY_READ_BUFFER, null); return ok;
  }
  /** Pack a Kit geometry and upload it at vertex vs / index is. */
  _write(g, vs, is) {
    const gl = this.gl, A = g.attributes, n = A.position.count, out = this.geometry.attributes, nr = A.normal.array, cl = A.color.array, N = new Int8Array(n * 4), C = new Uint8Array(n * 4), X = new Uint32Array(g.index.count), x = g.index.array;
    for (let i = 0; i < n; i++) { for (let j = 0; j < 3; j++) { N[i * 4 + j] = Math.round(Math.max(-1, Math.min(1, nr[i * 3 + j])) * 127); C[i * 4 + j] = Math.round(Math.sqrt(Math.min(1, Math.max(0, cl[i * 3 + j] / COLOR_MAX))) * 255); } C[i * 4 + 3] = 255; }
    for (let i = 0; i < x.length; i++) X[i] = x[i] + vs;
    const put = (attr, data, at) => { gl.bindBuffer(gl.COPY_WRITE_BUFFER, attr.buffer); gl.bufferSubData(gl.COPY_WRITE_BUFFER, at, data); };
    put(out.position, A.position.array, vs * 12); put(out.normal, N, vs * 4); put(out.uv, A.uv.array, vs * 8); put(out.color, C, vs * 4); put(out.aMat, A.aMat.array, vs * 4); put(out.aFx, A.aFx.array, vs * 4); put(this.geometry.index, X, is * 4); gl.bindBuffer(gl.COPY_WRITE_BUFFER, null);
  }
  /** Register a geometry → id (disposes the source). Freed ranges and ids are reused, so streaming does not leak. */
  geom(g) { const id = this.freeG.pop() ?? this.gs.length; this.gs[id] = { vs: 0, is: 0, v: 0, i: 0, start: 0, count: 0, x: 0, y: 0, z: 0, r: 0 }; this.replace(id, g); return id; }
  /** New contents for an existing geometry (null = nothing). */
  replace(id, g) {
    const s = this.gs[id]; s.count = 0; const v = g ? g.attributes.position.count : 0, i = g ? g.index.count : 0;
    if (v > s.v || i > s.i || v < s.v * 0.7) { this.rv.free(s.vs, s.v); this.ri.free(s.is, s.i); s.v = v; s.i = i; if (v) { s.vs = this.rv.alloc(v); s.is = this.ri.alloc(i); if (this.rv.end > this.capV || this.ri.end > this.capI) this._resize(Math.max(this.capV, Math.ceil(this.rv.end * 1.08)), Math.max(this.capI, Math.ceil(this.ri.end * 1.08))); } }
    if (!g) return; this._write(g, s.vs, s.is); const b = g.boundingSphere; s.start = s.is * 4; s.count = i; s.h = g.attributes.position.array.slice(0, 3); s.x = b.center.x; s.y = b.center.y; s.z = b.center.z; s.r = b.radius; g.dispose();
  }
  drop(id) { this.replace(id, null); this.freeG.push(id); }
  /** Take an instance away; its slot is reused by the next add(). */
  remove(id) { this.vis[id] = 0; this.geo[id] = this.geoSh[id] = this.EMPTY ?? 0; this.deleteInstance(id); }
  get usedV() { return this.rv.used; }
  get usedI() { return this.ri.used; }
  get bytes() { return this.capV * 36 + this.capI * 4; }
  add(geo, matrix) {
    if (this.n >= this.cap) { const c = Math.ceil(this.cap * 1.6); const grow = (A, k = 1) => { const a = new A.constructor(c * k); a.set(A); return a; }; this.sph = grow(this.sph, 4); this.geo = grow(this.geo); this.geoSh = grow(this.geoSh); this.vis = grow(this.vis); this.shadow = grow(this.shadow); this.shadow.fill(1, this.cap); this.setInstanceCount(c); this.cap = c; }
    const id = this.addInstance(geo); this.n = Math.max(this.n, id + 1); this.geo[id] = this.geoSh[id] = geo; this.vis[id] = this.shadow[id] = 1; this.place(id, matrix); return id;
  }
  place(id, matrix) {
    this.setMatrixAt(id, matrix); const g = this.gs[this.geo[id]], e = matrix.elements, k = id * 4;
    this.sph[k] = e[0] * g.x + e[4] * g.y + e[8] * g.z + e[12]; this.sph[k + 1] = e[1] * g.x + e[5] * g.y + e[9] * g.z + e[13]; this.sph[k + 2] = e[2] * g.x + e[6] * g.y + e[10] * g.z + e[14];
    this.sph[k + 3] = g.r * Math.max(Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10])) + 0.15;
  }
  /** Swap the shown geometry (LOD / state). shadowGeo may be coarser. */
  swap(id, geo, shadowGeo = geo) { if (this.geo[id] !== geo) { this.geo[id] = geo; } this.geoSh[id] = shadowGeo; }
  _fill(camera, sh) {
    _f.setFromProjectionMatrix(_m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const P = _f.planes, st = this._multiDrawStarts, ct = this._multiDrawCounts, ind = this._indirectTexture.image.data, S = this.sph, G = sh ? this.geoSh : this.geo; let n = 0;
    outer: for (let i = 0; i < this.n; i++) {
      if (!this.vis[i] || (sh && !this.shadow[i])) continue; const k = i * 4, x = S[k], y = S[k + 1], z = S[k + 2], r = -S[k + 3];
      for (let p = 0; p < 6; p++) { const q = P[p], N = q.normal; if (N.x * x + N.y * y + N.z * z + q.constant < r) continue outer; }
      const g = this.gs[G[i]]; if (!g.count) continue; st[n] = g.start; ct[n] = g.count; ind[n] = i; n++;
    }
    if (this.sorted && n > 1) { const e = camera.matrixWorld.elements, O = this.order; O.length = n; for (let j = 0; j < n; j++) { const i = ind[j], o = (O[j] && typeof O[j] === 'object' ? O[j] : (O[j] = { i: 0, d: 0, s: 0, c: 0 })); o.i = i; o.s = st[j]; o.c = ct[j]; o.d = (S[i * 4] - e[12]) ** 2 + (S[i * 4 + 1] - e[13]) ** 2 + (S[i * 4 + 2] - e[14]) ** 2; } O.sort((a, b) => b.d - a.d); for (let j = 0; j < n; j++) { ind[j] = O[j].i; st[j] = O[j].s; ct[j] = O[j].c; } }
    this._multiDrawCount = n; this._indirectTexture.needsUpdate = true;
  }
  onBeforeRender(r, s, camera) { this._fill(camera, false); }
  onBeforeShadow(r, o, camera, shadowCamera) { this._fill(shadowCamera, true); }
  raycast() {}
}
