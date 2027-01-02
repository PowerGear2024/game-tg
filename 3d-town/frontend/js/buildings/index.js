/**
 * Buildings (CONTRACT §7): every house of world.json as real architecture.
 *   setFocus({buildingId, level}|null, cameraPos)  Sims-like cutaway, call every frame (cheap)
 *   setDoor(id, open01) · setLight(roomId, on) · setObject(id, state) → furniture · setOwners({buildingId: 'имя' | [names]})
 *   buildingAt(x, z) → {id, level0} for a camera hovering over a roof · smoke/lantern emitters are registered with env automatically
 *   setBuildingState(id, 'built'|'plot'|'construction'|'demolition', progress01, styleOverride?) progress = share of that work already done
 *   addBuildings(list) / removeBuildings(ids) or addBuildings(key, list) / removeBuildings(key) stream a map chunk in and out at runtime, time-sliced;
 *   doors, lights, owners and building states set for a house that is not loaded are remembered. Far houses of one 128 m cell are drawn as one mesh.
 *   Records may be compact (`arch`) or come from expand.js. Apartment blocks (`arch:'block'`) live in blocks.js; before the first compact record: setParts({templates, arch})
 *   setFar(list) all blocks of the city as one instanced mesh · setStorey(id, rec) accepted for blocks, the storey really comes from setFocus
 *   setFarHouses(rows) all ordinary houses of the city for the distance (farhouses.js) · setFarHome({b, design, x, z}) what an owner has designed, loaded or not
 *   setRecord(b, what) an own home has changed (js/builder): 'furniture' new sets replace the old ones storey by storey, 'finish' only the rooms'
 *    surfaces, 'shape' another house; each is built in time slices next to the old one
 *   flush() finishes all pending work synchronously (loading screen, previews) · stats()
 */
import * as THREE from 'three';
import { G, rng, clamp } from '../lib/shared.js';
import { buildTextures } from './textures.js';
import { take } from '../perf/bake.js';
import { makeState, makeMaterial, makeDepth, makeGlass, plantSeason, MAXG, MAXL } from './material.js';
import { Mesher } from './mesher.js';
import { makePlan, STUB, inPoly } from './plan.js';
import { buildShell, buildFar, buildFrame, FRAME } from './shell.js';
import { buildInterior, doorPose } from './interior.js';
import { tiles } from './roof.js';
import { Signs } from './signs.js';
import { tText } from '../i18n.js';
import { Blocks, Page } from './blocks.js';
import { RealHouses } from './real.js';
import { expand } from './expand.js';
import { FarHouses } from './farhouses.js';

const NONE = 1e4, GONE = -100, CELL = 128, SLOTS = 26;
const Q = { // metres from camera or focus; solid = beyond it a light proxy casts the shadow; cell = beyond it houses are merged by map cell; ms = no new build step starts after this much of a frame; `inner` = real rooms behind the windows of houses nobody is in
  low: { tex: 256, shell: 20, tiles: 0, solid: 0, inner: 0, maxInner: 1, ms: 1.5, cell: 46 },
  medium: { tex: 512, shell: 34, tiles: 15, solid: 7, inner: 4, maxInner: 1, ms: 2, cell: 52 },
  high: { tex: 512, shell: 50, tiles: 24, solid: 13, inner: 7, maxInner: 2, ms: 2.5, cell: 66 },
};
const _v = new THREE.Vector3(), smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }, busy = (h) => h.state === 'construction' || h.state === 'demolition';
const shadowOnly = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false });

export class Buildings {
  constructor(ctx) {
    this.ctx = ctx; this.group = new THREE.Group(); this.group.name = 'buildings'; this.q = Q[ctx.quality] || Q.medium; this.quality = ctx.quality || 'medium';
    const how = [this.q.tex, Math.min(8, ctx.renderer?.capabilities.getMaxAnisotropy() || 4)]; this.tex = take('buildings/textures.js', 'buildTextures', how); if (!this.tex) { const it = buildTextures(...how); let s = it.next(); while (!s.done) s = it.next(); this.tex = s.value; }
    this.signs = new Signs(this.quality === 'low', ctx.renderer); this.tex.sign = this.signs.texture; this.signs.inUse = (id) => { const h = this.houses.get(id); return !!h && (!!h.shell || h.q_shell); };
    this.houses = new Map(); this.list = []; this.doors = new Map(); this.rooms = new Map(); this.jobs = []; this.focus = null; this.cam = new THREE.Vector3(); this.furniture = null; this.pending = []; this._lod = 0; this.mem = { door: new Map(), light: new Map(), state: new Map() }; this.cells = new Map(); this.tick = 0; this.count = 0; this.keys = new Map(); this.blocks = new Blocks(this); this.distant = new FarHouses(this);
    this.loadNames(ctx.world.buildings || []); for (const b of ctx.world.buildings || []) this.addHouse(b); this.warmUp(); this.ready = this.loadFurniture();
  }
  async loadFurniture() {
    try { const m = await import('../furniture/index.js'); const c = m.Furniture || m.default; if (!c) return; this.furniture = new c(this.ctx); if (this.furniture.group && !this.furniture.group.parent) this.group.add(this.furniture.group); for (const [id, st] of this.pending) this.furniture.setObject?.(id, st); this.pending.length = 0; for (const [id, r] of this.rooms) if (r.set !== undefined) this.furniture.setLight?.(id, r.set); for (const h of this.list) if (h.inner) this.queueFurniture(h); } catch (e) { console.warn('buildings: furniture is not available', e.message); }
  }
  /** Door plates: residents' houses carry their own name, player homes stay free until setOwners(). */
  loadNames(list) { const o = {}; for (const b of list) if (b.access !== 'public' && this.signs.names?.[b.id] === undefined) o[b.id] = b.governorHome ? tText(b.name || 'Резиденция губернатора') : b.playerHome ? 'Свободен' : b.name; this.signs.setNames(o); }
  setOwners(map) { const o = {}; for (const id in map) { const n = Array.isArray(map[id]) ? map[id].join(', ') : map[id], h = this.houses.get(id); o[id] = h?.b.governorHome ? tText(h.b.name || 'Резиденция губернатора') : n ? `Дом: ${n}` : h?.b.playerHome ? 'Свободен' : h?.b.name; } this.signs.setNames(o); }

