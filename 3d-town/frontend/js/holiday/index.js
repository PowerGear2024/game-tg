/**
 * New Year in the town (CONTRACT §11). Owner: HOLIDAY.
 *   const h = new Holiday(ctx)          ctx {scene, camera, world, quality, env?, focus?}
 *   h.setHoliday(msg)                   server message `holiday` {active, event:'newyear'|'oldnewyear', year, secondsToMidnight, fireworks?, happy?}
 *   h.update(dt) · h.setQuality(q) · h.fireworks(sec) · h.dispose()
 *   h.onSound = (kind, {x,y,z}, metres) kind: firework_launch | firework_burst | firework_crackle | countdown
 *   h.onCountdown = (sec)               10..1 and 0 at midnight
 * The fountain under the tree is hidden by the caller (props.setState(id, {hidden: active})).
 */
import * as THREE from 'three';
import { G, clamp } from '../lib/shared.js';
import { Tree, HU } from './tree.js';
import { Bulbs } from './lights.js';
import { Kit } from './toys.js';
import { dressTown, Banner } from './town.js';
import { Fireworks } from './fireworks.js';

const SHOW = { newyear: 180, oldnewyear: 90 };

export class Holiday {
  constructor(ctx) {
    this.ctx = ctx; this.group = new THREE.Group(); this.group.name = 'holiday'; const f = (ctx.world?.props || []).find((p) => p.kind === 'fountain_main') || { x: 0, z: 0 }; this.pos = new THREE.Vector3(f.x, f.y || 0, f.z); this.low = ctx.quality === 'low';
    this.active = true; this.state = { event: 'newyear', year: 0, at: Infinity, happy: '' }; this.onSound = null; this.onCountdown = null; this._sec = 99; this._slow = 0; this._inside = 0;
    this.tree = new Tree(ctx.quality); this.tree.group.position.copy(this.pos); this.group.add(this.tree.group);
    const list = this.tree.bulbs.map((b) => ({ ...b, p: [b.p[0] + this.pos.x, b.p[1] + this.pos.y, b.p[2] + this.pos.z] })); this.nTree = list.length;
    try {
      const kit = new Kit(), D = this.decor = dressTown(ctx.world, kit, list, this.pos), solid = this.solid = new THREE.Mesh(kit.build(), this.tree.toyMat), fir = this.fir = new THREE.Mesh(D.fir.build(), this.tree.mat); solid.castShadow = solid.receiveShadow = true; fir.castShadow = false; fir.receiveShadow = true; solid.name = 'holiday-decor'; fir.name = 'holiday-fir'; solid.raycast = fir.raycast = () => {}; this.group.add(solid, fir);
      if (D.boards.length) { this.banner = new Banner(D.boards, this.low); this.group.add(this.banner.mesh); this.banner.set('newyear', 0, 9e9); }
    } catch (e) { console.warn('holiday decor', e); }
    // far decorations go last and thin out evenly on weak devices
    const tail = list.splice(this.nTree); tail.sort((a, b) => (a.s >= 10) - (b.s >= 10) || 0); const own = tail.filter((b) => b.s < 10), eave = tail.filter((b) => b.s >= 10); this.nOwn = this.nTree + own.length; list.push(...own, ...eave.filter((_, i) => i % 2 === 0), ...eave.filter((_, i) => i % 2)); this.nAll = list.length; this.nEave = eave.length;
    this.bulbs = new Bulbs(list); this.group.add(this.bulbs.mesh); this.fw = new Fireworks(ctx, ctx.quality); this.fw.tree = this.pos; this.group.add(this.fw.mesh); this.fw.onSound = (...a) => this.onSound?.(...a);
    this.light = ctx.env?.registerLight?.({ pos: this.pos.clone().add(new THREE.Vector3(0, 5.2, 0)), color: '#ffb15a', intensity: 80, range: 20, halo: 0, isOn: () => (this.active ? HU.uOn.value : 0) });
    { const c = document.createElement('canvas'); c.width = c.height = 256; const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; this.digit = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, depthTest: false, fog: false, blending: THREE.AdditiveBlending, color: new THREE.Color(3, 2.6, 2) })); this.digit.renderOrder = 61; this.digit.cv = c; this.group.add(this.digit); this.digit.scale.set(0.001, 0.001, 1); this.digit.pop = 0; this.digit.material.opacity = 0; }
    this.setQuality(ctx.quality); ctx.scene.add(this.group);
  }
  setQuality(q = 'high') { this.quality = q; this.tree.setQuality(q); this.fw.setQuality(q); this.bulbs.mesh.geometry.instanceCount = q === 'low' ? this.nOwn + (this.nEave >> 1) : this.nAll; if (this.solid) this.solid.castShadow = q === 'high'; }
  setHoliday(m = {}) {
    this.active = this.group.visible = Boolean(m.active); if (!this.active) { this.fw.stop(); return; }
    const left = Number(m.secondsToMidnight), S = this.state; S.event = m.event === 'oldnewyear' ? 'oldnewyear' : 'newyear'; S.year = m.year || S.year || new Date().getFullYear() + 1; S.happy = m.happy || '';
    if (Number.isFinite(left)) { const at = performance.now() + left * 1000; if (!(left <= 0 && S.at <= performance.now())) { S.at = at; this._sec = left <= 0 ? 0 : 99; } }
    if (m.fireworks > 3 && this.fw.left < m.fireworks - 8) this.fireworks(m.fireworks); this._slow = 0; this._banner();
  }
  /** Fire the salute for `sec` seconds. */
  fireworks(sec = 30) { if (this.active) this.fw.start(sec, this.state.year ? String(this.state.year) : undefined); }
  _left() { return (this.state.at - performance.now()) / 1000; }
  _banner() { const S = this.state; if (this.banner && S.at < Infinity) this.banner.set(S.event, S.year, this._left(), S.happy); }
  _countdown() {
    const left = this._left(), s = Math.ceil(left); if (s === this._sec || this.state.at === Infinity) return; const was = this._sec; this._sec = s;
    if (s <= 10 && s > 0) { this._digit(s); this.onCountdown?.(s); this.onSound?.('countdown', this.pos, 0); }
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
    const f = this.ctx.focus, D = this.decor; if (!f || !D) return; let g = 0; for (const h of D.houses) { const dx = f.x - h.x, dz = f.z - h.z; if (Math.abs(dx * h.cs - dz * h.sn) < h.hw && Math.abs(dx * h.sn + dz * h.cs) < h.hd) g = h.group; } if (g === this._inside) return;
    for (const [mesh, R] of [[this.fir, D.fir.ranges], [this.solid, D.kitRanges]]) { const ix = mesh.geometry.index, all = (mesh.userData.ix ||= ix.array.slice()); if (this._inside) { const [o, n] = R[this._inside]; ix.array.set(all.subarray(o, o + n), o); } if (g) { const [o, n] = R[g]; ix.array.fill(0, o, o + n); } ix.needsUpdate = true; }
    this._inside = g; this.bulbs.hide.value = g;
  }
  update(dt) {
    if (!this.active) return; const t = Math.max(0, G.time.value); HU.uOn.value = 0.16 + 0.84 * G.lamps.value; const m = HU.uMode.value, T = t / 14, k = Math.floor(T) % 4, f = clamp((T % 1 - 0.85) / 0.15, 0, 1); m.set(0, 0, 0, 0); m.setComponent(k, 1 - f); m.setComponent((k + 1) % 4, f);
    const p = HU.uPulse.value; p.set(0.72 + 0.28 * Math.sin(t * 0.9), 0.72 + 0.28 * Math.sin(t * 0.9 + 2.09), 0.72 + 0.28 * Math.sin(t * 0.9 + 4.19), 0.95 + 0.05 * Math.sin(t * 2.3));
    this._countdown(); this.fw.update(dt); if ((this._slow -= dt) <= 0) { this._slow = 0.2; this._cut(); this.tree.lod(this.ctx.camera.position.distanceTo(this.pos)); }
    if (this.digit.visible && this._sec > 10) { if (!this.fw.warm) this.digit.visible = false; } else if (this.digit.visible) { this.digit.pop = Math.max(0, this.digit.pop - dt); const s = 2.2 + 1.0 * this.digit.pop ** 3, c = this.ctx.camera, h = 9 * Math.tan((c.fov || 50) * Math.PI / 360); this.digit.scale.set(s, s, 1); this.digit.position.set(0, h * 0.52, -9).applyMatrix4(c.matrixWorld); this.digit.material.opacity = Math.min(1, this.digit.pop * 2.5 + 0.25); }
  }
  stats() { const t = (g) => (g ? g.index.count / 3 : 0); return { ...this.tree.stats(), base: this.tree.nBase / 3, decor: t(this.solid?.geometry), fir: t(this.fir?.geometry), allBulbs: this.nAll }; }
  dispose() { this.light?.remove?.(); this.fw.dispose(); this.bulbs.dispose(); this.solid?.geometry.dispose(); this.fir?.geometry.dispose(); this.banner?.dispose(); this.tree.dispose(); if (this.digit) { this.digit.material.map.dispose(); this.digit.material.dispose(); } this.group.removeFromParent(); }
}
