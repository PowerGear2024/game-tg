/**
 * Props: everything in world.props, all fences except hedges, garden gates, plus parked and moving vehicles (`this.vehicles`).
 *   setState(id, {broken, occupied:n|slots:[i], on, watered, growth, label, hidden})   · setHome({buildingId, owners:{b:[names]}})
 *   setBuildingPresent(buildingId, bool) → yard things tagged with that building appear / vanish (initial 'plot' = absent)
 *   seatOffset(id, slot, rest{x,y,z}, out) → world shift + pitch/yaw of a moving seat (swing, carousel, seesaw…)
 *   lampPositions · stats()
 * All geometry lives in three batches (static, moving, see-through); far chunks collapse into one merged mesh each,
 * re-merged in the background when something in them changes. On low quality the detailed models are never built.
 */
import * as THREE from 'three';
import { G, terrainHeight, clamp, damp, rng, tint } from '../lib/shared.js';
import { Library, KINDS } from './library.js';
import { BAY } from './fences.js';
import { Particles } from './fx.js';
import { Vehicles } from './vehicles.js';
export { buildPickup, PICKUP_KINDS } from './pickups.js';
export { Vehicles };

const Q = { low: { l0: 0, l1: 17, far: 32, cull: 105, k: 0.4, dyn: 0.6 }, medium: { l0: 12, l1: 27, far: 44, cull: 150, k: 0.7, dyn: 0.85 }, high: { l0: 17, l1: 36, far: 54, cull: 175, k: 1, dyn: 1 } };
const CH = 28, CAND = 14;
const _a = new THREE.Matrix4(), _b = new THREE.Matrix4(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _c = new THREE.Color(), _n = new THREE.Vector3(), _cam = new THREE.Vector3();
const I4 = new THREE.Matrix4(), PARTS = (l) => [['solid', l.stat, 'sid'], ['clear', l.clear, 'cid']];
const UNIT = () => { const g = new THREE.BufferGeometry(); for (const [n, s, A] of [['position', 3, Float32Array], ['normal', 3, Float32Array], ['uv', 2, Float32Array], ['color', 3, Float32Array], ['aMat', 4, Uint8Array], ['aFx', 4, Uint8Array]]) g.setAttribute(n, new THREE.BufferAttribute(new A(3 * s), s)); g.setIndex([0, 1, 2]); g.computeBoundingSphere(); return g; };
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h ^ (h >>> 13)) >>> 0; };
const SKIP = new Set(['variant', 'b', 'houseId', 'use', 'open', 'floor']); // placement data that does not change the shape
const STATEKEYS = ['broken', 'label', 'text'];

export class Props {
  constructor(ctx) {
    this.ctx = ctx; this.world = ctx.world || {}; this.absent = new Set((this.world.buildings || []).filter((b) => b.initial === 'plot').map((b) => b.id)); this.byBuilding = new Map(); this.dirty = new Set(); this.group = new THREE.Group(); this.group.name = 'props';
    { const lite = ctx.quality === 'low', big = (this.world.props || []).length > 300, k = lite ? 0.62 : 1; this.lib = new Library({ gl: ctx.renderer?.getContext(), lite, atlas: lite ? 1024 : 2048, verts: (big ? 640000 : 90000) * k, index: (big ? 960000 : 140000) * k, inst: big ? 2700 : 400 }); } this.group.add(this.lib.group); this.fx = new Particles(); this.group.add(this.fx.mesh);
    this.items = []; this.byId = new Map(); this.fences = new Map(); this.active = []; this.queue = []; this.chunks = new Map(); this.lamps = [];
    this.t = 0; this.lodT = 0; this.seaT = 0; this.last = new THREE.Vector3(1e9, 0, 0); this.season = this._season(); this.q = Q[ctx.quality] || Q.high; this.fx.k = this.q.k;
    this.mailboxes = new Map();
    for (const d of this.world.props || []) this._prop(d);
    this._fences(); this._gates(); this._chunk();
    this.vehicles = new Vehicles(ctx, this.lib);
    if (ctx.scene && !ctx.noAttach) ctx.scene.add(this.group);
    this.update(0); this._build(200); this.update(0); // models around the spawn are ready before the first frame
  }
  _season() { const a = [G.spring.value, G.summer.value, G.autumn.value, G.winter.value]; return a.indexOf(Math.max(...a)); }

