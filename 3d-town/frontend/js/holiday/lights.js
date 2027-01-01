/** Impostor batches: garland bulbs (2 triangles each, core + halo) and glass balls / beads (2 triangles, true sphere shading). */
import * as THREE from 'three';
import { G } from '../lib/shared.js';
import { HU } from './foliage.js';

const quad = () => { const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2)); g.setIndex([0, 1, 2, 0, 2, 3]); return g; };

/** list of {p:[x,y,z], r, c:Color, u:0..1 along the string, s: strand 0 colour R · 1 colour G · 2 colour B · 3 warm white · 4 always on (star)} */
export function bulbData(list) {
  const n = list.length, P = new Float32Array(n * 4), C = new Float32Array(n * 4), T = new Float32Array(n * 2);
  list.forEach((b, i) => { P.set([...b.p, b.r], i * 4); C.set([b.c.r, b.c.g, b.c.b, (i * 0.61803) % 1], i * 4); T.set([b.u, b.s], i * 2); }); return { n, P, C, T };
}
/** list as above, or the finished numbers of bulbData() */
export class Bulbs {
  constructor(list) {
    const { n, P, C, T } = Array.isArray(list) ? bulbData(list) : list, g = quad(); this.count = n;
    g.setAttribute('iP', new THREE.InstancedBufferAttribute(P, 4)); g.setAttribute('iC', new THREE.InstancedBufferAttribute(C, 4)); g.setAttribute('iT', new THREE.InstancedBufferAttribute(T, 2)); g.instanceCount = n;
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation,
      uniforms: { gTime: G.time, gNight: G.night, uRes: { value: 800 }, uFogD: { value: 0.004 }, uHide: (this.hide = { value: 0 }), ...HU },
      vertexShader: `attribute vec4 iP, iC; attribute vec2 iT; uniform float gTime, uOn, uRes, uFogD, uHide; uniform vec4 uPulse, uMode; varying vec2 q; varying vec3 vC; varying float vK, vS; varying float vL;
        void main(){ float grp = floor(iT.y / 10.0 + 0.001), iS = iT.y - grp * 10.0; if (grp > 0.5 && abs(grp - uHide) < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; } vec4 mv = modelViewMatrix * vec4(iP.xyz, 1.0); float d = max(-mv.z, 0.1), t = gTime, ph = iC.a * 6.2831;
          float tw = 0.72 + 0.28 * sin(t * (1.3 + 1.7 * iC.a) + ph) + 0.35 * pow(max(0.0, sin(t * (0.7 + iC.a) + ph * 3.0)), 24.0);
          float chase = 0.22 + 0.95 * pow(0.5 + 0.5 * cos(6.2831 * (iT.x * 26.0 - t * 0.55)), 3.0);
          float wave = 0.3 + 0.8 * smoothstep(-0.2, 0.7, sin(iP.y * 1.3 - t * 1.6));
          float blink = 0.25 + 0.85 * smoothstep(-0.25, 0.25, sin(t * 2.2 + floor(iC.a * 3.0) * 2.0944));
          float k = tw;
          if (iS < 2.5) { float p = iS < 0.5 ? uPulse.r : iS < 1.5 ? uPulse.g : uPulse.b; k = (tw * uMode.x + chase * uMode.y + wave * uMode.z + blink * uMode.w) * (0.35 + 0.65 * p); }
          else if (iS > 3.5) k = 0.9 + 0.1 * sin(t * 1.7);
          float sc = length(modelMatrix[1].xyz), px = iP.w * sc * projectionMatrix[1][1] * uRes * 0.5 / d;           // core radius in pixels
          float grow = max(1.0, 0.85 / max(px, 1e-3)); k *= mix(1.0, 1.0 / (grow * grow), 0.72);
          vS = step(3.5, iS); float halo = mix(3.4, 6.5, uOn) * (iS > 3.5 ? 1.35 : 1.0); q = position.xy * halo;
          mv.xyz *= 1.0 - min(0.05, 0.02 * d) / d; mv.xy += position.xy * halo * iP.w * sc * grow;
          vC = iC.rgb; vK = k; vL = exp(-d * d * uFogD * uFogD); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying vec2 q; varying vec3 vC; varying float vK, vS; varying float vL; uniform float uOn, gNight;
        void main(){ float r = length(q); float on = vK * uOn;
          float core = smoothstep(1.12, 0.88, r) * (1.0 - vS); vec3 n = vec3(q, sqrt(max(0.0, 1.0 - r * r)));
          vec3 glass = mix(vC, vec3(1.0), 0.22) * (0.10 + 0.25 * max(0.0, dot(n, normalize(vec3(0.3, 0.8, 0.5))))) * (1.0 - 0.9 * gNight) + pow(max(0.0, dot(n, normalize(vec3(0.3, 0.75, 0.6)))), 30.0) * 0.8 * (1.0 - 0.8 * gNight);
          vec3 hot = mix(vC, vec3(1.0, 0.95, 0.86), 0.42 * smoothstep(0.9, 0.0, r));
          vec3 c = (glass + hot * on * 3.6) * core;
          float e = max(0.0, 1.0 - r / 6.5); c += vC * on * (1.0 - core) * (pow(e, 7.0) * 0.85 + e * e * e * 0.085);
          c *= vL; if (core * vL < 0.004 && dot(c, c) < 1e-6) discard; gl_FragColor = vec4(c, core * vL);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` });
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 55; this.mesh.raycast = () => {}; this.mesh.name = 'holiday-bulbs';
    const sz = new THREE.Vector2(); this.mesh.onBeforeRender = (r, s) => { const t = r.getRenderTarget(); m.uniforms.uRes.value = t ? t.height : r.getDrawingBufferSize(sz).y; if (s.fog?.density) m.uniforms.uFogD.value = s.fog.density; };
  }
  dispose() { this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}

