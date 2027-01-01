/** Smooth-union SDF → skinned, smoothly shaded mesh (surface nets). Shapes are symmetric in x. */

export const hash3 = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
export function noise3(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let fx = x - ix, fy = y - iy, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  const L = (a, b, t) => a + (b - a) * t;
  return L(L(L(hash3(ix, iy, iz), hash3(ix + 1, iy, iz), fx), L(hash3(ix, iy + 1, iz), hash3(ix + 1, iy + 1, iz), fx), fy),
    L(L(hash3(ix, iy, iz + 1), hash3(ix + 1, iy, iz + 1), fx), L(hash3(ix, iy + 1, iz + 1), hash3(ix + 1, iy + 1, iz + 1), fx), fy), fz);
}

/** Primitive list. bone = index, k = blend radius, tag = free label used by painters. */
export class Shape {
  constructor() { this.p = []; this.fur = null; }
  /** round cone a→b with radii ra, rb; sx squashes it sideways (1 = round) */
  cone(bone, a, b, ra, rb, k = 0.03, tag = '', w = 1) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    this.p.push({ t: 0, bone, ax: a[0], ay: a[1], az: a[2], dx, dy, dz, ll: Math.max(1e-9, dx * dx + dy * dy + dz * dz), ra, rb, k, tag, w,
      cx: a[0] + dx / 2, cy: a[1] + dy / 2, cz: a[2] + dz / 2, R: Math.sqrt(dx * dx + dy * dy + dz * dz) / 2 + Math.max(ra, rb) });
    return this;
  }
  /** ellipsoid, optional pitch (rotation about x) */
  ell(bone, c, r, k = 0.03, pitch = 0, tag = '', w = 1) {
    this.p.push({ t: 1, bone, cx: c[0], cy: c[1], cz: c[2], rx: r[0], ry: r[1], rz: r[2], c: Math.cos(pitch), s: Math.sin(pitch), k, tag, w, R: Math.max(r[0], r[1], r[2]) });
    return this;
  }
  dist(q, x, y, z) {
    if (q.t === 0) {
      // mirrored prims are stored once with x ≥ 0
      const px = x - q.ax, py = y - q.ay, pz = z - q.az;
      let h = (px * q.dx + py * q.dy + pz * q.dz) / q.ll; h = h < 0 ? 0 : h > 1 ? 1 : h;
      const ex = px - q.dx * h, ey = py - q.dy * h, ez = pz - q.dz * h;
      return Math.sqrt(ex * ex + ey * ey + ez * ez) - (q.ra + (q.rb - q.ra) * h);
    }
    const px = x - q.cx, y0 = y - q.cy, z0 = z - q.cz;
    const py = y0 * q.c + z0 * q.s, pz = -y0 * q.s + z0 * q.c;
    const a = px / q.rx, b = py / q.ry, c = pz / q.rz, k0 = Math.sqrt(a * a + b * b + c * c);
    if (k0 < 1e-5) return -Math.min(q.rx, q.ry, q.rz);
    const d = a / q.rx, e = b / q.ry, f = c / q.rz;
    return k0 * (k0 - 1) / Math.sqrt(d * d + e * e + f * f);
  }
  eval(x, y, z) {
    x = Math.abs(x);
    let d = 1e3;
    for (const q of this.p) {
      const bx = x - q.cx, by = y - q.cy, bz = z - q.cz;
      const lim = d + q.k + q.R;
      if (lim > 0 && bx * bx + by * by + bz * bz > lim * lim && d < 1e2) continue;
      const e = this.dist(q, x, y, z), k = q.k, h = Math.max(k - Math.abs(d - e), 0) / k;
      d = Math.min(d, e) - h * h * k * 0.25;
    }
    return this.fur && d < 0.08 && d > -0.08 ? d - this.fur(x, y, z) : d;
  }
  /** Move p onto the surface along the gradient; returns outward normal in n. */
  project(p, n, steps = 2, off = 0) {
    const e = 0.004;
    for (let i = 0; i <= steps; i++) {
      const gx = this.eval(p[0] + e, p[1], p[2]) - this.eval(p[0] - e, p[1], p[2]);
      const gy = this.eval(p[0], p[1] + e, p[2]) - this.eval(p[0], p[1] - e, p[2]);
      const gz = this.eval(p[0], p[1], p[2] + e) - this.eval(p[0], p[1], p[2] - e);
      const l = Math.hypot(gx, gy, gz) || 1; n[0] = gx / l; n[1] = gy / l; n[2] = gz / l;
      if (i === steps) break;
      const d = (this.eval(p[0], p[1], p[2]) - off) * 0.9;
      p[0] -= n[0] * d; p[1] -= n[1] * d; p[2] -= n[2] * d;
    }
    return p;
  }
  /** March from o along dir until outside; returns distance to the surface. */
  exit(o, dir, max = 1) {
    let lo = 0, hi = max;
    for (let t = 0; t < max; t += max / 60) if (this.eval(o[0] + dir[0] * t, o[1] + dir[1] * t, o[2] + dir[2] * t) > 0) { hi = t; break; } else lo = t;
    for (let i = 0; i < 8; i++) { const m = (lo + hi) / 2; if (this.eval(o[0] + dir[0] * m, o[1] + dir[1] * m, o[2] + dir[2] * m) > 0) hi = m; else lo = m; }
    return hi;
  }
}

