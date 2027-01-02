/**
 * Props: everything in world.props, all fences except hedges, garden gates, plus parked and moving vehicles (`this.vehicles`).
 *   setState(id, {broken, occupied:n|slots:[i], on, watered, growth, label, hidden})   · setHome({buildingId, owners:{b:[names]}})
 *   setBuildingPresent(buildingId, bool) → yard things tagged with that building appear / vanish (initial 'plot' = absent)
 *   seatOffset(id, slot, rest{x,y,z}, out) → world shift + pitch/yaw of a moving seat (swing, carousel, seesaw…)
 *   lampPositions · stats()
 *   setSale(unitId, sign|null, buildingId) / setSales({unitId:sign}) → «Продаётся» sign at the gate, sign = {price, m2, kind, status}
 *   trace(kind, x, y, z, rot, id) → id | null / removeTrace(id): quest traces and lost things (no extra draw calls); kind = trace name, item id or icon, null = unknown
 *   addChunk(key, data) / removeChunk(key) → streaming; data = {props, fences, gates, buildings, hills?}; built a few ms per frame,
 *   states sent before the chunk arrives (or while it is away) are kept and applied. chunkReady(key) → bool
 *   world.transit (tram / trolley paths) → contact wires are strung here; lamp_street beside such a path becomes a mast that carries them
 * All geometry lives in three batches (static, moving, see-through); far chunks collapse into one merged mesh each,
 * re-merged in the background when something in them changes. On low quality the detailed models are never built.
 */
import * as THREE from 'three';
import { G, terrainHeight, clamp, damp, rng, tint } from '../lib/shared.js';
import { Library, KINDS } from './library.js';
import { BAY } from './fences.js';
import { Particles } from './fx.js';
import { Vehicles } from './vehicles.js';
import { signalPhase } from './kinds/city.js';
import { traceKind } from './kinds/traces.js';
import { rail } from '../transport/path.js';
export { buildPickup, PICKUP_KINDS, traceKind } from './pickup.js';
export { Vehicles, signalPhase };

const Q = { low: { l0: 0, l1: 17, far: 32, cull: 105, k: 0.4, dyn: 0.6 }, medium: { l0: 12, l1: 27, far: 44, cull: 150, k: 0.7, dyn: 0.85 }, high: { l0: 17, l1: 36, far: 54, cull: 175, k: 1, dyn: 1 } };
const CH = 28, CAND = 14;
const _a = new THREE.Matrix4(), _b = new THREE.Matrix4(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _c = new THREE.Color(), _n = new THREE.Vector3(), _cam = new THREE.Vector3();
const I4 = new THREE.Matrix4(), PARTS = (l) => [['solid', l.stat, 'sid'], ['clear', l.clear, 'cid']];
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h ^ (h >>> 13)) >>> 0; };
const SKIP = new Set(['variant', 'b', 'houseId', 'use', 'open', 'floor']); // placement data that does not change the shape
const STATEKEYS = ['broken', 'label', 'text'];

export class Props {
  constructor(ctx) {
    this.ctx = ctx; this.world = ctx.world || {}; this.presence = new Map(); this.places = new Map(); this.byBuilding = new Map(); this.dirty = new Set(); this.parts = new Map(); this.jobs = []; this.kept = new Map(); this.sale = new Map(); this.group = new THREE.Group(); this.group.name = 'props';
    { const lite = ctx.quality === 'low', big = Boolean(this.world.relief) || (this.world.props || []).length > 300, k = lite ? 0.62 : 1; this.lib = new Library({ gl: ctx.renderer?.getContext(), lite, atlas: lite ? 1024 : 2048, verts: Math.round((big ? 900000 : 60000) * k), index: Math.round((big ? 2100000 : 120000) * k), inst: big ? 2750 : 400 }); } this.group.add(this.lib.group); this.fx = new Particles(); this.group.add(this.fx.mesh);
    this.traces = new Map(); this.pegs = new Map(); this.items = []; this.byId = new Map(); this.fences = new Map(); this.active = []; this.queue = []; this.chunks = new Map(); this.lamps = [];
    this.t = 0; this.lodT = 0; this.seaT = 0; this.last = new THREE.Vector3(1e9, 0, 0); this.season = this._season(); this.q = Q[ctx.quality] || Q.high; this.fx.k = this.q.k;
    this.mailboxes = new Map(); this.tracks = this._tracks(this.world.transit);
    for (const _ of this._load('world', this.world)); while (this.dirty.size) this._rebake(1e9);
    this.vehicles = new Vehicles(ctx, this.lib);
    if (ctx.scene && !ctx.noAttach) ctx.scene.add(this.group);
    this.update(0); this._build(200); this.update(0); // models around the spawn are ready before the first frame
  }
  _season() { const a = [G.spring.value, G.summer.value, G.autumn.value, G.winter.value]; return a.indexOf(Math.max(...a)); }

