/** Shared uniforms, weather-aware materials, RNG and geometry helpers used by every visual module. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Global uniforms. env/ writes them once per frame, everybody else only reads. */
export const G = {
  time: { value: 0 },        // seconds
  wind: { value: 0.3 },      // 0..1 strength
  windDir: { value: new THREE.Vector2(0.8, 0.6) },
  snow: { value: 0 },        // 0..1 snow cover
  wet: { value: 0 },         // 0..1 wetness
  night: { value: 0 },       // 0 day .. 1 night (smooth)
  lamps: { value: 0 },       // 0..1 street lamps / lit windows level
  spring: { value: 0 }, summer: { value: 1 }, autumn: { value: 0 }, winter: { value: 0 }, // blend weights, sum = 1
  mirror: { value: null }, mirrorM: { value: new THREE.Matrix4() }, mirrorK: { value: 0 }, mirrorY: { value: -1e3 }, // planar reflection (env/reflect.js): picture, world -> picture, strength, height
};
G.mirrorNone = G.mirror.value = new THREE.DataTexture(new Uint8Array(4), 1, 1); G.mirrorNone.needsUpdate = true;
/** mirr(world position, ripple) = colour seen in the level surface and how much of it there is */
export const MIRROR_GLSL = `uniform sampler2D uMir; uniform mat4 uMirM; uniform float uMirK,uMirY;
  vec4 mirr(vec3 p,vec2 n,float tol){ float k=uMirK*smoothstep(tol,tol*.4,abs(p.y-uMirY)); if(k<.004) return vec4(0.); vec4 q=uMirM*vec4(p,1.); vec2 u=q.xy/max(q.w,1e-3)+n*vec2(.05,.11); vec2 e=smoothstep(vec2(0.),vec2(.04),u)*smoothstep(vec2(1.),vec2(.96),u); return vec4(min(texture2D(uMir,clamp(u,.003,.997)).rgb,vec3(4.)),k*e.x*e.y); }`;
/** low level (phones): the same call without the picture, its texture unit stays free */
export const MIRROR_OFF = 'vec4 mirr(vec3 p,vec2 n,float tol){ return vec4(0.); }';
export const mirrorUniforms = () => ({ uMir: G.mirror, uMirM: G.mirrorM, uMirK: G.mirrorK, uMirY: G.mirrorY });

/** Clock of the traffic lights, seconds: app.js sets it to the clock of the server. */
export const signalClock = { now: () => Date.now() / 1000 };

/**
 * Patch a Standard/Physical/Lambert material: snow on upward faces, darker+glossier when wet, optional wind sway.
 * opts: { snow:0..1 amount, wet:0..1, sway:metres (needs attribute-free: uses local y), swayBase:y where sway starts }
 * Indoor materials should not be weatherized. Safe to combine with your own onBeforeCompile passed as opts.extra(shader).
 */
export function weatherize(mat, opts = {}) {
  const o = { snow: 1, wet: 1, sway: 0, swayBase: 0, ...opts };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { gTime: G.time, gWind: G.wind, gWindDir: G.windDir, gSnow: G.snow, gWet: G.wet });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float gTime; uniform float gWind; uniform vec2 gWindDir; varying vec3 vWzNormal; varying vec3 vWzPos;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 wzP = vec4(transformed,1.0); vec3 wzN = normal;
        #ifdef USE_INSTANCING
          wzP = instanceMatrix * wzP; wzN = mat3(instanceMatrix) * wzN;
        #endif
        wzP = modelMatrix * wzP; vWzPos = wzP.xyz; vWzNormal = normalize(mat3(modelMatrix) * wzN);
        ${o.sway ? `{ float k = max(0.0, transformed.y - ${o.swayBase.toFixed(3)});
          float ph = wzP.x*0.35 + wzP.z*0.27;
          float s = (sin(gTime*1.7+ph) + 0.5*sin(gTime*3.9+ph*2.3)) * (0.25+gWind) * ${o.sway.toFixed(4)} * k;
          transformed.xz += gWindDir * s; }` : ''}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float gSnow; uniform float gWet; varying vec3 vWzNormal; varying vec3 vWzPos;
        float wzHash(vec2 p){ return fract(sin(dot(p, vec2(41.3,289.1)))*43758.5453); }
        float wzNoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
          return mix(mix(wzHash(i),wzHash(i+vec2(1,0)),f.x), mix(wzHash(i+vec2(0,1)),wzHash(i+vec2(1,1)),f.x), f.y); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float wzUp = normalize(vWzNormal).y;
        diffuseColor.rgb *= 1.0 - 0.32 * gWet * ${o.wet.toFixed(2)};
        float wzS = smoothstep(0.25, 0.75, wzUp + (wzNoise(vWzPos.xz*1.7)-0.5)*0.35) * smoothstep(0.0,0.9, gSnow*1.35 - wzNoise(vWzPos.xz*0.9)*0.35) * ${o.snow.toFixed(2)};
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93,0.955,1.0), clamp(wzS,0.0,1.0));`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.22, gWet * ${o.wet.toFixed(2)} * smoothstep(0.2,0.9,wzUp) * (1.0-clamp(wzS,0.0,1.0)));`);
    if (o.extra) o.extra(sh);
  };
  const k = `wz${o.snow}|${o.wet}|${o.sway}|${o.swayBase}|${o.extra ? o.extraKey || o.extra.toString().length : ''}`;
  mat.customProgramCacheKey = () => k;
  return mat;
}

