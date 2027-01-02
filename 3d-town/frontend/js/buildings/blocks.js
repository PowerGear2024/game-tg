/**
 * The 601 apartment blocks (CONTRACT §24). One batch for everything near and at middle distance, one instanced mesh for the far city, an opened section with real rooms.
 *   setFar(list)       compact records of the whole city (index.json `blocks`): 1 draw, ≤ 30 triangles a house, walls baked from the same geometry as the near view
 *   add(rec) / remove(id)   houses of the loaded chunks; detail is built in portions by distance
 *   setFocus(id, level)     storey of the player; the section comes from ctx.focus. Interior = one section of one storey, on the stairs also the neighbour storey
 */
import * as THREE from 'three';
import { G, clamp } from '../lib/shared.js';
import { makeState, makeMaterial, MAXG } from './material.js';
import { Mesher } from './mesher.js';
import { makePlan, enter } from './plan.js';
import { L } from './textures.js';
import { buildInterior, doorUnit, doorPose } from './interior.js';
import { Signs } from './signs.js';
import { shade } from './facade.js';
import { place, TYPES, units, unitAt, applyOver } from './expand.js';
import { context, reserveSigns, buildBlock, storey, toFace, openings, niches, pane, seedOf, BASE, STO, HD } from './blockface.js';
import { makeBlockMaterial, makeBakeMaterial, makeFarMaterial, BU, OPEN, FRAME, TINT } from './blockmat.js';

const Q = { // near = full facade within (m), mid = simple geometry within, detail of near; page = vertices of one buffer; units = opened sections; door = a street door this close gets its real room; tris = budget of near + mid all around, nearest houses first (the camera sees about half)
  low: { near: 26, mid: 85, tris: 66000, D: 1, page: 60000, units: 2, door: 4, tile: 128 },
  medium: { near: 40, mid: 120, tris: 135000, D: 2, page: 130000, units: 2, door: 7, tile: 160 },
  high: { near: 55, mid: 160, tris: 320000, D: 2, page: 260000, units: 3, door: 9, tile: 256 },
};
const COST = { center: [980, 510, 285], center2: [680, 390, 176], stalin: [700, 395, 192], khru: [440, 260, 130], panel: [325, 212, 136] }; // triangles of one section and storey: near D 2, near D 1, mid
const HOUSES = 160, ROWS = 6, NONE = 1e4, _m = new THREE.Matrix4(), _f = new THREE.Frustum(), _s = new THREE.Sphere(), _c = new THREE.Color(), ATT = [['position', 'pos', 3], ['normal', 'nor', 4], ['aUv', 'uv', 2], ['aCol', 'col', 4], ['aMeta', 'meta', 4]];

/** One buffer for many houses, drawn with a single multi-draw call and culled house by house. Space is given back and used again; three's own BatchedMesh can only append. */
export class Page extends THREE.BatchedMesh {
  constructor(verts, mat) {
    super(HOUSES, verts, verts * 2, mat); this.sortObjects = false; this.frustumCulled = false; this.castShadow = this.receiveShadow = true; this.name = 'blocks'; this.matrixAutoUpdate = false;
    const m = new Mesher(8); m.quad([0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 1, 1]); this.dummy = this.addGeometry(m.build()); this.ids = []; this.freeV = [[4, verts - 4]]; this.freeI = [[6, verts * 2 - 6]]; this.used = 0;
  }
  take(list, n) { for (let i = 0; i < list.length; i++) if (list[i][1] >= n) { const s = list[i][0]; list[i][0] += n; if (!(list[i][1] -= n)) list.splice(i, 1); return s; } return -1; }
  give(list, s, n) { let i = 0; while (i < list.length && list[i][0] < s) i++; list.splice(i, 0, [s, n]); if (i + 1 < list.length && s + n === list[i + 1][0]) { list[i][1] += list[i + 1][1]; list.splice(i + 1, 1); } if (i && list[i - 1][0] + list[i - 1][1] === s) { list[i - 1][1] += list[i][1]; list.splice(i, 1); } }
  /** Copies a house in; null when there is no room. */
  put(m) {
    if (this.used >= HOUSES) return null; const n = m.n, k = m.ni, v = this.take(this.freeV, n); if (v < 0) return null; const x = this.take(this.freeI, k); if (x < 0) { this.give(this.freeV, v, n); return null; }
    for (const [name, a, q] of ATT) { const t = this.geometry.attributes[name]; t.array.set(m[a].subarray(0, n * q), v * q); t.addUpdateRange(v * q, n * q); t.needsUpdate = true; }
    const I = this.geometry.index, src = m.idx; for (let i = 0; i < k; i++) I.array[x + i] = src[i] + v; I.addUpdateRange(x, k); I.needsUpdate = true;
    const box = new THREE.Box3(); let a = 1e9, b = 1e9, c = 1e9, d = -1e9, e = -1e9, f = -1e9; for (let i = 0, p = m.pos; i < n * 3; i += 3) { if (m.meta[i / 3 * 4 + 2] > 191) continue; a = Math.min(a, p[i]); d = Math.max(d, p[i]); b = Math.min(b, p[i + 1]); e = Math.max(e, p[i + 1]); c = Math.min(c, p[i + 2]); f = Math.max(f, p[i + 2]); } box.min.set(a, b, c); box.max.set(d, e, f);
    const gi = { vertexStart: v, vertexCount: n, reservedVertexCount: n, indexStart: x, indexCount: k, reservedIndexCount: k, start: x, count: k, boundingBox: box, boundingSphere: box.getBoundingSphere(new THREE.Sphere()), active: true };
    let g = this._geometryInfo.findIndex((q, i) => i !== this.dummy && !q.active); if (g < 0) { g = this._geometryCount++; this._geometryInfo.push(gi); } else this._geometryInfo[g] = gi; const inst = this.addInstance(g); this.setMatrixAt(inst, _m.identity()); this.used++; const h = { page: this, g, inst, v, n, x, k }; this.ids.push(h); return h;
  }
  free(h) { this.ids.splice(this.ids.indexOf(h), 1); this.deleteInstance(h.inst); this._geometryInfo[h.g].active = false; this.give(this.freeV, h.v, h.n); this.give(this.freeI, h.x, h.k); this.used--; }
}

