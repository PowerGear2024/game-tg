/** Geometry of plots and building sites in the local frame of a house. Every part is a tinted geometry, merged by the caller. */
import * as THREE from 'three';
import { rng, tint } from '../lib/shared.js';

export const FENCE = 0.6;                                     // = FENCE in backend/sim/mayor.py
const OAK = '#8a5a34', OAK_D = '#5f3a1e', PLANK = '#d3a46a', STEEL = '#8f9aa3', RED = '#c9372a', WHITE = '#f4efe4', BRICK = '#b4553a', SAND = '#dcbd84', IRON = '#4a5058';

/** The house with its porches, as Mayor.bounds() on the server. */
export function bounds(b) {
  let x0 = -b.w / 2, z0 = -b.d / 2, x1 = b.w / 2, z1 = b.d / 2;
  for (const q of [...(b.supports || []), ...(b.colliders || [])]) {
    const c = Math.abs(Math.cos(q.rotY || 0)), s = Math.abs(Math.sin(q.rotY || 0)), ex = q.r ? q.r : q.hw * c + q.hd * s, ez = q.r ? q.r : q.hw * s + q.hd * c;
    x0 = Math.min(x0, q.x - ex); z0 = Math.min(z0, q.z - ez); x1 = Math.max(x1, q.x + ex); z1 = Math.max(z1, q.z + ez);
  }
  return [x0, z0, x1, z1];
}

class Kit {
  constructor(seed) { this.r = rng(seed); this.solid = []; this.lamps = []; }
  put(g, color, x, y, z, { rx = 0, ry = 0, rz = 0, j = 0.07, bottom = 0.9, to = this.solid } = {}) {
    tint(g, color, { jitter: j, bottom, rand: this.r }); g.rotateZ(rz); g.rotateX(rx); g.rotateY(ry); g.translate(x, y, z); to.push(g); return this;
  }
  /** y = bottom of the box */
  box(w, h, d, color, x, y, z, o = {}) { return this.put(new THREE.BoxGeometry(w, h, d), color, x, y + h / 2, z, o); }
  cyl(r0, r1, h, color, x, y, z, o = {}) { return this.put(new THREE.CylinderGeometry(r1, r0, h, o.seg || 8), color, x, y + h / 2, z, o); }
  /** a round bar between two points */
  bar(r, color, a, b, o = {}) {
    const A = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(A), g = new THREE.CylinderGeometry(r, r, d.length(), o.seg || 6); tint(g, color, { jitter: 0.05, rand: this.r });
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize())); const m = A.addScaledVector(d, 0.5); g.translate(m.x, m.y, m.z); this.solid.push(g); return this;
  }
}

/** Where the sign stands: at the fence line, facing the person at `spot`. */
function signPlace(b, m) {
  if (!m.spot) { const [, , x1, z1] = bounds(b); return [x1 * 0.45, z1 + FENCE]; }
  const c = Math.cos(b.rotY), s = Math.sin(b.rotY), dx = m.spot.x - b.x, dz = m.spot.z - b.z, x = dx * c - dz * s, z = dx * s + dz * c;
  return [x, z - 0.75];
}
function sign(k, x, z, w, h, y, roof) {
  for (const s of [-1, 1]) k.box(0.09, y + h + 0.1, 0.09, OAK_D, x + s * (w / 2 - 0.02), 0, z - 0.03);
  k.box(w + 0.06, h + 0.06, 0.05, OAK, x, y - 0.03, z);
  if (roof) for (const s of [-1, 1]) k.box(w + 0.34, 0.035, 0.24, '#a8482f', x, y + h + 0.1, z - 0.03 + s * 0.1, { rx: s * 0.62 });
  return { w, h, at: new THREE.Matrix4().makeTranslation(x, y + h / 2, z + 0.031) };
}

