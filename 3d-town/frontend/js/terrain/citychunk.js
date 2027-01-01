/** One 64 m piece of the city ground: adaptive mesh, raised walks, kerbs, paint, rails, granite banks, bridges, bank stones. */
import * as THREE from 'three';
import { clamp, toWorld } from '../lib/shared.js';
import { Fields, RANGE, SHORE_RANGE } from './fields.js';
import { sidewalks, nearLine, WALK_Y, CURB_Y } from './ground.js';
import { Bag, bagGeometry, ball, bankStones, setBall } from './rocks.js';
import { buildBridges, deckY } from './bridges.js';
import { CityData, TILE_M } from './citydata.js';

const N = TILE_M, MARGIN = 6;
export const chunkGrid = (quality) => { const step = quality === 'low' ? 0.5 : 0.25, w = (N + 2 * MARGIN) / step + 1; return { step, w, h: w, margin: MARGIN }; };

function* fillMask(F, data, chans, shore) {
  const n = F.w * F.h, step = 60000;
  for (let c = 0; c < 4; c++) { const [g, r] = chans[c], k = 127.5 / r; for (let s = 0; s < n; s += step) { const e = Math.min(n, s + step); if (shore) for (let i = s; i < e; i++) data[i * 4 + c] = clamp(127.5 + Math.max(g[i], -shore[i]) * k, 0, 255); else for (let i = s; i < e; i++) data[i * 4 + c] = clamp(127.5 + g[i] * k, 0, 255); yield; } }
}

/** Conforming quadtree on the 4 m relief nodes. The vertices on the outer border depend only on values on the border, so neighbours fit without gaps. */
function* groundGrid(F, ox, oz, fine, classOf, walls) {
  const W = N + 1, key = (i, j) => j * W + i, used = new Uint8Array(W * W), leaves = [], H = (i, j) => F.ground(ox + i, oz + j), S = (i, j) => F.at(F.shore, ox + i, oz + j);
  const nearShore = (d, s) => d > -s * 0.75 - 3 && d < s * 0.75 + 0.3;
  // border: one step per 8 m stretch
  const side = [new Uint8Array(8), new Uint8Array(8), new Uint8Array(8), new Uint8Array(8)], at = (e, t) => (e === 0 ? [t, 0] : e === 1 ? [t, N] : e === 2 ? [0, t] : [N, t]);
  for (let e = 0; e < 4; e++) for (let k = 0; k < 8; k++) {
    let st = 8; const h = (t) => H(...at(e, t)); if (Math.abs(h(k * 8 + 4) - (h(k * 8) + h(k * 8 + 8)) / 2) > 0.006) st = 4;
    for (let t = 0; t <= 8; t += 2) if (nearShore(S(...at(e, k * 8 + t)), 5)) st = fine;
    side[e][k] = st; for (let t = 0; t <= 8; t += st) { const [i, j] = at(e, k * 8 + t); used[key(i, j)] = 1; }
  }
  yield;
  const want = (i, j, s) => {
    if (s === 8) { let m = 0; for (let b = 0; b <= 2; b++) for (let a = 0; a <= 2; a++) m = Math.max(m, Math.abs(H(i + a * 4, j + b * 4) - ((H(i, j) * (2 - a) + H(i + 8, j) * a) * (2 - b) + (H(i, j + 8) * (2 - a) + H(i + 8, j + 8) * a) * b) / 4)); if (m > 0.006 || Math.abs(H(i, j) + H(i + 8, j + 8) - H(i + 8, j) - H(i, j + 8)) > 0.03) return 4; }
    if (nearShore(S(i + s / 2, j + s / 2), s)) return fine;
    if (s === 4 && Math.abs(H(i, j) + H(i + 4, j + 4) - H(i + 4, j) - H(i, j + 4)) > 0.12) return 2;
    return s;
  };
  const split = (i, j, s) => {
    let q = want(i, j, s);
    if (j === 0) q = Math.max(q, side[0][i >> 3]); if (j + s === N) q = Math.max(q, side[1][i >> 3]); if (i === 0) q = Math.max(q, side[2][j >> 3]); if (i + s === N) q = Math.max(q, side[3][j >> 3]);
    if (s > q) { const h = s / 2; split(i, j, h); split(i + h, j, h); split(i, j + h, h); split(i + h, j + h, h); return; }
    leaves.push(i, j, s); for (const [a, b] of [[i, j], [i + s, j], [i, j + s], [i + s, j + s]]) used[key(a, b)] = 1;
  };
  for (let j = 0; j < 8; j++) { for (let i = 0; i < 8; i++) split(i * 8, j * 8, 8); yield; }
  const pos = [], parts = [[], [], []], vid = new Int32Array(W * W).fill(-1), V = (i, j) => {
    const k = key(i, j); if (vid[k] >= 0) return vid[k]; let x = ox + i, z = oz + j; vid[k] = pos.length / 3;
    // at a granite bank the mesh follows the wall: vertices close to the waterline move onto it, all others in the water lie deep
    if (walls.length) { const s = F.at(F.shore, x, z); if (s > -3 && s < fine * 0.71 && walls.some((w) => nearLine(w, x, z) < 3)) { if (s > -fine * 0.71) { const e = 0.3, gx = F.at(F.shore, x + e, z) - F.at(F.shore, x - e, z), gz = F.at(F.shore, x, z + e) - F.at(F.shore, x, z - e), l = Math.hypot(gx, gz) || 1; x -= gx / l * s; z -= gz / l * s; pos.push(x, F.ground(x, z), z); } else pos.push(x, -1.9, z); return vid[k]; } }
    pos.push(x, F.height(x, z), z); return vid[k];
  };
  for (let l = 0; l < leaves.length; l += 3) {
    if (l % 90 === 0) yield; const i = leaves[l], j = leaves[l + 1], s = leaves[l + 2], ring = [], idx = parts[classOf(ox + i, oz + j, s)];
    for (let k = 0; k < s; k++) if (used[key(i, j + k)]) ring.push(V(i, j + k));
    for (let k = 0; k < s; k++) if (used[key(i + k, j + s)]) ring.push(V(i + k, j + s));
    for (let k = 0; k < s; k++) if (used[key(i + s, j + s - k)]) ring.push(V(i + s, j + s - k));
    for (let k = 0; k < s; k++) if (used[key(i + s - k, j)]) ring.push(V(i + s - k, j));
    // a twisted cell gets a centre vertex: two triangles would leave the walked surface by a quarter of the twist
    if (ring.length === 4 && !(s === 4 && Math.abs(H(i, j) + H(i + 4, j + 4) - H(i + 4, j) - H(i, j + 4)) > 0.03)) { if ((i + j) / s & 1) idx.push(ring[0], ring[1], ring[2], ring[0], ring[2], ring[3]); else idx.push(ring[1], ring[2], ring[3], ring[1], ring[3], ring[0]); }
    else { const c = pos.length / 3; pos.push(ox + i + s / 2, F.height(ox + i + s / 2, oz + j + s / 2), oz + j + s / 2); for (let k = 0; k < ring.length; k++) idx.push(c, ring[k], ring[(k + 1) % ring.length]); }
  }
  return { pos, parts };
}

