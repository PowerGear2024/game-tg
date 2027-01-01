/**
 * One material for every landmark. Windows are not modelled: a wall quad carries cell coordinates and the shader cuts recessed windows
 * with frames, reveals, blinds and lamps into it (true parallax depth, anti-aliased, melts into its mean colour far away).
 */
import * as THREE from 'three';
import { G, weatherize, rng } from '../lib/shared.js';

// style: [pier m, sill, head (share of the storey), recess m] [panes x, panes y, frame m, kind] [frame r,g,b, lit share] [block w, block h, joint m, roughness]
// kind: 0 wall · 1 window · 2 curtain glass · 3 lamp · 4 holiday line · 5 arched window · 6 dark glass door · 7 striped brick · 11 polished metal or stone (reflects a painted sky, share = frame r) · 12 striped brick without windows · 13 under a roof: no snow · 14 heated turf: grass, no snow
const S = {
  plain: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0.9]],
  roof: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [1.2, 6, 0.02, 0.95]],
  metal: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0.45]],
  granite: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [1.1, 0.55, 0.012, 0.35]],
  blocks: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [1.25, 0.6, 0.05, 0.9]],
  tiles: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0.75, 0.375, 0.012, 0.8]],
  lampW: [[0, 0, 0, 0], [0, 0, 0, 3], [1.0, 0.66, 0.3, 0], [0, 0, 0, 0.5]],
  lampC: [[0, 0, 0, 0], [0, 0, 0, 3], [0.82, 0.92, 1.0, 0], [0, 0, 0, 0.5]],
  lampR: [[0, 0, 0, 0], [0, 0, 0, 3], [1.0, 0.12, 0.05, 0], [0, 0, 0, 0.5]],
  lampN: [[0, 0, 0, 0], [0, 0, 0, 3], [1.0, 0.80, 0.55, 0], [0, 0, 0, 0.5]],
  fest: [[0, 0, 0, 0], [0, 0, 0, 4], [0, 0, 0, 0], [0, 0, 0, 0.6]],
  festG: [[0, 0, 0, 0], [0, 0, 0, 4], [1.0, 0.62, 0.18, 2.6], [0, 0, 0, 0.5]],
  festW: [[0, 0, 0, 0], [0, 0, 0, 4], [0.92, 0.96, 1.0, 2.2], [0, 0, 0, 0.5]],
  leaf: [[0, 0, 0, 0], [0, 0, 0, 10], [0, 0, 0, 0], [0, 0, 0, 1]],
  summer: [[0, 0, 0, 0], [0, 0, 0, 9], [0, 0, 0, 0], [0, 0, 0, 0.9]],
  gold: [[0, 0, 0, 0], [0, 0, 0, 11], [1.0, 0, 0, 0], [0, 0, 0, 0.3]],
  bronze: [[0, 0, 0, 0], [0, 0, 0, 11], [0.55, 0, 0, 0], [0, 0, 0, 0.42]],
  labr: [[0, 0, 0, 0], [0, 0, 0, 11], [0.35, 0, 0, 0], [1.3, 0.62, 0.01, 0.22]],
  copper: [[0, 0, 0, 0], [0, 0, 0, 11], [0.3, 0, 0, 0], [0.7, 2.4, 0.025, 0.6]],
  dry: [[0, 0, 0, 0], [0, 0, 0, 13], [0, 0, 0, 0], [0, 0, 0, 0.7]],
  turf: [[0, 0, 0, 0], [0, 0, 0, 14], [0, 0, 0, 0], [0, 0, 0, 0.95]],
  stripe: [[0, 0, 0, 0], [0, 0, 0, 12], [0, 0, 0, 0], [0, 0, 0, 0.9]],
  foyer: [[0.05, 0.0, 0.99, 0.12], [2, 4, 0.07, 1], [0.13, 0.12, 0.11, 1.3], [0, 0, 0, 0.6]],
  archOne: [[0.02, 0.0, 0.995, 0.3], [2, 4, 0.07, 5], [0.8, 0.78, 0.74, 1.2], [0, 0, 0, 0.9]],
  octW: [[0.42, 0.08, 0.92, 0.35], [2, 4, 0.07, 5], [0.36, 0.28, 0.2, 1.1], [0, 0, 0, 0.9]],
  archDark: [[0.02, 0.0, 0.995, 0.4], [2, 3, 0.09, 5], [0.24, 0.14, 0.08, 1.3], [0, 0, 0, 0.9]],
  brickT: [[0.42, 0.1, 0.9, 0.35], [2, 4, 0.06, 7], [0.2, 0.15, 0.12, 1], [0, 0, 0, 0.9]],
  line: [[0, 0, 0, 0], [0, 0, 0, 4], [1.0, 0.74, 0.42, 2.0], [0, 0, 0, 0.5]],
  // Derzhprom
  dz: [[0.2, 0.22, 0.84, 0.32], [4, 2, 0.05, 1], [0.12, 0.13, 0.14, 1], [2.6, 2.66, 0.015, 0.9]],
  dzPair: [[0.32, 0.24, 0.82, 0.3], [3, 2, 0.05, 1], [0.12, 0.13, 0.14, 1], [2.6, 2.66, 0.015, 0.9]],
  dzLong: [[0.07, 0.24, 0.82, 0.3], [3, 2, 0.05, 1], [0.12, 0.13, 0.14, 1], [2.6, 2.66, 0.015, 0.9]],
  dzStair: [[0.2, 0.02, 0.98, 0.35], [3, 3, 0.055, 1], [0.13, 0.14, 0.15, 1.4], [0, 0, 0, 0.9]],
  dzTall: [[0.35, 0.05, 1.0, 0.5], [3, 3, 0.06, 1], [0.12, 0.13, 0.14, 1.5], [0, 0, 0, 0.9]],
  // Stalin-era stone facades
  st: [[0.62, 0.2, 0.8, 0.28], [2, 2, 0.06, 1], [0.42, 0.36, 0.29, 1], [0.75, 0.375, 0.012, 0.85]],
  stWide: [[0.4, 0.2, 0.82, 0.28], [3, 2, 0.06, 1], [0.42, 0.36, 0.29, 1], [0.75, 0.375, 0.012, 0.85]],
  stTall: [[0.42, 0.14, 0.97, 0.42], [2, 3, 0.06, 1], [0.2, 0.17, 0.14, 1.1], [0.75, 0.375, 0.012, 0.85]],
  stSmall: [[0.8, 0.3, 0.72, 0.24], [2, 1, 0.06, 1], [0.42, 0.36, 0.29, 0.8], [0.75, 0.375, 0.012, 0.85]],
  rust: [[0.6, 0.2, 0.8, 0.35], [2, 2, 0.07, 1], [0.3, 0.2, 0.14, 1], [1.2, 0.5, 0.06, 0.9]],
  white: [[0.46, 0.2, 0.8, 0.22], [2, 2, 0.07, 1], [0.86, 0.84, 0.8, 1], [0, 0, 0, 0.9]],
  arch: [[0.55, 0.16, 0.9, 0.35], [2, 3, 0.07, 5], [0.34, 0.24, 0.17, 1.2], [1.2, 0.5, 0.04, 0.9]],
  archPlain: [[0.5, 0.16, 0.9, 0.3], [2, 3, 0.06, 5], [0.8, 0.78, 0.74, 1.2], [0, 0, 0, 0.9]],
  brk: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0.36, 0.17, 0.014, 0.9]],
  brkArch: [[0.62, 0.14, 0.88, 0.3], [2, 3, 0.06, 5], [0.86, 0.84, 0.8, 1.1], [0.36, 0.17, 0.014, 0.9]],
  brkWin: [[0.66, 0.2, 0.82, 0.28], [2, 2, 0.06, 1], [0.86, 0.84, 0.8, 1], [0.36, 0.17, 0.014, 0.9]],
  dkArch: [[0.5, 0.06, 0.93, 0.4], [3, 4, 0.08, 5], [0.2, 0.15, 0.11, 1.3], [1.1, 0.5, 0.035, 0.8]],
  slit: [[0.75, 0.12, 0.86, 0.35], [1, 3, 0.06, 5], [0.2, 0.17, 0.14, 1], [0, 0, 0, 0.9]],
  brick: [[0.75, 0.12, 0.86, 0.35], [2, 4, 0.06, 7], [0.2, 0.15, 0.12, 1], [0.5, 0.5, 0, 0.9]],
  curtain: [[0.03, 0.02, 0.98, 0.05], [1, 1, 0.06, 2], [0.1, 0.16, 0.18, 1], [0, 0, 0, 0.3]],
  shop: [[0.2, 0.0, 0.9, 0.35], [3, 1, 0.07, 1], [0.16, 0.13, 0.11, 2.2], [1.2, 0.5, 0.05, 0.9]],
  door: [[0.12, 0.0, 0.94, 0.25], [4, 3, 0.08, 6], [0.2, 0.12, 0.07, 2.5], [0, 0, 0, 0.9]],
};
const NAMES = Object.keys(S), N = NAMES.length;
export const STYLE = Object.fromEntries(NAMES.map((k, i) => [k, i]));
STYLE.windows = new Set(NAMES.filter((k) => [1, 2, 5, 6, 7].includes(S[k][1][3])));
const FLAT = new Float32Array(N * 16); NAMES.forEach((k, i) => S[k].forEach((v, j) => FLAT.set(v, i * 16 + j * 4)));