  addHouse(b, own = false, pre = null) {
    const h = this.makeHouse(b, pre); this.houses.set(b.id, h); this.list.push(h); this.bind(h); if (this.list.length < 110) this.job({ b, d: 900 }, 'plate', (function* (S) { if (!this.houses.has(b.id)) return; S.reserve(b); }).call(this, this.signs)); this.joinCell(h);
    if (b.initial && b.initial !== 'built') { h.state = b.initial; h.prog = h.goal = b.progress || 0; this.enterState(h); } const q = this.mem.state.get(b.id); if (q) this.setBuildingState(b.id, q.state, q.p, q.style); if (!own && this.distant.designed(b.id)) { h.hold = 4; h.g.visible = false; } else this.distant.near(b.id, true); return h;
  }
  /** A house whose owner has changed it waits unseen until setRecord() has brought the design; the distant one stays in its place meanwhile. */
  unhold(h) { h.hold = 0; h.g.visible = true; this.distant.near(h.b.id, true); this._lod = 0; }
  /** Stream houses in: one is prepared per step, the far view first, details when somebody comes near. */
  addBuildings(key, list) {
    if (Array.isArray(key)) list = key; else { if (this.keys.has(key)) this.removeBuildings(key); this.keys.set(key, list.map((b) => b.id)); } const isBlock = (b) => (b.compact || b).arch === 'block';
    for (const b of list) if (isBlock(b)) this.blocks.add(b); list = list.filter((b) => !isBlock(b)).map((b) => this.ground(b)); this.loadNames(list); const f = this.ctx.focus, self = this;
    for (const b of list) if (!this.houses.has(b.id) && !this.jobs.some((j) => j.kind === 'make' && j.h.b.id === b.id)) { const u = { b, d: f ? Math.hypot(b.x - f.x, b.z - f.z) : 1e3 }; this.job(u, 'make', (function* () { yield; if (self.houses.has(b.id)) return; const pre = yield* self.preHouse(u.b); if (!self.houses.has(b.id)) { self.addHouse(u.b, u.own, pre.b === u.b ? pre : null); self._lod = 0; } })()); }
  }
  removeBuildings(ids) {
    if (!Array.isArray(ids)) { const k = ids; ids = this.keys.get(k) || []; this.keys.delete(k); }
    for (const id of ids) {
      if (this.blocks.has(id)) { this.blocks.remove(id); continue; }
      this.jobs = this.jobs.filter((j) => !(j.kind === 'make' && j.h.b.id === id)); const h = this.houses.get(id); if (!h) continue; if (h.next) { this.retire(h.next); h.next = null; } this.leaveCell(h); this.retire(h); this.houses.delete(id); this.distant.near(id, false); this.list.splice(this.list.indexOf(h), 1);
      for (const r of h.plan.roomList) this.rooms.delete(r.id); for (const d of h.plan.doors.values()) this.doors.delete(d.id); this.signs.release(h.b); if (this.focus?.buildingId === id) this.focus = null;
    }
  }

  setParts(parts) {
    this.parts = parts; this.blocks.setParts(parts); const self = this, h = { b: { id: 'furniture' }, d: 1e3 }; // every kind of furniture of the flats once ahead of time, when nothing else is to do: new code is the slowest
    this.job(h, 'warm', (function* () { for (let i = 0; i < 600 && !self.furniture; i++) yield 'heavy'; const seen = new Set(), F = self.furniture; if (!F?.templateSliced) return; for (const t of Object.values(parts.templates)) for (const f of t.furniture || []) { if (seen.has(f.kind)) continue; seen.add(f.kind); yield* F.templateSliced(...F._tplArgs(f, 0)); yield; } })());
  }
  setFar(list) { this.blocks.setFar(list); }
  /** Houses of the real map (real.js): all for the distance, and those of the loaded pieces. */
  setRealFar(rows) { (this.real ||= new RealHouses(this, Page)).setFar(rows); }
  addReal(key, list) { if (list?.length) (this.real ||= new RealHouses(this, Page)).add(key, list); }
  removeReal(key) { this.real?.remove(key); }
  setFarHouses(rows) { this.distant.setRows(rows); }
  setFarHome(m) { this.distant.setHome(m); }
  setStorey(id, rec) { void id; if (rec?.parts && !this.parts) this.setParts(rec.parts); }
  /** A house on a hill is built at height 0 and its group is lifted by rec.y. */
  ground(b) {
    const c = b.compact || b, parts = b.parts || this.parts; if (c.arch && !b.levels) return Object.assign(expand({ ...c, y: 0 }, parts), { y: c.y || 0 }); if (!b.y || Math.abs(b.levels[0].y - b.y) > 0.5) return b; // full records, as their owners made them: absolute heights
    const o = JSON.parse(JSON.stringify(b)), dn = (e, ...ks) => { for (const k of ks) if (typeof e[k] === 'number') e[k] -= b.y; }; for (const l of o.levels) dn(l, 'y'); for (const k of ['doors', 'furniture', 'lights', 'supports', 'colliders', 'interact']) for (const e of o[k] || []) { dn(e, 'y', 'y0', 'y1'); for (const q of e.slots || []) dn(q, 'y'); } for (const q of o.stairs || []) for (const e of [...q.parts, ...q.rails]) dn(e, 'y', 'y1', 'ay', 'by'); for (const e of o.features || []) dn(e, 'y', 'y0', 'y1', 'roofY'); return o;
  }

  // ---- far houses of one map cell in a single mesh --------------------------------------------------------------------
  joinCell(h) {
    const i = Math.floor(h.b.x / CELL), j = Math.floor(h.b.z / CELL); let c; for (let n = 0; ; n++) { const k = `${i},${j},${n}`; c = this.cells.get(k); if (!c) { c = { k, x: (i + 0.5) * CELL, z: (j + 0.5) * CELL, slots: new Array(SLOTS).fill(null), n: 0, st: makeState(), dirty: true, mesh: null, b: { id: 'cell ' + k }, d: 200 }; c.st.cut.fill(GONE); this.cells.set(k, c); } if (c.n < SLOTS) break; }
    h.slot = c.slots.indexOf(null); c.slots[h.slot] = h; c.n++; h.cell = c; c.dirty = true;
  }
  leaveCell(h) { const c = h.cell; if (!c) return; c.st.cut[h.slot] = GONE; c.slots[h.slot] = null; h.cell = null; h.inCell = false; if (--c.n) { c.dirty = true; return; } this.jobs = this.jobs.filter((j) => j.h !== c); this.cells.delete(c.k); if (c.mesh) { c.mesh.removeFromParent(); c.mesh.geometry.dispose(); c.mat.dispose(); } }
  *cellJob(c) {
    yield; c.dirty = false; let nv = 0, ni = 0; const hs = c.slots.filter((h) => h?.far); for (const h of hs) { nv += h.far.geometry.attributes.position.count; ni += h.far.geometry.index.count; if (!h.rank) { h.rank = new Map(); [...h.plan.roomList].sort((a, b) => (a.hash ??= rng(a.id)()) - (b.hash ??= rng(b.id)())).forEach((r, i, l) => h.rank.set(r.i, (i + 0.5) / l.length)); } }
    const P = new Float32Array(nv * 3), N = new Int8Array(nv * 4), U = new Float32Array(nv * 2), C = new Uint8Array(nv * 4), M = new Uint8Array(nv * 4), I = nv < 65536 ? new Uint16Array(ni) : new Uint32Array(ni); let v = 0, q = 0;
    for (const h of hs) {
      const g = h.far.geometry, p = g.attributes.position.array, n = g.attributes.normal.array, m = g.attributes.aMeta.array, x = g.index.array, k = g.attributes.position.count, dx = h.b.x - c.x, dz = h.b.z - c.z; U.set(g.attributes.aUv.array, v * 2); C.set(g.attributes.aCol.array, v * 4); M.set(m, v * 4);
      for (let i = 0; i < k; i++) { const a = i * 3, b = i * 4, A = (v + i) * 3, B = (v + i) * 4; P[A] = p[a] * h.cos + p[a + 2] * h.sin + dx; P[A + 1] = p[a + 1] + (h.b.y || 0); P[A + 2] = -p[a] * h.sin + p[a + 2] * h.cos + dz; N[B] = n[b] * h.cos + n[b + 2] * h.sin; N[B + 1] = n[b + 1]; N[B + 2] = -n[b] * h.sin + n[b + 2] * h.cos; M[B + 1] = h.slot; if (m[b + 2] & 4) { C[B + 3] = Math.max(2, (h.rank.get(m[b + 3]) ?? 0.35) * 255); M[B + 3] = h.slot; } }
      for (let i = 0; i < x.length; i++) I[q + i] = x[i] + v; v += k; q += x.length; yield;
    }
    if (!this.cells.has(c.k)) return; const g = new THREE.BufferGeometry(), S = (n, a, k, z) => g.setAttribute(n, new THREE.BufferAttribute(a, k, z)); S('position', P, 3); S('normal', N, 4, true); S('aUv', U, 2); S('aCol', C, 4, true); S('aMeta', M, 4); g.setIndex(new THREE.BufferAttribute(I, 1)); g.computeBoundingSphere();
    if (c.mesh) { c.mesh.geometry.dispose(); c.mesh.geometry = g; } else { c.mat = makeMaterial(this.tex, c.st, 'shell', 'cell'); c.mesh = new THREE.Mesh(g, c.mat); c.mesh.name = 'cell'; c.mesh.position.set(c.x, 0, c.z); c.mesh.matrixAutoUpdate = false; c.mesh.updateMatrix(); c.mesh.visible = false; this.group.add(c.mesh); } this._lod = 0;
  }
  updateCells() { for (const c of this.cells.values()) { let far = 1e3, on = false; for (const h of c.slots) if (h) { far = Math.min(far, h.d); on ||= h.inCell; } c.d = 40 + far; if (c.mesh) c.mesh.visible = on; if (c.dirty && !c.q_cell) this.job(c, 'cell', this.cellJob(c)); } }