/** A free plot: pegs with a rope and flags, a painted sign with a small roof, flowers at its foot. */
export function plotParts(b, m) {
  const k = new Kit(`${b.id}/plot`), [x0, z0, x1, z1] = bounds(b), P = [[x0, z1], [x1, z1], [x1, z0], [x0, z0]], [sx, sz] = signPlace(b, m), H = 0.62;
  for (let i = 0; i < 4; i++) {
    const a = P[i], q = P[(i + 1) % 4], L = Math.hypot(q[0] - a[0], q[1] - a[1]), n = Math.max(2, Math.round(L / 2.6)), ang = Math.atan2(q[0] - a[0], q[1] - a[1]), at = (t) => [a[0] + (q[0] - a[0]) * t, a[1] + (q[1] - a[1]) * t];
    for (let j = 0; j < n; j++) {
      const [x, z] = at(j / n), [ex, ez] = at((j + 1) / n); k.box(0.07, H + 0.08, 0.07, OAK, x, 0, z, { ry: ang, rz: (k.r() - 0.5) * 0.07 }).box(0.075, 0.09, 0.075, RED, x, H - 0.005, z, { ry: ang });
      const sag = (t) => H - 0.02 - 0.34 * t * (1 - t); let was = [x, sag(0), z];
      for (let s = 1; s <= 4; s++) { const t = s / 4, p = [x + (ex - x) * t, sag(t), z + (ez - z) * t]; k.bar(0.011, '#e6d3ab', was, p, { seg: 4 }); if (s < 4) k.put(new THREE.ConeGeometry(0.075, 0.17, 3).scale(1, 1, 0.12), (s + j) % 2 ? RED : '#ffc53d', p[0], p[1] - 0.09, p[2], { rx: Math.PI, ry: ang + Math.PI / 2, bottom: 1 }); was = p; }
    }
  }
  const s = sign(k, sx, sz, 1.5, 0.84, 0.86, true);
  const main = k.solid, flowers = (k.solid = []);
  for (let i = 0; i < 9; i++) { const x = sx - 0.62 + i * 0.155, z = sz + 0.02 + (k.r() - 0.5) * 0.2, h = 0.16 + k.r() * 0.12; k.bar(0.01, '#4f7f38', [x, 0, z], [x, h, z], { seg: 4 }).put(new THREE.IcosahedronGeometry(0.05, 0), ['#e2506a', '#ffc53d', '#f4efe4', '#7d5fc0'][i % 4], x, h + 0.02, z); }
  k.solid = main; k.box(1.5, 0.09, 0.34, '#6d4a2c', sx, -0.02, sz + 0.02);
  return { solid: main, lamps: k.lamps, flowers, sign: s };
}

const inside = (p, r, q) => p[0] + r > q[0] && p[0] - r < q[2] && p[1] + r > q[1] && p[1] - r < q[3];

/** Fence, sign, materials, machines and scaffolding of a site. */
export function siteParts(b, m, quality) {
  const k = new Kit(`${b.id}/site`), [bx0, bz0, bx1, bz1] = bounds(b), x0 = bx0 - FENCE, z0 = bz0 - FENCE, x1 = bx1 + FENCE, z1 = bz1 + FENCE, down = m.state === 'demolition', leave = m.mode === 'leave', p = m.progress || 0, [sx, sz] = signPlace(b, m);
  if (!leave) fence(k, x0, z0, x1, z1, sx);
  const s = sign(k, sx, leave ? sz : sz + 0.08, 1.5, 0.84, leave ? 0.7 : 1.12, false);
  for (const q of leave ? [] : [[x0, z1], [x1, z1], [x0, z0], [x1, z0]]) { k.cyl(0.045, 0.045, 0.03, IRON, q[0], 1.3, q[1]); k.put(new THREE.SphereGeometry(0.075, 10, 8), '#ffffff', q[0], 1.41, q[1], { to: k.lamps, j: 0 }); }
  if (leave) return { ...k, sign: s };
  // free ground inside of the fence: not under the house, not on its porches
  const taken = [[-b.w / 2 - 0.1, -b.d / 2 - 0.1, b.w / 2 + 0.1, b.d / 2 + 0.1]];
  if (p > 0.02 || down) for (const q of b.supports || []) if (!q.level && q.kind !== 'arch') taken.push([q.x - q.hw - 0.05, q.z - q.hd - 0.05, q.x + q.hw + 0.05, q.z + q.hd + 0.05]);
  const early = down ? p > 0.9 : p < 0.08;                       // the ground under the house is free before the slab and after it is gone
  if (early) taken.shift();
  const place = (r) => { for (let i = 0; i < 90; i++) { const q = [k.r.range(x0 + r + 0.12, x1 - r - 0.12), k.r.range(z0 + r + 0.12, z1 - r - 0.12)]; if (!taken.some((t) => inside(q, r, t))) { taken.push([q[0] - r, q[1] - r, q[0] + r, q[1] + r]); return q; } } return null; };
  const left = down ? 0.15 + 0.85 * Math.sin(Math.PI * Math.min(1, p)) : 1 - p, with_ = (r, fn) => { const q = place(r); if (q) fn(q[0], q[1], k.r.range(0, 6.28)); };
  if (down) { for (const r of [0.75, 0.6, 0.5, 0.4]) with_(r, (x, z) => rubble(k, x, z, r, left)); with_(0.5, (x, z, a) => barrow(k, x, z, a)); } else {
    with_(0.62, (x, z, a) => mixer(k, x, z, a)); for (let i = 0; i < 3; i++) with_(0.48, (x, z, a) => bricks(k, x, z, Math.round(a / 1.57) * 1.57, Math.ceil(left * 6)));
    with_(0.6, (x, z) => heap(k, x, z, 0.55 * (0.45 + 0.55 * left), SAND)); with_(0.45, (x, z, a) => barrow(k, x, z, a)); with_(0.3, (x, z) => { for (let i = 0; i < 3; i++) k.box(0.42, 0.13, 0.26, '#cfc8ba', x + (k.r() - 0.5) * 0.08, i * 0.125, z, { ry: k.r() * 0.4 }); });
    with_(0.25, (x, z) => bucket(k, x, z, STEEL));
  }
  boards(k, b, x0, z0, x1, z1, left, taken);
  const H = down ? 1 - p : p; if (H > 0.2 && H < 0.985) scaffold(k, b, down ? Math.max(0, (H - 0.25) / 0.5) : (p - 0.2) / 0.5, quality);
  return { ...k, sign: s };
}