/** Lighting of each landmark: x = share of lit windows 0..1, y = flood light, z = holiday line, w = unused. Row = Kit id. */
export const MAXL = 64;
const LD = new Float32Array(MAXL * 8), tex = (d, w, h) => { const t = new THREE.DataTexture(d, w, h, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; return t; };
let tStyle = null, tLight = null;
/** Lighting of one landmark: lit windows, holiday line 0..1, flood colour and power. */
export function setLight(id, { lit, line, flood, power }) {
  const i = id * 8; let ch = false; const put = (k, v) => { if (v !== undefined && Math.abs(LD[i + k] - v) > 1e-3) { LD[i + k] = v; ch = true; } };
  put(0, lit); put(2, line); if (flood) { put(4, flood[0]); put(5, flood[1]); put(6, flood[2]); } put(7, power); if (ch && tLight) tLight.needsUpdate = true;
}
/** x = winter decorations shown (0..1), y = share of summer plants gone */
export const HOLI = { value: new THREE.Vector2() };

let noise = null;
/** 256² tile: r soft clouds, g fine grain, b vertical rain streaks, a stains. Made once (≈350 KB on the GPU). */
export function noiseTexture() {
  if (noise) return noise; const n = 256, d = new Uint8Array(n * n * 4), R = rng('landmark'), lat = {};
  const L = (k) => lat[k] ||= Float32Array.from({ length: k * k }, () => R());
  const f = (fx, x, y) => { const g = L(fx), u = x / n * fx, v = y / n * fx, i = u | 0, j = v | 0; let a = u - i, b = v - j; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b); const q = (p, r) => g[(r % fx) * fx + p % fx]; return (q(i, j) * (1 - a) + q(i + 1, j) * a) * (1 - b) + (q(i, j + 1) * (1 - a) + q(i + 1, j + 1) * a) * b; };
  for (let y = 0, k = 0; y < n; y++) for (let x = 0; x < n; x++, k += 4) {
    const s = (f(64, x, 3) * 0.6 + f(16, x, 9) * 0.4) * (0.5 + 0.5 * f(4, x, y));
    d[k] = 255 * (f(4, x, y) * 0.5 + f(8, x, y) * 0.3 + f(32, x, y) * 0.2); d[k + 1] = 255 * (R() * 0.6 + f(128, x, y) * 0.4); d[k + 2] = 255 * s; d[k + 3] = 255 * Math.max(0, Math.min(1, (f(8, x + 31, y + 7) * 0.6 + f(32, x, y + 5) * 0.4 - 0.5) * 3));
  }
  noise = new THREE.DataTexture(d, n, n); noise.wrapS = noise.wrapT = THREE.RepeatWrapping; noise.magFilter = THREE.LinearFilter; noise.minFilter = THREE.LinearMipmapLinearFilter; noise.generateMipmaps = true; noise.anisotropy = 4; noise.needsUpdate = true; return noise;
}

