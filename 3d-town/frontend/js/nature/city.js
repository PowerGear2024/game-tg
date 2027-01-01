/**
 * Plants of the big city by 64 m pieces (docs/CITY.md §3: 20 000 trees). Trees, bushes, hedges and rocks of all pieces live in one batch with a
 * ready library of shapes; flower beds, forest floor and the grass mask are made only close to the player and thrown away behind him.
 */
import * as THREE from 'three';
import { rng, terrainHeight } from '../lib/shared.js';
import { shapes, geometry } from './library.js';
import { take } from '../perf/bake.js';
import { fern, mushrooms } from './plants.js';
import { PlantBatch } from './batch.js';
import { Mask, FOREST } from './ground.js';
import { PAL, SHOW } from './geo.js';
import { woody, beds, bedShapes, shape, stones, DIST } from './index.js';

const TILE = 64, NEAR = { low: 26, medium: 48, high: 62 }, CAP = { low: 5000, medium: 8000, high: 12000 };
const boxOf = (pts, r) => { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const [x, z] of pts) { a = Math.min(a, x); b = Math.min(b, z); c = Math.max(c, x); d = Math.max(d, z); } return [a - r, b - r, c + r, d + r]; };
const cross = (p, q) => p[0] < q[2] && p[2] > q[0] && p[1] < q[3] && p[3] > q[1];

export class CityPlants {
  constructor(nature) {
    this.n = nature; this.ctx = nature.ctx; this.parts = new Map(); this.job = null; this.lib = new Map(); this.t = 0; const W = this.ctx.world, geoms = [];
    for (const [key, list] of take('nature/library.js', 'shapes') || shapes()) this.lib.set(key, list.map((g) => geoms.push(geometry(g)) - 1));
    let verts = 0, index = 0; for (const g of geoms) { verts += g.attributes.position.count; index += g.index.count; }
    this.batch = new PlantBatch(geoms, [], nature.material, { inst: CAP[nature.quality] || CAP.high, verts, index, geoms: geoms.length }); geoms.forEach((g) => g.dispose());
    // everything of the index that paints the mask, with its box
    const L = this.paint = { zones: [], roads: [], plazas: [], bodies: [], forbid: [], piers: [] }, add = (k, o, pts, r = 0) => L[k].push([boxOf(pts, r + 2), o]);
    for (const z of W.zones || []) add('zones', z, z.poly); for (const r of W.roads || []) add('roads', r, r.points, r.width / 2 + (r.sidewalk || 0));
    for (const r of W.railways || []) if (r.points) add('roads', { points: r.points, width: (r.width || 3) + 1 }, r.points, 3);
    for (const p of W.plazas || []) add('plazas', p, p.poly || [[p.x, p.z]], p.poly ? 0 : p.r); for (const b of W.water?.bodies || []) add('bodies', b, b.poly); for (const f of W.forbid || []) if (f.poly) add('forbid', f, f.poly);
  }
  get(key) { return this.lib.get(key); }

  // ---- whole piece: what stands high enough to be seen from afar
  *addChunkSteps(key, part) {
    const p = { part, objs: [], detail: 0, box: part.rect, forest: null }; this.parts.set(key, p); const q = (x, z) => terrainHeight(part, x, z), reg = (k) => this.lib.get(k);
    for (const it of [woody(part, p.objs, reg, q), stones(part, p.objs, reg, q)]) { let n = 0; while (!it.next().done) if (++n % 24 === 0) yield; }
    if (this.parts.get(key) !== p) return; yield; if (!this.batch.addPart(key, p.objs)) console.warn('[nature] нет места для растений', key, p.objs.length); p.objs = null;
  }
  removeChunk(key) { const p = this.parts.get(key); if (!p) return; if (this.job?.p === p) this.job = null; this._bare(key, p); this.batch.removePart(key); this.parts.delete(key); }

