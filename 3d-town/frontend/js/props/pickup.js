/** buildPickup(kind) → Object3D of a small quest object (own mesh). In the world prefer props.trace(): no extra draw call. */
import * as THREE from 'three';
import { Kit } from './kit.js';
import { sharedMaterials } from './material.js';
import { KINDS } from './registry.js';
import { TRACE_KINDS, traceKind } from './kinds/traces.js';
export { traceKind };
export const PICKUP_KINDS = TRACE_KINDS;
const geos = new Map();
export function buildPickup(kind) {
  const q = traceKind(kind) || 'parcel', { solid, atlas } = sharedMaterials();
  if (!geos.has(q)) { const k = new Kit({ seed: q, signs: atlas, bare: true }); KINDS['trace_' + q].fn(k, {}); geos.set(q, k.build().solid); }
  const m = new THREE.Mesh(geos.get(q), solid); m.castShadow = m.receiveShadow = true; m.name = `pickup-${q}`;
  const g = new THREE.Group(); g.add(m); g.userData.kind = q; return g;
}