/** Frees the shared tables on the GPU; they upload again by themselves when a landmark needs them. */
export function freeTextures() { noise?.dispose(); tStyle?.dispose(); tLight?.dispose(); }
const VPARS = `
  attribute vec2 aUv; attribute vec4 aDim; attribute vec4 aCol; uniform highp sampler2D tStyle, tLight; uniform vec2 uHoli;
  varying vec2 vUvA; varying vec4 vColA; flat varying vec4 vDim; flat varying vec4 vA, vB, vC, vD, vL, vF;`;
const VMAIN = `
  { float lm = floor(aDim.z / 64.0 + 0.001), st = aDim.z - lm * 64.0; int i = int(st + 0.5), l = int(lm + 0.5); vA = texelFetch(tStyle, ivec2(0, i), 0); vB = texelFetch(tStyle, ivec2(1, i), 0); vC = texelFetch(tStyle, ivec2(2, i), 0); vD = texelFetch(tStyle, ivec2(3, i), 0); vL = texelFetch(tLight, ivec2(0, l), 0); vF = texelFetch(tLight, ivec2(1, l), 0);
    vUvA = aUv; vColA = vec4(aCol.rgb * aCol.rgb, aCol.a); vDim = aDim; if (vB.w > 3.5 && vB.w < 4.5 && vL.z * uHoli.x < 0.01 || vB.w > 8.5 && vB.w < 9.5 && uHoli.y > 0.4) transformed = vec3(0.0, -50.0, 0.0); }`;