  // ---- parts of the world
  /** Generator: create everything of one part; one step = one item. */
  *_load(key, W) {
    const P = { key, items: [], cells: new Map(), fences: [], bids: [], masts: [], W: W.hills ? W : { ...W, hills: this.world.hills } }; this.parts.set(key, P); this.part = P;
    for (const b of W.buildings || []) { P.bids.push(b.id); this.places.set(b.id, { b, part: P }); if (!this.presence.has(b.id)) this.presence.set(b.id, b.initial !== 'plot'); }
    for (const g of W.gates || []) if (g.houseId) { const q = this.places.get(g.houseId); if (q) q.gate = g; }
    for (const d of W.props || []) { this.part = P; const o = this._prop(d); if (!o) continue; yield* this._model(o); this.part = P; this._item(o); yield; }
    for (const f of [this._fences(P.W), this._gates(P.W), this._wires(P.W)]) for (;;) { this.part = P; if (f.next().done) break; yield; }
    this.part = P; for (const id of P.bids) if (this.sale.has(id)) this._saleSign(id); P.ready = true; this.last.x = 1e9;
  }
  addChunk(key, data) { if (this.parts.has(key) || this.jobs.some((j) => j.key === key)) this.removeChunk(key); this.jobs.push({ key, rect: data.rect, it: this._load(key, data) }); }
  /** Metres from the player to a piece (rect) or a group of items. */
  _away(x0, z0, x1, z1) { const f = this.ctx.focus || this.ctx.camera.position; return Math.hypot(Math.max(x0 - f.x, 0, f.x - x1), Math.max(z0 - f.z, 0, f.z - z1)); }
  /** What comes next: a piece that is complete is shown before the next one is begun, the nearest first. → metres to it */
  _pick() {
    if (this.bake && this.dirty.has(this.bake) && (this.bake.step || this.bake.merge)) return this.bakeD; this.bake = null; let bd = 1e9;
    for (const c of this.dirty) { if (!c.items.length || !(c.items[0].part.ready || !this.jobs.length)) continue; const d = this._away(c.x0, c.z0, c.x1, c.z1); if (d < bd) { bd = d; this.bake = c; } } this.bakeD = bd; if (this.bake) return bd;
    const J = this.jobs; if (!J.length) return 1e9; if (!J[0].on) { let k = 0; J.forEach((j, i) => { const d = j.rect ? this._away(...j.rect) : 50; if (d < bd) { bd = d; k = i; } }); J.unshift(...J.splice(k, 1)); J[0].on = true; J[0].d = bd; } return J[0].d;
  }
  chunkReady(key) { const P = this.parts.get(key); return !!P?.ready && ![...P.cells.values()].some((c) => !c.baked); }
  removeChunk(key) {
    this.jobs = this.jobs.filter((j) => j.key !== key); const P = this.parts.get(key); if (!P) return; const gone = new Set(P.items); for (const it of gone) this._kill(it);
    const keep = (a) => a.filter((i) => !gone.has(i)); this.items = keep(this.items); this.queue = keep(this.queue); this.active = keep(this.active);
    for (const c of P.cells.values()) { this.dirty.delete(c); this.chunks.delete(c.key); for (const [, b, id] of PARTS(this.lib)) if (c[id] >= 0) { b.remove(c[id]); b.drop(c['g' + id]); } }
    for (const id of P.fences) this.fences.delete(id); for (const id of P.bids) this.places.delete(id); this.parts.delete(key);
  }
  /** Free instances, lights and particles of an item. Models stay cached unless they carry a text of their own. */
  _kill(it) {
    const L = this.lib; it.dead = true; for (const l of it.lights) l.h?.remove?.(); it.lights = []; this.fx.set(it.id, null); L.stat.remove(it.sid); if (it.cid >= 0) L.clear.remove(it.cid);
    for (const m of it.mv) { L.dyn.remove(m.sid); if (m.cid >= 0) L.clear.remove(m.cid); }
    if (/"(label|text)"/.test(it.hk)) L.unhold(it.hk); else L.refs.set(it.hk, Math.max(0, L.refs.get(it.hk) - 1));
    if (this.byId.get(it.id) === it) { this.byId.delete(it.id); if (Object.keys(it.state).length) this.kept.set(it.id, it.state); } if (it.bid) { const l = this.byBuilding.get(it.bid); if (l) l.splice(l.indexOf(it), 1); if (this.mailboxes.get(it.bid) === it) this.mailboxes.delete(it.bid); }
  }

  // ---- contact line
  /** Tram and trolley paths without doubles (lines that share a street): [{ax,az,bx,bz,ux,uz,L,trolley}]. */
  _tracks(list) {
    const S = []; for (const t of (list || []).map((q) => (q.kind === 'tram' && q.path?.length > 2 ? { ...q, path: rail(q.path) } : q))) if (t.kind === 'tram' || t.kind === 'trolley') for (let i = 1; i < (t.path || []).length; i++) {
      const [ax, az] = t.path[i - 1], [bx, bz] = t.path[i], L = Math.hypot(bx - ax, bz - az), tr = t.kind === 'trolley'; if (L < 0.3) continue; const ux = (bx - ax) / L, uz = (bz - az) / L, mx = (ax + bx) / 2, mz = (az + bz) / 2;
      if (S.some((s) => s.trolley === tr && Math.abs(s.ux * ux + s.uz * uz) > 0.97 && Math.abs((mx - s.ax) * s.uz - (mz - s.az) * s.ux) < 0.7 && (mx - s.ax) * s.ux + (mz - s.az) * s.uz > -0.2 && (mx - s.ax) * s.ux + (mz - s.az) * s.uz < s.L + 0.2)) continue; S.push({ ax, az, bx, bz, ux, uz, L, trolley: tr });
    } return S;
  }
  /** Nearest track in front of a post that faces (s, c). */
  _track(x, z, r, sn, cs) { let best = null, bd = r; for (const s of this.tracks) { const u = clamp((x - s.ax) * s.ux + (z - s.az) * s.uz, 0, s.L), px = s.ax + s.ux * u, pz = s.az + s.uz * u, d = Math.hypot(px - x, pz - z), w = (px - x) * sn + (pz - z) * cs; if (d < bd && w > 0.8 && Math.abs((px - x) * cs - (pz - z) * sn) < 1.2) { bd = d; best = { x: px, z: pz, t: s, w }; } } return best; }
  /** Spans of wire inside this part (its rect), hung from the masts found beside the path. */
  *_wires(W) {
    const R = W.rect, box = R && (Array.isArray(R) ? R : [R.x0, R.z0, R.x1, R.z1]), T = (x, z) => terrainHeight(W, x, z); if (!box && W !== this.world && this.world.transit) return;
    for (const s of this.tracks) {
      let a = 0, b = s.L; if (box) for (const [p, u, lo, hi] of [[s.ax, s.ux, box[0], box[2]], [s.az, s.uz, box[1], box[3]]]) { if (Math.abs(u) < 1e-6) { if (p < lo || p >= hi) b = -1; } else { const q = (lo - p) / u, r = (hi - p) / u; a = Math.max(a, Math.min(q, r)); b = Math.min(b, Math.max(q, r)); } } if (b - a < 0.05) continue;
      const at = [a, b]; for (const [x, z] of this.part.masts) { const u = (x - s.ax) * s.ux + (z - s.az) * s.uz; if (u > a + 1.5 && u < b - 1.5 && Math.hypot(s.ax + s.ux * u - x, s.az + s.uz * u - z) < 0.8 && !at.some((q) => Math.abs(q - u) < 3)) at.push(u); } at.sort((p, q) => p - q);
      for (let i = 1; i < at.length; i++) { const n = Math.max(1, Math.ceil((at[i] - at[i - 1]) / 32)); for (let j = 0; j < n; j++) {
        const p = at[i - 1] + ((at[i] - at[i - 1]) * j) / n, q = at[i - 1] + ((at[i] - at[i - 1]) * (j + 1)) / n, l = q - p, x0 = s.ax + s.ux * p, z0 = s.az + s.uz * p, x1 = s.ax + s.ux * q, z1 = s.az + s.uz * q, y0 = T(x0, z0) + 5.78, y1 = T(x1, z1) + 5.78, m = new THREE.Matrix4().set(s.ux * l, 0, -s.uz, (x0 + x1) / 2, y1 - y0, 1, 0, (y0 + y1) / 2, s.uz * l, 0, s.ux, (z0 + z1) / 2, 0, 0, 0, 1);
        this._item({ id: `wire${x0.toFixed(1)},${z0.toFixed(1)},${s.trolley ? 1 : 0}`, internal: true, kind: s.trolley ? 'wire_trolley' : 'wire_tram', p: { v: 0, ...(l < 9 ? { s: 1 } : {}) }, m, x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: (z0 + z1) / 2, rotY: 0, dim: 5 }); yield;
      } }
    }
  }
  _cell(it) {
    const P = it.part, k = `${P.key}:${Math.floor(it.x / CH)},${Math.floor(it.z / CH)}`; let c = P.cells.get(k); if (!c) { c = { key: k, items: [], x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9, far: null, baked: false, step: 0, sid: -1, cid: -1, gsid: -1, gcid: -1 }; P.cells.set(k, c); this.chunks.set(k, c); }
    c.items.push(it); it.ch = c; c.x0 = Math.min(c.x0, it.x); c.x1 = Math.max(c.x1, it.x); c.z0 = Math.min(c.z0, it.z); c.z1 = Math.max(c.z1, it.z); this._touch(it);
  }
  _touch(it) { if (it.ch) { it.ch.step = 0; it.ch.merge = null; this.dirty.add(it.ch); } }