  /** One invisible triangle per material variant for the first frames, so that no shader is compiled in the middle of the game. */
  warmUp() {
    this.unwarm(); const st = makeState(), m = new Mesher(8), w = (this.warm = new THREE.Group()); m.quad([0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 1, 1]); const g = m.build(), D = makeDepth(st); w.frames = 12;
    this.warmMats ??= [makeMaterial(this.tex, st, 'shell', false), makeMaterial(this.tex, st, 'shell', true), makeMaterial(this.tex, st, 'shell', 'cell'), makeMaterial(this.tex, st, 'inner', true), makeGlass(st), D, shadowOnly]; if (this.blocks.mat && !this.warmBlk) this.warmMats.push(...(this.warmBlk = this.blocks.warmMats(st)));
    for (const a of this.warmMats) if (!a.isMeshDepthMaterial) { const o = a === this.blocks.mat || a === this.blocks.matClip ? this.blocks.warmMesh(g, a) : new THREE.Mesh(g, a); o.name = 'warm'; o.frustumCulled = false; o.receiveShadow = true; o.castShadow = !a.transparent; if (!o.isBatchedMesh) o.customDepthMaterial = this.warmMats[5]; w.add(o); } this.group.add(w);
  }
  unwarm() { if (this.warm) { for (const o of this.warm.children) if (o.isBatchedMesh) o.dispose(); this.warm.children[0]?.geometry.dispose(); this.warm.removeFromParent(); this.warm = null; } }
  bind(h) { for (const r of h.plan.roomList) { const o = this.rooms.get(r.id); this.rooms.set(r.id, { h, r, set: o?.set ?? this.mem.light.get(r.id), on: o?.on || 0 }); } for (const d of h.plan.doors.values()) { const t = this.mem.door.get(d.id), o = this.doors.get(d.id)?.d || (t ? { target: t, cur: t } : null); if (o && o !== d) { d.target = o.target; d.cur = o.cur; const e = d.cur * d.cur * (3 - 2 * d.cur); for (const q of h.plan.doorList) if (q.id === d.id) { q.cur = d.cur; h.st.doors[q.i * 4 + 2] = q.a * e; } h.doorsMove = true; } this.doors.set(d.id, { h, d }); } }
  /** The two long parts of makeHouse(), one per step. */
  *preHouse(b) { const plan = makePlan(b); plan.signs = this.signs; yield; const m = this.farMesher(b, plan); yield; return { b, plan, geo: m.build() }; }
  farMesher(b, plan) { const m = new Mesher(2500), top = b.levels[b.levels.length - 1]; m.seed = 7; buildFar(m, plan, top.y + top.h); return m; }
  makeHouse(b, pre = null) {
    const g = new THREE.Group(); g.position.set(b.x, b.y || 0, b.z); g.rotation.y = b.rotY || 0; g.updateMatrixWorld(true); this.group.add(g);
    const plan = pre?.plan || makePlan(b), st = makeState(), h = { b, plan, st, g, i: this.count++, cos: Math.cos(b.rotY || 0), sin: Math.sin(b.rotY || 0), R: Math.hypot(b.w, b.d) / 2 + 1.5, state: 'built', prog: 1, goal: 1, cur: new Float32Array(MAXG).fill(NONE), focusLevel: -1, live: false, lights: [], furn: [], glow: new Float32Array(28) };
    h.matOut = makeMaterial(this.tex, st, 'shell', false); plan.signs = this.signs; h.baseGroups = plan.groups.list.length;
    plan.doorList.forEach((d) => { const p = doorPose(d), i = d.i * 4; st.doors[i] = p.x; st.doors[i + 1] = p.z; d.a = p.a; d.cur = 0; d.target = 0; });
    plan.roomList.forEach((r) => { const l = r.light, q = r.rects[0], i = r.i * 4; st.rooms[i] = l ? l.x : (q[0] + q[2]) / 2; st.rooms[i + 1] = l ? l.y : r.level * 3 + 2.6; st.rooms[i + 2] = l ? l.z : (q[1] + q[3]) / 2; const doorRoom = plan.doorList.filter((d) => plan.b.levels[d.level].walls.some((w) => w.room === r.id && w.openings.some((o) => o.door === d.id))); r.doors = doorRoom; });
    h.far = this.mesh(h, pre?.geo || this.farMesher(b, plan).build(), h.matOut, 'far', true); return h;
  }
  mesh(h, geo, mat, name, shadow) { if (!geo) return null; const o = new THREE.Mesh(geo, mat); o.name = name; o.castShadow = shadow; o.receiveShadow = true; o.matrixAutoUpdate = false; o.updateMatrix(); h.g.add(o); return o; }

