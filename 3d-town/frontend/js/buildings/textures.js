/** Procedural surface library: one albedo and one normal/roughness/cavity texture array shared by every building. */
import * as THREE from 'three';
import { rng } from '../lib/shared.js';

/** Layer ids. SCALE = metres covered by one repeat along u / v (u runs along the grain or the course). */
export const L = {
  PLAIN: 0, PLASTER: 1, STONE: 2, BRICK: 3, WOOD: 4, SIDING: 5, PANEL: 6, RTILE: 7, SLATE: 8, SHINGLE: 9, THATCH: 10, METAL: 11,
  GRAVEL: 12, PLANKS: 13, PARQUET: 14, CERAMIC: 15, CHECKER: 16, CARPET: 17, FLAG: 18, PAINT: 19, WALLPAPER: 20, WAINSCOT: 21, WTILE: 22, LEAF: 23,
};
export const LAYERS = 24;
export const TILE = { w: 0.32, h: 0.36 };   // exposed size of one roof tile
export const SCALE = [
  [1.5, 1.5], [3, 3], [2.4, 2.4], [1.5, 1.5], [2.4, 0.7], [2.4, 1.2], [2.4, 2.4], [TILE.w * 6, TILE.h * 6], [TILE.w * 6, TILE.h * 6], [TILE.w * 6, TILE.h * 6], [2, 2], [2, 2],
  [2, 2], [2.4, 1.2], [1.2, 1.2], [1.2, 1.2], [1.6, 1.6], [1, 1], [2.6, 2.6], [2, 2], [0.9, 0.9], [0.96, 0.96], [0.9, 0.9], [0.8, 0.8],
];

const ss = (a, b, x) => { x = (x - a) / (b - a); x = x < 0 ? 0 : x > 1 ? 1 : x; return x * x * (3 - 2 * x); };

function fbm(N, fx, fy, oct, seed, gain = 0.5) {
  const out = new Float32Array(N * N); let amp = 1, tot = 0;
  for (let o = 0; o < oct && fx <= N && fy <= N; o++) {
    const r = rng(`${seed}/${o}`), g = new Float32Array(fx * fy); for (let i = 0; i < g.length; i++) g[i] = r();
    const xi = new Int32Array(N), xj = new Int32Array(N), xf = new Float32Array(N);
    for (let x = 0; x < N; x++) { const u = (x / N) * fx, i = u | 0, f = u - i; xi[x] = i % fx; xj[x] = (i + 1) % fx; xf[x] = f * f * (3 - 2 * f); }
    for (let y = 0; y < N; y++) {
      const v = (y / N) * fy, j = v | 0; let f = v - j; f = f * f * (3 - 2 * f);
      const a = (j % fy) * fx, b = ((j + 1) % fy) * fx;
      for (let x = 0, k = y * N; x < N; x++, k++) {
        const p = g[a + xi[x]], q = g[b + xi[x]], t = p + (g[a + xj[x]] - p) * xf[x], w = q + (g[b + xj[x]] - q) * xf[x];
        out[k] += (t + (w - t) * f) * amp;
      }
    }
    tot += amp; amp *= gain; fx *= 2; fy *= 2;
  }
  for (let i = 0; i < out.length; i++) out[i] /= tot;
  return out;
}

