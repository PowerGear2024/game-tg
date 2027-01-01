/** Materials of the apartment blocks: near and middle distance (one batch), cutaway storey, baking of the far tiles, far view of the whole city. */
import * as THREE from 'three';
import { G, weatherize } from '../lib/shared.js';
import { LAYERS, SCALE } from './textures.js';
import { MAXG, MAXR, PLANTS } from './material.js';

/** Line patterns drawn by the shader over a wall layer (aux byte of everything that is not glass). u, v = metres along the wall and above the ground floor. */
export const PAT = { NONE: 0, RUST: 1, SEAM: 2, TILE: 3, RIB: 4, SIDE: 5, BALU: 6, STRIPE: 7, STAND: 8, GRATE: 9 };
/** Window frames: code = layout + 8 * colour, kept in the blue channel of a pane. */
export const FRAME = { CROSS: 0, SIDE: 1, WING: 2, LOGGIA: 3, SHOP: 4, WIDE: 5, GRID: 6, PLAIN: 7 };
export const TINT = { WHITE: 0, BROWN: 1, CREAM: 2, DARK: 3, GREEN: 4, BLUE: 5 };
/** Shared by all blocks: share of lit windows of flats, staircases, shops; the opened house (its instance matrix carries a mark, y = OPEN): (cut height, section + 1). */
export const OPEN = 0.0005;
export const BU = { lit: { value: new THREE.Vector4() }, clip: { value: new THREE.Vector2(1e4, -1) } };

