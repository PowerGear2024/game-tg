/** Planar reflections: the town once more, mirrored in the nearest level surface (river, pond, the wet street), into a small picture that the materials of water and
 *  ground read through G.mirror*. One plane at a time, only while it is in sight. */
import * as THREE from 'three';
import { G } from '../lib/shared.js';

const _p = new THREE.Vector3(), _n = new THREE.Vector3(0, 1, 0), _q = new THREE.Vector4(), _c = new THREE.Vector4(), _pl = new THREE.Plane(), _l = new THREE.Vector3(), _bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

const SKIP = /^(nature-plants-depth|nature-cover|ground|walks|far-ground|rivers|water|water-plants|env-lights|furniture:.*)$/; // lies under the surface, or is too small to be seen in it

export class Mirror {
  constructor(renderer) { this.r = renderer; this.cam = new THREE.PerspectiveCamera(); this.rt = null; this.y = null; this.k = 0; this.t = 0; this.hide = []; this.turn = 0; this.eco = 0; this.look = 0; }
  configure(o) { this.o = o; if (!o && this.rt) this._off(); }
  _off() { this.rt?.dispose(); this.rt = null; G.mirror.value = G.mirrorNone; G.mirrorK.value = this.k = 0; }
  /** y: height of the surface near the camera or null; dt: seconds */
  want(y, dt, tol = 0.02) { if (!this.o) return; const ok = y !== null && this.eco < 2; if (ok && (this.y === null || Math.abs(this.y - y) > tol) && this.k < 0.05) this.y = y; const go = ok && this.y !== null && Math.abs(this.y - y) <= tol ? 1 : 0; this.k += Math.max(-dt * 2, Math.min(dt * 1.5, go - this.k)); if (this.k <= 0 && !go) { this.k = 0; this.y = null; } G.mirrorK.value = this.rt ? this.k : 0; G.mirrorY.value = this.y ?? -1e3; }
  render(scene, camera, w, h) {
    if (!this.o || this.y === null || camera.position.y < this.y + 0.05 || (this.rt && this.turn++ % (this.o.every + this.eco))) return;
    const W = Math.max(64, Math.round(w * this.o.size)), H = Math.max(64, Math.round(h * this.o.size)), r = this.r;
    if (!this.rt || this.rt.width !== W || this.rt.height !== H) { this.rt?.dispose(); this.rt = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, depthBuffer: true }); }
    const v = this.cam, e = camera.matrixWorld.elements; v.position.setFromMatrixPosition(camera.matrixWorld); v.position.y = 2 * this.y - v.position.y;
    _l.set(-e[8], e[9], -e[10]); v.up.set(e[4], -e[5], e[6]); _p.copy(v.position).add(_l); v.lookAt(_p); v.far = Math.min(camera.far, this.o.far); v.near = camera.near; v.fov = camera.fov; v.aspect = camera.aspect; v.updateProjectionMatrix(); v.updateMatrixWorld(); v.matrixWorldInverse.copy(v.matrixWorld).invert();
    G.mirrorM.value.multiplyMatrices(_bias, v.projectionMatrix).multiply(v.matrixWorldInverse);
    // nothing below the surface: the near plane lies in it (Lengyel)
    _pl.setFromNormalAndCoplanarPoint(_n, _p.set(0, this.y - 0.03, 0)).applyMatrix4(v.matrixWorldInverse); _c.set(_pl.normal.x, _pl.normal.y, _pl.normal.z, _pl.constant); const P = v.projectionMatrix.elements;
    _q.set((Math.sign(_c.x) + P[8]) / P[0], (Math.sign(_c.y) + P[9]) / P[5], -1, (1 + P[10]) / P[14]); _c.multiplyScalar(2 / _c.dot(_q)); P[2] = _c.x; P[6] = _c.y; P[10] = _c.z + 1; P[14] = _c.w; v.projectionMatrixInverse.copy(v.projectionMatrix).invert();
    const sm = r.shadowMap, au = sm.autoUpdate, nu = sm.needsUpdate, rt = r.getRenderTarget(), off = []; sm.autoUpdate = sm.needsUpdate = false; G.mirror.value = G.mirrorNone;
    if (--this.look < 0) { this.look = 20; this.hide.length = 0; const walk = (o) => { for (const c of o.children) if (SKIP.test(c.name)) this.hide.push(c); else if (c.visible) walk(c); }; walk(scene); }
    for (const o of this.hide) if (o.visible) { o.visible = false; off.push(o); }
    try { r.setRenderTarget(this.rt); r.clear(); r.render(scene, v); } finally { for (const o of off) o.visible = true; r.setRenderTarget(rt); sm.autoUpdate = au; sm.needsUpdate = nu; G.mirror.value = this.rt.texture; G.mirrorK.value = this.k; }
  }
  dispose() { this._off(); }
}
