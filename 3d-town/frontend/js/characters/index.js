/** Characters: every resident and player. One skinned draw per body (three LODs share the skeleton) + at most two for hand props. */
import * as THREE from 'three';
import { normalizeLook, normalizeOutfit, defaultOutfit, seasonOutfit, randomLook } from './styles.js';
import { acquireBody, releaseBody, bodyGeometry, bodySteps } from './build.js';
import { characterMaterial } from './material.js';
import { RigSkeleton, B } from './rig.js';
import { Animator } from './animator.js';
import { ANIMS } from './clips.js';
import { propGeometry, attachMatrix } from './props.js';
import { rng, G } from '../lib/shared.js';
export * from './styles.js';

const V = THREE.Vector3, _v = new V(), _w = new V(), _m = new THREE.Matrix4(), _s = new THREE.Sphere(), _f = new THREE.Frustum(), _pm = new THREE.Matrix4(), IDM = new THREE.Matrix4();
const UMB = ['#c43c35', '#3f6fb5', '#e0a03a', '#5a9a6a', '#8a5fb0', '#d9698f', '#2f7f86', '#d8d2c4'];
const PALM = { L: ['bowl', 'clipboard', 'palette', 'book', 'plate'] };

const CANE = new Set(['idle', 'walk', 'fastwalk', 'talk', 'gesture']);
let LITE = false;
/** geometry slot of a detail level: weak devices use the light model up close */
const slot = (l) => (l === 0 && LITE ? 4 : Math.max(0, l));
/** the shadow is cast by the far model stored behind the main one */
function farShadow(r, o, c, sc, g) { const u = g.userData; if (u.all > u.main) g.setDrawRange(u.main, u.all - u.main); }
function nearAgain(r, o, c, sc, g) { const u = g.userData; if (u.main) g.setDrawRange(0, u.main); }
class Actor {
  constructor(id, look, outfit, name, season) {
    this.season = season;
    this.id = id; this.name = name; this.seed = rng(id)(); this.object = new THREE.Group(); this.object.name = 'chr:' + id; this.look = normalizeLook(look); this.pos = new V(); this.rot = 0; this.prev = new V(); this.has = false;
    this.skel = new RigSkeleton(); this.mesh = null; this.lod = -1; this.acc = 0; this.s = { anim: 'idle', emo: 'neutral', talk: false, prop: null, umbrella: false, lookLocal: null, seat: 0, still: false }; this.lookAt = null; this.lk = new V(); this.props = {}; this.visible = true; this.body = null; this.setOutfit(outfit);
  }
  setOutfit(o) {
    this.sent = o; const n = normalizeOutfit(seasonOutfit(this.look, o, this.season, this.outside), this.look), k = JSON.stringify(n); if (k === this.okey) return; this.okey = k;
    const old = this.body, sameLook = !this.lookNew; this.lookNew = false; this.body = acquireBody(this.look, n); const A = new Animator(this.body.D, this.seed); if (this.anim) { for (const f of ['v', 'ph', 't']) A[f] = this.anim[f]; } this.anim = A; if (!old) return; if (!this.mesh) { releaseBody(old); return; } if (this.live && this.mesh && sameLook) { this.stale = true; if (this.old) releaseBody(old); else this.old = old; return; } // the game keeps the old clothes on until the new ones are built
    const l = this.lod < 0 || this.live ? 2 : this.lod; this.lod = -1; this.setLod(l); releaseBody(old);
  }
  /** season of the town and whether the body is under the open sky */
  setSeason(season, outside = this.outside) { if (season === this.season && outside === this.outside) return; this.season = season; this.outside = outside; this.setOutfit(this.sent); }
  setLook(look, outfit) { this.look = normalizeLook(look); this.okey = null; this.lookNew = true; this.setOutfit(outfit); }
  built(l) { return !!this.body.geo[slot(l)]; }
  setLod(l) {
    if (l === this.lod && !this.stale) return; let g; try { g = bodyGeometry(this.body, slot(l)); } catch (e) { console.error('character build', this.id, e); this.lod = l; return; }
    if (!this.mesh) { const m = (this.mesh = new THREE.SkinnedMesh(g, characterMaterial())); m.bindMode = THREE.DetachedBindMode; m.bind(this.skel, IDM); m.boundingSphere = new THREE.Sphere(new V(0, 0.75, 0), 1.35); m.receiveShadow = true; m.userData.actor = this.id; m.castShadow = !!this.cast; m.onBeforeShadow = farShadow; m.onAfterShadow = nearAgain; this.object.add(m); }
    this.mesh.geometry = g; this.lod = l; if (this.stale) { this.stale = false; if (this.old) releaseBody(this.old); this.old = null; }
  }
  /** hand props follow the pose; slots: R, L, U(mbrella) */
  syncProps() {
    const A = this.anim, p = A.p, def = ANIMS[this.s.anim] || {}, near = this.lod < 2, act = !A.moving || !def.b; let R = this.s.prop, L = null; if (R === 'umbrella') R = null;
    if (act && (def.prop || def.prop2) && !(A.moving && def.b)) { if (!R || def.prop2 || ['book', 'phone', 'box'].includes(def.prop)) R = R && !def.prop2 && R !== 'none' ? R : def.prop; L = def.prop2 || null; }
    if (def.lie) R = L = null; this.slot('R', near || R === 'box' || R === 'guitar' ? R : null); this.slot('L', near ? L : null); this.slot('U', this.s.umbrella && !def.lie ? 'umbrella' : null, UMB[Math.floor(this.seed * 97) % UMB.length]);
    for (const k of ['R', 'L', 'U']) { const o = this.props[k]; if (!o || !o.visible) continue; const side = k === 'R' ? 'R' : 'L';
      if (k === 'R' && p.propSet) o.matrix.copy(p.propM); else if (o.userData.attach === 'chest') { if (o.userData.kind === 'guitar') { p.ch(0.02, -0.08, -0.2, _v); p.prop(_v, p.dirC(-0.5, 0.85, -0.1, new V()), p.dirC(0, -0.1, -1, new V())); } else { p.ch(0, -0.03, 0.25, _v); p.prop(_v, p.dirC(0, 1, 0, new V()), p.dirC(0, 0, 1, new V())); } o.matrix.copy(p.propM); p.propSet = false; } else { p.handM(side, o.matrix); o.matrix.multiply(o.userData.am[side]); }
      const sc = o.userData.kind === 'umbrella' ? this.umbScale() : Math.max(0.72, p.s); o.matrix.scale(_v.set(sc, sc, sc)); if (k === 'U') this.tiltUmbrella(o); }
  }
  umbScale() { const D = this.body.D; return (D.H + 0.14 - D.torsoY(0.62)) / 0.83; }
  /** the canopy is centred above the head whatever the hand does */
  tiltUmbrella(o) { const D = this.body.D, p = this.anim.p, a = _v.setFromMatrixPosition(o.matrix), t = p.at(B.head, 0, D.H + 0.16, 0.03, _w), y = t.sub(a), l = y.length() / 0.83; o.matrix.copy(p.prop(new V().copy(a), y.clone(), new V(0, 0, 1)).propM); p.propSet = false; o.matrix.scale(_v.set(l, l, l)); }
  slot(k, kind, color) {
    let o = this.props[k]; if (!kind) { if (o) o.visible = false; return; } if (o && o.userData.kind === kind) { o.visible = true; return; }
    const g = propGeometry(kind, color); if (!g) { if (o) o.visible = false; return; }
    if (!o) { o = this.props[k] = new THREE.Mesh(g.geo, characterMaterial()); o.matrixAutoUpdate = false; this.object.add(o); } o.geometry = g.geo; o.castShadow = this.cast; o.visible = true; o.userData = { kind, attach: g.attach, am: { L: attachMatrix(g.attach, 1), R: attachMatrix(g.attach, -1) } };
  }
  shadow(on) { if (this.cast === on) return; this.cast = on; this.object.traverse((m) => { if (m.isMesh) m.castShadow = on; }); }
  tick(dt) { const s = this.s, cane = !s.prop && !s.umbrella && this.body.outfit.cane === 'mayor_cane' && CANE.has(s.anim); if (cane) s.prop = 'mayor_cane'; s.near = this.lod < 2; const wave = s.anim === 'wave' && s.touch?.shake; if (wave) s.anim = 'idle'; this.anim.update(dt, s); if (wave) s.anim = 'wave'; if (s.touch) s.touch.shake = false; this.anim.p.skin(this.skel.boneMatrices); this.skel.dirty = true; this.syncProps(); if (cane) s.prop = null; }
  dispose() { releaseBody(this.body); if (this.old) releaseBody(this.old); this.skel.dispose(); this.object.removeFromParent(); }
}

