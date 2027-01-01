/**
 * Tall landmarks on the horizon: beyond the pieces that are loaded, towers, domes and the Ferris wheel stand as a coarse version of themselves.
 * All of them are one mesh with the material of the landmarks (one draw call, same windows and evening lights, fog); a tower leaves it while its real model is there.
 *   const f = new FarMarks(landmarks, rows, load); await f.build(alive)     rows: `far` of the city index [x, z, rotY, w, d, h, y, wall, roof, id]
 */
import * as THREE from 'three';
import { Kit } from './kit.js';

const MOST = 800, TALL = 20, TAU = Math.PI * 2;
/** What moves is not part of the building itself and is drawn here as standing still. Own coordinates of the landmark. */
const EXTRA = {
  wheel: (k) => {
    const N = 24, R = 13.2, Y = 16.7, p = (i, r, z = 0) => [z, Y + Math.cos(i / N * TAU) * r, -Math.sin(i / N * TAU) * r], W = '#f1f3f3', M = { s: 'metal', glow: [0.6, 0.6] }, C = ['#d8453b', '#3b78c9', '#f0b93a', '#3d9a5b'];
    for (let i = 0; i < N; i++) { k.bar(p(i, R), p(i + 1, R), 0.42, W, M); if (i % 2 === 0) k.bar(p(i, 0.6), p(i, R), 0.14, W, M); const q = p(i, R); k.box(0, q[2], 1.2, 1.2, q[1] - 2.3, q[1] - 0.7, C[i % 4], {}); }
  },
};

/** The best `most` triangles of a shape: whole connected parts, large and high ones first (domes and spires make the outline). */
export function* pick(k, most, pay = 0.5) {
  const F = k.F.a, I = k.I.a, n = k.I.n, n9 = k.F.n / 9, root = Int32Array.from({ length: n9 }, (_, i) => i), top = (i) => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; }, at = new Map();
  for (let i = 0; i < n9; i++) { const o = i * 9, key = `${Math.round(F[o] * 50)},${Math.round(F[o + 1] * 50)},${Math.round(F[o + 2] * 50)}`, j = at.get(key); if (j === undefined) at.set(key, i); else root[top(i)] = top(j); if (i % 1500 === 0) yield; }
  for (let i = 0; i < n; i += 3) { root[top(I[i])] = top(I[i + 1]); root[top(I[i + 2])] = top(I[i + 1]); } yield;
  const parts = new Map(); for (let i = 0; i < n; i += 3) {
    const [a, b, c] = [I[i] * 9, I[i + 1] * 9, I[i + 2] * 9], ux = F[b] - F[a], uy = F[b + 1] - F[a + 1], uz = F[b + 2] - F[a + 2], vx = F[c] - F[a], vy = F[c + 1] - F[a + 1], vz = F[c + 2] - F[a + 2], s = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2, r = top(I[i]);
    let q = parts.get(r); if (!q) parts.set(r, q = { tri: [], area: 0, y: 0 }); q.tri.push(i); q.area += s; q.y = Math.max(q.y, F[a + 1], F[b + 1], F[c + 1]); if (i % 6000 === 0) yield;
  }
  const keep = new Set(); for (const [a, b] of k.must || []) for (let i = a; i < b; i += 3) keep.add(top(I[i])); // drums and domes carry the outline
  for (const [r, q] of parts) if (keep.has(r)) q.area *= 100;
  const H = Math.max(...[...parts.values()].map((q) => q.y)), worth = (q) => q.area / q.tri.length ** pay * (1 + 3 * q.y / H), list = [...parts.values()].sort((p, q) => worth(q) - worth(p)), out = []; let left = most;
  for (const q of list) if (q.tri.length <= left) { left -= q.tri.length; for (const i of q.tri) out.push(I[i], I[i + 1], I[i + 2]); } return out;
}

