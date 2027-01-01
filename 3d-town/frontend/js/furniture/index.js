/**
 * Furniture (CONTRACT §7). buildRoomSet(building, level) → one Object3D in building-local coordinates:
 *   ≤6 draw calls (opaque, two-sided leaves/cloth, glass, contact shadows, fx sprites), whatever the number of items.
 * Doors, lids, clock hands, fish, lamp glow… are vertex ranges of the merged mesh rewritten on the CPU only while they move,
 * so stateful pieces cost no extra draw calls.
 * Wall-hung / ceiling pieces are represented by empty proxy children: userData {wallHung|ceiling:true, itemId, kind, room, w,h,d};
 * toggling proxy.visible hides that piece inside the merged mesh.
 * setObject(id, state): {on} lamps/tv/computer/stove/taps/fire/washer/coffee machine…, {open} fridge/wardrobe/chest/oven…, {up} car_lift, {broken}.
 *   A room id ("house_07/living") or setLight(roomId,on) switches all lamps of that room.
 */
import * as THREE from 'three';
import { G, rng } from '../lib/shared.js';
import { Kit } from './kit.js';
import { createMaterials } from './materials.js';
import { KINDS } from './kinds/index.js';
import { look } from './looks.js';

const WALL = new Set(['picture', 'mirror', 'curtains', 'kitchen_wall', 'hood', 'clock_wall', 'blackboard', 'notice_board', 'route_board', 'towel_rail']);
const CEIL = new Set(['pendant', 'chandelier', 'ceiling_lamp']);
const LAMPS = new Set([...CEIL, 'floor_lamp', 'table_lamp']);
const BREAK = { tv: .4, computer: .3, stove: .9, fridge: 1.5, washing_machine: .8, coffee_machine: .4, oven_tall: 1.4, vending: 1.6, shop_fridge: 1.7, kitchen_sink: 0, bath_sink: 0, sink_utility: 0, treadmill: 1 };
const SIZED = new Set(['picture', 'mirror', 'curtains', 'rug']); // built at their real size, never stretched
const TG = ['o', 'd', 'g'];
const num = (v) => (v === true ? 1 : v ? Math.min(1, +v || 0) : 0);

/** state object → 0..1 value per animation key */
function keysOf(kind, s, auto) {
  s = s || {};
  let on = s.on ?? s.active ?? s.running ?? s.lit ?? s.playing, open = s.open;
  if (kind === 'fireplace' && on === undefined) on = auto;
  if (s.broken) on = 0;
  if (open === undefined && on !== undefined && ['fridge', 'wardrobe', 'chest', 'toy_chest', 'locker', 'medicine_cabinet'].includes(kind)) open = on;
  const up = s.up ?? s.raised ?? (kind === 'car_lift' ? on ?? 1 : 0);
  return { on: num(on), open: num(open), oven: num(s.oven ?? (kind === 'stove' ? 0 : on)), up: num(up), broken: num(s.broken), off: 1 - num(on) };
}

export class Furniture {
  constructor(ctx) {
    this.ctx = ctx; this.catalog = ctx.catalog.furniture || ctx.catalog; this.group = new THREE.Group(); this.group.name = 'furniture';
    this.quality = ctx.quality || 'medium'; this.mats = createMaterials(this.quality, Math.min(8, ctx.renderer?.capabilities.getMaxAnisotropy() || 4));
    this.tpl = new Map(); this.sets = new Set(); this.items = new Map(); this.states = new Map(); this.rooms = new Map(); this.hour = null; this.auto = 0; this.dusk = G.lamps.value > .5; this._t = 0;
  }
  setQuality(q) { this.quality = q; for (const s of this.sets) for (const m of s.root.children) if (m.isMesh && m.userData.shade) m.castShadow = q !== 'low'; }
  setClock(c) { this.hour = c?.hour ?? c; }

