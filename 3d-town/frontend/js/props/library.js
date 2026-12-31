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
import './fences.js';

export { KINDS };
export class Library {
  constructor(o = {}) {
    const gl = o.gl; if (!gl) throw new Error('props: ctx.renderer is required'); const M = sharedMaterials(o.atlas); this.lite = !!o.lite; this.atlas = M.atlas; this.map = new Map(); this.group = new THREE.Group();
    this.stat = new Batch(M.solid, { gl, verts: o.verts ?? 700000, index: o.index ?? 1050000, inst: o.inst ?? 1800 });
    this.dyn = new Batch(M.solid, { gl, verts: 12000, index: 20000, inst: 220 });
    this.clear = new Batch(M.clear, { gl, verts: 8000, index: 14000, inst: 300, sorted: true });
    this.stat.castShadow = this.stat.receiveShadow = this.dyn.castShadow = this.dyn.receiveShadow = true; this.clear.renderOrder = 10; this.clear.receiveShadow = true;
    const white = new THREE.Color(1, 1, 1);
    for (const b of [this.stat, this.dyn, this.clear]) { const g = new THREE.BufferGeometry(); for (const [n, s, A] of [['position', 3, Float32Array], ['normal', 3, Float32Array], ['uv', 2, Float32Array], ['color', 3, Float32Array], ['aMat', 4, Uint8Array], ['aFx', 4, Uint8Array]]) g.setAttribute(n, new THREE.BufferAttribute(new A(3 * s), s, A === Uint8Array)); g.setIndex([0, 1, 2]); g.computeBoundingSphere(); b.EMPTY = b.geom(g); b.gs[b.EMPTY].count = 0; b.EMPTY_INST = b.add(b.EMPTY, new THREE.Matrix4()); b.vis[b.EMPTY_INST] = 0; b.setColorAt(b.EMPTY_INST, white); this.group.add(b); }
    this.built = 0; this.ms = 0; this.tris = {};
  }
  key(kind, p) { return kind + '|' + JSON.stringify(p); }
  has(kind, p, lod) { return this.map.has(this.key(kind, p) + lod); }
  /** p must not contain colour of painted kinds (that is an instance colour). */
  get(kind, p, lod, opt = {}) {
    const key = this.key(kind, p) + lod; let e = this.map.get(key); if (e) return e;
    const t0 = performance.now(), D = KINDS[kind], k = new Kit({ lod, seed: `${kind}${p.v || 0}`, signs: this.atlas }); k.bake = !!opt.bake;
    try { D.fn(k, { ...p }); } catch (err) { console.error(`props: ${kind} lod${lod}`, err); }
    const b = k.build(), count = (g) => (g ? g.index.count / 3 : 0);
    if (lod === 3) { e = { raw: b, movers: b.movers }; this.map.set(key, e); this.ms += performance.now() - t0; return e; } // chunk source only, never registered
    e = { tris: count(b.solid) + count(b.clear), box: b.solid ? b.solid.boundingBox.clone() : new THREE.Box3() };
    const reg = (batch, g) => (g ? batch.geom(g) : batch.EMPTY);
    e.solid = reg(this.stat, b.solid); e.clear = b.clear ? reg(this.clear, b.clear) : -1; e.lights = b.lights; e.emitters = b.emitters;
    e.movers = b.movers.map((m) => { e.tris += count(m.solid) + count(m.clear); return { ...m, solid: reg(this.dyn, m.solid), clear: m.clear ? reg(this.clear, m.clear) : -1 }; });
    this.map.set(key, e); this.built++; this.ms += performance.now() - t0; return e;
  }
  dispose() { for (const b of [this.stat, this.dyn, this.clear]) b.dispose(); }
}
