/** Bridges and piers built plank by plank / stone by stone. Deck top follows y = 0.05 + rise*(1-(2z/L)^2) exactly. */
import * as THREE from 'three';
import { rng, toWorld, weatherize, clamp } from '../lib/shared.js';
import { L } from './surfaces.js';
import { Bag, COLOR_SCALE, stone, tube } from './rocks.js';
import { WALK_Y, CURB_Y } from './ground.js';

const C = (h) => new THREE.Color(h);
const DECK = ['#a8744a', '#9a6840', '#b28052', '#8f6240', '#a97b50'].map(C), BEAM = C('#7a4d2e'), POST = C('#87573a'), RAIL = C('#a06c43'), IRON = C('#2b2826'), ROPE = C('#b79a6b'), STONEC = new THREE.Color(0.66, 0.64, 0.64), PAR = [[0.86, 0.82, 0.80], [0.76, 0.74, 0.76], [0.92, 0.85, 0.79]];
export const deckY = (b, z) => 0.05 + b.rise * (1 - (2 * z / b.length) ** 2);

let plain = false;           // low quality in the big city: square beams everywhere
const DECKUV = 620;         // uv.x above 300 marks deck planks (a whole number of grain tiles)
/** Chamfered beam between two points; w = across, h = along `up`. Grain runs along the beam. */
const _d = new THREE.Vector3(), _s = new THREE.Vector3(), _u = new THREE.Vector3();
export function beam(bag, a, b, w, h, col, { up = [0, 1, 0], bev = 0.18, k = 1, seed = 0, ends = true, lite = false, sq = false } = {}) {
  _d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]); const len = _d.length(); _d.divideScalar(len || 1);
  _s.set(up[0], up[1], up[2]).cross(_d).normalize(); _u.crossVectors(_d, _s);
  const W = w / 2, H = h / 2, c = Math.min(W, H) * bev * 2;
  const sec = sq || plain ? [[W, -H], [W, H], [-W, H], [-W, -H]] : lite ? [[W, -H], [W, H - c], [W - c, H], [-W + c, H], [-W, H - c], [-W, -H]] : [[W, -H + c], [W, H - c], [W - c, H], [-W + c, H], [-W, H - c], [-W, -H + c], [-W + c, -H], [W - c, -H]], n = sec.length;
  const P = (q, e) => [e[0] + _s.x * q[0] + _u.x * q[1], e[1] + _s.y * q[0] + _u.y * q[1], e[2] + _s.z * q[0] + _u.z * q[1]];
  let run = seed * 0.37 + (lite ? DECKUV : 0); const v0 = seed * 0.61;
  for (let i = 0; i < n; i++) {
    if (lite && i === n - 1) continue;           // underside of a plank
    const p = sec[i], q = sec[(i + 1) % n], l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    bag.quad(P(q, a), P(q, b), P(p, b), P(p, a), col, [[run + l, v0], [run + l, v0 + len], [run, v0 + len], [run, v0]], i % 2 === 0 ? k : k * 1.12); run += l;
  }
  if (ends) for (const [e, f] of [[a, 1], [b, 0]]) {
    const s = f ? -1 : 1, base = bag.count; for (const q of sec) { const p = P(q, e); bag.v(p[0], p[1], p[2], _d.x * s, _d.y * s, _d.z * s, col.r * k * 1.12, col.g * k * 1.1, col.b * k * 1.05, seed + q[0] * 0.25, v0 + q[1] * 0.25); }
    for (let i = 2; i < n; i++) if (f) bag.tri(base, base + i, base + i - 1); else bag.tri(base, base + i - 1, base + i);
  }
}
/** Box with a pyramid / rounded cap on a vertical post. */
function post(bag, x, y0, y1, z, w, col, yaw, seed, k = 1) {
  const up = [Math.sin(yaw), 0, Math.cos(yaw)];
  beam(bag, [x, y0, z], [x, y1, z], w, w, col, { up, seed, k, bev: 0.14 });
  beam(bag, [x, y1, z], [x, y1 + 0.035, z], w * 1.34, w * 1.34, col, { up, seed: seed + 1, k: k * 0.92, bev: 0.14 });
  const base = [], c = Math.cos(yaw), s = Math.sin(yaw), r = w * 0.60; for (const [a, b] of [[-r, -r], [-r, r], [r, r], [r, -r]]) base.push([x + a * c + b * s, y1 + 0.035, z - a * s + b * c]);
  const t = [x, y1 + 0.035 + w * 0.52, z]; for (let i = 0; i < 4; i++) bag.quad(base[i], base[(i + 1) % 4], t, t, col, [[seed, 0], [seed + w, 0], [seed, w], [seed, w]], k * 1.08);
}
const IRONUV = -100;      // uv.x below -50 switches the wood grain off
function iron(bag, a, b, w, h, up = [0, 0, 1], ends = true) { const n = bag.count; beam(bag, a, b, w, h, IRON, { up, ends }); for (let i = n; i < bag.count; i++) bag.u[i * 2] = IRONUV; }

