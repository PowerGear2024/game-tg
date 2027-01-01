/** Foliage materials: one Standard material (through weatherize) + depth material, seasonal palettes, coherent wind. */
import * as THREE from 'three';
import { take } from '../perf/bake.js';
import { G, weatherize } from '../lib/shared.js';
import { foliageAtlas } from './atlas.js';
import { PAL } from './geo.js';

// [springA, springB, summerA, summerB, autumnA, autumnB, winterA, winterB], density [sp, su, au, wi]
const SEASON = {
  oak: ['#6f9f2c', '#a5c53c', '#4b8a24', '#86b32c', '#cf6a1c', '#f0ac2c', '#7a5a34', '#8a6a3c', [0.94, 1, 0.86, 0]],
  maple: ['#79a634', '#b0c94a', '#589a2e', '#94c23a', '#d8321c', '#f28a1e', '#8a4a30', '#8a5a3c', [0.92, 1, 0.84, 0]],
  birch: ['#8fb838', '#bcd350', '#6aa02c', '#a2c23c', '#f5b616', '#ffe24a', '#8a7a44', '#8a7a44', [0.9, 0.96, 0.82, 0]],
  pine: ['#3f7a44', '#6fa04c', '#37703c', '#649444', '#39703c', '#66913f', '#35683f', '#557f48', [1, 1, 1, 1]],
  spruce: ['#2f6e42', '#69a24e', '#2a6538', '#578f42', '#2b6338', '#558a40', '#295c3a', '#4a7a48', [1, 1, 1, 1]],
  willow: ['#94b63c', '#c3d45c', '#76a336', '#aac44c', '#e8ba24', '#fbe05a', '#8a7a44', '#8a7a44', [0.95, 1, 0.84, 0]],
  apple: ['#6ea23a', '#a0c44a', '#4c8f30', '#7fb038', '#d8862a', '#f2bc3c', '#8a6a44', '#8a6a44', [0.75, 1, 0.84, 0]],
  cherry: ['#7aa648', '#a6c45a', '#4c8c34', '#7aae3e', '#dc5a26', '#ee9436', '#8a5a44', '#8a5a44', [0.35, 1, 0.84, 0]],
  linden: ['#7cad36', '#b2cd4a', '#579628', '#90ba36', '#efa81a', '#ffdc40', '#8a7a44', '#8a7a44', [0.93, 1, 0.84, 0]],
  box: ['#5f9a34', '#94bd44', '#478a2c', '#7aab34', '#66902c', '#a8ae38', '#5c6a3a', '#7a7444', [1, 1, 0.95, 0.62]],
  shrub: ['#659c36', '#9cc247', '#4c8c30', '#83b139', '#c4702c', '#eab040', '#6a6a44', '#7a7444', [0.96, 1, 0.9, 0]],
  berry: ['#6a9e38', '#9fc24a', '#568f32', '#86ad3a', '#c2521f', '#dd8a2e', '#7a5a3c', '#8a6a44', [0.95, 1, 0.84, 0]],
  juniper: ['#4a8060', '#7da674', '#427a58', '#719c6a', '#437656', '#6d9566', '#3e6e58', '#628a6c', [1, 1, 1, 1]],
  herb: ['#5c9c33', '#93c247', '#4a8e2c', '#7fb23a', '#7d8f31', '#aba03c', '#6d6a3c', '#86774a', [1, 1, 1, 1]],
  fern: ['#5fa036', '#94c44a', '#458c30', '#78af3c', '#b5842e', '#cfa540', '#6d5a38', '#7a6a44', [1, 1, 1, 0.55]],
  grass: ['#5c8f2a', '#93b63c', '#548526', '#86aa35', '#6f8429', '#a09c3c', '#8a8450', '#a39a64', [1, 1, 1, 0.75]],
};
// growth slots 17..31 (see geo.js GROW): [spring, summer, autumn, winter]
const GROWTH = [[0, 0, 0.25, 1], [1, 0, 0, 0], [0.9, 0, 0, 0], [0, 0.75, 1, 0], [0.75, 1, 0.45, 0], [0, 0.6, 1, 0.55], [1, 0.72, 0.45, 0], [0.7, 1, 0.85, 0], [1, 1, 0.75, 0], [0.7, 1, 0.8, 0], [0.45, 1, 0.95, 0], [1, 1, 0.9, 0], [0.7, 1, 0.8, 0], [0.7, 1, 1, 0], [1, 1, 0.92, 0]];

