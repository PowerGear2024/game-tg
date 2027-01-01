/** Nature: trees, bushes, hedges, beds, rocks, forest floor, ground cover. One multi-draw batch + two instanced meshes. */
import * as THREE from 'three';
import { rng, terrainHeight } from '../lib/shared.js';
import { VARIANTS, makePlant, isTree, palOf } from './trees.js';
import { clump, cg, CLUMPS, bed, bedPlan, hedge, rock, fern, mushrooms } from './plants.js';
import { foliageMaterial, foliageDepth, foliageFirst, updateSeason, U } from './material.js';
import { PlantBatch, PlantDepth } from './batch.js';
import { Mask, GroundCover, FOREST } from './ground.js';
import { PAL, SHOW } from './geo.js';
import { mound, decor, winterPlan } from './winter.js';
import { CityPlants } from './city.js';

export const DIST = { tree: [15, 42], bush: [10, 26, 110], hedge: [10, 26], clump: [9.5], bed: [9.5, 26, 120], rock: [13, 34], fern: [11, 34], mush: [15], mound: [16, 120], decor: [8, 60], fir: [7, 16, 110] };
export const SCALE = { high: 1, medium: 0.72, low: 0.42 };

const tint = (r, k = 0.14) => [r.range(1 - k, 1 + k), r() ** 2 * 0.8, r()];
/** Generators that turn records into batch objects, one record per step; reg(key, make) → numbers of the geometries. */
export function* woody(W, objs, reg, q) {
  for (const t of W.trees || []) {
    const r = rng('tree' + t.id), v = r.int(0, VARIANTS[t.species] - 1), l = reg(t.species + v, () => makePlant(t.species, v)), s = t.scale || 1;
    objs.push({ x: t.x, y: q(t.x, t.z), z: t.z, rot: t.rotY || r() * 6.28, sx: s, sy: s * r.range(0.94, 1.07), sz: s, tint: tint(r), lods: l, dist: DIST.tree, shadow: [l[1], l[2]], pal: palOf(t.species, v) });
    yield;
  }
  for (const b of W.bushes || []) {
    const r = rng('bush' + b.id), kind = isTree(b.kind) || !VARIANTS[b.kind] ? 'round' : b.kind, v = r.int(0, VARIANTS[kind] - 1), l = reg(kind + v, () => makePlant(kind, v)), s = b.scale || 1;
    objs.push({ x: b.x, y: q(b.x, b.z), z: b.z, rot: r() * 6.28, sx: s, sy: s * r.range(0.92, 1.1), sz: s, tint: tint(r), lods: l, dist: DIST.bush, shadow: [l[1], l[2]], pal: palOf(kind, v) });
    yield;
  }
  for (const f of W.fences || []) if (f.kind === 'hedge') {
    const dx = f.bx - f.ax, dz = f.bz - f.az, len = Math.hypot(dx, dz), n = Math.max(1, Math.round(len / 1.05)), r = rng('hedge' + f.id);
    for (let i = 0; i < n; i++) { const t = (i + 0.5) / n, v = i % 2, l = reg('hedge' + v, () => hedge(v)), x = f.ax + dx * t, z = f.az + dz * t; objs.push({ x, y: q(x, z), z, rot: Math.atan2(-dz, dx) + (r.chance(0.5) ? Math.PI : 0), sx: len / n * 1.04, sy: (f.h || 1) * 1.02, sz: 1, tint: [r.range(0.94, 1.06), 0.2, r.range(0.2, 0.7)], lods: l, dist: DIST.hedge, shadow: [l[2], l[2]], pal: PAL.box }); }
    yield;
  }
}
const taken = (W, b) => { const R = b.shape === 'circle' ? b.r : Math.min(b.w, b.d) / 2, near = (o) => Math.hypot(o.x - b.x, o.z - b.z) < R * 0.7; return (W.bushes || []).some(near) ? 0.95 : (W.trees || []).some(near) ? 0.45 : 0; };
const MADE = new Map(); // flowers, winter greens, ferns: the same shapes in every piece of the city
export const shape = (k, make) => { if (!MADE.has(k)) MADE.set(k, make()); return MADE.get(k); };
/** The shapes the beds of a piece need, one at a time: have(key, geometries) gets them before beds() asks. */
export function* bedShapes(W, have) {
  for (const b of W.beds || []) {
    const plan = bedPlan(b), l = []; for (const p of plan) { const k = 'clump' + p.t + p.c; if (!MADE.has(k)) { shape(k, () => [clump(p.t, p.c, 0).build()]); yield; for (const lod of [1, 2]) { cg(p.t, p.c, lod); yield; } } have(k, MADE.get(k)); }
    for (const lod of [0, 1, 2]) { l.push(...bed(b, plan, [lod])); yield; } have('bed' + b.id, l); have('mound' + b.id, mound(b)); yield;
    for (const p of winterPlan(b, plan, taken(W, b))) { const k = 'w' + p.kind + p.v, had = MADE.has(k); have(k, shape(k, () => decor(p.kind, p.v))); if (!had) yield; }
  }
}
export function* beds(W, objs, reg, q) {
  for (const b of W.beds || []) {
    const plan = bedPlan(b), y = q(b.x, b.z), rot = b.rotY || 0, c = Math.cos(rot), s = Math.sin(rot), l = reg('bed' + b.id, () => bed(b, plan)), r = rng('bt' + b.id), t = tint(r, 0.06);
    objs.push({ x: b.x, y, z: b.z, rot, sx: 1, sy: 1, sz: 1, tint: t, lods: l, dist: DIST.bed, shadow: null, pal: SHOW.flora });
    for (const p of plan) { const g = reg('clump' + p.t + p.c, () => [clump(p.t, p.c, 0).build()]); objs.push({ x: b.x + p.x * c + p.z * s, y: y + p.y, z: b.z - p.x * s + p.z * c, rot: rot + p.rot, sx: p.s, sy: p.s, sz: p.s, tint: t, lods: g, dist: DIST.clump, shadow: null, pal: SHOW.flora, cx: b.x, cz: b.z }); }
    objs.push({ x: b.x, y, z: b.z, rot, sx: 1, sy: 1, sz: 1, tint: [1, 0, 0], lods: reg('mound' + b.id, () => mound(b)), dist: DIST.mound, shadow: null, pal: SHOW.winter });
    for (const p of winterPlan(b, plan, taken(W, b))) { const fir = p.kind === 'fir', g = reg('w' + p.kind + p.v, () => decor(p.kind, p.v)); objs.push({ x: b.x + p.x * c + p.z * s, y: y + p.y, z: b.z - p.x * s + p.z * c, rot: p.rot, sx: p.s, sy: p.s, sz: p.s, tint: tint(r, 0.08), lods: g, dist: fir ? DIST.fir : DIST.decor, shadow: fir ? [g[2], g[2]] : null, pal: SHOW.winter }); }
    yield;
  }
}
export function* stones(W, objs, reg, q) {
  for (const k of W.rocks || []) {
    const r = rng('rock' + k.id), v = r.int(0, 5), l = reg('rock' + v, () => rock(v)), s = k.r ? k.r / 0.88 : 0.7 * (k.scale || 1);
    objs.push({ x: k.x, y: q(k.x, k.z) - 0.04, z: k.z, rot: k.rotY || 0, sx: s, sy: s * r.range(0.9, 1.15), sz: s, tint: [r.range(0.92, 1.08), 0, 0], lods: l, dist: DIST.rock, shadow: [l[1], l[2]], pal: -1 });
    yield;
  }
}