export class Blocks {
  constructor(B) {
    this.B = B; this.ctx = B.ctx; this.group = new THREE.Group(); this.group.name = 'blocks'; B.group.add(this.group); this.q = Q[B.quality] || Q.medium; this.list = new Map(); this.pages = []; this.units = []; this.focus = null; this.t = 0; this.cache = new Map(); this.parts = null; this.peak = 0;
  }
  start() { if (this.mat) return; const { B } = this; this.signs = new Signs(false, this.ctx.renderer, 1024); this.signs.inUse = (id) => { const h = this.list.get(id); return !!h && (h.lod === 0 || h.want === 0); }; reserveSigns(this.signs); this.tex = { ...B.tex, blockSign: this.signs.texture }; this.mat = makeBlockMaterial(this.tex, 'block'); this.matClip = makeBlockMaterial(this.tex, 'clip'); this.depthClip = clipDepth(); this.warm = 0; B.warmUp?.(); }
  setParts(p) { this.parts = p; this.start(); }
  /** Materials for the first frames, so that nothing is compiled during the game. */
  warmMats(st) { if (!this.mat) return []; return [this.mat, this.matClip, makeBlockMaterial(this.tex, 'cut', st)]; }

  warmMesh(g, mat) { const o = new THREE.BatchedMesh(1, 8, 12, mat); o.addInstance(o.addGeometry(g)); o.perObjectFrustumCulled = false; if (mat === this.matClip) o.customDepthMaterial = this.depthClip; return o; }