  // ---- lazy construction --------------------------------------------------------------------------------------------
  job(h, kind, gen) { h['q_' + kind] = true; this.jobs.push({ h, kind, gen }); }
  *shellJob(h) {
    const m = new Mesher(14000), g = new Mesher(400), P = h.plan; P.groups.list.length = h.baseGroups; P.gStairs = undefined; for (const W of P.facades) W.openings = W.openings.filter((o) => !o.attic); m.seed = g.seed = (rng(h.b.id)() * 1e9) | 1; yield* buildShell(m, g, P, this.signs); yield; const geo = yield* m.buildSliced(); yield; h.glassGeo = g.build(); h.shell = this.mesh(h, geo, h.live ? this.cutMat(h) : h.matOut, 'shell', true); h.shell.customDepthMaterial = h.inner ? this.depth(h) : undefined; h.tris = m.ni / 3; h.siteP = -1; h.cutBusy = true;
    P.lampPos.slice(0, MAXL).forEach((p, i) => { const w = _v.set(...p).applyMatrix4(h.g.matrixWorld); h.st.lamps[i * 4] = w.x; h.st.lamps[i * 4 + 1] = w.y; h.st.lamps[i * 4 + 2] = w.z; h.st.lamps[i * 4 + 3] = 1; }); this.registerOutside(h);
  }
  *tileJob(h) {
    const m = new Mesher(16000), S = h.plan.S; m.seed = 99; if (['tile', 'slate', 'shingle'].includes(S.roofMat)) for (const j of h.plan.tileJobs) { m.group = j.group; m.push(); if (j.frame) { const [o, x, y, z] = j.frame; this.framed(m, o, x, y, z); } yield* tiles(m, j.faces, S.roofMat, S.roofColor); delete m.vert; m.pop(); } yield; const geo = yield* m.buildSliced(); yield; h.tilesMesh = this.mesh(h, geo, h.live ? this.cutMat(h) : h.matOut, 'tiles', false); if (h.tilesMesh && h.inner) h.tilesMesh.customDepthMaterial = this.depth(h); h.tileTris = m.ni / 3; h.hasTiles = true;
  }
  framed(m, o, x, y, z) { const v = Mesher.prototype.vert; m.vert = function (p, n, a, b, ao) { return v.call(m, [o[0] + x[0] * p[0] + y[0] * p[1] + z[0] * p[2], o[1] + x[1] * p[0] + y[1] * p[1] + z[1] * p[2], o[2] + x[2] * p[0] + y[2] * p[1] + z[2] * p[2]], [x[0] * n[0] + y[0] * n[1] + z[0] * n[2], x[1] * n[0] + y[1] * n[1] + z[1] * n[2], x[2] * n[0] + y[2] * n[1] + z[2] * n[2]], a, b, ao); }; }
  *innerJob(h) {
    const m = new Mesher(12000), g = new Mesher(200); m.seed = 5; yield* buildInterior(m, g, h.plan); yield; const geo = m.build(); yield; h.matIn ??= makeMaterial(this.tex, h.st, 'inner', true); h.inner = this.mesh(h, geo, h.matIn, 'inner', true); h.inner.customDepthMaterial = this.depth(h); h.innerTris = m.ni / 3; if (h.shell) h.shell.customDepthMaterial = this.depth(h); if (h.tilesMesh) h.tilesMesh.customDepthMaterial = this.depth(h);
    h.matGlass ??= makeGlass(h.st); if (h.glassGeo) { h.glass = this.mesh(h, h.glassGeo, h.matGlass, 'glass', false); h.glass.renderOrder = 2; } const ig = g.build(); if (ig) { h.glass2 = this.mesh(h, ig, h.matGlass, 'glass2', false); h.glass2.renderOrder = 2; }
    h.open = h.draft ? 1 : 0; this.registerInside(h); this.queueFurniture(h); this.applyCut(h, true);
  }
  queueFurniture(h) { // unvisited houses only get the ground floor: the upper one is not visible from the street
    if (!this.furniture || h.state !== 'built' || h.draft || h.q_furn || !h.inner) return; const need = h.b.levels.filter((lv) => (h.near || !lv.level) && !h.furn.some((f) => f.userData.level === lv.level)); if (!need.length) return; const self = this; this.job(h, 'furn', (function* () { for (const lv of need) { yield; if (!h.inner) return; const o = self.furniture.buildRoomSetSliced ? yield* self.furniture.buildRoomSetSliced(h.b, lv.level) : (yield 'heavy', self.furniture.buildRoomSet(h.b, lv.level)); if (!o) continue; o.userData.level = lv.level; h.g.add(o); h.furn.push(o); self.bindWallItems(h, o, lv.level); h.furnShadow = undefined; } h.cutDirty = true; self.applyCut(h, true); })()); }
  // ---- homes changed by their owners ----
  setRecord(b, what) {
    const id = (b.compact || b).id; if (this.blocks.has(id)) return this.blocks.setRecord(b); // flats: blocks.js
    if (what === 'shape') this.distant.setRecord(b); const h = this.houses.get(id); b = this.ground(b); if (!h) { const j = this.jobs.find((q) => q.kind === 'make' && q.h.b.id === id); if (j) { j.h.b = b; j.h.own = true; } return !!j; } // still waiting to be made
    if (what === 'shape') { const q = this.mem.state.get(b.id); if (q) q.style = {}; this.draft(h, b, true); return true; }
    for (const q of [h, h.next]) if (q) {
      const was = q.b; q.b = { ...q.b, furniture: b.furniture, lights: b.lights, levels: b.levels };
      for (const lv of b.levels) for (const rm of lv.rooms) { const o = q.plan.rooms.get(rm.id); if (o) for (const k of ['wallMat', 'wallColor', 'floorMat', 'floorColor']) o[k] = rm[k]; }
      if (what === 'finish') { this.jobs = this.jobs.filter((j) => !(j.h === q && j.kind === 'coat')); if (q.inner) this.job(q, 'coat', this.coatJob(q)); continue; }
      for (const o of q.plan.roomList) { const l = (b.lights || []).find((x) => x.room === o.id); if (!l) continue; o.light = l; const i = o.i * 4; q.st.rooms[i] = l.x; q.st.rooms[i + 1] = l.y; q.st.rooms[i + 2] = l.z; }
      if (was.lights !== b.lights && q.inner) { for (const l of q.lights) l.remove?.(); q.lights.length = 0; this.registerInside(q); }
      this.refurnish(q);
    }
    return true;
  }
  *coatJob(h) {
    const m = new Mesher(12000), g = new Mesher(200); m.seed = 5; yield* buildInterior(m, g, h.plan); yield; const geo = m.build(), ig = g.build(); yield;
    if (!h.inner) return; h.inner.geometry.dispose(); h.inner.geometry = geo; if (h.glass2 && ig) { h.glass2.geometry.dispose(); h.glass2.geometry = ig; } this.applyCut(h, true);
  }
  /** The old set of a storey stays until the new one is complete. */
  refurnish(h) {
    if (!this.furniture || h.draft || h.state !== 'built' || !h.inner) return; this.jobs = this.jobs.filter((j) => !(j.h === h && j.kind === 'furn')); h.q_furn = false; const self = this;
    this.job(h, 'furn', (function* () {
      for (const lv of h.b.levels.filter((q) => h.near || !q.level || h.furn.some((f) => f.userData.level === q.level))) {
        yield; const o = yield* self.furniture.buildRoomSetSliced(h.b, lv.level); if (!h.inner || !o) return; const i = h.furn.findIndex((f) => f.userData.level === lv.level);
        if (i >= 0) { self.furniture.disposeSet(h.furn[i]); h.g.remove(h.furn[i]); h.furn.splice(i, 1); }
        o.userData.level = lv.level; h.g.add(o); h.furn.push(o); self.bindWallItems(h, o, lv.level); h.furnShadow = undefined; self.applyCut(h, true);
      }
      self.onFurnished?.(h.b.id);
    })());
  }
  /** Wall-hung pieces follow the wall they hang on. */
  bindWallItems(h, set, level) {
    set.userData.hung = []; for (const c of set.children) { const u = c.userData; if (!u) continue; if (u.ceiling) { set.userData.hung.push({ c, g: null }); continue; } if (!u.wallHung) continue; let best = null; const x = c.position.x, z = c.position.z; for (const W of [...h.plan.facades, ...h.plan.inner]) { if (W.level !== level) continue; const ox = W.ox ?? W.ax, oz = W.oz ?? W.az, t = (x - ox) * W.dx + (z - oz) * W.dz, d = Math.abs((x - ox) * W.n[0] + (z - oz) * W.n[1]); if (t > -0.2 && t < W.len + 0.2 && d < 0.7 && (!best || d < best.d)) best = { d, W }; } if (best) set.userData.hung.push({ c, g: h.plan.groups.list[best.W.g] }); }
  }
  cutMat(h) { return (h.matCut ??= makeMaterial(this.tex, h.st, 'shell', true)); }
  depth(h) { return (h.matDepth ??= makeDepth(h.st)); }
  glassMat(st) { return makeGlass(st); }
  regLight(o) { const e = this.ctx.env, f = e?.registerLight ? e : e?.lights; return f?.registerLight ? f.registerLight(o) : null; }
  registerOutside(h) {
    if (h.outLights) return; h.outLights = h.plan.lampPos.map((p) => this.regLight({ pos: new THREE.Vector3(...p).applyMatrix4(h.g.matrixWorld), color: '#ffb35c', intensity: 6, range: 6.5, isOn: () => h.state === 'built' && G.lamps.value > 0.25 && !(p.g !== undefined && h.cur[p.g] < p[1]) })); const r = rng(h.b.id + 'smoke')();
    const e = this.ctx.env; this.smokePoints ??= []; for (const p of h.plan.smoke) { const pos = new THREE.Vector3(...p).applyMatrix4(h.g.matrixWorld), isOn = () => h.state === 'built' && h.focusLevel < 0 && (r < 0.45 || G.winter.value > 0.5 || G.lamps.value > 0.5); this.smokePoints.push({ h, pos, buildingId: h.b.id, isOn }); (h.smoke ||= []).push(e?.registerSmoke?.(pos, isOn)); }
  }
  registerInside(h) {
    const K = { ceiling: [10, 8], pendant: [9, 7], floor: [5, 5], table: [4, 4], wall: [6, 6] }; for (const l of h.b.lights || []) { const k = K[l.kind]; if (!k) continue; const room = this.rooms.get(l.room); if (!room) continue; const pos = new THREE.Vector3(l.x, l.y - (l.kind === 'ceiling' ? 0.25 : 0.05), l.z).applyMatrix4(h.g.matrixWorld); const q = this.regLight({ pos, color: '#ffc27a', intensity: k[0], range: k[1], group: l.room, isOn: () => room.on > 0.5 && (h.focusLevel < 0 || l.level <= h.focusLevel), indoor: h.b.id }); if (q) h.lights.push(q); }
  }
  dropInner(h) {
    this.jobs = this.jobs.filter((j) => !(j.h === h && j.kind === 'inner')); h.q_inner = false; this.dropFurniture(h); for (const l of h.lights) l.remove?.(); h.lights.length = 0; for (const k of ['inner', 'glass2']) if (h[k]) { h.g.remove(h[k]); h[k].geometry.dispose(); h[k] = null; } if (h.glass) { h.g.remove(h.glass); h.glass = null; } h.open = 0; h.st.uOpen.value = 0; for (const k of ['shell', 'tilesMesh']) if (h[k]) h[k].customDepthMaterial = undefined; if (!busy(h)) { h.st.cut.fill(NONE); h.cur.fill(NONE); h.focusLevel = -1; h.cutBusy = false; this.setLive(h, false); }
  }
  drop(h, kind) { const k = kind === 'tiles' ? 'tilesMesh' : 'shell'; this.jobs = this.jobs.filter((j) => !(j.h === h && j.kind === kind)); h['q_' + kind] = false; if (h[k]) { h.g.remove(h[k]); h[k].geometry.dispose(); h[k] = null; } if (kind === 'tiles') h.hasTiles = false; }