  // ---- creation
  _prop(d) {
    if (d.kind === 'boat' || KINDS[d.kind]) {
      const D = KINDS[d.kind], pr = { ...(d.params || {}) }, h = hash(d.id || `${d.x},${d.z}`), v = pr.variant ?? h % D.variants, y = d.y ?? terrainHeight(this.world, d.x, d.z), s = d.scale || 1;
      let color = null; if (D.colors) { color = pr.color || D.colors[(h >>> 5) % D.colors.length]; delete pr.color; delete pr.color2; }
      const p = { v }; for (const k in pr) if (!SKIP.has(k)) p[k] = pr[k]; if (D.vehicle) p.parked = true; if (D.seasonal) p.snow = G.snow.value > 0.3;
      const m = new THREE.Matrix4().makeRotationY(d.rotY || 0).setPosition(d.x, y, d.z); if (s !== 1) m.scale(_v.set(s, s, s));
      const c = this.ctx.catalog?.props?.[d.kind];
      return this._item({ id: d.id, kind: d.kind, p, m, x: d.x, y, z: d.z, rotY: d.rotY || 0, color, dim: c ? Math.max(c.w, c.h, c.d) * s : 1.5, bid: pr.b || d.b || d.houseId || pr.houseId });
    }
    console.warn('props: unknown kind', d.kind);
  }
  _item(o) {
    const D = KINDS[o.kind], it = { state: {}, lod: -1, sid: -1, cid: -1, mv: [], lights: [], t0: (hash(o.id) % 1000) / 100, bake: !!D.bake, ...o };
    it.f = clamp(Math.sqrt(it.dim / 1.3), 0.72, 2.4) * (it.kind === 'crop_row' ? 0.5 : 1); this.items.push(it); if (it.bid) { const l = this.byBuilding.get(it.bid); l ? l.push(it) : this.byBuilding.set(it.bid, [it]); it.absent = this.absent.has(it.bid); } it.gone = !!it.absent; if (it.id && !it.internal) { this.byId.set(it.id, it); if (it.kind === 'mailbox' && it.bid) this.mailboxes.set(it.bid, it); }
    const e = this._geo(it, 2), L = this.lib;
    it.sid = L.stat.add(e.solid, it.m); if (it.color) { L.stat.setColorAt(it.sid, _c.set(it.color)); }
    if (e.clear >= 0) it.cid = L.clear.add(e.clear, it.m);
    it.mv = e.movers.map((m, i) => { const base = new THREE.Matrix4().multiplyMatrices(it.m, m.pivot), q = { ...m, i, base, A: new THREE.Matrix4(), W: base.clone(), amp: 0, ang: 0, spd: 0, sid: L.dyn.add(m.solid, base), cid: m.clear >= 0 ? L.clear.add(m.clear, base) : -1 }; L.dyn.setMatrixAt(q.sid, base); return q; });
    this._attach(it, e); this._apply(it, 2); return it;
  }
  _params(it) {
    const p = { ...it.p }, s = it.state, D = KINDS[it.kind]; for (const k of STATEKEYS) if (s[k] !== undefined && (k !== 'broken' || D.broken)) p[k] = s[k]; if (p.broken === false) delete p.broken;
    for (const k of D.states || []) if (s[k] !== undefined) p[k] = s[k]; if (it.fl) delete p.broken;
    if ((D.states || []).includes('growth')) { const g = p.growth ?? [0.4, 0.85, 1, 0.06][this.season]; p.growth = Math.round((g > 1.5 ? g / 100 : g) * 5) / 5; }
    return p;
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
    const t0 = performance.now(), Q = this.queue; while (Q.length) {
      let b = 0, d = 1e18; for (let i = 0; i < Q.length; i++) { const e = (Q[i].x - _cam.x) ** 2 + (Q[i].z - _cam.z) ** 2; if (e < d) { d = e; b = i; } } const it = Q[b]; Q[b] = Q[Q.length - 1]; Q.pop(); it.queued = false;
      if (it.want < 2) { const h1 = this.lib.has(it.kind, it.pk || (it.pk = this._params(it)), 1); this._geo(it, h1 && it.want === 0 ? 0 : 1); this._apply(it, it.want, true); } // may queue itself again for the finest model
      if (performance.now() - t0 > ms) return;
    }
  }