export class Nature {
  constructor(ctx) {
    this.ctx = ctx; this.group = new THREE.Group(); this.group.name = 'nature'; this.quality = ctx.quality || 'high';
    updateSeason(); this.material = foliageMaterial(this.quality); this.material.alphaToCoverage = this.quality !== 'low';
    if (ctx.world.relief) { // the big city comes in pieces: addChunkSteps(key, part) / removeChunk(key)
      this.mask = this.city = new CityPlants(this); this._own(this.city.batch); this.info = {}; this.cover = new GroundCover(ctx.world, this.mask, this.quality); this.cover.pieces = new Map(); this.cover.perf = ctx.perf; this.group.add(this.cover.group); this.setQuality(this.quality); return;
    }
    const t0 = performance.now(); this.mask = new Mask(ctx.world, ctx.catalog); const t1 = performance.now(); this._build(ctx.world); const t2 = performance.now();
    this.cover = new GroundCover(ctx.world, this.mask, this.quality); this.group.add(this.cover.group); this.setQuality(this.quality); Object.assign(this.info, { tMask: t1 - t0 | 0, tGeo: t2 - t1 | 0 });
  }
  _build(W) {
    const geoms = [], cache = new Map(), objs = [], q = (x, z) => terrainHeight(W, x, z);
    const reg = (key, make) => { if (!cache.has(key)) cache.set(key, make().map((g) => geoms.push(g) - 1)); return cache.get(key); };
    for (const it of [woody(W, objs, reg, q), beds(W, objs, reg, q), stones(W, objs, reg, q)]) while (!it.next().done);
    this._forestFloor(W, objs, reg, q);
    this._own(new PlantBatch(geoms, objs, this.material));
    this.info = { objects: objs.length, geometries: geoms.length, vertices: this.batch.geometry.attributes.position.count };
    geoms.forEach((g) => g.dispose());
  }
  _own(batch) { this.batch = batch; batch.name = 'nature-plants'; batch.castShadow = batch.receiveShadow = true; batch.customDepthMaterial = foliageDepth(); batch.onSee = (cam) => { const w = U.uSee.value, v = this._seen.copy(this._who).applyMatrix4(cam.matrixWorldInverse); w.x = v.x; w.y = v.y; w.z = v.z; }; this.group.add(batch); this.first = this.ahead(batch); }
  /** The depth pass that goes before a batch. */
  ahead(batch) { const d = new PlantDepth(batch, this._firstMat ||= foliageFirst(this.quality === 'medium')); d.visible = this.quality !== 'high'; this.group.add(d); return d; }
  addChunkSteps(key, part) { return this.city ? this.city.addChunkSteps(key, part) : [][Symbol.iterator](); }
  removeChunk(key) { this.city?.removeChunk(key); }
  _forestFloor(W, objs, reg, q) {
    const r = rng('floor'), M = this.mask; let left = 700;
    for (const z of W.zones || []) if (z.type === 'forest') {
      const xs = z.poly.map((p) => p[0]), zs = z.poly.map((p) => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs), n = Math.min(left, Math.round((x1 - x0) * (z1 - z0) / 4.5)); left -= n;
      for (let i = 0; i < n; i++) {
        const x = r.range(x0, x1), zz = r.range(z0, z1); if (M.at(x, zz) !== FOREST || M.at(x + 0.35, zz) !== FOREST || M.at(x, zz + 0.35) !== FOREST) continue;
        const mush = r.chance(0.24), v = r.int(0, 2), l = mush ? reg('mush' + v, () => mushrooms(v)) : reg('fern' + v, () => fern(v)), s = r.range(0.75, 1.3);
        objs.push({ x, y: q(x, zz), z: zz, rot: r() * 6.28, sx: s, sy: s, sz: s, tint: [r.range(0.85, 1.1), r() * 0.5, r()], lods: l, dist: mush ? DIST.mush : DIST.fern, shadow: null, pal: mush ? SHOW.flora : PAL.fern });
      }
    }
  }
  setQuality(q) {
    this.quality = q; this.batch.lodScale = SCALE[q] ?? 1; this.city?.setLod(this.batch.lodScale); this.batch.shadowRange = q === 'high' ? 45 : q === 'medium' ? 30 : 0;
    const once = q !== 'high', M = this.material; for (const o of this.group.children) if (o.main) o.visible = once; // high has four samples a pixel and keeps its soft edges
    if (once !== Boolean(M.defines?.NAT_ONCE)) { (M.defines ||= {}); if (once) M.defines.NAT_ONCE = 1; else delete M.defines.NAT_ONCE; M.depthFunc = once ? THREE.EqualDepth : THREE.LessEqualDepth; M.depthWrite = !once; M.needsUpdate = true; }
    if (this.material.alphaToCoverage !== (q !== 'low')) { this.material.alphaToCoverage = q !== 'low'; this.material.needsUpdate = true; }
    if (this.cover.q && this._cq !== q) this.cover.setQuality(q); this._cq = q;
  }
  /** Plants between the camera and this point (the player) melt away; on = false brings them back. */
  see(x, y, z, on) { this._who.set(x, y, z); this._on = on; }
  _who = new THREE.Vector3(); _seen = new THREE.Vector3(); _on = false;
  update(dt) { const s = U.uSee.value; s.w += ((this._on ? 1.7 : 0) - s.w) * (1 - Math.exp(-7 * (dt || 0.016))); updateSeason(); this.city?.update(dt || 0.016); this.cover.update(this.ctx.focus); }
  dispose() { this.city?.dispose(); this.batch.dispose(); this.batch.customDepthMaterial.dispose(); this._firstMat.dispose(); this.material.dispose(); this.cover.dispose(); U.natAtlas.value?.dispose(); this.group.removeFromParent(); }
}
