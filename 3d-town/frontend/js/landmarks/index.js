/**
 * Landmarks of Kharkiv (owner LANDMARK). One mesh per landmark; its index buffer holds silhouette, details and small details in a row,
 * so distance and quality only move the end of the draw range.
 *   const l = new Landmarks(ctx)            ctx {scene, camera, world?, env?, focus?, quality}
 *   await l.load()                          everything in ctx.world.landmarks
 *   l.addChunk(key, part) → Promise         part = world chunk {landmarks} or the list itself;  l.removeChunk(key)
 *   l.setClock(clock) · l.setHoliday(bool|null) · l.setQuality(q) · l.update(dt, camPos) · l.dispose()
 *   l.colliders(id) → Collider[]            world coordinates, shared/world.json format
 *   l.supports(id) → Support[]              stairs and terraces
 *   l.doors(id) → [{id, x, y, z, rotY, w, h, kind}]   threshold in the world, rotY looks out of the building
 */
import * as THREE from 'three';
import { G } from '../lib/shared.js';
import { turn } from '../terrain/slice.js';
import { Kit } from './kit.js';
import { makeMaterial, setLight, freeTextures, HOLI, MAXL } from './material.js';

const MOD = {
  derzhprom: () => import('./derzhprom.js'), karazin: () => import('./karazin.js'), pivn: () => import('./pivn.js'), hotel: () => import('./hotel.js'), palace_h: () => import('./palace_h.js'), oda: () => import('./oda.js'), svobody: () => import('./square.js'),
  shevchenko: () => import('./shevchenko.js'), mirror: () => import('./mirror.js'), opera: () => import('./opera.js'), shev_theatre: () => import('./shev_theatre.js'), blagovest: () => import('./blagovest.js'), uspen: () => import('./uspen.js'), pokrov: () => import('./pokrov.js'), station: () => import('./station.js'),
  shpil: () => import('./shpil.js'), pratsi: () => import('./pratsi.js'), horsovet: () => import('./horsovet.js'), fountain_k: () => import('./nike.js'), puppet: () => import('./puppet.js'), history: () => import('./history.js'),
  synagogue: () => import('./synagogue.js'), derzhbank: () => import('./derzhbank.js'), gorny: () => import('./gorny.js'), gorny2: () => import('./gorny2.js'), salamandra: () => import('./salamandra.js'), drama: () => import('./drama.js'), post: () => import('./post.js'), railadm: () => import('./railadm.js'), concert: () => import('./concert.js'), zoo: () => import('./zoo.js'), university_old: () => import('./university_old.js'), scientists: () => import('./scientists.js'), chimera: () => import('./chimera.js'), slovo: () => import('./slovo.js'), law: () => import('./law.js'), khpi: () => import('./khpi.js'), mosque: () => import('./mosque.js'), circus: () => import('./circus.js'), market: () => import('./market.js'), dk_zal: () => import('./dk_zal.js'), levada_st: () => import('./levada_st.js'), hh_church: () => import('./hh_church.js'),
  metalist: () => import('./metalist.js'), dynamo: () => import('./dynamo.js'), tv: () => import('./tv.js'), bot_gh: () => import('./bot_gh.js'), spring: () => import('./spring.js'), kids_st: () => import('./kids_st.js'), foma: () => import('./foma.js'), workshops: () => import('./workshops.js'),
  shed_k1: () => import('./shed.js'), shed_k2: () => import('./shed.js'), shed_k3: () => import('./shed.js'),
  colonnade: () => import('./colonnade.js'), wheel: () => import('./wheel.js'), cable_p: () => import('./cable_p.js'), cable_pp: () => import('./cable_pp.js'), park_fountain: () => import('./park_fountain.js'),
};
export const known = (id) => id.replace(/^lm_/, '') in MOD;
// distance from the camera to the edge of the building at which details appear, small details appear, shadows start
const DIST = { low: [70, 0, 40], medium: [120, 45, 80], high: [190, 85, 130] };
// silhouettes of more than 1000 triangles get a coarse one for the distance (coarse in far.js)
const COARSE = new Set(['uspen', 'blagovest', 'station', 'pokrov', 'mirror', 'opera', 'shev_theatre']), FAR_TRIS = 1000;
const LITBY = { // share of lit windows by hour
  office: (h) => (h < 6 ? 0.06 : h < 9 ? 0.45 : h < 18 ? 0.62 : h < 20 ? 0.55 : h < 22 ? 0.34 : 0.14), hotel: (h) => (h < 5 ? 0.1 : h < 9 ? 0.4 : h < 17 ? 0.18 : h < 23 ? 0.58 : 0.3),
  home: (h) => (h < 5 ? 0.05 : h < 9 ? 0.45 : h < 17 ? 0.15 : h < 23 ? 0.65 : 0.2), stage: (h) => (h > 16 || h < 1 ? 0.85 : 0.35), church: (h) => (h > 6 && h < 21 ? 0.7 : 0.15), none: () => 0,
};

