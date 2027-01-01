/** Ripples of the water surface in a file of its own, so that a second thread can paint them (perf/bake.js). */
import * as THREE from 'three';
import { rng, clamp } from '../lib/shared.js';

/** Tileable wave normal (rg), foam noise (b), height (a). */
export function* waveTexture() {
  const S = 256, R = rng('waves'), H = new Float32Array(S * S), W = [];
  for (let i = 0; i < 26; i++) { const k = R.range(2, 13), a = R() * 6.283; W.push([Math.round(Math.cos(a) * k), Math.round(Math.sin(a) * k), R() * 6.283, 1 / (1.5 + k)]); }
  const sin = new Float32Array(4096); for (let i = 0; i < 4096; i++) sin[i] = Math.sin(i / 4096 * 6.2831853);
  for (const [kx, ky, ph, a] of W) { yield; for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) H[y * S + x] += a * sin[(((kx * x + ky * y) * 16 + ph * 652) | 0) & 4095]; }
  yield; let lo = 1e9, hi = -1e9; for (const h of H) { lo = Math.min(lo, h); hi = Math.max(hi, h); }
  for (let i = 0; i < H.length; i++) { const t = (H[i] - lo) / (hi - lo); H[i] = 1 - Math.abs(t * 2 - 1) * 0.85 * (t > 0.5 ? 1 : 0.6); }
  const pts = Array.from({ length: 180 }, () => [R() * S, R() * S]), cells = {}, d = new Uint8Array(S * S * 4), at = (x, y) => H[((y + S) % S) * S + (x + S) % S];
  pts.forEach((p) => { for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) { const q = [p[0] + ox, p[1] + oy], k = `${q[0] >> 5},${q[1] >> 5}`; (cells[k] ||= []).push(q); } });
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    if (x === 0 && y % 6 === 0) yield; const nx = (at(x - 1, y) - at(x + 1, y)) * 7, ny = (at(x, y - 1) - at(x, y + 1)) * 7, l = 1 / Math.hypot(nx, ny, 1), i = (y * S + x) * 4;
    let a = 1e9, b = 1e9; for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) for (const q of cells[`${(x >> 5) + u},${(y >> 5) + v}`] || []) { const e = Math.hypot(q[0] - x, q[1] - y); if (e < a) { b = a; a = e; } else if (e < b) b = e; }
    d[i] = nx * l * 127 + 128; d[i + 1] = ny * l * 127 + 128; d[i + 2] = clamp(255 * (1 - (b - a) / 9), 0, 255); d[i + 3] = H[y * S + x] * 255;
  }
  const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
}