export const U = {
  natAtlas: { value: null }, uLeafA: { value: [] }, uLeafB: { value: [] }, uGrow: { value: new Float32Array(35).fill(1) }, uSize: { value: 2048 }, uFocus: { value: new THREE.Vector4(0, 0, 0, 30) }, uSee: { value: new THREE.Vector4(0, 0, -1, 0) },
};
const table = Object.entries(SEASON).sort((a, b) => PAL[a[0]] - PAL[b[0]]).map(([, s]) => ({ c: s.slice(0, 8).map((h) => new THREE.Color(h)), d: s[8] }));
for (let i = 0; i < 16; i++) { U.uLeafA.value.push(new THREE.Color()); U.uLeafB.value.push(new THREE.Color()); }
export const density = (pal) => U.uGrow.value[1 + pal];
const ramp = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Season as the plants feel it: lying snow means winter whatever the calendar says. flora: 1 = flowers and fresh growth allowed */
export const SEAS = { sp: 0, su: 1, au: 0, wi: 0, flora: 1 };
/** Blend seasonal palettes on the CPU, 16 species x 4 seasons */
export function updateSeason() {
  const sn = G.snow.value, k = ramp(0.02, 0.15, sn), w0 = G.spring.value * (1 - k), w1 = G.summer.value * (1 - k), w2 = G.autumn.value * (1 - k), w3 = G.winter.value * (1 - k) + k, g = U.uGrow.value, fl = 1 - ramp(0.1, 0.6, w3);
  SEAS.sp = w0; SEAS.su = w1; SEAS.au = w2; SEAS.wi = w3; SEAS.flora = fl;
  for (let i = 0; i < 16; i++) {
    const { c, d } = table[i];
    for (let k = 0; k < 2; k++) { const o = (k ? U.uLeafB : U.uLeafA).value[i], a = c[k], b = c[2 + k], e = c[4 + k], f = c[6 + k]; o.r = a.r * w0 + b.r * w1 + e.r * w2 + f.r * w3; o.g = a.g * w0 + b.g * w1 + e.g * w2 + f.g * w3; o.b = a.b * w0 + b.b * w1 + e.b * w2 + f.b * w3; }
    g[1 + i] = d[0] * w0 + d[1] * w1 + d[2] * w2 + d[3] * w3;
  }
  for (let i = 0; i < GROWTH.length; i++) { const a = GROWTH[i]; g[17 + i] = (a[0] * w0 + a[1] * w1 + a[2] * w2 + a[3] * w3) * (i === 0 || i === 5 ? 1 : fl); } // bare twigs and berries stay
  g[32] = 1 - fl; g[33] = fl; g[34] = ramp(0.05, 0.5, sn);
}

/** Coverage is written through alpha while the target's own alpha stays untouched */
export const COVERAGE = { alphaToCoverage: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.ZeroFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor };
export const WIND = `
  float natGust(vec2 p){ float a = dot(p, gWindDir)*0.13 - gTime*0.95;
    return 0.5 + 0.36*sin(a) + 0.22*sin(a*2.3 + p.x*0.09) + 0.12*sin(a*5.3 + p.y*0.23); }`;
const PARS = `
  attribute vec3 aPivot; attribute vec4 aA; attribute vec4 aB; attribute vec4 tintc;
  uniform vec3 uLeafA[16]; uniform vec3 uLeafB[16]; uniform float uGrow[35];
  varying vec2 vNUv; varying vec4 vNat;
  ${WIND}`;
