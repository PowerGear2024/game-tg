/** Freedom Square: cobbled ring, garden in four parts, flat fountain, wide axis to Derzhprom. Local origin = centre of the round, -z looks at Derzhprom, +z to Sumska. */
import * as THREE from 'three';
import { G, weatherize } from '../lib/shared.js';
import { noiseTexture } from './material.js';
import { mix } from './parts.js';

export const R = { ring: 50, garden: 38, circle: 14, basin: 8.6 }, AX = 7.2, CR = 4.4, TREE = { x: 512, z: -92 };   // half widths of the axis and of the cross alley; TREE = world place of the New Year tree
const NECK = [[546, -102], [536, -56], [506, -70], [472, -86], [458, -104], [466, -128], [478, -138], [508, -120]];   // rectangular part, world (same polygon as sq_svobody)
const T = { ring: 0, alley: 1, circle: 2, lawn: 3, neck: 4, star: 5, basin: 6 }, TAU = Math.PI * 2;
const local = (r, x, z) => { const c = Math.cos(r.rotY), s = Math.sin(r.rotY), X = x - r.x, Z = z - r.z; return [X * c - Z * s, X * s + Z * c]; };

/** Outline of one garden bed (sx, sz = ±1), counter-clockwise in x,z; inset moves it inwards. */
export function bedPoly(sx, sz, inset = 0) {
  const r1 = R.garden - 1.2 - inset, r0 = R.circle + 0.8 + inset, ax = AX + 0.6 + inset, cz = CR + 0.6 + inset, p = [], arc = (r, a, b, n) => { for (let i = 0; i <= n; i++) { const t = a + (b - a) * i / n; p.push([Math.cos(t) * r, Math.sin(t) * r]); } };
  arc(r1, Math.asin(cz / r1), Math.acos(ax / r1), 14); arc(r0, Math.acos(ax / r0), Math.asin(cz / r0), 7); return p.map(([x, z]) => [x * sx, z * sz]);
}
/** Where things stand: trees and bushes for Nature, benches, lamps, bins; local coordinates. */
function plan() {
  const trees = [], bushes = [], benches = [], lamps = [], bins = [], sp = ['linden', 'maple', 'linden', 'oak', 'spruce', 'linden', 'maple', 'birch', 'spruce', 'linden'];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    [[33, 0.24], [33, 0.5], [32.5, 0.78], [33, 1.06], [33, 1.27], [26, 0.32], [25.5, 0.66], [26.5, 0.98], [20.5, 0.5], [20, 0.9]].forEach(([r, a], i) => { const x = Math.cos(a) * r, z = Math.sin(a) * r; if (x > AX + 2.4 && z > CR + 2.2) trees.push({ x: x * sx, z: z * sz, species: sp[(i + (sx > 0 ? 3 : 0) + (sz > 0 ? 5 : 0)) % sp.length], scale: i < 5 ? 1.25 : 1.05 }); });
    for (const a of [0.42, 0.68, 0.94]) benches.push({ x: Math.cos(a) * 14.1 * sx, z: Math.sin(a) * 14.1 * sz, rot: Math.atan2(-Math.cos(a) * sx, -Math.sin(a) * sz) }); for (const z of [17.5, 24, 30.5]) benches.push({ x: AX * sx + 0.05 * sx, z: z * sz, rot: -sx * Math.PI / 2 }); for (const x of [18.5, 27]) benches.push({ x: x * sx, z: (CR + 0.05) * sz, rot: sz > 0 ? Math.PI : 0 });
    lamps.push({ x: 12.9 * Math.cos(0.55) * sx, z: 12.9 * Math.sin(0.55) * sz, k: 'twin', rot: Math.atan2(-Math.cos(0.55) * sx, -Math.sin(0.55) * sz) }); for (const z of [14.6, 21, 27.5, 34.5]) lamps.push({ x: (AX - 0.1) * sx, z: z * sz, k: 'twin', rot: -sx * Math.PI / 2 });
    for (const a of [0.3, 0.75, 1.15]) lamps.push({ x: Math.cos(a) * (R.garden - 0.2) * sx, z: Math.sin(a) * (R.garden - 0.2) * sz, k: 'old', rot: Math.atan2(Math.cos(a) * sx, Math.sin(a) * sz) }); bins.push({ x: (AX + 0.15) * sx, z: 20.6 * sz }, { x: Math.cos(0.81) * 14.4 * sx, z: Math.sin(0.81) * 14.4 * sz });
  } return { trees, bushes, benches, lamps, bins };
}
/** World-space lists for CITY / Nature / NAV: trees, bushes, forbid (lawns), interact places of the benches, tree spot. */
export function layout(rec) {
  const c = Math.cos(rec.rotY || 0), s = Math.sin(rec.rotY || 0), w = (x, z) => [+(rec.x + x * c + z * s).toFixed(2), +(rec.z - x * s + z * c).toFixed(2)], P = plan(), id = (k, i) => `lm_svobody/${k}${i}`, put = (k, l) => l.map((o, i) => { const [x, z] = w(o.x, o.z); return { ...o, id: id(k, i), x, z }; });
  return { trees: put('tree', P.trees).map((t) => ({ ...t, rotY: 0, r: 0.35 })), bushes: put('bush', P.bushes), benches: put('bench', P.benches).map((b) => ({ ...b, rotY: b.rot + (rec.rotY || 0) })), lamps: put('lamp', P.lamps), forbid: [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([a, b], i) => ({ id: id('lawn', i), kind: 'bed', shape: 'poly', poly: bedPoly(a, b).map(([x, z]) => w(x, z)) })), treeSpot: TREE };
}