function fence(k, x0, z0, x1, z1, gate) {
  const P = [[x0, z1], [x1, z1], [x1, z0], [x0, z0]];
  for (let i = 0; i < 4; i++) {
    const a = P[i], q = P[(i + 1) % 4], L = Math.hypot(q[0] - a[0], q[1] - a[1]), n = Math.round(L / 2.1), ang = -Math.atan2(q[1] - a[1], q[0] - a[0]), ux = (q[0] - a[0]) / L, uz = (q[1] - a[1]) / L;
    for (let j = 0; j < n; j++) {
      const w = L / n, cx = a[0] + ux * w * (j + 0.5), cz = a[1] + uz * w * (j + 0.5); k.box(0.1, 1.3, 0.1, OAK_D, a[0] + ux * w * j, 0, a[1] + uz * w * j, { ry: ang });
      if (i === 0 && Math.abs(cx - gate) < w / 2) { /* the sign closes this gap together with a low rail */ }
      for (const y of [0.16, 0.5]) k.box(w, 0.2, 0.03, PLANK, cx, y, cz, { ry: ang, rz: (k.r() - 0.5) * 0.012, j: 0.12 });
      const m = Math.max(4, Math.round(w / 0.36)), s = w / m; for (let t = 0; t < m; t++) k.box(s, 0.19, 0.036, t % 2 ? WHITE : RED, a[0] + ux * (w * j + s * (t + 0.5)), 0.9, a[1] + uz * (w * j + s * (t + 0.5)), { ry: ang, j: 0.02, bottom: 1 });
    }
  }
}
function bricks(k, x, z, a, rows) {
  const c = Math.cos(a), s = Math.sin(a); k.box(0.86, 0.09, 0.62, OAK, x, 0, z, { ry: a });
  for (let y = 0; y < rows; y++) for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) { if (y === rows - 1 && k.r() < 0.3) continue; const lx = -0.3 + i * 0.2, lz = -0.145 + j * 0.29; k.box(0.19, 0.085, 0.275, BRICK, x + lx * c + lz * s, 0.09 + y * 0.09, z - lx * s + lz * c, { ry: a + (k.r() - 0.5) * 0.05, j: 0.16 }); }
}
function heap(k, x, z, r, color) {
  const g = new THREE.SphereGeometry(r, 18, 7, 0, Math.PI * 2, 0, Math.PI / 2), a = g.attributes.position; for (let i = 0; i < a.count; i++) { const X = a.getX(i), Z = a.getZ(i), d = Math.min(1, Math.hypot(X, Z) / r), n = 1 + 0.1 * Math.sin(X * 9 + Z * 7); a.setXYZ(i, X * n, Math.max(-0.02, r * 0.78 * (1 - d) ** 0.9 + 0.02 * Math.sin(X * 21)), Z * n); }
  g.computeVertexNormals(); k.put(g, color, x, 0, z, { bottom: 0.82 }); k.bar(0.018, OAK, [x + r * 0.3, 0.12, z], [x + r * 0.55, 1.1, z + 0.12]).box(0.2, 0.26, 0.02, STEEL, x + r * 0.27, 0.06, z - 0.01, { rz: -0.2 });
}
function rubble(k, x, z, r, h) {
  for (let i = 0; i < 34; i++) { const a = k.r() * 6.28, d = Math.sqrt(k.r()) * r * 0.82, s = k.r.range(0.08, 0.24); k.box(s * 1.5, s, s, k.r.pick([BRICK, BRICK, '#cfc4b0', '#9b938a', OAK]), x + Math.cos(a) * d, Math.max(0, (1 - d / r) * 0.62 * h * k.r()), z + Math.sin(a) * d, { rx: k.r() * 0.9, ry: k.r() * 6.28, rz: k.r() * 0.9, j: 0.14 }); }
  for (let i = 0; i < 3; i++) { const a = k.r() * 6.28; k.bar(0.045, OAK_D, [x - Math.cos(a) * r * 0.7, 0.08, z - Math.sin(a) * r * 0.7], [x + Math.cos(a) * r * 0.6, 0.5 * h + 0.15, z + Math.sin(a) * r * 0.6], { seg: 4 }); }
}
function bucket(k, x, z, color, fill) { k.cyl(0.1, 0.135, 0.24, color, x, 0, z, { seg: 14 }); k.cyl(0.118, 0.118, 0.012, fill || '#b9b2a4', x, 0.215, z, { seg: 14, bottom: 1 }); for (let i = 0; i < 6; i++) { const a = Math.PI * i / 6, q = Math.PI * (i + 1) / 6; k.bar(0.007, IRON, [x + Math.cos(a) * 0.13, 0.23 + Math.sin(a) * 0.13, z], [x + Math.cos(q) * 0.13, 0.23 + Math.sin(q) * 0.13, z], { seg: 4 }); } }
function barrow(k, x, z, a) {
  const c = Math.cos(a), s = Math.sin(a), w = (lx, y, lz) => [x + lx * c + lz * s, y, z - lx * s + lz * c], at = (g, col, lx, y, lz, o = {}) => k.put(g, col, ...w(lx, y, lz), { ...o, ry: a });
  at(new THREE.CylinderGeometry(0.3, 0.17, 0.24, 4, 1).rotateY(Math.PI / 4).scale(0.95, 1, 1.35), '#3f8f5a', 0, 0.45, 0); at(new THREE.TorusGeometry(0.13, 0.045, 8, 16).rotateY(Math.PI / 2), '#2b2b2e', 0, 0.175, 0.44);
  for (const q of [-1, 1]) { k.bar(0.018, STEEL, w(q * 0.07, 0.18, 0.46), w(q * 0.2, 0.36, -0.2)); k.bar(0.018, STEEL, w(q * 0.2, 0.36, -0.2), w(q * 0.24, 0.55, -0.68)); k.bar(0.016, STEEL, w(q * 0.18, 0.34, -0.15), w(q * 0.2, 0, -0.24)); }
}
function mixer(k, x, z, a) {
  const c = Math.cos(a), s = Math.sin(a), w = (lx, y, lz) => [x + lx * c + lz * s, y, z - lx * s + lz * c], Y = '#f0a92c';
  for (const q of [-1, 1]) { k.bar(0.028, IRON, w(q * 0.36, 0, -0.34), w(q * 0.3, 0.74, 0)); k.bar(0.028, IRON, w(q * 0.36, 0, 0.34), w(q * 0.3, 0.74, 0)); k.put(new THREE.CylinderGeometry(0.15, 0.15, 0.06, 14).rotateZ(Math.PI / 2), '#2b2b2e', ...w(q * 0.42, 0.15, -0.34), { ry: a }); }
  const g = new THREE.LatheGeometry([[0, -0.36], [0.2, -0.34], [0.33, -0.1], [0.33, 0.08], [0.18, 0.36], [0.155, 0.36], [0.28, 0.06]].map((q) => new THREE.Vector2(...q)), 18); g.rotateX(0.62); k.put(g, Y, ...w(0, 0.86, 0), { ry: a }); k.put(new THREE.TorusGeometry(0.335, 0.022, 6, 22).rotateX(Math.PI / 2 + 0.62), IRON, ...w(0, 0.86, 0), { ry: a }); k.put(new THREE.BoxGeometry(0.2, 0.26, 0.3), '#c9372a', ...w(0.44, 0.66, 0), { ry: a });
}
/** Long planks lie along the side of the site. */
function boards(k, b, x0, z0, x1, z1, left, taken) {
  const L = Math.min(3, b.d * 0.5), x = x0 + 0.3; let z = null; for (let t = z0 + L / 2 + 0.3; t < z1 - L / 2 - 0.3; t += 0.4) if (!taken.some((q) => x + 0.24 > q[0] && x - 0.24 < q[2] && t + L / 2 > q[1] && t - L / 2 < q[3])) { z = t; break; }
  if (z == null) return; for (const s of [-1, 1]) k.box(0.42, 0.07, 0.08, OAK_D, x, 0, z + s * L * 0.32); const n = Math.max(1, Math.round(left * 5)); for (let y = 0; y < n; y++) for (let i = 0; i < 3; i++) k.box(0.125, 0.035, L * (0.94 + k.r() * 0.08), PLANK, x - 0.14 + i * 0.14, 0.07 + y * 0.04, z + (k.r() - 0.5) * 0.08, { j: 0.13 });
}

