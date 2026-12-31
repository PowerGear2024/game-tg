/** Moving vehicles `v:*`: add(entityFull), setState(id,{pos,rot,anim}), remove(id), update(dt). Wheels roll by travelled distance, body leans, bus doors open at stops. */
import * as THREE from 'three';
import { G, clamp, damp, dampAngle } from '../lib/shared.js';
import { Library, KINDS } from './library.js';

const ALIAS = { car: 'car_sedan', sedan: 'car_sedan', hatch: 'car_hatch', hatchback: 'car_hatch', pickup: 'car_pickup', taxi: 'car_sedan', truck: 'van', minibus: 'van' };
const _r = new THREE.Matrix4(), _t = new THREE.Matrix4(), _e = new THREE.Euler(), _c = new THREE.Color(), _v = new THREE.Vector3();
const kindOf = (e) => { for (const s of [e.model, e.species, e.look?.model, String(e.id || '').replace(/^v:/, '').replace(/[_\d]+$/, ''), e.name]) { if (!s) continue; const k = String(s).toLowerCase(); if (KINDS[k]?.vehicle) return k; if (ALIAS[k]) return ALIAS[k]; } return /bus|автобус/i.test(e.id + e.name) ? 'bus' : /tractor|трактор/i.test(e.id + e.name) ? 'tractor' : /van|фургон|почт/i.test(e.id + e.name) ? 'van' : 'car_sedan'; };