  // ---- templates ---------------------------------------------------------------------------------------------------
  template(...a) { const g = this.templateSliced(...a); let r; do r = g.next(); while (!r.done); return r.value; }
  /** The same in small steps: the shape, its bounds, then one material group after the other. */
  * templateSliced(kind, variant = 0, color, color2, opt = '', size = null, art) {
    const L = look(kind, variant, color, color2), key = `${kind}|${variant}|${L.c || ''}|${L.c2 || ''}|${L.w || ''}|${opt}|${size ? size.join() : ''}|${art ?? ''}|${this.quality[0]}`;
    let t = this.tpl.get(key); if (t) return t;
    const K = KINDS[kind], [W, H, D] = size || (({ w, h, d }) => [w, h, d])(this.catalog[kind] || { w: .5, h: .5, d: .5 });
    const k = new Kit({ low: .6, medium: .82 }[this.quality] || 1, rng(kind + variant)), v = Math.abs(variant | 0);
    if (K) { const parts = K(k, { W, H, D, v, c: L.c, c2: L.c2, w: L.w, art, opt, r: k.r }); if (parts?.next) yield* parts; } else { console.warn('furniture: unknown kind', kind); k.wood().box(0, 0, 0, W, H, D, .02); }
    if (BREAK[kind] !== undefined) { const y = BREAK[kind] || H * .8; k.sprite('broken', 9, 0, y - .15, D * .3, W * .8, .5); k.sprite('broken', 1, 0, y, 0, W * .8, .8, { color: '#6a6660' }); }
    yield; // bounds of everything except loose decor
    const skip = {}; for (const p of k.parts) if (p.decor) for (const g in p.rg) (skip[g] = skip[g] || []).push(p.rg[g]);
    const lo = [9, 9, 9], hi = [-9, -9, -9];
    for (const g of TG) { const P = k.b[g].p, sk = skip[g] || []; for (let i = 0; i < P.length; i += 3) { if (sk.some((r) => i / 3 >= r[0] && i / 3 < r[1])) continue; for (let a = 0; a < 3; a++) { const q = P[i + a]; if (q < lo[a]) lo[a] = q; if (q > hi[a]) hi[a] = q; } } }
    const over = [Math.max(hi[0] - W / 2, -W / 2 - lo[0]), Math.max(hi[1] - H, -lo[1]), Math.max(hi[2] - D / 2, -D / 2 - lo[2])].map((x) => +x.toFixed(4));
    // safety: handles etc. sticking out a little are absorbed by an affine squeeze into the catalogue box (the back stays on the wall)
    const box = [[-W / 2, W / 2], [0, H], [-D / 2, D / 2]], F = box.map(([a, e], i) => { const l = Math.min(a, lo[i]), h = Math.max(e, hi[i]), s = (e - a) / (h - l); return [s, a - l * s]; }), fit = F.some((q) => q[0] < .9999);
    const ao = !WALL.has(kind) && !CEIL.has(kind);
    t = { kind, key, b: {}, parts: k.parts, fx: k.fx, shadows: k.shadows, lights: k.lights, anim: k.anim, over, lo, hi, W, H, D, tris: 0 };
    for (const g of TG) {
      const b = k.b[g]; if (!b.p.length) continue; yield; const n = b.p.length / 3;
      for (let i = 0; i < n; i++) {
        const y = b.p[i * 3 + 1]; if (fit) for (let a = 0; a < 3; a++) b.p[i * 3 + a] = b.p[i * 3 + a] * F[a][0] + F[a][1];
        if (ao && g !== 'g' && y < .32 && !b.s[i * 4 + 2]) { const f = .72 + .28 * Math.sqrt(Math.max(0, y) / .32); b.c[i * 4] *= f; b.c[i * 4 + 1] *= f; b.c[i * 4 + 2] *= f; }
      }
      t.b[g] = { p: new Float32Array(b.p), n: new Int8Array(b.n), t: new Float32Array(b.t), c: new Uint8Array(b.c), s: new Uint8Array(b.s), i: new Uint32Array(b.i), n0: n }; t.tris += b.i.length / 3;
    }
    if (fit) { for (const p of t.parts) if (p.pivot && !p.fish) p.pivot = p.pivot.map((q, a) => q * F[a][0] + F[a][1]); for (const f of t.fx) f.q = f.q.map((q) => q.map((e, a) => e * F[a][0] + F[a][1])); }
    this.tpl.set(key, t); return t;
  }
  _tplFor(f, relY) { return this.template(...this._tplArgs(f, relY)); }
  _tplArgs(f, relY) {
    let opt = ''; if (f.kind === 'tv' && relY > .75) opt = 'wall';
    let size = null, art; const q = (x, m) => Math.round(x * m) / m;
    if (SIZED.has(f.kind) && f.w) size = [q(f.w, 10), q(f.h, 100), f.kind === 'rug' ? q(f.d, 10) : q(f.d, 100)];
    if (f.kind === 'picture' || f.kind === 'car_lift') { let h = 0; for (const ch of f.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0; art = h % 12; }
    return [f.kind, f.variant || 0, f.color, f.color2, opt, size, art];
  }

  // ---- sets --------------------------------------------------------------------------------------------------------
  /** Time-sliced variant: `yield`s between templates; the return value is the Object3D. */
  * buildRoomSetSliced(building, level) {
    const lv = typeof level === 'object' ? level : (building.levels || []).find((l) => l.level === level) || { level, y: 0 };
    const list = (building.furniture || []).filter((f) => f.level === lv.level);
    for (const f of list) { yield* this.templateSliced(...this._tplArgs(f, f.y - lv.y)); yield; }
    return yield* this._merge(building, lv, list);
  }
  buildRoomSet(building, level) { const g = this.buildRoomSetSliced(building, level); let r; do r = g.next(); while (!r.done); return r.value; }
  /** Generator that only warms the template cache for a building. */
  * prewarm(building) { for (const lv of building.levels || []) for (const f of building.furniture || []) if (f.level === lv.level) { yield* this.templateSliced(...this._tplArgs(f, f.y - lv.y)); yield; } }

  * _merge(building, lv, list) {
    const root = new THREE.Group(); root.name = `furniture:${building.id}:${lv.level}`;
    const recs = list.map((f) => {
      const t = this._tplFor(f, f.y - lv.y), c = Math.cos(f.rotY || 0), s = Math.sin(f.rotY || 0);
      return { f, t, c, s, S: [(f.mirror ? -1 : 1) * (f.w || t.W) / t.W, (f.h || t.H) / t.H, (f.d || t.D) / t.D], base: {}, idx: {}, vis: true, k: {}, anim: [], set: null, fx: null, skip: null };
    });
    // which loose decor is displaced by other items standing on top
    for (const a of recs) {
      if (!a.t.parts.some((p) => p.decor)) continue; const top = a.f.y + a.t.H, bl = [];
      for (const b of recs) if (b !== a && b.f.y > top - .08 && b.f.y < top + .3) {
        const dx = b.f.x - a.f.x, dz = b.f.z - a.f.z, x = (dx * a.c - dz * a.s) * Math.sign(a.S[0]), z = dx * a.s + dz * a.c; if (Math.abs(x) > a.t.W / 2 || Math.abs(z) > a.t.D / 2) continue;
        const q = Math.abs(Math.cos((b.f.rotY || 0) - (a.f.rotY || 0))) > .7; bl.push([x, z, (q ? b.t.W : b.t.D) / 2, (q ? b.t.D : b.t.W) / 2]);
      }
      if (bl.length) { a.skip = new Set(); a.t.parts.forEach((p, i) => { if (p.decor && bl.some((q) => Math.abs(q[0] - p.decor[0]) < q[2] + p.decor[2] && Math.abs(q[1] - p.decor[1]) < q[3] + p.decor[2])) a.skip.add(i); }); }
    }
    const M = {}, set = { root, M, recs, building, lv, seen: -9, clocks: [], hours: null };
    for (const g of TG) {
      let nv = 0, ni = 0; for (const r of recs) if (r.t.b[g]) { nv += r.t.b[g].n0; ni += r.t.b[g].i.length; } if (!nv) continue;
      const P = new Float32Array(nv * 3), N = new Int8Array(nv * 4), T = new Float32Array(nv * 2), C = new Uint8Array(nv * 4), Sf = new Uint8Array(nv * 4), I = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
      let v = 0, q = 0, w = 0;
      for (const r of recs) {
        if ((w += r.t.b[g]?.n0 || 0) > 2500) { w = 0; yield; }
        const b = r.t.b[g]; if (!b) continue; r.base[g] = v; r.idx[g] = [q, b.i.length];
        this._xf(b, 0, b.n0, P, N, v, r, null); T.set(b.t, v * 2); C.set(b.c, v * 4); Sf.set(b.s, v * 4);
        const bi = b.i, fl = r.S[0] < 0; if (!fl) for (let i = 0; i < bi.length; i++) I[q + i] = bi[i] + v; else for (let i = 0; i < bi.length; i += 3) { I[q + i] = bi[i] + v; I[q + i + 1] = bi[i + 2] + v; I[q + i + 2] = bi[i + 1] + v; }
        if (r.skip) for (const pi of r.skip) { const rg = r.t.parts[pi].rg[g]; if (rg) I.fill(v, q + rg[2], q + rg[3]); }
        for (const p of r.t.parts) if (p.lit && p.rg[g]) for (let i = p.rg[g][0]; i < p.rg[g][1]; i++) Sf[(v + i) * 4 + 2] = 0;
        v += b.n0; q += b.i.length;
      }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(N, 4, true)); geo.setAttribute('uv', new THREE.BufferAttribute(T, 2));
      geo.setAttribute('color', new THREE.BufferAttribute(C, 4, true)); geo.setAttribute('surf', new THREE.BufferAttribute(Sf, 4, true)); geo.setIndex(new THREE.BufferAttribute(I, 1));
      const m = M[g] = new THREE.Mesh(geo, this.mats[g]); m.userData.shade = g !== 'g'; m.castShadow = g !== 'g' && this.quality !== 'low'; m.receiveShadow = g !== 'g'; if (g === 'g') m.renderOrder = 2;
    }
    yield; this._shadows(set); yield; this._fx(set); yield;
    // common culling sphere
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, y1 = lv.y; for (const r of recs) { x0 = Math.min(x0, r.f.x - 1.3); x1 = Math.max(x1, r.f.x + 1.3); z0 = Math.min(z0, r.f.z - 1.3); z1 = Math.max(z1, r.f.z + 1.3); y1 = Math.max(y1, r.f.y + r.t.H); }
    const sp = new THREE.Sphere(new THREE.Vector3((x0 + x1) / 2, (lv.y + y1) / 2, (z0 + z1) / 2), Math.hypot(x1 - x0, y1 - lv.y + 1, z1 - z0) / 2);
    for (const g in M) { M[g].geometry.boundingSphere = sp; M[g].name = `furn-${g}`; root.add(M[g]); for (const n in M[g].geometry.attributes) M[g].geometry.attributes[n].owner = set; M[g].geometry.index.owner = set; M[g].onBeforeRender = () => { set.seen = this._t + .5; }; }
    let step = 0; for (const r of recs) {
      if (++step % 12 === 0) yield; r.set = set; const { f } = r; this.items.set(f.id, r); if (f.room) { const a = this.rooms.get(f.room) || []; a.push(r); this.rooms.set(f.room, a); }
      const relY = f.y - lv.y, wall = WALL.has(f.kind) || (f.kind === 'tv' && relY > .75), ceil = CEIL.has(f.kind);
      if (wall || ceil) this._proxy(r, wall, ceil);
      for (const a of r.t.anim || []) if (a.type === 'clock') set.clocks.push(r); else if (a.type === 'fish' || a.type === 'pendulum') r.anim.push({ ...a, free: true });
      r.k = keysOf(f.kind, null, this.auto); for (const k in r.k) r.k[k] = 0; this._apply(r, true);
    }
    root.userData = { furnitureSet: set, buildingId: building.id, level: lv.level, stats: this._stats(M) }; this.sets.add(set); return root;
  }
  _stats(M) { let tris = 0, calls = 0; for (const g in M) { calls++; tris += M[g].geometry.index.count / 3; } return { calls, tris }; }

