/**
 * Terrain: ground, roads, plazas, water, bridges, piers, cliffs, waterfalls, cloud sea. Everything is derived from shared/world.json.
 *   const t = new Terrain(ctx); scene.add(t.group); await t.ready; t.update(dt); t.setQuality(q); t.dispose();
 *   t.heightAt(x,z) — visual ground height (equals physics wherever a body can stand; river beds elsewhere)
 * Big city (world.relief): same class; the far ground and the rivers are there when `ready` resolves, then
 *   t.addChunk('ix:iz', part) / t.removeChunk(key) / t.chunkReady(key): 64 m pieces in detail, built ≤ 4 ms per frame, nearest first
 *   t.waterAt(x,z) — water level or null; t.shoreDistance(x,z) — metres to the shoreline, negative in water
 */
import * as THREE from 'three';
import { G, clamp, terrainHeight } from '../lib/shared.js';
import { gpuDone, run } from './slice.js';
import { Fields, plazaDiscs } from './fields.js';
import { Surfaces } from './surfaces.js';
import { Ground, upload, warmUp } from './ground.js';
import { Water } from './water.js';
import { Clouds } from './clouds.js';
import { Bag, bankStones, cliffs, islets, rockMaterial } from './rocks.js';
import { buildBridges, woodMaterial } from './bridges.js';
import { City, parseKey } from './city.js';

/** Everything built for one quality level; a rebuild makes a new one and swaps it in when it is complete. */
class Build {
  constructor(ctx, uni) { this.ctx = ctx; this.uni = { ...uni }; this.group = new THREE.Group(); this.parts = []; this.lights = []; }
  *steps() {
    const { ctx } = this, { world, quality: q, renderer } = ctx, surfaces = this.surfaces = new Surfaces(renderer, q, plazaDiscs(world)[0]?.r || 12), F = this.fields = new Fields(world, q);
    const add = (o) => { if (o) { this.group.add(o); this.parts.push(o); } return o; };
    // the driver compiles the painting shaders in parallel with the CPU work: paint in the gaps
    const paint = surfaces.steps(); let hold = null, painted = false;
    const paintSome = () => { if (painted || (hold && !hold())) return; const s = paint.next(); painted = s.done; hold = typeof s.value === 'function' ? s.value : null; };
    this._undo = () => paint.return();
    const mix = function* (gen) { for (;;) { const s = gen.next(); if (s.done) return s.value; yield s.value; if (!s.value) { paintSome(); yield; } } };
    yield* mix(F.steps());

    // rock is split into 4 quadrants so that most of it is culled
    const cx = F.x0 + F.sx / 2, cz = F.z0 + F.sz / 2, rock = [new Bag(), new Bag(), new Bag(), new Bag()], rockOf = (x, z) => rock[(x > cx ? 1 : 0) + (z > cz ? 2 : 0)], far = new Bag(), wood = new Bag(), glow = new Bag();
    const ground = this.ground = new Ground(); let spots = [];
    yield* mix(ground.steps(ctx, F, surfaces, this.uni, function* (out) { spots = yield* buildBridges(world, F, rockOf, wood, glow, out, q); }));
    add(ground.mesh); add(ground.decals);

    const decks = [...(world.bridges || []), ...(world.piers || [])].map((b) => [b.x, b.z, Math.cos(b.rotY), Math.sin(b.rotY), b.width / 2, b.length / 2, b.material === 'stone']);
    const blocked = (x, z) => { for (const [bx, bz, c, s, w, l, st] of decks) { const u = Math.abs((x - bx) * c - (z - bz) * s), v = Math.abs((x - bx) * s + (z - bz) * c); if (u < w + 0.35 && v < l + 0.5) return st ? 2 : 1; } return 0; };
    yield* mix(bankStones(F, rockOf, blocked, q)); yield* mix(cliffs(F, far, q)); yield* mix(islets(world, far, q));
    const rm = this.rockMat = rockMaterial(surfaces, this.uni), wm = this.woodMat = woodMaterial(surfaces);
    const mesh = function* (bag, mat, name, cast) { const g = yield* bag.build(); if (!g) return; const m = add(new THREE.Mesh(g, mat)); m.name = name; m.castShadow = cast; m.receiveShadow = true; m.matrixAutoUpdate = false; };
    for (let i = 0; i < 4; i++) yield* mix(mesh(rock[i], rm, 'stones' + i, q !== 'low')); yield* mix(mesh(far, rm, 'cliffs', false)); yield* mix(mesh(wood, wm, 'bridges', true));
    this.glowMat = new THREE.MeshStandardMaterial({ color: '#ffe2b0', emissive: '#ffa63f', emissiveIntensity: 0.2, roughness: 0.35 }); yield* mesh(glow, this.glowMat, 'lantern-glass', false);

    this.water = new Water(); yield* mix(this.water.steps(ctx, F, surfaces, this.uni)); add(this.water.group);
    this.clouds = new Clouds(); yield* mix(this.clouds.steps(ctx, F, this.water.mouths || [], this.uni)); add(this.clouds.group);
    while (!painted) { if (hold) yield hold; hold = null; paintSome(); yield; }
    this.lampSpots = spots; F.release(); yield;
    // compile the shaders and upload the geometry piece by piece, so that the first frame does not have to
    const meshes = [], waits = []; this.group.updateMatrixWorld(true); this.group.traverse((o) => { if (o.isMesh) meshes.push(o); });
    for (const o of meshes) for (const m of new Set([].concat(o.material))) { const t = new THREE.Mesh(o.geometry, m); t.receiveShadow = o.receiveShadow; waits.push(warmUp(ctx, t)); yield gpuDone(renderer); }   // the fence keeps the driver queue short
    yield* upload(renderer, meshes);
    for (const w of waits) yield w.done;
    return this;
  }
  dispose() {
    this._undo?.(); this.lights.forEach((l) => l.remove?.()); this.ground?.dispose(); this.water?.dispose(); this.clouds?.dispose(); this.surfaces.dispose();
    for (const p of this.parts) p.geometry?.dispose(); this.group.removeFromParent(); this.rockMat?.dispose(); this.woodMat?.dispose(); this.glowMat?.dispose();
  }
}
export class Terrain {
  constructor(ctx) {
    this.ctx = ctx; this.group = new THREE.Group(); this.group.name = 'terrain'; this.quality = ctx.quality || 'high';
    this.uni = { uRain: { value: 0 }, uSky: { value: new THREE.Color('#bcd8f0') }, uSeason: { value: new THREE.Vector4(0, 1, 0, 0) }, uReflK: { value: 1 } };
    this.parts = new Map(); this.big = Boolean(ctx.world?.relief);
    /** Resolves when everything is in the scene. The page stays responsive meanwhile. */
    this.ready = this._build();
  }