function bench(P, b) {
  const { shell: k, core: c, fine: f } = P; for (const q of [k, c, f]) q.push(b.x, 0, b.z, b.rot); const W1 = '#a8713f', M = '#3a3c40', S = { s: 'metal' };
  for (const s of [-0.95, 0.95]) { c.box(s, 0, 0.09, 0.5, 0, 0.42, M, S); c.bar([s, 0.4, -0.22], [s, 0.92, -0.36], 0.08, M, S); } for (let i = 0; i < 4; i++) (i % 2 ? f : c).box(0, 0.2 - i * 0.13, 2.3, 0.11, 0.42, 0.47, W1); for (let i = 0; i < 3; i++) (i % 2 ? f : c).bar([-1.15, 0.58 + i * 0.14, -0.27 - i * 0.035], [1.15, 0.58 + i * 0.14, -0.27 - i * 0.035], 0.1, W1); for (const q of [k, c, f]) q.pop();
}
function lamp(P, l) {
  const { shell: k, core: c, fine: f } = P, S = { s: 'metal' }; for (const q of [k, c, f]) q.push(l.x, 0, l.z, l.rot || 0);
  if (l.k === 'twin') { // the slim double columns of the 2020 garden
    const D = '#3b3f44'; k.box(0, 0, 0.46, 0.3, 0, 0.12, '#6f6a68', { s: 'granite' }); for (const s of [-0.12, 0.12]) k.box(s, 0, 0.075, 0.12, 0.12, 5.7, D, { s: 'metal', bot: false }); c.box(0, 0, 0.24, 0.1, 5.3, 5.42, D, S); for (const s of [-1, 1]) { k.box(s * 0.4, 0.06, 0.6, 0.17, 5.64, 5.71, D, { s: 'metal' }); k.box(s * 0.42, 0.06, 0.48, 0.13, 5.59, 5.64, '#ffffff', { s: 'lampN', bot: true, top: false }); }
  } else { // old cast-iron street lamps of the ring with two arms
    const D = '#33383a'; k.cyl(0, 0, 0.3, 0.24, 0, 0.35, 8, D, S); c.lathe(0, 0, [[0.24, 0.35], [0.16, 0.5], [0.2, 0.7], [0.12, 0.95], [0.09, 1.2]], 8, D, S); k.cyl(0, 0, 0.09, 0.06, 0.35, 6.2, 6, D, { ...S, top: false }); c.lathe(0, 0, [[0.06, 6.1], [0.16, 6.25], [0.05, 6.4], [0.02, 6.7]], 6, D, S);
    for (const s of [-1, 1]) { k.bar([0, 5.9, 0], [s * 0.9, 6.25, 0], 0.07, D, S); f.bar([0, 5.4, 0], [s * 0.6, 6.1, 0], 0.045, D, S); k.lathe(s * 0.95, 0, [[0.05, 5.86], [0.2, 6.0], [0.22, 6.14], [0.1, 6.24]], 8, '#ffe6bd', { s: 'lampN' }); k.lathe(s * 0.95, 0, [[0.27, 6.18], [0.2, 6.3], [0.03, 6.38]], 8, D, S); }
  } for (const q of [k, c, f]) q.pop();
}
/** Winter decoration on the dry fountain: a golden tree-ball ring with a white deer, as it stood here in real winters. */
function deer(P) {
  const { shell: k, core: c, fine: f } = P, F = { s: 'fest' }, Y = 1.1, n = 30, r = 3.1, cy = Y + r + 0.1; k.cyl(0, 0, 4.2, 4.2, 0, 0.55, 24, '#a8302c', { s: 'fest', top: false }); k.cyl(0, 0, 3.0, 3.0, 0.55, Y, 24, '#a8302c', { s: 'fest', top: false }); k.disc(0, 0, 4.2, 0.56, 24, '#e9edf4', F); k.disc(0, 0, 3.0, Y + 0.01, 24, '#e9edf4', F); c.cyl(0, 0, 4.24, 4.24, 0.42, 0.54, 24, '#ffd27a', { s: 'festG', top: false });
  for (let i = 0; i < n; i++) { const a = i / n * TAU, b = (i + 1) / n * TAU, p = (t, q, z) => [Math.sin(t) * q, cy - Math.cos(t) * q, z]; for (const z of [-0.32, 0.32]) k.bar(p(a, r, z), p(b, r, z), 0.17, '#ffca6a', { s: 'festG' }); for (const z of [-0.32, 0.32]) c.bar(p(a, r - 0.42, z * 0.7), p(b, r - 0.42, z * 0.7), 0.1, '#ffca6a', { s: 'festG' }); f.bar(p(a, r, -0.32), p(a, r - 0.42, 0.22), 0.06, '#ffca6a', { s: 'festG' }); f.bar(p(a, r, 0.32), p(b, r - 0.42, -0.22), 0.06, '#ffca6a', { s: 'festG' }); }
  k.cyl(0, 0, 0.42, 0.36, cy + r + 0.05, cy + r + 0.62, 10, '#e0a840', { s: 'fest', top: false }); for (let i = 0; i < 10; i++) { const a = i / 10 * TAU, b = (i + 1) / 10 * TAU; k.bar([Math.sin(a) * 0.4, cy + r + 0.98 - Math.cos(a) * 0.4, 0], [Math.sin(b) * 0.4, cy + r + 0.98 - Math.cos(b) * 0.4, 0], 0.09, '#ffca6a', { s: 'festG' }); }
  const W = '#ffffff', D = { s: 'festW' }, o = Y; k.push(0, 0, 0, 0); // deer looks to the left, body of light bars
  const B = (a, b, t) => k.bar([a[0], a[1] + o, a[2] || 0], [b[0], b[1] + o, b[2] || 0], t, W, { ...D, caps: true }); B([-0.75, 1.62], [0.8, 1.55], 0.56); B([-0.7, 1.72], [-1.12, 2.45], 0.3); B([-1.0, 2.5], [-1.62, 2.34], 0.24); for (const z of [-0.15, 0.15]) { B([-0.62, 1.4, z], [-0.72, 0.75, z], 0.17); B([-0.72, 0.75, z], [-0.62 - z, 0.02, z], 0.12); B([0.68, 1.4, z], [0.86, 0.8, z], 0.19); B([0.86, 0.8, z], [0.72 + z, 0.02, z], 0.12); B([-1.05, 2.6, z * 0.6], [-0.85, 3.15, z * 2.6], 0.075); B([-0.85, 3.15, z * 2.6], [-1.2, 3.62, z * 3.4], 0.06); B([-0.93, 2.95, z * 2], [-1.35, 3.2, z * 2.6], 0.055); B([-0.88, 3.1, z * 2.5], [-0.55, 3.45, z * 3.4], 0.055); B([-0.98, 2.6, z * 0.6], [-0.8, 2.68, z * 2], 0.09); } B([0.95, 1.7], [1.12, 1.95], 0.12); k.pop();
}
export function* build(P) {
  const { shell: k, core: c, fine: f } = P, L = plan(), GR = '#8d8480', HG = '#4f7a3a';
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) { // kerbs, clipped hedges, flower ribbons
    const O = bedPoly(sx, sz), I = bedPoly(sx, sz, 0.32), n = O.length, flip = sx * sz < 0; for (let i = 0; i < n; i++) { const j = (i + 1) % n, [a, b] = flip ? [i, j] : [j, i]; k.wall(...O[a], ...O[b], 0, 0.24, GR, { s: 'granite' }); k.quad([[O[a][0], 0.24, O[a][1]], [O[b][0], 0.24, O[b][1]], [I[b][0], 0.24, I[b][1]], [I[a][0], 0.24, I[a][1]]], GR, { s: 'granite' }); } yield;
    const run = (poly, i0, i1, w, h, kit, col, st) => { for (let i = i0; i < i1; i++) { const A = poly[i], B = poly[i + 1], l = Math.hypot(B[0] - A[0], B[1] - A[1]); kit.push((A[0] + B[0]) / 2, 0.1, (A[1] + B[1]) / 2, -Math.atan2(B[1] - A[1], B[0] - A[0])); kit.box(0, 0, l + 0.12, w, 0, h, col, { s: st }); kit.pop(); } };
    const H = bedPoly(sx, sz, 1.0); run(H, 0, 14, 0.75, 0.85, k, HG, 'leaf'); run(H, 15, 22, 0.6, 0.6, k, HG, 'leaf'); yield;
    const F = bedPoly(sx, sz, 1.75), cols = ['#d8456a', '#f0b63c', '#e87038', '#c84fa8', '#f4e6d6']; for (let i = 15; i < 22; i++) for (let q = 0; q < 9; q++) { if (!q && i % 2) yield; const t = q / 9, x = F[i][0] + (F[i + 1][0] - F[i][0]) * t, z = F[i][1] + (F[i + 1][1] - F[i][1]) * t; for (let r = 0; r < 2; r++) { const o = r * 0.42, l = Math.hypot(x, z), X = x + x / l * o, Z = z + z / l * o; (r ? f : c).lathe(X, Z, [[0.2, 0.12], [0.26, 0.3], [0.13, 0.46], [0.02, 0.5]], 5, '#5a8a3c', { s: 'summer', cols: ['#4e7a34', '#5f8f3e', cols[(q + i + r * 2) % 5], cols[(q + i + r * 2) % 5]] }); } } yield;
  }
  for (let i = 0; i < L.benches.length; i++) { bench(P, L.benches[i]); if (i % 6 === 5) yield; } yield; for (let i = 0; i < L.lamps.length; i++) { lamp(P, L.lamps[i]); if (i % 5 === 4) yield; } yield;
  for (const b of L.bins) { c.cyl(b.x, b.z, 0.2, 0.24, 0.08, 0.72, 8, '#4a4e52', { s: 'metal' }); c.cyl(b.x, b.z, 0.26, 0.26, 0.72, 0.78, 8, '#2f3235', { s: 'metal' }); }
  // fountain: low granite rim and rows of nozzles
  for (let i = 0; i < 36; i++) { const a = i / 36 * TAU, b = (i + 1) / 36 * TAU, r0 = R.basin, r1 = R.basin + 0.55, p = (t, r, y) => [Math.sin(t) * r, y, Math.cos(t) * r]; k.quad([p(a, r1, 0), p(b, r1, 0), p(b, r1 - 0.12, 0.14), p(a, r1 - 0.12, 0.14)], '#4b4a4e', { s: 'granite' }); k.quad([p(a, r1 - 0.12, 0.14), p(b, r1 - 0.12, 0.14), p(b, r0, 0.05), p(a, r0, 0.05)], '#5a585c', { s: 'granite' }); }
  for (const [r, n] of [[7.4, 24], [4.6, 14], [2, 6]]) for (let i = 0; i < n; i++) { const a = i / n * TAU; f.cyl(Math.sin(a) * r, Math.cos(a) * r, 0.07, 0.05, 0.03, 0.16, 5, '#c0c4c8', { s: 'metal' }); } yield;
  deer(P); yield; pavilion(P);
}
/** Glazed metro entrance «Держпром» between the ring and the northern building. */
const METRO = { a: 118, r: 52.5 };
function pavilion(P) {
  const t = METRO.a * Math.PI / 180, x = Math.sin(t) * METRO.r, z = Math.cos(t) * METRO.r, { shell: k, core: c } = P; for (const q of [k, c]) q.push(x, 0, z, t + Math.PI);
  k.box(0, 0, 4.6, 7.4, 0, 0.3, '#8d8480', { s: 'granite', topS: 'granite' }); k.box(0, -0.2, 4, 6.4, 0.3, 2.9, '#4f8f8a', { s: { f: false, b: 'curtain', l: 'curtain', r: 'curtain' }, bay: 1.6, m: 1, top: false }); k.wall(-2, 3, 2, 3, 0.3, 2.9, '#4a4d50', { s: 'door', n: 2, m: 1 }); k.box(0, 0, 5, 7.6, 2.9, 3.2, '#d8d4cb', { bot: true, top: '#5b6067' }); c.box(0, 3.3, 3.6, 0.12, 2.86, 2.92, '#ffffff', { s: 'lampN', bot: true });
  k.box(2.9, 3.6, 0.16, 0.16, 0, 4.4, '#4a4d50', { s: 'metal' }); k.box(2.9, 3.6, 1.1, 0.2, 3.5, 4.5, '#2c7a4a', { s: 'metal' }); for (const s of [1, -1]) { const zz = 3.6 + s * 0.12; for (const [x0, y0, x1, y1] of [[-0.3, 3.7, -0.3, 4.3], [0.3, 3.7, 0.3, 4.3], [-0.3, 4.28, 0, 3.95], [0, 3.95, 0.3, 4.28]]) k.bar([2.9 + x0, y0, zz], [2.9 + x1, y1, zz], 0.11, '#ffffff', { s: 'lampN' }); }
  for (const q of [k, c]) q.pop();
}