/** Straight walls of the ground floor without doors, longest first: [ax, az, bx, bz, nx, nz]. */
function walls(b) {
  const O = b.levels?.[0]?.outline || [[-b.w / 2, -b.d / 2], [b.w / 2, -b.d / 2], [b.w / 2, b.d / 2], [-b.w / 2, b.d / 2]], out = [];
  for (let i = 0; i < O.length; i++) {
    const a = O[i], q = O[(i + 1) % O.length], L = Math.hypot(q[0] - a[0], q[1] - a[1]); if (L < 2.4) continue; let nx = (q[1] - a[1]) / L, nz = -(q[0] - a[0]) / L; const mx = (a[0] + q[0]) / 2, mz = (a[1] + q[1]) / 2;
    let hit = 0; for (let e = 0; e < O.length; e++) { const [ax, az] = O[e], [cx, cz] = O[(e + 1) % O.length], px = mx + nx * 0.05, pz = mz + nz * 0.05; if ((az > pz) !== (cz > pz) && px < ((cx - ax) * (pz - az)) / (cz - az) + ax) hit ^= 1; } if (hit) { nx = -nx; nz = -nz; }
    const busy = (b.doors || []).some((d) => !d.level && Math.abs((d.x - mx) * nx + (d.z - mz) * nz) < 0.5 && Math.abs((d.x - mx) * -nz + (d.z - mz) * nx) < L / 2 + 0.3) || (b.supports || []).some((s) => !s.level && Math.abs((s.x - mx) * -nz + (s.z - mz) * nx) < L / 2 + s.hw * 0.5 && (s.x - mx) * nx + (s.z - mz) * nz > 0.2);
    if (!busy) out.push([a[0], a[1], q[0], q[1], nx, nz, L]);
  }
  return out.sort((p, q) => q[6] - p[6]);
}
/** Tube scaffolding on two facades, as high as the work has come. */
function scaffold(k, b, up, quality) {
  const last = b.levels?.[b.levels.length - 1], top = last ? last.y + (last.h || 3) : 3, H = Math.max(1.9, Math.min(1, up) * top), N = Math.max(1, Math.ceil((H - 0.4) / 1.9));
  for (const [ax, az, bx, bz, nx, nz, L] of walls(b).slice(0, quality === 'low' ? 1 : 2)) {
    const n = Math.max(1, Math.round((L - 0.4) / 1.9)), ux = (bx - ax) / L, uz = (bz - az) / L, ang = -Math.atan2(uz, ux), P = (t, o) => [ax + ux * (0.2 + (L - 0.4) * t) + nx * o, az + uz * (0.2 + (L - 0.4) * t) + nz * o], I = 0.2, O = 0.68, h = N * 1.9 + 0.95;
    for (let i = 0; i <= n; i++) for (const o of [I, O]) { const [x, z] = P(i / n, o); k.bar(0.026, STEEL, [x, 0, z], [x, o === O ? h : h - 0.9, z]); k.box(0.15, 0.03, 0.15, OAK_D, x, 0, z, { ry: ang }); }
    for (let y = 1; y <= N; y++) {
      const Y = y * 1.9, [cx, cz] = P(0.5, (I + O) / 2); for (const o of [-0.125, 0.125]) k.box(L - 0.3, 0.04, 0.235, PLANK, cx + nx * o, Y, cz + nz * o, { ry: ang, j: 0.13 });
      for (const [o, dy] of [[I, -0.03], [O, -0.03], [O, 0.5], [O, 0.93]]) k.bar(0.021, STEEL, [P(0, o)[0], Y + dy, P(0, o)[1]], [P(1, o)[0], Y + dy, P(1, o)[1]]); k.box(L - 0.3, 0.13, 0.025, '#e8b53a', P(0.5, O)[0], Y + 0.04, P(0.5, O)[1], { ry: ang });
      for (let i = 0; i <= n; i++) k.bar(0.019, STEEL, [P(i / n, I)[0], Y - 0.06, P(i / n, I)[1]], [P(i / n, O)[0], Y - 0.06, P(i / n, O)[1]]);
      const q = (y % n) / n; k.bar(0.019, RED, [P(q, O)[0], Y - 1.85, P(q, O)[1]], [P(q + 1 / n, O)[0], Y - 0.05, P(q + 1 / n, O)[1]]);
      const l = P(y % 2 ? 0.12 : 0.88, O - 0.16); for (const s of [-1, 1]) k.bar(0.018, OAK, [l[0] + ux * s * 0.17, Y - 1.9, l[1] + uz * s * 0.17], [l[0] + ux * s * 0.17 - nx * 0.18, Y + 0.45, l[1] + uz * s * 0.17 - nz * 0.18]); for (let r = 0; r < 7; r++) { const t = (r + 0.5) / 8.4, c = [l[0] - nx * 0.18 * t, Y - 1.9 + 2.35 * t, l[1] - nz * 0.18 * t]; k.bar(0.013, OAK, [c[0] - ux * 0.17, c[1], c[2] - uz * 0.17], [c[0] + ux * 0.17, c[1], c[2] + uz * 0.17], { seg: 5 }); }
    }
  }
}

