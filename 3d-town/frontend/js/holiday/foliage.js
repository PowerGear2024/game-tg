/** Spruce foliage: a procedurally drawn needle atlas, the branch skeleton and the bent needle cards that hang on it. */
import * as THREE from 'three';
import { G, rng, clamp } from '../lib/shared.js';

export const BOT = 1.12, TOP = 10.42;
/** Crown radius at the height of branch tips. */
export const crownR = (y) => { const t = clamp((y - BOT) / (TOP - BOT), 0, 1); return 3.02 * Math.pow(1 - t, 0.93) + 0.07; };

let atlasTex = null;
/** Channels: R needle light, G snow clumps, B bark, A coverage. Cells (2x2): spray, slim spray, hanging brush, snow pad. v = 0 at the twig base. */
export function needleAtlas() { const it = atlasSteps(); for (;;) { const r = it.next(); if (r.done) return r.value; } }
export function* atlasSteps() { return atlasTex || setNeedles(yield* needleData()); }
/** Only the picture, as numbers: it can come from the second thread. */
export function* needleData() {
  const S = 1024, C = S / 2, cv = document.createElement('canvas'); cv.width = cv.height = S; const g = cv.getContext('2d', { willReadFrequently: true }), R = rng('needles');
  g.lineCap = 'round';
  const col = (l, s, b) => `rgb(${clamp(l, 0, 1) * 255 | 0},${clamp(s, 0, 1) * 255 | 0},${clamp(b, 0, 1) * 255 | 0})`;
  // one shoot with needles on both sides; light grows towards its tip
  const shoot = (x, y, a, len, k, needle, bark = 1) => {
    const n = Math.max(6, len / 1.9 | 0), bend = R.range(-0.12, 0.12) * len, nx = -Math.sin(a), ny = Math.cos(a), pt = (t) => [x + Math.cos(a) * len * t + nx * bend * t * t, y + Math.sin(a) * len * t + ny * bend * t * t];
    const clump = R(), snowAt = (t) => (clump > 0.45 ? 0.1 + 0.25 * R() : 0.06);
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < n; i++) {
      const t = (i + R()) / n, [px, py] = pt(t), l = k * (0.38 + 0.42 * t + pass * 0.2) + R.range(-0.09, 0.09);
      for (const s of [-1, 1]) {
        const q = a + s * (R.range(0.42, 0.95) - 0.28 * t) * (pass ? 0.72 : 1), L = needle * R.range(0.72, 1.12) * (1 - 0.3 * t * t);
        g.strokeStyle = col(l, snowAt(t) * (pass ? 0.75 : 0.45), 0); g.lineWidth = pass ? 1.9 : 2.5; g.beginPath(); g.moveTo(px, py); g.quadraticCurveTo(px + Math.cos(q) * L * 0.6, py + Math.sin(q) * L * 0.6, px + Math.cos(q - s * 0.14) * L, py + Math.sin(q - s * 0.14) * L); g.stroke();
      }
    }
    if (bark) { g.strokeStyle = col(0.42 * k, 0.45, 0.85); g.lineWidth = 2.1; g.beginPath(); g.moveTo(x, y); for (let t = 0.1; t <= 0.8; t += 0.1) g.lineTo(...pt(t)); g.stroke(); }
void clump;
  };
  // a flat spruce spray: twigs leave the axis at an even acute angle, close to each other and of uneven length, so the outline is a frayed feather and never a leaf
  const spray = function* (ox, oy, half, n, a0, needle, top = 0.2) {
    g.save(); g.beginPath(); g.rect(ox + 2, oy + 2, C - 4, C - 4); g.clip();
    const cx = ox + C / 2, by = oy + C - 6, H = C - 40, sway = R.range(-9, 9), ax = (t) => cx + sway * Math.sin(t * 2.6);
    for (let layer = 0; layer < 2; layer++) for (let i = 0; i < n; i++) {
      const t = 0.02 + 0.93 * ((i + 0.6 * R()) / n), side = (i + layer) % 2 ? 1 : -1, env = t < top ? 0.55 + 0.45 * t / top : Math.pow(1 - (t - top) / (1 - top), 0.8), a = a0 * (1 - 0.35 * t) + R.range(-0.09, 0.09);
      const len = Math.max(16, half / Math.sin(a0) * env * R.range(0.62, 1.08) * (layer ? 0.8 : 1)); if (i % 5 === 4) yield;
      shoot(ax(t), by - H * t, -Math.PI / 2 + side * a, len, layer ? 0.94 : 0.5, needle, 0);
    }
    for (let q = 0; q < (a0 > 0.5 ? 30 : 12); q++) { // snow caps: irregular heaps, thicker near the axis
      const t = R.range(0.06, 0.8), w = half * 0.62 * (1 - t), x0 = ax(t) + R.range(-1, 1) * w, y0 = by - H * t - Math.abs(x0 - ax(t)) * 0.9, a = -Math.PI / 2 + Math.sign(x0 - ax(t)) * a0 * 0.8, m = 5 + R() * 11 | 0;
      for (let e = 0; e < m; e++) { const d = (e / m - 0.5) * m * 4.2; g.fillStyle = col(0.72 + 0.28 * R(), 0.8 + 0.2 * R(), 0); g.beginPath(); g.ellipse(x0 + Math.cos(a) * d + R.range(-3, 3), y0 + Math.sin(a) * d + R.range(-3, 3), R.range(3, 6.5), R.range(2, 4.2), a + R.range(-0.4, 0.4), 0, 7); g.fill(); }
    }
    for (let q = 0; q < 6; q++) shoot(ax(q / 6), by - H * q / 6, -Math.PI / 2 + R.range(-0.05, 0.05), H / 6 + 14, 0.95, needle, 0); g.strokeStyle = col(0.34, 0.3, 0.6); g.lineWidth = 2.4; g.beginPath(); g.moveTo(cx, by + 4); for (let t = 0.1; t < 0.6; t += 0.1) g.lineTo(ax(t), by - H * t); g.stroke(); g.restore();
  };
  yield* spray(0, 0, 150, 52, 0.86, 11); yield* spray(C, 0, 88, 50, 0.6, 11); yield;
  // hanging brush: one twig with a few shoots that stay almost parallel to it
  yield* spray(0, C, 62, 34, 0.34, 13, 0.35);
  yield;
  // snow pad with needles sticking out
  g.save(); g.beginPath(); g.rect(C + 2, C + 2, C - 4, C - 4); g.clip(); const mx = C * 1.5, my = C * 1.5;
  for (let i = 0; i < 40; i++) { const a = R() * 6.28, r = R.range(50, 130); shoot(mx + Math.cos(a) * r * 0.62, my + Math.sin(a) * r * 1.15, a + R.range(-0.4, 0.4), R.range(40, 78), R.range(0.5, 0.9), 15, 0); }
  for (let i = 0; i < 190; i++) { const a = R() * 6.28, r = Math.sqrt(R()) * 165; g.fillStyle = col(0.45 + 0.5 * R(), 0.62 + 0.38 * R(), 0); g.beginPath(); g.ellipse(mx + Math.cos(a) * r * 0.6, my + Math.sin(a) * r * 1.12, R.range(8, 25), R.range(8, 20), R() * 3, 0, 7); g.fill(); }
  g.restore();
  yield; const src = g.getImageData(0, 0, S, S).data, out = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) { if (y % 128 === 0) yield; for (let x = 0; x < S; x++) { const i = (y * S + x) * 4, o = ((S - 1 - y) * S + x) * 4, a = src[i + 3]; if (a < 6) { out[o] = 120; out[o + 1] = 70; out[o + 2] = 10; out[o + 3] = 0; } else { out[o] = src[i]; out[o + 1] = src[i + 1]; out[o + 2] = src[i + 2]; out[o + 3] = a; } } }
  return out;
}
export function setNeedles(out, S = 1024) {
  if (atlasTex) return atlasTex; const t = atlasTex = new THREE.DataTexture(out, S, S, THREE.RGBAFormat); t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4; t.needsUpdate = true; return t;
}
export const CELL = [[0, 0.5], [0.5, 0.5], [0, 0], [0.5, 0]];