/** Flat things lying on the ground or on a bridge deck. */
class Paint {
  constructor(out, F, bridges) { this.o = out; this.F = F; this.b = bridges; }
  y(x, z) { return (CityData.deck(this.b, x, z) ?? this.F.ground(x, z)) + 0.012; }
  quad(p, kind, across = null, lift = 0) {      // p: 4 corners, counter-clockwise from above
    const o = this.o, n = o.kind.length; p.forEach((q, i) => { o.pos.push(q[0], this.y(q[0], q[1]) + lift, q[1]); o.nrm.push(0, 1, 0); o.kind.push(kind); o.s.push(across ? across[i] : 0); }); o.idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
  }
  bar(x, z, tx, tz, l, w, kind = 4) { const a = tx * l / 2, b = tz * l / 2, c = -tz * w / 2, d = tx * w / 2; this.quad([[x - a - c, z - b - d], [x - a + c, z - b + d], [x + a + c, z + b + d], [x + a - c, z + b - d]], kind); }
}

function* markings(P, F, W, inside) {
  const roads = F.roads.filter((r) => r.surface === 'asphalt' && r.width >= 5.4), cross = W.crossings;
  const clear = (x, z, self) => !cross.some((c) => Math.hypot(c.x - x, c.z - z) < c.width / 2 + 1.4) && !roads.some((r) => r.id !== self.id && nearLine(r.pts, x, z) < r.width / 2 + 0.9);
  for (const r of roads) {
    if (r.id === 'ring' && r.width < 4) continue; const main = r.cls === 'avenue' || r.width > 10.5, D = main ? 4 : 2.6, on = main ? 4.1 : 1.25; let s = r.s0 || 0;
    for (let i = 1; i < r.pts.length; i++) {
      const [ax, az] = r.pts[i - 1], dx = r.pts[i][0] - ax, dz = r.pts[i][1] - az, l = Math.hypot(dx, dz); if (l < 1e-6) continue; const tx = dx / l, tz = dz / l;
      for (let k = Math.ceil(s / D); k * D < s + l; k++) {
        const t = k * D - s, x = ax + tx * t, z = az + tz * t; if (!inside(x, z)) continue; if (k % 6 === 0) yield; if (F.at(F.asphalt, x, z) > -r.width * 0.36 || !clear(x, z, r)) continue;
        if (main) { for (const o of [-0.13, 0.13]) P.bar(x - tz * o, z + tx * o, tx, tz, on, 0.1); if (k % 2) for (const o of [-1, 1]) P.bar(x - tz * o * r.width / 4, z + tx * o * r.width / 4, tx, tz, 2.2, 0.11); } else P.bar(x, z, tx, tz, on, 0.11);
      }
      s += l;
    }
  }
  for (const c of cross) {
    if (!inside(c.x, c.z)) continue; yield; const tx = Math.sin(c.rotY), tz = Math.cos(c.rotY), nx = Math.cos(c.rotY), nz = -Math.sin(c.rotY), w = c.length / 2, hw = c.width / 2, n = Math.max(3, Math.floor((w * 2 - 0.5) / 0.85));
    for (let i = 0; i < n; i++) { const o = (i - (n - 1) / 2) * 0.85; P.bar(c.x + tx * o, c.z + tz * o, nx, nz, hw * 2 - 0.3, 0.46); }
    for (const s of [-1, 1]) { const o = -s * w / 2; P.bar(c.x + nx * s * (hw + 0.75) + tx * o, c.z + nz * s * (hw + 0.75) + tz * o, tx, tz, w - 0.35, 0.2); }
  }
  for (const p of W.parkings) { if (!inside(p.x, p.z)) continue; const hw = (p.w || 2.44) / 2, hd = (p.d || 5) / 2; for (const [x0, z0, x1, z1] of [[-hw, -hd, -hw, hd], [hw, -hd, hw, hd], [-hw, hd, hw, hd]]) { const a = toWorld(p, x0, z0), b = toWorld(p, x1, z1), l = Math.hypot(b[0] - a[0], b[1] - a[1]), x = (a[0] + b[0]) / 2, z = (a[1] + b[1]) / 2; if (F.at(F.asphalt, x, z) < -0.1) P.bar(x, z, (b[0] - a[0]) / l, (b[1] - a[1]) / l, l + 0.1, 0.1); } }
}