function nail(bag, x, y, z) { const r = 0.013, u = [[IRONUV, 0], [IRONUV, 0], [IRONUV, 0], [IRONUV, 0]]; bag.quad([x - r, y, z - r * 0.7], [x, y, z + r * 1.2], [x + r, y, z - r * 0.7], [x + r, y, z - r * 0.7], IRON, u); bag.i.length -= 3; }

/** Lantern standing on (x,y,z): iron cage, hipped roof, glowing glass in a separate bag. */
export function lantern(bag, glow, x, y, z, yaw, s = 1) {
  const c = Math.cos(yaw), q = Math.sin(yaw), at = (a, h, b) => [x + (a * c + b * q) * s, y + h * s, z + (-a * q + b * c) * s];
  iron(bag, at(0, 0, 0), at(0, 0.05, 0), 0.20 * s, 0.20 * s, [q, 0, c]); iron(bag, at(0, 0.05, 0), at(0, 0.08, 0), 0.25 * s, 0.25 * s, [q, 0, c]);
  for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) iron(bag, at(a * 0.095, 0.08, b * 0.095), at(a * 0.125, 0.36, b * 0.125), 0.02 * s, 0.02 * s, [0, 0, 1], false);
  const e = [[-0.175, -0.175], [-0.175, 0.175], [0.175, 0.175], [0.175, -0.175]], uv = [[IRONUV, 0], [IRONUV, 0], [IRONUV, 0], [IRONUV, 0]];
  for (let i = 0; i < 4; i++) { const p = e[i], r = e[(i + 1) % 4], a = at(p[0], 0.36, p[1]), b = at(r[0], 0.36, r[1]); bag.quad(a, b, at(r[0] * 0.3, 0.50, r[1] * 0.3), at(p[0] * 0.3, 0.50, p[1] * 0.3), IRON, uv, 1.2); bag.quad(b, a, at(0, 0.36, 0), at(0, 0.36, 0), IRON, uv); }
  iron(bag, at(0, 0.49, 0), at(0, 0.55, 0), 0.06 * s, 0.06 * s); iron(bag, at(0, 0.55, 0), at(0, 0.60, 0), 0.03 * s, 0.03 * s);
  const w = C('#ffffff'), g = [[-0.082, -0.082], [-0.082, 0.082], [0.082, 0.082], [0.082, -0.082]];
  for (let i = 0; i < 4; i++) { const p = g[i], r = g[(i + 1) % 4]; glow.quad(at(p[0], 0.085, p[1]), at(r[0], 0.085, r[1]), at(r[0] * 1.35, 0.355, r[1] * 1.35), at(p[0] * 1.35, 0.355, p[1] * 1.35), w, [[0, 0], [1, 0], [1, 1], [0, 1]]); }
}