  // ---- the far city --------------------------------------------------------------------------------------------------
  setFar(list) { this.start(); for (const b of list) this.farAdd(b); }
  farAdd(b) {
    this.far ||= { recs: [], at: new Map(), free: [] }; const R = this.far; if (R.at.has(b.id)) return; const i = R.free.length ? R.free.pop() : R.recs.length, h = BASE + STO * b.floors; R.recs[i] = { b, x: b.x, y: (b.y || 0) + h / 2, z: b.z, r: Math.hypot(b.w / 2, h / 2 + 2, 6.5), hidden: false, tile: this.tileOf(b) }; R.at.set(b.id, i); R.dirty = true;
  }
  tileOf(b) { const S = b.style, k = `${S.family}|${S.variant || 0}|${b.type}`; this.tiles ||= { keys: new Map(), done: 0, ready: { value: 0 }, tex: { value: null } }; let i = this.tiles.keys.get(k); if (i === undefined) { i = this.tiles.keys.size; this.tiles.keys.set(k, i); this.tiles.redo = true; } return i; }
  farBuild() {
    const R = this.far, n = R.recs.length, cap = Math.max(16, Math.ceil(n / 64) * 64), hex = (c) => parseInt(c.slice(1), 16); R.dirty = false;
    if (!R.mesh || R.cap < cap) {
      R.cap = cap; R.data?.dispose(); R.data = new THREE.DataTexture(new Float32Array(cap * 16), 4, cap, THREE.RGBAFormat, THREE.FloatType); R.geo?.dispose(); R.geo = farGeometry(cap); R.mat?.dispose(); if (!this.tiles.tex.value) this.tiles.tex.value = blankTiles(); R.mat = makeFarMaterial(R.data, this.tiles, ROWS);
      if (R.mesh) { R.mesh.geometry = R.geo; R.mesh.material = R.mat; } else { R.mesh = new THREE.Mesh(R.geo, R.mat); R.mesh.name = 'blocks-far'; R.mesh.frustumCulled = false; R.mesh.receiveShadow = false; R.mesh.castShadow = false; this.group.add(R.mesh); }
    }
    const a = R.data.image.data; R.recs.forEach((q, i) => { if (!q) return; const { b } = q, S = b.style, co = { center: 0.5, center2: 0.34, stalin: 0.74 }[S.family] ?? 0.04; a.set([b.x, b.y || 0, b.z, b.rotY || 0, b.w, BASE + STO * b.floors, b.floors, b.entrances, hex(/^center/.test(S.family) ? shade(S.wallColor || '#d8c6a0', 0.88) : S.wallColor || '#d8c6a0'), hex(S.family === 'panel' || S.family === 'khru' ? '#b4b2ab' : S.trimColor || '#f0e6d0'), hex(S.roof === 'hip' ? S.roofColor || '#5d6468' : '#7b7d7e'), q.tile * 2, co, S.roof === 'hip' ? (S.family === 'stalin' ? 1.7 : 2.3) : 0, seedOf(b.id), 0], i * 16); }); R.data.needsUpdate = true; R.force = true;
  }
  /** Which far houses are in view: writes their numbers; changes nothing when the picture did not change. */
  farCull(cam) {
    const R = this.far; if (!R) return; if (R.dirty) this.farBuild(); _m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); _f.setFromProjectionMatrix(_m); const ids = R.geo.attributes.aId, a = ids.array; let n = 0, ch = R.force; for (let i = 0; i < R.recs.length; i++) { const q = R.recs[i]; if (!q || q.hidden) continue; _s.center.set(q.x, q.y, q.z); _s.radius = q.r; if (!_f.intersectsSphere(_s)) continue; if (a[n] !== i) { a[n] = i; ch = true; } n++; }
    R.geo.instanceCount = n; R.mesh.visible = n > 0; if (ch) { ids.clearUpdateRanges(); ids.addUpdateRange(0, Math.max(1, n)); ids.needsUpdate = true; R.force = false; }
  }
  /** Walls of one section of every kind of house, drawn once into a texture array from the near geometry. */
  *bakeJob() {
    const T = this.tiles, tw = this.q.tile, th = Math.round(tw / 4) * ROWS, n = T.keys.size * 2; T.redo = false; yield; const rt = new THREE.WebGLArrayRenderTarget(tw, th, n, { format: THREE.RGBAFormat, type: THREE.UnsignedByteType, depthBuffer: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false }); rt.texture.anisotropy = Math.min(4, this.ctx.renderer.capabilities.getMaxAnisotropy());
    const mat = (this.bakeMat ||= makeBakeMaterial(this.B.tex)), scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(0, 1, 1, 0, -20, 20), mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat); mesh.frustumCulled = false; scene.add(mesh); const R = this.ctx.renderer, warm = new Mesher(8); warm.quad([0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 1, 1]); mesh.geometry = warm.build(); { // build the program with the real target, without waiting for it
      const old = R.getRenderTarget(); let ok = false; R.setRenderTarget(rt, 0); try { R.compileAsync(scene, cam).then(() => { ok = true; }, () => { ok = true; }); } catch { ok = true; } R.setRenderTarget(old); for (let i = 0; i < 600 && !ok; i++) yield 'heavy'; }
    const all = [...T.keys.keys()];
    for (const [i, key] of all.entries()) {
      const [family, variant, type] = key.split('|'), w = TYPES[type].w, b = { id: 'tile ' + key, x: 0, y: 0, z: 0, rotY: 0, type, w, entrances: 1, floors: 5, style: { family, variant: +variant, wallColor: '#ffffff', trimColor: { khru: '#d9d6cc', panel: '#f2f3f0' }[family] || '#f2e9d6', roof: 'flat', roofColor: '#6d7073', balcony: true } };
      for (const side of [0, 1]) {
        const m = new Mesher(9000), C = context(b, this.parts.templates, 1, { bake: true, cache: this.cache }); C.seed = 11 + i;
        for (let row = 0; row < ROWS; row++) { m.push().move(0, row * STO - 0, 0); if (row === 5) { m.push(); m.y = [0, 1, 0]; const g = m.group; m.group = 254; m.mat(C.lay, '#ffffff'); m.aux = C.pat; m.quad([0, 0, 0], [w, 0, 0], [w, STO, 0], [0, STO, 0], [0, 0, 11, STO]); m.aux = 0; if (/^center|stalin/.test(family)) { m.x = [w / 11, 0, 0]; niches(m, C, 11); m.x = [1, 0, 0]; } m.group = g; m.pop(); } else { const n0 = m.n; storey(m, C, side, 0, row, 0); clampRow(m, n0, row * STO, w); } m.pop(); } yield;
        const geo = m.build(); mesh.geometry.dispose(); mesh.geometry = geo; cam.left = 0; cam.right = w; cam.bottom = 0; cam.top = ROWS * STO; cam.updateProjectionMatrix(); const old = R.getRenderTarget(), sh = R.shadowMap.autoUpdate, tone = R.toneMapping, ac = R.autoClear; R.shadowMap.autoUpdate = false; R.autoClear = true; if (i === all.length - 1 && side) rt.texture.generateMipmaps = true; R.setRenderTarget(rt, i * 2 + side); R.render(scene, cam); R.setRenderTarget(old); R.shadowMap.autoUpdate = sh; R.toneMapping = tone; R.autoClear = ac; yield 'heavy';
      }
    }
    mesh.geometry.dispose(); const o = this.tiles.rt; T.rt = rt; T.tex.value?.isDataArrayTexture && T.tex.value.dispose(); T.tex.value = rt.texture; T.ready.value = 1; o?.dispose();
  }

  // ---- houses of the loaded chunks -----------------------------------------------------------------------------------
  has(id) { return this.list.has(id); }
  add(rec) { const b = rec.compact || rec; if (rec.parts && !this.parts) this.setParts(rec.parts); this.start(); if (this.list.has(b.id)) return; if (!this.parts?.templates) throw new Error('buildings: setParts({templates, arch}) must come before apartment blocks'); this.list.set(b.id, { b, id: b.id, over: b.over, lod: 2, want: 2, slot: null, d: 1e3, cos: Math.cos(b.rotY || 0), sin: Math.sin(b.rotY || 0), own: !this.far?.at.has(b.id) }); this.farAdd(b); this.t = 0; }
  remove(id) { const h = this.list.get(id); if (!h) return; this.cancel(h); this.release(h); for (const u of [...this.units]) if (u.block === h) this.dropUnit(u); this.list.delete(id); this.signs.release(h.b); if (this.focus?.id === id) this.focus = null; const R = this.far, i = R.at.get(id); if (h.own) { R.at.delete(id); R.recs[i] = null; R.free.push(i); } else R.recs[i].hidden = false; }
  cancel(h) { this.B.jobs = this.B.jobs.filter((j) => j.h !== h); h.q_blk = false; }
  release(h) { if (h.slot) { const p = h.slot.page; p.free(h.slot); h.slot = null; if (!p.used) { this.group.remove(p); p.geometry.dispose(); p.dispose(); this.pages.splice(this.pages.indexOf(p), 1); } } h.lod = 2; }
  dist(h, x, z, y = -1e3) { const dx = x - h.b.x, dz = z - h.b.z, lx = Math.abs(dx * h.cos - dz * h.sin) - h.b.w / 2, lz = Math.abs(dx * h.sin + dz * h.cos) - HD; return Math.hypot(Math.max(0, lx), Math.max(0, lz), Math.max(0, y - (h.b.y || 0) - STO * h.b.floors)); }
  *detail(h, lod) {
    const m = (this.spare?.pop() || new Mesher(12000)); m.n = m.ni = 0; m.seed = 77; m.stack.length = 0; m.o = [0, 0, 0]; m.x = [1, 0, 0]; m.y = [0, 1, 0]; m.z = [0, 0, 1]; const C = context(h.b, this.parts.templates, lod === 0 ? this.q.D : 0, { signs: this.signs, cache: this.cache }); yield* buildBlock(m, C); yield;
    let s = null; for (const p of this.pages) if ((s = p.put(m))) break; if (!s) { yield; const p = new Page(Math.max(this.q.page, m.n + 8, Math.ceil(m.ni / 2) + 8), this.clipOn ? this.matClip : this.mat); if (this.clipOn) p.customDepthMaterial = this.depthClip; this.pages.push(p); this.group.add(p); yield; s = p.put(m); } h.tris = m.ni / 3; (this.spare ||= []).length < 2 && this.spare.push(m);
    this.release(h); h.slot = s; h.lod = lod; this.far.recs[this.far.at.get(h.id)].hidden = true; this.t = 0; yield 'heavy';
  }
  lod() {
    const f = this.ctx.focus, c = this.ctx.camera?.position, q = this.q; for (const h of this.list.values()) {
      const a = f ? this.dist(h, f.x, f.z) : 1e3, e = c ? this.dist(h, c.x, c.z, c.y) : 1e3; h.a = a; h.d = Math.min(e, a + 6); }
    const near = [...this.list.values()].sort((p, r) => p.d - r.d); let left = q.tris, most = q.tris * 0.6; for (const h of near) {
      const k = (l) => (h.lod <= l ? 1.12 : 1), c = (COST[h.b.style.family] || COST.center), n = h.b.floors * h.b.entrances * (h.b.type === 'B' ? 1 : 0.8), c0 = c[q.D === 2 ? 0 : 1] * n, c1 = c[2] * n; h.want = h.d < q.near * k(0) && (c0 < most * k(0) || h.a < 8) ? 0 : h.d < q.mid * k(1) && c1 < left * k(1) ? 1 : 2; if (h.want === 0) { most -= c0; left -= c0; } else if (h.want === 1) left -= c1; else if (h.d < q.mid) left = Math.min(left, c1); // nothing behind a house that did not fit
      if (h.q_blk && h.job !== h.want) this.cancel(h); if (h.want === 2) { if (h.slot) { this.release(h); this.far.recs[this.far.at.get(h.id)].hidden = false; } } else if (h.want !== h.lod && !h.q_blk) { h.job = h.want; const self = this; this.B.job(h, 'blk', (function* () { yield* self.detail(h, h.job); h.q_blk = false; })()); }
    }
    if (this.tiles?.redo && this.parts?.templates && !this.q_bake) { this.q_bake = true; const self = this, h = { b: { id: 'tiles' }, d: 70 }; this.B.job(h, 'bake', (function* () { yield* self.bakeJob(); self.q_bake = false; })()); }
  }

  // ---- opened section ------------------------------------------------------------------------------------------------
  setFocus(id, level) { this.focus = id && this.list.has(id) ? { id, level: clamp(level | 0, 0, this.list.get(id).b.floors - 1) } : null; return !!this.focus; }
  wanted() {
    const f = this.ctx.focus, out = []; if (!f) return out; if (this.focus) { const h = this.list.get(this.focus.id), n = this.focus.level, e = unitAt(h.b, f.x, f.z), [lx, lz] = local(h, f.x, f.z), xs = -h.b.w / 2 + TYPES[h.b.type].w * (e + 0.5) + TYPES[h.b.type].xs, y = f.y - (h.b.y || 0) - BASE - n * STO; out.push([h, e, n]); if (Math.abs(lx - xs) < 1.6 && lz > 0) { const up = [h, e, n + 1], dn = [h, e, n - 1], o = y > 1.2 ? [up, dn] : lx > xs && n ? [dn, up] : [up, dn]; for (const q of o) if (q[2] >= 0 && q[2] < h.b.floors) out.push(q); } return out.slice(0, this.q.units); }
    let best = null; for (const h of this.list.values()) { if (h.a > this.q.door) continue; const [lx, lz] = local(h, f.x, f.z); if (lz < HD - 0.5) continue; for (let e = 0; e < h.b.entrances; e++) for (const o of openings(this.ctxOf(h), e, 0, 0)) if (o.kind === 'door') { const x = -h.b.w / 2 + e * TYPES[h.b.type].w + (o.x0 + o.x1) / 2, d = Math.hypot(lx - x, lz - HD); if (d < this.q.door && (!best || d < best.d)) best = { d, h, e }; } } if (best) out.push([best.h, best.e, 0]); return out;
  }
  ctxOf(h) { return (h.C ||= context(h.b, this.parts.templates, 2, { signs: this.signs, cache: this.cache })); }
  stepUnits(dt) {
    if ((this.ut = (this.ut || 0) - dt) <= 0) { this.ut = 0.15; const w = this.wanted(); for (const u of [...this.units]) { const i = w.findIndex((q) => q[0] === u.block && q[1] === u.e && q[2] === u.f); if (i < 0 && !(this.focus && u === this.shown && !this.ready(w[0]))) { if ((u.idle = (u.idle || 0) + 1) > (this.units.length > this.q.units ? 0 : 8)) this.dropUnit(u); } else u.idle = 0; } for (const [h, e, f] of w) if (!this.units.some((u) => u.block === h && u.e === e && u.f === f)) { this.makeUnit(h, e, f); break; } }
    this.swapStale(); const lamps = G.lamps.value, c = this.focus && this.ctx.focus, F0 = c && this.list.get(this.focus.id), e = F0 ? unitAt(F0.b, c.x, c.z) : -1; let show = F0 ? this.units.find((u) => u.block === F0 && u.e === e && u.f === this.focus.level && u.ok && !u.wait) : null; if (F0 && !show && this.shown?.block === F0 && this.units.includes(this.shown)) show = this.shown; this.shown = show;
    for (const u of this.units) { const on = u === show, only = !show && u.f === 0 && u.ok && !u.wait; u.g.visible = on || only; if (u.outer) u.outer.visible = on; if (!u.ok) continue; u.near = on; u.d = u.di = on ? -1 : 2; this.B.live1(u, on ? 0 : -1, dt, lamps); }
    const k = show || this.units.find((u) => u.ok && !u.wait && u.f === 0), b = k?.block.b, on = !!k; if (on) BU.clip.value.set(show ? (b.y || 0) + BASE + show.f * STO - 0.02 : NONE, k.f === 0 ? k.e + 1 : -1); else BU.clip.value.set(NONE, -1);
    const slot = on ? k.block.slot : null; if (slot !== this.marked) { if (this.marked?.page.ids.includes(this.marked)) this.marked.page.setMatrixAt(this.marked.inst, _m.identity()); if (slot) slot.page.setMatrixAt(slot.inst, _m.makeTranslation(0, OPEN, 0)); this.marked = slot; }
    if (on !== !!this.clipOn) { this.clipOn = on; for (const p of this.pages) { p.material = on ? this.matClip : this.mat; p.customDepthMaterial = on ? this.depthClip : undefined; } }
  }
  /** The record of a house changed (flats rebuilt or furnished by their owners: rec.over): opened sections are built anew beside the old ones and swapped when complete. */
  setRecord(rec) {
    const c = rec.compact || rec, h = this.list.get(c.id); if (!h) return false; const old = h.over || {}, now = c.over || {}, sig = (o) => (o ? o.v ?? JSON.stringify(o) : ''); h.over = now; h.b = { ...h.b, over: now }; h.C = null; const at = new Set(); for (const [no, e, f] of units(h.b)) if (old[no] !== now[no] || sig(old[no]) !== sig(now[no])) at.add(e * 100 + f);
    for (const u of [...this.units]) if (u.block === h && at.has(u.e * 100 + u.f) && !u.stale) { if (u.wait) { const o = this.units.find((q) => q.next === u); this.dropUnit(u); if (o) { o.next = this.makeUnit(h, u.e, u.f); o.next.wait = true; continue; } } u.stale = true; u.next = this.makeUnit(h, u.e, u.f); u.next.wait = true; } return true;
  }
  swapStale() { for (const u of [...this.units]) { const n = u.next; if (!n || !n.ok || (this.B.furniture && !n.furn.length && n.b.furniture.length)) continue; n.wait = false; if (this.shown === u) this.shown = n; this.dropUnit(u); } }
  ready(w) { return !!w && this.units.some((u) => u.block === w[0] && u.e === w[1] && u.f === w[2] && u.ok); }
  makeUnit(block, e, f) {
    const { B } = this, b = block.b, T = TYPES[b.type], dx = -b.w / 2 + T.w * (e + 0.5), out = { doors: [], furniture: [], lights: [], supports: [], colliders: [], interact: [], stairs: [] }, lv = { level: 0, y: BASE, h: 2.8, outline: [[-T.w / 2, -HD], [T.w / 2, -HD], [T.w / 2, HD], [-T.w / 2, HD]], rooms: [], walls: [], holes: [] }, ct = `e${e + 1}f${f}`, tpl = this.parts.templates;
    place(tpl[`core${b.type}_${f === 0 ? 'ground' : f === b.floors - 1 ? 'top' : 'mid'}`], b.id, ct, ct, 0, BASE, 0, lv, out); for (const [no, e2, f2, name] of units(b)) if (e2 === e && f2 === f) place(tpl[name], b.id, name[0] + no, ct, 0, BASE, 0, lv, out); if (b.over) for (const [no, e2, f2] of units(b)) if (e2 === e && f2 === f && b.over[no]) applyOver(out, lv.rooms, b.id, no, b.over[no], dx, (b.y || 0) + f * STO, 0);
    const rec = { id: `${b.id}@${ct}`, x: b.x + dx * block.cos, z: b.z - dx * block.sin, y: (b.y || 0) + f * STO, rotY: b.rotY || 0, w: T.w, d: HD * 2, style: { family: 'modern', wall: 'panel', wallBase: 'none', wallColor: b.style.wallColor, trimColor: '#e9e4d8', roof: 'flat', windowStyle: 'plain' }, levels: [lv], features: [], ...out, stairs: [] };
    const g = new THREE.Group(); g.position.set(rec.x, rec.y, rec.z); g.rotation.y = rec.rotY; g.updateMatrixWorld(true); g.visible = false; this.group.add(g); const plan = makePlan(rec), st = makeState();
    const u = { block, e, f, b: rec, plan, st, g, i: 0, cos: block.cos, sin: block.sin, R: 11, state: 'built', prog: 1, goal: 1, cur: new Float32Array(MAXG).fill(NONE), focusLevel: -1, live: true, lights: [], furn: [], glow: new Float32Array(28), d: f, di: 1, near: false, unit: true };
    plan.doorList.forEach((d) => { const p = doorPose(d), i = d.i * 4; st.doors[i] = p.x; st.doors[i + 1] = p.z; d.a = p.a; d.cur = 0; d.target = 0; }); plan.roomList.forEach((r) => { const l = r.light, q = r.rects[0], i = r.i * 4; st.rooms[i] = l ? l.x : (q[0] + q[2]) / 2; st.rooms[i + 1] = l ? l.y : 2.6; st.rooms[i + 2] = l ? l.z : (q[1] + q[3]) / 2; r.doors = plan.doorList.filter((d) => lv.walls.some((w) => w.room === r.id && w.openings.some((o) => o.door === d.id))); });
    B.bind(u); this.units.push(u); B.job(u, 'unit', this.unitJob(u, block, e, f)); return u;
  }
  *unitJob(u, block, e, f) {
    const { B } = this, b = block.b, P = u.plan, T = TYPES[b.type], C = this.ctxOf(block), m = new Mesher(14000), g = new Mesher(300), id = u.b; m.seed = 5; yield* buildInterior(m, g, P); yield; stairwell(m, T.xs, f, b.floors); yield;
    for (const W of P.facades) for (const o of W.openings) if (o.door) { const D = P.doors.get(o.door), A = P.rooms.get(o.room); if (!D) continue; enter(m, W); m.flags = 0; doorUnit(m, g, D, o, -0.11, Math.cos(D.rotY) * W.dx - Math.sin(D.rotY) * W.dz < 0, A ? A.i : 27); m.pop(); m.flags = 0; }
    const geo = m.build(); yield; u.matIn = makeMaterial(this.tex, u.st, 'inner', true); u.inner = B.mesh(u, geo, u.matIn, 'inner', true); u.inner.customDepthMaterial = B.depth(u); u.matGlass = B.glassMat(u.st); const ig = g.build(); if (ig) { u.glass2 = B.mesh(u, ig, u.matGlass, 'glass2', false); u.glass2.renderOrder = 2; }
    // outer walls of this section and storey, sinking with the inner ones; glass of the shop fronts; slab over the closed rest of the house
    const mo = new Mesher(9000), ms = new Mesher(400), U = { C: { ...C, W: T.w }, sides: [0, 1, 2, 3] }, wg = (s) => P.facades.find((W) => W.n[1] === (s === 0 ? 1 : s === 1 ? -1 : 0) && W.n[0] === (s === 2 ? -1 : s === 3 ? 1 : 0))?.g || 0, room = (o) => { const un = o.part.startsWith('core') ? `${b.id}/${o.room}~e${e + 1}f${f}` : (() => { const q = C.at.get(e * 100 + f).find((v) => v.name === o.part); return q.name[0] === 'F' ? `${b.id}/${q.no}/${o.room}` : `${b.id}/${o.room}~${q.no}`; })(); return P.rooms.get(un)?.i ?? 27; };
    for (const s of U.sides) { toFace(mo, U.C, s); mo.group = wg(s); mo.flags = 0; if (s < 2) storey(mo, U.C, s, e, f, 0, { room }); else { mo.aux = 0; mo.mat(C.lay, C.wall); mo.quad([0, f ? 0 : -0.7, 0], [HD * 2, f ? 0 : -0.7, 0], [HD * 2, STO, 0], [0, STO, 0]); } mo.pop(); if (s === 0 && f === 0) for (const o of openings(C, e, 0, 0)) if (o.shop && o.kind === 'window') { toFace(ms, U.C, 0); ms.group = wg(0); pane(ms, o.x0, o.y0, o.x1, o.y1, -0.1, FRAME.SHOP + 8 * TINT.DARK, 0.4, room(o)); ms.pop(); } yield; }
    mo.group = 0; mo.flags = 0; mo.aux = 0; mo.ao = 1; mo.mat(L.PLAIN, '#5b554c'); const dx = -b.w / 2 + T.w * (e + 0.5), X0 = -b.w / 2 - dx, X1 = b.w / 2 - dx, y = BASE - 0.03, S = (x0, z0, x1, z1) => { if (x1 - x0 > 0.01) mo.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]); }; S(X0, -HD, -T.w / 2, HD); S(T.w / 2, -HD, X1, HD); if (f) { const a = T.xs - 1.4, c = T.xs + 1.4; S(-T.w / 2, -HD, a, HD); S(c, -HD, T.w / 2, HD); S(a, -HD, c, 0.24); S(a, 3.7, c, HD); }
    u.matOut = makeBlockMaterial(this.tex, 'cut', u.st); u.outer = B.mesh(u, mo.build(), u.matOut, 'outer', true); if (u.outer) { u.outer.customDepthMaterial = B.depth(u); u.outer.visible = false; } u.panes = B.mesh(u, ms.build(), u.matOut, 'panes', false); void id; u.open = 1; u.st.uOpen.value = 1; u.innerTris = m.ni / 3; B.registerInside(u); B.queueFurniture(u); B.applyCut(u, true); u.ok = true;
  }
  dropUnit(u) { const { B } = this; if (u.next) u.next.wait = false; B.jobs = B.jobs.filter((j) => j.h !== u); B.dropInner(u); for (const k of ['outer', 'panes']) if (u[k]) { u.g.remove(u[k]); u[k].geometry.dispose(); } for (const k of ['matIn', 'matOut', 'matGlass', 'matDepth', 'matCut']) u[k]?.dispose(); u.g.removeFromParent(); for (const r of u.plan.roomList) if (B.rooms.get(r.id)?.h === u) B.rooms.delete(r.id); for (const d of u.plan.doors.values()) if (B.doors.get(d.id)?.h === u) B.doors.delete(d.id); this.units.splice(this.units.indexOf(u), 1); if (this.shown === u) this.shown = null; }

  // ---- frame ---------------------------------------------------------------------------------------------------------
  update(dt) {
    if (!this.mat) return; const h = this.ctx.env?.hour ?? 20, lamps = G.lamps.value, late = h > 21 || h < 6 ? clamp(h > 21 ? (h - 21) / 3 : h < 5 ? 1 : 6 - h, 0, 1) : 0, L4 = BU.lit.value; L4.set(lamps > 0.02 ? 0.62 - 0.5 * late : 0, lamps > 0.02 ? 0.96 : 0, lamps > 0.02 ? (h > 21.5 || h < 7 ? 0.4 : 1) : 0, 0);
    this.signs.upload(1); if ((this.t -= dt) <= 0) { this.t = 0.25; this.lod(); } if (this.list.size) this.stepUnits(dt);
  }
  late() { if (this.far && this.ctx.camera) { this.ctx.camera.updateMatrixWorld(); this.farCull(this.ctx.camera); } }
  setQuality(q) { const o = this.q; this.q = Q[q] || Q.medium; if (o === this.q || !this.mat) return; for (const h of this.list.values()) { this.cancel(h); this.release(h); const i = this.far.at.get(h.id); this.far.recs[i].hidden = false; } if (o.tile !== this.q.tile && this.tiles) this.tiles.redo = true; this.t = 0; }
  at(x, z) { for (const h of this.list.values()) { const [lx, lz] = local(h, x, z); if (Math.abs(lx) < h.b.w / 2 && Math.abs(lz) < HD) return { id: h.id, buildingId: h.id, level: h.b.floors - 1 }; } return null; }
  stats() { const o = { near: 0, mid: 0, far: this.far?.geo?.instanceCount || 0, pages: this.pages.length, units: this.units.length, tris: 0, vram: 0 }; for (const h of this.list.values()) if (h.slot) { h.lod ? o.mid++ : o.near++; o.tris += h.tris; } for (const p of this.pages) for (const k in p.geometry.attributes) o.vram += p.geometry.attributes[k].array.byteLength; for (const p of this.pages) o.vram += p.geometry.index.array.byteLength; o.vram = +(o.vram / 1e6).toFixed(1); return o; }
  dispose() { for (const u of [...this.units]) this.dropUnit(u); for (const id of [...this.list.keys()]) this.remove(id); const R = this.far; if (R?.mesh) { R.mesh.removeFromParent(); R.geo.dispose(); R.mat.dispose(); R.data.dispose(); } this.tiles?.rt?.dispose(); this.bakeMat?.dispose(); this.mat?.dispose(); this.matClip?.dispose(); this.depthClip?.dispose(); this.signs?.dispose(); this.group.removeFromParent(); }
}
function local(h, x, z) { const dx = x - h.b.x, dz = z - h.b.z; return [dx * h.cos - dz * h.sin, dx * h.sin + dz * h.cos]; }
/** Balconies and pediments may reach out of their row of the tile: cut them at its edges. */
function clampRow(m, n0, y0, w) { for (let i = n0; i < m.n; i++) { const a = i * 3; m.pos[a + 1] = Math.min(y0 + STO, Math.max(y0, m.pos[a + 1])); m.pos[a] = Math.min(w, Math.max(0, m.pos[a])); } }
function blankTiles() { const t = new THREE.DataArrayTexture(new Uint8Array([168, 168, 168, 255]), 1, 1, 1); t.needsUpdate = true; return t; }
/** Unit house: walls, cornice ring, roof. aKind = (1 on gable faces, 1 on outer edge of the ring, 0, part). */
function farGeometry(cap) {
  const P = [], N = [], K = [], I = [], q = (a, b, c, d, n, k) => { const s = P.length / 3; for (const p of [a, b, c, d]) { P.push(p[0], p[1], p[2]); N.push(...n); K.push(...(typeof k === 'function' ? k(p) : k)); } I.push(s, s + 1, s + 2, s, s + 2, s + 3); };
  for (const s of [1, -1]) { q([-s, 0, s], [s, 0, s], [s, 1, s], [-s, 1, s], [0, 0, s], [0, 0, 0, 0]); q([s, 0, s], [s, 0, -s], [s, 1, -s], [s, 1, s], [s, 0, 0], [1, 0, 0, 0]); }
  const o = [0, 1, 0, 1], i = [0, 0, 0, 1]; for (const s of [1, -1]) { q([-s, 0, s], [s, 0, s], [s, 1, s], [-s, 1, s], [0, 0, s], o); q([s, 0, s], [s, 0, -s], [s, 1, -s], [s, 1, s], [s, 0, 0], o); // front of the ring, then its underside
    const u = (a, b, n) => { const t = P.length / 3; for (const [p, k] of [[a, i], [b, i], [b, o], [a, o]]) { P.push(p[0], 0, p[2]); N.push(0, -1, 0); K.push(...k); } void n; I.push(t, t + 1, t + 2, t, t + 2, t + 3); }; u([-s, 0, s], [s, 0, s]); u([s, 0, s], [s, 0, -s]); }
  for (const s of [1, -1]) { q([-s, 0, s], [s, 0, s], [s, 1, s], [-s, 1, s], [0, 0, s], [0, 0, 0, 2]); const t = P.length / 3; for (const p of [[s, 0, s], [s, 0, -s], [s, 1, 0]]) { P.push(...p); N.push(s, 0, 0); K.push(1, 0, 0, 2); } I.push(t, t + 1, t + 2); }
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('aKind', new THREE.Float32BufferAttribute(K, 4)); g.setIndex(I); const a = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aId', a); g.instanceCount = 0; return g;
}
/** Shadow of the batch without the part of the opened house that is cut away. */
function clipDepth() {
    const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }); m.onBeforeCompile = (sh) => { Object.assign(sh.uniforms, { uClip: BU.clip }); sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n varying vec3 vLoc; flat varying float vOpen;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vLoc = transformed; \n#ifdef USE_BATCHING\n vOpen = batchingMatrix[3].y > 0.0002 ? 1.0 : 0.0;\n#else\n vOpen = 0.0;\n#endif\n'); sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n varying vec3 vLoc; flat varying float vOpen; uniform vec2 uClip;').replace('#include <map_fragment>', 'if (vOpen > 0.5 && vLoc.y > uClip.x) discard;'); }; m.customProgramCacheKey = () => 'blkclipdepth'; return m;
}

