/** All prop particles in one instanced draw: fountain drops, fire, soft smoke. */
import * as THREE from 'three';
import { G } from '../lib/shared.js';
const N = { splash: (e) => e.n || 40, smoke: () => 14, fire: () => 22 }, TYPE = { splash: 0, smoke: 1, fire: 2 };
export class Particles {
  constructor() {
    const q = new THREE.PlaneGeometry(1, 1), g = this.geo = new THREE.InstancedBufferGeometry(); g.index = q.index; g.setAttribute('position', q.attributes.position); g.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      uniforms: { gTime: G.time, gWind: G.wind, gWindDir: G.windDir, gNight: G.night },
      vertexShader: `attribute vec4 iPos; attribute vec4 iPar; uniform float gTime, gWind; uniform vec2 gWindDir; varying vec2 q; varying vec4 vI; varying float vT;
        float h(float n){ return fract(sin(n * 78.233) * 43758.5453); }
        void main(){ q = position.xy; float s = iPos.w, ty = iPar.x; vec3 p = iPos.xyz; float sz, t, a; float life = ty < 0.5 ? 0.75 : ty < 1.5 ? 4.2 : 0.95;
          float cyc = gTime / life + s * 17.0; t = fract(cyc); float r1 = h(s + floor(cyc) * 0.137), r2 = h(s * 3.1 + floor(cyc) * 0.71), an = r1 * 6.2832;
          if (ty < 0.5) { float jet = iPar.w; float R = iPar.y * (jet > 0.5 ? t * (0.6 + 0.8 * r2) : 1.0 + (r2 - 0.4) * 0.35 * t); p += vec3(cos(an) * R, 0.0, sin(an) * R); p.y += iPar.z * (0.4 + 0.6 * r2) * 4.0 * t * (1.0 - t) ; sz = 0.022 + 0.022 * r2; a = 0.85 * (1.0 - t * t); }
          else if (ty < 1.5) { float k = iPar.y; p.y += t * 2.6 * k + 0.05; p.xz += vec2(cos(an), sin(an)) * 0.12 * k * (0.3 + t) + gWindDir * (0.2 + 1.6 * gWind) * t * t * 1.3; sz = k * (0.28 + 1.1 * t); a = 0.26 * smoothstep(0.0, 0.15, t) * (1.0 - t); }
          else { float k = iPar.y; float R = 0.24 * k * sqrt(r2) * (1.0 - 0.75 * t); p += vec3(cos(an) * R, t * (0.75 + 0.5 * r2) * k * 1.25, sin(an) * R); p.xz += gWindDir * gWind * t * t * 0.4 * k; sz = k * 0.52 * (1.0 - 0.72 * t) * (0.7 + 0.5 * r1); a = smoothstep(0.0, 0.12, t) * (1.0 - smoothstep(0.55, 1.0, t)); }
          vI = vec4(ty, a, r1, r2); vT = t; vec4 mv = viewMatrix * vec4(p, 1.0); mv.xy += position.xy * sz * (ty > 1.5 ? vec2(0.8, 1.35) : vec2(1.0, ty < 0.5 ? 1.6 : 1.0)); if (iPar.y <= 0.0 || -mv.z > 85.0) mv.z = 1.0; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying vec2 q; varying vec4 vI; varying float vT; uniform float gNight;
        void main(){ float d = length(q) * 2.0; if (d > 1.0) discard; float e = 1.0 - d; vec3 c; float a = vI.y, keep = 1.0;
          if (vI.x < 0.5) { a *= smoothstep(0.0, 0.5, e); c = mix(vec3(0.85, 0.95, 1.0), vec3(0.25, 0.65, 1.3), gNight); }
          else if (vI.x < 1.5) { a *= e * e * (1.2 + 0.4 * sin(q.x * 9.0 + vI.z * 20.0) * cos(q.y * 8.0)); c = mix(vec3(0.72), vec3(0.09, 0.10, 0.13), gNight); }
          else { a *= pow(e, 1.15); c = mix(vec3(3.0, 1.9, 0.55), vec3(1.9, 0.38, 0.05), clamp(vT * 1.25 + d * 0.35, 0.0, 1.0)); keep = 0.15; }
          gl_FragColor = vec4(c * a, a * keep);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` });
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 40; this.mesh.raycast = () => {}; this.mesh.name = 'props-particles'; this.k = 1; this.list = new Map(); this.dirty = true;
  }
  set(id, emitters) { if (emitters && emitters.length) this.list.set(id, emitters); else this.list.delete(id); this.dirty = true; }
  update() {
    if (!this.dirty) return; this.dirty = false; const P = [], Q = []; let s = 1;
    for (const l of this.list.values()) for (const e of l) { const n = Math.ceil(N[e.kind](e) * this.k); for (let i = 0; i < n; i++) { s = (s * 16807) % 2147483647; P.push(e.pos.x, e.pos.y, e.pos.z, s / 2147483647); Q.push(TYPE[e.kind], e.kind === 'splash' ? e.r : e.s, e.h || 0, e.jet || 0); } }
    this.geo.setAttribute('iPos', new THREE.InstancedBufferAttribute(new Float32Array(P), 4)); this.geo.setAttribute('iPar', new THREE.InstancedBufferAttribute(new Float32Array(Q), 4)); this.geo.instanceCount = P.length / 4; this.mesh.visible = P.length > 0;
  }
  dispose() { this.geo.dispose(); this.mat.dispose(); }
}