/** Deterministic RNG. rng('house_07') or rng(123) → function () => [0,1) with .range .int .pick .chance */
export function rng(seed) {
  let h = 2166136261;
  for (const c of String(seed)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  let a = h >>> 0;
  const r = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  r.range = (lo, hi) => lo + (hi - lo) * r();
  r.int = (lo, hi) => Math.floor(r.range(lo, hi + 1));
  r.pick = (arr) => arr[Math.floor(r() * arr.length)];
  r.chance = (p) => r() < p;
  return r;
}

const _c = new THREE.Color();
/** Bake a colour (and optional vertical/ambient gradient) into vertex colours; returns the geometry. */
export function tint(geo, color, { bottom = 1, jitter = 0, rand = Math.random } = {}) {
  _c.set(color);
  const p = geo.attributes.position, n = p.count, arr = new Float32Array(n * 3);
  geo.computeBoundingBox();
  const y0 = geo.boundingBox.min.y, dy = Math.max(1e-4, geo.boundingBox.max.y - y0);
  const j = 1 + (rand() - 0.5) * 2 * jitter;
  for (let i = 0; i < n; i++) {
    const k = (bottom + (1 - bottom) * ((p.getY(i) - y0) / dy)) * j;
    arr[i * 3] = _c.r * k; arr[i * 3 + 1] = _c.g * k; arr[i * 3 + 2] = _c.b * k;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

/** Merge geometries that may mix indexed/non-indexed and lack uv/colour. Disposes the inputs. */
export function mergeColored(list) {
  const out = list.filter(Boolean).map((g) => {
    const q = g.index ? g.toNonIndexed() : g;
    for (const name of Object.keys(q.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(name)) q.deleteAttribute(name);
    const n = q.attributes.position.count;
    if (!q.attributes.normal) q.computeVertexNormals();
    if (!q.attributes.uv) q.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    if (!q.attributes.color) q.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
    q.morphAttributes = {};
    return q;
  });
  if (!out.length) return new THREE.BufferGeometry();
  const m = mergeGeometries(out, false);
  list.forEach((g) => g && g.dispose());
  return m;
}

/** Same placement convention as world.json. */
export function toWorld(b, lx, lz) {
  const c = Math.cos(b.rotY), s = Math.sin(b.rotY);
  return [b.x + lx * c + lz * s, b.z - lx * s + lz * c];
}
/** Ground of the big city: heights in cm on a grid of `step` metres, plain bilinear, the same on the server. */
export function reliefHeight(r, x, z) {
  const gx = Math.min(r.nx - 1, Math.max(0, (x - r.x0) / r.step)), gz = Math.min(r.nz - 1, Math.max(0, (z - r.z0) / r.step));
  const i = Math.min(r.nx - 2, Math.floor(gx)), j = Math.min(r.nz - 2, Math.floor(gz)), u = gx - i, v = gz - j, k = j * r.nx + i, h = r.h;
  return ((h[k] * (1 - u) + h[k + 1] * u) * (1 - v) + (h[k + r.nx] * (1 - u) + h[k + r.nx + 1] * u) * v) / 100;
}
export function terrainHeight(world, x, z) {
  let y = world.relief ? reliefHeight(world.relief, x, z) : 0;
  for (const h of world.hills || []) {
    const d2 = ((x - h.x) ** 2 + (z - h.z) ** 2) / (h.r * h.r);
    if (d2 < 1) y += h.h * (1 - d2) * (1 - d2);
  }
  return y;
}
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const damp = (cur, target, lambda, dt) => cur + (target - cur) * (1 - Math.exp(-lambda * dt));
export function dampAngle(cur, target, lambda, dt) {
  let d = (target - cur) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2;
  return cur + d * (1 - Math.exp(-lambda * dt));
}