/** Concrete staircase: the flights up from this storey and the ones that come from below. */
function stairwell(m, xs, f, n) {
  m.flags = 0; m.group = 0; m.aux = 0; m.ao = 1; const conc = '#b4b0a6', step = '#a39f95', run = (x, z0, dir, y0) => { // 8 steps of 0.28 x 0.1875
    for (let i = 0; i < 8; i++) { const a = z0 + dir * i * 0.28, b = a + dir * 0.28, y = y0 + (i + 1) * 0.1875; m.mat(L.PLASTER, step, 0.03); m.box(x - 0.65, y - 0.1875, Math.min(a, b), x + 0.65, y, Math.max(a, b), { skip: 'b' + (dir > 0 ? 'f' : 'k') }); }
    m.mat(L.PAINT, conc); const z1 = z0 + dir * 2.24, lo = [[x - 0.65, y0 - 0.12, z0], [x + 0.65, y0 - 0.12, z0], [x + 0.65, y0 + 1.38, z1], [x - 0.65, y0 + 1.38, z1]]; dir > 0 ? m.quad(lo[0], lo[1], lo[2], lo[3]) : m.quad(lo[1], lo[0], lo[3], lo[2]);
    const rx = x + (x < xs ? 0.62 : -0.62); m.mat(L.PLAIN, '#4c5a55'); for (let i = 0; i <= 8; i += 1) { const z = z0 + dir * (i * 0.28), y = y0 + i * 0.1875; m.box(rx - 0.01, y, z - 0.01, rx + 0.01, y + 0.9, z + 0.01, { skip: 'tb' }); } m.mat(L.WOOD, '#7a3c2a'); m.beam([rx, y0 + 0.92, z0], [rx, y0 + 2.42, z1], 0.06, 0.04, [1, 0, 0], { bevel: 0 }); };
  const pair = (y) => { run(xs - 0.72, 3.7, -1, y); m.mat(L.PLASTER, conc); m.box(xs - 1.39, y + 1.36, 0.27, xs + 1.39, y + 1.5, 1.46, {}); run(xs + 0.72, 1.46, 1, y + 1.5); }; if (f < n - 1) pair(BASE);
  if (f > 0) { pair(BASE - STO); const x0 = xs - 1.4, x1 = xs + 1.4, y0 = BASE - STO, y1 = BASE - 0.02; m.mat(L.PAINT, '#c3cbb9'); m.quad([x0, y0, 0.25], [x1, y0, 0.25], [x1, y1, 0.25], [x0, y1, 0.25], undefined, 0.5, 0.9); m.quad([x0, y0, HD - 0.2], [x0, y0, 0.25], [x0, y1, 0.25], [x0, y1, HD - 0.2], undefined, 0.5, 0.9); m.quad([x1, y0, 0.25], [x1, y0, HD - 0.2], [x1, y1, HD - 0.2], [x1, y1, 0.25], undefined, 0.5, 0.9); m.mat(L.PLASTER, conc); m.quad([x0, y0, HD - 0.2], [x1, y0, HD - 0.2], [x1, y0, 0.25], [x0, y0, 0.25], undefined, 0.5, 0.5); }
  if (f === n - 1) { m.mat(L.PLAIN, '#4c5a55'); for (let i = 0; i <= 9; i++) m.box(xs - 1.36 + i * 0.148, BASE, 3.65, xs - 1.34 + i * 0.148, BASE + 0.95, 3.67, { skip: 'tb' }); m.mat(L.WOOD, '#7a3c2a'); m.box(xs - 1.39, BASE + 0.95, 3.63, xs - 0.02, BASE + 1.0, 3.69); }
}
