// @ts-check
/**
 * The big city around the player (CONTRACT §24, docs/CITY.md §3): /world/index.json once, then 64 m pieces by distance and view direction.
 *   const s = new CityStream(app, index); s.update(dt) every frame; await s.settle(ms) behind a splash or a veil; s.quarterWorld() → old quarter as one world
 * Two rings: `view` = ground, landmarks, plants, houses (what is seen); `solid` = collisions, things to use, small objects (what is touched).
 * One generator at a time, a few ms per frame; nearest first, the piece under the player before everything else.
 */
import { addPlots } from './builder/lots.js';
import { expand, expandSteps, unitAt } from './buildings/expand.js';
import { Blanks } from './blanks.js';
import { getCityPack, hasCityOsm, inLegacyExclude, polyInLegacyExclude } from './engine/city-pack.js';
import { assembleChunkPart, rehydrateBuilding, shouldKeepBuilding } from './engine/chunk-prepare.js';
import { ChunkWorkerClient } from './engine/chunk-worker.js';

export const TILE = 64;
/** Metres from the player to the edge of a piece; most = pieces with everything in them at once. */
const RING = { low: { solid: 44, view: 112, most: 9 }, medium: { solid: 84, view: 176, most: 20 }, high: { solid: 118, view: 224, most: 32 } };
const KEEP = 30, NET = 5;
const LISTS = ['buildings', 'props', 'interact', 'trees', 'bushes', 'beds', 'rocks', 'fences', 'gates', 'hills', 'supports', 'colliders', 'landmarks'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const chunkKey = (x, z) => `${Math.floor(x / TILE)}:${Math.floor(z / TILE)}`;

/** What the camera must not go through: the walls of the houses with a true outline, as thin houses. */
function wallsOf(list) {
  /** @type {any[]} */ const out = [];
  for (const r of list) r.poly.forEach((a, i) => {
    const b = r.poly[(i + 1) % r.poly.length], w = Math.hypot(b[0] - a[0], b[1] - a[1]); if (w < 2.5 || r.blind?.includes(i)) return; const ux = (b[0] - a[0]) / w, uz = (b[1] - a[1]) / w, h = 3 * r.floors + 0.5;
    out.push({ id: `${r.id}#${i}`, x: (a[0] + b[0]) / 2 + uz * 0.6, z: (a[1] + b[1]) / 2 - ux * 0.6, y: r.y, rotY: Math.atan2(-uz, ux), w, d: 1.2, levels: [{ level: 0, y: 0.2, h, outline: [] }], style: { roof: 'flat' } });
  });
  return out;
}

/** Paths that stop a few metres short of the next pavement are led up to it; otherwise the bare strip ends in the snow with a round rim. */
function mend(W) {
  const inside = (p, x, z) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > z) !== (p[j][1] > z) && x < (p[j][0] - p[i][0]) * (z - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; };
  const on = ([ax, az], [bx, bz], x, z) => { const l = (bx - ax) ** 2 + (bz - az) ** 2, t = l ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / l)) : 0; return [ax + (bx - ax) * t, az + (bz - az) * t]; };
  const areas = (W.plazas || []).filter((p) => p.poly), REACH = 12; let n = 0;
  const box = (P, r) => { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const [x, z] of P) { a = Math.min(a, x); b = Math.min(b, z); c = Math.max(c, x); d = Math.max(d, z); } return [a - r, b - r, c + r, d + r]; }, hit = (b, e) => e[0] > b[0] && e[0] < b[2] && e[1] > b[1] && e[1] < b[3];
  const ab = areas.map((p) => box(p.poly, REACH)), rb = (W.roads || []).map((o) => box(o.points, REACH + 1 + o.width / 2 + (o.sidewalk || 0)));
  for (const r of W.roads || []) if (r.kind === 'path' && !r.closed && r.points.length > 1) for (const end of [0, 1]) {
    const P = r.points, e = P[end ? P.length - 1 : 0]; let best = null, bd = REACH; if (areas.some((p, k) => hit(ab[k], e) && inside(p.poly, e[0], e[1])) || (W.quarter && inside(W.quarter, e[0], e[1]))) continue;
    const take = (q, d) => { if (d < bd) { bd = d; best = q; } };
    for (const [k, p] of areas.entries()) if (hit(ab[k], e)) for (let i = 0; i < p.poly.length; i++) { const q = on(p.poly[i], p.poly[(i + 1) % p.poly.length], ...e); take(q, Math.hypot(q[0] - e[0], q[1] - e[1])); }
    for (const [k, o] of W.roads.entries()) if (o !== r && hit(rb[k], e)) for (let i = 0; i + 1 < o.points.length; i++) { const q = on(o.points[i], o.points[i + 1], ...e); take(q, Math.hypot(q[0] - e[0], q[1] - e[1]) - o.width / 2 - (o.sidewalk || 0)); }
    if (best && bd > 0.2) { const l = Math.hypot(best[0] - e[0], best[1] - e[1]), q = [best[0] + (best[0] - e[0]) / l * 0.8, best[1] + (best[1] - e[1]) / l * 0.8]; if (end) P.push(q); else P.unshift(q); n++; }
  }
  return (W.mended = n);
}