/** Skeleton: branches with at(s) → point; used by the cards, the garland and the toys. */
export function skeleton(seed = 'spruce', scale = 1) {
  const R = rng(seed), out = []; let y = BOT + 0.42, k = 0;
  while (y < TOP - 0.1) {
    const r0 = crownR(y), h = (y - BOT) / (TOP - BOT), n = Math.max(4, Math.round((4.5 + 15 * r0 / 3) * scale)), off = k * 2.399;
    for (let i = 0; i < n; i++) {
      const a = off + (i + R.range(-0.24, 0.24)) / n * Math.PI * 2, y0 = y + R.range(-0.13, 0.13), A = THREE.MathUtils.lerp(-0.02, 0.85, Math.pow(h, 0.8)) + R.range(-0.07, 0.07), B = THREE.MathUtils.lerp(-0.52, -0.12, h), C = THREE.MathUtils.lerp(0.24, 0.04, h);
      let L = r0; for (let q = 0; q < 5; q++) L = crownR(y0 + L * (A + B + C)); L *= R.range(0.82, 1.07);
      const ca = Math.cos(a), sa = Math.sin(a), bx = R.range(-0.09, 0.09) * L; out.push({ a, y0, L, h, ca, sa, at: (s, v = new THREE.Vector3()) => v.set(ca * L * s - sa * bx * s * s, y0 + L * (A * s + B * s * s + C * s * s * s), sa * L * s + ca * bx * s * s) });
    }
    y += THREE.MathUtils.lerp(0.43, 0.27, h) / scale; k++;
  }
  return out;
}

