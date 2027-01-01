/** Every shape the plants of the big city are made of, as plain arrays, so that a second thread can build them (perf/bake.js). */
import * as THREE from 'three';
import { VARIANTS, makePlant } from './trees.js';
import { hedge, rock } from './plants.js';

const plain = (g) => ({ at: Object.entries(g.attributes).map(([k, a]) => [k, a.array, a.itemSize, a.normalized]), index: g.index.array, userData: g.userData });
/** [name, [geometry per distance]] of trees, bushes, hedges and stones. */
export function shapes() {
  const out = [], reg = (key, list) => out.push([key, list.map(plain)]);
  for (const k in VARIANTS) for (let v = 0; v < VARIANTS[k]; v++) reg(k + v, makePlant(k, v));
  for (let v = 0; v < 2; v++) reg('hedge' + v, hedge(v)); for (let v = 0; v < 6; v++) reg('rock' + v, rock(v));
  return out;
}
export function geometry(p) {
  const g = new THREE.BufferGeometry(); for (const [k, a, n, norm] of p.at) g.setAttribute(k, new THREE.BufferAttribute(a, n, norm));
  g.setIndex(new THREE.BufferAttribute(p.index, 1)); g.userData = p.userData; return g;
}