/** Wooden bridge; returns lantern positions. */
function* woodBridge(b, bag, glow, F, lights, hi) {
  const R = rng(b.id), HL = b.length / 2, W = b.width, at = (x, y, z) => { const p = toWorld(b, x, z); return [p[0], y, p[1]]; }, dir = (a) => a + b.rotY;
  // planks: every board its own width, length, tone and slight tilt
  let z = -HL + 0.01, i = 0;
  while (z < HL - 0.05) {
    const w = Math.min(R.range(0.20, 0.28), HL - z), m = z + w / 2, y = deckY(b, m), sl = -8 * b.rise * m / (b.length * b.length), l = W / 2 + R.range(-0.03, 0.05), l2 = W / 2 + R.range(-0.03, 0.05), t = 0.055, yw = R.range(-0.012, 0.012);
    const n = [0, 1, -sl], q = Math.hypot(1, sl), top = R.range(-0.006, 0.004), a = at(-l, y - t / 2 + top + R.range(-0.004, 0.004), m - yw * l), c = at(l2, y - t / 2 + top + R.range(-0.004, 0.004), m + yw * l2), u0 = at(0, 0, 0), u1 = at(n[0], 0, n[2]);
    beam(bag, a, c, (w - 0.014) * q, t, R.pick(DECK), { up: [(u1[0] - u0[0]) / q, 1 / q, (u1[2] - u0[2]) / q], seed: i * 1.7 + R(), k: R.range(0.80, 1.14), bev: 0.16, lite: true });
    if (hi) for (const s of [-1, 1]) { const p = at(s * (W / 2 - 0.27), 0, m + R.range(-0.02, 0.02)); nail(bag, p[0], y + top + 0.003, p[2]); }
    z += w; if (i++ % 12 === 0) yield;
  }
  const N = hi ? 12 : 8, seg = (f) => { for (let k = 0; k < N; k++) f(-HL + b.length * k / N, -HL + b.length * (k + 1) / N, k); };
  // arched side girders, under-stringers and a fascia rim
  for (const s of [-1, 1]) {
    seg((z0, z1, k) => { beam(bag, at(s * (W / 2 - 0.02), deckY(b, z0) - 0.19, z0), at(s * (W / 2 - 0.02), deckY(b, z1) - 0.19, z1), 0.13, 0.27, BEAM, { seed: k + s, ends: k === 0 || k === N - 1 }); });
    seg((z0, z1, k) => { beam(bag, at(s * W * 0.22, deckY(b, z0) - 0.20, z0), at(s * W * 0.22, deckY(b, z1) - 0.20, z1), 0.16, 0.24, BEAM, { seed: k, k: 0.8, ends: false, sq: true }); });
  }
  yield;
  // trestles in the water
  const trest = b.length > 7.5 ? [-0.27, 0.27] : [0]; for (const f of trest) {
    const z0 = f * b.length, y = deckY(b, z0) - 0.33, p = [];
    for (const s of [-1, 1]) { const x = s * (W / 2 - 0.22), g = at(x * 1.08, 0, z0 * 1.04), yb = F.height(g[0], g[2]) - 0.3; beam(bag, [g[0], yb, g[2]], at(x, y, z0), 0.2, 0.2, BEAM, { up: [Math.cos(b.rotY), 0, -Math.sin(b.rotY)], seed: s + f, k: 0.92 }); p.push(x); }
    beam(bag, at(-W / 2 - 0.04, y - 0.02, z0), at(W / 2 + 0.04, y - 0.02, z0), 0.2, 0.2, BEAM, { seed: 4 });
    beam(bag, at(p[0], y - 0.12, z0 + 0.09), at(p[1], -0.62, z0 + 0.09), 0.05, 0.12, POST, { seed: 5, k: 0.85 }); beam(bag, at(p[1], y - 0.12, z0 - 0.09), at(p[0], -0.62, z0 - 0.09), 0.05, 0.12, POST, { seed: 6, k: 0.85 });
  }
  // railing
  yield; const n = Math.max(4, Math.round((b.length - 0.5) / 1.35)), zs = Array.from({ length: n + 1 }, (_, k) => -HL + 0.22 + (b.length - 0.44) * k / n);
  for (const s of [-1, 1]) {
    const x = s * (W / 2 - 0.1);
    zs.forEach((zz, k) => { const end = k === 0 || k === n, p = at(x, 0, zz), y = deckY(b, zz); post(bag, p[0], y - (end ? 0.75 : 0.32), y + (end ? 1.10 : 0.99), p[2], end ? 0.2 : 0.125, POST, dir(0), k * 2.3 + s, R.range(0.9, 1.08));
      if (end) { lantern(bag, glow, p[0], y + 1.10 + 0.05, p[2], dir(0), 1.0); lights.push({ x: p[0], y: y + 1.38, z: p[2] }); beam(bag, at(x, y + 0.02, zz), at(x, y + 0.12, zz), 0.27, 0.27, POST, { up: [Math.sin(b.rotY), 0, Math.cos(b.rotY)], seed: k, k: 0.8 }); }
      else beam(bag, at(x + s * 0.02, y - 0.24, zz), at(x + s * 0.30, y - 0.10, zz), 0.07, 0.09, BEAM, { seed: k });   // outrigger foot
    });
    yield; for (let k = 0; k < n; k++) for (const [h, w, t, c, ov] of [[0.955, 0.13, 0.065, RAIL, 0], [0.62, 0.05, 0.085, RAIL, 0], [0.32, 0.05, 0.085, RAIL, 0]]) {
      const sub = h > 0.9 && b.rise > 0.3 ? 2 : 1; for (let q = 0; q < sub; q++) { const z0 = zs[k] + (zs[k + 1] - zs[k]) * q / sub, z1 = zs[k] + (zs[k + 1] - zs[k]) * (q + 1) / sub; const j = h > 0.9 ? 0 : 0.012; beam(bag, at(x + ov, deckY(b, z0) + h + R.range(-j, j), z0), at(x + ov, deckY(b, z1) + h + R.range(-j, j), z1), w, t, c, { seed: k * 3.1 + h * 7 + q, k: R.range(0.92, 1.1), ends: false }); }
    }
  }
}