  // ---- creation
  /** The far model of an item that is about to be made, step by step: _item() itself cannot wait. */
  *_model(o) { const t = { state: this.kept.get(o.id) || {}, t0: (hash(o.id) % 1000) / 100, ...o }; t.win = this._cold(t, this._frost(t)); const pk = this._params(t); if (!this.lib.has(o.kind, pk, 2)) yield* this.lib.steps(o.kind, pk, 2, { bake: !!KINDS[o.kind].bake }); }
  _prop(d) {
    if (d.kind === 'sale_sign' && d.params?.b) { this.pegs.set(d.params.b, d); if (this.places.has(d.params.b)) return; } // drawn by _saleSign while the lot is for sale
    if (this.tracks.length && (d.kind === 'lamp_street' || d.kind === 'wire_pole')) { const s = Math.sin(d.rotY || 0), c = Math.cos(d.rotY || 0), n = this._track(d.x, d.z, 9, s, c); if (n) { const w = n.w; d = { ...d, kind: d.kind === 'wire_pole' ? d.kind : 'lamp_mast', params: { ...d.params, wire: Math.round(w * 10) / 10, ...(n.t.trolley ? { trolley: true } : {}) } }; this.part.masts.push([n.x, n.z]); } }
    if (d.kind === 'boat' || KINDS[d.kind]) {
      const D = KINDS[d.kind], pr = { ...(d.params || {}) }, h = hash(d.id || `${d.x},${d.z}`), v = pr.variant ?? h % D.variants, y = d.y ?? terrainHeight(this.part.W, d.x, d.z), s = d.scale || 1;
      let color = null; if (D.colors) { color = pr.color || D.colors[(h >>> 5) % D.colors.length]; delete pr.color; delete pr.color2; }
      const p = { v }; for (const k in pr) if (!SKIP.has(k)) p[k] = pr[k]; if (D.vehicle) p.parked = true; if (D.seasonal) p.snow = G.snow.value > 0.3;
      const m = new THREE.Matrix4().makeRotationY(d.rotY || 0).setPosition(d.x, y, d.z); if (s !== 1) m.scale(_v.set(s, s, s));
      const c = this.ctx.catalog?.props?.[d.kind];
      return ({ id: d.id, kind: d.kind, p, m, x: d.x, y, z: d.z, rotY: d.rotY || 0, color, dim: c ? Math.max(c.w, c.h, c.d) * s : 1.5, bid: pr.b || d.b || d.houseId || pr.houseId });
    }
    console.warn('props: unknown kind', d.kind);
  }
  _item(o) {
    const D = KINDS[o.kind], it = { state: {}, lod: -1, sid: -1, cid: -1, mv: [], lights: [], t0: (hash(o.id) % 1000) / 100, bake: !!D.bake, part: this.part, ...o };
    it.f = clamp(Math.sqrt(it.dim / 1.3), 0.72, 2.4) * (it.kind === 'crop_row' ? 0.5 : 1); it.win = this._cold(it, this._frost(it)); this.items.push(it); it.part.items.push(it);
    if (it.bid) { const l = this.byBuilding.get(it.bid); l ? l.push(it) : this.byBuilding.set(it.bid, [it]); it.absent = this.presence.get(it.bid) === false; }
    if (it.id && !it.internal) { this.byId.set(it.id, it); const st = this.kept.get(it.id); if (st) { it.state = st; this.kept.delete(it.id); } if (it.kind === 'mailbox' && it.bid) this.mailboxes.set(it.bid, it); }
    it.gone = !!(it.absent || it.state.hidden); it.hk = this.lib.hold(it.kind, (it.pk = this._params(it)));
    const e = this._geo(it, 2), L = this.lib;
    it.sid = L.stat.add(e.solid, it.m); if (it.color) { L.stat.setColorAt(it.sid, _c.set(it.color)); }
    if (e.clear >= 0) it.cid = L.clear.add(e.clear, it.m);
    it.mv = e.movers.map((m, i) => { const base = new THREE.Matrix4().multiplyMatrices(it.m, m.pivot), q = { ...m, i, base, A: new THREE.Matrix4(), W: base.clone(), amp: 0, ang: 0, spd: 0, sid: L.dyn.add(m.solid, base), cid: m.clear >= 0 ? L.clear.add(m.clear, base) : -1 }; L.dyn.setMatrixAt(q.sid, base); return q; });
    this._attach(it, e); this._cell(it); this._apply(it, it.part.ready && it.ch.far !== true ? 2 : 3); return it;
  }
  /** Snow depth at which this item changes to its winter look: spread over 0.03 … 0.11, so nothing blooms from 0.15 on. */
  _frost(it) { return 0.03 + 0.008 * it.t0; }
  _cold(it, f) { return G.snow.value > f || (KINDS[it.kind].freeze && G.winter.value > 0.6); }
  _params(it) {
    const p = { ...it.p }, s = it.state, D = KINDS[it.kind]; for (const k of STATEKEYS) if (s[k] !== undefined && (k !== 'broken' || D.broken)) p[k] = s[k]; if (p.broken === false) delete p.broken;
    for (const k of D.states || []) if (s[k] !== undefined) p[k] = s[k]; if (it.fl) delete p.broken;
    if ((D.states || []).includes('growth')) { const g = p.growth ?? [0.4, 0.85, 1, 0.06][this.season]; p.growth = Math.round((g > 1.5 ? g / 100 : g) * 5) / 5; }
    if (it.win && D.plants) { p.w = 1; if (s.growth === undefined) delete p.growth; } return p;
  }
  _geo(it, lod) { const e = this.lib.get(it.kind, it.pk || (it.pk = this._params(it)), lod, { bake: it.bake }); return e; }
  _attach(it, e) {
    for (const l of it.lights) l.h?.remove?.(); it.lights = []; const env = this.ctx.env, reg = env?.registerLight ? env : env?.lights?.registerLight ? env.lights : null;
    if (reg) e.lights.forEach((l, i) => { if (!l.intensity) return; const pos = l.pos.clone().applyMatrix4(it.m), ph = it.t0 + i; const on = l.always ? (l.flicker ? () => 0.86 + 0.14 * Math.sin(this.t * 11 + ph) * Math.sin(this.t * 7.3 + ph * 2) : () => 1) : () => (it.state.broken ? (it.fl ? G.lamps.value * 0.7 : 0) : it.state.on === false ? 0 : G.lamps.value), isOn = () => (it.gone ? 0 : on());
      const L = { pos, h: reg.registerLight({ pos, color: l.color, intensity: l.intensity * CAND, range: l.range, halo: l.halo === undefined || l.halo === 1 ? undefined : l.halo, isOn }) }; it.lights.push(L); });
    this.fx.set(it.id, it.gone ? null : e.emitters.map((q) => ({ ...q, pos: q.pos.clone().applyMatrix4(it.m) })));
  }
  /** Show the item at a LOD (3 = drawn by its merged chunk). A missing finer model is queued and the next coarser one is used meanwhile. */
  _apply(it, lod, force) {
    const L = this.lib, pk = it.pk || (it.pk = this._params(it)); if (lod === 0 && L.lite) lod = 1; it.want = lod;
    if (lod < 2) { const h1 = L.has(it.kind, pk, 1), h0 = lod > 0 || L.has(it.kind, pk, 0); if (!h1 || !h0) { if (!it.queued) { it.queued = true; this.queue.push(it); } lod = h1 ? 1 : 2; } }
    if (it.lod === lod && !force) return; it.lod = lod; const on = lod < 3 && !it.gone;
    const e = on ? this._geo(it, lod) : null, sh = lod === 0 ? this._geo(it, 1) : e; if (on && e.clear >= 0 && it.cid < 0) it.cid = L.clear.add(e.clear, it.m);
    L.stat.vis[it.sid] = on ? 1 : 0; if (it.cid >= 0) L.clear.vis[it.cid] = on ? 1 : 0;
    if (on) { L.stat.swap(it.sid, e.solid, sh.solid); L.stat.place(it.sid, it.m); L.stat.shadow[it.sid] = 1; if (it.cid >= 0) { L.clear.swap(it.cid, e.clear >= 0 ? e.clear : L.clear.EMPTY); L.clear.place(it.cid, it.m); } }
    for (const q of it.mv) { const m = e?.movers[q.i], show = !it.gone && (on || (q.range || 0) > 100); L.dyn.vis[q.sid] = show ? 1 : 0; if (q.cid >= 0) L.clear.vis[q.cid] = show ? 1 : 0; if (m) { L.dyn.swap(q.sid, m.solid, sh.movers[q.i].solid); if (q.cid >= 0) L.clear.swap(q.cid, m.clear); L.dyn.place(q.sid, q.W); if (q.cid >= 0) L.clear.place(q.cid, q.W); } }
  }
  /** Build queued models, nearest first, within a time budget. */
  _build(ms) {
    const t0 = performance.now(), Q = this.queue; while (Q.length || this.making) {
      if (this.making) { const { it, gen } = this.making; if (gen.next().done) { this.making = null; if (!it.dead && it.want < 3) this._apply(it, it.want, true); } if (performance.now() - t0 > ms) return; continue; } // _apply may queue it again for the finest model
      let b = 0, d = 1e18; for (let i = 0; i < Q.length; i++) { const e = (Q[i].x - _cam.x) ** 2 + (Q[i].z - _cam.z) ** 2; if (e < d) { d = e; b = i; } } const it = Q[b]; Q[b] = Q[Q.length - 1]; Q.pop(); it.queued = false;
      if (it.want < 2) { const pk = it.pk || (it.pk = this._params(it)); this.making = { it, gen: this.lib.steps(it.kind, pk, it.want === 0 && this.lib.has(it.kind, pk, 1) ? 0 : 1, { bake: it.bake }) }; }
    }
  }