export class Characters {
  constructor(ctx) {
    this.ctx = ctx; this.group = new THREE.Group(); this.group.name = 'characters'; this.list = new Map(); this.order = []; this.local = null; this.frame = 0; this.setQuality(ctx.quality || 'high'); this.blobs(); this.rails = railCells(ctx.world);
    ctx.scene && !this.group.parent && ctx.scene.add(this.group); this.stats = { near: 0, mid: 0, far: 0, updated: 0 };
  }
  /** d = metres where levels 1, 2, 3 start, then shadow and view distance; full = how many people get the full model */
  setQuality(q) { this.q = q; const [d, full, lite] = { low: [[4, 8, 20, 7, 80], 1, true], medium: [[7, 14, 32, 13, 110], 3, true], high: [[8.5, 14, 34, 16, 150], 4, false] }[q] || [[8.5, 14, 34, 16, 150], 4, false]; this.d = d; this.full = full; this.cut = 1e9; if (LITE !== lite) { LITE = lite; for (const a of this.order) if (a.lod === 0) a.stale = true; } }
  blobs() { // soft contact shadows under everybody, one draw
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, vertexShader: 'varying vec2 u; void main(){u=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}', fragmentShader: 'varying vec2 u; void main(){float r=length(u);float a=smoothstep(1.,.15,r)*.34;if(a<.01)discard;gl_FragColor=vec4(.05,.04,.07,a);}' });
    this.blob = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), m, 128); this.blob.count = 0; this.blob.frustumCulled = false; this.blob.renderOrder = 1; this.group.add(this.blob);
  }
  add(e) {
    if (!e || !e.id) return; const t0 = performance.now(); if (this.list.has(e.id)) this.remove(e.id);
    const a = new Actor(e.id, e.look || e.avatar || {}, e.outfit || (e.look && e.look.outfits ? null : e.look), e.name, this.season); a.live = true; this.list.set(e.id, a); this.order.push(a); this.group.add(a.object); const p = e.pos; if (p) { a.pos.set(p[0] ?? p.x, p[1] ?? p.y, p[2] ?? p.z); a.prev.copy(a.pos); a.object.position.copy(a.pos); a.has = true; } a.rot = e.rot || 0; a.object.rotation.y = a.rot; a.prevRot = a.rot;
    Object.assign(a.s, { anim: e.anim || 'idle', emo: e.emo || 'neutral', prop: e.prop || null, talk: !!e.talk }); if (e.anim === 'umbrella_walk') a.s.umbrella = true; this.spent = (this.spent || 0) + performance.now() - t0; return a;
  }
  remove(id) { const a = this.list.get(id); if (!a) return; a.dispose(); this.list.delete(id); this.order.splice(this.order.indexOf(a), 1); if (this.local === a) this.local = null; }
  setClock(c) { const s = c && c.season; if (!s || s === this.season) return; this.season = s; this.local?.setSeason(s); } // the others change two per frame in update()
  setLocal(id) { this.local = this.list.get(id) || null; }
  setState(id, s) {
    const a = this.list.get(id); if (!a || !s) return; const p = s.pos; if (p) { a.pos.set(p.x ?? p[0], p.y ?? p[1], p.z ?? p[2]); if (!a.has) { a.prev.copy(a.pos); a.has = true; } }
    if (s.rot !== undefined) a.rot = s.rot; const t = a.s; if (s.anim !== undefined) t.anim = ANIMS[s.anim] ? s.anim : 'idle'; if (s.emo !== undefined) t.emo = s.emo || 'neutral'; if (s.tired !== undefined) t.tired = s.tired; if (s.talk !== undefined) t.talk = !!s.talk; if (s.hide !== undefined) t.hide = s.hide; if (s.prop !== undefined) t.prop = s.prop && s.prop !== 'none' ? s.prop : null; if (s.umbrella !== undefined || s.anim !== undefined) t.umbrella = !!s.umbrella || t.anim === 'umbrella_walk' || t.prop === 'umbrella';
    if (s.lookAt !== undefined) a.lookAt = s.lookAt; if (s.pitch !== undefined) a.pitch = s.pitch; if (s.roll !== undefined) a.roll = s.roll; if (s.outfit) a.setOutfit(s.outfit); if (s.look) a.setLook(s.look, s.outfit);
  }
  get(id) { const a = this.list.get(id); if (!a) return null; return (a.api ||= { object: a.object, headPos: (v) => { const D = a.body.D; a.anim.p.at(B.head, 0, D.H + 0.06, 0, v); return a.object.localToWorld(v); }, actor: a }); }
  pick(ray) {
    let best = null, bd = 1e9; const r = ray.ray; for (const a of this.order) { if (!a.object.visible) continue; const h = a.body.D.H; for (let i = 0; i < 3; i++) { const lie = a.s.anim === 'sleep'; _v.copy(a.pos); if (lie) { _v.x += Math.sin(a.rot) * (i - 1) * 0.5; _v.z += Math.cos(a.rot) * (i - 1) * 0.5; _v.y += 0.15; } else _v.y += h * (0.2 + i * 0.3) - (a.anim.seated ? 0.35 : 0); _s.set(_v, h * 0.21); if (r.intersectSphere(_s, _w)) { const d = _w.distanceTo(r.origin); if (d < bd) { bd = d; best = a.id; } } } } return best;
  }
  _lookLocal(a) {
    let l = a.lookAt; if (!l) return null; if (typeof l === 'string') { const o = this.list.get(l); if (!o) return null; _v.copy(o.pos); _v.y += o.body.D.cY - (o.anim.seated ? 0.3 : 0); } else _v.set(l.x ?? l[0], l.y ?? l[1], l.z ?? l[2]);
    _v.sub(a.pos); const c = Math.cos(a.rot), s = Math.sin(a.rot); return a.lk.set(_v.x * c - _v.z * s, _v.y, _v.x * s + _v.z * c);
  }
  update(dt) {
    this.t0 = performance.now(); this.time = (this.time || 0) + dt;
    if (!(dt > 0)) return; const cam = this.ctx.camera, F = ++this.frame, st = this.stats; st.near = st.mid = st.far = st.updated = 0; cam.updateMatrixWorld(); _f.setFromProjectionMatrix(_pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)); let bi = 0; const want = [], rank = []; const phy = this.ctx.physics;
    let dress = 1; if (this.season) this.order.forEach((a, i) => {
      if (a.season !== this.season && dress > 0) { dress--; a.setSeason(this.season); }
      if (phy?.locate && (a.indoor === undefined || (F + i) % 45 === 0) && cam.position.distanceTo(a.pos) < 60) { try { a.indoor = !!phy.locate(a.pos.x, a.pos.y + 0.05, a.pos.z)[0]; } catch { a.indoor = false; } if (a.outside !== !a.indoor && a.has) a.setSeason(a.season, !a.indoor); }
    });
    this.order.forEach((a, i) => {
      const o = a.object, A = a.anim, def = ANIMS[a.s.anim] || {}; const dx = a.pos.x - a.prev.x, dz = a.pos.z - a.prev.z, dy = a.pos.y - a.prev.y, dist = Math.hypot(dx, dz), jump = dist > 2.5; a.prev.copy(a.pos);
      const v = jump || def.lie || def.seat || a.drop !== undefined ? 0 : dist / dt, acc = (v - A.v) / Math.max(dt, 1e-3); if (!jump) { A.v += (v - A.v) * (1 - Math.exp(-12 * dt)); if (A.v < 0.02) A.v = 0; } else A.first = true; if (dist > 1e-4) a.dirDot = (dx * Math.sin(a.rot) + dz * Math.cos(a.rot)) / dist; A.back = dist > 1e-4 && (dx * Math.sin(a.rot) + dz * Math.cos(a.rot)) / dist < -0.5;
      let dr = (a.rot - (a.prevRot ?? a.rot)) % (Math.PI * 2); if (dr > Math.PI) dr -= Math.PI * 2; if (dr < -Math.PI) dr += Math.PI * 2; a.prevRot = a.rot; A.turn += (dr / dt - A.turn) * (1 - Math.exp(-10 * dt)); A.lean += (Math.max(-0.12, Math.min(0.14, acc * 0.012)) - A.lean) * (1 - Math.exp(-7 * dt)); A.bank += (Math.max(-0.16, Math.min(0.16, A.turn * Math.min(1, A.v / 4) * 0.05)) - A.bank) * (1 - Math.exp(-7 * dt)); A.vy = dy / dt;
      o.position.copy(a.pos); o.rotation.set(a.pitch || 0, a.rot, a.roll || 0, 'YXZ');
      const d = cam.position.distanceTo(a.pos), vis = _f.intersectsSphere(_s.set(_v.copy(a.pos).setY(a.pos.y + 0.8), 1.4)), me = a === this.local, k = a.lod === 0 ? 1.12 : 1, in1 = a.lod >= 0 && a.lod < 2 ? 1.08 : 1, in2 = a.lod >= 0 && a.lod < 3 ? 1.08 : 1; if (!me && vis && d < this.d[0] * 1.12) rank.push(d);
      let L = (me && d < 14) || (d < this.d[0] * k && d <= this.cut * (a.lod === 0 ? 1.1 : 1)) ? 0 : d < this.d[1] * in1 ? 1 : d < this.d[2] * in2 ? 2 : 3; if (L < 3 && !vis && a.lod >= 0) L = a.lod; if (L !== a.lod || a.stale) { if (a.built(L)) a.setLod(L); else { if (a.lod < 0 && a.built(2)) a.setLod(2); want.push({ a, L: a.lod < 0 ? 2 : L, k: (a.lod < 0 ? -1000 : 0) + (me ? -500 : 0) + (vis ? 0 : 200) + d }); } }
      if (L === 0) st.near++; else if (L === 1) st.mid++; else st.far++; a.shadow(d < this.d[3] || (me && d < 40)); o.visible = d < this.d[4] && !a.s.hide;
      a.acc += dt; const every = !vis ? 12 : a.lod === 0 ? 1 : a.lod === 1 ? (d > this.d[1] * 0.65 ? 2 : 1) : a.lod === 2 ? (this.q === 'low' ? 3 : 2) : this.q === 'low' ? 5 : 4;
      if ((F + i) % every === 0 || A.first) {
        if (phy && !A.moving && (def.seat || a.s.anim !== a.sa || Math.abs(a.pos.y - (a.fy ?? 1e9)) > 0.04 || F % 60 === i % 60)) { a.sa = a.s.anim; a.fy = a.pos.y; let g = null; try { g = phy.ground(a.pos.x, a.pos.z, a.pos.y - 0.3); } catch {} a.floor = g === null || g === undefined ? a.pos.y - 0.45 : g; } a.s.ride = a.drop !== undefined; if (a.s.ride) a.s.seat = a.drop; else { const h = a.pos.y - (a.floor ?? a.pos.y); a.s.seat = h > 0.12 && h < 0.95 ? h : 0; }
        if (phy && (me || (L === 0 && A.air > 0.01) || Math.abs(A.vy) > 1.2) && !def.seat && !def.lie) { let g = null; try { g = phy.ground(a.pos.x, a.pos.z, a.pos.y); } catch {} const h = g === null ? 0 : a.pos.y - g; if (h > 0.12) a.fell = Math.min(a.fell || 0, A.vy); else if (a.fell) { A.land = Math.min(1, -a.fell * 0.3); A.landT = 0; a.fell = 0; } A.air += ((h > 0.14 ? Math.min(1, (h - 0.1) * 4) : 0) - A.air) * (1 - Math.exp(-16 * a.acc)); }
        const near = phy && L === 0 && vis && !def.lie && !def.seat && !A.seated; a.s.terrain = near ? (a.ter ||= terrain(a, phy)) : null; a.s.gy = a.pos.y; a.s.snow = near && G.snow.value > 0.45 && !a.indoor ? 1 : 0; if (near) this._near(a, phy, F + i, a.acc); else a.s.touch = null; a.s.meet = null; if (L < 2 && !A.moving && (a.s.anim === 'hug' || a.s.anim === 'wave')) this._meet(a);
        a.s.lookLocal = this._lookLocal(a); if (a.mesh) a.tick(a.acc); a.acc = 0; st.updated++;
      }
      if (vis && d < 70 && bi < 128 && !def.lie) { const y = a.pos.y - (A.seated ? A.drop : 0) + 0.018, w = A.seated ? 0.75 : 0.62 * (0.7 + a.body.D.H * 0.22) / 1.05; this.blob.setMatrixAt(bi++, _m.makeScale(w, 1, w * 0.9).setPosition(a.pos.x, y, a.pos.z)); }
    });
    const lim = this.full - 1; this.cut = rank.length > lim ? (lim > 0 ? rank.sort((x, y) => x - y)[lim - 1] : 0) : 1e9; // the player is always one of the full models
    this._build(want);
    this.blob.count = bi; if (bi) this.blob.instanceMatrix.needsUpdate = true;
  }
  /** what a free hand can hold: a closed door ahead, else a rail beside the body */
  _near(a, phy, f, dt) {
    const s = a.s, P = a.pos, c = Math.cos(a.rot), n = Math.sin(a.rot), D = a.body.D, loc = (x, y, z, o) => { x -= P.x; z -= P.z; return o.set(x * c - z * n, y - P.y, x * n + z * c); };
    if (!this.season && (f % 45 === 0 || a.indoor === undefined)) try { a.indoor = !!phy.locate(P.x, P.y + 0.05, P.z)[0]; } catch { a.indoor = false; }
    if (f % 8 === 0) {
      a.hold = null; let ids = []; try { ids = phy.doorsNear ? phy.doorsNear(P.x, P.y, P.z, 1.15) : []; } catch {}
      for (const id of ids) { const d = phy.doors.get(id); if (!d || d.open > 0.4 || d.kind === 'double' || Math.abs(d.y - P.y) > 0.5) continue; const x = -(d.hinge || 1) * (d.w / 2 - 0.1); loc(d.x + Math.cos(d.rot) * x, d.y + 0.98, d.z - Math.sin(d.rot) * x, _w); if (_w.z > 0.12 && _w.z < 0.75 && Math.abs(_w.x) < 0.55) { a.hold = { door: d, x }; break; } }
      if (!a.hold && D.shY > 0.86) { let bd = 0.62; for (const r of this.rails.get(Math.floor(P.x / 4) + ',' + Math.floor(P.z / 4)) || []) { const t = seg(r, P.x, P.z), y = r.ay + (r.by - r.ay) * t, dx = r.ax + (r.bx - r.ax) * t - P.x, dz = r.az + (r.bz - r.az) * t - P.z, q = Math.hypot(dx, dz), al = Math.abs(((r.bx - r.ax) * n + (r.bz - r.az) * c) / r.l); if (q < bd && al > 0.75 && Math.abs(y - P.y - 0.95) < 0.35) { bd = q; a.hold = { rail: r }; } } }
    }
    const t = (a.tch ||= { pos: new V(), dir: new V(), n: new V() }); t.busy = false;
    const h = a.hold; if (!h || A_run(a)) { s.touch = this._wall(a, phy, f, dt, t) ? t : null; return; }
    if (h.door) { const d = h.door; loc(d.x + Math.cos(d.rot) * h.x, d.y + 0.98, d.z - Math.sin(d.rot) * h.x, t.pos); t.pos.z -= 0.05; t.dir.set(0, 0.15, 1); t.door = true; t.curl = 0.7; t.n.set(t.pos.x > 0 ? -0.5 : 0.5, -0.4, 0.4); if (d.open > 0.4) { s.touch = null; return; } }
    else { const r = h.rail, u = Math.max(r.a0 ? -0.4 : 0, Math.min(r.b0 ? 1.4 : 1, ((P.x + n * 0.2 - r.ax) * (r.bx - r.ax) + (P.z + c * 0.2 - r.az) * (r.bz - r.az)) / (r.l * r.l))), sg = (r.bx - r.ax) * n + (r.bz - r.az) * c > 0 ? 1 : -1; loc(r.ax + (r.bx - r.ax) * u, r.ay + (r.by - r.ay) * u + 0.035, r.az + (r.bz - r.az) * u, t.pos); t.dir.set(0, ((r.by - r.ay) / r.l) * sg, 1).normalize(); t.door = false; t.curl = 0.42; t.n.set(t.pos.x > 0 ? -0.15 : 0.15, -1, 0); }
    t.side = t.pos.x > 0 ? 'L' : 'R'; s.touch = t;
  }
  /** walked into a wall: the palm goes up on it, also while sliding along; never moves the body */
  _wall(a, phy, f, dt, t) {
    const A = a.anim, P = a.pos, c = Math.cos(a.rot), n = Math.sin(a.rot), D = a.body.D, w = (a.wal ||= { t: 0, stop: 9, d: 0, k: 0 });
    const slide = A.v > 0.25 && a.dirDot < 0.88; if (A.v > 0.6) w.stop = 0; else w.stop += dt; w.t -= dt;
    if (f % 4 === 0 && (slide || (w.stop > 0 && w.stop < 0.35) || w.t > 0)) {
      const y = P.y + D.shY * 0.93, free = (x, r) => phy.lineClear(P.x + x * c, y, P.z - x * n, P.x + x * c + n * r, y, P.z - x * n + c * r, 0, true), far = 0.52;
      const dist = (x) => { if (free(x, far)) return 9; let lo = 0.08, hi = far; for (let i = 0; i < 6; i++) { const m = (lo + hi) / 2; if (free(x, m)) lo = m; else hi = m; } return lo; };
      let l = 9, r = 9; try { l = dist(0.14); r = dist(-0.14); } catch {}
      if (l < 9 || r < 9) { if (w.t <= 0) w.sg = Math.abs(l - r) < 0.02 ? (a.id.charCodeAt(a.id.length - 1) % 2 ? 1 : -1) : l < r ? 1 : -1; const d = w.sg > 0 ? l : r, o = w.sg > 0 ? r : l; if (d < 9) { w.d = d; w.sl = o < 9 ? Math.max(-1, Math.min(1, (d - o) / 0.28)) * w.sg : 0; if (slide || w.stop < 0.35) w.t = 1.5; } else w.t = 0; } else w.t = 0;
    }
    if (w.t <= 0) return false; t.side = w.sg > 0 ? 'L' : 'R'; t.door = false; t.busy = true; t.curl = 0.1; t.n.set(-w.sl, 0, 1).normalize(); t.pos.set(w.sg * 0.14, D.shY * 0.93, w.d - 0.012); t.dir.set(w.sg * 0.12, 1, 0.05).normalize(); return true;
  }
  /** two people who greet or hug each other face to face: hands meet, bodies stay where Physics put them */
  _meet(a) {
    const s = a.s, P = a.pos, n = Math.sin(a.rot), c = Math.cos(a.rot), hug = s.anim === 'hug'; let b = null, bd = hug ? 0.8 : 1.08;
    for (const o of this.order) { if (o === a || o.s.anim !== s.anim || Math.abs(o.pos.y - P.y) > 0.25) continue; const x = o.pos.x - P.x, z = o.pos.z - P.z, d = Math.hypot(x, z); if (d < bd && d > 0.2 && (x * n + z * c) / d > 0.8 && -(x * Math.sin(o.rot) + z * Math.cos(o.rot)) / d > 0.8) { bd = d; b = o; } }
    if (!b) return; const x = b.pos.x - P.x, z = b.pos.z - P.z, lx = x * c - z * n, lz = x * n + z * c; if (hug) { s.meet = (a.mt ||= new V()).set(lx, b.pos.y - P.y, lz); return; }
    if (s.prop || b.s.prop) return; const t = (a.tch ||= { pos: new V(), dir: new V(), n: new V() }), y = (a.body.D.shY + b.body.D.shY) * 0.405 + (b.pos.y - P.y) / 2, l = Math.hypot(lx, lz) || 1;
    t.side = 'R'; t.door = false; t.busy = true; t.shake = true; t.gap = l; t.curl = 0.5; t.pos.set(lx / 2 - 0.013 * lz / l, y + 0.022 * Math.sin((this.time || 0) * 11), lz / 2 + 0.013 * lx / l); t.dir.set(lx / l, 0.05, lz / l); t.n.set(lz / l, 0, -lx / l); s.touch = t; s.meet = t.pos;
  }
  /** geometry is built a few milliseconds per frame, nearest first */
  _build(want) {
    let j = this.job; if (!j && !want.length) return; want.sort((x, y) => x.k - y.k); const P = this.ctx.perf, own = want.length > 0 && want[0].k < -400, t0 = performance.now(), budget = P ? P.slice('characters', own ? 5.5 : 3.5, want.length > 0 && want[0].k < -1400) : own ? 5.5 : 3.5; this.spent = 0; if (budget <= 0) return;
    do {
      if (!j) { const w = want.shift(); if (!w) break; const s = slot(w.L); if (w.a.body.geo[s]) continue; j = this.job = { e: w.a.body, L: s, id: w.a.id, it: bodySteps(w.a.body, s) }; }
      let done = true; try { done = j.it.next().done; } catch (e) { console.error('character build', j.id, e); j.e.geo[j.L] = j.e.geo.find((g) => g) || new THREE.BufferGeometry(); } if (done) j = this.job = null;
    } while (performance.now() - t0 < budget); P?.done('characters', performance.now() - t0);
  }
  buildPreview(look, outfit) { return buildPreview(look, outfit); }
  dispose() { for (const a of this.order) a.dispose(); this.list.clear(); this.order.length = 0; this.blob.geometry.dispose(); this.blob.material.dispose(); this.group.removeFromParent(); }
}

