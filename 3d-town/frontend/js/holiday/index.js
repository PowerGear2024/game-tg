/**
 * New Year in the town (CONTRACT §11). Owner: HOLIDAY.
 *   const h = new Holiday(ctx)          ctx {scene, camera, world, quality, env?, focus?, jobs?}; world = the old quarter (its fountain carries the small tree)
 *   h.mount({props, physics, inter})    big city: stalls, their counters and collisions of the fair on Freedom Square come and go with the holiday
 *   await h.settle(ms)                  behind a loading screen: the trees near the camera are finished; otherwise they grow in ctx.jobs while the game runs
 *   h.setHoliday(msg)                   server message `holiday` {active, event:'newyear'|'oldnewyear', year, secondsToMidnight, fireworks?, happy?, tree?: {x,y,z,scale}}
 *   h.update(dt) · h.setQuality(q) · h.fireworks(sec) · h.near(x, z, r) → is a tree that close? · h.dispose()
 *   h.onSound = (kind, {x,y,z}, metres) kind: firework_launch | firework_burst | firework_crackle | countdown
 *   h.onCountdown = (sec)               10..1 and 0 at midnight
 * msg.tree = the main tree (world `city`); its fair is shared/holiday.json. Both trees are one model (tree.js). The fountain under the small one is hidden by the caller.
 */
import * as THREE from 'three';
import { G, clamp } from '../lib/shared.js';
import { Tree, TreeModel, HU } from './tree.js';
import { Bulbs } from './lights.js';
import { Kit } from './toys.js';
import { dressTown, Banner } from './town.js';
import { Fireworks } from './fireworks.js';

const SHOW = { newyear: 180, oldnewyear: 90 };

const SEE = 150, FAIR = 170;   // metres: small decor and stalls are there only for those who are near

/** One place with a tree and everything around it. */
class Site {
  constructor(hol, pos, scale, plan = null) { this.hol = hol; this.pos = pos; this.scale = scale; this.plan = plan; this.group = new THREE.Group(); this.group.name = plan ? 'holiday-main' : 'holiday-quarter'; hol.group.add(this.group); this.tree = null; this.near = null; }
  * build(world) {
    const h = this.hol, M = h.model, low = h.low; if (!M.ready) yield* M.build(!h.ctx.jobs); this.tree = new Tree(M, h.quality, this); this.group.add(this.tree.group); this.lod(); yield;
    const E = h.ctx.env, s = this.scale; this.light = E?.registerLight?.({ pos: this.pos.clone().add(new THREE.Vector3(0, 5.2 * s, 0)), color: '#ffb15a', intensity: 80 * s * s, range: 20 * s, halo: 0, isOn: () => (h.active ? HU.uOn.value : 0) });
    try {
      const kit = new Kit(), list = [], D = this.decor = yield* dressTown(world, kit, list, this.pos, this.plan); yield;
      const even = (l) => l.map((b, i) => [(i * 0.6180339) % 1, b]).sort((a, b) => a[0] - b[0]).map((q) => q[1]); if (this.plan) D.fir.c = even(D.fir.c);
      const solid = this.solid = new THREE.Mesh(yield* kit.steps(), M.toyMat), fir = this.fir = new THREE.Mesh(yield* D.fir.steps(), M.mat); solid.receiveShadow = fir.receiveShadow = true; fir.castShadow = false; solid.name = 'holiday-decor'; fir.name = 'holiday-fir'; solid.raycast = fir.raycast = () => {}; yield;
      // garlands of houses go last; every list thins out evenly on weak devices
      const own = even(list.filter((b) => b.s < 10)), eave = even(list.filter((b) => b.s >= 10)); this.nOwn = own.length; this.nEave = eave.length;
      yield; this.bulbs = new Bulbs([...own, ...eave]); yield; const B = new THREE.Box3(), v = new THREE.Vector3(); for (const b of list) B.expandByPoint(v.set(...b.p)); this.bulbs.mesh.geometry.boundingSphere = B.getBoundingSphere(new THREE.Sphere()); this.bulbs.mesh.frustumCulled = list.length > 0; yield;
      const near = this.near = new THREE.Group(); near.add(solid, fir, this.bulbs.mesh);
      if (D.boards.length) { this.banner = new Banner(D.boards, low, h.sites.find((q) => q.banner)?.banner); near.add(this.banner.mesh); if (!this.banner.twin) { yield; this.banner.row(0, 'С Новым годом!'); this.banner.x.getImageData(0, 0, 1, 1); /* draws now: the first large letters take long */ } yield; h._banner(); yield; }
      this.group.add(near);
    } catch (e) { console.warn('holiday decor', e); }
    this.setQuality(h.quality);
  }
  dist() { return this.hol.ctx.camera.position.distanceTo(this.pos); }
  lod() { const d = this.dist(); this.tree?.lod(d); if (this.near) this.near.visible = d < SEE * (this.near.visible ? 1.05 : 1); return d; }
  setQuality(q) { this.tree?.setQuality(q); if (this.bulbs) this.bulbs.mesh.geometry.instanceCount = q === 'low' ? this.nOwn * (this.plan ? 0.5 : 1) + (this.nEave >> 1) | 0 : this.nOwn + this.nEave; if (this.solid) this.solid.castShadow = q === 'high'; if (this.fir && this.plan) this.fir.geometry.setDrawRange(0, q === 'low' ? Math.floor(this.fir.geometry.index.count / 12 * 0.45) * 12 : Infinity); }
  dispose() { this.light?.remove?.(); this.tree?.dispose(); this.solid?.geometry.dispose(); this.fir?.geometry.dispose(); this.bulbs?.dispose(); this.banner?.dispose(); this.group.removeFromParent(); }
}

