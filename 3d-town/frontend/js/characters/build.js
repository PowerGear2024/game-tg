/** Look + outfit → cached rig dimensions and LOD geometries. */
import * as THREE from 'three';
import { HA, HE } from './pose.js';
import { Geo } from './meshkit.js';
import { LAYER } from './material.js';
import { dims, B, BONES } from './rig.js';
import { headSurface, buildHead } from './head.js';
import { buildHair } from './hair.js';
import { dress } from './clothes.js';
import { expand, buildChain } from './mayor.js';
import { buildHat, buildGlasses, buildScarf, buildBag } from './wear.js';

const cache = new Map();
/** Shared per look+outfit; reference counted. */
export function acquireBody(look, outfit) {
  const { outfits, ...lk } = look, key = JSON.stringify([lk, outfit]);
  let e = cache.get(key);
  if (!e) { const D = headSurface(dims(look)); D.finish(); e = { key, D, outfit, geo: [null, null, null, null, null], far: null, refs: 0 }; cache.set(key, e); }
  e.refs++;
  return e;
}
/** radius of head, hair, hat and ears by direction: hands collide with it */
function halo(g, D) {
  const top = !D.halo ? (D.halo = new Float32Array(HA * HE)) : D.halo, v = new THREE.Vector3(), lim = D.chinY - 0.01 * D.hs;
  if (!top[0]) for (let j = 0; j < HE; j++) for (let i = 0; i < HA; i++) { const e = ((j + 0.5) / HE - 0.5) * Math.PI, a = (i / HA) * 2 * Math.PI; v.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)); const k = Math.pow(Math.pow(Math.abs(v.x) / D.rx, 2.2) + Math.pow(Math.abs(v.y) / D.ry, 2.2) + Math.pow(Math.abs(v.z) / D.rz, 2.2), -1 / 2.2); top[j * HA + i] = k; }
  for (let k = 0; k < g.count; k++) { const x = g.p[k * 3], y = g.p[k * 3 + 1], z = g.p[k * 3 + 2]; if (y < lim) continue; const dy = y - D.cY, dz = z - D.cZ, r = Math.hypot(x, dy, dz), e = Math.asin(dy / r); if (e < -0.75) continue; const i = Math.round((Math.atan2(x, dz) / (2 * Math.PI) + 1) * HA) % HA, j = Math.max(0, Math.min(HE - 1, Math.floor((e / Math.PI + 0.5) * HE))); if (r > top[j * HA + i]) top[j * HA + i] = r; }
}
export function releaseBody(e) { if (--e.refs > 0) return; e.geo.forEach((g) => g && g.dispose()); cache.delete(e.key); }

