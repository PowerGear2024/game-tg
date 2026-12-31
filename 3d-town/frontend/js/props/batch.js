/**
 * Growing BatchedMesh with cheap own culling: one real draw per pass, any mix of geometries. World matrix must stay identity.
 * Vertex data lives only on the GPU (own GL buffers, 36 bytes a vertex); nothing is kept in JS memory after upload.
 * After a lost context the page is reloaded by app.js, so no restore path is needed.
 */
import * as THREE from 'three';

const EMPTY = new Uint8Array(0);
export const COLOR_MAX = 1.2; // vertex colours are stored as sqrt(c / COLOR_MAX), decoded in material.js
// name, components, bytes, GL type, bytes per component, normalized
const LAYOUT = [['position', 3, 12, 'FLOAT', 4, false], ['normal', 4, 4, 'BYTE', 1, true], ['uv', 2, 8, 'FLOAT', 4, false], ['color', 4, 4, 'UNSIGNED_BYTE', 1, true], ['aMat', 4, 4, 'UNSIGNED_BYTE', 1, true], ['aFx', 4, 4, 'UNSIGNED_BYTE', 1, true]];
const _m = new THREE.Matrix4(), _f = new THREE.Frustum(), _s = new THREE.Sphere();
export class Batch extends THREE.BatchedMesh {
  constructor(material, { gl, verts = 60000, index = 90000, inst = 256, sorted = false } = {}) {
    super(inst, 1, 1, material); this.gl = gl;
    this.sorted = sorted; this.cap = inst; this.n = 0; this.usedV = 0; this.usedI = 0; this.capV = 0; this.capI = 0; this.free = [];
    this.sph = new Float32Array(inst * 4); this.geo = new Int32Array(inst); this.geoSh = new Int32Array(inst); this.vis = new Uint8Array(inst); this.shadow = new Uint8Array(inst).fill(1);
    this.gs = []; this.frustumCulled = false; this.matrixAutoUpdate = false; this.name = material.name + '-batch'; this.order = []; this._geometryInitialized = true; this.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
    this._resize(verts, index);
  }
  /** (Re)allocate the GL buffers, copying old contents on the GPU. New attribute objects make three rebuild its VAOs. */
  _resize(capV, capI) {
    const gl = this.gl, g = this.geometry;
    const make = (name, old, cap, oldCap, bytes, type, size, el, norm) => {
      const buf = gl.createBuffer(); if (name === 'index') { const vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING); gl.bindVertexArray(null); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null); gl.bindVertexArray(vao); } // the first bind fixes the buffer's role in WebGL
      gl.bindBuffer(gl.COPY_WRITE_BUFFER, buf); gl.bufferData(gl.COPY_WRITE_BUFFER, cap * bytes, gl.STATIC_DRAW);
      if (old) { gl.bindBuffer(gl.COPY_READ_BUFFER, old.buffer); gl.copyBufferSubData(gl.COPY_READ_BUFFER, gl.COPY_WRITE_BUFFER, 0, 0, oldCap * bytes); gl.bindBuffer(gl.COPY_READ_BUFFER, null); gl.deleteBuffer(old.buffer); }
      gl.bindBuffer(gl.COPY_WRITE_BUFFER, null); const a = new THREE.GLBufferAttribute(buf, type, size, el, cap); a.normalized = norm; a.array = EMPTY; return a;
    };
    for (const [name, size, bytes, t, el, norm] of LAYOUT) g.setAttribute(name, make(name, g.attributes[name], capV, this.capV, bytes, gl[t], size, el, norm));
    g.setIndex(make('index', g.index, capI, this.capI, 4, gl.UNSIGNED_INT, 1, 4, false)); this.capV = capV; this.capI = capI;
  }
  /** Pack a Kit geometry and upload it at vertex vs / index is. */
  _write(g, vs, is) {
    const gl = this.gl, A = g.attributes, n = A.position.count, out = this.geometry.attributes, nr = A.normal.array, cl = A.color.array, N = new Int8Array(n * 4), C = new Uint8Array(n * 4), X = new Uint32Array(g.index.count), x = g.index.array;
    for (let i = 0; i < n; i++) { for (let j = 0; j < 3; j++) { N[i * 4 + j] = Math.round(Math.max(-1, Math.min(1, nr[i * 3 + j])) * 127); C[i * 4 + j] = Math.round(Math.sqrt(Math.min(1, Math.max(0, cl[i * 3 + j] / COLOR_MAX))) * 255); } C[i * 4 + 3] = 255; }
    for (let i = 0; i < x.length; i++) X[i] = x[i] + vs;
    const put = (attr, data, at) => { gl.bindBuffer(gl.COPY_WRITE_BUFFER, attr.buffer); gl.bufferSubData(gl.COPY_WRITE_BUFFER, at, data); };
    put(out.position, A.position.array, vs * 12); put(out.normal, N, vs * 4); put(out.uv, A.uv.array, vs * 8); put(out.color, C, vs * 4); put(out.aMat, A.aMat.array, vs * 4); put(out.aFx, A.aFx.array, vs * 4); put(this.geometry.index, X, is * 4); gl.bindBuffer(gl.COPY_WRITE_BUFFER, null);
  }
  /** Register a geometry → id (disposes the source). capV/capI reserve room for later replace(). */
  geom(g, capV = 0, capI = 0) {
    const v = Math.max(capV, g.attributes.position.count), i = Math.max(capI, g.index.count), id = this.gs.length; let f = this.free.findIndex((q) => q.v >= v && q.i >= i && q.v < v * 1.6), at;
    if (f >= 0) at = this.free.splice(f, 1)[0];
    else {
      if (this.usedV + v > this.capV || this.usedI + i > this.capI) this._resize(Math.max(Math.ceil(this.capV * 1.15), this.usedV + v), Math.max(Math.ceil(this.capI * 1.15), this.usedI + i));
      at = { vs: this.usedV, is: this.usedI, v, i }; this.usedV += v; this.usedI += i;
    }
    this.gs[id] = { ...at, start: 0, count: 0, x: 0, y: 0, z: 0, r: 0 }; this.replace(id, g); return id;
  }
  /** New contents for an existing geometry (null = nothing); moves to a bigger range when it does not fit. */
  replace(id, g) {
    const s = this.gs[id]; if (!g) { s.count = 0; return; } const v = g.attributes.position.count, i = g.index.count;
    if (v > s.v || i > s.i) { this.free.push({ vs: s.vs, is: s.is, v: s.v, i: s.i }); const t = this.gs[this.geom(g, Math.ceil(v * 1.1), Math.ceil(i * 1.1))]; Object.assign(s, t); this.gs.pop(); return; }
    this._write(g, s.vs, s.is); const b = g.boundingSphere; s.start = s.is * 4; s.count = i; s.x = b.center.x; s.y = b.center.y; s.z = b.center.z; s.r = b.radius; g.dispose();
  }
  get bytes() { return this.capV * 36 + this.capI * 4; }
  add(geo, matrix) {
    if (this.n >= this.cap) { const c = Math.ceil(this.cap * 1.6); const grow = (A, k = 1) => { const a = new A.constructor(c * k); a.set(A); return a; }; this.sph = grow(this.sph, 4); this.geo = grow(this.geo); this.geoSh = grow(this.geoSh); this.vis = grow(this.vis); this.shadow = grow(this.shadow); this.shadow.fill(1, this.cap); this.setInstanceCount(c); this.cap = c; }
    const id = this.addInstance(geo); this.n = Math.max(this.n, id + 1); this.geo[id] = this.geoSh[id] = geo; this.vis[id] = 1; this.place(id, matrix); return id;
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