  // ---- level of detail ----------------------------------------------------------------------------------------------
  dist(h, p) { const dx = p.x - h.b.x, dz = p.z - h.b.z; return Math.max(0, Math.hypot(dx, dz) - h.R); }
  updateLod() {
    const f = this.ctx.focus, c = this.ctx.camera?.position, q = this.q;
    for (const h of this.list) { const a = f ? this.dist(h, f) : 1e3, e = c ? Math.hypot(this.dist(h, c), Math.max(0, c.y - (h.b.y || 0) - 8)) : 1e3; h.near = this.focus?.buildingId === h.b.id; h.d = h.near ? -1 : Math.min(e, a + 6); h.di = h.near ? -1 : Math.min(a, e); }
    const near = this.list.filter((h) => h.state === 'built').sort((a, b) => a.di - b.di).slice(0, q.maxInner), site = this.list.filter(busy).sort((a, b) => a.d - b.d).slice(0, 2);
    for (const h of this.list) this.lodOf(h, q, busy(h) ? site.includes(h) && h.d < Math.max(24, q.shell * 0.7) : near.includes(h) && (h.near || h.di < q.inner), near);
    if (f) for (const j of this.jobs) if (j.kind === 'make') j.h.d = Math.hypot(j.h.b.x - f.x, j.h.b.z - f.z); this.updateCells(); this.jobs.sort((a, b) => a.h.d - b.h.d || 0);
  }
  lodOf(h, q, wantInner, near) {
    if (h.cell && (h.state !== 'built' || h.next || h.hold)) { h.inCell = false; h.cell.st.cut[h.slot] = GONE; }
    if (h.state === 'plot') { if (h.shell || h.inner || h.tilesMesh || h.q_shell) { this.dropInner(h); this.drop(h, 'tiles'); this.drop(h, 'shell'); } h.g.visible = false; return; } h.g.visible = !h.draft;
    if (h.d < q.shell && !h.shell && !h.q_shell) this.job(h, 'shell', this.shellJob(h)); if (h.d > q.shell * 1.7 && h.shell && !h.inner) { this.drop(h, 'shell'); if (h.glassGeo) { h.glassGeo.dispose(); h.glassGeo = null; } }
    if (q.tiles && h.shell && h.d < q.tiles && !h.hasTiles && !h.q_tiles) this.job(h, 'tiles', this.tileJob(h)); if (h.hasTiles && h.d > q.tiles * 1.4) this.drop(h, 'tiles');
    if (wantInner && h.shell && !h.inner && !h.q_inner) this.job(h, 'inner', this.innerJob(h)); if (h.inner && !wantInner && !h.draft && (h.di > q.inner * 1.5 + 1 || (h.di > 2 && !near?.includes(h)))) this.dropInner(h);
    const full = !!h.shell && h.d < q.shell * 1.12, solid = full && (h.inner || h.d < q.solid || busy(h)); if (h.shell) { h.shell.visible = full; h.shell.castShadow = solid; } if (h.cell && h.state === 'built' && !h.next && !h.hold) { h.inCell = !full && !!h.cell.mesh && !h.cell.dirty && h.d > q.cell * (h.inCell ? 0.92 : 1); h.cell.st.cut[h.slot] = h.inCell ? NONE : GONE; } h.far.visible = !solid && !h.inCell; h.far.material = full ? shadowOnly : busy(h) ? this.cutMat(h) : h.matOut; h.far.customDepthMaterial = busy(h) ? this.depth(h) : undefined; h.far.receiveShadow = !full; if (h.tilesMesh) h.tilesMesh.visible = full;
    if (h.near && h.inner && !h.q_furn && h.furn.length < h.b.levels.length) this.queueFurniture(h);
    if (busy(h) && h.d < q.shell * 1.6 && !h.frame) { const m = new Mesher(5000); m.seed = 3; buildFrame(m, h.plan); h.frame = this.mesh(h, m.build(), this.cutMat(h), 'frame', true); if (h.frame) h.frame.customDepthMaterial = this.depth(h); }
  }
  runJobs(ms) {
    const t0 = performance.now(), E = (this.est ||= {}); while (this.jobs.length) { const j = this.jobs[0]; let r; const t1 = performance.now(); if (t1 > t0 && t1 - t0 + (E[j.kind] || 0) > Math.max(ms, 1)) break; // the next step would not fit any more
      try { r = j.gen.next(); if (this.prof) { const d = performance.now() - t1, k = this.prof[j.kind] ||= [0, 0, 0]; k[0] = Math.max(k[0], d); k[1] += d; k[2]++; } const q = performance.now() - t1; E[j.kind] = Math.max(q, (E[j.kind] || 0) * 0.97); } catch (e) { console.error('buildings:', j.h.b.id, j.kind, e); r = { done: true }; } if (r.done) { this.jobs.shift(); if (j.kind === 'furn' || j.kind === 'cell') j.h['q_' + j.kind] = false; if (j.kind === 'shell') this._lod = 0; } if (performance.now() - t0 > ms || r.value === 'heavy') break; }
  }
  flush() { for (let i = 0; i < 6; i++) { this.updateLod(); for (const h of [...this.list]) if (h.next) this.stepDraft(h); while (this.jobs.length) this.runJobs(1e9); } }