/** Cards on the skeleton. glow(x, y, z, out[4]) returns baked garland light at a point. */
export function foliageGeometry(...a) { const it = foliageSteps(...a); for (;;) { const r = it.next(); if (r.done) return r.value; } }
export function* foliageSteps(branches, { dens = 1, size = 1, glow = null, seed = 'cards', shell = 0 } = {}) {
  const R = rng(seed), cards = [], up = new THREE.Vector3(0, 1, 0), T = new THREE.Vector3(), P = new THREE.Vector3(), Q = new THREE.Vector3(), S = new THREE.Vector3();
  const card = (p, d, side, len, w, cell, droop, snow, prio) => cards.push({ p: p.clone(), d: d.clone().normalize(), s: side.clone().normalize(), len, w, cell, droop, snow, prio });
  let step = 0; for (const b of branches) {
    if (++step % 8 === 0) yield;
    const n = Math.max(3, Math.round(b.L / 0.12 * dens)), out = new THREE.Vector3(b.ca, 0, b.sa);
    for (let i = 0; i < n; i++) {
      const s = 0.2 + 0.8 * (i + R() * 0.7) / n; b.at(s, P); b.at(Math.min(1.04, s + 0.05), Q); T.subVectors(Q, P).normalize(); S.crossVectors(T, up).normalize();
      const sg = i % 2 ? 1 : -1, len = size * clamp(0.3 + 0.62 * b.L / 3 * (1 - Math.abs(s - 0.52) * 1.15) + R.range(-0.05, 0.1), 0.24, 0.92), ang = THREE.MathUtils.lerp(1.12, 0.42, s) + R.range(-0.15, 0.15);
      // side shoot: lies in the branch plane, edges roll down
      const d = T.clone().multiplyScalar(Math.cos(ang)).addScaledVector(S, sg * Math.sin(ang)); d.y -= 0.16 + 0.2 * R(); d.normalize();
      const roll = sg * R.range(0.15, 0.95), side = new THREE.Vector3().crossVectors(d, up).normalize().applyAxisAngle(d, roll);
      card(P, d, side, len, len * R.range(0.72, 0.92), R() < 0.72 ? 0 : 1, 0.24, 1, R());
      // hanging shoot: the curtain under the branch, turned outwards
      for (let hq = 0, hn = (s > 0.45 ? 1 : 0) + (R() < 0.75 ? 1 : 0); hq < hn; hq++) {
        b.at(Math.min(1, s + R.range(-0.04, 0.06)), P); P.addScaledVector(S, R.range(-0.28, 0.28) * (0.35 + 0.3 * b.L) * (1.15 - s)); P.y -= 0.02;
        const hd = out.clone().multiplyScalar(R.range(0.15, 0.75)).addScaledVector(S, R.range(-0.5, 0.5)); hd.y = -R.range(0.55, 1.15); hd.normalize();
        const hs = new THREE.Vector3().crossVectors(hd, out).normalize(); if (hs.lengthSq() < 0.1) hs.copy(S); hs.applyAxisAngle(hd, R.range(-0.7, 0.7));
        const hl = size * clamp(0.24 + 0.36 * b.L / 3 + R.range(-0.06, 0.1), 0.2, 0.62); card(P, hd, hs, hl, hl * R.range(0.7, 0.95), R() < 0.55 ? 1 : 2, 0, 0.3, R());
      }
    }
    for (let q = 0; q < 3; q++) { b.at(0.86, P); b.at(1, Q); T.subVectors(Q, P).normalize(); S.crossVectors(T, up).normalize().applyAxisAngle(T, (q - 1) * 1.05 + R.range(-0.2, 0.2)); T.y -= 0.12 + 0.1 * q; T.normalize(); const l = size * clamp(0.24 + 0.3 * b.L / 3, 0.24, 0.6); card(P, T, S, l, l * 0.72, 2, 0.02, q === 1 ? 1 : 0.6, 0.1 * R()); }
    b.at(0.95, P); for (let q = 0; q < 3; q++) { const a = (q - 1) * 0.5 + R.range(-0.2, 0.2), d = out.clone().multiplyScalar(0.5); S.set(-b.sa, 0, b.ca); d.addScaledVector(S, a); d.y -= R.range(0.35, 1); d.normalize(); const l = size * clamp(0.18 + 0.16 * b.L / 3, 0.2, 0.36); card(P, d, new THREE.Vector3().crossVectors(d, out), l, l * 0.85, 2, 0.05, a < 3.14 ? 0.8 : 0.3, 0.2 + 0.5 * R()); }
    const pads = Math.round(b.L * 1.5 * dens); for (let q = 0; q < pads; q++) { const s = R.range(0.4, 0.98); b.at(s - 0.08, P); b.at(s + 0.05, Q); T.subVectors(Q, P).normalize(); S.crossVectors(T, up).normalize().applyAxisAngle(T, R.range(-0.4, 0.4)); P.y += 0.035; const l = size * R.range(0.16, 0.36); card(P, T, S, l, l * R.range(0.6, 0.95), 3, 0.05, 1, 0.3 + 0.7 * R()); }
  }
  // thin trees: a curtain of big fans behind the branches, or the trunk would be seen through them
  if (shell) for (let y = BOT + 0.9, k = 0; y < TOP - 0.3; y += shell * 0.62, k++) { const r = crownR(y) * 0.66, l = Math.min(shell, 0.35 + r * 0.9), n = Math.max(4, Math.round(6.283 * r / (l * 0.62))); for (let i = 0; i < n; i++) { const a = (i + 0.5 * (k % 2) + R.range(-0.2, 0.2)) / n * 6.283, o = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)); P.copy(o).multiplyScalar(r * R.range(0.9, 1.08)); P.y = y + R.range(-0.1, 0.1); card(P, o.clone().multiplyScalar(0.5).setY(-1), new THREE.Vector3(-o.z, 0, o.x), l * R.range(0.95, 1.2), l, 0, 0.05, 0.35, R()); } }
  // leader shoot
  for (let q = 0; q < 9; q++) { const a = q * 2.4, d = new THREE.Vector3(Math.cos(a) * 0.5, 1, Math.sin(a) * 0.5).normalize(); card(P.set(0, TOP - 0.35 + 0.05 * (q % 3), 0), d, new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)), 0.42, 0.26, 2, 0, 0.6, 0); }
  yield; cards.sort((a, b) => a.prio - b.prio); // any prefix of the index is an even thinning: cheap shadows

  const N = cards.length, VN = cards.reduce((a, k) => a + (k.droop ? 6 : 4), 0), pos = new Float32Array(VN * 3), nor = new Int8Array(VN * 4), uv = new Float32Array(VN * 2), fx = new Uint8Array(VN * 4), gl = new Uint8Array(VN * 4), idx = new Uint32Array((VN - N * 2) * 3), g4 = [0, 0, 0, 0], nrm = new THREE.Vector3(), c = new THREE.Vector3(), rad = new THREE.Vector3();
  let ci = -1, vi = 0, ii = 0; for (const k of cards) {
    if (++ci % 60 === 59) yield;
    const [u0, v0] = CELL[k.cell], tint = R() * 255, fl = R() < 0.5; nrm.crossVectors(k.s, k.d); if (nrm.y < 0) nrm.negate();
    const rows = k.droop ? 3 : 2; for (let r = 0; r < rows; r++) {
      const t = r / (rows - 1); c.copy(k.p).addScaledVector(k.d, k.len * t); c.y -= k.droop * k.len * t * t;
      for (let e = 0; e < 2; e++) {
        const i = vi + r * 2 + e, w = (e ? 0.5 : -0.5) * k.w; const x = c.x + k.s.x * w, y = c.y + k.s.y * w - (k.cell === 3 ? 0 : 0.10 * k.w * t), z = c.z + k.s.z * w;
        pos.set([x, y, z], i * 3); const rr = Math.hypot(x, z), RR = crownR(y) + 0.02; rad.set(x / (rr + 0.05), 0.42, z / (rr + 0.05)).normalize().multiplyScalar(0.72).addScaledVector(nrm, 0.5).normalize(); nor.set([rad.x * 127, rad.y * 127, rad.z * 127, 0], i * 4);
        uv.set([u0 + 0.004 + (fl ? 1 - e : e) * 0.492, v0 + 0.004 + t * 0.492], i * 2);
        const depth = clamp(rr / Math.max(RR, 0.2), 0, 1.1), ao = clamp(0.10 + 0.95 * Math.pow(depth, 2.1) * (k.snow < 0.5 ? 0.72 + 0.2 * t : 0.85 + 0.15 * t), 0, 1), sw = clamp(0.25 * depth + 0.75 * depth * t, 0, 1);
        fx.set([ao * 255, clamp(k.snow * (0.45 + 0.55 * depth), 0, 1) * 255, sw * 255, tint], i * 4);
        if (glow) { glow(x, y, z, g4); for (let q = 0; q < 4; q++) gl[i * 4 + q] = clamp(g4[q], 0, 1) * 255; }
      }
    }
    for (let r = 1; r < rows; r++, ii += 6) { const o = vi + r * 2 - 2; idx.set([o, o + 1, o + 2, o + 1, o + 3, o + 2], ii); } vi += rows * 2;
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('aFx', new THREE.BufferAttribute(fx, 4, true)); g.setAttribute('aGl', new THREE.BufferAttribute(gl, 4, true)); g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeBoundingSphere(); g.userData.cards = N; return g;
}

