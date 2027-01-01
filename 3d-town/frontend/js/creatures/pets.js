/** Pet entities `a:*`: models, network smoothing, LOD, picking, leashes. */
import * as THREE from 'three';
import { clamp, damp, dampAngle, rng } from '../lib/shared.js';
import { breedFor } from './breeds.js';
import { anatomy, quadrupedGen, buildParrot, parrotAnatomy, petMaterial } from './petmodel.js';
import { PetAnim } from './petanim.js';

const V = new THREE.Vector3(), V2 = new THREE.Vector3(), Q = new THREE.Quaternion(), SPH = new THREE.Sphere();
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

class Pet {
  constructor(mgr, e) {
    this.id = e.id; this.mgr = mgr; this.name = e.name; this.species = e.species || (String(e.id).includes('kesha') ? 'parrot' : 'dog');
    this.spec = breedFor(e.id, this.species); this.A = this.spec.kind === 'parrot' ? parrotAnatomy(this.spec) : anatomy(this.spec);
    this.anim = new PetAnim(this.A, rng(e.id)()); this.anim.sound = (k) => mgr.onSound && mgr.onSound(k, this.id, this.pos);
    this.object = new THREE.Group(); this.object.name = e.id; this.object.userData.entityId = e.id;
    this.pos = new THREE.Vector3(...(e.pos || [0, 0, 0])); this.to = this.pos.clone(); this.left = 0; this.gap = 0.2; this.last = -1;
    this.rot = this.rotTo = e.rot || 0; this.yawRate = 0; this.speed = 0; this.slope = 0; this.look = null; this.lod = -1; this.mesh = null; this.acc = 0;
    this.jT = -1; this.jFrom = new THREE.Vector3(); this.jTo = new THREE.Vector3(); this.jDur = 0.5;
    this.st = { anim: e.anim || 'idle', emo: e.emo || 'neutral', speed: 0, yawRate: 0, look: { on: false, yaw: 0, pitch: 0 }, jump: -1, jumpUp: true, slope: 0 };
    this.object.position.copy(this.pos); this.object.rotation.y = this.rot;
    this.radius = this.spec.kind === 'parrot' ? 0.2 : (this.spec.leg + this.spec.neckUp + this.spec.headR) * this.spec.s * 0.9;
  }
  geometry(lod) { return this.mgr.geometry(this.spec, this.A, lod); }
  ensure(lod) {
    if (this.lod === lod) return;
    const g = this.geometry(lod);
    if (!this.mesh) {
      const m = petMaterial(this.spec); this.mat = m.material; this.kind = m.kind; this.anim.face = m.face;
      const k = this.mesh = new THREE.SkinnedMesh(g, m.material); k.bindMode = 'detached'; k.bind(this.anim.rig.skeleton, new THREE.Matrix4());
      k.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, this.radius, 0), this.radius * 1.9); k.userData.entityId = this.id; this.object.add(k);
    }
    this.mesh.geometry = g; this.lod = lod;
  }
  set(s) {
    const st = this.st, now = this.mgr.time;
    if (s.pos) {
      const p = s.pos, x = p[0] ?? p.x, y = p[1] ?? p.y, z = p[2] ?? p.z, d = Math.hypot(x - this.to.x, z - this.to.z), dy = y - this.to.y;
      if (d > 1e-4 || Math.abs(dy) > 1e-4) {
        const far = Math.hypot(x - this.pos.x, z - this.pos.z) > 7 || Math.abs(y - this.pos.y) > 2.4;
        const gap = now - this.last; this.last = now; this.gap = gap > 0.6 ? 0.2 : clamp(this.gap * 0.6 + gap * 0.4, 0.016, 0.3);
        const h = Math.hypot(x - this.pos.x, z - this.pos.z), v = y - (this.jT >= 0 ? this.jTo.y : this.pos.y);
        this.to.set(x, y, z);
        if (far) { this.pos.copy(this.to); this.left = 0; this.jT = -1; this.fresh = true; }
        else if (Math.abs(v) > 0.15 && Math.abs(v) > 1.1 * h || (s.anim === 'jump' && this.jT < 0 && h + Math.abs(v) > 0.1)) { // hop on/off furniture
          this.jFrom.copy(this.pos); this.jTo.copy(this.to); this.jT = 0; this.jDur = 0.5 + 0.12 * Math.abs(v) + h * 0.06; st.jumpUp = v > 0;
        } else if (this.jT >= 0) this.jTo.copy(this.to);
        this.left = this.gap;
      }
    }
    if (s.rot !== undefined && s.rot !== null) this.rotTo = s.rot;
    if (s.anim) st.anim = s.anim; if (s.emo) st.emo = s.emo;
    if ('lookAt' in s) this.look = s.lookAt;
  }
  update(dt, dist) {
    const p = this.pos, st = this.st, ox = p.x, oy = p.y, oz = p.z;
    if (this.jT >= 0) {
      this.jT += dt / this.jDur; const k = Math.min(1, this.jT), e = clamp((k - 0.18) / 0.66, 0, 1), up = this.jTo.y - this.jFrom.y;
      p.lerpVectors(this.jFrom, this.jTo, e); const lift = Math.max(0.12, 0.2 + Math.abs(up) * 0.18);
      p.y = this.jFrom.y + up * (up > 0 ? Math.sin(Math.min(1, e * 1.35) * Math.PI / 2) : 1 - Math.cos(e * Math.PI / 2)) + Math.sin(e * Math.PI) * lift * (up > 0 ? 0.55 : 0.8);
      st.jump = k; if (this.jT >= 1) { this.jT = -1; st.jump = -1; p.copy(this.jTo); this.left = this.gap; }
    } else {
      if (this.left > 0) { const f = this.gap < 0.05 ? 1 - Math.exp(-22 * dt) : Math.min(1, dt / Math.max(dt, this.left)); p.lerp(this.to, f); if (this.gap >= 0.05) this.left -= dt; } else p.lerp(this.to, 1 - Math.exp(-14 * dt));
    }
    const d = Math.hypot(p.x - ox, p.z - oz), v = this.fresh ? 0 : d / Math.max(dt, 1e-3); this.fresh = false;
    this.speed = damp(this.speed, st.jump >= 0 ? 0 : v, 16, dt); st.speed = this.speed < 0.05 ? 0 : this.speed;
    this.slope = damp(this.slope, d > 0.002 && st.jump < 0 ? clamp(Math.atan2(p.y - oy, d), -0.6, 0.6) : 0, 8, dt); st.slope = this.slope;
    const r0 = this.rot; this.rot = dampAngle(this.rot, this.rotTo, 11, dt); this.yawRate = damp(this.yawRate, clamp(wrap(this.rot - r0) / Math.max(dt, 1e-3), -6, 6), 9, dt); st.yawRate = this.yawRate;
    this.object.position.copy(p); this.object.rotation.y = this.rot;
    // LOD: hidden far away, cheaper mesh and half-rate animation at mid range
    const m = this.mgr, show = dist < m.far; if (this.mesh) this.mesh.visible = show;
    if (!show) return;
    const want = dist < (this.lod === 0 ? m.near + 2 : m.near) && m.fine < 3 ? 0 : 1; if (!want) m.fine++;
    if (want !== this.lod) { if (m.hasGeometry(this.spec, want)) this.ensure(want); else if (this.lod < 0 && m.hasGeometry(this.spec, 1 - want)) this.ensure(1 - want); else m.request(this, this.lod < 0 ? 1 : want, dist + (this.lod < 0 ? 0 : 100)); }
    if (!this.mesh) return;
    this.mesh.castShadow = dist < 26 && m.quality !== 'low'; this.mesh.receiveShadow = dist < 26;
    const L = this.look, k = st.look; k.on = false;
    if (L) {
      const t = m.resolveLook(L, V); if (t) { this.headPos(V2); V.sub(V2); k.on = true; k.yaw = wrap(Math.atan2(V.x, V.z) - this.rot); k.pitch = Math.atan2(V.y, Math.hypot(V.x, V.z)); if (Math.abs(k.yaw) > 2.2) k.on = false; }
    }
    this.kind.z = damp(this.kind.z, st.emo === 'surprised' || st.emo === 'love' ? 1 : 0, 6, dt);
    this.acc += dt; if (dist > 24 && this.acc < 0.045) return;
    this.anim.update(this.acc, st); this.acc = 0;
  }
  headPos(v) { const r = this.anim.rig; return v.copy(r.p[4]).add(V2b.set(0, this.radius * 0.18, 0)).applyQuaternion(Q.setFromAxisAngle(UP, this.rot)).add(this.object.position); }
  neckPos(v) { const r = this.anim.rig; return v.copy(r.p[3]).lerp(r.p[4], 0.6).applyQuaternion(Q.setFromAxisAngle(UP, this.rot)).add(this.object.position); }
  dispose() { this.object.removeFromParent(); this.mat?.dispose(); this.anim.rig.skeleton.dispose(); }
}
const V2b = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
const cache = new Map();