  _fences() {
    const W = this.world, F = (W.fences || []).filter((f) => f.kind !== 'hedge'); if (!F.length) return; const T = (x, z) => terrainHeight(W, x, z), key = (x, z) => `${Math.round(x * 5)},${Math.round(z * 5)}`;
    const gates = W.gates || [], nearGate = (x, z) => gates.some((g) => { const c = Math.cos(g.rotY), s = Math.sin(g.rotY), h = g.width / 2; return Math.hypot(x - g.x - c * h, z - g.z + s * h) < 0.4 || Math.hypot(x - g.x + c * h, z - g.z - s * h) < 0.4; });
    // connected runs share a colour
    const par = F.map((_, i) => i), find = (i) => (par[i] === i ? i : (par[i] = find(par[i]))), ends = new Map(); F.forEach((f, i) => { for (const k of [key(f.ax, f.az), key(f.bx, f.bz)]) { if (ends.has(k)) par[find(i)] = find(ends.get(k)); else ends.set(k, i); } });
    const posts = new Set();
    F.forEach((f, i) => {
      const kind = BAY[f.kind] ? f.kind : 'wood', h = f.h || 1, dx = f.bx - f.ax, dz = f.bz - f.az, L = Math.hypot(dx, dz); if (L < 0.12) return; const n = Math.max(1, Math.round(L / BAY[kind])), ux = dx / L, uz = dz / L, R = rng(f.id), col = f.color ?? hash(F[find(i)].id) % (kind === 'picket' ? 4 : 3), bays = [];
      for (let j = 0; j < n; j++) { const a = (j / n) * L, b = ((j + 1) / n) * L, x0 = f.ax + ux * a, z0 = f.az + uz * a, x1 = f.ax + ux * b, z1 = f.az + uz * b, y0 = T(x0, z0), y1 = T(x1, z1), k = (b - a) / BAY[kind], s = (y1 - y0) / BAY[kind];
        const m = new THREE.Matrix4().set(ux * k, 0, -uz, (x0 + x1) / 2, s, 1, 0, (y0 + y1) / 2, uz * k, 0, ux, (z0 + z1) / 2, 0, 0, 0, 1); bays.push(this._item({ id: `${f.id}#${j}`, internal: true, kind: 'fence_' + kind, p: { v: R.int(0, 2), h: Math.round(h * 20) / 20, col }, m, x: (x0 + x1) / 2, y: y0, z: (z0 + z1) / 2, rotY: 0, dim: 1.3 })); }
      posts.add(key(f.ax, f.az)); this.fences.set(f.id, { bays, f, kind, col, h, end: [f.bx, f.bz], T });
    });
    for (const { f, kind, col, h } of this.fences.values()) { // closing posts where no other run starts
      const pt = (x, z) => { const k = key(x, z); if (nearGate(x, z)) return; if (kind !== 'stone' && posts.has(k)) return; posts.add(k); const c = key(x, z) + kind; if (posts.has(c)) return; posts.add(c); this._item({ id: `${f.id}#p${x}`, internal: true, kind: 'fencepost_' + kind, p: { v: 0, h: Math.round(h * 20) / 20, col }, m: new THREE.Matrix4().makeRotationY(-Math.atan2(f.bz - f.az, f.bx - f.ax)).setPosition(x, T(x, z), z), x, y: T(x, z), z, rotY: 0, dim: 1.2 }); };
      pt(f.bx, f.bz); if (kind === 'stone') pt(f.ax, f.az);
    }
  }
  _gates() {
    const W = this.world; for (const g of W.gates || []) {
      const c = Math.cos(g.rotY), s = Math.sin(g.rotY), hw = g.width / 2; let best = null, bd = 1.6;
      for (const f of W.fences || []) for (const e of [[f.ax, f.az], [f.bx, f.bz]]) for (const q of [-1, 1]) { const d = Math.hypot(e[0] - g.x - q * c * hw, e[1] - g.z + q * s * hw); if (d < bd) { bd = d; best = f; } }
      const F = best && this.fences.get(best.id), kind = F ? F.kind : 'wood', h = clamp(best?.h || 1, 0.8, 1.3);
      const it = this._item({ id: g.id, kind: 'gate_' + kind, p: { v: 0, w: Math.round(g.width * 20) / 20, h: Math.round(h * 20) / 20, col: F ? F.col : 0 }, m: new THREE.Matrix4().makeRotationY(g.rotY).setPosition(g.x, terrainHeight(W, g.x, g.z), g.z), x: g.x, y: 0, z: g.z, rotY: g.rotY, dim: g.width });
      it.gate = true;
    }
  }