// shared vertex body: seasonal growth, wind; writes 'transformed'
const BODY = `
  int nPal = int(aA.x + 0.5), nGi = int(aA.y + 0.5); float nRnd = aA.w / 255.0, nMode = aA.z > 8.5 ? -1.0 : aA.z;
  float nDen = nMode > 0.5 ? uGrow[1 + nPal] : nGi == 17 ? 1.1 : 1.0; // 1.1 marks bare twigs, they catch more snow
  float nG = uGrow[nGi], nGs = nGi == 0 ? 1.0 : (nG < 0.01 ? 0.0 : clamp(nG*1.35 - nRnd*0.35, 0.0, 1.0));
  if (nDen < 0.02) nGs = 0.0;
  mat4 nBM = batchingMatrix; vec3 nIP = nBM[3].xyz; float nS2 = dot(nBM[0].xyz, nBM[0].xyz);
  vec3 nCo = transformed - aPivot;
  if (aB.w > 0.002) { // camera-facing leaf card with a random tilt
    float nAn = (aB.w*255.0 - 1.0)/254.0*6.2831853, nLe = length(nCo)*sqrt(nS2); vec2 nQ = vec2(cos(nAn), sin(nAn))*nLe;
    vec3 nW = vec3(nQ, dot(nQ, vec2(nRnd - 0.5, fract(nRnd*7.3) - 0.5))*1.3) * mat3(viewMatrix);
    nCo = (nW * mat3(nBM)) / nS2;
  }
  transformed = aPivot + nCo * nGs;
  float nGu = natGust(nIP.xz) * (0.12 + gWind), nPh = dot(aPivot, vec3(1.9, 1.1, 1.6)) + nIP.x;
  vec3 nOff = vec3(gWindDir.x, 0.0, gWindDir.y) * (nGu * 0.34 * aB.y);
  nOff += vec3(sin(gTime*1.5 + nPh), 0.45*sin(gTime*1.9 + nPh*1.4), cos(gTime*1.3 + nPh)) * (0.05 * aB.y * (0.25 + nGu));
  nOff += vec3(sin(gTime*5.1 + nRnd*40.0 + position.x*3.0), 0.7*sin(gTime*6.3 + nRnd*70.0), cos(gTime*4.7 + nRnd*55.0)) * (0.045 * aB.z * (0.12 + nGu)) * nGs;
  transformed += (transpose(mat3(nBM)) * nOff) / nS2;
  vNUv = uv; vNat = vec4(aB.x, nRnd, nDen, nMode);`;
// cutout with mip-dependent boost so crowns do not thin out with distance
const CUT = `
  vec2 nDx = dFdx(vNUv)*uSize, nDy = dFdy(vNUv)*uSize; float nMip = max(0.0, 0.5*log2(max(dot(nDx,nDx), dot(nDy,nDy))));
  vec4 nTx = texture2D(natAtlas, vNUv); float nAl = vNat.w > 1.5 ? 1.0 : nTx.a * (1.0 + nMip*0.22); // crown cores are solid
  if (vNat.w > 0.5 && vNat.z < 0.995) { float nH = mix(nTx.g, vNat.y, 0.3); nAl *= 1.0 - smoothstep(vNat.z - 0.04, vNat.z + 0.02, nH); }`;

// what stands between the camera and the player melts away: a tube around the line between them; uSee = player as the camera sees him, w = its radius (0 = off)
const SEE = (pos) => `
  if (uSee.w > 0.02) {
    vec3 nVP = ${pos}; float nFar = length(uSee.xyz), nAt = dot(nVP, uSee.xyz) / nFar;
    if (nAt < nFar) {
      float nGap = length(nVP - uSee.xyz * (nAt / nFar)) - uSee.w * mix(1.0, 0.6, smoothstep(nFar - 2.5, nFar, nAt));
      nGap += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) * 0.5;
      nAl *= max(smoothstep(-0.25, 0.25, nGap), smoothstep(nFar - 0.7, nFar - 0.2, nAt));
    }
  }`;