  *_fences(W) {
    const F = (W.fences || []).filter((f) => f.kind !== 'hedge'); if (!F.length) return; const T = (x, z) => terrainHeight(W, x, z), key = (x, z) => `${Math.round(x * 5)},${Math.round(z * 5)}`;
    const gates = W.gates || [], nearGate = (x, z) => gates.some((g) => { const c = Math.cos(g.rotY), s = Math.sin(g.rotY), h = g.width / 2; return Math.hypot(x - g.x - c * h, z - g.z + s * h) < 0.4 || Math.hypot(x - g.x + c * h, z - g.z - s * h) < 0.4; });
    // connected runs share a colour
    const par = F.map((_, i) => i), find = (i) => (par[i] === i ? i : (par[i] = find(par[i]))), ends = new Map(); F.forEach((f, i) => { for (const k of [key(f.ax, f.az), key(f.bx, f.bz)]) { if (ends.has(k)) par[find(i)] = find(ends.get(k)); else ends.set(k, i); } });
    const posts = new Set(), mine = [];
    for (let i = 0; i < F.length; i++) {
      const f = F[i], kind = BAY[f.kind] ? f.kind : 'wood', h = f.h || 1, dx = f.bx - f.ax, dz = f.bz - f.az, L = Math.hypot(dx, dz); if (L < 0.12) continue; const n = Math.max(1, Math.round(L / BAY[kind])), ux = dx / L, uz = dz / L, R = rng(f.id), col = f.color ?? hash(F[find(i)].id) % (kind === 'picket' ? 4 : 3), bays = [];
      for (let j = 0; j < n; j++) { const a = (j / n) * L, b = ((j + 1) / n) * L, x0 = f.ax + ux * a, z0 = f.az + uz * a, x1 = f.ax + ux * b, z1 = f.az + uz * b, y0 = T(x0, z0), y1 = T(x1, z1), k = (b - a) / BAY[kind], s = (y1 - y0) / BAY[kind];
        const m = new THREE.Matrix4().set(ux * k, 0, -uz, (x0 + x1) / 2, s, 1, 0, (y0 + y1) / 2, uz * k, 0, ux, (z0 + z1) / 2, 0, 0, 0, 1); bays.push(this._item({ id: `${f.id}#${j}`, internal: true, kind: 'fence_' + kind, p: { v: R.int(0, 2), h: Math.round(h * 20) / 20, col }, m, x: (x0 + x1) / 2, y: y0, z: (z0 + z1) / 2, rotY: 0, dim: 1.3 })); }
      posts.add(key(f.ax, f.az)); const rec = { bays, f, kind, col, h, end: [f.bx, f.bz], T }; this.fences.set(f.id, rec); mine.push(rec); this.part.fences.push(f.id); const st = this.kept.get(f.id); if (st) this._fenceState(rec, st); yield;
    }
    for (const { f, kind, col, h } of mine) { // closing posts where no other run starts
      const pt = (x, z) => { const k = key(x, z); if (nearGate(x, z)) return; if (kind !== 'stone' && posts.has(k)) return; posts.add(k); const c = key(x, z) + kind; if (posts.has(c)) return; posts.add(c); this._item({ id: `${f.id}#p${x}`, internal: true, kind: 'fencepost_' + kind, p: { v: 0, h: Math.round(h * 20) / 20, col }, m: new THREE.Matrix4().makeRotationY(-Math.atan2(f.bz - f.az, f.bx - f.ax)).setPosition(x, T(x, z), z), x, y: T(x, z), z, rotY: 0, dim: 1.2 }); };
      pt(f.bx, f.bz); if (kind === 'stone') pt(f.ax, f.az); yield;
    }
  }
  *_gates(W) {
    for (const g of W.gates || []) {
      const c = Math.cos(g.rotY), s = Math.sin(g.rotY), hw = g.width / 2; let best = null, bd = 1.6;
      for (const f of W.fences || []) for (const e of [[f.ax, f.az], [f.bx, f.bz]]) for (const q of [-1, 1]) { const d = Math.hypot(e[0] - g.x - q * c * hw, e[1] - g.z + q * s * hw); if (d < bd) { bd = d; best = f; } }
      const F = best && this.fences.get(best.id), kind = F ? F.kind : 'wood', h = clamp(best?.h || 1, 0.8, 1.3);
      const it = this._item({ id: g.id, kind: 'gate_' + kind, p: { v: 0, w: Math.round(g.width * 20) / 20, h: Math.round(h * 20) / 20, col: F ? F.col : 0 }, m: new THREE.Matrix4().makeRotationY(g.rotY).setPosition(g.x, terrainHeight(W, g.x, g.z), g.z), x: g.x, y: 0, z: g.z, rotY: g.rotY, dim: g.width });
      it.gate = true; yield;
    }
  }