  // ---- far chunks
  _chunk() {
    for (const it of this.items) { const k = `${Math.floor(it.x / CH)},${Math.floor(it.z / CH)}`; let c = this.chunks.get(k); if (!c) this.chunks.set(k, (c = { items: [], x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9, far: null })); c.items.push(it); it.ch = c; c.x0 = Math.min(c.x0, it.x); c.x1 = Math.max(c.x1, it.x); c.z0 = Math.min(c.z0, it.z); c.z1 = Math.max(c.z1, it.z); }
    const I = new THREE.Matrix4(); for (const c of this.chunks.values()) for (const [part, b, id] of PARTS(this.lib)) {
      const s = this._size(c.items, part); c['g' + id] = c[id] = -1; if (!s[0]) continue; const g = this._bakeChunk(c.items, part), k = b.geom(g || UNIT(), s[0], s[1]); if (!g) b.replace(k, null); // room for everything, also what is absent now
      c['g' + id] = k; c[id] = b.add(k, I); b.vis[c[id]] = 0; b.shadow[c[id]] = 0; }
    this._dropRaw();
  }
  _dropRaw() { for (const [k, e] of this.lib.map) if (e.raw) this.lib.map.delete(k); }
  /** Merged source model of an item (current state, a broken lamp dark). */
  _raw(it) { const fl = it.fl; it.fl = false; const pk = this._params(it); it.fl = fl; return this.lib.get(it.kind, pk, 3, { bake: it.bake }); }
  _size(items, part) { let v = 0, n = 0; for (const it of items) { const e = this._raw(it), add = (g) => { if (g) { v += g.attributes.position.count; n += g.index.count; } }; add(e.raw[part]); for (const m of e.movers) if ((m.range || 0) <= 100) add(m[part]); } return [v, n]; }
  /** Re-merge changed chunks a few ms per frame: first the source models, then the merge itself. */
  _rebake(ms) {
    const t0 = performance.now(), c = this.dirty.values().next().value; while (c.step < c.items.length) { const it = c.items[c.step++]; if (!it.gone) this._raw(it); if (performance.now() - t0 > ms) return; }
    this.dirty.delete(c); for (const [part, b, id] of PARTS(this.lib)) { const g = this._bakeChunk(c.items, part); if (c[id] >= 0) { b.replace(c['g' + id], g); b.place(c[id], I4); } else if (g) { c['g' + id] = b.geom(g); c[id] = b.add(c['g' + id], I4); b.vis[c[id]] = 0; b.shadow[c[id]] = 0; this.last.x = 1e9; } }
    if (!this.dirty.size) this._dropRaw();
  }
  _bakeChunk(items, part) {
    const src = []; let V = 0, N = 0; const put = (g, m, color) => { if (!g) return; src.push([g, m, color]); V += g.attributes.position.count; N += g.index.count; };
    for (const it of items) { if (it.gone) continue; const e = this._raw(it); put(e.raw[part], it.m, it.color); for (const m of e.movers) if ((m.range || 0) <= 100) put(m[part], new THREE.Matrix4().multiplyMatrices(it.m, m.pivot), it.color); }
    if (!V) return null; const P = new Float32Array(V * 3), O = new Float32Array(V * 3), U = new Float32Array(V * 2), C = new Float32Array(V * 3), M = new Uint8Array(V * 4), F = new Uint8Array(V * 4), X = new Uint32Array(N); let v = 0, n = 0; const nm = new THREE.Matrix3();
    for (const [g, m, color] of src) {
      const a = g.attributes, c = a.position.count, p = a.position.array, o = a.normal.array, cl = a.color.array, f = a.aFx.array; nm.getNormalMatrix(m); if (color) _c.set(color);
      for (let i = 0; i < c; i++) { _v.fromArray(p, i * 3).applyMatrix4(m).toArray(P, (v + i) * 3); _n.fromArray(o, i * 3).applyMatrix3(nm).normalize().toArray(O, (v + i) * 3); const q = (v + i) * 3, w = i * 3, t = color && f[i * 4] > 127; C[q] = cl[w] * (t ? _c.r : 1); C[q + 1] = cl[w + 1] * (t ? _c.g : 1); C[q + 2] = cl[w + 2] * (t ? _c.b : 1); }
      U.set(a.uv.array, v * 2); M.set(a.aMat.array, v * 4); F.set(f, v * 4); const x = g.index.array; for (let i = 0; i < x.length; i++) X[n + i] = x[i] + v; v += c; n += x.length;
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(O, 3)); g.setAttribute('uv', new THREE.BufferAttribute(U, 2)); g.setAttribute('color', new THREE.BufferAttribute(C, 3)); g.setAttribute('aMat', new THREE.BufferAttribute(M, 4, true)); g.setAttribute('aFx', new THREE.BufferAttribute(F, 4, true)); g.setIndex(new THREE.BufferAttribute(X, 1)); g.computeBoundingSphere(); return g;
  }
  _lod() {
    const L = this.lib, q = this.q, c = _cam; this.active.length = 0;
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
    if (!st) return; const f = this.fences.get(id); if (f) return this._fenceState(f, st);
    const it = this.byId.get(id); if (!it) return; if (st.on === undefined && st.lit !== undefined) st = { ...st, on: st.lit }; if (st.repaired !== undefined && st.broken === undefined) st = { ...st, broken: !st.repaired };
    Object.assign(it.state, st); this._refresh(it);
  }
  _fenceState(f, st) { if (st.repaired !== undefined && st.broken === undefined) st = { broken: !st.repaired }; if (st.broken === undefined) return; const n = f.bays.length, m = n >> 1; f.bays.forEach((b, i) => { const br = !!st.broken && (i === m || (n > 5 && i === m - 1)); if (!!b.p.broken !== br) { b.p = { ...b.p }; br ? (b.p.broken = true) : delete b.p.broken; this._refresh(b); } }); }
  _refresh(it) {
    const a = it.pk && JSON.stringify(it.pk), was = it.gone; it.pk = this._params(it); it.gone = !!(it.absent || it.state.hidden); const same = JSON.stringify(it.pk) === a; if (same && it.gone === was) return;
    this._attach(it, this._geo(it, 2)); const l = it.lod < 0 ? 2 : it.lod; if (l < 2 && !it.gone) this._geo(it, 1); if (l === 0 && !it.gone) this._geo(it, 0); this._apply(it, l < 2 ? it.want : l, true);
    if (it.ch) { it.ch.step = 0; this.dirty.add(it.ch); }
  }
  setBuildingPresent(id, on) { on ? this.absent.delete(id) : this.absent.add(id); for (const it of this.byBuilding.get(id) || []) if (it.absent === !!on) { it.absent = !on; this._refresh(it); } }
  /** Names on mailboxes: home.owners = {buildingId:[names]}. */
  setHome(home) { for (const [b, names] of Object.entries(home?.owners || {})) { const it = this.mailboxes.get(b); if (it) this.setState(it.id, { label: names && names.length ? names.join(', ') : undefined }); } }
  setQuality(q) { this.q = Q[q] || Q.high; this.fx.k = this.q.k; this.fx.dirty = true; this.last.x = 1e9; for (const c of this.chunks.values()) c.far = null; }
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
    if (this.queue.length) this._build(3); else if (this.dirty.size) this._rebake(3);
    for (const it of this.active) for (const m of it.mv) { if (m.still) continue; this._anim(it, m, this.t, dt); m.W.multiplyMatrices(m.base, m.A); L.dyn.place(m.sid, m.W); if (m.cid >= 0) L.clear.place(m.cid, m.W); }
    this.seaT -= dt; if (this.seaT <= 0) { this.seaT = 0.8; const s = this._season(), sn = G.snow.value; for (const it of this.items) { const D = KINDS[it.kind]; if (D.seasonal && (it.p.snow ? sn < 0.12 : sn > 0.3)) { it.p = { ...it.p, snow: !it.p.snow }; this._refresh(it); } else if (s !== this.season && D.states?.includes('growth')) { this.season = s; this._refresh(it); } } this.season = s; }
    this._flicker(); this.vehicles?.update(dt); this.fx.update();
  }
  /** Broken lamps stutter: a few short flashes every several seconds. */
  _flicker() { for (const it of this.items) { if (!it.state.broken || !KINDS[it.kind].lamp || (it.lod > 1 && !it.fl)) continue; const c = (this.t + it.t0) % 7, on = it.lod < 2 && G.lamps.value > 0.3 && c < 1.4 && Math.sin(c * 31) * Math.sin(c * 12.7) > 0.25; if (on !== !!it.fl) { it.fl = on; it.pk = null; this._apply(it, it.lod, true); } } }
  stats() { const r = { items: this.items.length, geoms: this.lib.built, buildMs: Math.round(this.lib.ms), chunks: this.chunks.size, verts: this.lib.stat.usedV + this.lib.dyn.usedV + this.lib.clear.usedV }; for (const [n, b] of [['stat', this.lib.stat], ['dyn', this.lib.dyn], ['clear', this.lib.clear]]) { let t = 0; for (let i = 0; i < b._multiDrawCount; i++) t += b._multiDrawCounts[i] / 3; r[n] = { sub: b._multiDrawCount, tris: t }; } r.gpuMB = +((this.lib.stat.bytes + this.lib.dyn.bytes + this.lib.clear.bytes) / 1048576).toFixed(1); return r; }
  dispose() { this.dead = true; for (const it of this.items) for (const l of it.lights) l.h?.remove?.(); this.vehicles?.dispose(); this.lib.dispose(); this.fx.dispose(); this.group.removeFromParent(); }
}
