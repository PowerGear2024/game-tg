/** Ground of the big city: far mesh and rivers at once, 64 m chunks in detail around the camera, built a few ms per frame. */
import * as THREE from 'three';
import { G, terrainHeight } from '../lib/shared.js';
import { gpuDone, run, turn } from './slice.js';
import { Fields, plazaDiscs, inPoly } from './fields.js';
import { Surfaces } from './surfaces.js';
import { ChunkMaps, groundMaterial } from './groundmat.js';
import { warmUp } from './ground.js';
import { Water, waterMaterial } from './water.js';
import { rockMaterial } from './rocks.js';
import { woodMaterial } from './bridges.js';
import { CityData, TILE_M } from './citydata.js';
import { Far, riverStrips } from './cityfar.js';
import { buildChunk, chunkGrid } from './citychunk.js';
import { thread } from '../perf/bake.js';

/** near: detailed ground up to this distance (m) from the camera; detail: raised walks, kerbs, paint, rails; small: stones, wooden bridges, lilies; layers: chunks held at once. */
const RANGE_Q = { high: { near: 224, detail: 135, small: 85, layers: 64 }, medium: { near: 176, detail: 100, small: 70, layers: 46 }, low: { near: 112, detail: 60, small: 36, layers: 26 } };
const BUDGET = 3, AHEAD = 340, _c = new THREE.Vector3();
export const parseKey = (k) => { const m = /^(-?\d+):(-?\d+)$/.exec(k); return m && [+m[1], +m[2]]; };

export class City {
  /** parts: Map key → chunk data, owned by Terrain and shared between quality levels. */
  constructor(ctx, uni, parts) { this.ctx = ctx; this.uni = { ...uni }; this.parts = parts; this.group = new THREE.Group(); this.live = new Map(); this.sets = []; this.lampSpots = []; this.stat = { chunks: 0, work: 0, longest: 0, slices: 0, worst: 0 }; this.lodT = 0; this.q = RANGE_Q[ctx.quality]; }