  // ---- far chunks
  _dropRaw() { for (const [k, e] of this.lib.map) if (e.raw) this.lib.map.delete(k); }
  /** Merged source model of an item (current state, a broken lamp dark). */
  _raw(it) { const fl = it.fl; it.fl = false; const pk = this._params(it); it.fl = fl; return this.lib.get(it.kind, pk, 3, { bake: it.bake }); }
  /** Re-merge changed chunks a few ms per frame: first the source models, then the merge itself. */
  _rebake(ms) {
    const t0 = performance.now(), c = this.bake && this.dirty.has(this.bake) ? this.bake : this.dirty.values().next().value; while (c.step < c.items.length) { const it = c.items[c.step++]; if (!it.gone) this._raw(it); if (performance.now() - t0 > ms) return; }
    c.merge ||= this._merge(c); while (!c.merge.next().done) if (performance.now() - t0 > ms) return;
  }
  *_merge(c) {
    const made = []; for (const [part, b, id] of PARTS(this.lib)) made.push([b, id, yield* this._bakeChunk(c.items, part)]); c.merge = null;
    this.dirty.delete(c); if (!c.baked) { c.baked = true; this.last.x = 1e9; }
    for (const [b, id, g] of made) { if (c[id] >= 0) { b.replace(c['g' + id], g); b.place(c[id], I4); } else if (g) { c['g' + id] = b.geom(g); c[id] = b.add(c['g' + id], I4); b.vis[c[id]] = 0; b.shadow[c[id]] = 0; this.last.x = 1e9; } }
    if (!this.dirty.size) this._dropRaw();
  }
  *_bakeChunk(items, part) {
    const src = []; let V = 0, N = 0; const put = (g, m, color) => { if (!g) return; src.push([g, m, color]); V += g.attributes.position.count; N += g.index.count; };
    for (const it of items) { if (it.gone) continue; const e = this._raw(it); put(e.raw[part], it.m, it.color); for (const m of e.movers) if ((m.range || 0) <= 100 && !m.own) put(m[part], new THREE.Matrix4().multiplyMatrices(it.m, m.pivot), it.color); }
    if (!V) return null; let load = 0; const P = new Float32Array(V * 3), O = new Float32Array(V * 3), U = new Float32Array(V * 2), C = new Float32Array(V * 3), M = new Uint8Array(V * 4), F = new Uint8Array(V * 4), X = new Uint32Array(N); let v = 0, n = 0; const nm = new THREE.Matrix3();
    for (const [g, m, color] of src) {
      if (load > 600) { load = 0; yield; if (color) _c.set(color); } load += g.attributes.position.count; const a = g.attributes, c = a.position.count, p = a.position.array, o = a.normal.array, cl = a.color.array, f = a.aFx.array; nm.getNormalMatrix(m); if (color) _c.set(color);
      for (let i = 0; i < c; i++) { _v.fromArray(p, i * 3).applyMatrix4(m).toArray(P, (v + i) * 3); _n.fromArray(o, i * 3).applyMatrix3(nm).normalize().toArray(O, (v + i) * 3); const q = (v + i) * 3, w = i * 3, t = color && f[i * 4] > 127; C[q] = cl[w] * (t ? _c.r : 1); C[q + 1] = cl[w + 1] * (t ? _c.g : 1); C[q + 2] = cl[w + 2] * (t ? _c.b : 1); }
      U.set(a.uv.array, v * 2); M.set(a.aMat.array, v * 4); F.set(f, v * 4); const x = g.index.array; for (let i = 0; i < x.length; i++) X[n + i] = x[i] + v; v += c; n += x.length;
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(O, 3)); g.setAttribute('uv', new THREE.BufferAttribute(U, 2)); g.setAttribute('color', new THREE.BufferAttribute(C, 3)); g.setAttribute('aMat', new THREE.BufferAttribute(M, 4, true)); g.setAttribute('aFx', new THREE.BufferAttribute(F, 4, true)); g.setIndex(new THREE.BufferAttribute(X, 1)); g.computeBoundingSphere(); return g;
  }
  _lod() {
    const L = this.lib, q = this.q, c = _cam; this.active.length = 0; for (const t of this.traces.values()) { t.near = Math.hypot(t.x - c.x, t.y - c.y, t.z - c.z) < 45; L.stat.vis[t.sid] = t.near ? 1 : 0; }
    for (const ch of this.chunks.values()) {
      const dx = Math.max(ch.x0 - c.x, 0, c.x - ch.x1), dz = Math.max(ch.z0 - c.z, 0, c.z - ch.z1), d = Math.hypot(dx, dz, Math.max(0, c.y - 3)), far = d > q.far * (ch.far ? 0.95 : 1.02), show = far && d < q.cull;
      if (ch.sid >= 0) L.stat.vis[ch.sid] = show ? 1 : 0; if (ch.cid >= 0) L.clear.vis[ch.cid] = show ? 1 : 0;
      if (far) { if (ch.far !== true) { ch.far = true; for (const it of ch.items) this._apply(it, 3); } for (const it of ch.items) if (it.mv.length) this._act(it, 1e3); continue; }
      ch.far = false;
      for (const it of ch.items) { const e = Math.hypot(it.x - c.x, it.y + it.dim * 0.35 - c.y, it.z - c.z) / it.f, k = it.lod === 0 ? 1.06 : it.lod === 1 ? 1 : 0.97; this._apply(it, e < q.l0 * k ? 0 : e < q.l1 * k ? 1 : 2); if (it.mv.length) this._act(it, e * it.f); }
    }
  }
  _act(it, d) { for (const m of it.mv) if (!m.still && d < Math.max(m.range || 50, d > 900 ? 1e4 * +((m.range || 0) > 100) : 0) * this.q.dyn) { this.active.push(it); return; } }

