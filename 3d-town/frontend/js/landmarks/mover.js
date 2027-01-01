/** Moving parts of a landmark (wheel, cabins, bull wheels): a mesh with the same material and the same three levels of detail as the landmark itself. */
import * as THREE from 'three';
import { Kit } from './kit.js';
/** host = argument of `extra` ({ parent, material, slot, quality }). fill(P) draws into shell / core / fine. n > 0 = instanced. */
export class Part {
  constructor(host, name, fill, n = 0) {
    const q = host.quality === 'low' ? 0.55 : 1, P = { shell: new Kit(host.slot, q), core: new Kit(host.slot, q), fine: new Kit(host.slot, q) }; fill(P); const it = Kit.geometry([P.shell, P.core, P.fine]); let r; do r = it.next(); while (!r.done); this.geo = r.value; this.k = -1; this.q = host.quality;
    this.mesh = n ? new THREE.InstancedMesh(this.geo, host.material, n) : new THREE.Mesh(this.geo, host.material); this.mesh.name = name; this.mesh.receiveShadow = true; if (n) { this.mesh.frustumCulled = false; this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); } host.parent.add(this.mesh); this.host = host; this.lod(1e9);
  }
  /** d = distance from the camera to the landmark */
  lod(d) { const D = { low: [70, 0], medium: [120, 45], high: [190, 85] }[this.q] || [190, 85], k = d < D[1] ? 2 : d < D[0] ? 1 : 0; if (k !== this.k) { this.k = k; this.geo.setDrawRange(0, this.geo.userData.ends[k]); } this.mesh.castShadow = d < 60 && this.q !== 'low'; }
  setQuality(q) { this.q = q; this.k = -1; }
  dispose() { this.host.parent.remove(this.mesh); this.geo.dispose(); this.mesh.dispose?.(); }
}
export const COLORS = ['#e2483c', '#f3b72f', '#3f9b57', '#3b78c9'].map((c) => new THREE.Color(c));