/** Shared garland clock: colour strands breathe together with the light they throw on needles and toys. */
export const HU = { uPulse: { value: new THREE.Vector4(1, 1, 1, 1) }, uOn: { value: 0 }, uMode: { value: new THREE.Vector4(0, 0, 0, 1) } };

export function foliageMaterial() {
  const m = new THREE.MeshStandardMaterial({ map: needleAtlas(), roughness: 0.82, metalness: 0, side: THREE.DoubleSide, alphaTest: 0.5 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { gTime: G.time, gWind: G.wind, gWindDir: G.windDir, gSnow: G.snow, gWet: G.wet, ...HU });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
      attribute vec4 aFx; attribute vec4 aGl; varying vec4 vFx; varying vec4 vGl; varying vec3 vW; uniform float gTime, gWind; uniform vec2 gWindDir;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      vFx = aFx; vGl = aGl; { float ph = position.y * 1.1 + atan(position.z, position.x) * 2.0; float s = sin(gTime * 1.35 + ph) + 0.45 * sin(gTime * 3.7 + ph * 3.1);
        transformed.xz += gWindDir * s * aFx.z * (0.006 + 0.03 * gWind); transformed.y += sin(gTime * 1.9 + ph * 1.7) * aFx.z * (0.004 + 0.022 * gWind); } vW = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec4 vFx; varying vec4 vGl; varying vec3 vW; uniform float gSnow, gWet, uOn; uniform vec4 uPulse; float hSn;
      float hh(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
      float hn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hh(i), hh(i + vec2(1, 0)), f.x), mix(hh(i + vec2(0, 1)), hh(i + vec2(1, 1)), f.x), f.y); }`)
      .replace('#include <map_fragment>', `
      vec4 tx = texture2D(map, vMapUv);
      { vec2 dx = dFdx(vMapUv * 1024.0), dy = dFdy(vMapUv * 1024.0); float lod = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy)))); diffuseColor.a = tx.a * (1.0 + lod * 0.28); }
      float hK = tx.r, hAo = vFx.x;
      vec3 deep = mix(vec3(0.005, 0.020, 0.021), vec3(0.008, 0.024, 0.017), vFx.w), lite = mix(vec3(0.046, 0.140, 0.104), vec3(0.080, 0.165, 0.082), vFx.w * vFx.w);
      vec3 c = mix(deep, lite, clamp(hK * hK * 1.15 * (0.35 + 0.65 * hAo), 0.0, 1.0)); c = mix(c, vec3(0.085, 0.045, 0.024), tx.b * 0.8);
      float sk = max(0.42, gSnow); hSn = smoothstep(0.66, 0.98, tx.g * (0.62 + 0.5 * vFx.y) + (hn(vW.xz * 2.6 + vW.y) - 0.5) * 0.5 + 0.30 * sk * vFx.y - 0.08) * step(0.01, sk);
      hSn *= smoothstep(0.12, 0.5, vFx.y * hAo + 0.08);
      c = mix(c, vec3(0.80, 0.86, 0.95) * (0.62 + 0.38 * hK), hSn);
      diffuseColor.rgb = c * mix(0.30 + 0.70 * hAo, 1.0, hSn * 0.6);`)
      .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;')
      .replace('#include <emissivemap_fragment>', `
      { vec3 al = mix(c * 1.6 + vec3(0.004, 0.006, 0.003), vec3(0.42, 0.43, 0.46), hSn * hSn * 0.7); vec3 g = vGl.rgb * vGl.rgb * uPulse.rgb * 1.6 + vec3(1.0, 0.60, 0.24) * vGl.a * vGl.a * uPulse.a * 1.55;
        totalEmissiveRadiance += al * g * uOn * (0.25 + 0.75 * hK * hK) * 2.3 + c * vec3(0.55, 0.42, 0.30) * uOn * (0.3 + 0.7 * hAo); }`)
      .replace('#include <aomap_fragment>', '{ float o = 0.25 + 0.75 * vFx.x; reflectedLight.indirectDiffuse *= o; reflectedLight.indirectSpecular *= o * 0.6; reflectedLight.directDiffuse *= 0.45 + 0.55 * vFx.x; reflectedLight.directSpecular *= 0.1 * vFx.x; }');
  };
  m.customProgramCacheKey = () => 'holiday-needles'; return m;
}
export function foliageDepth() { return new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: needleAtlas(), alphaTest: 0.35, side: THREE.DoubleSide }); }