const FPARS = `
  uniform sampler2D tNoise; uniform float bNight, bLamps, bSnow;
  varying vec2 vUvA; varying vec4 vColA; flat varying vec4 vDim; flat varying vec4 vA, vB, vC, vD, vL, vF; vec3 lEmi; float lGlass, lRough;
  float lh(vec2 p){ p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 57.0 + p.y * 31.7); }
  float lin(float d, float px){ return clamp(d / px + 0.5, 0.0, 1.0); }
  // position inside the opening (0..1, 0..1) of a cell; returns signed distance to its edge in metres
  float hole(vec2 m, vec2 c, out vec2 q){ vec4 r = vec4(vA.x, vA.y * c.y, c.x - vA.x, vA.z * c.y); q = (m - r.xy) / (r.zw - r.xy); vec2 d = min(m - r.xy, r.zw - m); float e = min(d.x, d.y);
    if (vB.w > 4.5 && vB.w < 5.5 || vB.w > 6.5) { float R = (r.z - r.x) * 0.5; vec2 p = m - vec2((r.x + r.z) * 0.5, r.w - R); if (p.y > 0.0) e = R - length(p); } return e; }`;
const FMAP = `
  lEmi = vec3(0.0); lGlass = 0.0; lRough = vD.w; float kind = vB.w; vec3 wall = vColA.rgb; vec2 cell = vDim.xy, mm = vUvA * cell, dq = fwidth(mm); float px = max(max(dq.x, dq.y), 0.004), nearK = 1.0 - smoothstep(0.03, 0.14, px);
  vec3 Nw = normalize(vWzNormal); vec4 nz = texture2D(tNoise, abs(Nw.y) > 0.7 ? vWzPos.xz * 0.11 : mm * vec2(0.13, 0.07)), nf = texture2D(tNoise, (abs(Nw.y) > 0.7 ? vWzPos.xz : mm) * 0.9);
  wall *= 0.90 + 0.17 * nz.r + (nf.g - 0.5) * 0.10 * nearK - 0.10 * nz.a * nz.b * step(abs(Nw.y), 0.7);
  if (vD.z > 0.0) { vec2 b = mm / vD.xy; b.x += step(0.5, fract(floor(b.y) * 0.5)) * 0.5; vec2 e = min(fract(b), 1.0 - fract(b)) * vD.xy; float j = 1.0 - lin(min(e.x, e.y) - vD.z * 0.5, max(px, 0.006)); float fade = 1.0 - smoothstep(vD.y * 0.18, vD.y * 0.5, px);
    wall *= (1.0 - 0.42 * j * fade * smoothstep(0.0, 0.03, vD.z)) * (1.0 + (lh(floor(b) + 7.0) - 0.5) * 0.09 * fade); }
  if (kind > 6.5 && kind < 8.5 || kind > 11.5 && kind < 12.5) { float b = fract(mm.y * 2.0), p2 = px * 2.0; float s = smoothstep(0.56 - p2, 0.56 + p2, b) * (1.0 - smoothstep(1.0 - p2, 1.0, b)); wall = mix(wall, vec3(0.80, 0.68, 0.50) * (0.9 + 0.15 * nz.r), mix(s, 0.42, smoothstep(0.10, 0.30, px)) * 0.8); }
  if (kind > 9.5 && kind < 10.5) { vec2 u = abs(Nw.y) > 0.7 ? vWzPos.xz : vec2(vWzPos.x + vWzPos.z, vWzPos.y); vec4 a = texture2D(tNoise, u * 0.42), b = texture2D(tNoise, u * 1.3 + 0.4); wall *= 0.42 + 0.75 * a.r + 0.6 * mix(0.5, b.g, nearK) ; wall = mix(wall, wall * vec3(1.35, 1.12, 0.7), b.r * 0.5); wall = mix(wall, vec3(0.84, 0.88, 0.95), smoothstep(0.02, 0.15, bSnow) * (Nw.y > 0.7 ? 0.97 : smoothstep(0.44, 0.66, a.r * 0.45 + b.r * 0.35 + b.g * 0.2) * 0.55)); }
  float wallN = 1.0;
  if (kind > 2.5 && kind < 4.5) { diffuseColor.rgb = kind < 3.5 ? mix(vec3(0.9), vC.rgb, 0.25) : wall; lEmi = vC.rgb * (kind < 3.5 ? mix(0.05, 3.2, bLamps) : vC.w * mix(0.12, 1.0, bLamps)); }
  else if (kind > 0.5 && kind < 8.5) {
    vec2 id = floor(vUvA + 1e-4), f = vUvA - id, m = f * cell, q, qg; float seed = vDim.w, e = hole(m, cell, q);
    float open = lin(e, px), area = clamp((cell.x - 2.0 * vA.x) / cell.x * (vA.z - vA.y), 0.0, 1.0), far = smoothstep(cell.x * 0.22, cell.x * 0.6, px); open = mix(open, area, far);
    vec3 V = normalize(cameraPosition - vWzPos), T = normalize(vec3(Nw.z, 0.0, -Nw.x) + vec3(1e-5, 0.0, 0.0)); float vn = max(dot(V, Nw), 0.14); vec2 off = -vec2(dot(V, T), V.y) / vn;
    float eg = hole(m + off * vA.w, cell, qg), glass = mix(lin(eg, px), 0.80, far); vec2 g = clamp(mix(qg, vec2(0.5), far), 0.0, 1.0);
    // reveal: soffit dark, sill light (snow lies on it)
    vec3 rev = wall * (qg.y > 1.0 ? 0.36 : qg.y < 0.0 ? 0.95 : 0.58); if (qg.y < 0.0) rev = mix(rev, vec3(0.86, 0.90, 0.98), smoothstep(0.02, 0.15, bSnow));
    // frames
    vec2 gs = (cell * vec2(1.0, vA.z - vA.y) - vec2(2.0 * vA.x, 0.0)), pw = gs / vB.xy, gm = g * gs, fe = min(mod(gm, pw), pw - mod(gm, pw)); float fr = 1.0 - lin(min(fe.x, fe.y) - vB.z * 0.5, px); fr = mix(fr, vB.z * (vB.x / gs.x + vB.y / gs.y), smoothstep(pw.x * 0.25, pw.x * 0.7, px)); fr = clamp(fr, 0.0, 1.0);
    // room behind the glass
    float r1 = lh(id + seed * 1.37), r2 = lh(id * 1.7 + seed + 11.3), lit = step(r1, vL.x * vC.w); lit = mix(lit, clamp(vL.x * vC.w, 0.0, 1.0), far);
    float blind = step(0.55, r2) * smoothstep(0.0, 0.02, g.y - (0.25 + 0.7 * fract(r2 * 7.3))), fres = pow(1.0 - clamp(dot(V, Nw), 0.0, 1.0), 4.0);
    vec2 room = g + off * 0.5 / max(gs, vec2(0.5)); float back = 0.55 + 0.45 * smoothstep(-0.4, 0.9, room.y) * (0.85 + 0.15 * sin(room.x * 9.0 + r2 * 40.0));
    vec3 sky = mix(vec3(0.20, 0.27, 0.36), vec3(0.55, 0.68, 0.82), clamp(0.35 + 0.65 * g.y + 0.25 * (nz.r - 0.5), 0.0, 1.0)); vec3 dark = mix(vec3(0.035, 0.045, 0.06), vec3(0.30, 0.29, 0.27), blind * 0.45);
    vec3 pane = mix(dark, sky, 0.16 + 0.34 * fres) * mix(1.0, 0.30, bNight);
    if (kind > 1.5 && kind < 2.5) pane = mix(vColA.rgb * 0.55, sky * vec3(0.75, 1.0, 1.05), 0.45 + 0.4 * fres) * (0.86 + 0.28 * lh(id + 3.1)) * mix(1.0, 0.32, bNight);
    if (kind > 5.5 && kind < 6.5) pane = mix(vec3(0.10, 0.055, 0.03), pane, 0.45);
    vec3 warm = mix(vec3(1.0, 0.56, 0.20), vec3(1.0, 0.78, 0.48), step(0.62, r2)); float on = lit * mix(0.02, 1.0, bLamps);
    float isG = open * glass * (1.0 - fr); wallN = 1.0 - open * glass;
    vec3 inner = mix(rev, mix(pane, vC.rgb, fr), glass); diffuseColor.rgb = mix(wall * (1.0 - 0.18 * nearK * smoothstep(0.12, 0.0, -e) * step(e, 0.0)), inner, open);
    float r3 = lh(id * 2.3 + seed * 0.7 + 5.1), dim = mix(0.38, 1.35, r3 * r3); if (r3 > 0.86) warm = vec3(0.80, 0.88, 1.0); vec2 lp = (g - vec2(0.5, 0.95)) * vec2(1.0, 1.5); back *= mix(0.72 + 0.75 * exp(-dot(lp, lp) * 5.0), 1.0, far); dim = mix(dim, 0.75, far);
    lEmi = warm * on * dim * back * (1.0 - 0.35 * blind) * 1.25 * isG + warm * wall * on * open * (1.0 - glass) * 0.35; lGlass = isG;
  } else { diffuseColor.rgb = wall;
    if (kind > 10.5 && kind < 11.5) { vec3 V = normalize(cameraPosition - vWzPos), R = reflect(-V, Nw); float h = R.y + (nz.r - 0.5) * 0.25, k = vC.x; diffuseColor.rgb = wall * mix(1.0, mix(0.42, 1.30, smoothstep(-0.25, 0.55, h)) + 0.9 * smoothstep(0.16, 0.0, abs(h - 0.12)), k) + vec3(0.10, 0.12, 0.15) * k * (1.0 - vD.w) * smoothstep(-0.1, 0.8, h); } }
  // lying snow: sills, cornices, heads and shoulders turn white between 0.02 and 0.15
  if (kind > 13.5) { float gr = texture2D(tNoise, vWzPos.xz * 1.9).r * 0.5 + texture2D(tNoise, vWzPos.xz * 0.23).g * 0.5; diffuseColor.rgb *= 0.72 + 0.56 * gr; }
  if (kind < 2.5 || (kind > 3.5 && kind < 12.5)) { float sk = smoothstep(0.02, 0.15, bSnow), sn = smoothstep(0.34, 0.66, Nw.y + (nf.r - 0.5) * 0.35) * clamp(sk * 1.7 - nz.r * 0.75, 0.0, 1.0) * (kind > 10.5 && kind < 11.5 ? 0.62 : 0.95); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.875, 0.94), sn); lRough = mix(lRough, 0.85, sn); if (kind > 3.5 && kind < 4.5) lEmi *= 1.0 - 0.0 * sn; }
  diffuseColor.a = 1.0;
  if (vF.a > 0.0) { float a = vColA.a; vec3 e = diffuseColor.rgb * vF.rgb * vF.a * a * a * (0.25 + 0.75 * wallN) * bLamps;
    #ifdef USE_COLOR
      e *= vColor.rgb; // painted cabins (instances)
    #endif
    lEmi += e; }`;

export function makeMaterial() {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, side: THREE.FrontSide });
  weatherize(m, { snow: 1, wet: 0.7, extraKey: 'landmark11', extra: (sh) => {
    Object.assign(sh.uniforms, { tStyle: { value: tStyle ||= tex(FLAT, 4, N) }, tLight: { value: tLight ||= tex(LD, 2, MAXL) }, uHoli: HOLI, tNoise: { value: noiseTexture() }, bNight: G.night, bLamps: G.lamps, bSnow: G.snow });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + VPARS).replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VMAIN);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + FPARS).replace('#include <map_fragment>', FMAP)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = mix(roughnessFactor * lRough, 0.12, lGlass);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += lEmi;')
      .replace('smoothstep(0.0,0.9, gSnow*1.35', 'step(vB.w, 12.5) * smoothstep(0.0,0.9, gSnow*1.35'); // under the roof and on the heated turf no snow stays
  } });
  m.userData.isBuilding = true; return m;
}