export class Vehicles {
  constructor(ctx, lib) { this.ctx = ctx; this.own = !lib; this.lib = lib || new Library({ gl: ctx.renderer?.getContext(), lite: ctx.quality === 'low', verts: 66000, index: 100000, inst: 64 }); this.group = new THREE.Group(); this.group.name = 'vehicles'; if (this.own) this.group.add(this.lib.group); this.map = new Map(); this.t = 0; }
  add(e) {
    if (this.map.has(e.id)) this.remove(e.id); const kind = kindOf(e), D = KINDS[kind], h = [...String(e.id)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7), p = { v: e.variant ?? h % D.variants }; if (e.label) p.text = e.label; const L = this.lib, g = [0, 1, 2].map((l) => L.get(kind, p, L.lite ? Math.max(1, l) : l)), I = new THREE.Matrix4(), color = e.color || e.look?.color || D.colors[(h >>> 3) % D.colors.length]; _c.set(color);
    const o = { id: e.id, kind, g, lod: 0, sid: L.stat.add(g[0].solid, I), cid: g[0].clear >= 0 ? L.clear.add(g[0].clear, I) : -1, pos: new THREE.Vector3(...(e.pos || [0, 0, 0])), rot: e.rot || 0, tp: new THREE.Vector3(...(e.pos || [0, 0, 0])), tr: e.rot || 0, spd: 0, spin: 0, steer: 0, roll: 0, pitch: 0, still: 0, open: 0, m: new THREE.Matrix4(), d: 4 };
    L.stat.setColorAt(o.sid, _c); o.mv = g[0].movers.map((m, i) => { const q = { ...m, i, sid: L.dyn.add(m.solid, I), cid: m.clear >= 0 ? L.clear.add(m.clear, I) : -1 }; L.dyn.setColorAt(q.sid, _c); return q; });
    const env = this.ctx.env, reg = env?.registerLight ? env : env?.lights?.registerLight ? env.lights : null; if (reg) { o.lp = new THREE.Vector3(); o.lh = reg.registerLight({ pos: o.lp, color: '#ffe9c0', intensity: 9, range: 9, halo: 0.7, isOn: () => (o.spd > 0.05 || o.still < 20 ? G.lamps.value : 0) }); }
    this.map.set(e.id, o); this._place(o); return o;
  }
  remove(id) { const o = this.map.get(id); if (!o) return; const L = this.lib, kill = (b, i) => { if (i >= 0) { b.vis[i] = 0; b.deleteInstance(i); } }; kill(L.stat, o.sid); kill(L.clear, o.cid); for (const m of o.mv) { kill(L.dyn, m.sid); kill(L.clear, m.cid); } o.lh?.remove?.(); this.map.delete(id); }
  setState(id, s) { const o = this.map.get(id); if (!o) return; if (s.pos) { Array.isArray(s.pos) ? o.tp.set(...s.pos) : o.tp.copy(s.pos); if (o.tp.distanceToSquared(o.pos) > 64) { o.pos.copy(o.tp); o.rot = s.rot ?? o.rot; } } if (s.rot !== undefined) o.tr = s.rot; if (s.anim) o.anim = s.anim; }
  get(id) { const o = this.map.get(id); return o && { object: o, headPos: (v) => v.set(o.pos.x, o.pos.y + (o.kind === 'bus' ? 3.2 : 2), o.pos.z) }; }
  _place(o) {
    const L = this.lib; _r.makeRotationFromEuler(_e.set(o.pitch, o.rot, o.roll, 'YXZ')); o.m.copy(_r).setPosition(o.pos.x, o.pos.y + 0.004 * Math.sin(this.t * 19) * clamp(o.spd, 0, 1), o.pos.z); L.stat.place(o.sid, o.m); if (o.cid >= 0) L.clear.place(o.cid, o.m);
    const flat = _t.makeRotationY(o.rot).setPosition(o.pos); for (const m of o.mv) { const w = (m.W ||= new THREE.Matrix4()); if (m.name === 'wheel') { w.multiplyMatrices(flat, m.pivot); if (m.front) w.multiply(_r.makeRotationY(o.steer)); w.multiply(_r.makeRotationX(o.spin / m.r)); } else { w.multiplyMatrices(o.m, m.pivot); if (m.name === 'door') { w.multiply(_r.makeRotationY(-m.side * o.open * 1.45)); } } L.dyn.place(m.sid, w); if (m.name === 'driver') L.dyn.vis[m.sid] = o.still < 6 && o.lod < 2 ? 1 : 0; if (m.cid >= 0) L.clear.place(m.cid, w); }
    if (o.lp) { _v.set(0, 0.7, (o.g[0].box?.max.z || 2) + 0.9).applyMatrix4(o.m); o.lp.copy(_v); }
  }
  update(dt) {
    this.t += dt; const cam = this.ctx.camera?.position; if (!dt) return;
    for (const o of this.map.values()) {
      const px = o.pos.x, pz = o.pos.z, r0 = o.rot; o.pos.lerp(o.tp, 1 - Math.exp(-14 * dt)); o.rot = dampAngle(o.rot, o.tr, 9, dt); const dx = o.pos.x - px, dz = o.pos.z - pz, fwd = dx * Math.sin(o.rot) + dz * Math.cos(o.rot), v = fwd / dt, acc = clamp((v - o.spd) / dt, -6, 6), yr = Math.atan2(Math.sin(o.rot - r0), Math.cos(o.rot - r0)) / dt;
      o.spd = damp(o.spd, v, 8, dt); o.spin += fwd; o.steer = damp(o.steer, clamp(Math.abs(v) > 0.2 ? (yr / v) * 2.6 : 0, -0.55, 0.55), 6, dt); o.pitch = damp(o.pitch, -acc * 0.006, 4, dt); o.roll = damp(o.roll, clamp(yr * v * 0.012, -0.045, 0.045), 4, dt); o.still = Math.abs(o.spd) < 0.08 ? o.still + dt : 0; o.open = damp(o.open, o.kind === 'bus' && o.still > 0.7 ? 1 : 0, 3.5, dt);
      const d = cam ? Math.hypot(cam.x - o.pos.x, cam.y - o.pos.y, cam.z - o.pos.z) : 10, lod = d < 26 ? 0 : d < 60 ? 1 : 2; if (lod !== o.lod) { o.lod = lod; const L = this.lib, g = o.g[lod], sh = o.g[Math.max(1, lod)]; L.stat.swap(o.sid, g.solid, sh.solid); if (o.cid >= 0) L.clear.swap(o.cid, g.clear >= 0 ? g.clear : L.clear.EMPTY); for (const m of o.mv) L.dyn.swap(m.sid, g.movers[m.i].solid, sh.movers[m.i].solid); }
      this._place(o); if (o.lh && G.lamps.value > 0.05 && Math.abs(o.spd) > 0.05 && (o.lt = (o.lt || 0) - dt) <= 0) { o.lt = 0.2; o.lh.set?.({ intensity: 9 }); }
    }
  }
  dispose() { for (const id of [...this.map.keys()]) this.remove(id); if (this.own) this.lib.dispose(); this.group.removeFromParent(); }
}