const glf = (v) => (Number.isInteger(v) ? v + '.0' : String(v));
export const GLSL = `
  float bh1(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float bln(float x, float w, float f){ return (1.0 - smoothstep(w - f * 0.5, w + f, abs(x))) * min(1.0, 2.0 * w / max(f, 1e-4)); }
  /* 1 on the frame of a window; q = 0..1 inside it */
  float bframe(vec2 q, float st, vec2 f){
    vec2 e = 0.5 - abs(q - 0.5); float r = max(1.0 - smoothstep(0.045, 0.045 + f.x, e.x), 1.0 - smoothstep(0.04, 0.04 + f.y, e.y));
    if (st < 0.5) { r = max(r, bln(q.x - 0.5, 0.028, f.x)); if (q.x > 0.5) r = max(r, bln(q.y - 0.7, 0.022, f.y)); }
    else if (st < 1.5) r = max(r, bln(q.x - 0.38, 0.03, f.x));
    else if (st < 2.5) r = max(r, max(bln(q.x - 0.5, 0.028, f.x), bln(q.y - 0.68, 0.024, f.y)));
    else if (st < 3.5) r = max(r, bln(fract(q.x * 4.0 + 0.5) - 0.5, 0.055, f.x * 4.0));
    else if (st < 4.5) r = max(r, bln(q.y - 0.8, 0.012, f.y));
    else if (st < 5.5) r = max(r, max(bln(q.x - 0.333, 0.018, f.x), bln(q.x - 0.667, 0.018, f.x)));
    else if (st < 6.5) r = max(r, max(bln(fract(q.x * 3.0 + 0.5) - 0.5, 0.04, f.x * 3.0), bln(fract(q.y * 4.0 + 0.5) - 0.5, 0.045, f.y * 4.0)));
    return clamp(r, 0.0, 1.0); }
  vec3 bfcol(float c){ return c < 0.5 ? vec3(0.80, 0.81, 0.80) : c < 1.5 ? vec3(0.13, 0.06, 0.03) : c < 2.5 ? vec3(0.62, 0.55, 0.42) : c < 3.5 ? vec3(0.03, 0.034, 0.04) : c < 4.5 ? vec3(0.05, 0.13, 0.08) : vec3(0.07, 0.14, 0.24); }
  vec3 bpat(float id, vec2 p, vec2 f){ vec3 k = vec3(1.0);
    if (id < 1.5) { float r = floor(p.y / 0.5), s = p.x / 1.15 + 0.5 * mod(r, 2.0), j = max(bln(fract(p.y / 0.5 + 0.5) - 0.5, 0.05, f.y / 0.5), bln(fract(s + 0.5) - 0.5, 0.02, f.x / 1.15)); k *= (1.0 - 0.42 * j) * (0.95 + 0.1 * bh1(vec2(floor(s), r))); }
    else if (id < 3.5) { vec2 c = p / 3.0, i = floor(c), d = fract(c + 0.5) - 0.5; float j = max(bln(d.x, 0.009, f.x / 3.0), bln(d.y, 0.009, f.y / 3.0)), sm = max(exp(-abs(d.x) * 40.0), exp(-abs(d.y) * 26.0)); k *= (0.93 + 0.13 * bh1(i)) * (1.0 - 0.10 * sm) * (1.0 - 0.5 * j);
      if (id > 2.5) { vec2 t = p / 0.12; float g = max(bln(fract(t.x) - 0.5, 0.05, f.x / 0.12), bln(fract(t.y) - 0.5, 0.05, f.y / 0.12)); k *= (1.0 - 0.22 * g) * (1.0 + (bh1(floor(t + 0.5)) - 0.5) * 0.28 * (1.0 - smoothstep(0.3, 1.0, f.x / 0.12))); } }
    else if (id < 4.5) { float a = 1.0 - smoothstep(0.02, 0.09, f.x); k *= 1.0 + a * 0.24 * sin(p.x * 48.0); }
    else if (id < 5.5) { float d = fract(p.y / 0.18), a = 1.0 - smoothstep(0.04, 0.16, f.y); k *= 1.0 - a * 0.35 * smoothstep(0.75, 1.0, d) + a * 0.05; }
    else if (id < 6.5) { float u = abs(fract(p.x / 0.24) - 0.5), w = 0.20 + 0.11 * sin(fract(p.y) * 9.0 - 1.2), a = smoothstep(0.1, 0.4, f.x), g = smoothstep(w, w + 0.04 + f.x / 0.24, u) * (1.0 - a); k *= (1.0 - 0.72 * g) * (1.0 - 0.36 * a); }
    else if (id < 7.5) k = mix(vec3(1.0), vec3(2.4), smoothstep(0.5 - f.x * 2.0, 0.5 + f.x * 2.0, abs(fract(p.x / 0.5) * 2.0 - 1.0)));
    else if (id < 8.5) k *= (1.0 - 0.3 * bln(fract(p.x / 0.55 + 0.5) - 0.5, 0.045, f.x / 0.55)) * (0.94 + 0.1 * bh1(vec2(floor(p.x / 0.55 + 0.5), 3.0)));
    else { vec2 t = p / vec2(0.13, 0.5); k *= 0.35 + 0.65 * max(bln(fract(t.x) - 0.5, 0.12, f.x / 0.13), bln(fract(t.y) - 0.5, 0.05, f.y / 0.5)); }
    return k; }
  /* glass by day and by night. l = 0..1 light, h = hash of the window, kind 0 flat 1 stairs 2 shop */
  void bglass(vec2 q, float l, float h, float kind, float fr, float night, out vec3 dif, out vec3 emi){
    float side = smoothstep(0.30, 0.42, abs(q.x - 0.5) + 0.06 * sin(q.y * 5.0 + h * 40.0)) * step(0.25, fract(h * 7.0)), low = step(0.72, fract(h * 13.0)) * smoothstep(0.55, 0.5, q.y), cur = max(side, low * 0.7) * (1.0 - step(0.5, kind)), fold = 0.75 + 0.25 * sin(q.x * 46.0);
    vec3 cc = mix(vec3(0.50, 0.44, 0.36), mix(vec3(0.42, 0.20, 0.13), vec3(0.20, 0.30, 0.30), fract(h * 29.0)), step(0.6, fract(h * 17.0)));
    vec3 ins = mix(vec3(0.055, 0.050, 0.048) * (0.6 + q.y), cc * fold, cur * 0.7), sky = mix(vec3(0.30, 0.46, 0.66), vec3(0.72, 0.82, 0.92), q.y) * (1.0 - night * 0.94);
    float streak = smoothstep(0.05, 0.0, abs(fract((q.x + q.y * 0.6) * 1.3 + h * 3.0) - 0.35) - 0.10); dif = ins * 0.8 + sky * (0.10 + 0.10 * streak + 0.5 * fr);
    float hot = 1.0 - 0.75 * length((q - vec2(0.5, 0.62)) * vec2(1.0, 0.9)), t = fract(h * 23.0);
    vec3 lamp = kind > 1.5 ? vec3(1.0, 0.70, 0.36) : kind > 0.5 ? vec3(0.95, 0.72, 0.42) : t < 0.62 ? vec3(1.0, 0.47, 0.13) : t < 0.86 ? vec3(1.0, 0.66, 0.32) : t < 0.96 ? vec3(0.74, 0.84, 1.0) : vec3(1.0, 0.44, 0.34);
    emi = lamp * mix(vec3(0.75, 0.62, 0.5), vec3(1.0), hot) * (0.35 + 1.0 * hot) * mix(1.0, fold * 0.8, cur * 0.75) * l * (0.65 + 0.5 * fract(h * 31.0)) * mix(0.85, 1.1, night); }`;