  // ---- building sites, repainting -------------------------------------------------------------------------------------
  /** progress01 = how much of the current work is done: construction 0 → bare ground, 1 → finished; demolition 0 → intact, 1 → gone. */
  setBuildingState(id, state, progress01 = 0, styleOverride) {
    const p = clamp(+progress01 || 0, 0, 1), h = this.houses.get(id); this.mem.state.set(id, { state, p, style: { ...this.mem.state.get(id)?.style, ...styleOverride } }); this.distant.want(id); if (!h) return; const goal = state === 'demolition' ? 1 - p : state === 'plot' ? 0 : state === 'built' ? 1 : p;
    if (styleOverride && Object.keys(styleOverride).length) this.repaint(h, styleOverride);
    for (const q of [h, h.next]) if (q) { const was = q.state; q.goal = goal; if (was !== state) { q.state = state; if (!busy({ state: was }) || !busy(q)) q.prog = goal; this.enterState(q); } }
    this._lod = 0;
  }
  getBuildingState(id) { const h = this.houses.get(id); return h ? { state: h.state, progress: h.state === 'demolition' ? 1 - h.goal : h.goal } : null; }
  enterState(h) {
    if (busy(h)) { if (h.furn.length || h.q_furn) { this.dropFurniture(h); } this.setLive(h, true); h.siteP = -1; }
    else { if (h.frame) { h.g.remove(h.frame); h.frame.geometry.dispose(); h.frame = null; } h.st.cut.fill(NONE); h.cur.fill(NONE); h.focusLevel = -1; for (const k of ['glass', 'glass2']) if (h[k]) h[k].visible = true; h.cutBusy = true; if (h.state === 'built' && h.inner) this.queueFurniture(h); }
  }
  dropFurniture(h) { this.jobs = this.jobs.filter((j) => !(j.h === h && j.kind === 'furn')); h.q_furn = false; for (const f of h.furn) { if (this.furniture?.disposeSet) this.furniture.disposeSet(f); h.g.remove(f); } h.furn.length = 0; }
  /** Heights of every cut group for a site that is p done: slab → skeleton → walls → floors → roof → porches. */
  applySite(h) {
    const p = h.prog, cut = h.st.cut, last = h.b.levels.length - 1, ridge = h.ridge ??= Math.max(6, ...(h.plan.roofs?.main.faces().flatMap((f) => f.poly.map((q) => f.pl[0] * q[0] + f.pl[1] * q[1] + f.pl[2])) || [])) + 0.6, W = last + 1;
    for (const g of h.plan.groups.list) {
      let c; if (g.type === 'static') c = p < 0.86 ? 0.26 * smooth(0, 0.12, p) - 0.21 + 0.21 * smooth(0, 0.12, p) : NONE; else if (g.type === 'wall' || g.type === 'inner') { const a = 0.42 + 0.32 * g.level / W + (g.id % 5) * 0.012, e = a + 0.32 / W - 0.05, k = smooth(a, e, p), y1 = Math.min(g.y1, h.b.levels[g.level].y + h.b.levels[g.level].h); c = k <= 0 ? (g.level ? GONE : 0.25 * smooth(0, 0.12, p) - 0.21 * (1 - smooth(0, 0.12, p))) : k >= 1 ? (g.level === last && p < 0.97 ? y1 + (ridge - y1) * smooth(0.76, 0.95, p) : NONE) : (g.level ? g.fy : 0.25) + (y1 - (g.level ? g.fy : 0.25)) * k; }
      else if (g.type === 'slab') c = p > 0.42 + 0.32 * (g.level - 0.25) / W ? NONE : GONE; else if (g.type === 'roof') { const y = h.b.levels[last].y + h.b.levels[last].h - 0.7; c = p < 0.78 ? GONE : p >= 0.975 ? NONE : y + (ridge + 2.2 - y) * smooth(0.78, 0.97, p); } else if (g.type === 'stack') c = p < 0.45 ? 0.2 : p > 0.97 ? NONE : 0.2 + (ridge + 1.6) * smooth(0.45, 0.95, p); else c = p > 0.9 ? NONE : GONE;
      cut[g.id] = h.cur[g.id] = c;
    }
    cut[FRAME] = p < 0.1 ? GONE : p > 0.955 ? GONE : (ridge + 0.3) * smooth(0.1, 0.42, p); for (const k of ['glass', 'glass2']) if (h[k]) h[k].visible = p > 0.88; for (let i = 0; i < MAXL; i++) h.st.lamps[i * 4 + 3] = 0; h.siteP = p;
  }
  /** New colours: a second copy of the house is built in time slices and replaces the old one when it is complete. */
  repaint(h, style) {
    const S = { ...(h.next?.b || h.b).style }; let diff = false; for (const k of ['wallColor', 'roofColor', 'doorColor', 'trimColor', 'shutterColor']) if (style[k] && style[k] !== S[k]) { S[k] = style[k]; diff = true; } if (!diff) return;
    const b = { ...(h.next?.b || h.b), style: S }; if (style.doorColor) b.doors = (b.doors || []).map((d) => (d.kind === 'entry' && d.color ? { ...d, color: style.doorColor } : d)); this.draft(h, b, h.next?.fresh);
  }
  /** A second copy of the house grows next to the old one; fresh = another plan, the furniture of the old house does not move over. */
  draft(h, b, fresh = false) {
    if (h.next) this.retire(h.next); const n = (h.next = this.makeHouse(b)); n.draft = true; n.fresh = fresh; n.g.visible = false; n.state = h.state; n.prog = h.prog; n.goal = h.goal; n.d = h.d; n.di = h.di; if (busy(n)) this.enterState(n);
  }
  stepDraft(h) { // called while h.next exists
    const n = h.next; n.d = h.d; n.di = h.di; n.near = h.near; this.lodOf(n, this.q, !!h.inner); if (this.jobs.some((j) => j.h === n) || (h.shell && !n.shell) || (h.inner && !n.inner) || (h.hasTiles && !n.hasTiles && this.q.tiles && h.d < this.q.tiles)) return;
    n.draft = false; h.next = null; if (h.cell) { n.cell = h.cell; n.slot = h.slot; n.cell.slots[n.slot] = n; n.cell.dirty = true; h.cell = null; } n.g.visible = h.g.visible; this.bind(n); if (n.fresh) { for (const q of h.plan.roomList) if (this.rooms.get(q.id)?.h === h) this.rooms.delete(q.id); for (const q of h.plan.doors.values()) if (this.doors.get(q.id)?.h === h) this.doors.delete(q.id); this.dropFurniture(h); } n.focusLevel = h.focusLevel; n.live = !h.live; this.setLive(n, h.live); n.open = h.open; n.st.uOpen.value = h.open; for (let i = 0; i < n.plan.groups.list.length; i++) n.plan.groups.list[i].lower = h.plan.groups.list[i]?.lower;
    for (const f of h.furn) { h.g.remove(f); n.g.add(f); this.bindWallItems(n, f, f.userData.level); n.furn.push(f); } h.furn.length = 0; this.list[this.list.indexOf(h)] = n; this.houses.set(n.b.id, n); if (busy(n)) this.applySite(n); else this.applyCut(n, true); if (h.hold) this.unhold(n); this.retire(h); this._lod = 0; if (!n.furn.length && n.inner) this.queueFurniture(n);
  }
  retire(h) { this.jobs = this.jobs.filter((j) => j.h !== h); this.dropInner(h); this.drop(h, 'tiles'); this.drop(h, 'shell'); h.glassGeo?.dispose(); h.frame?.geometry.dispose(); h.far.geometry.dispose(); for (const l of h.outLights || []) l?.remove?.(); for (const l of h.smoke || []) l?.remove?.(); this.smokePoints = (this.smokePoints || []).filter((s) => s.h !== h); h.state = 'plot'; for (const k of ['matOut', 'matCut', 'matIn', 'matGlass', 'matDepth']) h[k]?.dispose(); h.g.removeFromParent(); }