/** Masonry arch bridge. Its paving belongs to the ground mesh (deck strip in `ground`), so roads run on uninterrupted. */
function* stoneBridge(b, rock, wood, glow, F, lights, ground, hi) {
  const R = rng(b.id), HL = b.length / 2, W = b.width, at = (x, y, z) => { const p = toWorld(b, x, z); return [p[0], y, p[1]]; }, road = -F.at(F.asphalt, b.x, b.z);
  const isRoad = road > 1, rw = isRoad ? Math.min(road, W / 2 - 0.4) : 0;
  // deck
  const xs = isRoad ? [[-W / 2, 1, WALK_Y], [-rw - 0.2, 1, WALK_Y], [-rw - 0.2, 2, WALK_Y - 0.02], [-rw - 0.2, 2, CURB_Y], [-rw - 0.02, 2, CURB_Y], [-rw, 2, -0.06], [-rw, 3, 0], [0, 3, 0], [rw, 3, 0], [rw, 2, -0.06], [rw + 0.02, 2, CURB_Y], [rw + 0.2, 2, CURB_Y], [rw + 0.2, 2, WALK_Y - 0.02], [rw + 0.2, 1, WALK_Y], [W / 2, 1, WALK_Y]] : [[-W / 2, 1, 0], [0, 1, 0], [W / 2, 1, 0]];
  const NZ = Math.max(10, Math.round(b.length)), rows = [];
  for (let k = 0; k <= NZ; k++) {
    const z = -HL - (isRoad ? 0.0 : 0.05) + (b.length + (isRoad ? 0 : 0.1)) * k / NZ, y = deckY(b, clamp(z, -HL, HL)), sl = -8 * b.rise * z / (b.length * b.length), q = 1 / Math.hypot(1, sl), e = clamp((HL - Math.abs(z)) / 1.2, 0, 1), nx = Math.sin(b.rotY) * -sl * q, nz = Math.cos(b.rotY) * -sl * q;
    rows.push(xs.map(([x, kind, h]) => { const p = at(x, y - 0.05 * (1 - e) * (isRoad ? 1 : 0) + h + (isRoad && kind === 3 ? 0.004 : 0), z); ground.pos.push(p[0], p[1], p[2]); ground.nrm.push(nx, q, nz); ground.kind.push(kind); ground.s.push(z + HL); return ground.kind.length - 1; }));
  }
  for (let k = 0; k < NZ; k++) for (let i = 0; i + 1 < xs.length; i++) if (xs[i][1] === xs[i + 1][1]) ground.idx.push(rows[k][i], rows[k + 1][i], rows[k + 1][i + 1], rows[k][i], rows[k + 1][i + 1], rows[k][i + 1]);
  // arch: flattened ellipse; side walls between arch and deck
  const sp = HL - 1.5, spring = -1.5, crown = deckY(b, 0) - 0.42, arch = (z) => (Math.abs(z) >= sp ? -2.2 : spring + (crown - spring) * Math.sqrt(1 - (z / sp) ** 2)), S = hi ? 26 : 16, c = STONEC;
  for (const s of [-1, 1]) {
    const x = s * (W / 2 + 0.06);
    for (let k = 0; k < S; k++) { const z0 = -HL - 0.5 + (b.length + 1) * k / S, z1 = -HL - 0.5 + (b.length + 1) * (k + 1) / S, t = (z) => deckY(b, clamp(z, -HL, HL)) + 0.02, a = at(x, arch(z0), z0), d = at(x, arch(z1), z1), e = at(x, t(z1), z1), f = at(x, t(z0), z0), j = R.range(0.86, 1.0); if (s > 0) rock.quad(d, a, f, e, c, null, j); else rock.quad(a, d, e, f, c, null, j); }
    yield;
    // voussoirs
    const V = Math.round(sp * 2.6 / 0.5); for (let k = 0; k <= V; k++) { const an = Math.PI * k / V, z = -Math.cos(an) * (sp + 0.12), y = spring + (crown + 0.12 - spring) * Math.sin(an), nz = -Math.cos(an) * (crown - spring), ny = Math.sin(an) * sp, ro = Math.atan2(nz, ny); if (y < -0.95) continue; const p = at(x + s * 0.03, y, z); stone(rock, R, p[0], p[1], p[2], 0.10, k === Math.round(V / 2) ? 0.27 : 0.21, 0.235, { yaw: b.rotY, pitch: ro, round: 0.10, jit: 0.04, wet: 1, col: R.pick(PAR) }); }
    yield;
    // parapet: coursed blocks under rounded copings; end piers carry lanterns
    const px = s * (W / 2 - 0.1), n = Math.round((b.length - 0.7) / 0.9), dz = (b.length - 0.7) / n;
    for (let k = 0; k < n; k++) {
      if (k % 4 === 0) yield; const z = -HL + 0.35 + dz * (k + 0.5), y = deckY(b, z), pt = Math.atan(8 * b.rise * z / (b.length * b.length)), g = at(px, 0, z);
      { const w = 0.10, z0 = z - dz / 2, z1 = z + dz / 2, a = at(px - w, deckY(b, z0) - 0.1, z0), d = at(px - w, deckY(b, z1) - 0.1, z1), e = at(px + w, deckY(b, z0) - 0.1, z0), f = at(px + w, deckY(b, z1) - 0.1, z1), up = (p) => [p[0], p[1] + 0.96, p[2]]; rock.quad(a, d, up(d), up(a), c, null, 0.62); rock.quad(f, e, up(e), up(f), c, null, 0.62); }   // mortar core
      stone(rock, R, g[0], y + 0.17, g[2], 0.14, 0.27, dz * 0.53, { yaw: b.rotY, pitch: pt, round: 0.06, open: true, jit: 0.035, col: R.pick(PAR) });
      const off = k % 2 ? 0 : dz * 0.25, g2 = at(px, 0, z + off); stone(rock, R, g2[0], deckY(b, clamp(z + off, -HL, HL)) + 0.59, g2[2], 0.135, 0.235, dz * 0.53, { yaw: b.rotY, pitch: pt, round: 0.06, open: true, jit: 0.035, col: R.pick(PAR) });
      stone(rock, R, g[0], y + 0.88, g[2], 0.20, 0.105, dz * 0.525, { yaw: b.rotY, pitch: pt, round: 0.12, open: true, jit: 0.03, col: [0.80, 0.78, 0.78], moss: 0.25 });
    }
    for (const e of [-1, 1]) { const g = at(px, 0, e * (HL - 0.2)); for (let k = 0; k < 3; k++) stone(rock, R, g[0], 0.12 + k * 0.40, g[2], 0.245, 0.225, 0.245, { yaw: b.rotY, round: 0.08, jit: 0.04, col: R.pick(PAR) }); stone(rock, R, g[0], 1.21, g[2], 0.30, 0.09, 0.30, { yaw: b.rotY, round: 0.12, jit: 0.02, col: [0.8, 0.78, 0.78] }); lantern(wood, glow, g[0], 1.29, g[2], b.rotY, 1.15); lights.push({ x: g[0], y: 1.55, z: g[2] }); }
  }
  // soffit
  const A = hi ? 14 : 8; for (let k = 0; k < A; k++) { const z0 = -sp + 2 * sp * k / A, z1 = -sp + 2 * sp * (k + 1) / A, h = (z) => spring + (crown - spring) * Math.sqrt(Math.max(0, 1 - (z / sp) ** 2)); rock.quad(at(-W / 2 - 0.05, h(z0), z0), at(W / 2 + 0.05, h(z0), z0), at(W / 2 + 0.05, h(z1), z1), at(-W / 2 - 0.05, h(z1), z1), c, null, 0.6); }
}

