/** One uber material for everything a building is made of. Per-building state lives in uniform arrays, so a whole house is a single draw. */
import * as THREE from 'three';
import { G, weatherize } from '../lib/shared.js';
import { LAYERS } from './textures.js';

export const MAXG = 128, MAXD = 28, MAXR = 28, MAXL = 6;

/** x = share of summer plants gone, y = snow lying in the window boxes (same thresholds as nature/winter.js). */
export const PLANTS = { value: new THREE.Vector2() };
export function plantSeason() { const s = G.snow.value, w = G.winter.value, r = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }; PLANTS.value.set(Math.max(r(0.02, 0.15, s), r(0.1, 0.6, w)), r(0.02, 0.15, s)); }

export function makeState() {
  const cut = new Float32Array(MAXG).fill(1e4), doors = new Float32Array(MAXD * 4), rooms = new Float32Array(MAXR * 4), lamps = new Float32Array(MAXL * 4);
  return { cut, doors, rooms, lamps, uCut: { value: cut }, uDoor: { value: doors }, uRoom: { value: rooms }, uLampPos: { value: lamps }, uOpen: { value: 0 } };
}

const VERT_PARS = `
  attribute vec2 aUv; attribute vec4 aCol; attribute vec4 aMeta;
  uniform vec4 uCut[${MAXG / 4}]; uniform vec4 uDoor[${MAXD}]; uniform vec2 uPlant;
  varying vec2 vUvA; varying vec4 vColA; varying vec3 vLoc; flat varying vec4 vMeta; flat varying float vCut;
  bool bbit(float f, float b){ return mod(floor(f / b + 0.01), 2.0) > 0.5; }
  vec2 brot(vec2 p, float a){ float c = cos(a), s = sin(a); return vec2(p.x*c + p.y*s, -p.x*s + p.y*c); }
  float cutOf(float g){ int i = int(g + 0.5); return uCut[i / 4][i - (i / 4) * 4]; }`;
const VERT_MOVE = `
  vUvA = aUv; vColA = vec4(aCol.rgb * aCol.rgb, aCol.a); vMeta = floor(aMeta + 0.5); vCut = cutOf(aMeta.y);
  if (bbit(aMeta.z, 2.0)) { vec4 dr = uDoor[int(aMeta.w + 0.5)]; transformed.xz = dr.xy + brot(transformed.xz - dr.xy, dr.z); }
  if (bbit(aMeta.z, 1.0)) transformed.y = min(transformed.y, vCut);
  if (aMeta.z > 63.5) { float w = aMeta.w / 255.0; bool hid; if (aMeta.z > 191.5) { transformed.y -= 0.12 * (1.0 - uPlant.y); hid = uPlant.y <= 0.0; } else hid = aMeta.z > 127.5 ? uPlant.x <= w : uPlant.x > w; if (hid) transformed = vec3(0.0, -9.0, 0.0); }
  vLoc = transformed;`;
const VERT_NORMAL = `if (bbit(aMeta.z, 2.0)) objectNormal.xz = brot(objectNormal.xz, uDoor[int(aMeta.w + 0.5)].z);`;
const VERT_HIDE = `if (vCut < -50.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);`;
const FRAG_CUT = `if (vLoc.y > vCut - 0.0015 && !bbit(vMeta.z, 1.0)) discard;`;
const HASH = `float bhash(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }`;