  // ---- state ----------------------------------------------------------------------------------------------------------
  setDoor(id, open01) { this.mem.door.set(id, clamp(+open01 || 0, 0, 1)); const d = this.doors.get(id); if (d) { d.d.target = clamp(+open01 || 0, 0, 1); d.h.doorsMove = true; } }
  setLight(roomId, on) { this.mem.light.set(roomId, !!on); const r = this.rooms.get(roomId); if (r) { r.set = !!on; } this.furniture?.setLight?.(roomId, !!on); }
  setObject(id, st) { if (this.furniture) this.furniture.setObject?.(id, st); else this.pending.push([id, st]); }
  setQuality(q) { this.quality = q; this.q = Q[q] || Q.medium; this._lod = 0; for (const h of this.list) if (h.hasTiles && !this.q.tiles) this.drop(h, 'tiles'); this.furniture?.setQuality?.(q); this.blocks.setQuality(q); this.warmUp(); }
  setFocus(f, cam) { if (cam) this.cam.copy(cam); else if (this.ctx.camera) this.cam.copy(this.ctx.camera.position); const id = f?.buildingId ?? null; if (id !== (this.focus?.buildingId ?? null)) this._lod = 0; this.blocks.setFocus(id, f?.level); this.focus = id && this.houses.has(id) ? { buildingId: id, level: f.level || 0 } : null; }
  buildingAt(x, z) { for (const h of this.list) { if (h.state !== 'built') continue; const dx = x - h.b.x, dz = z - h.b.z; if (dx * dx + dz * dz > h.R * h.R * 2) continue; const lx = dx * h.cos - dz * h.sin, lz = dx * h.sin + dz * h.cos; if (inPoly(h.b.levels[0].outline, lx, lz)) return { id: h.b.id, buildingId: h.b.id, level: h.b.levels.length - 1 }; } return this.blocks.at(x, z); }
  setLive(h, on) { if (h.live === on) return; h.live = on; const m = on ? this.cutMat(h) : h.matOut; if (h.shell) h.shell.material = m; if (h.tilesMesh) h.tilesMesh.material = m; }