/** Profile without the points that stand out less than e from the line between their neighbours. */
function thin(prof, e, a = 0, b = prof.length - 1, out = [prof[0]]) {
  const [x0, y0] = prof[a], dx = prof[b][0] - x0, dy = prof[b][1] - y0, l = Math.hypot(dx, dy) || 1; let far = e, at = -1;
  for (let i = a + 1; i < b; i++) { const d = Math.abs((prof[i][0] - x0) * dy - (prof[i][1] - y0) * dx) / l; if (d > far) { far = d; at = i; } }
  if (at < 0) out.push(prof[b]); else { thin(prof, e, a, at, out); thin(prof, e, at, b, out); } return out;
}
/** Kit of the coarse shapes: the number of sides follows the radius, mouldings are smoothed away. k.far = helpers leave out what nobody sees from there. */
export class FarKit extends Kit {
  constructor(id) { super(id, 0.99); this.far = true; this.must = []; }
  _n(n) { return Math.min(n, this.sides || 4); }
  _r(r, fn) { this.sides = r > 3 ? 12 : r > 1.6 ? 8 : r > 0.9 ? 6 : r > 0.6 ? 5 : r > 0.25 ? 4 : 3; const a = this.I.n; fn(); this.sides = 0; if (r > 0.9) this.must.push([a, this.I.n]); return this; }
  /** What fn draws belongs to the outline and stays. */
  hold(fn) { const a = this.I.n; fn(); this.must.push([a, this.I.n]); }
  /** Takes out the triangles smaller than a pixel from there. */
  clean() {
    const F = this.F.a, I = this.I.a, was = this.must; let n = 0; this.must = [];
    for (let i = 0; i < this.I.n; i += 3) {
      const p = I[i] * 9, q = I[i + 1] * 9, r = I[i + 2] * 9, ux = F[q] - F[p], uy = F[q + 1] - F[p + 1], uz = F[q + 2] - F[p + 2], vx = F[r] - F[p], vy = F[r + 1] - F[p + 1], vz = F[r + 2] - F[p + 2];
      if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) < 0.1) continue; if (was.some((w) => i >= w[0] && i < w[1])) this.must.push([n, n + 3]); I[n++] = I[i]; I[n++] = I[i + 1]; I[n++] = I[i + 2];
    } this.I.n = n;
  }
  box(x, z, w, d, y0, y1, col, o = {}) { return super.box(x, z, w, d, y0, y1, col, y0 > 3 && Math.min(w, d) < 1.6 ? { ...o, top: false } : o); } // nobody stands above it
  flat(poly, y, col, o = {}) { return o.down && Math.max(...poly.map((p) => p[0])) - Math.min(...poly.map((p) => p[0])) < 28 ? this : super.flat(poly, y, col, o); }
  lathe(x, z, prof, n, col, o = {}) {
    const R = Math.max(...prof.map((p) => p[0])), a = prof[0], b = prof[prof.length - 1]; if (b[1] - a[1] < 1 && Math.min(a[0], b[0]) > R * 0.7) return this.cyl(x, z, R, R, a[1], b[1], n, col, { ...o, glow: [o.glow || 0, o.glow || 0], top: false }); // a moulding
    return o.cols ? super.lathe(x, z, prof, n, col, o) : this._r(R, () => super.lathe(x, z, thin(prof, Math.max(0.12, R * 0.08)), n, col, o));
  }
  cyl(x, z, r0, r1, y0, y1, n, col, o = {}) { return this._r(Math.max(r0, r1), () => super.cyl(x, z, r0, r1, y0, y1, n, col, o)); }
  loft(rings, n, col, o = {}) { const R = Math.max(...rings.map((r) => Math.max(r[3], r[4]))); const a = rings[0], b = rings[rings.length - 1]; if (R < 0.5 && Math.min(a[3], b[3]) > 0.1) rings = [a, b]; return R < 0.1 ? this : this._r(R, () => super.loft(rings, n, col, o)); }
}
/** Coarse whole of a landmark whose silhouette is heavy: at most `most` triangles, only the vertices that are used. It replaces the real shape beyond the distance of the details. */
export function* coarse(mod, P, most) {
  const mk = () => new FarKit(P.shell.id), k = mk(); yield* mod.build({ ...P, shell: k, core: mk(), fine: mk() }); k.clean(); const all = k.tris; const I = yield* pick(k, most, 1), F = new Float32Array(I.length * 9), B = new Uint8Array(I.length * 8), map = new Map(); let v = 0;
  const ix = new Uint32Array(I.length); for (let i = 0; i < I.length; i++) { let j = map.get(I[i]); if (j === undefined) { map.set(I[i], j = v++); F.set(k.F.a.subarray(I[i] * 9, I[i] * 9 + 9), j * 9); B.set(k.B.a.subarray(I[i] * 8, I[i] * 8 + 8), j * 8); } ix[i] = j; }
  yield; k.v = v; k.F.a = F; k.F.n = v * 9; k.B.a = B; k.B.n = v * 8; k.I.a = ix; k.I.n = ix.length; k.all = all; return k;
}