  /** Transform template vertices [a,b) into the merged arrays; pm = optional part matrix (3x4 row major). */
  _xf(b, a, e, P, N, v, r, pm) {
    const { c, s, S } = r, { x, y, z } = r.f, p = b.p, n = b.n, sx = S[0], sy = S[1], sz = S[2], mx = sx < 0 ? -1 : 1;
    for (let i = a; i < e; i++) {
      let X = p[i * 3], Y = p[i * 3 + 1], Z = p[i * 3 + 2], nx = n[i * 4], ny = n[i * 4 + 1], nz = n[i * 4 + 2];
      if (pm) {
        const q = pm, A = X, B = Y, D = Z, n1 = nx, n2 = ny, n3 = nz; X = q[0] * A + q[1] * B + q[2] * D + q[3]; Y = q[4] * A + q[5] * B + q[6] * D + q[7]; Z = q[8] * A + q[9] * B + q[10] * D + q[11];
        nx = q[0] * n1 + q[1] * n2 + q[2] * n3; ny = q[4] * n1 + q[5] * n2 + q[6] * n3; nz = q[8] * n1 + q[9] * n2 + q[10] * n3;
      }
      X *= sx; Z *= sz; nx *= mx; const o = (v + i) * 3, m = (v + i) * 4;
      P[o] = x + X * c + Z * s; P[o + 1] = y + Y * sy; P[o + 2] = z - X * s + Z * c; N[m] = nx * c + nz * s; N[m + 1] = ny; N[m + 2] = -nx * s + nz * c;
    }
  }
  _shadows(set) {
    const Q = []; for (const r of set.recs) { const relY = r.f.y - set.lv.y; if (relY > .08 || r.f.kind === 'rug' || WALL.has(r.f.kind) || CEIL.has(r.f.kind)) continue; for (const q of r.t.shadows || [[0, 0, r.t.W * .96, r.t.D * .96, .5, .1]]) Q.push([r, q]); }
    if (!Q.length) return; const n = Q.length, P = new Float32Array(n * 12), U = new Float32Array(n * 8), A = new Float32Array(n * 16), I = new Uint16Array(n * 6);
    Q.forEach(([r, [x, z, w, d, a = .5, soft = .1]], i) => {
      const m = soft + .12; [[-1, 1], [1, 1], [1, -1], [-1, -1]].forEach(([sx, sz], j) => {
        const lx = (x * r.S[0]) + sx * (w / 2 + m), lz = z * r.S[2] + sz * (d / 2 + m), o = i * 12 + j * 3; P[o] = r.f.x + lx * r.c + lz * r.s; P[o + 1] = set.lv.y + .023; P[o + 2] = r.f.z - lx * r.s + lz * r.c;
        U[i * 8 + j * 2] = sx * (w / 2 + m); U[i * 8 + j * 2 + 1] = sz * (d / 2 + m); A.set([w / 2, d / 2, a, soft], i * 16 + j * 4);
      }); I.set([0, 1, 2, 0, 2, 3].map((q) => q + i * 4), i * 6);
    });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.BufferAttribute(U, 2)); g.setAttribute('aData', new THREE.BufferAttribute(A, 4)); g.setIndex(new THREE.BufferAttribute(I, 1));
    set.M.shadow = new THREE.Mesh(g, this.mats.shadow); set.M.shadow.renderOrder = 1;
  }
  _fx(set) {
    let n = 0; for (const r of set.recs) n += r.t.fx.length; if (!n) return;
    const P = new Float32Array(n * 12), U = new Float32Array(n * 8), A = new Float32Array(n * 16), C = new Uint8Array(n * 16), E = new Float32Array(n * 8), I = new Uint16Array(n * 6); let i = 0;
    for (const r of set.recs) {
      if (!r.t.fx.length) continue; r.fx = [i, r.t.fx.length];
      for (const f of r.t.fx) {
        for (let j = 0; j < 4; j++) {
          const X = f.q[j][0] * r.S[0], Y = f.q[j][1] * r.S[1], Z = f.q[j][2] * r.S[2], o = i * 12 + j * 3; P[o] = r.f.x + X * r.c + Z * r.s; P[o + 1] = r.f.y + Y; P[o + 2] = r.f.z - X * r.s + Z * r.c;
          let u = j === 1 || j === 2 ? 1 : 0; if (r.S[0] < 0 && f.ori === 2) u = 1 - u; U[i * 8 + j * 2] = u; U[i * 8 + j * 2 + 1] = j > 1 ? 1 : 0;
          A.set([f.type, f.ph + (r.f.x * 3 + r.f.z * 7) % 5, f.w, f.h], i * 16 + j * 4); C.set([...f.color, 0], i * 16 + j * 4); E.set([f.ori, f.p], i * 8 + j * 2);
        } I.set([0, 1, 2, 0, 2, 3].map((q) => q + i * 4), i * 6); i++;
      }
    }
    const g = new THREE.BufferGeometry(); for (const [nm, a, s, q] of [['position', P, 3], ['uv', U, 2], ['aData', A, 4], ['aCol', C, 4, true], ['aExt', E, 2]]) g.setAttribute(nm, new THREE.BufferAttribute(a, s, !!q)); g.setIndex(new THREE.BufferAttribute(I, 1));
    set.M.fx = new THREE.Mesh(g, this.mats.fx); set.M.fx.renderOrder = 3;
  }
  _proxy(r, wall, ceil) {
    const o = new THREE.Object3D(), { f, t } = r; o.name = f.id; o.position.set(f.x, f.y, f.z); o.rotation.y = f.rotY || 0;
    o.userData = { itemId: f.id, kind: f.kind, room: f.room, w: t.W, h: t.H, d: t.D }; if (wall) o.userData.wallHung = true; if (ceil) o.userData.ceiling = true;
    Object.defineProperty(o, 'visible', { get: () => r.vis, set: (v) => this._show(r, !!v), configurable: true, enumerable: true });
    r.set.root.add(o);
  }
  _show(r, v) {
    if (r.vis === v) return; r.vis = v;
    for (const g in r.idx) { const [a, n] = r.idx[g], at = r.set.M[g].geometry.index; if (!v) { r.keep = r.keep || {}; r.keep[g] = r.keep[g] || at.array.slice(a, a + n); at.array.fill(r.base[g], a, a + n); } else at.array.set(r.keep[g], a); this._dirty(at, a, n); }
    this._fxOn(r);
  }
  /** Queue a partial upload; falls back to one full upload when too many ranges pile up (e.g. while culled). */
  _dirty(at, a, n) {
    if (at.fullAt !== undefined && !(at.owner.seen > at.fullAt)) { at.needsUpdate = true; return; } at.fullAt = undefined;
    if (at.updateRanges.length > 48) { at.clearUpdateRanges(); at.fullAt = this._t; } else at.addUpdateRange(a, n);
    at.needsUpdate = true;
  }

  // ---- state -------------------------------------------------------------------------------------------------------
  setObject(id, state) {
    const s = { ...(this.states.get(id) || {}), ...state }; this.states.set(id, s);
    const r = this.items.get(id); if (r) this._apply(r); else if (this.rooms.has(id)) { const on = s.on ?? s.light; if (on !== undefined) this.setLight(id, on); }
  }
  setLight(roomId, on) { this.states.set(roomId, { ...(this.states.get(roomId) || {}), on: !!on }); for (const r of this.rooms.get(roomId) || []) if (LAMPS.has(r.f.kind)) this._apply(r); }
  _state(r) {
    const own = this.states.get(r.f.id); if (!LAMPS.has(r.f.kind) || (own && own.on !== undefined)) return own;
    const room = this.states.get(r.f.room), on = room ? room.on ?? room.light : undefined;
    return { ...own, on: on ?? (this.dusk && (r.luck ??= rng(r.f.room)()) < .62) }; // same evening rule as the room lights in buildings/
  }
  _apply(r, first) {
    const k = keysOf(r.f.kind, this._state(r), this.auto), old = r.k; r.k = k; let fx = first;
    for (const n in k) if (k[n] !== old[n]) fx = true;
    if (!fx) return;
    r.t.parts.forEach((p, pi) => {
      if (p.lit) this._glow(r, p, k[p.name] ?? 0);
      else if (p.key && !(first && !k[p.key])) { let a = r.anim.find((q) => q.pi === pi); if (!a) r.anim.push(a = { pi, t: 0 }); a.to = k[p.key]; if (first) { a.t = a.to; this._pose(r, p, a.t); } }
      else if (p.spin && k[p.spin] && !r.anim.some((q) => q.pi === pi)) r.anim.push({ pi, spin: p.spin, t: 0 });
    });
    this._fxOn(r); this._light(r, k);
  }
  _glow(r, p, v) { for (const g in p.rg) { const at = r.set.M[g].geometry.attributes.surf, b = r.t.b[g], v0 = r.base[g], [a, e] = p.rg[g]; for (let i = a; i < e; i++) at.array[(v0 + i) * 4 + 2] = b.s[i * 4 + 2] * v; this._dirty(at, (v0 + a) * 4, (e - a) * 4); } }
  _fxOn(r) {
    if (!r.fx) return; const at = r.set.M.fx.geometry.attributes.aCol;
    r.t.fx.forEach((f, i) => { const v = r.vis ? (f.group === 'always' ? 1 : r.k[f.group] ?? 0) * f.a * 255 : 0; for (let j = 0; j < 4; j++) at.array[(r.fx[0] + i) * 16 + j * 4 + 3] = v; });
    this._dirty(at, r.fx[0] * 16, r.fx[1] * 16);
  }
  _light(r, k) {
    const want = r.t.lights.filter((l) => k[l.key]); if (!want.length) { r.lh?.forEach((h) => h.h?.remove?.()); r.lh = null; return; } if (r.lh) return;
    const env = this.ctx.env, reg = env?.lights?.registerLight ? env.lights : env; if (!reg?.registerLight) return;
    const b = r.set.building, cb = Math.cos(b.rotY || 0), sb = Math.sin(b.rotY || 0);
    r.lh = want.map((l) => {
      const lx = r.f.x + l.x * r.c + l.z * r.s, lz = r.f.z - l.x * r.s + l.z * r.c;
      const spec = { pos: new THREE.Vector3((b.x || 0) + lx * cb + lz * sb, (b.y || 0) + r.f.y + l.y, (b.z || 0) - lx * sb + lz * cb), color: l.color, intensity: l.intensity, range: l.range, isOn: () => r.k[l.key] > 0 && !!r.set.root.parent, indoor: b.id, group: r.set.root, halo: 0 };
      return { spec, l, h: reg.registerLight(spec) };
    });
  }

  // ---- animation ----------------------------------------------------------------------------------------------------
  /** Pose a movable part: hinge {axis, angle} or slide [x,y,z] scaled by t. */
  _pose(r, p, t, extra) {
    const [px, py, pz] = p.pivot, ang = (p.angle || 0) * t, c = Math.cos(ang), s = Math.sin(ang), o = p.slide || extra || [0, 0, 0], k = p.slide ? t : 1;
    const R = p.axis === 'x' ? [1, 0, 0, 0, c, -s, 0, s, c] : p.axis === 'z' ? [c, -s, 0, s, c, 0, 0, 0, 1] : [c, 0, s, 0, 1, 0, -s, 0, c];
    const m = [R[0], R[1], R[2], px - R[0] * px - R[1] * py - R[2] * pz + o[0] * k, R[3], R[4], R[5], py - R[3] * px - R[4] * py - R[5] * pz + o[1] * k, R[6], R[7], R[8], pz - R[6] * px - R[7] * py - R[8] * pz + o[2] * k];
    this._write(r, p, m);
  }
  _write(r, p, m) {
    for (const g in p.rg) { const A = r.set.M[g].geometry.attributes, b = r.t.b[g], v0 = r.base[g], [a, e] = p.rg[g]; this._xf(b, a, e, A.position.array, A.normal.array, v0, r, m); this._dirty(A.position, (v0 + a) * 3, (e - a) * 3); this._dirty(A.normal, (v0 + a) * 4, (e - a) * 4); }
  }
  _hourNow() { let h = this.hour ?? this.ctx.clock?.hour ?? this.ctx.env?.clock?.hour; if (h == null) { const d = new Date(); h = d.getHours() + d.getMinutes() / 60; } return h; }
  update(dt) {
    this._t++; const time = G.time.value || (this._tm = (this._tm || 0) + dt);
    const auto = G.night.value > .35 || G.winter.value > .5 ? 1 : 0; if (auto !== this.auto) { this.auto = auto; for (const s of this.sets) for (const r of s.recs) if (r.f.kind === 'fireplace') this._apply(r); }
    const dusk = G.lamps.value > .5; if (dusk !== this.dusk) { this.dusk = dusk; for (const s of this.sets) for (const r of s.recs) if (LAMPS.has(r.f.kind)) this._apply(r); }
    const h = this._hourNow();
    for (const set of this.sets) {
      const vis = this._t - set.seen < 4;
      if (vis && set.clocks.length && Math.abs((set.hours ?? 99) - h) > .008) { set.hours = h; for (const r of set.clocks) for (const p of r.t.parts) if (p.hand) this._pose(r, { ...p, angle: -(p.hand === 'h' ? (h % 12) / 12 : h % 1) * Math.PI * 2, axis: 'z' }, 1); }
      for (const r of set.recs) {
        if (r.lh) for (const q of r.lh) if (q.l.flicker) { const f = .82 + .12 * Math.sin(time * 11 + r.f.x) + .1 * Math.sin(time * 17.3 + r.f.z) + .06 * Math.sin(time * 31); const e = q.h?.entry || q.h?.light; if (e) e.intensity = q.l.intensity * f; }
        for (let i = r.anim.length - 1; i >= 0; i--) {
          const a = r.anim[i];
          if (a.free) { if (vis && r.vis) this._free(r, a, time); continue; }
          const p = r.t.parts[a.pi];
          if (a.spin) { if (!r.k[a.spin]) { r.anim.splice(i, 1); continue; } a.t += dt * p.speed; if (vis) this._pose(r, { ...p, angle: 1 }, a.t); continue; }
          const v = 1 / (p.time || .55); a.t = a.to > a.t ? Math.min(a.to, a.t + dt * v) : Math.max(a.to, a.t - dt * v);
          this._pose(r, p, a.t * a.t * (3 - 2 * a.t)); if (a.t === a.to) r.anim.splice(i, 1);
        }
      }
    }
  }
  _free(r, a, time) {
    for (const p of r.t.parts) {
      if (a.type === 'pendulum' && p.pend) this._pose(r, { ...p, axis: 'z', angle: Math.sin(time * 3.1) * .16 }, 1);
      else if (a.type === 'fish' && p.fish) { // slow ellipses facing along the path
        const q = p.fish, t = time * q.v + q.ph, x = Math.sin(t) * q.rx, z = Math.cos(t) * q.rz, y = q.y + Math.sin(t * 1.7 + q.ph) * q.ry, yaw = Math.atan2(Math.cos(t) * q.rx, -Math.sin(t) * q.rz) + Math.sin(time * 9 + q.ph) * .16, c = Math.cos(yaw), s = Math.sin(yaw);
        this._write(r, p, [c, 0, s, x, 0, 1, 0, y, -s, 0, c, z]);
      }
    }
  }
  disposeSet(obj) {
    const set = obj?.userData?.furnitureSet; if (!set) return; this.sets.delete(set);
    for (const r of set.recs) { r.lh?.forEach((h) => h.h?.remove?.()); if (this.items.get(r.f.id) === r) this.items.delete(r.f.id); const a = this.rooms.get(r.f.room); if (a) { const i = a.indexOf(r); if (i >= 0) a.splice(i, 1); if (!a.length) this.rooms.delete(r.f.room); } }
    for (const g in set.M) set.M[g].geometry.dispose(); obj.removeFromParent();
  }
  dispose() { for (const s of [...this.sets]) this.disposeSet(s.root); this.mats.dispose(); this.tpl.clear(); }
}