/** Grooved rails in the street; sleepers and standing rails on ballast. */
function* rails(P, W) {
  let n = 0;
  for (const t of W.tracks) {
    if (n++ % 6 === 0) yield; const tram = t.kind.startsWith('tram'), g = t.kind === 'kids' ? 0.36 : 0.76, off = t.tracks < 2 ? [0] : tram ? [-1.5, 1.5] : [-2.1, 2.1], A = (o) => [t.a[0] + t.na[0] * o, t.a[1] + t.na[1] * o], B = (o) => [t.b[0] + t.nb[0] * o, t.b[1] + t.nb[1] * o];
    for (const c of off) {
      if (tram) { for (const s of [-1, 1]) { const i = c + s * (g - 0.09), o = c + s * (g + 0.07), q = [A(i), A(o), B(o), B(i)], v = [0, 1, 1, 0]; P.quad(s > 0 ? q : [q[1], q[0], q[3], q[2]], 5, s > 0 ? v : [1, 0, 0, 1], 0.004); } continue; }
      const tx = (t.b[0] - t.a[0]) / t.l, tz = (t.b[1] - t.a[1]) / t.l, D = 0.68;
      for (let k = Math.ceil(t.s / D); k * D < t.s + t.l; k++) { const u = (k * D - t.s) / t.l, m = A(c), e = B(c); P.bar(m[0] + (e[0] - m[0]) * u, m[1] + (e[1] - m[1]) * u, -tz, tx, g * 3.3, 0.25, 6); }
      for (const s of [-1, 1]) { const w = 0.04, h = 0.13, a = A(c + s * g - w), b = A(c + s * g + w), d = B(c + s * g + w), e = B(c + s * g - w), o = P.o; P.quad([a, b, d, e], 5, [0.6, 0.9, 0.9, 0.6], h);
        for (const [p, q, k] of [[b, d, 1], [e, a, -1]]) { const b0 = o.kind.length; for (const [v, y] of [[p, h], [p, 0], [q, 0], [q, h]]) { o.pos.push(v[0], P.y(v[0], v[1]) + y, v[1]); o.nrm.push(k * t.na[0], 0.2, k * t.na[1]); o.kind.push(5); o.s.push(0.45); } o.idx.push(b0, b0 + 1, b0 + 2, b0, b0 + 2, b0 + 3); } }
    }
  }
}