function axis(lo, hi, cell) { // cell(t) → local spacing
  const a = [lo]; while (a[a.length - 1] < hi) a.push(a[a.length - 1] + cell(a[a.length - 1])); return a;
}

/**
 * Polygonise. cell: base size, fine(z, y) optional multiplier function for z / y axes.
 * Returns {pos, nor, idx} arrays.
 */
export const drain = (g) => { let r; do r = g.next(); while (!r.done); return r.value; };
export const polygonize = (shape, cell, opt) => drain(polygonizeGen(shape, cell, opt));
/** Generator version: yields often so that a frame loop can slice the work. */
export function* polygonizeGen(shape, cell, { fineZ = null, fineY = null } = {}) {
  let x1 = 0, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const q of shape.p) {
    x1 = Math.max(x1, q.cx + q.R); y0 = Math.min(y0, q.cy - q.R); y1 = Math.max(y1, q.cy + q.R); z0 = Math.min(z0, q.cz - q.R); z1 = Math.max(z1, q.cz + q.R);
  }
  const m = cell * 1.5 + 0.02; x1 += m; y0 -= m; y1 += m; z0 -= m; z1 += m;
  const nxh = Math.ceil(x1 / cell), xs = []; for (let i = -nxh; i <= nxh; i++) xs.push(i * cell);
  const ys = axis(y0, y1, (v) => cell * (fineY ? fineY(v) : 1)), zs = axis(z0, z1, (v) => cell * (fineZ ? fineZ(v) : 1));
  const nx = xs.length, ny = ys.length, nz = zs.length, f = new Float32Array(nx * ny * nz);
  const id = (i, j, k) => i + nx * (j + ny * k);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) { if (j % 4 === 0) yield; for (let i = nxh; i < nx;) {
    const d = shape.eval(xs[i], ys[j], zs[k]);
    f[id(i, j, k)] = d; f[id(2 * nxh - i, j, k)] = d; i++;
    // far outside: neighbours cannot reach the surface, fill quickly
    if (d > cell * 4) { let n = Math.floor(d / cell * 0.55) - 1; while (n-- > 0 && i < nx) { const e = d - cell; f[id(i, j, k)] = e; f[id(2 * nxh - i, j, k)] = e; i++; } }
  } }
  const vid = new Int32Array(nx * ny * nz).fill(-1), pos = [], nor = [], idx = [], p = [0, 0, 0], n = [0, 0, 0];
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) { if (j % 3 === 0) yield; for (let i = 0; i < nx - 1; i++) {
    let mask = 0, cnt = 0, sx = 0, sy = 0, sz = 0;
    for (let c = 0; c < 8; c++) if (f[id(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))] < 0) mask |= 1 << c;
    if (mask === 0 || mask === 255) continue;
    for (let a = 0; a < 8; a++) for (let ax = 1; ax < 8; ax <<= 1) {
      if (a & ax) continue; const b = a | ax;
      if (((mask >> a) & 1) === ((mask >> b) & 1)) continue;
      const fa = f[id(i + (a & 1), j + ((a >> 1) & 1), k + (a >> 2))], fb = f[id(i + (b & 1), j + ((b >> 1) & 1), k + (b >> 2))], t = fa / (fa - fb);
      const g = (arr, base, ba, bb) => arr[base + ba] + (arr[base + bb] - arr[base + ba]) * t;
      sx += g(xs, i, a & 1, b & 1); sy += g(ys, j, (a >> 1) & 1, (b >> 1) & 1); sz += g(zs, k, a >> 2, b >> 2); cnt++;
    }
    p[0] = sx / cnt; p[1] = sy / cnt; p[2] = sz / cnt;
    shape.project(p, n, 1);
    vid[id(i, j, k)] = pos.length / 3; pos.push(p[0], p[1], p[2]); nor.push(n[0], n[1], n[2]);
  } }
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (flip) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d); };
  for (let k = 1; k < nz - 1; k++) { if (k % 6 === 0) yield; for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s = f[id(i, j, k)] < 0;
    if (s !== f[id(i + 1, j, k)] < 0) quad(vid[id(i, j - 1, k - 1)], vid[id(i, j, k - 1)], vid[id(i, j, k)], vid[id(i, j - 1, k)], !s);
    if (s !== f[id(i, j + 1, k)] < 0) quad(vid[id(i - 1, j, k - 1)], vid[id(i - 1, j, k)], vid[id(i, j, k)], vid[id(i, j, k - 1)], !s);
    if (s !== f[id(i, j, k + 1)] < 0) quad(vid[id(i - 1, j - 1, k)], vid[id(i, j - 1, k)], vid[id(i, j, k)], vid[id(i - 1, j, k)], !s);
  } }
  return { pos, nor, idx };
}