/** Runs a building generator in slices taken from the common time budget of the frame (ctx.perf.slice), a step is begun within the first 1.6 ms only, so that a slice stays below 4 ms. */
async function sliced(gen, perf, alive, stat, mine = null) {
  stat.ms = stat.longest = stat.slices = 0; for (;;) {
    const near = mine ? mine() : 1; /* 0 = a nearer one is built first, 2 = the player stands before the empty place */ const ms = !near ? 0 : Math.min(1.6, perf?.app?.ready ? perf.slice('landmarks', 2.5, near === 2) : 2.5); if (ms <= 0) { await new Promise((r) => setTimeout(r, 6)); if (!alive()) return undefined; continue; }
    const t0 = performance.now(); let st; do st = gen.next(); while (!st.done && performance.now() - t0 < ms); const d = performance.now() - t0; if (perf?.app?.ready) perf.done('landmarks', d); stat.ms += d; stat.slices++; if (d > stat.longest) stat.longest = d; if (st.done) return st.value;
    if (perf?.app?.ready) await new Promise((r) => setTimeout(r, 4)); else await turn(); if (!alive()) { gen.return?.(); return undefined; }
  }
}

export class Landmarks {
  constructor(ctx) {
    this.ctx = ctx; this.group = new THREE.Group(); this.group.name = 'landmarks'; this.quality = ctx.quality || 'high'; this.items = new Map(); this.chunks = new Map(); this.wait = new Set(); this.free = Array.from({ length: MAXL }, (_, i) => MAXL - 1 - i); this.hour = 18; this.holiday = null;
    this.material = makeMaterial(); this.stat = {}; this._v = new THREE.Vector3(); ctx.scene?.add(this.group);
  }
  load() { return this.addChunk('world', this.ctx.world?.landmarks || []); }
  async addChunk(key, part) {
    if (this.chunks.has(key)) return; const list = Array.isArray(part) ? part : part?.landmarks; const all = [...(list || [])]; for (const r of list || []) if (r.id === 'lm_derzhprom' && !all.some((q) => q.id === 'lm_svobody')) all.push({ id: 'lm_svobody', kind: 'landmark', name: 'Площадь Свободы', x: 428, z: -138, y: r.y, rotY: 1.248, w: 100, d: 100, h: 7 }); const mine = all.filter((r) => known(r.id) && !this.items.has(r.id)); this.chunks.set(key, mine.map((r) => r.id));
    for (const rec of mine) { this.items.set(rec.id, { rec, mesh: null }); } for (const rec of mine) await this._build(rec, () => this.items.get(rec.id)?.rec === rec);
  }
  removeChunk(key) { for (const id of this.chunks.get(key) || []) this._remove(id); this.chunks.delete(key); }
  /** Whose turn is it: the nearest of those that wait. 2 = within 90 m, 1 = farther, 0 = not yet. */
  _turn(rec) { const c = this.ctx.camera?.position, d = (r) => (c ? Math.hypot(r.x - c.x, r.z - c.z) - Math.max(r.w || 0, r.d || 0) / 2 : 0), m = d(rec); this.wait.add(rec); for (const r of this.wait) if (r !== rec && d(r) < m - 0.01) { if (this.items.get(r.id)?.rec === r) return 0; this.wait.delete(r); } return m < 90 ? 2 : 1; }
  _remove(id) { const it = this.items.get(id); if (!it) return; this.items.delete(id); if (it.slot !== undefined) this.free.push(it.slot); if (it.mesh) { this.group.remove(it.mesh); it.mesh.geometry.dispose(); } it.extra?.dispose?.(); it.lights?.forEach((l) => l.remove()); }
  async _build(rec, alive) {
    const mod = await MOD[rec.id.replace(/^lm_/, '')](); if (!alive()) return; const it = this.items.get(rec.id), slot = it.slot = this.free.pop() ?? 0, self = this, stat = {}, q = this.quality === 'low' ? 0.55 : 1, far = COARSE.has(rec.id.replace(/^lm_/, '')) && (await import('./far.js')); it.mod = mod; if (!alive()) return;
    const geo = await sliced((function* () { const P = { shell: new Kit(slot, q), core: new Kit(slot, q), fine: new Kit(slot, q), rec, ctx: self.ctx }; yield* mod.build(P); const C = far ? [yield* far.coarse(mod, P, FAR_TRIS)] : []; return yield* Kit.geometry([...C, P.shell, P.core, P.fine]); })(), this.ctx.perf, alive, stat, () => this._turn(rec)).finally(() => this.wait.delete(rec));
    if (!geo) return; if (!alive()) { geo.dispose(); return; } const m = it.mesh = new THREE.Mesh(geo, this.material); m.name = rec.id; m.position.set(rec.x, rec.y || 0, rec.z); m.rotation.y = rec.rotY || 0; m.castShadow = m.receiveShadow = true; m.updateMatrixWorld(); m.matrixAutoUpdate = false;
    it.sphere = geo.boundingSphere.clone().applyMatrix4(m.matrixWorld); it.box = geo.boundingBox; it.inv = m.matrixWorld.clone().invert(); { const e = geo.userData.ends; it.from = far ? e.shift() : 0; it.stat = { tris: e.map((n, i) => (far && !i ? it.from : n - it.from) / 3), ...stat }; } this.stat[rec.id] = it.stat; this.group.add(m);
    if (mod.extra) it.extra = mod.extra({ rec, ctx: this.ctx, parent: m, quality: this.quality, material: this.material, slot }); if (mod.lamps && this.ctx.env?.registerLight) it.lights = mod.lamps.map((l) => this.ctx.env.registerLight({ ...l, pos: new THREE.Vector3(...l.pos).applyMatrix4(m.matrixWorld), isOn: () => G.lamps.value > 0.4 }));
    this._light(it); this._lod(it, this.ctx.camera?.position || this._v);
  }
  _light(it) { const l = it.mod?.light; if (!l || it.slot === undefined) return; const by = LITBY[l.by || (l.office ? 'office' : 'none')]; setLight(it.slot, { lit: by(this.hour) * (l.share || 1), line: l.line || 0, flood: l.flood || [1, 0.8, 0.5], power: l.power || 0 }); }
  _lod(it, cam) {
    if (!it.mesh) return; const p = this._v.copy(cam).applyMatrix4(it.inv), d = it.box.distanceToPoint(p), D = DIST[this.quality] || DIST.high, e = it.mesh.geometry.userData.ends, k = d < D[1] * (it.k === 2 ? 1.08 : 1) ? 2 : d < D[0] * (it.k >= 1 ? 1.08 : 1) ? 1 : 0;
    if (it.k !== k) { it.k = k; if (it.from && !k) it.mesh.geometry.setDrawRange(0, it.from); else it.mesh.geometry.setDrawRange(it.from, e[k] - it.from); } // the coarse whole lies in front it.mesh.castShadow = d < D[2]; it.extra?.update?.(this._dt || 0, d, cam);
  }
  setClock(c) { if (!c) return; const h = c.hour ?? c.h; if (h !== undefined && Math.abs(h - this.hour) > 0.05) { this.hour = h; for (const it of this.items.values()) this._light(it); for (const it of this.far?.items || []) this._light(it); } }
  /** Once, after the first step: the tall ones of the whole city on the horizon (far.js). */
  async setFar(rows) { if (this.far || !rows?.length) return; const { FarMarks } = await import('./far.js'); this.far = new FarMarks(this, rows, MOD); this.far.build((gen) => sliced(gen, this.ctx.perf, () => Boolean(this.far), {}, () => (this.wait.size ? 0 : 1))).catch((e) => console.error('[landmarks] far', e)); /* nobody waits for the horizon */ }
  setSeason() {} setWeather() {}
  /** true / false = switched by the server, null = follows the season */
  setHoliday(on) { this.holiday = on; }
  setQuality(q) { this.quality = q; for (const it of this.items.values()) { it.k = -1; it.extra?.setQuality?.(q); } }
  update(dt, camPos) {
    this._dt = dt; HOLI.value.set(this.holiday === null ? THREE.MathUtils.smoothstep(G.winter.value, 0.5, 0.9) : this.holiday ? 1 : 0, Math.max(G.winter.value, G.snow.value * 4)); const c = camPos || this.ctx.camera.position; for (const it of this.items.values()) this._lod(it, c); this.far?.update();
  }
  _world(rec, x, z) { const c = Math.cos(rec.rotY || 0), s = Math.sin(rec.rotY || 0); return [rec.x + x * c + z * s, rec.z - x * s + z * c]; }
  _rec(id) { return this.items.get(id)?.rec || (this.ctx.world?.landmarks || []).find((r) => r.id === id); }
  /** Needs the module of the landmark to be loaded (after load/addChunk). */
  colliders(id) { const it = this.items.get(id), r = it?.rec; if (!it?.mod?.solids) return []; const under = (it.mod.supports?.(r) || []).filter((s) => s.kind === 'flat' && s.y > 0.42 && s.y < 2).map((s) => [s.x, s.z, s.hw, s.hd, s.rot || 0, 0, s.y - 0.05]); /* the body of a landing: nobody walks in under it */ return [...it.mod.solids(r), ...under].map(([x, z, hw, hd, t, y0, y1], i) => { const [X, Z] = this._world(r, x, z), y = r.y || 0; return { id: `${id}/c${i}`, t: 'b', x: +X.toFixed(2), z: +Z.toFixed(2), hw: +hw.toFixed(2), hd: +hd.toFixed(2), rotY: +(t + (r.rotY || 0)).toFixed(4), y0: +(y0 + y).toFixed(2), y1: +(y1 + y).toFixed(2), tag: 'landmark', surf: 'stone', mass: 0, ref: id }; }); }
  doors(id) { const it = this.items.get(id), r = it?.rec; if (!it?.mod?.doors) return []; return it.mod.doors.map((d) => { const [X, Z] = this._world(r, d.x, d.z); return { ...d, id: `${id}/${d.id}`, x: +X.toFixed(2), y: +(d.y + (r.y || 0)).toFixed(2), z: +Z.toFixed(2), rotY: +(d.rotY + (r.rotY || 0)).toFixed(4) }; }); }
  /** Stairs and terraces to walk on: world `supports` records. */
  supports(id) { const it = this.items.get(id), r = it?.rec; if (!it?.mod?.supports) return []; return it.mod.supports(r).map((s, i) => { const [X, Z] = this._world(r, s.x, s.z), y = r.y || 0; return { id: `${id}/s${i}`, x: +X.toFixed(2), z: +Z.toFixed(2), hw: s.hw, hd: s.hd, rotY: +((r.rotY || 0) + (s.rot || 0)).toFixed(4), kind: s.kind, y: +(s.y + y).toFixed(2), ...(s.y1 !== undefined ? { y1: +(s.y1 + y).toFixed(2) } : {}), tag: id }; }); }
  dispose() { this.far?.dispose(); this.far = null; for (const id of [...this.items.keys()]) this._remove(id); this.chunks.clear(); this.material.dispose(); freeTextures(); this.group.parent?.remove(this.group); }
}
