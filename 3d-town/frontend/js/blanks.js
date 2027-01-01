/** Plain bodies for landmarks that nobody has modelled yet: their walls stop the player, so something must be seen there. One mesh for all. */
import * as THREE from 'three';
import { G, weatherize } from './lib/shared.js';
import { known } from './landmarks/index.js';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0), _c = new THREE.Color();
const COLORS = ['#d8c7a3', '#cbb9a0', '#d9d2c3', '#c9a98c', '#cfc3ae'];

export class Blanks {
  /** rows: `far` of the index, [x, z, rotY, w, d, h, y, wall, roof, id]. */
  constructor(scene, rows) { this.scene = scene; this.rows = rows.filter((r) => !known(r[9]) && r[5] > 2); if (this.rows.length) { this._make(); this._fill(); } }
  _make() {
    // body, cornice and a low roof in one unit box
    const P = [], N = [], I = [], quad = (a, b, c, d) => { const o = P.length / 3, n = new THREE.Vector3().subVectors(_p.set(...b), _s.set(...a)).cross(new THREE.Vector3(d[0] - a[0], d[1] - a[1], d[2] - a[2])).normalize(); for (const v of [a, b, c, d]) { P.push(...v); N.push(n.x, n.y, n.z); } I.push(o, o + 1, o + 2, o, o + 2, o + 3); };
    const ring = (w, y0, w1, y1) => { const A = [[-w, w], [w, w], [w, -w], [-w, -w]], B = [[-w1, w1], [w1, w1], [w1, -w1], [-w1, -w1]]; for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; quad([A[i][0], y0, A[i][1]], [A[j][0], y0, A[j][1]], [B[j][0], y1, B[j][1]], [B[i][0], y1, B[i][1]]); } };
    ring(0.5, -0.1, 0.5, 0.9); ring(0.5, 0.9, 0.515, 0.905); ring(0.515, 0.905, 0.515, 0.93); ring(0.515, 0.93, 0.36, 1);
    quad([-0.36, 1, 0.36], [0.36, 1, 0.36], [0.36, 1, -0.36], [-0.36, 1, -0.36]);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setIndex(I);
    const extra = (sh) => {
      sh.uniforms.bLamps = G.lamps;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vB; varying vec3 vBn; varying float vBs;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvec3 bS = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)); vB = position*bS; vBn = normal; vBs = fract(instanceMatrix[3].x*0.13);');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vB; varying vec3 vBn; varying float vBs; uniform float bLamps;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          float bW = 0.0, bL = 0.0;
          if (abs(vBn.y) < 0.3) { vec2 q = vec2(abs(vBn.x) > 0.5 ? vB.z : vB.x, vB.y) / vec2(2.6, 3.4); vec2 f = fract(q), i = floor(q); float aa = fwidth(q.x) + 0.02;
            bW = smoothstep(0.26 - aa, 0.26 + aa, f.x) * (1.0 - smoothstep(0.74 - aa, 0.74 + aa, f.x)) * step(0.22, f.y) * step(f.y, 0.76) * step(0.8, vB.y); bL = bW * step(0.62, fract(sin(dot(i, vec2(12.9898, 78.233)) + vBs*40.0)*43758.5453)) * bLamps;
            diffuseColor.rgb *= 0.92 + 0.08*step(0.08, f.y); }
          else if (vBn.y > 0.3) diffuseColor.rgb = vec3(0.30, 0.27, 0.25);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.16, 0.20), bW);`)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.62, 0.28) * bL * 1.1;');
    };
    const m = weatherize(new THREE.MeshStandardMaterial({ roughness: 0.85 }), { snow: 0.9, wet: 0.5, extra, extraKey: 'blank-landmark' });
    this.mesh = new THREE.InstancedMesh(g, m, this.rows.length); this.mesh.name = 'blank-landmarks'; this.mesh.frustumCulled = false; this.mesh.receiveShadow = true; this.mesh.count = 0; this.scene.add(this.mesh);
  }
  _fill() {
    this.rows.forEach((r, n) => { const h = [...r[9]].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7); this.mesh.setMatrixAt(n, _m.compose(_p.set(r[0], r[6] || 0, r[1]), _q.setFromAxisAngle(Y, r[2]), _s.set(r[3], r[5], r[4]))); this.mesh.setColorAt(n, _c.set(COLORS[Math.abs(h) % COLORS.length])); });
    this.mesh.count = this.rows.length;
  }
}