/** list of {p, r, c:Color, k: 0 mirror glass · 1 satin · 2 glitter · 3 painted bands · 4 bead, g:[r,g,b] garland light, a:0..1 occlusion, cap:bool} */
export function ballData(list) {
  const n = list.length, P = new Float32Array(n * 4), C = new Float32Array(n * 4), L = new Float32Array(n * 4);
  list.forEach((b, i) => { P.set([...b.p, b.r], i * 4); C.set([b.c.r, b.c.g, b.c.b, b.k + (b.cap === false ? 0 : 0.5)], i * 4); L.set([...(b.g || [0, 0, 0]), b.a ?? 1], i * 4); }); return { n, P, C, L };
}
export class Balls {
  constructor(list) {
    const { n, P, C, L } = Array.isArray(list) ? ballData(list) : list, g = quad(); this.count = n;
    g.setAttribute('iP', new THREE.InstancedBufferAttribute(P, 4)); g.setAttribute('iC', new THREE.InstancedBufferAttribute(C, 4)); g.setAttribute('iL', new THREE.InstancedBufferAttribute(L, 4)); g.instanceCount = n;
    const m = this.material = new THREE.MeshStandardMaterial({ color: '#fff', roughness: 0.1, metalness: 1, alphaTest: 0.5 });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { gTime: G.time, gWind: G.wind, gWindDir: G.windDir, gSnow: G.snow, gNight: G.night, ...HU });
      sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
        attribute vec4 iP, iC, iL; uniform float gTime, gWind; uniform vec2 gWindDir; varying vec2 vQ; varying vec4 vC, vL; varying vec3 vR, vU, vF, vCen; varying float vCap;`)
        .replace('#include <begin_vertex>', `vec3 cen = iP.xyz; { float ph = cen.y * 1.1 + atan(cen.z, cen.x) * 2.0; cen.xz += gWindDir * sin(gTime * 1.35 + ph) * (0.004 + 0.022 * gWind) * step(iP.y, 12.0); cen.y += sin(gTime * 1.9 + ph * 1.7) * (0.003 + 0.012 * gWind); }
          vec3 cw = (modelMatrix * vec4(cen, 1.0)).xyz, F = normalize(cameraPosition - cw), Rr = normalize(cross(vec3(0.0, 1.0, 0.0), F)), Uu = cross(F, Rr);
          vCap = step(0.25, fract(iC.a)); vQ = vec2(position.x * 1.04, position.y > 0.0 ? 1.04 + 0.42 * vCap : -1.04); vC = vec4(iC.rgb, floor(iC.a)); vL = iL; vR = Rr; vU = Uu; vF = F; vCen = cen;
          vec3 transformed = cen + (Rr * vQ.x + Uu * vQ.y + F * 0.55) * iP.w;`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
        varying vec2 vQ; varying vec4 vC, vL; varying vec3 vR, vU, vF, vCen; varying float vCap; uniform float gTime, uOn, gSnow, gNight; uniform vec4 uPulse; vec3 bN; float bMir;
        float bh(vec3 p){ return fract(sin(dot(p, vec3(41.3, 289.1, 97.7))) * 43758.5453); }`)
        .replace('#include <map_fragment>', `
        float r2 = dot(vQ, vQ), z1 = r2 < 1.0 ? sqrt(1.0 - r2) : -9.0; float isCap = 0.0;
        vec3 lU = vec3(dot(vR, vec3(0, 1, 0)), dot(vU, vec3(0, 1, 0)), dot(vF, vec3(0, 1, 0))), nl = vec3(vQ, max(z1, 0.0));
        if (vCap > 0.5) { vec3 o = lU * 1.10; vec2 d = (vQ - o.xy) / 0.235; float k = dot(d, d); if (k < 1.0) { float z = o.z + 0.235 * sqrt(1.0 - k); if (z > z1) { z1 = z; nl = vec3(d, sqrt(1.0 - k)); isCap = 1.0; } }
          vec2 rd = (vQ - lU.xy * 1.37) ; float ring = abs(length(rd) - 0.085); if (ring < 0.03 && lU.z * 1.37 > z1) { z1 = 0.5; nl = normalize(vec3(rd * 3.0, 0.8)); isCap = 1.0; } }
        { float e = fwidth(length(vQ)) + 1e-4; diffuseColor.a = z1 > -5.0 ? (isCap > 0.5 ? 1.0 : clamp((1.0 - sqrt(r2)) / e + 0.5, 0.0, 1.0)) : 0.0; }
        bN = normalize(vR * nl.x + vU * nl.y + vF * nl.z); float K = vC.a, rough = 0.07, metal = 0.92; vec3 col = vC.rgb;
        if (K > 0.5 && K < 1.5) { rough = 0.42; metal = 0.75; }
        else if (K > 1.5 && K < 2.5) { vec3 ce = floor(bN * 26.0); float s = bh(ce); rough = 0.22 + 0.4 * s; metal = 0.85; col *= 0.45 + 1.1 * s; bN = normalize(bN + (vec3(bh(ce + 3.0), s, bh(ce + 7.0)) - 0.5) * 0.7); }
        else if (K > 2.5 && K < 3.5) { float b = abs(bN.y), a2 = atan(bN.z, bN.x); float zig = abs(fract(a2 * 2.5465) - 0.5) * 0.34; float band = smoothstep(0.02, 0.0, abs(b - 0.42) - 0.035) + smoothstep(0.02, 0.0, abs(bN.y - zig + 0.085) - 0.03); col = mix(col, vec3(0.95, 0.86, 0.62), clamp(band, 0.0, 1.0)); rough = mix(0.08, 0.5, clamp(band, 0.0, 1.0)); }
        else if (K > 3.5) { rough = 0.16; }
        if (isCap > 0.5) { col = vec3(0.92, 0.72, 0.36); rough = 0.28; metal = 1.0; }
        float sn = smoothstep(0.80, 0.93, bN.y + 0.06 * sin(bN.x * 9.0 + vCen.x * 7.0)) * step(0.2, gSnow) * (K < 3.5 ? 0.85 : 0.0) * step(0.5, fract(vCen.x * 7.31)); col = mix(col, vec3(0.9, 0.94, 1.0), sn); rough = mix(rough, 0.85, sn); metal *= 1.0 - sn;
        bMir = (1.0 - rough) * (1.0 - rough) * (1.0 - sn); diffuseColor.rgb = col;`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = rough;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metal;')
        .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0; vec3 normal = normalize((viewMatrix * vec4(bN, 0.0)).xyz); vec3 nonPerturbedNormal = normal;')
        .replace('#include <emissivemap_fragment>', `
        { vec3 V = vF, Rw = reflect(-V, bN); float fr = pow(1.0 - max(dot(V, bN), 0.0), 4.0), lamp = uOn; vec3 tint = mix(col, vec3(1.0), fr * 0.7);
          float az = atan(Rw.z, Rw.x);
          // the square: lit windows on the horizon, neighbours of the garland as sparks
          vec2 w = vec2(az * 1.27 + vCen.z, Rw.y * 3.4 + 0.25); vec2 wi = floor(w), wf = fract(w) - 0.5; float win = step(0.42, bh(vec3(wi, floor(vCen.y * 5.0)))) * smoothstep(0.30, 0.22, abs(wf.x)) * smoothstep(0.38, 0.30, abs(wf.y)) * (1.0 - 0.75 * smoothstep(0.05, 0.02, min(abs(wf.x), abs(wf.y)))) * step(-1.0, wi.y) * step(wi.y, 0.0);
          float el = asin(clamp(Rw.y, -1.0, 1.0)); vec2 g = vec2(az * 1.1141 + floor(el * 1.5) * 0.5, el * 1.5); vec2 gi = floor(g); float h = bh(vec3(gi, floor(vCen.y * 9.0))), h2 = bh(vec3(gi, 7.0)); vec2 gf = fract(g) - 0.5 - 0.45 * (vec2(h, h2) - 0.5); gf.x *= max(cos(el), 0.25);
          float sp = smoothstep(0.075, 0.03, length(gf)) + 0.13 * smoothstep(0.4, 0.0, length(gf)); vec3 sc = h < 0.5 ? vec3(1.0, 0.62, 0.25) : h < 0.66 ? vec3(1.0, 0.12, 0.08) * uPulse.r : h < 0.83 ? vec3(0.12, 1.0, 0.25) * uPulse.g : vec3(0.15, 0.35, 1.0) * uPulse.b;
          totalEmissiveRadiance += tint * bMir * lamp * (win * vec3(1.0, 0.58, 0.22) * 1.1 + sp * sc * 2.2) * (1.0 - isCap);
          totalEmissiveRadiance += col * vL.rgb * lamp * (0.16 + 0.55 * pow(1.0 - abs(dot(V, bN)), 1.5)) ;
          if (K > 1.5 && K < 2.5) totalEmissiveRadiance += col * lamp * vec3(1.0, 0.75, 0.45) * step(0.94, bh(floor(bN * 26.0) + floor(gTime * 1.5 + bh(floor(bN * 26.0)) * 9.0))) * 2.0; }`)
        .replace('#include <aomap_fragment>', `{ vec2 rd = normalize(vCen.xz + 1e-4); vec3 Rw = reflect(-vF, bN); float inw = smoothstep(0.35, -0.5, dot(Rw.xz, rd)) * step(0.5, vL.a); // the tree itself fills half of the reflection
          reflectedLight.indirectSpecular *= mix(vec3(1.0), vec3(0.20, 0.30, 0.20), inw) ; reflectedLight.indirectDiffuse *= 0.8; }`);
    };
    m.customProgramCacheKey = () => 'holiday-balls';
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.receiveShadow = false; this.mesh.castShadow = false; this.mesh.raycast = () => {}; this.mesh.name = 'holiday-balls';
  }
  dispose() { this.mesh.geometry.dispose(); this.material.dispose(); }
}