/** Detail levels: 0 full, 1 about 4k triangles, 2 about 1.2k, 3 about 0.35k, 4 = full for weak devices. Merging error stays near 1.5 px at the distance where a level starts. */
export const NEAR = { full: 0, lite: 4 };
const FROM = [0, 1, 2, 2, 1];
function cells(raw, body, fine, eyes) { // finer cells on the face and hands
  const si = raw.si, sw = raw.sw, H = B.head, h1 = B.handL, h2 = B.handR, eye = raw.m;
  return (i) => { let b = 0, w = -1; for (let k = 0; k < 4; k++) if (sw[i * 4 + k] > w) { w = sw[i * 4 + k]; b = si[i * 4 + k]; } const kd = eye[i * 4 + 2]; return kd === 3 || LIDS.has(b) || (eyes < 0.01 && (kd === 5 || eye[i * 4 + 1] === LAYER.logo)) ? eyes : eyes < 0.01 && raw.tg[i] === 5 && b !== H ? 0.014 : FACE.has(b) || (b === H && raw.p[i * 3 + 2] > 0.11 && raw.n[i * 3 + 2] > 0.5) ? fine : HAND.has(b) || b === h1 || b === h2 ? fine * 1.15 : body; };
}
/** limb (left and right apart) and layer of clothes of a vertex: what may melt together in the far models */
function parts(raw) {
  const si = raw.si, sw = raw.sw, tg = raw.tg;
  return (i) => { let b = 0, w = -1; for (let k = 0; k < 4; k++) if (sw[i * 4 + k] > w) { w = sw[i * 4 + k]; b = si[i * 4 + k]; } return LIMB[b] * 8 + tg[i]; };
}
const LIMB = BONES.map((n) => { const k = /^(thigh|shin|foot|toe)/.test(n) ? 1 : /^(arm|elb|fore|twi|hand|fing|thumb)/.test(n) ? 3 : 0; return k ? k + (n.endsWith('L') ? 0 : 1) : 0; });
const LEG = new Set([1, 2]), ARM = new Set([3, 4]);
/** thin parts need smaller cells than the trunk */
const thin = (raw, size, leg, arm) => { const p = parts(raw); return (i) => { const l = p(i) >> 3, s = size(i); return LEG.has(l) ? Math.min(s, leg) : ARM.has(l) ? Math.min(s, arm) : s; }; };
const LIDS = new Set(['lidUL', 'lidUR', 'lidLL', 'lidLR'].map((n) => B[n])), FACE = new Set(BONES.map((n, i) => [n, i]).filter(([n]) => /eye|lid|brow|mouth|lip|jaw|cheek/.test(n)).map((x) => x[1])), HAND = new Set(BONES.map((n, i) => [n, i]).filter(([n]) => /^(hand|th|fin|in|mid)/i.test(n) && !/thigh/.test(n)).map((x) => x[1]));
const TORSO = new Set(['hips', 'spine', 'chest', 'neck', 'clavL', 'clavR', 'shrL', 'shrR', 'skirt'].map((n) => B[n])), THIGH = new Set([B.thighL, B.thighR]), SKULL = new Set([B.head, B.hairB, B.hairL, B.hairR]);
/** Marks vertices that always lie under a whole layer with a higher tag: skull under hair, hair under a hat, shirt under a coat. low = the hips too (far levels). */
function covered(raw, D, low) {
  const n = raw.n0, P = raw.p, TG = raw.tg, NA = 24, NE = 18, maps = {}, hid = new Uint8Array(n), dom = new Uint8Array(n), y0 = D.hipY - 0.12, y1 = D.chinY, bot = low ? y0 : D.torsoY(0.36); let A = 0, E = 0;
  for (let i = 0; i < n; i++) { let w = -1; for (let k = 0; k < 4; k++) if (raw.sw[i * 4 + k] > w) { w = raw.sw[i * 4 + k]; dom[i] = raw.si[i * 4 + k]; } }
  const at = (x, y, z, s) => { let e, r; if (s) { y -= D.cY; z -= D.cZ; r = Math.hypot(x, y, z); e = Math.asin(y / (r || 1)) / Math.PI + 0.5; } else { r = Math.hypot(x, z); e = (y - y0) / (y1 - y0); } A = Math.floor((Math.atan2(x, z) / (2 * Math.PI) + 1) * NA) % NA; E = Math.floor(e * NE); return r; };
  const kind = (i) => (TORSO.has(dom[i]) || (low && TG[i] === 2 && THIGH.has(dom[i])) ? 0 : SKULL.has(dom[i]) ? 1 : -1);
  const put = (m, x, y, z, s) => { const r = at(x, y, z, s); if (E >= 0 && E < NE) { const c = E * NA + A; if (!m[c] || r < m[c]) m[c] = r; } };
  for (let t = 0; t < raw.i.length; t += 3) {
    const a = raw.i[t] * 3, b = raw.i[t + 1] * 3, c = raw.i[t + 2] * 3, g = TG[raw.i[t]], s = kind(raw.i[t]); if (s < 0 || g < 2 || (s ? g === 3 : g !== 4)) continue; const m = (maps[s * 8 + g] ||= new Float32Array(NA * NE));
    for (const [u, v] of [[0.33, 0.33], [0.1, 0.1], [0.8, 0.1], [0.1, 0.8], [0.45, 0.1], [0.1, 0.45], [0.45, 0.45]]) { const w = 1 - u - v; put(m, P[a] * u + P[b] * v + P[c] * w, P[a + 1] * u + P[b + 1] * v + P[c + 1] * w, P[a + 2] * u + P[b + 2] * v + P[c + 2] * w, s); }
  }
  for (let i = 0; i < n; i++) {
    const s = kind(i), g = TG[i]; if (s < 0 || !g || raw.m[i * 4 + 2] === 3 || (!s && P[i * 3 + 1] < bot)) continue; const r = at(P[i * 3], P[i * 3 + 1], P[i * 3 + 2], s); if (E < 1 || E >= NE) continue; const a0 = A, e0 = E;
    for (let q = g + 1; q < 8 && !hid[i]; q++) { const m = maps[s * 8 + q]; if (!m) continue; let ok = true; for (let da = -1; da < 2 && ok; da++) for (let de = -1; de < 2; de++) { if (e0 + de >= NE) continue; const x = m[(e0 + de) * NA + ((a0 + da + NA) % NA)]; if (!x || x < r - 0.02) { ok = false; break; } } if (ok) hid[i] = 1; }
  }
  return hid;
}
function* rawSteps(e, lod) {
  const g = new Geo(), { D } = e, o = expand(e.outfit), run = function* () { while (g.q.length) { g.drain(); yield; } }; g.q = [];
  g.tag = 1; buildHead(g, D, lod); g.tag = 0; yield* run(); g.tag = 3; buildHair(g, D, lod, o); yield* run(); g.tag = 5; buildHat(g, D, lod, o); g.tag = 0; buildGlasses(g, D, lod, o); yield* run(); halo(g, D); yield;
  dress(g, D, o, lod); yield* run(); buildScarf(g, D, lod, o); buildBag(g, D, lod, o); buildChain(g, D, lod, o); yield* run(); return g;
}
const keep = (I, h) => { const r = []; for (let t = 0; t < I.length; t += 3) if (!(h[I[t]] && h[I[t + 1]] && h[I[t + 2]])) r.push(I[t], I[t + 1], I[t + 2]); return r; };
/** the far model rides behind the near ones: it casts their shadow */
function* finish(e, g) { const n = g.i.length; if (g !== e.far) g.append(e.far); yield; const r = yield* g.buildSteps(); r.userData.main = n; r.userData.all = g.i.length; r.setDrawRange(0, n); return r; }