/** kind: 'shell' (outdoor, weathered) | 'inner' (indoor surfaces). cut=false compiles without discard for distant houses, cut='cell' = many far houses in one mesh (group and room index = slot of the house). */
export function makeMaterial(tex, st, kind, cut) {
  const cell = cut === 'cell', hide = !!cut; if (cell) cut = false;
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  const gains = Array.from(tex.gain, (g) => g.toFixed(3)).join(',');
  const extra = (sh) => {
    Object.assign(sh.uniforms, { uCut: st.uCut, uDoor: st.uDoor, uRoom: st.uRoom, uLampPos: st.uLampPos, uOpen: st.uOpen, uPlant: PLANTS, tAlb: { value: tex.albedo }, tNrm: { value: tex.normal }, tSign: { value: tex.sign }, bNight: G.night, bLamps: G.lamps, bSnow: G.snow, bTime: G.time });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + VERT_PARS).replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n' + VERT_NORMAL)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_MOVE).replace('#include <project_vertex>', '#include <project_vertex>\n' + (hide ? VERT_HIDE : ''));
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      precision highp sampler2DArray; uniform sampler2DArray tAlb; uniform sampler2DArray tNrm; uniform sampler2D tSign; uniform vec4 uRoom[${MAXR}]; uniform vec4 uDoor[${MAXD}]; uniform vec4 uLampPos[${MAXL}]; uniform float uOpen, bNight, bLamps, bSnow;
      varying vec2 vUvA; varying vec4 vColA; varying vec3 vLoc; flat varying vec4 vMeta; flat varying float vCut; const float GAIN[${LAYERS}] = float[${LAYERS}](${gains});
      bool bbit(float f, float b){ return mod(floor(f / b + 0.01), 2.0) > 0.5; } ${HASH} vec4 bN; vec3 bEmi;`)
      .replace('#include <map_fragment>', `
        ${cut ? FRAG_CUT : ''}
        bool isPane = bbit(vMeta.z, 4.0), isLamp = bbit(vMeta.z, 8.0); bEmi = vec3(0.0);
        ${cut ? 'if (isPane && (vMeta.w < 26.5 || bbit(vMeta.z, 2.0)) && bhash(gl_FragCoord.xy) < uOpen) discard;' : ''}
        float lay = vMeta.x; vec4 tx = texture(tAlb, vec3(vUvA, lay)); bN = texture(tNrm, vec3(vUvA, lay));
        diffuseColor.rgb = tx.rgb * GAIN[int(lay + 0.5)] * max(vColA.rgb, 0.0);
        if (bbit(vMeta.z, 32.0)) { diffuseColor.rgb = texture2D(tSign, vUvA).rgb; bN = vec4(0.5, 0.5, 0.55, 1.0); bEmi = diffuseColor.rgb * bLamps * 0.25; }
        else if (isPane) { // vColA.r^.5 / .g^.5 = position inside the whole window, .a = brightness of this window
          vec2 q = sqrt(clamp(vColA.rg, 0.0, 1.0)); float lit = bbit(vMeta.z, 2.0) ? uDoor[int(vMeta.w + 0.5)].w : uRoom[int(vMeta.w + 0.5)].w;${cell ? ' lit = step(vColA.a, lit);' : ''}
          float side = smoothstep(0.30, 0.42, abs(q.x - 0.5) + 0.07 * sin(q.y * 5.0 + 1.0)), fold = 0.75 + 0.25 * sin(q.x * 46.0), top = smoothstep(0.80, 0.86, q.y);
          vec3 inside = mix(vec3(0.10, 0.075, 0.055) * (0.7 + q.y), vec3(0.55, 0.42, 0.30) * fold, max(side, top) * 0.75);
          vec3 vd = normalize(vViewPosition); float fr = pow(1.0 - clamp(abs(dot(vd, normalize(vNormal))), 0.0, 1.0), 3.0);
          vec3 sky = mix(vec3(0.35, 0.55, 0.80), vec3(0.75, 0.86, 0.95), q.y) * (1.0 - bNight * 0.93);
          float streak = smoothstep(0.05, 0.0, abs(fract((q.x + q.y * 0.6) * 1.3 + 0.2) - 0.35) - 0.10);
          diffuseColor.rgb = inside * 0.8 + sky * (0.06 + 0.10 * streak + 0.45 * fr);
          float hot = 1.0 - 0.75 * length((q - vec2(0.5, 0.62)) * vec2(1.0, 0.9)), day = 0.30 * (1.0 - bNight);
          bEmi = mix(vec3(1.0, 0.28, 0.035), vec3(1.0, 0.52, 0.13), hot * hot) * (0.35 + 1.15 * hot) * mix(1.0, fold * 0.85, max(side, top) * 0.8) * max(lit * mix(0.85, 1.05, bNight), day * 0.55);
        } else if (isLamp) { bEmi = clamp(vColA.rgb, 0.0, 1.0) * mix(0.35, 3.2, bLamps); }
        else { diffuseColor.rgb *= mix(1.0, bN.a, 0.65) * vColA.a; ${kind === 'shell' ? 'if (bSnow > 0.01 && vLoc.y > 2.3) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.86, 0.95), smoothstep(0.30, 0.55, normalize(vWzNormal).y + 0.12 * (bN.a - 0.7)) * smoothstep(0.15, 0.85, bSnow) * 0.88);' : ''} }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = isPane ? 0.12 : max(roughnessFactor * bN.b, 0.05);')
      .replace('#include <normal_fragment_maps>', `
        if (!isPane) { vec3 dp1 = dFdx(-vViewPosition), dp2 = dFdy(-vViewPosition); vec2 du1 = dFdx(vUvA), du2 = dFdy(vUvA);
          vec3 q0 = cross(dp2, normal), q1 = cross(normal, dp1), T = q0 * du1.x + q1 * du2.x, B = q0 * du1.y + q1 * du2.y; float dt = max(dot(T, T), dot(B, B)), sc = dt == 0.0 ? 0.0 : inversesqrt(dt);
          vec3 mn = vec3(bN.xy * 2.0 - 1.0, 0.0); mn.z = sqrt(max(0.05, 1.0 - dot(mn.xy, mn.xy)));
          normal = normalize(T * sc * mn.x + B * sc * mn.y + normal * mn.z); }`)
      .replace('#include <emissivemap_fragment>', kind === 'shell' ? `#include <emissivemap_fragment>
        totalEmissiveRadiance += bEmi;
        if (bLamps > 0.01 && !isPane) { vec3 nL = normalize(vWzNormal); float sum = 0.0;
          for (int i = 0; i < ${MAXL}; i++) { vec4 lp = uLampPos[i]; if (lp.w > 0.0) { vec3 d = lp.xyz - vWzPos; float d2 = dot(d, d); sum += lp.w * (0.35 + 0.65 * max(0.0, dot(nL, d) / sqrt(d2 + 1e-4))) / (0.30 + d2 * 1.1) * smoothstep(14.0, 0.0, d2); } }
          totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.60, 0.26) * sum * bLamps * 1.5; }` : `#include <emissivemap_fragment>
        totalEmissiveRadiance += bEmi;
        if (!isPane) { vec4 rl = vec4(0.0); if (bbit(vMeta.z, 16.0)) rl = uRoom[int(vMeta.w + 0.5)]; else if (bbit(vMeta.z, 2.0)) { rl = uDoor[int(vMeta.w + 0.5)]; rl.xyz = vLoc; }
          vec3 d = rl.xyz - vLoc; totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.64, 0.33) * rl.w * mix(0.08, 0.42, bNight) / (1.0 + dot(d, d) * 0.10); }`);
  };
  if (kind === 'shell') weatherize(m, { snow: 1, wet: 0.8, extra, extraKey: 'bs' + (cell ? 'c' : cut ? 1 : 0) });
  else { m.onBeforeCompile = extra; m.customProgramCacheKey = () => 'bi' + (cut ? 1 : 0); }
  m.userData.isBuilding = true; return m;
}