  // ---- state
  setState(id, st) {
    if (!st) return; const f = this.fences.get(id), it = this.byId.get(id); if (f || !it) this.kept.set(id, { ...this.kept.get(id), ...st }); if (f) return this._fenceState(f, st); if (!it) return; if (st.on === undefined && st.lit !== undefined) st = { ...st, on: st.lit }; if (st.repaired !== undefined && st.broken === undefined) st = { ...st, broken: !st.repaired };
    Object.assign(it.state, st); this._refresh(it);
  }
  _fenceState(f, st) { if (st.repaired !== undefined && st.broken === undefined) st = { broken: !st.repaired }; if (st.broken === undefined) return; const n = f.bays.length, m = n >> 1; f.bays.forEach((b, i) => { const br = !!st.broken && (i === m || (n > 5 && i === m - 1)); if (!!b.p.broken !== br) { b.p = { ...b.p }; br ? (b.p.broken = true) : delete b.p.broken; this._refresh(b); } }); }
  _refresh(it) {
    const old = it.hk, was = it.gone; it.pk = this._params(it); it.gone = !!(it.absent || it.state.hidden); const k = this.lib.key(it.kind, it.pk); if (k === old && it.gone === was) return; if (k !== old) it.hk = this.lib.hold(it.kind, it.pk);
    this._attach(it, this._geo(it, 2)); const l = it.lod < 0 ? 2 : it.lod; if (l < 2 && !it.gone) this._geo(it, 1); if (l === 0 && !it.gone) this._geo(it, 0); this._apply(it, l < 2 ? it.want : l, true); this._touch(it); if (k !== old) this.lib.unhold(old);
  }
  /** Everything tagged with a building (mailbox, number, gate, yard things) appears or vanishes with it. */
  setBuildingPresent(id, on) { on = !!on; if (this.presence.get(id) === on) return; this.presence.set(id, on); for (const it of this.byBuilding.get(id) || []) { it.absent = !on; this._refresh(it); } }