/** Beam of granite: section = [[out, y], …] swept along points; `n` = unit vector towards the water per point. */
function sweep(out, pts, sec, kind, s0 = 0) {
  let prev = null, s = s0;
  pts.forEach((p, i) => {
    if (i) s += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z);
    const row = []; for (let k = 0; k + 1 < sec.length; k++) { const [o0, y0] = sec[k], [o1, y1] = sec[k + 1], l = Math.hypot(o1 - o0, y1 - y0) || 1, no = (y0 - y1) / l, ny = (o1 - o0) / l; for (const [o, y] of [[o0, y0], [o1, y1]]) { out.pos.push(p.x + p.nx * o, p.y + y, p.z + p.nz * o); out.nrm.push(p.nx * no, ny, p.nz * no); out.kind.push(kind); out.s.push(s); row.push(out.kind.length - 1); } }
    if (prev) for (let k = 0; k < row.length; k += 2) { const a = prev[k], b = prev[k + 1], c = row[k + 1], d = row[k], q = out.pos, ux = q[b * 3] - q[a * 3], uy = q[b * 3 + 1] - q[a * 3 + 1], uz = q[b * 3 + 2] - q[a * 3 + 2], vx = q[d * 3] - q[a * 3], vy = q[d * 3 + 1] - q[a * 3 + 1], vz = q[d * 3 + 2] - q[a * 3 + 2], m = out.nrm, w = (uy * vz - uz * vy) * m[a * 3] + (uz * vx - ux * vz) * m[a * 3 + 1] + (ux * vy - uy * vx) * m[a * 3 + 2]; if (w > 0) out.idx.push(a, b, c, a, c, d); else out.idx.push(a, c, b, a, d, c); }
    prev = row;
  });
}
function box(out, x, y0, y1, z, hw, hd, ux, uz, kind) {
  const c = [[-hw, -hd], [-hw, hd], [hw, hd], [hw, -hd]].map(([a, b]) => [x + ux * a - uz * b, z + uz * a + ux * b]);
  const face = (p, n) => { const b = out.kind.length; for (const q of p) { out.pos.push(...q); out.nrm.push(...n); out.kind.push(kind); out.s.push(0.8); } out.idx.push(b, b + 1, b + 2, b, b + 2, b + 3); };
  for (let i = 0; i < 4; i++) { const a = c[i], b = c[(i + 1) % 4], nx = -(b[1] - a[1]), nz = b[0] - a[0], l = Math.hypot(nx, nz), s = (nx * (a[0] - x) + nz * (a[1] - z)) > 0 ? 1 : -1, q = [[a[0], y1, a[1]], [a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]]]; face(s > 0 ? q.reverse() : q, [s * nx / l, 0, s * nz / l]); }
  face([[c[0][0], y1, c[0][1]], [c[3][0], y1, c[3][1]], [c[2][0], y1, c[2][1]], [c[1][0], y1, c[1][1]]].reverse(), [0, 1, 0]);
}

/** Granite wall on the waterline with coping, posts and two iron rails. */
function* granite(out, F, W, inside, deck) {
  for (const piece of W.pieces) {
    yield; const P = []; let s = piece.s0;
    const all = piece.pts.map((p, i, a) => { const q = a[Math.max(0, i - 1)], r = a[Math.min(a.length - 1, i + 1)], l = Math.hypot(r[0] - q[0], r[1] - q[1]) || 1; let nx = -(r[1] - q[1]) / l, nz = (r[0] - q[0]) / l; if (F.at(F.shore, p[0] + nx, p[1] + nz) > F.at(F.shore, p[0] - nx, p[1] - nz)) { nx = -nx; nz = -nz; } if (i) s += Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]); return { x: p[0], z: p[1], nx, nz, s, y: 0 }; });
    // cut exactly at the chunk border and at bridge decks; sections every ≤ 2 m so that openings are clean
    let run = []; const flush = () => { if (run.length > 1) P.push(run); run = []; };
    for (let i = 1; i < all.length; i++) { const a = all[i - 1], b = all[i], L = b.s - a.s, n = Math.max(1, Math.ceil(L / 1)); for (let k = 0; k < n; k++) { const at = (t) => { const p = {}; for (const q in a) p[q] = a[q] + (b[q] - a[q]) * t; return p; }, m = at((k + 0.5) / n); if (inside(m.x, m.z) && deck(m.x, m.z) > 0.25) { if (!run.length) run.push(at(k / n)); run.push(at((k + 1) / n)); } else flush(); } } flush();
    for (const r of P) {
      yield; const thin = r.filter((_, i) => i % 3 === 0 || i === r.length - 1);
      sweep(out, thin, [[-0.25, -0.05], [-0.25, 0.24], [0.62, 0.24], [0.62, 0.06], [0.52, 0.06], [0.56, -1.95]], 7, r[0].s);
      sweep(out, thin, [[0.12, 0.99], [0.18, 1.02], [0.24, 0.99]], 5); sweep(out, thin, [[0.16, 0.62], [0.20, 0.62]], 5);
      for (const p of r) { const k = Math.round(p.s / 3); if (Math.abs(p.s - k * 3) <= 0.5 && (p.done = !r.some((o) => o !== p && o.done === true && Math.abs(o.s - p.s) < 1.6))) box(out, p.x + p.nx * 0.18, p.y + 0.24, p.y + 1.08, p.z + p.nz * 0.18, 0.13, 0.13, p.nz, -p.nx, 7); }
    }
  }
}