function pier(p, bag, glow, F, lights, hi) {
  const R = rng(p.id), HL = p.length / 2, W = p.width, land = p.land ?? 1.6, at = (x, y, z) => { const q = toWorld(p, x, z); return [q[0], y, q[1]]; }, up = [Math.sin(p.rotY), 0, Math.cos(p.rotY)];
  let z = -HL, i = 0;
  while (z < HL - 0.04) { const w = Math.min(R.range(0.19, 0.28), HL - z), m = z + w / 2, a = W / 2 + R.range(-0.02, 0.09), c = W / 2 + R.range(-0.02, 0.09), y = p.y - 0.03 + R.range(-0.007, 0.004); beam(bag, at(-a, y, m + R.range(-0.008, 0.008)), at(c, y + R.range(-0.004, 0.004), m), w - 0.016, 0.06, R.pick(DECK), { seed: i * 1.3 + R(), k: R.range(0.74, 1.08), bev: 0.16, lite: true });
    if (hi) for (const s of [-1, 1]) { const q = at(s * (W / 2 - 0.25), 0, m); nail(bag, q[0], p.y + 0.003, q[2]); } z += w; i++; }
  for (const x of [-W / 2 + 0.12, 0, W / 2 - 0.12]) beam(bag, at(x, p.y - 0.17, -HL + 0.05), at(x, p.y - 0.17, HL - 0.05), 0.14, 0.2, BEAM, { seed: x, k: 0.9 });
  const z0 = -HL + land, n = Math.max(1, Math.round((HL - 0.08 - z0) / 1.7)), side = [], sway = R.range(0.02, 0.05);
  const pole = (x, zz, k, tall) => { const g = at(x, 0, zz), yb = F.height(g[0], g[2]) - 0.35;
    // over the void: a strut runs back into the cliff
    if (F.land(g[0], g[2]) < 0.1) { let d = 0.2; for (; d < 6; d += 0.2) { const q = at(x, 0, zz - d); if (F.land(q[0], q[2]) > 0.3) break; } beam(bag, at(x, p.y - 0.26, zz - 0.02), at(x, p.y - 0.8 - d * 0.95, zz - d), 0.16, 0.17, BEAM, { seed: k + 3, k: 0.82 }); }
    beam(bag, [g[0] + R.range(-sway, sway), yb, g[2] + R.range(-sway, sway)], [g[0], p.y - 0.02, g[2]], 0.19, 0.19, BEAM, { up, seed: k, k: 0.85 }); post(bag, g[0], p.y - 0.25, p.y + (tall ? 1.22 : 0.97), g[2], tall ? 0.18 : 0.14, POST, p.rotY, k * 1.9, R.range(0.88, 1.06)); };
  for (const s of [-1, 1]) for (let k = 0; k <= n; k++) { const zz = z0 + (HL - 0.1 - z0) * k / n, x = s * (W / 2 - 0.09), tall = k === n || (k === 0); pole(x, zz, k + s * 9, tall); side.push([s, x, zz]); if (k === n || (n > 5 && k === 0)) { const g = at(x, 0, zz); lantern(bag, glow, g[0], p.y + 1.27, g[2], p.rotY, 0.95); lights.push({ x: g[0], y: p.y + 1.5, z: g[2] }); }
    if (k < n) { const z1 = z0 + (HL - 0.1 - z0) * (k + 1) / n; beam(bag, at(x, p.y + 0.93, zz), at(x, p.y + 0.93, z1), 0.12, 0.06, RAIL, { seed: k * 2 + s, ends: false }); const rope = (h, sag) => tube(bag, Array.from({ length: hi ? 7 : 5 }, (_, q) => { const t = q / (hi ? 6 : 4), g = at(x, 0, zz + (z1 - zz) * t); return [g[0], p.y + h - sag * 4 * t * (1 - t), g[2]]; }), () => 0.022, 4, ROPE, IRONUV); rope(0.66, 0.12); rope(0.38, 0.09); beam(bag, at(x, p.y - 0.22, zz), at(x, p.y - 0.22, z1), 0.09, 0.17, BEAM, { seed: k, ends: false }); } }
  const ew = W - 0.18, m = Math.max(1, Math.round(ew / 1.5)); for (let k = 1; k < m; k++) pole(-ew / 2 + ew * k / m, HL - 0.1, 40 + k, false);
  for (const h of [0.93, 0.62, 0.32]) beam(bag, at(-ew / 2, p.y + h, HL - 0.1), at(ew / 2, p.y + h, HL - 0.1), h > 0.9 ? 0.12 : 0.05, h > 0.9 ? 0.06 : 0.085, RAIL, { seed: h * 9 });
  beam(bag, at(-W / 2, p.y - 0.2, HL - 0.03), at(W / 2, p.y - 0.2, HL - 0.03), 0.07, 0.24, BEAM, { seed: 3 });
  // coiled mooring rope on a corner post
  { const g = at(W / 2 - 0.09, 0, HL - 0.1); tube(bag, Array.from({ length: hi ? 40 : 18 }, (_, q) => { const t = q / (hi ? 39 : 17), an = t * 6.283 * 3.2; return [g[0] + Math.cos(an) * 0.125, p.y + 0.12 + t * 0.14, g[2] + Math.sin(an) * 0.125]; }), () => 0.02, 5, ROPE, IRONUV); }
}