  // ---- quest traces
  /** Same id again moves or replaces the trace. y = floor or ground; on the ground the trace follows the slope. */
  trace(kind, x, y, z, rot = 0, id = `t${(this.traceN = (this.traceN || 0) + 1)}`) {
    const q = traceKind(kind), old = this.traces.get(id); if (!q) { if (old) this.removeTrace(id); return null; } const sig = `${q}|${x}|${y}|${z}|${rot}`; if (old?.sig === sig) return id; if (old) this.removeTrace(id);
    const T = (a, b) => terrainHeight(this.world, a, b), h = T(x, z), m = new THREE.Matrix4(), out = y === undefined || y === null || Math.abs(y - h) < 0.12; if (y === undefined || y === null) y = h;
    if (out) { _n.set((T(x - 0.4, z) - T(x + 0.4, z)) / 0.8, 1, (T(x, z - 0.4) - T(x, z + 0.4)) / 0.8).normalize(); m.makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(_v.set(0, 1, 0), _n)).multiply(_a.makeRotationY(rot)); } else m.makeRotationY(rot);
    m.setPosition(x, y + 0.004, z); const t = { id, sig, kind: 'trace_' + q, m, x, y, z, w: false, sid: -1, near: true }; this.traces.set(id, t); this._traceModel(t); return id;
  }
  _traceModel(t) {
    const L = this.lib, p = { v: 0 }; if (KINDS[t.kind].plants && G.snow.value > 0.06) p.w = 1; const k = L.hold(t.kind, p), e = L.get(t.kind, p, 0), was = t.hk; t.w = !!p.w; t.hk = k;
    if (t.sid < 0) t.sid = L.stat.add(e.solid, t.m); else L.stat.swap(t.sid, e.solid, e.solid); L.stat.place(t.sid, t.m); L.stat.vis[t.sid] = t.near ? 1 : 0; L.stat.shadow[t.sid] = 1; if (was) L.unhold(was);
  }
  removeTrace(id) { const t = this.traces.get(id); if (!t) return; this.traces.delete(id); this.lib.stat.remove(t.sid); this.lib.unhold(t.hk); }

  // ---- «Продаётся»
  setSales(all) { const now = new Set(Object.keys(all || {})); for (const m of this.sale.values()) for (const u of m.keys()) if (!now.has(u)) this.setSale(u, null); for (const u of now) this.setSale(u, all[u], all[u].building); }
  setSale(unit, sign, building) {
    let b = building; if (!b) { for (const [k, m] of this.sale) if (m.has(unit)) b = k; b ||= this.places.has(unit) ? unit : String(unit).split(/[/:#]/)[0]; }
    let m = this.sale.get(b); if (!m) { if (!sign) return; this.sale.set(b, (m = new Map())); } sign ? m.set(unit, sign) : m.delete(unit); if (!m.size) this.sale.delete(b); this._saleSign(b);
  }
  _saleSign(b) {
    const id = 'sale:' + b, m = this.sale.get(b), it = this.byId.get(id); if (!m) { if (it && !it.state.hidden) this.setState(id, { hidden: true }); return; }
    const q = this.places.get(b); if (!q) return; const L = [...m.values()].sort((x, y) => (x.price || 0) - (y.price || 0)), s = L[0], num = (n) => String(Math.round(n || 0)).replace(/\B(?=(\d{3})+$)/g, '\u00a0'), one = L.length === 1, held = L.every((x) => x.status === 'held');
    const head = held ? 'Оформляется' : one ? (s.kind === 'plot' ? 'Участок продаётся' : 'Продаётся') : `Квартиры: ${L.length}`, label = [head, `${one ? '' : 'от '}${num(s.price)} монет`, s.kind === 'plot' ? `${num(s.m2)} м²` : s.m2 ? `${one ? '' : 'от '}${num(s.m2)} м²` : ''].join('\n');
    if (it) return this.setState(id, { label, hidden: false }); const save = this.part; this.part = q.part; const peg = this.pegs.get(b), at = peg ? { x: peg.x, z: peg.z, r: peg.rotY || 0 } : this._salePlace(q); this._item({ id, kind: 'sale_sign', p: { v: 0, label }, m: new THREE.Matrix4().makeRotationY(at.r).setPosition(at.x, terrainHeight(q.part.W, at.x, at.z), at.z), x: at.x, y: terrainHeight(q.part.W, at.x, at.z), z: at.z, rotY: at.r, color: null, dim: 1.9 }); this.part = save; this.last.x = 1e9;
  }
  /** Free spot beside the gate (or the front door), on the street side, facing the street. */
  _salePlace({ b, gate }) {
    const d = !gate && (b.doors || []).find((x) => x.kind === 'entry'), c0 = Math.cos(b.rotY || 0), s0 = Math.sin(b.rotY || 0), fx = s0, fz = c0;
    const g = gate || (d && d.x !== undefined ? { x: b.x + d.x * c0 + d.z * s0, z: b.z - d.x * s0 + d.z * c0, width: d.w || 1.2 } : { x: b.x + fx * b.d / 2, z: b.z + fz * b.d / 2, width: 2 });
    let ox = g.x - b.x, oz = g.z - b.z; const r0 = gate ? gate.rotY : b.rotY || 0, nx = Math.sin(r0), nz = Math.cos(r0), sg = ox * nx + oz * nz < 0 ? -1 : 1; ox = nx * sg; oz = nz * sg; const tx = oz, tz = -ox; let best = null;
    for (const out of gate ? [0.42, 0.7] : [1.2, 1.7]) for (const k of [0.75, -0.75, 1.3, -1.3, 1.9, -1.9, 2.6, -2.6]) { const u = k + Math.sign(k) * g.width / 2, x = g.x + tx * u + ox * out, z = g.z + tz * u + oz * out; let near = 9; for (const i of this.items) if (!i.internal && !i.gate) { const e = Math.hypot(i.x - x, i.z - z) - Math.min(0.6, i.dim * 0.3); if (e < near) near = e; } const v = Math.min(near, 1.15) - Math.abs(k) * 0.05 - out * 0.1; if (!best || v > best.v) best = { v, x, z }; }
    return { x: best.x, z: best.z, r: Math.atan2(ox, oz) };
  }
  /** Names on mailboxes: home.owners = {buildingId:[names]}. */
  setHome(home) { for (const [b, names] of Object.entries(home?.owners || {})) { const it = this.mailboxes.get(b); if (it) this.setState(it.id, { label: names && names.length ? names.join(', ') : undefined }); } }
  setQuality(q) { this.lib.lite = q === 'low'; this.q = Q[q] || Q.high; this.fx.k = this.q.k; this.fx.dirty = true; this.last.x = 1e9; for (const c of this.chunks.values()) c.far = null; }
  get lampPositions() { return this.items.filter((i) => KINDS[i.kind].lamp).map((i) => i.lights[0]?.pos).filter(Boolean); }

  // ---- animation
  _anim(it, m, t, dt) {
    const w = G.wind.value, s = it.state, occ = (i) => (Array.isArray(s.slots) ? s.slots.includes(i) : (s.occupied | 0) > i) ? 1 : 0, A = m.A, ph = it.t0 + m.i * 2.1;
    switch (m.name) {
      case 'swing': m.amp = damp(m.amp, occ(m.slot) ? 0.52 : 0.02 + 0.07 * w, occ(m.slot) ? 0.7 : 0.35, dt); m.ang = m.amp * Math.sin(t * 2.35 + ph); A.makeRotationX(m.ang); break;
      case 'bench': m.amp = damp(m.amp, occ(0) || occ(1) ? 0.1 : 0.008 + 0.02 * w, 0.8, dt); m.ang = m.amp * Math.sin(t * 2.1 + ph); A.makeRotationX(m.ang); break;
      case 'horse': m.amp = damp(m.amp, occ(0) ? 0.2 : 0, 1.4, dt); m.ang = m.amp * Math.sin(t * 5.2); A.makeRotationX(m.ang); break;
      case 'seesaw': { const a = occ(0), b = occ(1), T = a && b ? 0.2 * Math.sin(t * 2.1) : a ? 0.2 : b ? -0.2 : 0.17; m.ang = damp(m.ang, T, 3, dt); A.makeRotationZ(m.ang); break; }
      case 'carousel': m.spd = damp(m.spd, occ(0) || occ(1) || occ(2) || occ(3) ? 1.15 : 0, 0.5, dt); m.ang = (m.ang + m.spd * dt) % (Math.PI * 2); A.makeRotationY(m.ang); break;
      case 'sails': m.spd = damp(m.spd, s.broken ? 0 : 0.14 + 0.95 * w, 0.3, dt); m.ang = (m.ang - m.spd * dt) % (Math.PI * 2); A.makeRotationZ(m.ang); break;
      case 'vane': case 'flag': { const d = G.windDir.value, dir = Math.atan2(d.x, d.y) + (m.name === 'vane' ? Math.PI : 0) - it.rotY + Math.sin(t * 0.9 + ph) * 0.12 + Math.sin(t * 2.3) * 0.05 * w; let q = (dir - m.ang) % (Math.PI * 2); if (q > Math.PI) q -= Math.PI * 2; if (q < -Math.PI) q += Math.PI * 2; m.ang += dt ? q * (1 - Math.exp(-1.5 * dt)) : q; A.makeRotationY(m.ang); break; }
      case 'hull': A.makeRotationFromEuler(_e.set(0.022 * Math.sin(t * 0.9 + ph), 0.03 * Math.sin(t * 0.23 + ph), 0.045 * (0.6 + w) * Math.sin(t * 1.25 + ph))); A.elements[13] = 0.03 * Math.sin(t * 1.05 + ph); break;
      case 'hen': { const c = (t * 0.45 + ph) % 6, pk = c < 2.2 ? Math.max(0, Math.sin(c * 8.5)) : 0; A.makeRotationFromEuler(_e.set(pk * 0.75, Math.sin(t * 0.17 + ph) * 1.6 + Math.sin(t * 0.61 + ph) * 0.4, 0, 'YXZ')); A.elements[12] = Math.sin(t * 0.13 + ph) * 0.1; A.elements[14] = Math.sin(t * 0.19 + ph * 2) * 0.08; if (pk) A.elements[13] = -0.01; break; }
      case 'sig': { const L = s.light || it.p.light || signalPhase(it.rotY), on = L === m.on || (L === 'redyellow' && m.on !== 'green') || (m.on === 'walk' && L === 'red') || (m.on === 'stand' && L !== 'red' && L !== 'off'); const q = on ? 1 : 0.001; A.makeScale(q, q, q); break; }
      case 'crane': m.ang = 0.75 * Math.sin(t * 0.05 + 1); A.makeRotationY(m.ang); break;
      case 'mixer': if (s.on !== false) m.ang = (m.ang + dt * 2.2) % (Math.PI * 2); _a.makeRotationX(0.85); _b.makeRotationY(m.ang); A.multiplyMatrices(_a, _b).multiply(_a.makeRotationX(-0.85)); break;
      case 'hour': case 'minute': { const h = this.ctx.env?.hour ?? 10.15; A.makeRotationZ(-m.sign * (m.name === 'hour' ? (h % 12) / 12 : h % 1) * Math.PI * 2); break; }
    }
  }
  seatOffset(id, slot, rest, out = {}) {
    out.dx = out.dy = out.dz = out.pitch = out.roll = out.yaw = 0; const it = this.byId.get(id); if (!it || !it.mv.length) return out; const m = it.mv.find((q) => q.slot === slot) || it.mv[0]; if (!/swing|bench|horse|seesaw|carousel|hull/.test(m.name)) return out;
    _v.set(rest.x, rest.y, rest.z).applyMatrix4(_a.copy(m.base).invert()).applyMatrix4(m.W); out.dx = _v.x - rest.x; out.dy = _v.y - rest.y; out.dz = _v.z - rest.z; if (m.name === 'carousel') out.yaw = m.ang; else if (m.name === 'seesaw') out.roll = m.ang; else out.pitch = m.ang; return out;
  }

  update(dt) {
    if (this.dead) return; dt = Math.min(dt, 0.1); this.t += dt; const L = this.lib, cam = this.ctx.camera; if (cam) cam.getWorldPosition(_cam); else if (this.ctx.focus) _cam.copy(this.ctx.focus);
    this.lodT -= dt; if (this.last.distanceToSquared(_cam) > 1 || this.lodT <= 0) { this.last.copy(_cam); this.lodT = 0.5; this._lod(); }
    const A = L.atlas; A.renderer ||= this.ctx.renderer; A.upload();
    if (this.queue.length || this.making || this.jobs.length || this.dirty.size) { const P = this.ctx.perf, busy = this.queue.length || this.making, d = busy ? 1e9 : this._pick(), ms = P ? P.slice('props', d < 45 ? 6 : 3) : 3; if (ms > 0) { const t = performance.now(); if (busy) this._build(ms); else if (this.jobs.length && !this.bake) this._work(ms); else this._rebake(ms); P?.done('props', performance.now() - t); } }
    for (const it of this.active) for (const m of it.mv) { if (m.still) continue; this._anim(it, m, this.t, dt); m.W.multiplyMatrices(m.base, m.A); L.dyn.place(m.sid, m.W); if (m.cid >= 0) L.clear.place(m.cid, m.W); }
    this.seaT -= dt; if (this.seaT <= 0) { this.seaT = 0.8; this._seasons(); }
    if (this.lib.lost) { this.lib.renew(); for (const c of this.chunks.values()) { c.step = 0; c.merge = null; this.dirty.add(c); } }
    const TP = this.ctx.perf, tm = this.turn?.length ? (TP ? TP.slice('props season', 3) : 3) : 0; if (tm > 0) { const t0 = performance.now(); do { const it = this.turn[this.turn.length - 1]; if (it.dead) { this.turn.pop(); continue; } const pk = this._params(it), l = [2, 1, 0].find((q) => q >= Math.min(it.lod < 0 ? 2 : it.lod, 2) && !this.lib.has(it.kind, pk, q)); if (l !== undefined && !it.gone) this.lib.get(it.kind, pk, l, { bake: it.bake }); else { this.turn.pop(); this._refresh(it); } } while (this.turn.length && performance.now() - t0 < tm); TP?.done('props season', performance.now() - t0); }
    this._flicker(); this.vehicles?.update(dt); this.fx.update();
  }
  /** Season and snow changes are queued and carried out a few ms per frame. */
  _seasons() {
    const s = this._season(), sn = G.snow.value, turn = this.turn || (this.turn = []), old = s !== this.season; this.season = s; for (const t of this.traces.values()) if (KINDS[t.kind].plants && t.w !== sn > (t.w ? 0.04 : 0.06)) this._traceModel(t);
    for (const it of this.items) { const D = KINDS[it.kind]; let ch = old && D.states?.includes('growth'); if (D.seasonal && (it.p.snow ? sn < 0.12 : sn > 0.3)) { it.p = { ...it.p, snow: !it.p.snow }; ch = true; } const f = this._frost(it), w = this._cold(it, it.win ? f - 0.02 : f); if (w !== it.win) { it.win = w; if (D.plants) ch = true; } if (ch) turn.push(it); }
  }
  _work(ms) { const t0 = performance.now(); while (this.jobs.length) { if (this.jobs[0].it.next().done) { this.jobs.shift(); return; } if (performance.now() - t0 > ms) return; } }
  /** Broken lamps stutter: a few short flashes every several seconds. */
  _flicker() { for (const it of this.items) { if (!it.state.broken || !KINDS[it.kind].lamp || (it.lod > 1 && !it.fl)) continue; const c = (this.t + it.t0) % 7, on = it.lod < 2 && G.lamps.value > 0.3 && c < 1.4 && Math.sin(c * 31) * Math.sin(c * 12.7) > 0.25; if (on !== !!it.fl) { it.fl = on; it.pk = null; this._apply(it, it.lod, true); } } }
  stats() { const r = { items: this.items.length, geoms: this.lib.built, buildMs: Math.round(this.lib.ms), chunks: this.chunks.size, verts: this.lib.stat.usedV + this.lib.dyn.usedV + this.lib.clear.usedV }; for (const [n, b] of [['stat', this.lib.stat], ['dyn', this.lib.dyn], ['clear', this.lib.clear]]) { let t = 0; for (let i = 0; i < b._multiDrawCount; i++) t += b._multiDrawCounts[i] / 3; r[n] = { sub: b._multiDrawCount, tris: t }; } r.gpuMB = +((this.lib.stat.bytes + this.lib.dyn.bytes + this.lib.clear.bytes) / 1048576).toFixed(1); return r; }
  dispose() { this.dead = true; for (const it of this.items) for (const l of it.lights) l.h?.remove?.(); this.vehicles?.dispose(); this.lib.dispose(); this.fx.dispose(); this.group.removeFromParent(); }
}