/** Shadow caster honouring cutaway, open panes and door poses. */
export function makeDepth(st) {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uCut: st.uCut, uDoor: st.uDoor, uOpen: st.uOpen, uPlant: PLANTS });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + VERT_PARS).replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_MOVE).replace('#include <project_vertex>', '#include <project_vertex>\n' + VERT_HIDE);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      uniform float uOpen; varying vec3 vLoc; flat varying vec4 vMeta; flat varying float vCut; bool bbit(float f, float b){ return mod(floor(f / b + 0.01), 2.0) > 0.5; }`)
      .replace('#include <map_fragment>', `${FRAG_CUT} if (uOpen > 0.5 && bbit(vMeta.z, 4.0) && vMeta.w < 26.5) discard;`);
  };
  m.customProgramCacheKey = () => 'bdepth'; return m;
}

/** Real transparent panes used while the interior exists. */
export function makeGlass(st) {
  const m = new THREE.MeshStandardMaterial({ color: '#cfe4ee', roughness: 0.06, metalness: 0, transparent: true, opacity: 1, depthWrite: false });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uCut: st.uCut, uDoor: st.uDoor, uRoom: st.uRoom, uOpen: st.uOpen, uPlant: PLANTS, bNight: G.night });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + VERT_PARS).replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n' + VERT_NORMAL).replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_MOVE).replace('#include <project_vertex>', '#include <project_vertex>\n' + VERT_HIDE);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      uniform float uOpen, bNight; uniform vec4 uRoom[${MAXR}]; uniform vec4 uDoor[${MAXD}]; varying vec4 vColA; varying vec3 vLoc; flat varying vec4 vMeta; flat varying float vCut; bool bbit(float f, float b){ return mod(floor(f / b + 0.01), 2.0) > 0.5; }`)
      .replace('#include <map_fragment>', `${FRAG_CUT}
        vec2 q = sqrt(clamp(vColA.rg, 0.0, 1.0)); float fr = pow(1.0 - clamp(abs(dot(normalize(vViewPosition), normalize(vNormal))), 0.0, 1.0), 4.0), lit = bbit(vMeta.z, 2.0) ? uDoor[int(vMeta.w + 0.5)].w : uRoom[int(vMeta.w + 0.5)].w;
        float streak = smoothstep(0.05, 0.0, abs(fract((q.x + q.y * 0.6) * 1.3 + 0.2) - 0.35) - 0.10); diffuseColor.a = (0.10 + 0.10 * streak + 0.45 * fr) * uOpen;`)
      .replace('#include <emissivemap_fragment>', `if (gl_FrontFacing) { float g = lit * bNight * 0.55; totalEmissiveRadiance += vec3(1.0, 0.42, 0.08) * g * 1.25; diffuseColor.a = max(diffuseColor.a, g * uOpen); }`);
  };
  m.customProgramCacheKey = () => 'bglass'; return m;
}
