/** Detail texture of the props in a file of its own, so that a second thread can paint it (perf/bake.js). */
import * as THREE from 'three';

/** Tileable grey-scale details: R wood grain along u, G stone mottling, B weave/fibre, A scuffs. */
export function detail() {
  const N = 256, d = new Uint8Array(N * N * 4);
  const H = (x, y, s) => { const q = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return q - Math.floor(q); };
  const noise = (x, y, px, py, s) => { const i = Math.floor(x), j = Math.floor(y); let a = x - i, b = y - j; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b); const g = (u, v) => H(((i + u) % px + px) % px, ((j + v) % py + py) % py, s); return (g(0, 0) * (1 - a) + g(1, 0) * a) * (1 - b) + (g(0, 1) * (1 - a) + g(1, 1) * a) * b; };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, v = y / N, k = (y * N + x) * 4;
    const warp = noise(u * 4, v * 6, 4, 6, 1) * 0.06, g1 = noise(u * 3, (v + warp) * 36, 3, 36, 2), g2 = noise(u * 6, (v + warp) * 90, 6, 90, 3), line = Math.pow(noise(u * 2, (v + warp) * 22, 2, 22, 4), 5);
    d[k] = 255 * Math.min(1, Math.max(0, 0.24 + 0.42 * g1 + 0.34 * g2 - 0.75 * line + 0.05));
    const s1 = noise(u * 7, v * 7, 7, 7, 5), s2 = noise(u * 22, v * 22, 22, 22, 6), s3 = noise(u * 48, v * 48, 48, 48, 7), pq = Math.min(1, Math.max(0, (s3 - 0.7) / 0.28)), pit = pq * pq * (3 - 2 * pq) * 0.2;
    d[k + 1] = 255 * Math.min(1, Math.max(0, 0.12 + 0.38 * s1 + 0.26 * s2 + 0.24 * s3 - pit + 0.06));
    d[k + 2] = 255 * (0.5 + 0.2 * Math.sin(x * Math.PI / 4) * Math.sin(y * Math.PI / 4) + 0.3 * (noise(u * 40, v * 9, 40, 9, 8) - 0.5));
    const w1 = noise(u * 5, v * 5, 5, 5, 9), w2 = noise(u * 40, v * 40, 40, 40, 10);
    d[k + 3] = 255 * Math.min(1, 0.3 + 0.4 * w1 + 0.15 * w2 - 0.18 * Math.min(1, Math.max(0, (0.3 - w1) * 8)) * Math.min(1, Math.max(0, (w2 - 0.5) * 4)));
  }
  const detailTex = new THREE.DataTexture(d, N, N, THREE.RGBAFormat);
  detailTex.wrapS = detailTex.wrapT = THREE.RepeatWrapping; detailTex.magFilter = THREE.LinearFilter; detailTex.minFilter = THREE.LinearMipmapLinearFilter; detailTex.generateMipmaps = true; detailTex.anisotropy = 4; detailTex.needsUpdate = true;
  return detailTex;
}