const seg = (r, x, z) => Math.max(0, Math.min(1, ((x - r.ax) * (r.bx - r.ax) + (z - r.az) * (r.bz - r.az)) / (r.l * r.l)));
const A_run = (a) => a.anim.v > 2.4;
/** ground height around a character in its own space */
const terrain = (a, phy) => (x, z) => { const c = Math.cos(a.rot), s = Math.sin(a.rot), g = phy.ground(a.pos.x + x * c + z * s, a.pos.z - x * s + z * c, a.pos.y); return g === null || g === undefined ? 0 : Math.max(-0.42, Math.min(0.42, g - a.pos.y)); };
/** hand rails of bridges and stairs, by 4 m cells; a0, b0 = the rail goes on past that end */
function railCells(w) {
  const M = new Map(), put = (r) => { r.l = Math.hypot(r.bx - r.ax, r.bz - r.az); if (r.l < 0.3) return; for (let q = 0, n = Math.ceil(r.l / 2); q <= n; q++) for (const dx of [-1, 1]) for (const dz of [-1, 1]) { const k = Math.floor((r.ax + (r.bx - r.ax) * q / n + dx) / 4) + ',' + Math.floor((r.az + (r.bz - r.az) * q / n + dz) / 4); let l = M.get(k); if (!l) M.set(k, (l = [])); if (!l.includes(r)) l.push(r); } };
  if (!w) return M;
  for (const b of w.bridges || []) { const h = b.material === 'stone' ? 0.95 : 0.955, sn = Math.sin(b.rotY), cs = Math.cos(b.rotY), up = (x, z) => 0.05 + b.rise * Math.max(0, 1 - (2 * ((x - b.x) * sn + (z - b.z) * cs) / b.length) ** 2) + h; for (const r of b.rails || []) for (let q = 0; q < 10; q++) { const at = (k) => [r.ax + (r.bx - r.ax) * k / 10, r.az + (r.bz - r.az) * k / 10], [ax, az] = at(q), [bx, bz] = at(q + 1); put({ ax, az, bx, bz, ay: up(ax, az), by: up(bx, bz), a0: q > 0, b0: q < 9 }); } }
  for (const b of w.buildings || []) { const c = Math.cos(b.rotY), s = Math.sin(b.rotY), y0 = b.y || 0; for (const st of b.stairs || []) for (const r of st.rails || []) put({ ax: b.x + r.ax * c + r.az * s, az: b.z - r.ax * s + r.az * c, ay: y0 + r.ay + 0.92, bx: b.x + r.bx * c + r.bz * s, bz: b.z - r.bx * s + r.bz * c, by: y0 + r.by + 0.92 }); }
  return M;
}
/** Stand-alone character for the customizer and profile cards. */
export function buildPreview(look, outfit) {
  const a = new Actor('preview' + Math.random(), look, outfit); a.setLod(0); a.shadow(true); a.object.updateMatrixWorld(); a.tick(0.016);
  return {
    object: a.object, actor: a, update(dt) { if (dt > 0) a.tick(dt); }, setLook(l, o) { a.setLook(l, o); a.setLod(0); a.tick(0.016); }, setAnim(n) { a.s.anim = ANIMS[n] ? n : 'idle'; a.s.umbrella = n === 'umbrella_walk'; const w = { walk: 1.7, fastwalk: 2.6, run: 4.6, carry_walk: 1.5, umbrella_walk: 1.6 }[n] || 0; a.anim.v = w; const d = ANIMS[n] || {}; a.s.seat = d.seat ? 0.45 : 0; },
    setEmo(e) { a.s.emo = e || 'neutral'; }, setProp(p) { a.s.prop = p || null; }, setTalk(t) { a.s.talk = !!t; }, headPos(v) { const D = a.body.D; a.anim.p.at(B.head, 0, D.H, 0, v); return a.object.localToWorld(v); }, dispose() { a.dispose(); },
  };
}
export { randomLook, ANIMS };