  async _build() {
    const id = this._id = (this._id || 0) + 1, q = this.quality, b = this.big ? new City({ ...this.ctx, quality: q }, this.uni, this.parts) : new Build({ ...this.ctx, quality: q }, this.uni), stat = {}, t0 = performance.now(); this.update(0);
    let ok; try { ok = await run(b.steps(), { alive: () => this._id === id, stat }); } catch (e) { b.dispose(); throw e; }
    if (!ok || this._id !== id) { b.dispose(); return; }
    const old = this.now; this.now = b; this.group.add(b.group); old?.dispose();
    if (this.big) this.city = b;
    Object.assign(this, { fields: b.fields, ground: b.ground, water: b.water, clouds: b.clouds, surfaces: b.surfaces, lampSpots: b.lampSpots });
    for (const p of b.lampSpots) { const h = this.ctx.env?.registerLight?.({ pos: new THREE.Vector3(p.x, p.y, p.z), color: '#ffb05a', intensity: 7, range: 7, group: 'bridge', isOn: () => G.lamps.value }); if (h) b.lights.push(h); }
    this.timing = { total: performance.now() - t0, work: stat.ms, longest: stat.longest, slices: stat.slices, waited: stat.waited }; this.update(0);
  }

  update(dt = 0) {
    const c = this.ctx, u = this.uni, e = c.env, t = clamp((G.snow.value - 0.02) / 0.13, 0, 1), k = t * t * (3 - 2 * t);      // lying snow ends the green season (same rule as nature/)
    u.uSeason.value.set(G.spring.value * (1 - k), G.summer.value * (1 - k), G.autumn.value * (1 - k), G.winter.value * (1 - k) + k);
    u.uRain.value = e?.w?.rain ?? (e?.weather?.rain > 0 ? e.weather.rain : 0);
    if (c.scene?.fog) u.uSky.value.copy(c.scene.fog.color); u.uReflK.value = c.scene?.environment ? 0.35 : 0.9;
    const b = this.now; if (!b) return; if (this.big) { c.env !== b.ctx.env && (b.ctx.env = c.env); b.update(dt); return; } b.glowMat.emissiveIntensity = 0.12 + 3.2 * G.lamps.value; b.ground.update(c); b.water.update(u.uSeason.value); b.clouds.update(c);
  }

  // ---- parts of the big city; parts without ground of their own (extra buildings and the like) are accepted and ignored
  addChunk(key, data) {
    if (this.parts.has(key)) this.removeChunk(key);
    const at = this.big && data?.rect ? parseKey(key) : null, r = data?.rect; this.parts.set(key, { data, at: at && r[0] === at[0] * 64 && r[2] - r[0] === 64 ? at : null });
  }
  removeChunk(key) { this.city?.drop(key); this.parts.delete(key); }
  chunkReady(key) { return this.parts.has(key) && (!this.big || Boolean(this.city?.ready(key))); }

  /** The old picture stays until the new one is complete. */
  setQuality(q) { if (q === this.quality) return; this.quality = q; this.ready = this._build(); }
  heightAt(x, z) { if (this.city) return this.city.heightAt(x, z); return this.fields ? this.fields.height(x, z) : terrainHeight(this.ctx.world, x, z); }
  waterAt(x, z) { if (this.city) return this.city.waterAt(x, z); return this.fields && this.fields.at(this.fields.shore, x, z) < -0.3 ? this.ctx.world.water.level : null; }
  shoreDistance(x, z) { if (this.city) return this.city.shoreDistance(x, z); return this.fields ? this.fields.at(this.fields.shore, x, z) : 0; }
  dispose() { this._id++; this.now?.dispose(); this.now = this.city = null; this.group.removeFromParent(); }
}