export function woodMaterial(surf) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 });
  return weatherize(m, { extraKey: 'terrain-wood', extra(sh) {
    Object.assign(sh.uniforms, surf.uniforms);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n varying vec2 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vW=uv;').replace(/^/, '#define USE_UV\n');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n precision highp sampler2DArray; uniform sampler2DArray uAlb,uNrm; varying vec2 vW; vec2 wdN; float wdH=0.;')
      .replace('#include <color_fragment>', `diffuseColor.rgb*=vColor*${COLOR_SCALE.toFixed(1)}; wdN=vec2(0.); float wdOn=step(-50.,vW.x);
        { vec2 q=vW/vec2(.62,1.9); vec4 a=texture(uAlb,vec3(q,${L.wood}.)), b=texture(uNrm,vec3(q,${L.wood}.)); if(wdOn>.5){ diffuseColor.rgb*=pow(a.rgb,vec3(1.7))*1.25*mix(.6,1.,b.b); wdN=b.xy*2.-1.; wdH=a.a; float g=wzNoise(vWzPos.xz*1.3+vW.x*3.); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(dot(diffuseColor.rgb,vec3(.36)))*vec3(1.05,1.,.92),g*.28); } }
        diffuseColor.rgb*=mix(vec3(1.),vec3(.52,.60,.50),smoothstep(-.18,-.45,vWzPos.y)*wdOn);`)
      .replace('#include <normal_fragment_maps>', '{ vec3 dp1=dFdx(vWzPos), dp2=dFdy(vWzPos); vec2 d1=dFdx(vW), d2=dFdy(vW); vec3 t=dp1*d2.y-dp2*d1.y; float l=dot(t,t); if(l>1e-14){ t=normalize(t)*sign(d1.x*d2.y-d1.y*d2.x); normal=normalize(normal+mat3(viewMatrix)*t*wdN.x*.9); } }');
    // people tread the deck clear: snow stays in the grain, between the boards and in patches
    sh.fragmentShader = sh.fragmentShader.replace('diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93', `if(vW.x>300.&&wzUp>.6){ float a=wzNoise(vWzPos.xz*.83), b=wzNoise(vWzPos.xz*2.7+7.), sa=smoothstep(0.,.9,gSnow*1.35-a*.35); wzS=smoothstep(0.,.42,sa-(.38+.55*wdH+.75*(a-.5)+.35*(b-.5))*.93)*smoothstep(.80,.97,wzUp)*.86; }
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <metalnessmap_fragment>', 'float metalnessFactor=wdOn>.5?0.:.55;');
  } });
}

/** ground = {pos,nrm,kind,s,idx}: receives the paving of stone bridges. */
export function* buildBridges(world, F, rockOf, wood, glow, ground, quality) {
  const lights = [], hi = quality !== 'low', flat = Boolean(!hi && world.reliefAt);
  for (const b of world.bridges || []) { yield; if (b.material === 'stone') yield* stoneBridge(b, rockOf(b.x, b.z), wood, glow, F, lights, ground, hi); else { const g = woodBridge(b, wood, glow, F, lights, hi); for (;;) { plain = flat; const s = g.next(); plain = false; if (s.done) break; yield; } } }
  for (const p of world.piers || []) { yield; plain = flat; pier(p, wood, glow, F, lights, hi); plain = false; }
  return lights;
}
export { Bag };