/** Courses of rectangular blocks. rows = [{y0,y1,cuts:[x0,x1,…]}] in 0..1; returns per-pixel block id + distance to the block edge (metres). */
function courses(N, sx, sy, rows, seed, warp, wn, wn2, round) {
  const id = new Uint16Array(N * N), dist = new Float32Array(N * N), val = [], cx = new Float32Array(N * N), cy = new Float32Array(N * N), r = rng(seed);
  let base = 0; rows.forEach((q) => { q.id = base; base += q.cuts.length; q.cuts.forEach(() => val.push(r())); });
  const rowOf = new Uint8Array(1024); rows.forEach((q, i) => { for (let k = Math.floor(q.y0 * 1024); k < Math.min(1024, q.y1 * 1024); k++) rowOf[k] = i; });
  for (let y = 0, k = 0; y < N; y++) for (let x = 0; x < N; x++, k++) {
    let u = x / N + (wn[k] - 0.5) * warp / sx, v = y / N + (wn2[k] - 0.5) * warp / sy; u -= Math.floor(u); v -= Math.floor(v);
    const q = rows[rowOf[(v * 1024) | 0]], n = q.cuts.length; let i = n - 1;
    for (let c = 0; c < n; c++) if (u < q.cuts[c]) { i = c - 1; break; }
    let a, b; if (i < 0) { i = n - 1; a = q.cuts[i] - 1; b = q.cuts[0]; } else { a = q.cuts[i]; b = i + 1 < n ? q.cuts[i + 1] : q.cuts[0] + 1; if (u < a) u += 1; }
    const hx = (b - a) / 2 * sx, hy = (q.y1 - q.y0) / 2 * sy, px = (u - (a + b) / 2) * sx, py = (v - (q.y0 + q.y1) / 2) * sy;
    const rr = Math.min(round, hx, hy), dx = Math.abs(px) - hx + rr, dy = Math.abs(py) - hy + rr;
    dist[k] = -(Math.min(Math.max(dx, dy), 0) + Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) - rr);
    id[k] = q.id + i; cx[k] = px / hx; cy[k] = py / hy;
  }
  return { id, dist, val, cx, cy };
}
function rowsOf(n, per, jitter, seed, offset = 0.5, hj = 0) {
  const r = rng(seed), rows = [], hs = []; let sum = 0;
  for (let i = 0; i < n; i++) { hs.push(1 + (r() - 0.5) * 2 * hj); sum += hs[i]; }
  let y = 0;
  for (let i = 0; i < n; i++) {
    const h = hs[i] / sum, m = typeof per === 'function' ? per(r) : per, cuts = [];
    for (let c = 0; c < m; c++) cuts.push(Math.min(0.999, Math.max(0, (c + 0.02 + (i % 2) * offset * 0.96 + (r() - 0.5) * jitter) / m)));
    cuts.sort((a, b) => a - b); rows.push({ y0: y, y1: i === n - 1 ? 1 : y + h, cuts }); y += h;
  }
  return rows;
}