  *steps() {
    this.line = thread('terrain/citychunk.js'); const { ctx } = this, { world, quality: q, renderer } = ctx, quarter = world.quarter || [], old = (p) => quarter.length && inPoly(quarter, p[0], p[1]);
    this.disc = plazaDiscs({ plazas: (world.plazas || []).filter((p) => (p.shape === 'circle' ? old([p.x, p.z]) : p.poly && p.x !== undefined && old([p.x, p.z]))) })[0] || null;
    const surf = this.surfaces = new Surfaces(renderer, q, this.disc?.r || 12); const paint = surf.steps(); let hold = null, painted = false;
    const some = () => { if (painted || (hold && !hold())) return; const s = paint.next(); painted = s.done; hold = typeof s.value === 'function' ? s.value : null; };
    this._undo = () => paint.return(); const mix = function* (gen) { for (;;) { const s = gen.next(); if (s.done) return s.value; yield s.value; if (!s.value) { some(); yield; } } };
    const city = this.city = new CityData(world); yield* mix(city.steps());
    this.grid = chunkGrid(q); const maps = this.maps = new ChunkMaps(renderer, q, this.q.layers, this.grid); yield* mix(maps.init());
    const add = (o) => { this.group.add(o); return o; };
    this.far = new Far(); yield* mix(this.far.steps(ctx, city, surf, this.uni, maps.noise.texture)); add(this.far.mesh);
    yield* mix(this._water(quarter));
    while (!painted) { if (hold) yield hold; hold = null; some(); yield; }

    const circ = [0, 1, 2].map((i) => (i === 0 && this.disc ? new THREE.Vector3(this.disc.x, this.disc.z, this.disc.r) : new THREE.Vector3())), sq = [0, 1].map((i) => { const d = city.discs[i]; return d ? new THREE.Vector4(d.x, d.z, d.r, d.a) : new THREE.Vector4(); });
    if (sq[0].z < 0) { sq[1].copy(sq[0]); sq[0].set(0, 0, 0, 0); }
    const { uni } = this; this.uniforms = { ...surf.uniforms, uM0: { value: maps.rt[0].texture }, uMac: { value: maps.rt[1].texture }, uCls: { value: maps.rt[2].texture }, uNz: { value: maps.noise.texture }, uRect: { value: maps.rect }, uCirc: { value: circ }, uSq: { value: sq }, uOldQ: { value: this.hole }, uPR: { value: surf.plazaR }, uRain: uni.uRain, uSky: uni.uSky, uSeason: uni.uSeason, uReflK: uni.uReflK };
    this.rockMat = rockMaterial(surf, uni); this.woodMat = woodMaterial(surf); this.glowMat = new THREE.MeshStandardMaterial({ color: '#ffe2b0', emissive: '#ffa63f', emissiveIntensity: 0.2, roughness: 0.35 });
    // compile everything the first chunks will need
    const g = this.probe = new THREE.BufferGeometry(); for (const [k, n] of [['position', 3], ['normal', 3], ['color', 3], ['uv', 2], ['aKS', 2], ['aCh', 3]]) g.setAttribute(k, new THREE.Float32BufferAttribute(new Float32Array(3 * n), n));
    this.wx = this._weather(); const jobs = [], list = [...this._set(this.wx).map((m) => [g, m]), [g, this.rockMat], [g, this.woodMat]]; this.group.traverse((o) => { if (o.isMesh) list.push([o.geometry, o.material]); });
    for (const [geo, m] of list) { const t = new THREE.Mesh(geo, m); t.receiveShadow = m !== this.far.material; t.frustumCulled = false; jobs.push(warmUp(ctx, t)); yield gpuDone(renderer); }
    for (const j of jobs) yield j.done; this.pool = {}; this.up = true; return this;
  }
  /** The old quarter keeps its living water (lilies, reeds); the city rivers are ribbons that stop where it begins. Far from it the ribbons go on, until somebody comes near. */
  *_water(quarter) {
    const { ctx, city, uni } = this, { world, quality } = ctx, level = world.water.level; this.water = new Water(); this.hole = new THREE.Vector4(0, 0, -1, -1);
    if (quarter.length) { let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const [x, z] of quarter) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); } this.oldBox = [x0, z0, x1, z1]; }
    if (this.oldBox && this._toOld(ctx.focus || _c.set(0, 0, 0)) < AHEAD) yield* this._oldWater(); else yield* this.water.ripples(ctx.renderer);
    const g = yield* riverStrips(city, level, quality === 'low' ? 2 : 1), m = this.riverMat = waterMaterial({ ...uni, uRect: { value: null }, uHole: { value: this.hole } }, this.surfaces, this.water.waves, null, true, quality === 'low');
    const mesh = this.rivers = new THREE.Mesh(g, m); mesh.name = 'rivers'; mesh.receiveShadow = true; mesh.renderOrder = 1; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; this.group.add(mesh);
  }
  _toOld(p) { const b = this.oldBox; return Math.hypot(Math.max(b[0] - p.x, 0, p.x - b[2]), Math.max(b[1] - p.z, 0, p.z - b[3])); }
  *_oldWater() {
    const { ctx, city, uni } = this, { world, quality } = ctx, level = world.water.level; let [x0, z0, x1, z1] = this.oldBox; this.oldBox = null;
    const near = (b) => b.x > x0 && b.x < x1 && b.z > z0 && b.z < z1;
    x0 = Math.floor(x0 / 2) * 2 - 2; z0 = Math.floor(z0 / 2) * 2 - 2; const step = quality === 'high' ? 0.4 : 0.5, w = Math.ceil((x1 + 2 - x0) / step) + 1, h = Math.ceil((z1 + 2 - z0) / step) + 1, bodies = city.bodies.filter((b) => b.poly.some(([x, z]) => x > x0 - 8 && x < x1 + 8 && z > z0 - 8 && z < z1 + 8));
    const W = { edge: [], roads: [...city.roadOf.values()].filter((r) => r.pts.some(([x, z]) => near({ x, z }))), plazas: [], zones: (world.zones || []).filter((z) => z.type === 'beach'), forbid: [], water: { level, bodies, falls: [] }, bridges: world.bridges.filter(near), piers: (world.piers || []).filter(near), buildings: [], hills: [], reliefAt: city.reliefAt };
    const F = new Fields(W, quality, { x0, z0, w, h, step }); yield* F.steps(); const u = { ...uni, uRect: { value: new THREE.Vector4(x0 - step / 2, z0 - step / 2, 1 / F.sx, 1 / F.sz) } };
    yield* this.water.steps({ ...ctx, world: W }, F, this.surfaces, u); this.hole.set(x0 + F.sx / 2, z0 + F.sz / 2, F.sx / 2 - 0.5, F.sz / 2 - 0.5); this.group.add(this.water.group);
  }

  // ---- weather shaders, shared by all chunks
  _weather() { const s = G.snow.value; return s > 0.7 ? 3 : s > 0.01 ? 2 : G.wet.value > 0.01 ? 1 : 0; }
  _set(wx) { return (this.sets[wx] ||= [0, 1, 2, 3].map((c) => groundMaterial(this.ctx.quality, this.uniforms, c, wx, true))); }
  _swap() {
    const want = this._weather(), w = this.warming;
    if (w) { if (w.i < 4) { const t = new THREE.Mesh(this.probe, this._set(w.wx)[w.i++]); t.receiveShadow = true; w.jobs.push(warmUp(this.ctx, t)); } else if (w.jobs.every((j) => j.done())) { this.warming = null; (this.warm ||= [])[w.wx] = true; } }
    else if (want !== this.wx) { if (this.warm?.[want]) { this.warm[this.wx] = true; this.wx = want; for (const c of this.live.values()) for (const m of [c.base, c.detail]) if (m) m.material = this.sets[want]; } else this.warming = { wx: want, i: 0, jobs: [] }; }
  }

  // ---- streaming
  _dist(ix, iz) { const x0 = ix * TILE_M, z0 = iz * TILE_M; return Math.hypot(Math.max(x0 - _c.x, 0, _c.x - x0 - TILE_M), Math.max(z0 - _c.z, 0, _c.z - z0 - TILE_M)); }
  _next() {
    let best = null; for (const [key, p] of this.parts) { if (this.live.has(key) || !p.at) continue; const d = this._dist(...p.at); if (d < this.q.near && (!best || d < best.d)) best = { key, p, d }; }
    if (best && !this.maps.free.length) { let far = null; for (const [key, c] of this.live) { const d = this._dist(c.ix, c.iz); if (!far || d > far.d) far = { key, d }; } if (!far || far.d < best.d + 32) return null; this.drop(far.key); }
    return best;
  }
  /** Placed things that reach into the tile, from every chunk that is known. */
  _near(ix, iz) {
    const o = { crossings: [], buildings: [], hills: [], parkings: [] }, hx = new Set(), x0 = ix * TILE_M - 10, z0 = iz * TILE_M - 10, x1 = x0 + TILE_M + 20, z1 = z0 + TILE_M + 20;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const p = this.parts.get(`${ix + a}:${iz + b}`)?.data; if (!p) continue; for (const k of ['crossings', 'buildings', 'parkings']) for (const e of p[k] || []) { const r = k === 'buildings' ? Math.hypot(e.w, e.d) / 2 : 6; if (e.x + r > x0 && e.x - r < x1 && e.z + r > z0 && e.z - r < z1) o[k].push(e); } if (!a && !b) for (const h of p.hills || []) { const k = `${h.x}:${h.z}:${h.r}`; if (!hx.has(k)) { hx.add(k); o.hills.push(h); } } }
    return o;
  }
  _start(n) {
    const [ix, iz] = n.p.at, layer = this.maps.free.pop(), near = this._near(ix, iz), W = this.city.chunkWorld(ix, iz, near); W.steps = (this.parts.get(n.key)?.data?.supports || []).filter((s) => String(s.tag).startsWith('steps_'));
    this.job = { key: n.key, ix, iz, layer, hills: near.hills, work: 0, gen: buildChunk(ix, iz, W, this.maps, layer, this.ctx.quality, this.pool, this.disc, this.city.discs, this.line.ready ? (a) => this.line.call('chunkJob', a) : null) };
  }
  _abort() { const j = this.job; if (!j) return; j.gen.return?.(); this.maps.free.push(j.layer); this.job = null; }
  /** Waiting for the second thread or the video card? */
  _held() { const j = this.job; if (!j?.hold) return false; if (!j.hold()) return true; j.hold = null; return false; }
  /** One slice of work; false when there is nothing to do. */
  _work(budget) {
    if (!this.job) { const n = this._next(); if (!n) return false; this._start(n); }
    const j = this.job; if (this._held()) return true;
    const t0 = performance.now(); let s, t = t0, worst = 0;
    try { do { s = j.gen.next(); const n = performance.now(); if (n - t > worst) worst = n - t; t = n; } while (!s.done && !s.value && t - t0 < budget); } catch (e) { console.error('terrain chunk', j.key, e); this.parts.get(j.key).at = null; this._abort(); return true; }
    const d = t - t0, S = this.stat; j.work += d; S.work += d; S.slices++; S.longest = Math.max(S.longest, d); S.worst = Math.max(S.worst, worst); (S.log ||= []).push(d); if (S.log.length > 4000) S.log.splice(0, 2000);
    if (typeof s.value === 'function') j.hold = s.value; if (s.done) { S.chunks++; this.job = null; this._show(j, s.value); } return true;
  }
  _show(j, r) {
    const c = { ix: j.ix, iz: j.iz, layer: j.layer, F: r.F, lights: [], list: [] }, set = this._set(this.wx), low = this.ctx.quality === 'low';
    const mesh = (g, m, name, cast, order = 0) => { if (!g) return null; const o = new THREE.Mesh(g, m); o.name = name; o.castShadow = cast; o.receiveShadow = true; o.matrixAutoUpdate = false; o.renderOrder = order; this.group.add(o); c.list.push(o); return o; };
    c.base = mesh(r.base, set, 'ground', false, 2); c.detail = mesh(r.detail, set, 'walks', false, 2); c.small = [mesh(r.rock, this.rockMat, 'stones', !low), mesh(r.wood, this.woodMat, 'bridges', true), mesh(r.glow, this.glowMat, 'lantern-glass', false)].filter(Boolean);
    for (const p of r.lamps) { const h = this.ctx.env?.registerLight?.({ pos: new THREE.Vector3(p.x, p.y, p.z), color: '#ffb05a', intensity: 7, range: 7, group: 'bridge', isOn: () => G.lamps.value }); if (h) c.lights.push(h); }
    this.live.set(j.key, c); this.far.hide(j.ix, j.iz, true); this._lod(c);
  }
  drop(key) {
    if (this.job?.key === key) this._abort(); const c = this.live.get(key); if (!c) return;
    for (const o of c.list) { o.removeFromParent(); o.geometry.dispose(); } c.lights.forEach((l) => l.remove?.()); this.maps.free.push(c.layer); this.live.delete(key); this.far.hide(c.ix, c.iz, false);
  }
  _lod(c) { const d = this._dist(c.ix, c.iz); if (c.detail) c.detail.visible = d < this.q.detail; for (const o of c.small) o.visible = d < this.q.small || (o.name === 'bridges' && d < this.q.detail); }
  ready(key) { const p = this.parts.get(key); return Boolean(p && this.up && (!p.at || this.live.has(key) || this._dist(...p.at) >= this.q.near)); }

  update(dt = 0) {
    if (!this.up) return; const c = this.ctx; c.camera ? _c.setFromMatrixPosition(c.camera.matrixWorld) : _c.set(0, 0, 0); if (c.focus) _c.lerp(c.focus, 0.35);
    this.glowMat.emissiveIntensity = 0.12 + 3.2 * G.lamps.value; this.water.update(this.uni.uSeason.value); this._swap();
    if ((this.lodT -= dt) <= 0) { this.lodT = 0.25; for (const [key, o] of this.live) { if (this._dist(o.ix, o.iz) > this.q.near + 48) this.drop(key); else this._lod(o); } if (this.water.plants) { const h = this.hole; this.water.plants.visible = Math.hypot(Math.max(Math.abs(_c.x - h.x) - h.z, 0), Math.max(Math.abs(_c.z - h.y) - h.w, 0)) < this.q.small; } this._rush(); if (this.oldBox && this._toOld(c.focus || _c) < AHEAD) run(this._oldWater(), { alive: () => !this.gone }).catch((e) => console.error('terrain water', e)); }
    this._pump();
  }
  /** One slice a frame out of the common budget; the ground right ahead does not wait for the others. */
  _pump() {
    if (this.rushing || this.ctx.hold || this._held()) return; const n = this.job ? this._dist(this.job.ix, this.job.iz) : this._next()?.d; if (n === undefined) return;
    const P = this.ctx.perf, ms = P ? P.slice('terrain', 4, n < 20) : BUDGET; if (ms <= 0) return; const t = performance.now(); this._work(ms); P?.done('terrain', performance.now() - t);
  }
  /** Behind the splash or the veil (start, a jump across the city) the build goes on between frames as well. */
  async _rush() {
    if (this.rushing) return; const urgent = () => { if (this.gone) return false; if (this.job) return this._dist(this.job.ix, this.job.iz) < 80; const n = this._next(); return n && n.d < 80; };
    const P = this.ctx.perf; if ((P?.app?.ready && !P.veil) || !urgent()) return; this.rushing = true; try { while (urgent() && !this.ctx.hold && !(P?.app?.ready && !P.veil)) { this._work(BUDGET); if (this._held()) await new Promise((r) => setTimeout(r, 4)); else await turn(); } } finally { this.rushing = false; }
  }

  heightAt(x, z) { const k = `${Math.floor(x / TILE_M)}:${Math.floor(z / TILE_M)}`, c = this.live.get(k); return c ? c.F.height(x, z) : this.city.reliefAt(x, z) + terrainHeight({ hills: this.parts.get(k)?.data?.hills }, x, z); }
  waterAt(x, z) { return this.city.waterAt(x, z); }
  shoreDistance(x, z) { const c = this.live.get(`${Math.floor(x / TILE_M)}:${Math.floor(z / TILE_M)}`); return c ? c.F.at(c.F.shore, x, z) : this.waterAt(x, z) === null ? 7 : -2; }
  dispose() {
    this.gone = true; this.up = false; this.line?.end(); this._undo?.(); this._abort(); for (const k of [...this.live.keys()]) this.drop(k);
    this.water?.dispose(); this.rivers?.geometry.dispose(); this.riverMat?.dispose(); this.far?.dispose(); this.maps?.dispose(); this.probe?.dispose(); this.sets.forEach((s) => s?.forEach((m) => m.dispose())); this.rockMat?.dispose(); this.woodMat?.dispose(); this.glowMat?.dispose(); this.surfaces?.dispose(); this.group.removeFromParent();
  }
}