/** Repainting: people live here, so no fence, only a ladder, cans of paint and a warning. */
export function paintParts(b, m) {
  const k = new Kit(`${b.id}/paint`), W = walls(b)[0], [sx, sz] = signPlace(b, m), color = m.style?.wallColor || '#9cc8c4';
  if (W) { const [ax, az, bx, bz, nx, nz, L] = W, ux = (bx - ax) / L, uz = (bz - az) / L, P = (t, o) => [ax + ux * L * t + nx * o, az + uz * L * t + nz * o], top = 3.4;
    for (const s of [-1, 1]) { const q = [ux * s * 0.21, uz * s * 0.21], a = P(0.36, 0.62), c = P(0.36, 0.1); k.bar(0.028, OAK, [a[0] + q[0], 0, a[1] + q[1]], [c[0] + q[0], top, c[1] + q[1]]); }
    for (let i = 1; i < 11; i++) { const t = i / 11, c = P(0.36, 0.62 - 0.52 * t); k.bar(0.016, OAK, [c[0] - ux * 0.2, top * t, c[1] - uz * 0.2], [c[0] + ux * 0.2, top * t, c[1] + uz * 0.2], { seg: 5 }); }
    [[0.5, 0.3, color], [0.55, 0.42, color], [0.6, 0.26, '#f4efe4']].forEach(([t, o, c]) => { const [x, z] = P(t, o); bucket(k, x, z, STEEL, c); }); const [rx, rz] = P(0.5, 0.34); k.box(1.9, 0.012, 0.75, '#e6dcc6', rx, 0, rz, { ry: -Math.atan2(uz, ux), bottom: 1 }); }
  return { ...k, sign: sign(k, sx, sz, 1.2, 0.68, 0.45, false) };
}