  // ---- close to the player
  _dist(p, f) { const b = p.box; return Math.hypot(Math.max(b[0] - f.x, 0, f.x - b[2]), Math.max(b[1] - f.z, 0, f.z - b[3])); }
  update(dt) {
    const f = this.ctx.focus; if (!f) return;
    if ((this.t -= dt) <= 0) {
      this.t = 0.25; const R = NEAR[this.n.quality] || 48; let best = null, bd = R;
      for (const [key, p] of this.parts) { if (p.objs) continue; const d = this._dist(p, f); if (p.detail && d > R + 24) { if (this.job?.p === p) this.job = null; this._bare(key, p); } else if (!p.detail && d < bd) { bd = d; best = [key, p]; } }
      if (best && !this.job) { best[1].detail = 1; this.job = { p: best[1], it: this._dress(...best) }; }
    }
    if (!this.job) return; const P = this.ctx.perf, ms = P ? P.slice('nature', 2) : 2, t0 = performance.now(); if (ms <= 0) return;
    do { let r; try { r = this.job.it.next(); } catch (e) { console.error('[nature]', e); r = { done: true }; } if (r.done) { this.job.p.detail = 2; this.job = null; this.t = 0; } } while (this.job && performance.now() - t0 < ms); P?.done('nature', performance.now() - t0);
  }
  _bare(key, p) { if (p.batch) { p.first.removeFromParent(); p.batch.removeFromParent(); p.batch.dispose(); p.batch = null; } if (p.mask) { p.mask = null; this.n.cover.dropPiece(key); } p.detail = 0; }
  *_dress(key, p) {
    const W = this.ctx.world, { part } = p, B = p.box, pick = (k) => this.paint[k].filter(([b]) => cross(b, B)).map((q) => q[1]), E = W.edge;
    const inland = !E.some(([x, z], i) => { const [a, b] = E[(i + 1) % E.length]; return cross([Math.min(x, a), Math.min(z, b), Math.max(x, a) + 0.01, Math.max(z, b) + 0.01], [B[0] - 1, B[1] - 1, B[2] + 1, B[3] + 1]); });
    const [ix, iz] = [B[0] / TILE, B[1] / TILE], round = [part]; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (i || j) { const o = this.parts.get(`${ix + i}:${iz + j}`); if (o) round.push(o.part); }
    const all = (k) => round.flatMap((o) => o[k] || []), M = new Mask({ edge: E, inland, zones: pick('zones'), roads: pick('roads'), plazas: [...pick('plazas'), ...(part.parkings || []).filter((q) => q.poly)], water: { bodies: pick('bodies') }, forbid: [...pick('forbid'), ...(part.forbid || [])], fences: all('fences'), buildings: all('buildings'), trees: part.trees, bushes: part.bushes, rocks: part.rocks, beds: part.beds, gates: part.gates, interact: part.interact, props: part.props, supports: all('supports') }, this.ctx.catalog, B);
    yield* M.todo; M.todo = null; for (const o of [...(part.landmarks || []), ...(part.parkings || [])]) if (o.w && o.d) M.rect(o.x, o.z, o.w / 2 + 0.3, o.d / 2 + 0.3, o.rotY || 0, 0); yield;
    p.mask = M; this.n.cover.addPiece(key, part.trees || [], B); yield;
    // beds, forest floor: shapes of their own, in a small batch that goes away with them
    const geoms = [], cache = new Map(), objs = [], q = (x, z) => terrainHeight(part, x, z), reg = (k, make) => { if (!cache.has(k)) cache.set(k, make().map((g) => geoms.push(g) - 1)); return cache.get(k); };
    yield* bedShapes(part, (k, list) => reg(k, () => list)); yield* beds(part, objs, reg, q);
    const forest = pick('zones').filter((z) => z.type === 'forest'); if (forest.length) {
      const r = rng('floor' + key), n = this.n.quality === 'low' ? 60 : 200;
      for (let i = 0; i < n; i++) {
        const x = r.range(B[0], B[2]), z = r.range(B[1], B[3]); if (M.at(x, z) !== FOREST || M.at(x + 0.35, z) !== FOREST || M.at(x, z + 0.35) !== FOREST) continue;
        const mush = r.chance(0.24), v = r.int(0, 2), l = mush ? reg('mush' + v, () => shape('mush' + v, () => mushrooms(v))) : reg('fern' + v, () => shape('fern' + v, () => fern(v))), s = r.range(0.75, 1.3);
        objs.push({ x, y: q(x, z), z, rot: r() * 6.28, sx: s, sy: s, sz: s, tint: [r.range(0.85, 1.1), r() * 0.5, r()], lods: l, dist: mush ? DIST.mush : DIST.fern, shadow: null, pal: mush ? SHOW.flora : PAL.fern }); if (i % 20 === 0) yield;
      }
    }
    if (!objs.length) return; yield;
    let verts = 0, index = 0; for (const g of geoms) { verts += g.attributes.position.count; index += g.index.count; }
    const b = new PlantBatch([], [], this.n.material, { inst: objs.length, verts, index, geoms: geoms.length }); yield; let n = 0; for (const g of geoms) { b.learn(g); if ((n += g.attributes.position.count) > 3000) { n = 0; yield; } } b.addPart('', objs); yield; p.batch = b; b.name = 'nature-beds'; b.castShadow = false; b.receiveShadow = true; b.lodScale = this.batch.lodScale; b.shadowRange = 0; this.n.group.add(b); p.first = this.n.ahead(b);
  }
  /** GroundCover asks the mask by place. */
  at(x, z) { return this.parts.get(`${Math.floor(x / TILE)}:${Math.floor(z / TILE)}`)?.mask?.at(x, z) || 0; }
  setLod(scale, shadow) { for (const p of this.parts.values()) if (p.batch) p.batch.lodScale = scale; }
  dispose() { for (const [k, p] of this.parts) this._bare(k, p); this.parts.clear(); }
}
