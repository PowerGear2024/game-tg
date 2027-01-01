/**
 * Choosing the own house for a free lot, before the application: the real model stands on the lot, only for this player.
 *   design(homes, id, was, palette) → Promise<{plan, porch, roof, roofMat, wall, colors, name} | null>
 */
import * as THREE from 'three';
import { shared, baseOf } from './index.js';
import { DesignDock } from '../ui/builder.js';

const DEG = Math.PI / 180, _v = new THREE.Vector3();

export async function design(homes, id, was, palette) {
  const app = homes.app, cat = await shared('plans/index');
  const fit = await new Promise((res) => { const t = setTimeout(() => res(null), 6000); homes.onPlans = (m) => { if (m.b === id) { clearTimeout(t); res(m.fit); } }; homes.send('plans', { b: id }); }); homes.onPlans = null;
  if (!fit || !Object.keys(fit).length) { app.ui.toast(fit ? 'На этот участок не помещается ни один проект' : 'Проекты не загрузились, попробуйте ещё раз', 'warn'); return null; }
  return new Promise((done) => new Design(homes, id, cat, fit, was, palette, done));
}

class Design {
  constructor(homes, id, cat, fit, was, palette, done) {
    const A = this.app = homes.app; Object.assign(this, { homes, id, cat, fit, palette, done, view: 'out' }); this.b = A.inter.buildings.get(id); this.raw = homes.raw.get(id) || JSON.stringify(this.b);
    const plans = cat.plans.filter((p) => fit[p.id]), first = (k) => palette[k]?.[0]?.c, s = this.b.style; this.plans = plans; const col = (k) => (palette[k]?.some((q) => q.c === s[k]) ? s[k] : first(k));
    this.d = was && fit[was.plan]?.includes(was.porch) ? JSON.parse(JSON.stringify(was)) : { plan: plans[0].id, porch: fit[plans[0].id][0], roof: 'gable', roofMat: 'tile', wall: 'plaster', colors: { wallColor: col('wallColor'), roofColor: col('roofColor'), doorColor: col('doorColor') } };
    A.walk = null; A.observe = null; A.controls.release(); const R = A.rig, H = A.controls.h; this.old = { ...H }; this.pitch = R.tPitch; R.setMode('free', _v.set(this.b.x, 0, this.b.z)); R.freeDist = innerHeight > innerWidth ? 34 : 27; R.tPitch = 26 * DEG; R.tYaw = this.b.rotY + 0.55;
    const no = () => {}, stay = () => { R.freeDist = this.view === 'out' ? Math.max(22, Math.min(46, R.freeDist)) : Math.max(8, Math.min(19, R.freeDist)); };
    Object.assign(H, { isFree: () => false, tap: no, hover: no, interact: no, jump: no, camera: no, pan: no, flingPan: no, level: no, escape: () => this.close(null), zoom: (f) => { this.old.zoom(f); stay(); } });
    A.rig.setAbsent(id, false); this.dock = new DesignDock(this); this.show();
    this.timer = setInterval(() => { if (A.dead || !A.net.connected) return this.close(null); this._frame(); return undefined; }, 250); this._frame();
  }
  _frame() { const r = this.dock.free(), W = innerWidth, H = innerHeight, key = [r.map(Math.round), W, H].join(); if (key !== this._k) { this._k = key; this.app.camera.setViewOffset(W, H, W / 2 - r[0], H / 2 - r[1], W, H); } }
  set(o) { Object.assign(this.d, o); if (!this.fit[this.d.plan].includes(this.d.porch)) this.d.porch = this.fit[this.d.plan][0]; this.show(); this.dock.render(); }
  look(v) { const R = this.app.rig; this.view = v; R.freeDist = v === 'out' ? (innerHeight > innerWidth ? 34 : 27) : innerHeight > innerWidth ? 19 : 14; R.tPitch = (v === 'out' ? 26 : 60) * DEG; R._freeB = this.id; R.levelOverride = v === 'out' ? null : v; this.dock.render(); }
  async show() {
    const n = (this.n = (this.n || 0) + 1), d = this.d, plan = await shared(`plans/${d.plan}`).catch(() => null); if (n !== this.n || this.gone) return; if (!plan) { this.app.ui.toast('Проект не загрузился', 'warn'); return; }
    const style = { roof: d.roof, roofMat: d.roofMat, wall: d.wall, roofPitch: this.cat.roofs.find((r) => r.id === d.roof).pitch, ...d.colors, shutterColor: d.colors.doorColor }, rec = baseOf(this.raw, this.id, { plan: d.plan, porch: d.porch, style, dx: 0, dz: 0 }, plan), A = this.app, B = A.mod.buildings;
    B.setRecord(rec, 'shape'); B.setBuildingState(this.id, 'built', 1); A.rig.setBuilding?.(rec); A.rig._freeB = this.id; if (this.view !== 'out') A.rig.levelOverride = this.view; A.mod.board?.setBuildingState?.({ id: this.id, state: 'built' }); A.mod.props?.setBuildingPresent?.(this.id, true);
  }
  close(result) {
    if (this.gone) return; this.gone = true; clearInterval(this.timer); const A = this.app, b = this.b; this.dock.close(); Object.assign(A.controls.h, this.old); A.controls.release(); A.camera.clearViewOffset(); A.rig.setMode('follow'); A.rig.tPitch = this.pitch; A.ui.setCameraMode('follow');
    A.mod.buildings.setRecord({ ...b }, 'shape'); A.rig.setBuilding?.(b); A.rig.setAbsent(b.id, A.inter.absent.has(b.id)); if (A.bstates.has(b.id)) A._applyBuilding(b.id);
    this.done(result);
  }
  ok() { const p = this.cat.plans.find((q) => q.id === this.d.plan); this.close({ ...this.d, name: p.name, m2: p.m2, rooms: p.rooms }); }
}