const VPARS = `
  attribute vec2 aUv; attribute vec4 aCol; attribute vec4 aMeta; varying vec2 vUvA; varying vec4 vColA; varying vec3 vLoc; flat varying vec4 vMeta;`;
const bits = 'bool bbit(float f, float b){ return mod(floor(f / b + 0.01), 2.0) > 0.5; }';
const consts = (tex) => `const float GAIN[${LAYERS}] = float[${LAYERS}](${Array.from(tex.gain, (g) => g.toFixed(3)).join(',')}); const vec2 SCL[${LAYERS}] = vec2[${LAYERS}](${SCALE.map((s) => `vec2(${glf(s[0])},${glf(s[1])})`).join(',')});`;

/** mode: 'block' | 'clip' (one house is open: everything of it above the cut is left out) | 'cut' (outer wall of the open storey, sinks by groups like in a house) */
export function makeBlockMaterial(tex, mode, st) {
  const cut = mode === 'cut', clip = mode === 'clip', m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  const extra = (sh) => {
    Object.assign(sh.uniforms, { tAlb: { value: tex.albedo }, tNrm: { value: tex.normal }, tSign: { value: tex.blockSign }, bNight: G.night, bLamps: G.lamps, bSnow: G.snow, uLit: BU.lit, uPlant: PLANTS, uClip: BU.clip }, cut ? { uCut: st.uCut, uRoom: st.uRoom, uOpen: st.uOpen } : {});
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n${VPARS} uniform vec2 uPlant; ${cut ? `uniform vec4 uCut[${MAXG / 4}]; flat varying float vCut;` : ''}${clip ? 'flat varying float vOpen;' : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vUvA = aUv; vColA = aCol; vMeta = floor(aMeta + 0.5); if (vMeta.z > 191.5) { if (uPlant.y <= 0.0) transformed = vec3(0.0, -90.0, 0.0); else transformed.y -= 0.08 * (1.0 - uPlant.y); }
        ${cut ? 'int gi = int(vMeta.y); vCut = uCut[gi / 4][gi - (gi / 4) * 4]; if (mod(vMeta.z, 2.0) > 0.5) transformed.y = min(transformed.y, vCut);' : ''} vLoc = transformed; ${clip ? '\n#ifdef USE_BATCHING\n vOpen = batchingMatrix[3].y > 0.0002 ? 1.0 : 0.0;\n#else\n vOpen = 0.0;\n#endif\n' : ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${cut ? 'if (vCut < -50.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);' : ''}`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
        precision highp sampler2DArray; uniform sampler2DArray tAlb; uniform sampler2DArray tNrm; uniform sampler2D tSign; uniform float bNight, bLamps, bSnow; uniform vec4 uLit; varying vec2 vUvA; varying vec4 vColA; varying vec3 vLoc; flat varying vec4 vMeta; ${bits} ${consts(tex)} ${GLSL}
        ${cut ? `uniform vec4 uRoom[${MAXR}]; uniform float uOpen; flat varying float vCut;` : ''}${clip ? 'uniform vec2 uClip; flat varying float vOpen;' : ''} vec4 bN; vec3 bEmi; float bRg;`)
      .replace('#include <map_fragment>', `
        ${clip ? 'if (vOpen > 0.5 && (vLoc.y > uClip.x || (vMeta.y > 0.5 && abs(vMeta.y - uClip.y) < 0.5))) discard;' : ''}
        ${cut ? 'if (vLoc.y > vCut - 0.0015 && !bbit(vMeta.z, 1.0)) discard;' : ''}
        bool isPane = bbit(vMeta.z, 4.0), isLamp = bbit(vMeta.z, 8.0); bEmi = vec3(0.0); bRg = -1.0; vec3 tint = vColA.rgb * vColA.rgb; float lay = vMeta.x;
        if (isPane) { vec2 q = clamp(vColA.rg, 0.0, 1.0), f = fwidth(q); float code = floor(vColA.b * 255.0 + 0.5), fc = floor(code / 8.0), fr = bframe(q, code - fc * 8.0, f), h = vColA.a, kind = vMeta.w;
          ${cut ? 'float l = uRoom[int(vMeta.w + 0.5)].w; kind = 0.0; if (fr < 0.5 && uOpen > 0.5) discard;' : 'float l = step(h, kind < 0.5 ? uLit.x : kind < 1.5 ? uLit.y : uLit.z) * bLamps;'}
          vec3 dif, emi; bglass(q, l, h, kind, pow(1.0 - clamp(abs(dot(normalize(vViewPosition), normalize(vNormal))), 0.0, 1.0), 3.0), bNight, dif, emi);
          diffuseColor.rgb = mix(dif, bfcol(fc), fr); bEmi = emi * (1.0 - fr); bRg = mix(0.10, 0.6, fr); bN = vec4(0.5, 0.5, 1.0, 1.0); }
        else { vec4 tx = texture(tAlb, vec3(vUvA, lay)); bN = texture(tNrm, vec3(vUvA, lay)); diffuseColor.rgb = tx.rgb * GAIN[int(lay + 0.5)] * tint;
          if (bbit(vMeta.z, 32.0)) { diffuseColor.rgb = texture2D(tSign, vUvA).rgb; bN = vec4(0.5, 0.5, 0.55, 1.0); bEmi = diffuseColor.rgb * bLamps * 0.55 * vMeta.w; }
          else if (isLamp) bEmi = tint * mix(0.25, 2.6, bLamps);
          else { diffuseColor.rgb *= mix(1.0, bN.a, 0.65) * vColA.a; if (vMeta.w > 0.5) { vec2 p = vUvA * SCL[int(lay + 0.5)]; diffuseColor.rgb *= bpat(vMeta.w, p, fwidth(p)); }
            float up = normalize(vWzNormal).y, cov = smoothstep(0.02, 0.15, bSnow); if (cov > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.86, 0.95), smoothstep(0.30, 0.6, up) * smoothstep(1.0 - cov, 1.15 - cov, 0.15 + 0.85 * wzNoise(vLoc.xz * 1.9)) * 0.92); } }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = bRg > 0.0 ? bRg : max(roughnessFactor * bN.b, 0.05);')
      .replace('#include <normal_fragment_maps>', `if (!isPane) { vec3 dp1 = dFdx(-vViewPosition), dp2 = dFdy(-vViewPosition); vec2 du1 = dFdx(vUvA), du2 = dFdy(vUvA);
          vec3 q0 = cross(dp2, normal), q1 = cross(normal, dp1), T = q0 * du1.x + q1 * du2.x, B = q0 * du1.y + q1 * du2.y; float dt = max(dot(T, T), dot(B, B)), sc = dt == 0.0 ? 0.0 : inversesqrt(dt);
          vec3 mn = vec3(bN.xy * 2.0 - 1.0, 0.0); mn.z = sqrt(max(0.05, 1.0 - dot(mn.xy, mn.xy))); normal = normalize(T * sc * mn.x + B * sc * mn.y + normal * mn.z); }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += bEmi;');
  };
  weatherize(m, { snow: 0, wet: 0.7, extra, extraKey: 'blk' + mode }); m.userData.isBuilding = true; m.name = 'block-' + mode; return m;
}

/** Bakes a section wall into a tile. rgb = colour (house wall drawn in white, halved), a: 0 glass … 0.5 own colour … 1 colour of the house wall. Glass: r = hash, g = height in the window, b = kind. */
export function makeBakeMaterial(tex) {
  return new THREE.ShaderMaterial({
    uniforms: { tAlb: { value: tex.albedo }, tNrm: { value: tex.normal } }, side: THREE.DoubleSide,
    vertexShader: `${VPARS} varying vec3 vN; void main(){ vUvA = aUv; vColA = aCol; vMeta = floor(aMeta + 0.5); vLoc = position; vN = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); if (vMeta.z > 191.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }`,
    fragmentShader: `precision highp float; precision highp sampler2DArray; uniform sampler2DArray tAlb; uniform sampler2DArray tNrm; varying vec2 vUvA; varying vec4 vColA; varying vec3 vLoc; flat varying vec4 vMeta; varying vec3 vN; ${bits} ${consts(tex)} ${GLSL}
      void main(){ float lay = vMeta.x; if (bbit(vMeta.z, 4.0)) { vec2 q = clamp(vColA.rg, 0.0, 1.0); float code = floor(vColA.b * 255.0 + 0.5), fc = floor(code / 8.0), fr = bframe(q, code - fc * 8.0, fwidth(q)); if (fr > 0.55) { gl_FragColor = vec4(sqrt(bfcol(fc)), 0.5); return; } gl_FragColor = vec4(max(0.04, vColA.a), q.y, vMeta.w * 0.4, 0.0); return; }
        vec4 tx = texture(tAlb, vec3(vUvA, lay)); vec3 c = tx.rgb * GAIN[int(lay + 0.5)] * vColA.rgb * vColA.rgb * vColA.a; if (vMeta.w > 0.5) { vec2 p = vUvA * SCL[int(lay + 0.5)]; c *= bpat(vMeta.w, p, fwidth(p)); }
        c *= clamp(0.62 + 0.36 * vN.z + 0.30 * vN.y, 0.2, 1.15); float own = vMeta.y > 253.5 ? 1.0 : 0.5; gl_FragColor = vec4(sqrt(clamp(c * (own > 0.75 ? 0.5 : 1.0), 0.0, 1.0)), own); }`,
  });
}

/** Whole city in one draw: instanced low-poly houses with baked walls. A house = 4 texels: x y z rot | w H floors sections | wall trim roof tile | eaves roofHeight seed - */
export function makeFarMaterial(data, tiles, rows) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0 });
  const extra = (sh) => {
    Object.assign(sh.uniforms, { tData: { value: data }, tTile: tiles.tex, uTile: tiles.ready, bNight: G.night, bLamps: G.lamps, bSnow: G.snow, uLit: BU.lit });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
      attribute vec4 aKind; attribute float aId; uniform highp sampler2D tData; varying vec3 vFace; flat varying vec2 vBlk; flat varying vec3 vWall; flat varying float vPart; flat varying vec4 vSize;
      vec3 unpk(float v){ return vec3(floor(v / 65536.0), mod(floor(v / 256.0), 256.0), mod(v, 256.0)) / 255.0; }`)
      .replace('#include <beginnormal_vertex>', `int bi = int(aId + 0.5); vec4 d0 = texelFetch(tData, ivec2(0, bi), 0), d1 = texelFetch(tData, ivec2(1, bi), 0), d2 = texelFetch(tData, ivec2(2, bi), 0), d3 = texelFetch(tData, ivec2(3, bi), 0);
        float hw = d1.x * 0.5, k = aKind.w, ov = d3.x; vec3 P = position, vP = vec3(P.x * hw, P.y * d1.y, P.z * 5.5), objectNormal = normal; vPart = k; vFace = vec3(0.0); vSize = d1;
        if (k < 0.5) vFace = vec3(aKind.x > 0.5 ? 0.5 - P.z * normal.x * 0.5 : 0.5 + P.x * normal.z * 0.5, P.y * d1.y, aKind.x > 0.5 ? 2.0 : normal.z > 0.0 ? 0.0 : 1.0);
        else if (k < 1.5) vP = vec3(sign(P.x) * (hw + ov * aKind.y), d1.y - 0.32 + P.y * 0.5, sign(P.z) * (5.5 + ov * aKind.y));
        else { bool hip = d3.y > 0.05; vP = P.y > 0.5 ? vec3(sign(P.x) * (hip ? max(0.0, hw - 5.5) : hw + ov), d1.y + 0.18 + d3.y, hip ? 0.0 : sign(P.z) * 0.001) : vec3(sign(P.x) * (hw + ov), d1.y + 0.18, sign(P.z) * (5.5 + ov)); objectNormal = normalize(normal * d3.y / 5.5 + vec3(0.0, 1.0, 0.0)); }
        float cr = cos(d0.w), sr = sin(d0.w); objectNormal = vec3(objectNormal.x * cr + objectNormal.z * sr, objectNormal.y, -objectNormal.x * sr + objectNormal.z * cr);
        vWall = unpk(k < 0.5 ? d2.x : k < 1.5 ? d2.y : d2.z); vBlk = vec2(d2.w, d3.z);`)
      .replace('#include <begin_vertex>', 'vec3 transformed = vec3(vP.x * cr + vP.z * sr + d0.x, vP.y + d0.y, -vP.x * sr + vP.z * cr + d0.z);').replace('wzN = normal;', 'wzN = objectNormal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      precision highp sampler2DArray; uniform sampler2DArray tTile; uniform float uTile, bNight, bLamps, bSnow; uniform vec4 uLit; varying vec3 vFace; flat varying vec2 vBlk; flat varying vec3 vWall; flat varying float vPart; flat varying vec4 vSize; vec3 bEmi; float bRg; ${GLSL}`)
      .replace('#include <map_fragment>', `bEmi = vec3(0.0); bRg = 0.9; vec3 wall = vWall * vWall; diffuseColor.rgb = wall;
        if (vPart < 0.5) { bool gable = vFace.z > 1.5, back = vFace.z > 0.5 && !gable; float s = clamp(floor((vFace.y - 0.2) / 3.0), 0.0, vSize.z - 1.0), u = vFace.x * (gable ? 1.0 : vSize.w), e = min(floor(u), vSize.w - 1.0); vec2 q = vec2(u - e, clamp((vFace.y - 0.2) / 3.0 - s, 0.012, 0.988));
          float row = gable ? 5.0 : s < 0.5 ? 0.0 : s > vSize.z - 1.5 ? 4.0 : s < 1.5 ? 1.0 : 2.0 + mod(s, 2.0); const float N = ${glf(rows)}; vec2 w = vec2(u, vFace.y / 3.0 / N), lim = vec2(0.03, 0.16 / N);
          vec4 t = textureGrad(tTile, vec3(q.x, (row + q.y) / N, vBlk.x + (back ? 1.0 : 0.0)), clamp(dFdx(w), -lim, lim), clamp(dFdy(w), -lim, lim)); t = mix(vec4(0.66, 0.66, 0.66, 1.0), t, uTile);
          float gl = clamp(1.0 - t.a * 2.0, 0.0, 1.0), wl = clamp(t.a * 2.0 - 1.0, 0.0, 1.0); vec3 c = t.rgb * t.rgb; c = mix(c, c * wall * 2.0, wl);
          float kind = floor(t.b * 2.5 + 0.5), h = fract(t.r * 5.17 + bh1(vec2(e + s * 17.0 + vFace.z * 7.0, vBlk.y))), l = step(h, kind < 0.5 ? uLit.x : kind < 1.5 ? uLit.y : uLit.z) * bLamps; vec3 dif, emi;
          bglass(vec2(0.5, t.g), l, h, kind, 0.15, bNight, dif, emi); diffuseColor.rgb = mix(c, dif, gl); bEmi = emi * gl; bRg = mix(0.9, 0.25, gl); }
        else { float cov = smoothstep(0.02, 0.15, bSnow) * smoothstep(0.3, 0.6, normalize(vWzNormal).y); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.86, 0.95), cov * 0.92); }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = bRg;').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += bEmi;');
  };
  weatherize(m, { snow: 0, wet: 0.6, extra, extraKey: 'blkfar' }); m.name = 'block-far'; return m;
}