  /** Decide which walls sink; hysteresis keeps an orbiting camera from flickering. */
  chooseWalls(h, level) {
    const F = this.ctx.focus, dx = this.cam.x - h.b.x, dz = this.cam.z - h.b.z, cx = dx * h.cos - dz * h.sin, cz = dx * h.sin + dz * h.cos; let fx = 0, fz = 0; if (F) { const ex = F.x - h.b.x, ez = F.z - h.b.z; fx = clamp(ex * h.cos - ez * h.sin, -h.b.w / 2 - 2, h.b.w / 2 + 2); fz = clamp(ex * h.sin + ez * h.cos, -h.b.d / 2 - 2, h.b.d / 2 + 2); }
    let ux = cx - fx, uz = cz - fz; const l = Math.hypot(ux, uz) || 1; ux /= l; uz /= l;
    for (const g of h.plan.groups.list) {
      if (g.type === 'wall' || g.type === 'stack') { if (g.type === 'wall' && g.level !== level) { g.lower = false; continue; } const s = g.n[0] * ux + g.n[1] * uz; g.lower = g.lower ? s > 0.1 : s > 0.26; }
      else if (g.type === 'inner') { if (g.level !== level) { g.lower = false; continue; } const s = g.n[0] * ux + g.n[1] * uz; if (Math.abs(s) < (g.lower ? 0.2 : 0.34)) { g.lower = false; continue; } const t = ((g.cx - fx) * g.n[0] + (g.cz - fz) * g.n[1]) / s, hx = fx + ux * t - g.cx, hz = fz + uz * t - g.cz, along = Math.abs(-hx * g.n[1] + hz * g.n[0]); g.lower = t > (g.lower ? -0.35 : 0.05) && t < 9 && along < g.half + (g.lower ? 2.4 : 1.6); }
    }
  }
  targetOf(h, g, f) {
    if (f < 0) return NONE; const fy = h.b.levels[f].y; switch (g.type) {
      case 'static': return NONE; case 'roof': return GONE; case 'slab': return g.level > f ? GONE : NONE;
      case 'wall': case 'inner': return g.level > f ? GONE : g.level < f ? NONE : g.lower ? fy + STUB : fy + 2.79;
      case 'stack': return g.lower ? fy + STUB : fy + 2.79;
      case 'att': return g.level > f ? (g.keep ?? GONE) : g.level < f ? NONE : g.W && h.plan.groups.list[g.W].lower ? (g.keep ?? GONE) : NONE;
    } return NONE;
  }
  applyCut(h, instant, dt = 0) {
    if (busy(h)) { h.siteP = -1; return; }
    const f = h.focusLevel, L = h.plan.groups.list, cut = h.st.cut; let moving = false;
    for (const g of L) {
      const T = this.targetOf(h, g, f); let c = h.cur[g.id]; if (c === T) continue; const y1 = g.y1 ?? 12, y0 = (g.y0 ?? 0) - 0.02; if (instant) c = T; else { const sp = Math.max(1, y1 - y0) / 0.25 * dt; if (c === NONE) c = y1 + 0.02; if (c === GONE) c = y0; const to = T === NONE ? y1 + 0.02 : T === GONE ? y0 : T; c = Math.abs(to - c) <= sp ? T : c + Math.sign(to - c) * sp; if (c !== T) moving = true; } h.cur[g.id] = c; cut[g.id] = c;
    }
    h.cutBusy = moving; h.plan.lampPos?.slice(0, MAXL).forEach((p, i) => { h.st.lamps[i * 4 + 3] = cut[p.g] < p[1] ? 0 : 1; }); for (const s of h.furn) { const lv = s.userData.level; s.visible = f < 0 || lv === f || (lv < f && this.quality === 'high'); for (const q of s.userData.hung || []) q.c.visible = !(f >= 0 && lv === f && (q.g ? q.g.lower : true)); }
  }
  furnitureShadows(h) { const f = h.focusLevel; if (h.furnShadow === f) return; h.furnShadow = f; for (const s of h.furn) for (const c of s.children) if (c.isMesh) { c.userData.cast ??= c.castShadow; c.castShadow = c.userData.cast && s.userData.level === f; } }
  update(dt) {
    dt = clamp(dt || 0, 0, 0.1); plantSeason(); this.signs.upload(); if (this.warm && --this.warm.frames < 0) this.unwarm(); this.tick++; if ((this._lod -= dt) <= 0) { this._lod = 0.25; this.updateLod(); } if (this.jobs.length) { const ms = this.ctx.perf ? this.ctx.perf.slice('buildings', this.jobs[0].h.d < 45 ? Math.max(6, this.q.ms) : this.q.ms, !!this.jobs[0].h.near) : this.q.ms; if (ms > 0) { const t = performance.now(); this.runJobs(Math.min(ms, 3)); this.ctx.perf?.done('buildings', performance.now() - t); } }
    const lamps = G.lamps.value, dtNow = dt;
    for (const h of [...this.list]) {
      if (h.hold && !h.next && (h.hold -= dtNow) <= 0) this.unhold(h); if (h.next) { this.stepDraft(h); if (!this.list.includes(h)) continue; } if (h.state === 'plot') continue; if (!h.shell && !busy(h)) { if ((h.i + this.tick) % 16) continue; dt = dtNow * 16; } else dt = dtNow; // distant houses take turns
      if (busy(h)) { if (h.prog !== h.goal) h.prog = Math.abs(h.goal - h.prog) < dt * 0.05 ? h.goal : h.prog + (h.goal - h.prog) * Math.min(1, dt * 1.6); if (h.prog !== h.siteP) this.applySite(h); h.open = 1; h.st.uOpen.value = h.inner ? 1 : 0; continue; }
      this.live1(h, this.focus?.buildingId === h.b.id && h.inner ? Math.min(this.focus.level, h.b.levels.length - 1) : -1, dt, lamps);
    }
    this.blocks.update(dtNow); this.blocks.late(); this.real?.update(dtNow); this.distant.update(dtNow);
    this.furniture?.update?.(dt);
  }
  /** Cutaway, open panes, doors and lights of one house; f = storey in view or -1. */
  live1(h, f, dt, lamps) {
    if (f !== h.focusLevel) { h.focusLevel = f; h.cutBusy = true; } if (f >= 0) { this.setLive(h, true); this.chooseWalls(h, f); this.applyCut(h, false, dt); } else if (h.cutBusy) { this.applyCut(h, false, dt); }
    this.furnitureShadows(h);
    if (h.inner) { if (h.open < 1) { h.open = Math.min(1, h.open + dt * 3); this.setLive(h, true); } h.st.uOpen.value = h.open; }
    if (h.doorsMove) { let mv = false; for (const d of h.plan.doorList) { const t = d.second ? h.plan.doors.get(d.id).target : d.target; if (d.cur !== t) { const s = dt / 0.32; d.cur = Math.abs(t - d.cur) <= s ? t : d.cur + Math.sign(t - d.cur) * s; mv = mv || d.cur !== t; const e = d.cur * d.cur * (3 - 2 * d.cur); h.st.doors[d.i * 4 + 2] = d.a * e; } } h.doorsMove = mv; }
    let attic = 0; for (const r of h.plan.roomList) { const q = this.rooms.get(r.id), on = q.set !== undefined ? q.set : lamps > 0.5 && (r.hash ??= rng(r.id)()) < 0.62, v = q.on + ((on ? 1 : 0) - q.on) * Math.min(1, dt * 7); if (Math.abs(v - q.on) > 1e-4 || q.on !== h.st.rooms[r.i * 4 + 3]) { q.on = Math.abs(v - (on ? 1 : 0)) < 0.004 ? (on ? 1 : 0) : v; h.st.rooms[r.i * 4 + 3] = q.on; for (const d of r.doors) h.st.doors[d.i * 4 + 3] = q.on; } if (r.level) attic = Math.max(attic, q.on); } h.st.rooms[27 * 4 + 3] = attic * 0.8; if (h.cell) { let k = 0; for (const r of h.plan.roomList) k += h.st.rooms[r.i * 4 + 3]; h.cell.st.rooms[h.slot * 4 + 3] = k / Math.max(1, h.plan.roomList.length); }
  }
  stats() { const o = { draws: 0, tris: 0, shells: 0, tiles: 0, inner: 0, jobs: this.jobs.length }; for (const h of this.list) { if (h.shell) o.shells++; if (h.tilesMesh) o.tiles++; if (h.inner) o.inner++; h.g.traverse((m) => { if (m.isMesh && m.visible && m.geometry.index) { o.draws++; o.tris += m.geometry.index.count / 3; } }); } if (this.blocks.mat) o.blocks = this.blocks.stats(); return o; }
  dispose() { this.blocks.dispose(); this.real?.dispose(); this.distant.dispose(); this.unwarm(); for (const m of this.warmMats || []) if (m !== shadowOnly) m.dispose(); for (const c of this.cells.values()) if (c.mesh) { c.mesh.geometry.dispose(); c.mat.dispose(); } for (const h of this.list) { if (h.next) this.retire(h.next); this.retire(h); } this.tex.albedo.dispose(); this.tex.normal.dispose(); this.signs.dispose(); this.group.removeFromParent(); }
}