/** Build split into steps so that the game can spread it over frames. */
export function* bodySteps(e, lod) {
  if (e.geo[lod]) return;
  if (!e.far) { const raw = yield* rawSteps(e, 2), hid = covered(raw, e.D, true); yield; const far = yield* raw.simplify(thin(raw, cells(raw, 0.06, 0.034, 0.014), 0.046, 0.04), hid, parts(raw)); yield; const tiny = yield* raw.simplify(thin(raw, cells(raw, 0.085, 0.06, 0.03), 0.062, 0.055), hid.map((h, i) => (raw.tg[i] === 1 ? 0 : h)), parts(raw)); yield; if (!e.far) { far.compact(); e.far = far; const a = yield* finish(e, far), b = yield* tiny.buildSteps(); if (e.refs > 0) { e.geo[2] ||= a; e.geo[3] ||= b; } } }
  if (e.geo[lod]) return;
  let g = yield* rawSteps(e, FROM[lod]); const hid = covered(g, e.D, false); yield;
  if (lod === 1) g = yield* g.simplify(thin(g, cells(g, 0.04, 0.021, 0.005), 0.034, 0.03), hid, parts(g)); else g.i = keep(g.i, hid); yield;
  const r = yield* finish(e, g); if (!e.geo[lod] && e.refs > 0) e.geo[lod] = r;
}
export function bodyGeometry(e, lod) { if (!e.geo[lod]) for (const _ of bodySteps(e, lod)); return e.geo[lod]; }