export class Holiday {
  constructor(ctx) {
    this.ctx = ctx; this.group = new THREE.Group(); this.group.name = 'holiday'; const f = (ctx.world?.props || []).find((p) => p.kind === 'fountain_main') || { x: 0, z: 0 }; this.pos = new THREE.Vector3(f.x, f.y || 0, f.z); this.quality = ctx.quality || 'high'; this.low = ctx.quality === 'low';
    this.active = true; this.state = { event: 'newyear', year: 0, at: Infinity, happy: '' }; this.onSound = null; this.onCountdown = null; this._sec = 99; this._slow = 0; this._inside = 0; this.works = new Set(); this.io = null; this.fair = false;
    this.model = new TreeModel(); this.sites = [new Site(this, this.pos, 1)]; this.main = null; this.fw = new Fireworks(ctx, ctx.quality); this.fw.tree = this.pos; this.group.add(this.fw.mesh); this.fw.onSound = (...a) => this.onSound?.(...a);
    { const c = document.createElement('canvas'); c.width = c.height = 256; const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; this.digit = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, depthTest: false, fog: false, blending: THREE.AdditiveBlending, color: new THREE.Color(3, 2.6, 2) })); this.digit.renderOrder = 61; this.digit.cv = c; this.group.add(this.digit); this.digit.scale.set(0.001, 0.001, 1); this.digit.pop = 0; this.digit.material.opacity = 0; }
    this._work(() => this.sites[0].build(ctx.world), 'quarter'); this.setQuality(this.quality); ctx.scene.add(this.group);
  }
  /** Long work goes into the common queue, one piece after another; without a queue (previews) it is done at once. */
  _work(gen, name) {
    const J = this.ctx.jobs, self = this; if (!J) { const it = gen(); while (!it.next().done); return; }
    const before = [...this.works]; const job = J.add(function* () { while (before.some((j) => !j.dead)) yield 'wait'; yield* gen(); }, { prio: 1, name, owner: 'holiday' }); this.works.add(job); job.done.then(() => self.works.delete(job));
  }
  /** Behind a loading screen: finish what stands within sight, at most `ms`. */
  async settle(ms = 8000) { const t = performance.now(), J = this.ctx.jobs; while (J && this.works.size && performance.now() - t < ms) { J.run(24); await new Promise((r) => setTimeout(r, 0)); } }
  mount(io = {}) { this.io = io; this._slow = 0; }
  /** The main tree of the city: place from the server, fair from shared/holiday.json. */
  async _city(t) {
    if (this.main !== null) return; this.main = false;
    try {
      const r = await fetch('/shared/holiday.json'), plan = r.ok ? (await r.json()).city : null; if (!plan || this.gone) return;
      const s = this.main = new Site(this, new THREE.Vector3(+t.x, +t.y || 0, +t.z), +t.scale || 1.5, plan); this.sites.push(s); this._work(() => s.build(this.ctx.world), 'freedom-square');
    } catch (e) { this.main = null; console.warn('holiday main tree', e); }
  }
  /** Stalls and collisions of the fair: collisions as long as the holiday lasts, models for those who are near. */
  _fair() {
    const P = this.main && this.main.plan, io = this.io; if (!P || !io) return; const on = this.active;
    if (on !== Boolean(this._solid)) { this._solid = on; if (on) io.physics?.addArea?.({ id: P.id, colliders: P.colliders }); else io.physics?.dropArea?.(P.id);
      if (P.fair && io.inter) { if (on) { const g = io.inter.addPart(P.id, { interact: P.fair.interact }, []); while (!g.next().done); } else io.inter.removePart(P.id); } } // the counters: buying and the seller's place
    const d = this.main.dist(), want = on && d < FAIR * (this.fair ? 1.1 : 1); if (want !== this.fair && io.props) { this.fair = want; if (want) io.props.addChunk?.(P.id, { props: P.props }); else io.props.removeChunk?.(P.id); }
  }
  near(x, z, r = 6) { return this.active && this.sites.some((s) => Math.hypot(s.pos.x - x, s.pos.z - z) < r * s.scale); }
  setQuality(q = 'high') { this.quality = q; for (const s of this.sites) s.setQuality(q); this.fw.setQuality(q); }
  setHoliday(m = {}) {
    this.active = this.group.visible = Boolean(m.active); if (m.tree) this._city(m.tree); this._fair(); if (!this.active) { this.fw.stop(); return; }
    const left = Number(m.secondsToMidnight), S = this.state; S.event = m.event === 'oldnewyear' ? 'oldnewyear' : 'newyear'; S.year = m.year || S.year || new Date().getFullYear() + 1; S.happy = m.happy || '';
    if (Number.isFinite(left)) { const at = performance.now() + left * 1000; if (!(left <= 0 && S.at <= performance.now())) { S.at = at; if (left <= 0 && this._sec > 0 && this._sec <= 10) this.onCountdown?.(0); this._sec = left <= 0 ? 0 : 99; } }
    if (m.fireworks > 3 && this.fw.left < m.fireworks - 8) this.fireworks(m.fireworks); this._slow = 0; this._banner();
  }
  /** Fire the salute for `sec` seconds. */
  fireworks(sec = 30) { if (this.active) this.fw.start(sec, this.state.year ? String(this.state.year) : undefined); }
  _left() { return (this.state.at - performance.now()) / 1000; }
  _banner() { const S = this.state, b = this.sites.find((s) => s.banner && !s.banner.twin)?.banner; if (b) { if (S.at < Infinity) b.set(S.event, S.year, this._left(), S.happy); else b.set('newyear', 0, 9e9); } }
  _countdown() {
    const left = this._left(), s = Math.ceil(left); if (left <= 0 && this.digit.visible && !this.fw.warm) this._digit(0); // also when the server's midnight came before ours
    if (s === this._sec || this.state.at === Infinity) return; const was = this._sec; this._sec = s;
    if (s <= 10 && s > 0) { this._digit(s); this.onCountdown?.(s); this.onSound?.('countdown', this.fw.tree, 0); }
    else if (s <= 0 && was > 0 && was < 90) { this._digit(0); this.onCountdown?.(0); this.fireworks(SHOW[this.state.event]); }
    if (left < 7200 || s % 60 === 0) this._banner();
  }
  /** Glowing number in the upper part of the view during the last ten seconds. */
  _digit(n) {
    if (!n) { this.digit.visible = false; return; }
    const c = this.digit.cv, x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, 256, 256); x.font = '900 190px Georgia,serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.shadowColor = '#ff9a2a'; x.shadowBlur = 34; x.fillStyle = '#ffd98a'; x.fillText(n, 128, 138); x.shadowBlur = 0; this.digit.material.map.needsUpdate = true; this.digit.visible = true; this.digit.pop = 1;
  }
  /** Lights, wreath and bow of a house whose walls are cut open disappear together with them. */
  _cut() {
    const f = this.ctx.focus, q = this.sites[0], D = q.decor; if (!f || !D || !q.near?.visible) return; let g = 0; for (const h of D.houses) { const dx = f.x - h.x, dz = f.z - h.z; if (Math.abs(dx * h.cs - dz * h.sn) < h.hw && Math.abs(dx * h.sn + dz * h.cs) < h.hd) g = h.group; } if (g === this._inside) return;
    for (const [mesh, R] of [[q.fir, D.fir.ranges], [q.solid, D.kitRanges]]) { const ix = mesh.geometry.index, all = (mesh.userData.ix ||= ix.array.slice()); if (this._inside) { const [o, n] = R[this._inside]; ix.array.set(all.subarray(o, o + n), o); } if (g) { const [o, n] = R[g]; ix.array.fill(0, o, o + n); } ix.needsUpdate = true; }
    this._inside = g; q.bulbs.hide.value = g;
  }
  update(dt) {
    if (!this.active) return; const t = Math.max(0, G.time.value); HU.uOn.value = 0.16 + 0.84 * G.lamps.value; const m = HU.uMode.value, T = t / 14, k = Math.floor(T) % 4, f = clamp((T % 1 - 0.85) / 0.15, 0, 1); m.set(0, 0, 0, 0); m.setComponent(k, 1 - f); m.setComponent((k + 1) % 4, f);
    const p = HU.uPulse.value; p.set(0.72 + 0.28 * Math.sin(t * 0.9), 0.72 + 0.28 * Math.sin(t * 0.9 + 2.09), 0.72 + 0.28 * Math.sin(t * 0.9 + 4.19), 0.95 + 0.05 * Math.sin(t * 2.3));
    this._countdown(); this.fw.update(dt); if ((this._slow -= dt) <= 0) { this._slow = 0.2; let best = null, bd = 1e9; for (const s of this.sites) { const d = s.lod(); if (d < bd) { bd = d; best = s; } } this.fw.tree = bd > 130 && this.main ? this.main.pos : best.pos; this.fw.tall = this.fw.tree !== this.pos; this.seen = best; this._cut(); this._fair(); }
    if (this.digit.visible && this._sec > 10) { if (!this.fw.warm) this.digit.visible = false; } else if (this.digit.visible) { this.digit.pop = Math.max(0, this.digit.pop - dt); const s = 2.2 + 1.0 * this.digit.pop ** 3, c = this.ctx.camera, h = 9 * Math.tan((c.fov || 50) * Math.PI / 360); this.digit.scale.set(s, s, 1); this.digit.position.set(0, h * 0.52, -9).applyMatrix4(c.matrixWorld); this.digit.material.opacity = Math.min(1, this.digit.pop * 2.5 + 0.25); }
  }
  stats() { const t = (g) => (g ? g.index.count / 3 : 0); return { works: this.works.size, model: this.model.ready && { full: t(this.model.full), near: t(this.model.near), lite: t(this.model.lite), far: t(this.model.far), toys: t(this.model.toys), balls: this.model.nBalls, bulbs: this.model.bulbs.length }, sites: this.sites.map((s) => ({ d: Math.round(s.dist()), level: s.tree?.level, tree: s.tree?.triangles(), decor: t(s.solid?.geometry), fir: t(s.fir?.geometry), bulbs: s.bulbs?.mesh.geometry.instanceCount * 2, near: s.near?.visible })) }; }
  dispose() { this.gone = true; for (const j of this.works) j.cancel?.(); this.active = false; this._fair(); for (const s of this.sites) s.dispose(); this.model.dispose(); this.fw.dispose(); this.digit.material.map.dispose(); this.digit.material.dispose(); this.group.removeFromParent(); }
}
