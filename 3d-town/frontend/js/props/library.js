/** Geometry library: (kind, params, lod) → batch geometry ids, movers, lights, emitters. Shared by static props and vehicles. */
import * as THREE from 'three';
import { Kit } from './kit.js';
import { KINDS } from './registry.js';
import { Batch } from './batch.js';
import { sharedMaterials } from './material.js';
import './kinds/street.js';
import './kinds/plaza.js';
import './kinds/yard.js';
import './kinds/cars.js';
import './kinds/city.js';
import './kinds/traces.js';
import './fences.js';

// kinds with living plants outdoors: they get a winter model (param w) once snow lies
for (const k of ['bicycle', 'cafe_table', 'flower_cart', 'hand_cart', 'barrel', 'planter', 'flower_pot', 'arch_gate', 'pergola_out', 'memorial_stone', 'snowman', 'garden_bed', 'crop_row', 'fence_stone']) KINDS[k].plants = true;
for (const k of ['fountain_main', 'fountain_small', 'birdbath']) KINDS[k].plants = KINDS[k].freeze = true; // water stands still under ice and snow

export { KINDS };
export class Library {
  constructor(o = {}) {
    const gl = o.gl; if (!gl) throw new Error('props: ctx.renderer is required'); const M = sharedMaterials(o.atlas); this.lite = !!o.lite; this.atlas = M.atlas; this.map = new Map(); this.group = new THREE.Group();
    this.stat = new Batch(M.solid, { gl, verts: o.verts ?? 700000, index: o.index ?? 1050000, inst: o.inst ?? 1800 });
    this.dyn = new Batch(M.solid, { gl, verts: 48000, index: 90000, inst: 220 });
    this.clear = new Batch(M.clear, { gl, verts: 16000, index: 30000, inst: 300, sorted: true });
    this.stat.castShadow = this.stat.receiveShadow = this.dyn.castShadow = this.dyn.receiveShadow = true; this.clear.renderOrder = 10; this.clear.receiveShadow = true;
    const white = new THREE.Color(1, 1, 1);
    for (const b of [this.stat, this.dyn, this.clear]) { const g = new THREE.BufferGeometry(); for (const [n, s, A] of [['position', 3, Float32Array], ['normal', 3, Float32Array], ['uv', 2, Float32Array], ['color', 3, Float32Array], ['aMat', 4, Uint8Array], ['aFx', 4, Uint8Array]]) g.setAttribute(n, new THREE.BufferAttribute(new A(3 * s), s, A === Uint8Array)); g.setIndex([0, 1, 2]); g.computeBoundingSphere(); b.EMPTY = b.geom(g); b.gs[b.EMPTY].count = 0; b.EMPTY_INST = b.add(b.EMPTY, new THREE.Matrix4()); b.vis[b.EMPTY_INST] = 0; b.setColorAt(b.EMPTY_INST, white); this.group.add(b); }
    for (const b of [this.stat, this.dyn, this.clear]) b.onlost = () => { this.lost = true; };
    this.refs = new Map(); this.built = 0; this.ms = 0; this.tris = {};
  }
  key(kind, p) { return kind + '|' + JSON.stringify(p); }
  has(kind, p, lod) { return this.map.has(this.key(kind, p) + lod); }
  /** p must not contain colour of painted kinds (that is an instance colour). */
  get(kind, p, lod, opt = {}) { const key = this.key(kind, p) + lod, e = this.map.get(key); if (e) return e; const it = this.steps(kind, p, lod, opt); let s = it.next(); while (!s.done) s = it.next(); return s.value; }
  /** The same in parts: painting and shaping, packing, handing over to the video card. */
  *steps(kind, p, lod, opt = {}) {
    const key = this.key(kind, p) + lod; let e = this.map.get(key); if (e) return e;
    const t0 = performance.now(), D = KINDS[kind], k = new Kit({ lod, seed: `${kind}${p.v || 0}`, signs: this.atlas, winter: p.w, bare: D.bare }); k.bake = !!opt.bake; if (lod < 3) this.atlas.log = [];
    try { D.fn(k, { ...p }); } catch (err) { console.error(`props: ${kind} lod${lod}`, err); }
    const signs = this.atlas.log; this.atlas.log = null; yield; const b = yield* k.buildSteps(), count = (g) => (g ? g.index.count / 3 : 0);
    if (lod === 3) { e = { raw: b, movers: b.movers }; this.map.set(key, e); this.ms += performance.now() - t0; return e; } // chunk source only, never registered
    yield; if (this.map.has(key)) { for (const s of signs) this.atlas.release(s); return this.map.get(key); } // somebody could not wait for us
    e = { tris: count(b.solid) + count(b.clear), box: b.solid ? b.solid.boundingBox.clone() : new THREE.Box3() };
    const reg = (batch, g) => (g ? batch.geom(g) : batch.EMPTY);
    e.solid = reg(this.stat, b.solid); e.clear = b.clear ? reg(this.clear, b.clear) : -1; e.signs = signs; e.bake = !!opt.bake; e.lights = b.lights; e.emitters = b.emitters;
    e.movers = b.movers.map((m) => { e.tris += count(m.solid) + count(m.clear); return { ...m, solid: reg(this.dyn, m.solid), clear: m.clear ? reg(this.clear, m.clear) : -1 }; });
    this.map.set(key, e); this.built++; this.ms += performance.now() - t0; return e;
  }
  /** The video card has lost the models after a growth of the store: make them again under the same numbers. */
  renew() {
    this.lost = false; console.warn('props: the store was lost while growing, models are made again');
    for (const [key, e] of this.map) {
      if (e.raw) continue; const at = key.indexOf('|'), kind = key.slice(0, at), p = JSON.parse(key.slice(at + 1, -1)), D = KINDS[kind], k = new Kit({ lod: +key.slice(-1), seed: `${kind}${p.v || 0}`, signs: this.atlas, winter: p.w, bare: D.bare }); k.bake = !!e.bake; this.atlas.log = [];
      try { D.fn(k, { ...p }); } catch (err) { console.error(`props: ${kind}`, err); } const old = e.signs; e.signs = this.atlas.log; this.atlas.log = null; const it = k.buildSteps(); let s = it.next(); while (!s.done) s = it.next(); const b = s.value, put = (B, id, g) => { if (g && id >= 0 && id !== B.EMPTY) B.replace(id, g); };
      put(this.stat, e.solid, b.solid); put(this.clear, e.clear, b.clear); b.movers.forEach((m, i) => { put(this.dyn, e.movers[i]?.solid ?? -1, m.solid); put(this.clear, e.movers[i]?.clear ?? -1, m.clear); }); for (const q of old) this.atlas.release(q);
    }
  }
  // models are counted by the items that show them; what nobody shows any more (old names, past season) is given back
  hold(kind, p) { const k = this.key(kind, p); this.refs.set(k, (this.refs.get(k) || 0) + 1); return k; }
  unhold(k) { const n = (this.refs.get(k) || 0) - 1; if (n > 0) return void this.refs.set(k, n); this.refs.delete(k); for (const l of [0, 1, 2]) { const e = this.map.get(k + l); if (!e) continue; this.map.delete(k + l); const kill = (b, id) => { if (id >= 0 && id !== b.EMPTY) b.drop(id); }; kill(this.stat, e.solid); kill(this.clear, e.clear); for (const m of e.movers) { kill(this.dyn, m.solid); kill(this.clear, m.clear); } for (const s of e.signs) this.atlas.release(s); } }
  dispose() { for (const b of [this.stat, this.dyn, this.clear]) b.dispose(); }
}