// ---------------------------------------------------------------- paving and lawns: one mesh, pattern in the shader
const PV = `attribute float aT; flat varying float vT; varying vec2 vP;`;
function paveMaterial(rec) {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), [sx, sz] = local(rec, TREE.x, TREE.z);
  weatherize(m, { snow: 0, wet: 1, extraKey: 'lmpave3', extra: (sh) => {
    Object.assign(sh.uniforms, { tNoise: { value: noiseTexture() }, bSnow: G.snow, bWinter: G.winter, bAutumn: G.autumn, bSpring: G.spring, uStar: { value: new THREE.Vector2(sx, sz) } });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + PV).replace('#include <begin_vertex>', '#include <begin_vertex>\n vT = aT; vP = position.xz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      flat varying float vT; varying vec2 vP; uniform sampler2D tNoise; uniform float bSnow, bWinter, bAutumn, bSpring; uniform vec2 uStar; float pRough;
      float ph(vec2 p){ p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 57.0 + p.y * 31.7); }
      // stones: b = position in stones, s = stone size in metres; x = joint 0..1, y = random of the stone
      vec2 stones(vec2 b, vec2 s, float j, float px){ b.x += step(0.5, fract(b.y * 0.5)) * 0.5; vec2 i = floor(b), e = min(b - i, 1.0 - b + i) * s; float k = 1.0 - smoothstep(min(s.x, s.y) * 0.25, min(s.x, s.y) * 0.8, px); float r = length(max(vec2(0.05) - e, 0.0)); return vec2(smoothstep(0.05 - j - px * 0.7, 0.05 - j + px * 0.7, r) * k, mix(0.5, ph(i + 3.0), k)); }`)
      .replace('#include <map_fragment>', `
      vec2 dp = fwidth(vP); float px = max(max(dp.x, dp.y), 0.003), rr = length(vP), an = atan(vP.x, vP.y); vec4 n1 = texture2D(tNoise, vP * 0.031), n2 = texture2D(tNoise, vP * 0.23), n3 = texture2D(tNoise, vP * 1.1); vec3 col; vec2 st; float joint = 0.0; pRough = 0.86; float keep = 0.0;
      if (vT < 0.5) { float row = floor(rr / 0.24), nn = floor(6.2832 * (row + 0.5) * 0.24 / 0.34 / 8.0) * 8.0; st = stones(vec2(an / 6.2832 * nn, rr / 0.24 ), vec2(0.34, 0.24), 0.028, px); col = mix(vec3(0.24, 0.235, 0.24), vec3(0.40, 0.375, 0.36), st.y); float band = smoothstep(px, -px, abs(abs(mod(an * 57.29578 + 7.5, 15.0) - 7.5) * 0.01745 * rr) - 0.24); col = mix(col, vec3(0.52, 0.48, 0.45) * (0.85 + 0.3 * st.y), band * 0.8); joint = st.x; keep = 0.35; }
      else if (vT < 1.5) { st = stones(vec2(vP.x / 0.8, vP.y / 0.4), vec2(0.8, 0.4), 0.04, px); // axis: light and dark slabs in long waves
        float w = sin(vP.y * 1.05 + sin(vP.x * 0.62) * 1.9); float wv = smoothstep(-0.12 - px, 0.12 + px, w); col = mix(vec3(0.33, 0.325, 0.335), vec3(0.60, 0.57, 0.53), mix(wv, 0.5, smoothstep(0.8, 2.6, px))) * (0.88 + 0.24 * st.y); joint = st.x * 0.8; keep = 0.55; }
      else if (vT < 2.5) { float nn = 72.0; float row = floor(rr / 0.7); st = stones(vec2(an / 6.2832 * nn, rr / 0.7), vec2(6.2832 * rr / nn, 0.7), 0.04, px); float fan = fract(an / 6.2832 * 24.0 + rr * 0.07), dk = smoothstep(0.02, 0.06, fan) * smoothstep(0.52, 0.48, fan); col = mix(vec3(0.58, 0.55, 0.52), vec3(0.34, 0.33, 0.345), mix(dk, 0.45, smoothstep(0.5, 1.6, px))) * (0.88 + 0.24 * st.y); joint = st.x * 0.8; keep = 0.55; }
      else if (vT < 3.5) { vec3 su = mix(vec3(0.155, 0.27, 0.06), vec3(0.25, 0.37, 0.095), n2.r); col = mix(su, vec3(0.34, 0.31, 0.12), bAutumn * 0.6 * n1.r); col = mix(col, vec3(0.32, 0.27, 0.15), bWinter * 0.7); col *= 0.78 + 0.44 * n3.g; float lf = smoothstep(0.62, 0.72, texture2D(tNoise, vP * 0.9 + 0.3).g) * bAutumn; col = mix(col, vec3(0.62, 0.30, 0.06), lf * 0.8); pRough = 1.0; }
      else if (vT < 5.5) { vec2 q = vP - uStar; float qr = length(q); st = stones(vec2(vP.x / 0.36, vP.y / 0.25), vec2(0.36, 0.25), 0.028, px); col = mix(vec3(0.235, 0.23, 0.235), vec3(0.39, 0.365, 0.35), st.y); joint = st.x; vec2 gl = abs(fract(vP / 9.0 + 0.5) - 0.5) * 9.0; float ln = smoothstep(px, -px, min(gl.x, gl.y) - 0.2); col = mix(col, vec3(0.50, 0.465, 0.44) * (0.85 + 0.3 * st.y), ln * 0.8); keep = 0.35;
        if (qr < 9.0) { float qa = atan(q.x, q.y); float f = fract(qa / 6.2832 * 16.0), t = abs(f - 0.5) * 2.0, ray = smoothstep(-0.03, 0.03, (1.0 - t) - fract(qr / 3.0) * 0.98); vec2 s2 = stones(vec2(qa / 6.2832 * 48.0, qr / 0.6), vec2(6.2832 * max(qr, 0.4) / 48.0, 0.6), 0.04, px); col = mix(vec3(0.62, 0.585, 0.54), vec3(0.36, 0.30, 0.285), mix(ray, 0.5, smoothstep(0.5, 1.5, px))) * (0.88 + 0.24 * s2.y); col = mix(col, vec3(0.28, 0.27, 0.28), smoothstep(px, -px, abs(qr - 8.8) - 0.2)); joint = s2.x * 0.7; keep = 0.55; } }
      else { float a = an / 6.2832 * 32.0, k = abs(fract(a) - 0.5) * 2.0; float ring = fract(rr / 1.4); st = stones(vec2(a, rr / 0.7), vec2(6.2832 * rr / 32.0, 0.7), 0.045, px); col = mix(vec3(0.075, 0.08, 0.09), vec3(0.17, 0.175, 0.19), step(0.5, ring)) * (0.8 + 0.4 * st.y); col = mix(col, vec3(0.42, 0.42, 0.43), smoothstep(px, -px, abs(fract(rr / 2.8 + 0.5) - 0.5) * 2.8 - 0.05)); joint = st.x * 0.5; pRough = mix(0.10, 0.6, max(bWinter, step(0.3, bSnow))); keep = 0.4; }
      col *= (1.0 - 0.55 * joint) * (0.86 + 0.28 * n1.r) * (0.93 + 0.14 * n3.g);
      // snow: lawns are white, paving is swept and trodden – joints and quiet corners keep more
      float sn = vT > 2.5 && vT < 3.5 ? smoothstep(0.02, 0.15, bSnow) : 0.6 * smoothstep(0.02, 0.15, bSnow) + 0.4 * smoothstep(0.15, 0.75, bSnow), cover = vT > 2.5 && vT < 3.5 ? sn : sn * clamp(0.30 + (1.0 - keep) * 0.45 + (n1.r - 0.5) * 1.5 + (n2.r - 0.5) * 0.6 + joint * 0.35, 0.10, 0.96);
      col = mix(col, vec3(0.84, 0.875, 0.94) * (0.93 + 0.1 * n2.r) * (vT > 2.5 && vT < 3.5 ? 1.0 : 0.90), cover); pRough = mix(pRough, 0.82, cover); diffuseColor.rgb = col;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor *= pRough;');
  } }); return m;
}
function paveGeometry(rec) {
  const pos = [], t = [], ix = [], add = (poly, type, y = 0) => { const i0 = pos.length / 3; poly.forEach(([x, z]) => { pos.push(x, y, z); t.push(type); }); const V = poly.map((p) => new THREE.Vector2(p[0], -p[1])); for (const q of THREE.ShapeUtils.triangulateShape(THREE.ShapeUtils.isClockWise(V) ? (V.reverse(), V) : V, [])) { const m = poly.length - 1, cw = V[0].x !== poly[0][0] || V[0].y !== -poly[0][1], id = (k) => i0 + (cw ? m - k : k), A = id(q[0]), B = id(q[1]), C = id(q[2]), ar = (pos[B * 3] - pos[A * 3]) * (pos[C * 3 + 2] - pos[A * 3 + 2]) - (pos[C * 3] - pos[A * 3]) * (pos[B * 3 + 2] - pos[A * 3 + 2]); ar < 0 ? ix.push(A, B, C) : ix.push(A, C, B); } };
  const ring = (r0, r1, n, type, y, a0 = 0) => { const i0 = pos.length / 3; for (let i = 0; i <= n; i++) { const a = a0 + i / n * TAU, s = Math.sin(a), c = Math.cos(a); pos.push(s * r0, y, c * r0, s * r1, y, c * r1); t.push(type, type); if (i < n) { const j = i0 + i * 2; ix.push(j, j + 1, j + 3, j, j + 3, j + 2); } } };
  ring(R.garden, R.ring, 72, T.ring, 0); ring(R.basin, R.circle, 48, T.circle, 0.005); ring(0.01, R.basin + 0.1, 40, T.basin, 0.03);
  const g = R.garden, a = Math.asin(AX / g), b = Math.asin(AX / R.circle), arc = (r, a0, a1, n) => Array.from({ length: n + 1 }, (_, i) => { const q = a0 + (a1 - a0) * i / n; return [Math.sin(q) * r, Math.cos(q) * r]; });
  for (const s of [1, -1]) { const m = (p) => p.map(([x, z]) => [x, z * s]); add(m([...arc(g, -a, a, 6), ...arc(R.circle, b, -b, 6)]), T.alley, 0.004); }
  const b2 = Math.asin(CR / g), b3 = Math.asin(CR / R.circle); for (const s of [1, -1]) add([...arc(g, Math.PI / 2 - b2, Math.PI / 2 + b2, 4), ...arc(R.circle, Math.PI / 2 + b3, Math.PI / 2 - b3, 4)].map(([x, z]) => [x * s, z]), T.alley, 0.004);
  // paved skirts between alleys and beds, then the beds
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const O = [...arc(g, a, Math.PI / 2 - b2, 14), ...arc(R.circle, Math.PI / 2 - b3, b, 8)].map(([x, z]) => [x * sx, z * sz]); add(O, T.circle, 0.002); add(bedPoly(sx, sz, 0.2), T.lawn, 0.2); }
  // neck towards Sumska: the part of the polygon outside the round
  const N = NECK.map(([x, z]) => local(rec, x, z)); add(N, T.neck, -0.004); const o = new THREE.BufferGeometry(); o.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); o.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); o.setAttribute('aT', new THREE.Float32BufferAttribute(t, 1)); o.setIndex(ix); return o;
}
/** Water jets of the flat fountain: crossed ribbons along parabolas, one draw call, off in winter. */
function jets() {
  const pos = [], uv = [], ix = [], one = (x, z, dx, dz, h, w, n = 9) => { const s = pos.length / 3, L = Math.hypot(dx, dz); for (let c = 0; c < 2; c++) { const px = c ? -dz / (L || 1) : L ? 0 : 1, pz = c ? dx / (L || 1) : 0, py = c || !L ? 0 : 1, i0 = pos.length / 3; for (let i = 0; i <= n; i++) { const t = i / n, y = L ? 4 * h * t * (1 - t) : h * t, W = w * (L ? 0.6 + t : 1.25 - t * 0.6); for (const q of [-1, 1]) { pos.push(x + dx * t + (L ? px : c ? 0 : 1) * W * q * (L ? 1 : 1) * (py ? 0 : 1), y + py * W * q + 0.05, z + dz * t + (L ? pz : c ? 1 : 0) * W * q * (py ? 0 : 1)); uv.push(q * 0.5 + 0.5, t * h, t, s); } if (i < n) { const j = i0 + i * 2; ix.push(j, j + 1, j + 3, j, j + 3, j + 2); } } } };
  for (let i = 0; i < 24; i++) { const a = i / 24 * TAU; one(Math.sin(a) * 7.4, Math.cos(a) * 7.4, -Math.sin(a) * 2.6, -Math.cos(a) * 2.6, 1.7, 0.1); } for (let i = 0; i < 14; i++) { const a = i / 14 * TAU; one(Math.sin(a) * 4.6, Math.cos(a) * 4.6, 0, 0, 2.6, 0.2); } for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; one(Math.sin(a) * 2, Math.cos(a) * 2, 0, 0, 4.6, 0.26); } one(0, 0, 0, 0, 6, 0.34);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aU', new THREE.Float32BufferAttribute(uv, 4)); g.setIndex(ix);
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { t: G.time, n: G.night, l: G.lamps, tN: { value: noiseTexture() } }, vertexShader: 'attribute vec4 aU; varying vec4 u; void main(){ u = aU; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform float t, n, l; uniform sampler2D tN; varying vec4 u; void main(){ float a = texture2D(tN, vec2(u.x * 0.13 + u.w * 0.37, u.y * 0.12 - t * 0.75)).g * 0.7 + texture2D(tN, vec2(u.x * 0.3 + u.w * 0.11, u.y * 0.05 - t * 0.5)).r * 0.6; float e = 1.0 - abs(u.x - 0.5) * 2.0; a = smoothstep(0.42, 0.9, a) * smoothstep(0.0, 0.5, e) * (1.0 - 0.55 * u.z); vec3 c = mix(vec3(0.86, 0.94, 1.0) * (1.0 - 0.72 * n), vec3(1.0, 0.93, 0.80), l * (1.0 - u.z) * 0.75); gl_FragColor = vec4(c, a * 0.75); }' }); const o = new THREE.Mesh(g, m); o.name = 'svobody-jets'; o.renderOrder = 3; return o;
}
export function extra({ rec, parent }) {
  const p = new THREE.Mesh(paveGeometry(rec), paveMaterial(rec)); p.name = 'svobody-paving'; p.receiveShadow = true; p.position.y = 0.038; parent.add(p); p.updateMatrixWorld(true); const j = jets(); parent.add(j); j.updateMatrixWorld(true);
  return { update(dt, d) { j.visible = d < 120 && G.winter.value < 0.5 && G.snow.value < 0.1; p.visible = d < 420; }, dispose() { for (const o of [p, j]) { parent.remove(o); o.geometry.dispose(); o.material.dispose(); } } };
}
export function solids() {
  const L = plan(), out = []; for (const b of L.benches) out.push([b.x, b.z, 1.2, 0.3, b.rot, 0, 0.92]); for (const l of L.lamps) out.push([l.x, l.z, 0.2, 0.2, 0, 0, 6]); for (const b of L.bins) out.push([b.x, b.z, 0.22, 0.22, 0, 0, 0.8]); out.push([0, 0, 3.4, 3.4, 0, 0, 1.1], [0, 0, 3.4, 3.4, Math.PI / 4, 0, 1.1]); const t = METRO.a * Math.PI / 180; out.push([Math.sin(t) * METRO.r, Math.cos(t) * METRO.r, 2.1, 3.3, t + Math.PI, 0, 3.2]); return out;
}
export const doors = [{ id: 'metro', x: Math.sin(METRO.a * Math.PI / 180) * (METRO.r - 3.3), y: 0.3, z: Math.cos(METRO.a * Math.PI / 180) * (METRO.r - 3.3), rotY: METRO.a * Math.PI / 180 + Math.PI, w: 1.8, h: 2.4, kind: 'metro' }];
export const lamps = plan().lamps.map((l) => ({ pos: [l.x, 5.4, l.z], color: l.k === 'twin' ? '#ffdcae' : '#ffc583', intensity: l.k === 'twin' ? 26 : 30, range: 13 }));
export const light = { by: 'none', line: 1, flood: [1, 1, 1], power: 0 };
