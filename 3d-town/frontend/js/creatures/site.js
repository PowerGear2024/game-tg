/** Cheap spatial queries over world.json for wildlife: free ground, water, enclosures, perches, clear flight lines. */
import { terrainHeight, toWorld } from '../lib/shared.js';

const CELL = 4, key = (i, j) => (i + 4096) * 8192 + (j + 4096);
export function inPoly(p, x, z) { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > z) !== (p[j][1] > z) && x < (p[j][0] - p[i][0]) * (z - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; }
function edgeDist(p, x, z) { let d = 1e9; for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const ax = p[j][0], az = p[j][1], bx = p[i][0] - ax, bz = p[i][1] - az; let t = ((x - ax) * bx + (z - az) * bz) / (bx * bx + bz * bz || 1); t = t < 0 ? 0 : t > 1 ? 1 : t; const ex = x - ax - bx * t, ez = z - az - bz * t, q = ex * ex + ez * ez; if (q < d) d = q; } return Math.sqrt(d); }
const box = (p) => { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const q of p) { a = Math.min(a, q[0]); b = Math.min(b, q[1]); c = Math.max(c, q[0]); d = Math.max(d, q[1]); } return [a, b, c, d]; };

export class Site {
  constructor(w) {
    this.w = w; this.grid = new Map(); this.level = w.water?.level ?? -0.45; this.buildings = [];
    this.water = (w.water?.bodies || []).filter((b) => b.poly?.length > 2).map((b) => ({ ...b, box: box(b.poly), sd: (x, z) => (inPoly(b.poly, x, z) ? 1 : -1) * edgeDist(b.poly, x, z) }));
    for (const c of w.colliders || []) if ((c.y0 ?? 0) < 0.6 && (c.y1 ?? 1) > -0.4) this.put(c.x, c.z, c.t === 'c' ? c.r : c.hw, c.t === 'c' ? -1 : c.hd, c.rotY || 0);
    for (const b of w.buildings || []) {
      let hw = b.w / 2, hd = b.d / 2, cx = 0, cz = 0; const o = b.levels?.[0]?.outline; if (o?.length) { const q = box(o); cx = (q[0] + q[2]) / 2; cz = (q[1] + q[3]) / 2; hw = Math.max(hw, (q[2] - q[0]) / 2); hd = Math.max(hd, (q[3] - q[1]) / 2); }
      const [x, z] = toWorld(b, cx, cz); this.put(x, z, hw + 0.1, hd + 0.1, b.rotY);
      this.buildings.push({ x, z, hw: hw + 1, hd: hd + 1, c: Math.cos(b.rotY), s: Math.sin(b.rotY), top: (b.levels?.length === 1 ? 7 : 10.5) });
      for (const c of b.colliders || []) if ((c.y0 ?? 0) < 1 && (Math.abs(c.x - cx) > hw || Math.abs(c.z - cz) > hd)) { const [px, pz] = toWorld(b, c.x, c.z); this.put(px, pz, c.t === 'c' ? c.r : c.hw, c.t === 'c' ? -1 : c.hd, (c.rotY || 0) + b.rotY); }
    }
    for (const f of w.forbid || []) if (f.kind !== 'water') { if (f.shape === 'circle') this.put(f.x, f.z, f.r, -1, 0); else if (f.shape === 'rect') this.put(f.x, f.z, f.w / 2, f.d / 2, f.rotY || 0); }
    this.walls = []; for (const f of w.fences || []) this.walls.push([f.ax, f.az, f.bx, f.bz]);
    for (const g of w.gates || []) { const c = Math.cos(g.rotY), s = Math.sin(g.rotY), h = g.width / 2 + 0.1; this.walls.push([g.x + c * h, g.z - s * h, g.x - c * h, g.z + s * h]); }
  }
  put(x, z, a, b, r) { // b<0 → circle
    const R = b < 0 ? a : Math.hypot(a, b), o = { x, z, a, b, c: Math.cos(r), s: Math.sin(r) };
    for (let i = Math.floor((x - R - 0.6) / CELL); i <= Math.floor((x + R + 0.6) / CELL); i++) for (let j = Math.floor((z - R - 0.6) / CELL); j <= Math.floor((z + R + 0.6) / CELL); j++) { const k = key(i, j); let l = this.grid.get(k); if (!l) this.grid.set(k, l = []); l.push(o); }
  }
  /** obstacle within r (≤0.6) of the point */
  hit(x, z, r) {
    const l = this.grid.get(key(Math.floor(x / CELL), Math.floor(z / CELL))); if (!l) return false;
    for (const o of l) { const dx = x - o.x, dz = z - o.z; if (o.b < 0) { if (dx * dx + dz * dz < (o.a + r) ** 2) return true; continue; } const u = Math.max(0, Math.abs(dx * o.c - dz * o.s) - o.a), v = Math.max(0, Math.abs(dx * o.s + dz * o.c) - o.b); if (u * u + v * v < r * r || (u === 0 && v === 0)) return true; }
    return false;
  }
  waterAt(x, z, pad = 0) { for (const b of this.water) if (x > b.box[0] - pad && x < b.box[2] + pad && z > b.box[1] - pad && z < b.box[3] + pad && b.sd(x, z) > -pad) return b; return null; }
  land(x, z) { return !this.w.edge?.length || inPoly(this.w.edge, x, z); }
  free(x, z, r) { return !this.hit(x, z, r) && !this.waterAt(x, z, r) && this.land(x, z); }
  y(x, z) { return terrainHeight(this.w, x, z); }
  /** straight walk without touching anything */
  clear(ax, az, bx, bz, r) { const d = Math.hypot(bx - ax, bz - az), n = Math.ceil(d / 0.25); for (let i = 1; i <= n; i++) { const t = i / n; if (!this.free(ax + (bx - ax) * t, az + (bz - az) * t, r)) return false; } return true; }
  roof(x, z, pad = 1) { let h = 0; const q = pad - 1; for (const b of this.buildings) { const dx = x - b.x, dz = z - b.z; if (Math.abs(dx * b.c - dz * b.s) < b.hw + q && Math.abs(dx * b.s + dz * b.c) < b.hd + q) h = Math.max(h, b.top); } return h; }
  /** star-shaped fenced area around a point, or null when open */
  pen(x, z, max = 16) {
    const out = [];
    for (let i = 0; i < 64; i++) {
      const a = -i / 64 * Math.PI * 2, dx = Math.cos(a), dz = Math.sin(a); let best = max;
      for (const [ax, az, bx, bz] of this.walls) { const ex = bx - ax, ez = bz - az, den = dx * ez - dz * ex; if (Math.abs(den) < 1e-6) continue; const t = ((ax - x) * ez - (az - z) * ex) / den, u = ((ax - x) * dz - (az - z) * dx) / den; if (t > 0 && u >= -0.02 && u <= 1.02 && t < best) best = t; }
      if (best >= max) return null; out.push([x + dx * best, z + dz * best]);
    }
    return out;
  }
  edgeDist(p, x, z) { return edgeDist(p, x, z); }
}