/** Cheaper fragments for leafy, high-overdraw surfaces: no snow noise without snow, one-tap shadows (leaves hide the hard edge) */
export function lean(sh) {
  sh.fragmentShader = '#undef SHADOWMAP_TYPE_PCF_SOFT\n#undef SHADOWMAP_TYPE_PCF\n' + sh.fragmentShader.replace('float wzS = smoothstep(', 'float wzS = 0.0; if (gSnow > 0.002) wzS = smoothstep(');
}
export function foliageMaterial(quality) {
  const size = quality === 'low' ? 1024 : 2048; U.natAtlas.value = take('nature/atlas.js', 'foliageAtlas', [size]) || foliageAtlas(size); U.uSize.value = U.natAtlas.value.userData.size;
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0, side: THREE.DoubleSide, ...COVERAGE });
  const extra = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
        varying vec3 vCA; varying vec3 vCB; varying float vMix;`).replace('varying vec3 vWzPos;', `varying vec3 vWzPos;${PARS}`)
      .replace('wzP = modelMatrix * wzP;', `
        #ifdef USE_BATCHING
          wzP = batchingMatrix * wzP; wzN = mat3(batchingMatrix) * wzN;
        #endif
        wzP = modelMatrix * wzP;`)
      .replace('#include <color_vertex>', '').replace('#include <begin_vertex>', `#include <begin_vertex>
        ${BODY}
        int nSz = textureSize(batchingColorTexture, 0).x, nId = int(getIndirectIndex(gl_DrawID)); vec4 nIt = texelFetch(batchingColorTexture, ivec2(nId % nSz, nId / nSz), 0);
        vec3 nK = tintc.rgb * nIt.x * mix(vec3(1.0), vec3(1.16, 1.03, 0.78), nIt.y);
        if (nMode > 0.5) { vCA = uLeafA[nPal] * nK; vCB = uLeafB[nPal] * nK; vMix = nIt.z; } else { vCA = vCB = tintc.rgb; vMix = 0.0; }`);
    lean(sh);
    // snow settles on the outer leaves, the gaps between them stay dark
    sh.fragmentShader = sh.fragmentShader.replace('wzS = smoothstep(0.25, 0.75, wzUp', 'wzS = smoothstep(0.34, 0.80, wzUp + (vNat.w > 0.5 ? (nTx.r - 0.66)*1.1 - (1.0 - vNat.x)*0.35 : vNat.z - 1.0)')
      .replace('clamp(wzS,0.0,1.0));', 'clamp(wzS,0.0,1.0)); if (vNat.w > 0.5) diffuseColor.rgb *= mix(1.0, 0.72 + 0.34*nTx.r, clamp(wzS, 0.0, 1.0));');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
        uniform sampler2D natAtlas; uniform float uSize; uniform vec4 uSee; varying vec2 vNUv; varying vec4 vNat; varying vec3 vCA; varying vec3 vCB; varying float vMix;`)
      .replace('#include <color_fragment>', `${CUT}
        if (vNat.w > 0.5) nAl *= smoothstep(1.1, 3.0, length(vViewPosition)); // never blind the camera
        #ifndef NAT_ONCE
          ${SEE('-vViewPosition')}
        #endif
        #ifdef NAT_ONCE
          diffuseColor.a = 1.0; // the depth pass before has cut the outline
        #elif defined( ALPHA_TO_COVERAGE )
          diffuseColor.a = clamp((nAl - 0.42) / max(fwidth(nAl), 0.001) + 0.5, 0.0, 1.0); if (diffuseColor.a < 0.02) discard;
        #else
          if (nAl < 0.42) discard;
        #endif
        if (vNat.w > 0.5) {
          vec3 nC = mix(vCA, vCB, clamp(vMix*0.85 + (nTx.g - 0.5)*0.8 + (nTx.r - 0.5)*0.35, 0.0, 1.0));
          nC = mix(nC, vec3(0.30, 0.17, 0.075), nTx.b*0.85) * (0.14 + 1.20*nTx.r);
          float nA = vNat.x; nC = mix(nC, nC*vec3(1.14, 1.09, 0.86), smoothstep(0.55, 1.0, nA)); diffuseColor.rgb = nC * mix(vec3(0.27, 0.36, 0.32), vec3(1.0), nA);
        } else if (vNat.w < -0.5) { // stone: triplanar mottling, veins, moss already in the vertex colour
          vec3 nP = vWzPos*2.2, nN = abs(normalize(vWzNormal)); nN /= nN.x + nN.y + nN.z;
          float nM = nN.x*wzNoise(nP.zy) + nN.y*wzNoise(nP.xz) + nN.z*wzNoise(nP.xy); nP *= 4.3; float nF = nN.x*wzNoise(nP.zy) + nN.y*wzNoise(nP.xz) + nN.z*wzNoise(nP.xy); nP *= 3.1; float nH2 = nN.x*wzNoise(nP.zy) + nN.y*wzNoise(nP.xz) + nN.z*wzNoise(nP.xy);
          diffuseColor.rgb = vCA * (0.42 + 0.36*nM + 0.24*nF + 0.18*nH2) * (1.0 - 0.22*smoothstep(0.05, 0.0, abs(nF - 0.5))*smoothstep(0.42, 0.7, nM)) * mix(0.34, 1.0, vNat.x);
        } else diffuseColor.rgb = pow(nTx.rgb, vec3(2.2)) * vCA * mix(0.28, 1.0, vNat.x);`)
      .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
          if (vNat.w > 0.5) { float nB = saturate(dot(geometryViewDir, -directionalLights[0].direction)*0.5 + 0.5);
            reflectedLight.directDiffuse += diffuseColor.rgb * directionalLights[0].color * (nB*nB*nB*0.10*vNat.x*vNat.x); }
        #endif`);
  };
  return weatherize(mat, { snow: 0.95, wet: 0.7, extra, extraKey: 'nature-foliage' });
}
/** Outline only, for the depth pass before the plants; `soft` keeps the slightly wider outline of medium. */
export function foliageFirst(soft) {
  const m = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide }); m.colorWrite = false;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U, { gTime: G.time, gWind: G.wind, gWindDir: G.windDir });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n uniform float gTime; uniform float gWind; uniform vec2 gWindDir; varying vec3 vNatV;${PARS}`).replace('#include <project_vertex>', '#include <project_vertex>\n vNatV = mvPosition.xyz;').replace('#include <begin_vertex>', `#include <begin_vertex>\n${BODY}`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n uniform sampler2D natAtlas; uniform float uSize; uniform vec4 uSee; varying vec3 vNatV; varying vec2 vNUv; varying vec4 vNat;').replace('#include <map_fragment>', `${CUT}
        if (vNat.w > 0.5) nAl *= smoothstep(1.1, 3.0, 1.0 / gl_FragCoord.w);
        ${SEE('vNatV')}
        if (nAl < 0.42${soft ? ' - 0.48 * fwidth(nAl)' : ''}) discard;`);
  };
  m.customProgramCacheKey = () => 'nature-first' + (soft ? 1 : 0);
  return m;
}
export function foliageDepth() {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U, { gTime: G.time, gWind: G.wind, gWindDir: G.windDir });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n uniform float gTime; uniform float gWind; uniform vec2 gWindDir;${PARS}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${BODY}`)
      .replace('#include <project_vertex>', '#include <project_vertex>\n if (nMode > 0.5 || aB.w > 0.0) gl_Position.z -= projectionMatrix[2][2] * 0.55;'); // crowns shade themselves only from deeper layers
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n uniform sampler2D natAtlas; uniform float uSize; varying vec2 vNUv; varying vec4 vNat;').replace('#include <map_fragment>', `${CUT}\n if (nAl < 0.42) discard;`);
  };
  m.customProgramCacheKey = () => 'nature-depth';
  return m;
}