/** Builds the arrays; a generator so the caller may spread the work over frames. */
export function* buildTextures(N, aniso = 4) {
  const T = N * N, alb = new Uint8Array(T * 4 * LAYERS), nrm = new Uint8Array(T * 4 * LAYERS), gain = new Float32Array(LAYERS);
  const big = fbm(N, 3, 3, 6, 'big'), med = fbm(N, 8, 8, 5, 'med'), med2 = fbm(N, 7, 9, 5, 'med2'), fine = fbm(N, 64, 64, 3, 'fine', 0.7);
  yield;
  const grain = fbm(N, 2, 48, 4, 'grain', 0.7), grain2 = fbm(N, 3, 16, 5, 'grain2', 0.55), blob = fbm(N, 5, 5, 2, 'blob');
  yield;
  const H = new Float32Array(T), C = new Float32Array(T * 3), R = new Float32Array(T), A = new Float32Array(T);
  const lin = new Float32Array(256); for (let i = 0; i < 256; i++) lin[i] = Math.pow(i / 255, 2.2);

  const put = (layer, fn, bump = 1) => {
    A.fill(1);
    const [sx, sy] = SCALE[layer], c = [0, 0, 0]; let sum = 0;
    for (let k = 0; k < T; k++) { // fn → height (m), writes c (0..1 sRGB) and returns via closure
      H[k] = fn(k, k % N, (k / N) | 0, c); C[k * 3] = c[0]; C[k * 3 + 1] = c[1]; C[k * 3 + 2] = c[2];
    }
    const o = layer * T * 4, ix = N / sx * 0.5 * bump, iy = N / sy * 0.5 * bump;
    for (let y = 0, k = 0; y < N; y++) {
      const up = ((y + 1) % N) * N, dn = ((y + N - 1) % N) * N, row = y * N;
      for (let x = 0; x < N; x++, k++) {
        const dx = (H[row + (x + 1) % N] - H[row + (x + N - 1) % N]) * ix, dy = (H[up + x] - H[dn + x]) * iy, l = 1 / Math.sqrt(dx * dx + dy * dy + 1), q = o + k * 4;
        nrm[q] = 127.5 - dx * l * 127.5; nrm[q + 1] = 127.5 - dy * l * 127.5; nrm[q + 2] = R[k] * 255; nrm[q + 3] = Math.max(0, Math.min(1, A[k])) * 255;
        for (let j = 0; j < 3; j++) alb[q + j] = Math.max(0, Math.min(255, C[k * 3 + j] * 255));
        alb[q + 3] = 255; sum += lin[alb[q]] * 0.3 + lin[alb[q + 1]] * 0.59 + lin[alb[q + 2]] * 0.11;
      }
    }
    gain[layer] = 1 / Math.max(0.05, sum / T);
  };
  const g3 = (c, v, warm = 0) => { c[0] = v * (1 + warm); c[1] = v; c[2] = v * (1 - warm); };

  put(L.PLAIN, (k, x, y, c) => { g3(c, 0.84 + (med[k] - 0.5) * 0.1 + (fine[k] - 0.5) * 0.04); R[k] = 0.62 + (med[k] - 0.5) * 0.15; return fine[k] * 0.0012; });
  put(L.PLASTER, (k, x, y, c) => {
    const trowel = Math.abs(big[k] - 0.5) * 2, patch = ss(0.52, 0.58, med[k]), crack = 1 - ss(0, 0.012, Math.abs(med2[k] - 0.5)), cr = crack * ss(0.6, 0.68, big[k]);
    g3(c, 0.80 + (big[k] - 0.5) * 0.26 + patch * 0.035 + (fine[k] - 0.5) * 0.06 - cr * 0.22, 0.012 + (0.5 - big[k]) * 0.09); R[k] = 0.9; A[k] = 1 - cr * 0.4;
    return fine[k] * 0.004 + med[k] * 0.02 + patch * 0.004 + trowel * 0.008 - cr * 0.006;
  });
  yield;
  {
    const r = rng('st'), b = courses(N, 2.4, 2.4, rowsOf(8, () => r.int(4, 6), 0.5, 'st', 0.5, 0.28), 'sv', 0.07, med, med2, 0.05);
    put(L.STONE, (k, x, y, c) => {
      const d = b.dist[k], v = b.val[b.id[k]], e = ss(0.008, 0.045, d), hue = (v * 7.3) % 1;
      const s = 0.60 + v * 0.26 + (med[k] - 0.5) * 0.24 + (fine[k] - 0.5) * 0.1 + b.cy[k] * 0.04, j = 0.46 + (fine[k] - 0.5) * 0.1;
      g3(c, j + (s * (0.82 + 0.18 * ss(0.01, 0.09, d)) - j) * ss(0.004, 0.016, d), hue < 0.35 ? 0.07 : hue < 0.6 ? 0.03 : -0.02); R[k] = 0.88 - e * 0.1; A[k] = 0.45 + 0.55 * ss(0, 0.03, d);
      return e * 0.045 + (med[k] - 0.5) * 0.035 * e + fine[k] * 0.004;
    }, 0.9);
  }
  yield;
  {
    const b = courses(N, 1.5, 1.5, rowsOf(15, 5, 0.04, 'br', 0.5, 0.05), 'bv', 0.012, med, med2, 0.012);
    put(L.BRICK, (k, x, y, c) => {
      const v = b.val[b.id[k]], e = ss(0.003, 0.012, b.dist[k]), m = 0.82 + (fine[k] - 0.5) * 0.12, s = 0.58 + v * 0.24 + (med[k] - 0.5) * 0.22 + (fine[k] - 0.5) * 0.12;
      const w = 0.03 + ((v * 5.1) % 1) * 0.09; c[0] = m + (s * (1 + w) - m) * e; c[1] = m * 0.96 + (s - m * 0.96) * e; c[2] = m * 0.9 + (s * (1 - w) - m * 0.9) * e;
      R[k] = 0.88; A[k] = 0.6 + 0.4 * e; return e * 0.012 + fine[k] * 0.003 * e + (v - 0.5) * 0.004 * e;
    });
  }
  yield;
  const wood = (k) => { const g = grain[k], g2 = grain2[k], ring = Math.abs(((g2 * 7) % 1) - 0.5) * 2; return 0.7 + (g - 0.5) * 0.42 + (ring - 0.5) * 0.12 + (big[k] - 0.5) * 0.18; };
  put(L.WOOD, (k, x, y, c) => {
    const w = wood(k), crack = ss(0.70, 0.78, grain[k]) * ss(0.45, 0.6, med[k]); g3(c, w - crack * 0.28, 0.05 + (w - 0.7) * 0.1); R[k] = 0.72 + (0.5 - grain[k]) * 0.2; A[k] = 1 - crack * 0.5;
    return grain[k] * 0.006 + grain2[k] * 0.012 - crack * 0.008;
  });
  put(L.SIDING, (k, x, y, c) => {
    const t = (y / N) * 6, f = t - Math.floor(t), i = Math.floor(t), sh = 1 - ss(0.86, 1, f) * 0.45; g3(c, (0.84 + (grain[k] - 0.5) * 0.12 + (((i * 0.37) % 1) - 0.5) * 0.04) * (0.94 + 0.06 * (1 - f)) * sh);
    R[k] = 0.66; A[k] = sh; return (1 - f) * 0.02 - ss(0.95, 1, f) * 0.006 + grain[k] * 0.0015;
  });
  put(L.PANEL, (k, x, y, c) => {
    const u = (x / N * 2) % 1, v = (y / N * 3) % 1, d = Math.min(Math.min(u, 1 - u) * 1.2, Math.min(v, 1 - v) * 0.8), e = ss(0.004, 0.012, d);
    const id = ((Math.floor(x / N * 2) * 3 + Math.floor(y / N * 3) * 5) % 7) / 7; g3(c, (0.80 + (id - 0.5) * 0.05 + (big[k] - 0.5) * 0.08) * (0.62 + 0.38 * e)); R[k] = 0.55; A[k] = 0.5 + 0.5 * e; return e * 0.008 + fine[k] * 0.0006;
  });
  yield;
  // roof coverings (v grows up the slope; the thick lower lip sits at the start of each course)
  put(L.RTILE, (k, x, y, c) => {
    const row = Math.floor(y / N * 6), f = y / N * 6 - row, u = (x / N * 6 + (row % 2) * 0.5) % 6, i = Math.floor(u), q = u - i, id = ((row * 13 + i * 29) % 17) / 17;
    const bow = Math.sin(Math.PI * q), lip = ss(0, 0.07, f), gap = ss(0, 0.09, Math.min(q, 1 - q));
    g3(c, (0.76 + (id - 0.5) * 0.24 + (med[k] - 0.5) * 0.18 + bow * 0.08) * (0.5 + 0.5 * lip) * (0.7 + 0.3 * gap) * (1 - ss(0.75, 1, f) * 0.3), (id - 0.5) * 0.08);
    R[k] = 0.62; A[k] = 0.5 + 0.5 * gap * lip; return bow * 0.05 + (1 - f) * 0.045 * lip + fine[k] * 0.002;
  }, 0.9);
  const flat = (seed, jit, wh) => {
    const b = courses(N, TILE.w * 6, TILE.h * 6, rowsOf(6, 6, jit, seed, 0.5), seed + 'v', 0.012, med, med2, 0.01);
    return (k, x, y, c) => {
      const f = (y / N * 6) % 1, v = b.val[b.id[k]], e = ss(0.002, 0.014, b.dist[k]), g = wh ? (grain2[((x % N) * N + y) % T] - 0.5) * 0.35 : (med[k] - 0.5) * 0.24;
      g3(c, (0.68 + (v - 0.5) * 0.3 + g) * (0.42 + 0.58 * e) * (1 - ss(0.7, 1, f) * 0.35), wh ? 0.03 : (v - 0.5) * 0.06); R[k] = wh ? 0.85 : 0.55; A[k] = 0.45 + 0.55 * e;
      return e * 0.012 + (1 - f) * 0.028 + v * 0.006 + (wh ? 0.004 : 0.008) * med[k];
    };
  };
  put(L.SLATE, flat('sl', 0.12, false)); put(L.SHINGLE, flat('sh', 0.42, true));
  yield;
  put(L.THATCH, (k, x, y, c) => { const g = grain[((x % N) * N + y) % T], g2 = grain2[((x % N) * N + y) % T]; g3(c, 0.62 + (g - 0.5) * 0.7 + (big[k] - 0.5) * 0.2, 0.08); R[k] = 1; A[k] = 0.6 + g * 0.6; return g * 0.03 + g2 * 0.02; });
  put(L.METAL, (k, x, y, c) => { const u = (x / N * 4) % 1, d = Math.abs(u - 0.5) * 0.5, s = 1 - ss(0.008, 0.022, d); g3(c, 0.8 + (big[k] - 0.5) * 0.14 - ss(0.02, 0.0, Math.abs(d - 0.024)) * 0.15 + s * 0.06); R[k] = 0.42 + (med[k] - 0.5) * 0.2; return s * 0.03; });
  put(L.GRAVEL, (k, x, y, c) => { g3(c, 0.66 + (fine[k] - 0.5) * 0.8 + (big[k] - 0.5) * 0.16, 0.02); R[k] = 0.95; A[k] = 0.6 + fine[k] * 0.6; return fine[k] * 0.02; });
  yield;
  {
    const b = courses(N, 2.4, 1.2, rowsOf(7, 2, 0.9, 'pl', 0.4), 'plv', 0.004, med, med2, 0.004);
    put(L.PLANKS, (k, x, y, c) => {
      const v = b.val[b.id[k]], e = ss(0.0015, 0.007, b.dist[k]), kk = (k + Math.floor(v * 61) * 7 * N + Math.floor(v * 97)) % T, w = wood(kk);
      const nail = b.dist[k] < 0.03 && Math.abs(b.cx[k]) > 0.94 && Math.abs(Math.abs(b.cy[k]) - 0.5) < 0.05 ? 0.2 : 0;
      g3(c, (w * 0.95 + (v - 0.5) * 0.2) * (0.35 + 0.65 * e) - nail, 0.05 + (v - 0.5) * 0.05); R[k] = 0.5 + (0.5 - grain[kk]) * 0.25; A[k] = 0.5 + 0.5 * e; return e * 0.006 + grain[kk] * 0.0022;
    });
  }
  yield;
  put(L.PARQUET, (k, x, y, c) => { // herringbone 4:1
    const W = 8, u = x / N * W, v = y / N * W, i = Math.floor(u), j = Math.floor(v), m = ((i - j) % 8 + 8) % 8, hor = m < 4;
    const a = hor ? u - i + m : v - j + (7 - m), t = hor ? v - j : u - i, sx = hor ? i - m : i, sy = hor ? j : j - (7 - m), id = Math.abs(Math.sin((((sx % W) + W) % W) * 12.98 + (((sy % W) + W) % W) * 78.2 + (hor ? 3 : 0)) * 43758.5) % 1;
    const d = Math.min(Math.min(t, 1 - t), Math.min(a, 4 - a)) * 0.15, e = ss(0.0008, 0.005, d), gx = hor ? x : y, gy = hor ? y : x, q = ((gy + Math.floor(id * 200)) % N) * N + (gx + Math.floor(id * 333)) % N;
    g3(c, (0.72 + (id - 0.5) * 0.2 + (grain[q] - 0.5) * 0.25) * (0.5 + 0.5 * e), 0.05 + (id - 0.5) * 0.06); R[k] = 0.38 + (grain[q] - 0.5) * 0.15; A[k] = 0.6 + 0.4 * e; return e * 0.003 + grain[q] * 0.0008;
  });
  const grid = (n, sz, gw, rnd, chk, rough) => (k, x, y, c) => {
    const u = x / N * n, v = y / N * n, i = Math.floor(u), j = Math.floor(v), d = Math.min(Math.min(u - i, 1 - u + i), Math.min(v - j, 1 - v + j)) * sz, e = ss(gw * 0.4, gw, d), id = ((i * 7 + j * 11) % 13) / 13;
    let s = 0.86 + (id - 0.5) * rnd + (med[k] - 0.5) * 0.07; if (chk && (i + j) % 2) s *= 0.42; g3(c, 0.62 + (s - 0.62) * e); R[k] = 0.8 + (rough - 0.8) * e; A[k] = 0.7 + 0.3 * e; return e * 0.004 + blob[k] * 0.002;
  };
  put(L.CERAMIC, grid(4, 0.3, 0.007, 0.08, false, 0.28)); put(L.CHECKER, grid(4, 0.4, 0.005, 0.03, true, 0.24)); put(L.WTILE, grid(6, 0.15, 0.005, 0.05, false, 0.2));
  yield;
  put(L.CARPET, (k, x, y, c) => { g3(c, 0.74 + (fine[k] - 0.5) * 0.4 + (med[k] - 0.5) * 0.12); R[k] = 1; A[k] = 0.75 + fine[k] * 0.35; return fine[k] * 0.008; });
  {
    const r = rng('fl'), b = courses(N, 2.6, 2.6, rowsOf(5, () => r.int(3, 5), 0.5, 'fl', 0.5, 0.25), 'flv', 0.09, med, med2, 0.05);
    put(L.FLAG, (k, x, y, c) => { const v = b.val[b.id[k]], e = ss(0.006, 0.028, b.dist[k]), s = 0.66 + (v - 0.5) * 0.24 + (med[k] - 0.5) * 0.2 + (fine[k] - 0.5) * 0.07; g3(c, 0.42 + (s - 0.42) * e, ((v * 5) % 1) * 0.07 - 0.01); R[k] = 0.75 - e * 0.12; A[k] = 0.55 + 0.45 * e; return e * 0.014 + med[k] * 0.012; });
  }
  yield;
  put(L.PAINT, (k, x, y, c) => { g3(c, 0.86 + (big[k] - 0.5) * 0.1 + (fine[k] - 0.5) * 0.03, (0.5 - big[k]) * 0.03); R[k] = 0.86; return fine[k] * 0.0012 + med[k] * 0.003; });
  put(L.WALLPAPER, (k, x, y, c) => {
    const st = Math.abs(((x / N * 4) % 1) - 0.5) * 2, str = ss(0.46, 0.5, st), col = Math.floor(x / N * 4), u = ((x / N * 4) % 1) - 0.5, v = ((y / N * 4 + (col % 2) * 0.5) % 1) - 0.5, r2 = Math.hypot(u, v), a = Math.atan2(v, u);
    const fl = 1 - ss(0.0, 0.03, r2 - 0.13 * (0.7 + 0.3 * Math.cos(a * 5))), le = 1 - ss(0, 0.02, Math.hypot(u * 2.6, v + 0.26) - 0.12);
    g3(c, 0.86 - str * 0.055 - fl * 0.13 - le * 0.09 + (fine[k] - 0.5) * 0.02, fl * 0.03); R[k] = 0.9; return fine[k] * 0.0006;
  });
  put(L.WAINSCOT, (k, x, y, c) => { const u = (x / N * 8) % 1, d = Math.min(u, 1 - u) * 0.12, e = ss(0.001, 0.008, d); g3(c, (0.86 + (grain[((x % N) * N + y) % T] - 0.5) * 0.1) * (0.6 + 0.4 * e)); R[k] = 0.55; A[k] = 0.6 + 0.4 * e; return e * 0.006; });
  put(L.LEAF, (k, x, y, c) => { const v = ss(0.3, 0.7, med[k]); g3(c, 0.4 + v * 0.42 + (fine[k] - 0.5) * 0.3); R[k] = 0.8; A[k] = 0.4 + v * 0.7; return med[k] * 0.09; });
  yield;

  const make = (data, srgb) => {
    const t = new THREE.DataArrayTexture(data, N, N, LAYERS); t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = aniso; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t;
  };
  return { albedo: make(alb, true), normal: make(nrm, false), gain };
}