/** @typedef {import('./types.js').WorldIndex} WorldIndex */
/** @typedef {import('./types.js').ChunkRecord} ChunkRecord */

export class CityStream {
  /**
   * @param {any} app - the core (mod, physics, inter, rig, me)
   * @param {WorldIndex} index - becomes app.world
   */
  constructor(app, index) {
    const pack = getCityPack();
    const useOsm = hasCityOsm(index, pack);
    if (useOsm && pack.osm) {
      const osm = pack.osm;
      const excl = new Set(pack.manifest?.world?.excludeDistrictIds || []);
      const W_MAP = { motorway: 10, trunk: 9, primary: 8, secondary: 6.5, tertiary: 5.2, residential: 4.2 };
      // Replace compressed procedural roads & zones with real OpenStreetMap roads, parks & water from active city-pack
      index.quarter = [];
      index.districts = (index.districts || []).filter((d) => !excl.has(d.id));
      index.roads = (osm.roads || []).map((r) => ({
        id: r.id,
        name: r.name || '',
        kind: 'road',
        cls: r.cls,
        surface: 'asphalt',
        width: W_MAP[r.cls] || 5,
        sidewalk: r.cls === 'primary' || r.cls === 'secondary' || r.cls === 'trunk' ? 1.4 : 0.8,
        points: r.pts,
        closed: false,
      }));
      index.zones = (osm.parks || []).map((p) => ({
        id: p.id,
        type: p.kind === 'forest' ? 'forest' : 'park',
        name: p.name || '',
        poly: p.poly,
      }));
      if (index.water?.bodies) {
        const baseWater = index.water.bodies.filter((b) => !polyInLegacyExclude(pack, b.poly));
        const osmWater = (osm.waterPolys || []).map((w) => ({ id: w.id, kind: 'water', name: w.name || '', poly: w.poly }));
        index.water = { ...index.water, bodies: [...baseWater, ...osmWater] };
      }
      index.plazas = (index.plazas || []).filter((q) => (q.poly ? !polyInLegacyExclude(pack, q.poly) : !inLegacyExclude(pack, q.x ?? 0, q.z ?? 0)));
    }
    this.app = app; this.index = index; this.v = index.rev ? `?v=${index.rev}` : ''; this.all = new Set(index.chunks);
    /** @type {Map<string, ChunkRecord>} */ this.chunks = new Map();
    /** @type {Set<ChunkRecord>} */ this.live = new Set();
    this.arch = new Map(); this.house = new Map(); this.known = new Map(); this.busy = 0; this.t = 0;
    /** @type {any} */ this.job = null;
    /** @type {ChunkRecord[]} */ this.want = [];
    /** @type {Map<string, Promise<any>>} */ this._archP = new Map();
    this.settling = false;
    /** @type {string[]} */ this.slow = [];
    /** @type {{ id: string, c: ChunkRecord, b: any } | null} */ this.inner = null;
    /** @type {Set<string> | null} */ this.pinned = null;
    /** @type {number[] | null} */ this.box = null;
    this.stat = { in: 0, out: 0, ms: 0, worst: 0, name: '', steps: 0, workerHits: 0, fallbackHits: 0 }; this.hillN = new Map();
    this.worker = new ChunkWorkerClient();
    /** @type {boolean} */ this._workerWarned = false;
    // Modules made for one world find empty lists here; the pieces fill the ones that are asked live.
    for (const k of LISTS) index[k] = []; this.archO = {}; mend(index);
    this.templates = this._json('templates.json').then((t) => { this.tpl = t; });
    this.blanks = new Blanks(app.scene, (index.far || []).filter((r) => /^(lm|shed)_/.test(r[9])));
  }
  async _json(name) { for (let i = 0; ; i++) { try { const r = await fetch(`/world/${name}${this.v}`); if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`); return await r.json(); } catch (e) { if (i > 5) throw e; await sleep(400 * 2 ** i); } } }

  // ---- data
  chunk(key) {
    let c = this.chunks.get(key); if (c || !this.all.has(key)) return c || null;
    const [ix, iz] = key.split(':').map(Number); c = { key, ix, iz, raw: null, part: null, view: 0, solid: 0, dv: 1e9, ds: 1e9, want: false, wantS: false }; this.chunks.set(key, c); return c;
  }
  _chunkFilter() {
    const pack = getCityPack();
    const useOsm = hasCityOsm(this.index, pack);
    return {
      useOsm,
      hideFences: useOsm && Boolean(pack.manifest?.world?.hideLegacyFences),
      legacyExcludeBox: pack.manifest?.world?.legacyExcludeBox || null,
      homeId: this.app.home?.buildingId || null,
    };
  }
  /** Raw record of a piece together with the models its houses are copies of. */
  fetch(c) {
    return (c.get ||= (async () => {
      this.busy++;
      try {
        if (this.worker?.available) {
          try {
            const res = await this.worker.prepare({
              key: c.key,
              ix: c.ix,
              iz: c.iz,
              rev: this.index.rev || '',
              filter: this._chunkFilter(),
              skipIds: [...this.house.keys()],
            });
            if (res.templates && !this.tpl) this.tpl = res.templates;
            for (const [k, val] of Object.entries(res.newArch || {})) {
              if (!this.arch.has(k)) this.arch.set(k, val);
              this.archO[k] = val;
            }
            const parts = { templates: this.tpl, arch: this.arch };
            const compactsMap = new Map(res.compacts || []);
            const expandedById = new Map();
            for (const h of res.part?.buildings || []) {
              rehydrateBuilding(h, compactsMap.get(h.id), parts);
              expandedById.set(h.id, h);
              if (!this.house.has(h.id)) {
                this.house.set(h.id, h);
                this.brief(h);
              }
            }
            const keptIds = res.keptIds || [];
            /** @type {any[]} */ const orderedBuildings = [];
            let allFound = true;
            for (const bid of keptIds) {
              const b = this.house.get(bid) || expandedById.get(bid);
              if (!b) { allFound = false; break; }
              orderedBuildings.push(b);
            }
            c.raw = res.raw;
            if (allFound && res.part && res.big) {
              res.part.buildings = orderedBuildings;
              res.part.relief = this.index.relief;
              c.part = res.part;
              c.big = res.big;
            }
            this.stat.workerHits++;
            this.t = 0;
            return;
          } catch (we) {
            if (!this._workerWarned && this.worker?.available) {
              this._workerWarned = true;
              console.warn('[stream] chunk worker fallback:', we instanceof Error ? we.message : we);
            }
          }
        }
        const raw = await this._json(`c_${c.ix}_${c.iz}.json`); await addPlots(raw, this.arch); const need = new Set((raw.buildings || []).map((b) => b.arch).filter((a) => a && a !== 'block'));
        await Promise.all([this.templates, ...[...need].map((a) => this._arch(a))]);
        c.raw = raw; this.stat.fallbackHits++; this.t = 0;
      } catch (e) { console.error('[stream]', c.key, e.message); c.get = null; c.pause = performance.now() + 5000; } finally { this.busy--; }
    })());
  }
  _arch(a) { if (this.arch.has(a)) return null; const L = (this._archP ||= new Map()); if (!L.has(a)) L.set(a, this._json(`arch/${a}.json`).then((r) => { this.arch.set(a, r); this.archO[a] = r; }).finally(() => L.delete(a))); return L.get(a); }
  /** Step by step: the houses of a piece as ordinary records. */
  *prepare(c) {
    if (c.part) return;
    const filter = this._chunkFilter();
    const { raw } = c, list = [];
    /** @type {Set<string>} */ const removedIds = new Set();
    for (const b of raw.buildings || []) {
      if (!shouldKeepBuilding(b, filter)) {
        removedIds.add(b.id);
        continue;
      }
      let h = this.house.get(b.id); if (!h) { h = yield* expandSteps(b, { templates: this.tpl, arch: this.arch }); this.house.set(b.id, h); this.brief(h); yield; } list.push(h);
    }
    const built = assembleChunkPart(c.key, raw, list, removedIds, filter, this.index.relief);
    c.part = built.part;
    c.big = built.big;
  }
  brief(b) { if (b.access !== 'flats' && !this.known.has(b.id)) { this.known.set(b.id, { id: b.id, name: b.name, address: b.address, number: b.number, kind: b.kind, access: b.access, x: b.x, z: b.z, comfort: b.comfort, playerHome: Boolean(b.playerHome) }); this.newNames = true; } }

  // ---- what should be here
  dist(c, x, z) { const x0 = c.ix * TILE, z0 = c.iz * TILE; return Math.hypot(Math.max(x0 - x, 0, x - x0 - TILE), Math.max(z0 - z, 0, z - z0 - TILE)); }
  plan() {
    const { app } = this, R = RING[app.ctx?.quality] || RING.medium, me = app.transport?.ahead() || app.me, f = app.rig.mode === 'follow' && !app.arrival ? me : app.rig.focus, yaw = app.rig.yaw, vx = -Math.sin(yaw), vz = -Math.cos(yaw);
    const n = Math.ceil(R.view / TILE) + 1, want = [], near = [];
    for (const c of this.chunks.values()) { c.want = c.wantS = false; }
    // what lies behind the camera counts as farther
    const rate = (c, x, z) => { const d = this.dist(c, x, z); if (d < 30) return d; const cx = (c.ix + 0.5) * TILE - x, cz = (c.iz + 0.5) * TILE - z, l = Math.hypot(cx, cz) || 1; return d * (1.25 - 0.25 * (cx * vx + cz * vz) / l); };
    const round = (x, z, m, fn) => { const X = Math.floor(x / TILE), Z = Math.floor(z / TILE); for (let i = X - m; i <= X + m; i++) for (let j = Z - m; j <= Z + m; j++) { const c = this.chunk(`${i}:${j}`); if (c) fn(c); } };
    round(f.x, f.z, n, (c) => { c.dv = rate(c, f.x, f.z); if (c.dv < R.view + (c.view ? KEEP : 0)) { c.want = true; want.push(c); } });
    round(me.x, me.z, 3, (c) => { c.ds = rate(c, me.x, me.z) - (c.solid ? KEEP / 2 : 0); if (c.ds < R.solid) near.push(c); });
    near.sort((a, b) => a.ds - b.ds); if (near.length > R.most) near.length = R.most;
    for (const c of near) { c.wantS = true; if (!c.want) { c.dv = c.ds + 1; c.want = true; want.push(c); } }
    want.sort((a, b) => a.dv - b.dv); this.want = want;
    const now = performance.now(); for (const c of want) if (!c.raw && !c.get && !(c.pause > now) && this.busy < NET) this.fetch(c);
  }
  /** The next piece of work or null. What the player will touch first, then the view, and between them the taking away. */
  next() {
    /** @type {ChunkRecord | null} */ let best = null;
    let bd = 1e9, kind = '';
    for (const c of this.want) {
      if (!c.raw) continue;
      if (c.wantS && !c.solid && c.ds - 60 < bd) { best = c; bd = c.ds - 60; kind = 'solid'; }
      if (!c.view && c.dv < bd) { best = c; bd = c.dv; kind = 'view'; }
    }
    if (!this.settling) { const s = this._storey(); if (s) return s; }
    if (bd > 40) for (const c of this.live) { if (c.solid === 2 && !c.wantS) return { c, name: 'solid out', it: this.solidOut(c) }; if (c.view === 2 && !c.want) return { c, name: 'view out', it: this.viewOut(c) }; }
    if (!best) return null; this.live.add(best); return { c: best, name: kind, it: kind === 'solid' ? this.solidIn(best) : this.viewIn(best) };
  }

  /** Once, when the modules exist: the parts of compact houses and the far view of the whole city. */
  introduce() {
    if (this.index.credit) {
      this._json('real_far.json')
        .then((rows) => this.app._safe('buildings', (m) => m.setRealFar?.(rows)) || rows)
        .then((rows) => { const M = this.app.ui?.mapUI; this.index.realRows = rows; if (M?.P) { M.P.w.realRows = rows; M.setHome(); } })
        .catch((e) => console.error('[stream] real_far', e.message));
    }
    const pack = getCityPack();
    const hideFar = hasCityOsm(this.index, pack) && Boolean(pack.manifest?.world?.hideLegacyFarHouses);
    this.app._safe('buildings', (m) => {
      m.setParts?.({ templates: this.tpl, arch: this.archO });
      if (this.index.blocks?.[0]?.x !== undefined) m.setFar?.(hideFar ? [] : (this.index.blocks || []));
      m.setFarHouses?.(hideFar ? [] : (this.index.far || []).filter((r) => !/^(b_|lm_)/.test(r[9])));
    });
  }

  /** What the painted map needs: all houses and landmarks of the city, loaded or not. */
  map() {
    const W = this.index, pack = getCityPack(), useOsm = hasCityOsm(W, pack);
    const homeId = this.app.home?.buildingId || '';
    const poi = new Map((W.pois || []).map((p) => [p.id, p.name])), at = new Map((W.blocks || []).map((b) => [b.id, b.address])), hex = (n) => `#${n.toString(16).padStart(6, '0')}`;
    const buildings = (W.far || []).filter(([x, z, , , , , , , , id]) => !useOsm || /^(lm|shed|pub)_/.test(id) || id === homeId || (/^b_/.test(id) && !inLegacyExclude(pack, x, z))).map(([x, z, rotY, w, d, , , wall, roof, id]) => { const lm = /^(lm|shed)_/.test(id), pub = id.startsWith('pub_'), address = at.get(id) || this.known.get(id)?.address || ''; return { id, x, z, rotY, w, d, kind: lm ? 'landmark' : pub ? 'shop' : 'house', name: lm ? poi.get(`poi_${id}`) || poi.get(`poi_${id.slice(3)}`) || 'Памятное место' : this.known.get(id)?.name || address || 'Дом', address, style: { roofColor: hex(roof), wallColor: hex(wall), roofRidge: 'x' } }; });
    const near = (c) => c.view === 2 && c.part && this.dist(c, this.app.me.x, this.app.me.z) < 80;
    return { ...W, buildings, trees: [], fences: [], beds: [], hills: [], parts: () => [...this.live].filter(near).map((c) => c.part), feast: () => { const h = this.app.holiday; return h?.active && h.tree ? { tree: h.tree, plan: this.app.mod.holiday?.main?.plan } : null; }, version: () => { let n = this.app.holiday?.active ? (this.app.mod.holiday?.main?.plan ? 2 : 1) : 0; for (const c of this.live) if (near(c)) n = (n * 31 + c.ix * 997 + c.iz) | 0; return n; } };
  }

  // ---- in and out
  *viewIn(c) {
    c.view = 1; yield* this.prepare(c); yield; const { app } = this, P = c.part, W = this.index, N = app.mod.nature;
    for (const h of P.hills) { const k = `${h.x}:${h.z}:${h.r}`, n = this.hillN.get(k) || 0; if (!n) W.hills.push(h); this.hillN.set(k, n + 1); }
    for (const k of ['terrain', 'landmarks']) app._safe(k, (m) => m.addChunk?.(c.key, P));
    if (c.big.colliders.length) { const ph = app.physics; if (ph.addAreaSteps) yield* ph.addAreaSteps(c.big); else ph.addArea?.(c.big); } yield;
    if (P.buildings.length) {
      W.buildings.push(...P.buildings); app.rig.addHouses(P.buildings); this._foot(); yield;
      for (const b of P.buildings) { app._safe('buildings', (m) => m.addBuildings?.([b])); yield; }
    }
    if (P.real) { app.rig.addHouses((P.walls = wallsOf(P.real))); app._safe('buildings', (m) => m.addReal?.(c.key, P.real)); yield; }
    if (N?.addChunkSteps && !N.off) yield* N.addChunkSteps(c.key, P);
    c.view = 2; this.stat.in++;
  }
  *solidIn(c) {
    c.solid = 1; yield* this.prepare(c); yield; const { app } = this, P = c.part, W = this.index, ph = app.physics;
    if (ph.addAreaSteps) yield* ph.addAreaSteps(P); else ph.addArea?.(P); yield;
    yield* app.inter.addPart(c.key, P, P.buildings);
    W.props.push(...(P.props || [])); W.interact.push(...(P.interact || []));
    app._safe('props', (m) => m.addChunk(c.key, P)); yield;
    app._partIn(P); c.solid = 2;
  }
  *solidOut(c) {
    if (this.inner?.c === c) yield* this._closeStorey(); const { app } = this, P = c.part, W = this.index; c.solid = 1; app._partOut(P); app.inter.removePart(c.key); this.cut(W.props, P.props); this.cut(W.interact, P.interact); yield;
    app._safe('props', (m) => m.removeChunk(c.key)); yield; yield* this._drop(c.key); c.solid = 0;
  }
  *viewOut(c) {
    if (c.solid) yield* this.solidOut(c); const { app } = this, P = c.part, W = this.index; c.view = 1;
    if (P.buildings.length) { const ids = P.buildings.map((b) => b.id); app._safe('buildings', (m) => m.removeBuildings?.(ids)); app.rig.dropHouses(ids); this.cut(W.buildings, P.buildings); this._foot(); yield; }
    if (P.real) { app.rig.dropHouses(P.walls.map((w) => w.id)); app._safe('buildings', (m) => m.removeReal?.(c.key)); }
    app._safe('nature', (m) => m.removeChunk?.(c.key)); yield; for (const k of ['landmarks', 'terrain']) app._safe(k, (m) => m.removeChunk?.(c.key));
    if (c.big.colliders.length) yield* this._drop(c.big.id);
    for (const h of P.hills) { const k = `${h.x}:${h.z}:${h.r}`, n = this.hillN.get(k) - 1; this.hillN.set(k, n); if (!n) { const i = W.hills.findIndex((q) => q.x === h.x && q.z === h.z && q.r === h.r); if (i >= 0) W.hills.splice(i, 1); } }
    c.view = 0; this.live.delete(c); this.stat.out++;
    if (!this.pinned?.has(c.key)) { for (const b of P.buildings) this.house.delete(b.id); c.raw = c.part = c.big = c.get = null; }
  }
  *_drop(id) { const ph = this.app.physics; if (ph.dropAreaSteps) yield* ph.dropAreaSteps(id); else ph.dropArea?.(id); }
  cut(list, gone) { if (!gone?.length) return; const s = new Set(gone); let n = 0; for (const o of list) if (!s.has(o)) list[n++] = o; list.length = n; }
  _foot() { this.app._safe('env', (m) => m.lights?.footprints?.(this.index.buildings)); }

  // ---- storeys of the apartment blocks: one opened section of one storey, where the player stands or is about to go in
  _storey() {
    if (this.want.some((c) => c.wantS && c.solid !== 2 && c.ds < 20)) return null; const { me } = this.app;
    /** @type {{ b: any, c: ChunkRecord, d: number } | null} */ let best = null;
    let bd = 9;
    for (const c of this.live) if (c.solid === 2) for (const b of c.part.buildings) if (b.arch === 'block' || b.compact?.arch === 'block') {
      const co = Math.cos(b.rotY || 0), si = Math.sin(b.rotY || 0), dx = me.x - b.x, dz = me.z - b.z, lx = dx * co - dz * si, lz = dx * si + dz * co, d = Math.hypot(Math.max(Math.abs(lx) - b.w / 2, 0), Math.max(Math.abs(lz) - (b.d || 12) / 2, 0));
      if (d < bd) { bd = d; best = { b, c, d }; }
    }
    const cur = this.inner; if (!best) return cur ? { c: cur.c, name: 'storey out', it: this._closeStorey() } : null;
    const { b, c, d } = best, by = b.y || 0, H = b.levels[1] ? b.levels[1].y - b.levels[0].y : 3, f = d > 0.3 ? 0 : me.building === b.id ? me.level : Math.max(0, Math.min(b.floors - 1, Math.floor((me.y + 0.35 - by - 0.2) / H))), e = unitAt(b, me.x, me.z), id = `${b.id}@${f}.${e}`;
    return cur?.id === id ? null : { c, name: 'storey', it: this._openStorey(id, b, c, f, e) };
  }
  *_openStorey(id, b, c, storey, entrance) {
    const { app } = this, s = expand(b, { templates: this.tpl, arch: this.arch }, { storey, entrance }), own = {}; yield;
    for (const k of ['colliders', 'supports', 'doors', 'interact', 'lights']) { const has = new Set((b[k] || []).map((o) => o.id)); own[k] = s[k].filter((o) => !has.has(o.id)); } yield;
    const old = this.inner; this.inner = { id, c, b }; const ph = app.physics;
    const area = { id, building: b.id, colliders: own.colliders, supports: own.supports, doors: own.doors, stairs: s.stairs, levels: s.levels };
    if (ph.addAreaSteps) yield* ph.addAreaSteps(area); else ph.addArea?.(area); yield;
    if (old) yield* this._closeStorey(old); const rec = { ...s, ...own, levels: s.levels.filter((l) => l.level === storey) };
    yield* app.inter.addPart(id, {}, [rec], true); app._storeyIn?.(rec);
  }
  *_closeStorey(o = this.inner) {
    if (!o) return; if (this.inner === o) this.inner = null; const { app } = this, ph = app.physics; app.inter.removePart(o.id); yield; if (ph.dropAreaSteps) yield* ph.dropAreaSteps(o.id); else ph.dropArea?.(o.id);
  }

  // ---- work
  update(dt) {
    const { app } = this, me = app.me;
    if ((this.t -= dt) <= 0) { this.t = 0.2; this.plan(); }
    if (!this.job && !(this.job = this.next())) return;
    const ms = app.perf.slice('stream', 3, !this.ground(me.x, me.z) || this.want.some((c) => c.wantS && c.solid !== 2 && c.ds < 16)); if (ms > 0) { const t = performance.now(); this.work(ms); app.perf.done('stream', performance.now() - t); }
  }
  work(ms) {
    const t0 = performance.now(); let t = t0;
    while (t - t0 < ms) {
      if (!this.job && !(this.job = this.next())) break; const j = this.job; let r;
      try { r = j.it.next(); } catch (e) { this.app._complain(`stream ${j.name} ${j.c.key}`, e); r = { done: true }; if (j.c.view === 1) j.c.view = 2; if (j.c.solid === 1) j.c.solid = 2; }
      if (r.done) this.job = null; const n = performance.now(), d = n - t; t = n; this.stat.steps++; if (d > this.stat.worst) { this.stat.worst = d; this.stat.name = `${j.name} ${j.c.key}`; } if (d > 5) { const k = `${j.name} ${j.c.key}`; (this.slow ||= []).push(`${k} ${d.toFixed(1)}`); if (this.slow.length > 30) this.slow.shift(); }
    }
    this.stat.ms += t - t0;
  }
  /** Is there ground to walk on at this place? */
  ground(x, z) { const k = chunkKey(x, z); return !this.all.has(k) || (this.chunks.get(k)?.solid === 2 && !this._hang(x, z)); }
  /** Up in an apartment block whose storey is not opened yet: there is no floor under the feet for a moment. */
  _hang(x, z) { const { me, physics } = this.app; if (x !== me.x || z !== me.z || me.y < 1) return false; const g = physics.ground(x, z, me.y + 0.3); return (g === null || me.y - g > 1.6) && this._storey()?.name === 'storey'; }
  /** Everything a person standing here would miss is there. */
  ready(x, z, far = 40) {
    for (const c of this.want) { const d = this.dist(c, x, z); if (d < 26 && c.wantS && c.solid !== 2) return false; if (d < far && (c.view !== 2 || this.app.mod.terrain?.chunkReady?.(c.key) === false)) return false; }
    return Boolean(this.want.length) && this.ground(x, z);
  }
  /**
   * Behind the splash or a veil: work without regard for the frame time until the surroundings stand.
   * @param {number} [ms]
   * @param {number} [far]
   * @param {(() => void) | null} [step]
   */
  async settle(ms = 8000, far = 40, step = null) {
    const end = performance.now() + ms, { me, perf } = this.app, n = (perf.veil = (perf.veil || 0) + 1); // the last one to start ends it
    try { while (performance.now() < end) { this.plan(); this.work(25); step?.(); if (this.ready(me.x, me.z, far)) return true; await sleep(this.job ? 0 : 20); } } finally { if (perf.veil === n) perf.veil = 0; }
    return false;
  }

  /** The old quarter as one ordinary world, for the modules that decorate or populate only it. */
  async quarterWorld() {
    const W = this.index, Q = W?.quarter;
    if (!Array.isArray(Q) || Q.length < 3) {
      return { ...W, edge: [], zones: [], roads: [], plazas: [], pois: [], bridges: [], piers: [], forbid: [], buildings: [], props: [], trees: [], bushes: [], flowers: [], grasses: [], lamps: [], hills: [] };
    }
    const xs = Q.map((p) => p[0]), zs = Q.map((p) => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs), list = [];
    this.box = [x0, z0, x1, z1];
    for (let i = Math.floor(x0 / TILE); i <= Math.floor(x1 / TILE); i++) for (let j = Math.floor(z0 / TILE); j <= Math.floor(z1 / TILE); j++) { const c = this.chunk(`${i}:${j}`); if (c) list.push(c); }
    this.pinned = new Set(list.map((c) => c.key)); await Promise.all(list.map((c) => this.fetch(c)));
    const inside = (o) => { const x = o.x ?? o.ax, z = o.z ?? o.az; return x > x0 && x < x1 && z > z0 && z < z1; }, near = (p) => p.some(([x, z]) => x > x0 && x < x1 && z > z0 && z < z1);
    const out = { ...W, edge: Q, zones: W.zones.filter((z) => near(z.poly)), roads: W.roads.filter((r) => near(r.points)), plazas: W.plazas.filter((p) => (p.poly ? near(p.poly) : inside(p))), pois: W.pois.filter(inside), bridges: W.bridges.filter(inside), piers: (W.piers || []).filter(inside), forbid: W.forbid.filter((f) => (f.poly ? near(f.poly) : inside(f))) };
    for (const k of LISTS) out[k] = [];
    for (const c of list) {
      if (!c.raw) continue;
      const it = c.part ? null : this.prepare(c); if (it) for (let t = performance.now(); !it.next().done;) if (performance.now() - t > 8) { await sleep(0); t = performance.now(); }
      for (const k of LISTS) if (k !== 'hills') out[k].push(...(c.part[k] || []).filter(inside));
      out.forbid.push(...(c.part.forbid || []).filter((f) => f.poly || inside(f))); for (const h of c.part.hills) if (!out.hills.some((q) => q.x === h.x && q.z === h.z)) out.hills.push(h);
    }
    return out;
  }
  dispose() { this.worker?.dispose(); }
  stats() { const n = (f) => [...this.live].filter(f).length; return { view: n((c) => c.view === 2), solid: n((c) => c.solid === 2), wanted: this.want.length, loading: this.busy, ...this.stat, ms: Math.round(this.stat.ms), worst: +this.stat.worst.toFixed(1), slow: this.slow }; }
}