/** Open-air stairs: every tread is a support of the world data (tag steps_*), so feet and eyes agree. Granite treads between low stepped cheeks. */
function* flight(out, list, y0) {
  let n = 0;
  for (const s of list) {
    const ux = Math.cos(s.rotY || 0), uz = -Math.sin(s.rotY || 0), low = Math.min(s.y - (s.rise || 0.15) - 0.3, y0(s.x, s.z) - 0.2); box(out, s.x, low, s.y, s.z, s.hw, s.hd + 0.02, ux, uz, 7);
    for (const k of [-1, 1]) box(out, s.x + ux * k * (s.hw + 0.2), low - 0.2, s.y + 0.32, s.z + uz * k * (s.hw + 0.2), 0.2, s.hd + 0.02, ux, uz, 7);
    if (++n % 6 === 0) yield;
  }
}

/** Road bridge of the city: deck with kerbs and walks, granite sides with a flat arch, balustrade. */
export function roadBridge(out, b, hi) {
  const HL = b.length / 2, W2 = b.width / 2, rw = Math.min(b.city / 2, W2 - 0.9), base = b.y || 0, at = (x, y, z) => { const p = toWorld(b, x, z); return [p[0], base + y, p[1]]; }, NZ = Math.max(8, Math.round(b.length / 2.4)), dir = [Math.cos(b.rotY), -Math.sin(b.rotY)];
  const xs = [[-W2, 1, WALK_Y], [-rw - 0.2, 1, WALK_Y], [-rw - 0.2, 2, CURB_Y], [-rw - 0.02, 2, CURB_Y], [-rw, 2, -0.06], [-rw, 3, 0], [rw, 3, 0], [rw, 2, -0.06], [rw + 0.02, 2, CURB_Y], [rw + 0.2, 2, CURB_Y], [rw + 0.2, 1, WALK_Y], [W2, 1, WALK_Y]], rows = [];
  for (let k = 0; k <= NZ; k++) {
    const z = -HL + b.length * k / NZ, y = deckY(b, z), sl = -8 * b.rise * z / (b.length * b.length), q = 1 / Math.hypot(1, sl), e = clamp((HL - Math.abs(z)) / 1.2, 0, 1), nx = Math.sin(b.rotY) * -sl * q, nz = Math.cos(b.rotY) * -sl * q;
    rows.push(xs.map(([x, kind, h]) => { const p = at(x, y - 0.05 * (1 - e) + h + (kind === 3 ? 0.004 : 0), z); out.pos.push(...p); out.nrm.push(nx, q, nz); out.kind.push(kind); out.s.push(z + HL); return out.kind.length - 1; }));
  }
  for (let k = 0; k < NZ; k++) for (let i = 0; i + 1 < xs.length; i++) if (xs[i][1] === xs[i + 1][1]) out.idx.push(rows[k][i], rows[k + 1][i], rows[k + 1][i + 1], rows[k][i], rows[k + 1][i + 1], rows[k][i + 1]);
  // sides: one or more flat arches between piers
  const spans = Math.max(1, Math.round(b.length / 26)), sl = (b.length - 2.4) / spans, S = (hi ? 10 : 6) * spans;
  const arch = (z) => { const t = (z + HL - 1.2) / sl, f = t - Math.floor(t); if (t <= 0 || t >= spans) return -2; const d = Math.min(1, Math.abs(f * 2 - 1) / 0.93); return d >= 1 ? -2 : -1.35 + (deckY(b, z) - 0.62 + 1.35) * Math.sqrt(1 - d * d); };
  const face = (q, n, s) => { const o = out.kind.length; q.forEach((p, i) => { out.pos.push(...p); out.nrm.push(...n); out.kind.push(7); out.s.push(s[i]); }); out.idx.push(o, o + 1, o + 2, o, o + 2, o + 3); };
  for (const s of [-1, 1]) for (let k = 0; k < S; k++) {
    const z0 = -HL + b.length * k / S, z1 = -HL + b.length * (k + 1) / S, x = s * (W2 + 0.05), q = [at(x, deckY(b, z0) + 0.1, z0), at(x, arch(z0 + 1e-3), z0), at(x, arch(z1 - 1e-3), z1), at(x, deckY(b, z1) + 0.1, z1)]; face(s < 0 ? q : [q[3], q[2], q[1], q[0]], [dir[0] * s, 0, dir[1] * s], s < 0 ? [z0, z0, z1, z1] : [z1, z1, z0, z0]);
    if (s > 0) { const v = (z) => Math.max(-1.99, arch(z)), u = [at(W2, v(z0 + 1e-3), z0), at(-W2, v(z0 + 1e-3), z0), at(-W2, v(z1 - 1e-3), z1), at(W2, v(z1 - 1e-3), z1)]; if (u[0][1] > base - 1.9 || u[2][1] > base - 1.9) face([u[3], u[2], u[1], u[0]].reverse(), [0, -1, 0], [z0, z0, z1, z1]); }
  }
  // balustrade where the world data has a railing (none in front of house doors), the same length as its collider
  const loc = (x, z) => { const dx = x - b.x, dz = z - b.z, c = Math.cos(b.rotY), q = Math.sin(b.rotY); return [dx * c - dz * q, dx * q + dz * c]; }, sides = b.rails ? b.rails.filter((r) => 'ax' in r).map((r) => { const p = loc(r.ax, r.az), q = loc(r.bx, r.bz); return [p[0] + q[0] < 0 ? -1 : 1, Math.max(-HL, Math.min(p[1], q[1])) + 0.1, Math.min(HL, Math.max(p[1], q[1])) - 0.1]; }) : [[-1, 0.1 - HL, HL - 0.1], [1, 0.1 - HL, HL - 0.1]];
  for (const [s, z0, z1] of sides) {
    const L = z1 - z0; if (L < 0.5) continue;
    const line = Array.from({ length: NZ + 1 }, (_, k) => { const z = z0 + L * k / NZ, p = at(s * (W2 - 0.12), deckY(b, z), z); return { x: p[0], y: p[1], z: p[2], nx: dir[0], nz: dir[1] }; });
    sweep(out, line, [[-0.14, 0.03], [-0.12, 0.2], [0.12, 0.2], [0.14, 0.03]], 7); sweep(out, line, [[-0.15, 0.84], [-0.15, 0.98], [0.15, 0.98], [0.15, 0.84], [-0.15, 0.84]], 7);
    const n = Math.max(1, Math.round(L / (hi ? 0.62 : 1.3))); for (let k = 0; k <= n; k++) { const z = z0 + 0.1 + (L - 0.2) * k / n, y = deckY(b, z), p = at(s * (W2 - 0.12), y, z), big = k % 6 === 0 || k === n, w = big ? 0.17 : 0.07; box(out, p[0], p[1] + 0.1, p[1] + (big ? 1.08 : 0.86), p[2], w, w, dir[0], dir[1], 7); }
  }
}