export class Pets {
  constructor(ctx) {
    this.ctx = ctx; this.group = new THREE.Group(); this.group.name = 'pets'; this.map = new Map(); this.list = []; this.time = 0; this.job = this.want = null; this.wantP = 1e9; this.onSound = null;
    this.leashes = new Map(); this.initLeash(); this.setQuality(ctx.quality || 'high');
  }
  setQuality(q) { this.quality = q; this.near = q === 'low' ? 4 : q === 'medium' ? 7 : 10; this.far = q === 'low' ? 38 : 60; }
  key(spec, lod) { return spec._k || (spec._k = 'b' + (++uid)), spec._k + lod; }
  hasGeometry(spec, lod) { return cache.has(this.key(spec, lod)); }
  geometry(spec, A, lod) { const k = this.key(spec, lod); return cache.get(k); }
  request(p, lod, prio) { if (prio < this.wantP) { this.wantP = prio; this.want = [p.spec, p.A, lod]; } }
  /** Builds models in ≤3 ms slices; when nothing is urgent, prepares the remaining ones. */
  work(ms) {
    if (!this.job) {
      let w = this.want; if (!w) for (const p of this.list) { for (const l of [1, 0]) if (!this.hasGeometry(p.spec, l)) { w = [p.spec, p.A, l]; break; } if (w) break; }
      this.want = null; this.wantP = 1e9; if (!w || this.hasGeometry(w[0], w[2])) return;
      this.job = { k: this.key(w[0], w[2]), g: w[0].kind === 'parrot' ? (function* () { return buildParrot(w[1], w[2]); })() : quadrupedGen(w[1], w[2]) };
    }
    const t = performance.now(); let r; do r = this.job.g.next(); while (!r.done && performance.now() - t < ms); if (r.done) { cache.set(this.job.k, r.value); this.job = null; }
  }
  add(e) { if (this.map.has(e.id)) { this.setState(e.id, e); return this.map.get(e.id); } const p = new Pet(this, e); this.map.set(e.id, p); this.list.push(p); this.group.add(p.object); if (e.lookAt) p.look = e.lookAt; return p; }
  remove(id) { const p = this.map.get(id); if (!p) return; p.dispose(); this.map.delete(id); this.list.splice(this.list.indexOf(p), 1); this.leashes.delete(id); }
  setState(id, s) { this.map.get(id)?.set(s); }
  get(id) { return this.map.get(id) || null; }
  resolveLook(L, v) {
    if (typeof L === 'string') { const p = this.map.get(L); if (p) return p.headPos(v); return this.lookup ? this.lookup(L, v) : null; }
    if (Array.isArray(L)) return v.set(L[0], L.length > 2 ? L[1] : 1.2, L[L.length - 1]);
    return typeof L === 'object' && 'x' in L ? v.set(L.x, L.y ?? 1.2, L.z) : null;
  }
  pick(ray) { let best = null, bd = 1e9; for (const p of this.list) { if (!p.mesh || !p.mesh.visible || !p.object.visible) continue; SPH.center.copy(p.object.position); SPH.center.y += p.radius * 0.8; SPH.radius = p.radius * 0.95; const h = ray.ray.intersectSphere(SPH, V); if (h) { const d = h.distanceTo(ray.ray.origin); if (d < bd) { bd = d; best = p.id; } } } this.pickDistance = bd; return best; }
  /** getPos(v) → Vector3 of the owner's hand; null removes the leash */
  setLeash(id, getPos) { if (getPos) this.leashes.set(id, getPos); else this.leashes.delete(id); }
  initLeash() {
    const n = 18, g = new THREE.CylinderGeometry(1, 1, 1, 5, n, true).rotateZ(-Math.PI / 2).translate(0.5, 0, 0), ig = new THREE.InstancedBufferGeometry(); ig.index = g.index; for (const k of ['position', 'normal']) ig.setAttribute(k, g.attributes[k]);
    this.lA = new THREE.InstancedBufferAttribute(new Float32Array(24), 3); this.lB = new THREE.InstancedBufferAttribute(new Float32Array(32), 4); this.lA.usage = this.lB.usage = THREE.DynamicDrawUsage;
    ig.setAttribute('iA', this.lA); ig.setAttribute('iB', this.lB); ig.instanceCount = 0;
    const m = new THREE.MeshStandardMaterial({ color: '#7a2f28', roughness: 0.6 });
    m.onBeforeCompile = (sh) => { sh.vertexShader = 'attribute vec3 iA; attribute vec4 iB;\n' + sh.vertexShader.replace('#include <begin_vertex>', `float t=position.x; vec3 D=iB.xyz-iA, T=normalize(D+vec3(0.0,-iB.w*4.0*(1.0-2.0*t),0.0)); vec3 sd=normalize(cross(T,vec3(0.001,1.0,0.0))), up=cross(sd,T);
      vec3 transformed=iA+D*t+vec3(0.0,-iB.w*4.0*t*(1.0-t),0.0)+(sd*position.z+up*position.y)*0.0075;`); };
    this.leash = new THREE.Mesh(ig, m); this.leash.frustumCulled = false; this.leash.visible = false; this.leash.castShadow = true; this.group.add(this.leash);
  }
  update(dt, focus) {
    this.time += dt; this.want = null; this.wantP = 1e9; this.fine = 0;
    for (const p of this.list) p.update(dt, Math.hypot(p.pos.x - focus.x, (p.pos.y - focus.y) * 0.5, p.pos.z - focus.z));
    if (this.job || this.want || this.list.length > (this.all || 0)) { const P = this.ctx.perf, ms = !P ? 3 : this.want || P.calm() ? P.slice('creatures', 3) : 0; if (ms > 0) { const t = performance.now(); this.work(ms); P?.done('creatures', performance.now() - t); if (!this.job) this.all = this.list.every((p) => this.hasGeometry(p.spec, 1) && this.hasGeometry(p.spec, 0)) ? this.list.length : 0; } }
    let n = 0;
    if (this.leashes.size) for (const [id, get] of this.leashes) {
      const p = this.map.get(id); if (!p || !p.mesh || !p.mesh.visible || n >= 8) continue;
      const h = get(V) || V; if (!Number.isFinite(h.x)) continue; this.lA.setXYZ(n, h.x, h.y, h.z); const b = p.neckPos(V2), d = b.distanceTo(h); if (d > 6) continue; this.lB.setXYZW(n, b.x, b.y, b.z, Math.max(0.02, Math.min(0.45, (2.1 - d) * 0.3, Math.min(h.y, b.y) - p.pos.y + 0.12))); n++;
    }
    this.leash.visible = n > 0; if (n) { this.leash.geometry.instanceCount = n; this.lA.needsUpdate = this.lB.needsUpdate = true; }
  }
  dispose() { for (const p of [...this.list]) this.remove(p.id); this.leash.geometry.dispose(); this.leash.material.dispose(); for (const g of cache.values()) g.dispose(); cache.clear(); }
}
let uid = 0;
