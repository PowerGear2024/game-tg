/** One multi-draw batch for all plants: chunk culling, per-object LOD, seasonal index ranges. Relies on three r170 BatchedMesh internals. */
import * as THREE from 'three';
import { density } from './material.js';

const CHUNK = 18, _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _f = new THREE.Frustum(), _pm = new THREE.Matrix4(), _sp = new THREE.Sphere(), Y = new THREE.Vector3(0, 1, 0);

export class PlantBatch extends THREE.BatchedMesh {
  /** geoms: BufferGeometry[]; objs: {x,y,z,rot,sx,sy,sz,tint:[bright,warm,mix], lods:[geom|-1..], dist:[..], shadow:[lod near, lod far]|null, pal, cx,cz (LOD origin)} */
  constructor(geoms, objs, material, cap = null) {
    let nv = 0, ni = 0; for (const g of geoms) { nv += g.attributes.position.count; ni += g.index.count; }
    const n = cap ? cap.inst : objs.length; super(Math.max(1, n), cap ? cap.verts : nv, cap ? cap.index : ni, material);
    this._initColorsTexture(); this.frustumCulled = false; this.lodScale = 1; this.shadowRange = 45; this.stats = { tris: 0, draws: 0, shadowTris: 0, shadowDraws: 0 };
    this.n = n; this.gn = 0; const ng = cap ? cap.geoms : geoms.length;
    this.gs = new Int32Array(ng); this.gw = new Int32Array(ng); this.gl = new Int32Array(ng); this.ge = new Int32Array(ng); this.gr = new Float32Array(ng); this.gt = new Float32Array(ng);
    for (const g of geoms) this.learn(g);
    const F = (k = 1) => new Float32Array(n * k), I = () => new Int32Array(n);
    this.ox = F(); this.oy = F(); this.oz = F(); this.or = F(); this.dx = F(); this.dz = F(); this.d0 = F(); this.d1 = F(); this.d2 = F(); this.l0 = I(); this.l1 = I(); this.l2 = I(); this.s0 = I(); this.s1 = I(); this.pal = I();
    this.chunks = []; this.eye = new THREE.Vector3();
    if (cap) { _m.identity(); for (let i = 0; i < n; i++) this.addInstance(0); this.free = [[0, n]]; return; }
    for (let i = 0; i < n; i++) this.addInstance(0); this.place(objs, 0);
  }
  /** A geometry joins the batch → its number. */
  learn(g) { const id = this.addGeometry(g), s = this._geometryInfo[id].start, i = this.gn++; this.gs[i] = s; this.gw[i] = s + g.userData.wood; this.gl[i] = s + g.userData.leaf; this.ge[i] = s + g.index.count; this.gr[i] = g.userData.r; this.gt[i] = g.userData.top; return i; }
  /** Objects into the instance slots from `i` on, sorted into culling cells. */
  place(objs, i, key = null) {
    const chunks = new Map(); objs.forEach((o) => { const k = Math.floor(o.x / CHUNK) + ':' + Math.floor(o.z / CHUNK); if (!chunks.has(k)) chunks.set(k, []); chunks.get(k).push(o); });
    const col = this._colorsTexture.image.data;
    for (const list of chunks.values()) {
      const c = { a: i, b: 0, box: new THREE.Box3(), sph: new THREE.Sphere(), d: 0, key };
      for (const o of list) {
        const g = o.lods.find((l) => l >= 0), r = this.gr[g] * Math.max(o.sx, o.sy, o.sz) + 0.3, h = this.gt[g] * o.sy * 0.5;
        this.setMatrixAt(i, _m.compose(_p.set(o.x, o.y, o.z), _q.setFromAxisAngle(Y, o.rot), _s.set(o.sx, o.sy, o.sz)));
        col[i * 4] = o.tint[0]; col[i * 4 + 1] = o.tint[1]; col[i * 4 + 2] = o.tint[2];
        this.ox[i] = o.x; this.oy[i] = o.y + h; this.oz[i] = o.z; this.or[i] = Math.max(h, r * 0.75) + 0.4; this.dx[i] = o.cx ?? o.x; this.dz[i] = o.cz ?? o.z;
        this.d0[i] = o.dist[0]; this.d1[i] = o.dist[1] ?? 1e9; this.d2[i] = o.dist[2] ?? 1e9; this.l0[i] = o.lods[0]; this.l1[i] = o.lods[1] ?? -1; this.l2[i] = o.lods[2] ?? -1; this.s0[i] = o.shadow ? o.shadow[0] : -1; this.s1[i] = o.shadow ? o.shadow[1] : -1; this.pal[i] = o.pal ?? -1;
        c.box.expandByPoint(_p.set(o.x - r, o.y, o.z - r)); c.box.expandByPoint(_p.set(o.x + r, o.y + h * 2, o.z + r)); i++;
      }
      c.b = i; c.box.getBoundingSphere(c.sph); this.chunks.push(c);
    }
    this._colorsTexture.needsUpdate = true;
  }
  /** Streaming (made with `cap`): a part takes a free run of slots and gives it back. */
  addPart(key, objs) {
    const n = objs.length; if (!n) return true; const f = this.free.find((r) => r[1] >= n); if (!f) return false;
    this.place(objs, f[0], key); (this.runs ||= new Map()).set(key, [f[0], n]); f[0] += n; f[1] -= n; return true;
  }
  removePart(key) {
    const r = this.runs?.get(key); if (!r) return; this.runs.delete(key); this.chunks = this.chunks.filter((c) => c.key !== key);
    const l = this.free.filter((q) => q[1] > 0); l.push([...r]); l.sort((a, b) => a[0] - b[0]); this.free = []; for (const q of l) { const p = this.free[this.free.length - 1]; if (p && p[0] + p[1] === q[0]) p[1] += q[1]; else this.free.push(q); }
  }
  computeBoundingSphere() { this.boundingSphere ??= new THREE.Sphere(new THREE.Vector3(), 1e4); }
  raycast() {}
  _fill(renderer, camera, shadow) {
    const e = this.eye, st = this._multiDrawStarts, ct = this._multiDrawCounts, ind = this._indirectTexture.image.data, L = this.lodScale * (shadow ? 1 : camera.isPerspectiveCamera ? Math.min(1.35, 0.767 / Math.tan(camera.fov * 0.00873)) : 1); let n = 0, tris = 0;
    if (!shadow) { e.setFromMatrixPosition(camera.matrixWorld); this.onSee?.(camera); }
    _pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(this.matrixWorld); _f.setFromProjectionMatrix(_pm, renderer.coordinateSystem);
    const C = this.chunks; for (const c of C) c.d = c.sph.center.distanceToSquared(e);
    for (let i = 1; i < C.length; i++) { const c = C[i]; let j = i - 1; while (j >= 0 && C[j].d > c.d) { C[j + 1] = C[j]; j--; } C[j + 1] = c; } // front to back
    const sr2 = this.shadowRange * this.shadowRange;
    for (const c of C) {
      if (!_f.intersectsSphere(c.sph)) continue;
      for (let i = c.a; i < c.b; i++) {
        const X = this.dx[i] - e.x, Z = this.dz[i] - e.z, YY = this.oy[i] - e.y, d2 = X * X + Z * Z + YY * YY; let g;
        if (shadow) { if (this.s0[i] < 0) continue; g = d2 < sr2 * 0.2 ? this.s0[i] : this.s1[i]; } else { const a = this.d0[i] * L, b = this.d1[i] * L, q = this.d2[i] * L; g = d2 < a * a ? this.l0[i] : d2 < b * b ? this.l1[i] : d2 < q * q ? this.l2[i] : -1; }
        if (g < 0) continue;
        _sp.center.set(this.ox[i], this.oy[i], this.oz[i]); _sp.radius = this.or[i]; if (!_f.intersectsSphere(_sp)) continue;
        const D = this.pal[i] < 0 ? 1 : density(this.pal[i]), a = D > 0.88 ? this.gw[g] : this.gs[g], b = D < 0.02 ? this.gl[g] : this.ge[g];
        if (b <= a) continue; st[n] = a * 4; ct[n] = b - a; ind[n] = i; n++; tris += (b - a) / 3;
      }
    }
    if (geomBytes(this.geometry) === 2) for (let i = 0; i < n; i++) st[i] /= 2;
    this._multiDrawCount = n; this._indirectTexture.needsUpdate = true;
    if (shadow) { this.stats.shadowTris = tris; this.stats.shadowDraws = n; } else { this.stats.tris = tris; this.stats.draws = n; }
  }
  onBeforeRender(renderer, scene, camera) { if (this._done) this._done = false; else this._fill(renderer, camera, false); }
  onBeforeShadow(renderer, object, camera, shadowCamera) { this._fill(renderer, shadowCamera, true); }
}
/**
 * The same plants drawn first into the depth buffer only, with a tiny shader. After it the batch itself (depthFunc Equal, no discard)
 * shades every pixel once, however many branches lie one behind another.
 */
export class PlantDepth extends THREE.Mesh {
  constructor(src, material) { super(src.geometry, material); this.isBatchedMesh = true; this.main = src; this.name = src.name + '-depth'; this.frustumCulled = false; this.renderOrder = -10; }
  get _matricesTexture() { return this.main._matricesTexture; }
  get _indirectTexture() { return this.main._indirectTexture; }
  get _colorsTexture() { return null; }
  get _multiDrawStarts() { return this.main._multiDrawStarts; }
  get _multiDrawCounts() { return this.main._multiDrawCounts; }
  get _multiDrawCount() { return this.main._multiDrawCount; }
  get _multiDrawInstances() { return null; }
  onBeforeRender(renderer, scene, camera) { this.main._fill(renderer, camera, false); this.main._done = true; }
}
const geomBytes = (g) => g.index.array.BYTES_PER_ELEMENT;
