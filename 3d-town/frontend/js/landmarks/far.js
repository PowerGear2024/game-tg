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
function* pick(k, most) {
  const F = k.F.a, I = k.I.a, n = k.I.n, n9 = k.F.n / 9, root = Int32Array.from({ length: n9 }, (_, i) => i), top = (i) => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; }, at = new Map();
  for (let i = 0; i < n9; i++) { const o = i * 9, key = `${Math.round(F[o] * 50)},${Math.round(F[o + 1] * 50)},${Math.round(F[o + 2] * 50)}`, j = at.get(key); if (j === undefined) at.set(key, i); else root[top(i)] = top(j); if (i % 1500 === 0) yield; }
  for (let i = 0; i < n; i += 3) { root[top(I[i])] = top(I[i + 1]); root[top(I[i + 2])] = top(I[i + 1]); } yield;
  const parts = new Map(); for (let i = 0; i < n; i += 3) {
    const [a, b, c] = [I[i] * 9, I[i + 1] * 9, I[i + 2] * 9], ux = F[b] - F[a], uy = F[b + 1] - F[a + 1], uz = F[b + 2] - F[a + 2], vx = F[c] - F[a], vy = F[c + 1] - F[a + 1], vz = F[c + 2] - F[a + 2], s = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2, r = top(I[i]);
    let q = parts.get(r); if (!q) parts.set(r, q = { tri: [], area: 0, y: 0 }); q.tri.push(i); q.area += s; q.y = Math.max(q.y, F[a + 1], F[b + 1], F[c + 1]); if (i % 6000 === 0) yield;
  }
  const H = Math.max(...[...parts.values()].map((q) => q.y)), worth = (q) => q.area / Math.sqrt(q.tri.length) * (1 + 3 * q.y / H), list = [...parts.values()].sort((p, q) => worth(q) - worth(p)), out = []; let left = most;
  for (const q of list) if (q.tri.length <= left) { left -= q.tri.length; for (const i of q.tri) out.push(I[i], I[i + 1], I[i + 2]); } return out;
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