/**
 * Generator: everything of one chunk except materials. Returns {base, detail, rock, wood, glow, lamps, F}.
 * ask(args) → promise: the numbers come from the second thread (chunkJob there); without it, or when it fails, they are worked out here, step by step. Both ways give the same.
 */
export function* buildChunk(ix, iz, W, maps, layer, quality, pool, disc, squares, ask = null) {
  let d = null; if (ask) { let r; ask([ix, iz, slim(W, ix, iz), layer, quality, disc && { x: disc.x, z: disc.z, r: disc.r }, squares.map((s) => ({ x: s.x, z: s.z, r: s.r, a: s.a }))]).then((v) => { r = v || null; }, () => { r = null; }); yield () => r !== undefined; d = r; }
  if (d) { for (let k = 0; k < 2; k++) maps.tex[k].image.data.set(d.mask[k]); yield; } else d = yield* chunkData(ix, iz, W, layer, quality, pool, disc, squares, [maps.tex[0].image.data, maps.tex[1].image.data]);
  yield* maps.bake(d.map, layer);
  const geo = (p) => {
    if (!p) return null; const G = new THREE.BufferGeometry(), A = (k, a, n, norm) => G.setAttribute(k, new THREE.BufferAttribute(a, n, norm)); A('position', p.pos, 3); A('normal', p.nr, 4, true); A('aKS', p.ks, 2); A('aCh', p.ch, 4);
    G.setIndex(new THREE.BufferAttribute(p.idx, 1)); let s = 0; for (const [k, c] of p.groups) { if (c) G.addGroup(s, c, k); s += c; } return setBall(G, p.ball);
  };
  const F = Object.assign(Object.create(Fields.prototype), d.F, { world: W }); return { F, lamps: d.lamps, base: geo(d.base), detail: geo(d.detail), rock: bagGeometry(d.rock), wood: bagGeometry(d.wood), glow: bagGeometry(d.glow) };
}
/** A record without what others have hung on it (the map keeps its drawn outlines there). */
const plain = (o) => { const q = {}; for (const k in o) { const v = o[k]; if (v === null || typeof v !== 'object' ? typeof v !== 'function' : Array.isArray(v)) q[k] = v; } return q; };
/** The world of a chunk as plain data: no functions, of the buildings only the ground plan, of the relief only the nodes around it. */
export function slim(W, ix, iz) {
  const { reliefAt, ...w } = W, R = W.nodes, m = 48, r = R.r, lim = (v, n) => Math.max(0, Math.min(n - 1, v)), i0 = lim(Math.floor((ix * N - m - r.x0) / r.step), r.nx), i1 = lim(Math.ceil((ix * N + N + m - r.x0) / r.step), r.nx), j0 = lim(Math.floor((iz * N - m - r.z0) / r.step), r.nz), j1 = lim(Math.ceil((iz * N + N + m - r.z0) / r.step), r.nz), n = i1 - i0 + 1, h = new Float32Array(n * (j1 - j0 + 1));
  for (let j = j0; j <= j1; j++) h.set(R.h.subarray(j * r.nx + i0, j * r.nx + i1 + 1), (j - j0) * n);
  for (const k of ['roads', 'plazas', 'zones', 'forbid', 'bridges', 'piers', 'parkings', 'crossings', 'hills', 'tracks', 'steps']) if (w[k]) w[k] = w[k].map(plain); w.water = { ...w.water, bodies: w.water.bodies.map(plain) };
  return { ...w, pieces: w.pieces.map(plain), buildings: W.buildings.map((b) => ({ x: b.x, z: b.z, w: b.w, d: b.d, rotY: b.rotY || 0 })), nodes: { r: { x0: r.x0, z0: r.z0, step: r.step, nx: r.nx, nz: r.nz }, h, i0, j0, n, m: j1 - j0 + 1 } };
}
const kept = {};
/** Runs in the second thread (perf/bake.js, thread()). */
export function* chunkJob(ix, iz, W, layer, quality, disc, squares) {
  const { r, h, i0, j0, n, m } = W.nodes; // the same sums as CityData.reliefAt, only the list of nodes is a cutting
  W.reliefAt = (x, z) => {
    const u = (x - r.x0) / r.step, v = (z - r.z0) / r.step; if (u < 0 || v < 0 || u > r.nx - 1 || v > r.nz - 1) return 0; const i = Math.min(u | 0, r.nx - 2), j = Math.min(v | 0, r.nz - 2), fx = u - i, fz = v - j, a = i - i0, b = j - j0, k = b * n + a; if (a < 0 || b < 0 || a > n - 2 || b > m - 2) throw new Error(`relief outside of the cutting at ${x}, ${z}`);
    return (h[k] * (1 - fx) + h[k + 1] * fx) * (1 - fz) + (h[k + n] * (1 - fx) + h[k + n + 1] * fx) * fz;
  };
  return yield* chunkData(ix, iz, W, layer, quality, kept, disc, squares, null);
}
/** Only arrays and numbers. into = the two mask pictures to write to, or null for new ones. */
export function* chunkData(ix, iz, W, layer, quality, pool, disc, squares, into) {
  const ox = ix * N, oz = iz * N, grid = chunkGrid(quality), F = new Fields(W, quality, { ...grid, x0: ox - MARGIN, z0: oz - MARGIN, pool, box: { x0: ox, z0: oz, sx: N, sz: N } });
  yield* F.steps();
  const inside = (x, z, e = 0) => x >= ox - e && z >= oz - e && x < ox + N + e && z < oz + N + e;
  // under the raised walks the ground is paved as well: far away the walks are not drawn
  for (let i = 0; i < F._n; i++) { if ((i & 32767) === 32767) yield; const w = F.wide[i]; if (w < 2) { const d = Math.max(w + 0.22, -F.asphalt[i], -F.street[i]); if (d < F.slab[i]) F.slab[i] = d; } }
  const rounds = [disc, ...squares.map((q) => ({ x: q.x, z: q.z, r: Math.abs(q.r) }))].filter((c) => c && c.r && c.x + c.r > ox - 2 && c.x - c.r < ox + N + 2 && c.z + c.r > oz - 2 && c.z - c.r < oz + N + 2);
  const classOf = (x, z, s) => {
    const n = Math.max(1, s >> 1), d = s / n, reach = 0.95 + d * 0.71; let k = 0;
    for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) { const u = x + (a + 0.5) * d, v = z + (b + 0.5) * d; if (rounds.length && F.at(F.cobble, u, v) < reach) for (const c of rounds) if (Math.hypot(u - c.x, v - c.z) < c.r + reach) return 2; if (!k && Math.min(F.at(F.asphalt, u, v), F.at(F.cobble, u, v), F.at(F.slab, u, v), F.at(F.gravel, u, v)) < reach) k = 1; }
    return k;
  };
  const g = yield* groundGrid(F, ox, oz, quality === 'high' ? 1 : 2, classOf, W.granite), base = { pos: g.pos, nrm: [], kind: [], s: [], parts: g.parts }, n3 = [0, 1, 0];
  if (W.steps?.length) for (let i = 0; i < g.pos.length; i += 3) for (const s of W.steps) { // the slope lies a little lower under open-air stairs
    const c = Math.cos(s.rotY || 0), n = Math.sin(s.rotY || 0), dx = g.pos[i] - s.x, dz = g.pos[i + 2] - s.z; if (Math.abs(dx * c - dz * n) < s.hw - 0.2 && Math.abs(dx * n + dz * c) < s.hd + 0.3) { g.pos[i + 1] -= 0.25; break; }
  }
  for (let i = 0; i < g.pos.length; i += 3) { if (i % 600 === 0) yield; F.normal(g.pos[i], g.pos[i + 2], n3); base.nrm.push(n3[0], n3[1], n3[2]); base.kind.push(0); base.s.push(0); }

  const out = { pos: [], nrm: [], kind: [], s: [], idx: [] }, own = W.bridges.filter((b) => inside(b.x, b.z)), decks = W.bridges.map((b) => [b.x, b.z, Math.cos(b.rotY), Math.sin(b.rotY), b.width / 2 + 0.6, b.length / 2 - 0.5]);
  const deck = (x, z) => { let d = 9; for (const [bx, bz, c, s, w, l] of decks) { const dx = x - bx, dz = z - bz; d = Math.min(d, Math.max(Math.abs(dx * c - dz * s) - w, Math.abs(dx * s + dz * c) - l)); } return d; };
  const drops = W.crossings.map((c) => ({ x: c.x, z: c.z, tx: Math.sin(c.rotY), tz: Math.cos(c.rotY), nx: Math.cos(c.rotY), nz: -Math.sin(c.rotY), w: c.length / 2, hw: c.width / 2 })), drop = (x, z) => { let k = 1; for (const c of drops) { const dx = x - c.x, dz = z - c.z; if (Math.abs(dx * c.tx + dz * c.tz) < c.w + 3) k = Math.min(k, clamp((Math.abs(dx * c.nx + dz * c.nz) - c.hw + 0.1) / 0.9, 0, 1)); } return k; };
  yield* sidewalks(F, out, drop, deck, { x0: ox, z0: oz, sx: N, sz: N }, 1.28);
  const P = new Paint(out, F, W.bridges); yield* markings(P, F, W, inside); yield* rails(P, W); yield* granite(out, F, W, inside, (x, z) => deck(x, z));
  for (const b of own) if (b.city && b.material === 'stone') { roadBridge(out, b, quality !== 'low'); yield; }
  if (W.steps?.length) yield* flight(out, W.steps, (x, z) => F.height(x, z));
  // the old wooden and small stone bridges, piers and natural bank stones keep their own models
  const rock = new Bag(), wood = new Bag(), glow = new Bag(), small = { ...W, bridges: own.filter((b) => !(b.city && b.material === 'stone')), piers: W.piers.filter((p) => inside(p.x, p.z)) };
  const lamps = yield* buildBridges(small, F, () => rock, wood, glow, out, quality);
  const blocked = (x, z) => { for (const b of W.granite) if (nearLine(b, x, z) < 1.4) return 2; for (const b of [...W.bridges, ...W.piers]) { const c = Math.cos(b.rotY), s = Math.sin(b.rotY), u = Math.abs((x - b.x) * c - (z - b.z) * s), v = Math.abs((x - b.x) * s + (z - b.z) * c); if (u < b.width / 2 + 0.35 && v < b.length / 2 + 0.5) return b.material === 'stone' ? 2 : 1; } return 0; };
  yield* bankStones(F, () => rock, blocked, quality, `banks${ix}:${iz}`);

  // masks → texture layer
  const bank = pool.bank?.length === F._n ? pool.bank : (pool.bank = new Float32Array(F._n)); for (let j = 0, k = 0; j < F.h; j++) { if (j % 30 === 0) yield; for (let i = 0; i < F.w; i++, k++) bank[k] = F.shore[k] < 3 ? F.coarse(F.built, F.x0 + i * F.step, F.z0 + j * F.step) * 2 - 1 : -1; }
  const mask = into || [new Uint8Array(F._n * 4), new Uint8Array(F._n * 4)]; yield* fillMask(F, mask[0], [[F.asphalt, RANGE], [F.cobble, RANGE], [F.slab, RANGE], [F.gravel, RANGE]], F.shore);
  yield* fillMask(F, mask[1], [[F.dirt, RANGE], [F.build, RANGE], [F.shore, SHORE_RANGE], [bank, 1]], null);

  const geo = (o, idx, groups) => {
    if (!idx.length) return null; const n = o.kind.length, ks = new Float32Array(n * 2), ch = new Int16Array(n * 4), nr = new Int8Array(n * 4);
    for (let i = 0; i < n; i++) { ks[i * 2] = o.kind[i]; ks[i * 2 + 1] = o.s[i]; ch[i * 4] = ox; ch[i * 4 + 1] = oz; ch[i * 4 + 2] = layer; for (let k = 0; k < 3; k++) nr[i * 4 + k] = Math.round(clamp(o.nrm[i * 3 + k], -1, 1) * 127); }
    const pos = new Float32Array(o.pos); return { pos, nr, ks, ch, idx: n > 65535 ? new Uint32Array(idx) : new Uint16Array(idx), groups, ball: ball(pos) };
  };
  yield; const res = { lamps, mask, map: { x0: F.x0, z0: F.z0, step: F.step, sx: F.sx, sz: F.sz, zoneTex: F.zoneTex }, base: geo(base, [].concat(...base.parts), base.parts.map((p, i) => [i, p.length])) }; yield; res.detail = geo(out, out.idx, [[3, out.idx.length]]); yield;
  res.rock = yield* rock.data(); res.wood = yield* wood.data(); res.glow = yield* glow.data();
  F.shrink(); const { x0, z0, step, w, h, sx, sz, cw, ch, cs, shore, built, beach } = F; res.F = { x0, z0, step, w, h, sx, sz, cw, ch, cs, shore, built, beach }; return res;
}