export class FarMarks {
  constructor(own, rows, load) { this.own = own; this.load = load; this.items = []; this.rows = rows.filter((r) => (r[5] >= TALL || /^shed_/.test(r[9])) && load[r[9].replace(/^lm_/, '')]); }
  async build(run) {
    const pos = [], bytes = [], idx = []; let V = 0;
    for (const r of this.rows) {
      const name = r[9].replace(/^lm_/, ''), mod = await this.load[name](), slot = this.own.free.pop(); if (slot === undefined) break; const self = this, keep = [pos.length, bytes.length, idx.length, V]; let got;
      try { got = await run((function* () {
        const mk = () => new Kit(slot, 0.1), k = mk(), P = { shell: k, core: mk(), fine: mk(), rec: { id: r[9], x: r[0], z: r[1], rotY: r[2], w: r[3], d: r[4], h: r[5], y: r[6] }, ctx: self.own.ctx }; yield* mod.build(P); const e = mk(); EXTRA[name]?.(e);
        const c = Math.cos(r[2]), s = Math.sin(r[2]), from = idx.length;
        for (const [q, I] of [[k, yield* pick(k, MOST - e.I.n / 3)], [e, Array.from(e.I.a.subarray(0, e.I.n))]]) {
          const F = q.F.a, B = q.B.a, map = new Map(); for (const i of I) { let j = map.get(i); if (j === undefined) { map.set(i, j = V++); const f = i * 9, b = i * 8, x = F[f], z = F[f + 2], nx = (B[b] << 24) >> 24, nz = (B[b + 2] << 24) >> 24; pos.push(r[0] + x * c + z * s, (r[6] || 0) + F[f + 1], r[1] - x * s + z * c, F[f + 3], F[f + 4], F[f + 5], F[f + 6], F[f + 7], F[f + 8]); bytes.push(Math.round(nx * c + nz * s) & 255, B[b + 1], Math.round(-nx * s + nz * c) & 255, 0, B[b + 4], B[b + 5], B[b + 6], B[b + 7]); } idx.push(j); } yield;
        }
        return [from, idx.length];
      })()); } catch (e) { console.error('[landmarks] издали', name, e); [pos.length, bytes.length, idx.length, V] = keep; this.own.free.push(slot); continue; }
      if (!got) return;
      this.items.push({ id: r[9], a: got[0], b: got[1], slot, mod });
    }
    const g = new THREE.BufferGeometry(), F = new THREE.InterleavedBuffer(new Float32Array(pos), 9), b = new Uint8Array(bytes), nb = new THREE.InterleavedBuffer(new Int8Array(b.buffer), 8), cb = new THREE.InterleavedBuffer(b, 8); this.idx = V > 65535 ? new Uint32Array(idx) : new Uint16Array(idx);
    g.setAttribute('position', new THREE.InterleavedBufferAttribute(F, 3, 0)); g.setAttribute('aUv', new THREE.InterleavedBufferAttribute(F, 2, 3)); g.setAttribute('aDim', new THREE.InterleavedBufferAttribute(F, 4, 5)); g.setAttribute('normal', new THREE.InterleavedBufferAttribute(nb, 3, 0, true)); g.setAttribute('aCol', new THREE.InterleavedBufferAttribute(cb, 4, 4, true)); g.setIndex(new THREE.BufferAttribute(this.idx.slice(), 1));
    const m = this.mesh = new THREE.Mesh(g, this.own.material); m.name = 'far-landmarks'; m.frustumCulled = false; m.matrixAutoUpdate = false; this.own.group.add(m); for (const it of this.items) this.own._light(it); this.key = null; this.update();
  }
  /** Shown are those whose real model is not there. */
  update() {
    if (!this.mesh) return; const on = this.items.filter((it) => !this.own.items.get(it.id)?.mesh), key = on.map((it) => it.id).join(); if (key === this.key) return; this.key = key;
    const ix = this.mesh.geometry.index; let n = 0; for (const it of on) { ix.array.set(this.idx.subarray(it.a, it.b), n); n += it.b - it.a; } ix.needsUpdate = true; this.mesh.geometry.setDrawRange(0, n); this.mesh.visible = n > 0;
  }
  dispose() { this.mesh?.removeFromParent(); this.mesh?.geometry.dispose(); this.mesh = null; for (const it of this.items) this.own.free.push(it.slot); this.items = []; }
}
