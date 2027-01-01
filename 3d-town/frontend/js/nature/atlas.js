/** Procedural foliage atlas. "Data" tiles: R = shade, G = per-leaf random, B = brown/straw mask, A = cutout. "Colour" tiles: plain sRGB. */
import * as THREE from 'three';
import { rng } from '../lib/shared.js';

const U = 256, S = 2048, TAU = Math.PI * 2;
// x, y, w, h in 256 px units
export const TILES = {
  oak: [0, 0, 2, 2], maple: [2, 0, 2, 2], birch: [4, 0, 2, 2], box: [6, 0, 2, 2],
  spruce: [0, 2, 2, 2], pine: [2, 2, 2, 2], willow: [4, 2, 1, 2], reeds: [5, 2, 1, 2], blossom: [6, 2, 2, 2],
  twig: [0, 4, 2, 2], grass: [2, 4, 2, 1], tall: [2, 5, 2, 1], fern: [4, 4, 1, 2], ivy: [5, 4, 1, 1], herb: [5, 5, 1, 1],
  mfDaisy: [6, 4, 1, 1], mfPoppy: [7, 4, 1, 1], mfBlue: [6, 5, 1, 1], mfYellow: [7, 5, 1, 1],
  daisy: [0, 6, 1, 1], rose: [1, 6, 1, 1], pansy: [2, 6, 1, 1], sunflower: [3, 6, 1, 1],
  aster: [0, 7, 1, 1], tulip: [1, 7, 1, 1], hydrangea: [2, 7, 1, 1], lavender: [3, 7, 1, 1],
  bark: [4, 6, 1, 1], birchbark: [5, 6, 1, 1], stone: [4, 7, 1, 1], soil: [5, 7, 1, 1],
  leaf1: [6, 6, 1, 1], leaf2: [7, 6, 1, 1], petal: [6, 7, 1, 1], solid: [7, 7, 0.5, 1], blade: [7.5, 7, 0.5, 1],
};
const SOLID = new Set(['bark', 'birchbark', 'stone', 'soil', 'solid']);
/** [u0, vTop, u1, vBottom]; v grows downwards (flipY = false) */
export function uvOf(name) {
  const [x, y, w, h] = TILES[name], p = SOLID.has(name) ? 6 : 1;
  return [(x * U + p) / S, (y * U + p) / S, ((x + w) * U - p) / S, ((y + h) * U - p) / S];
}

const c255 = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
const data = (shade, rnd, brown = 0) => `rgb(${c255(shade)},${c255(rnd)},${c255(brown)})`;

const SHAPES = {
  oval: (g, l, w) => { g.moveTo(0, 0); g.bezierCurveTo(w * 0.75, -l * 0.22, w * 0.62, -l * 0.72, 0, -l); },
  round: (g, l, w) => { g.moveTo(0, 0); g.bezierCurveTo(w * 1.05, -l * 0.05, w * 0.8, -l * 0.68, 0, -l); },
  narrow: (g, l, w) => { g.moveTo(0, 0); g.bezierCurveTo(w * 0.7, -l * 0.3, w * 0.45, -l * 0.75, 0, -l); },
  oak: (g, l, w) => {
    g.moveTo(0, 0); g.lineTo(w * 0.1, -l * 0.1);
    for (let i = 0; i < 4; i++) {
      const y = -l * (0.14 + i * 0.2), k = [0.34, 0.5, 0.52, 0.34][i] * w;
      g.quadraticCurveTo(k * 1.25, y - l * 0.02, k, y - l * 0.11); g.quadraticCurveTo(k * 0.62, y - l * 0.15, k * 0.58, y - l * 0.18);
    }
    g.quadraticCurveTo(w * 0.16, -l * 0.99, 0, -l);
  },
  maple: (g, l, w) => {
    g.moveTo(0, 0);
    [[0.3, 0.1], [0.62, 0.06], [0.46, 0.24], [0.52, 0.32], [0.98, 0.5], [0.72, 0.56], [0.74, 0.66], [0.3, 0.6], [0.3, 0.74], [0.18, 0.8], [0, 1]].forEach(([x, y]) => g.lineTo(x * w * 0.62, -y * l));
  },
};
/** One leaf, base at (x,y) pointing at angle a (0 = up); two halves with different shade + midrib. */
function leaf(g, shape, x, y, a, l, w, s, rnd, brown = 0) {
  g.save(); g.translate(x, y); g.rotate(a);
  for (const side of [1, -1]) {
    g.save(); g.scale(side, 1); g.beginPath(); SHAPES[shape](g, l, w); g.closePath();
    const gr = g.createLinearGradient(0, 0, 0, -l), k = side > 0 ? 1.08 : 0.8;
    gr.addColorStop(0, data(s * k * 0.62, rnd, brown)); gr.addColorStop(0.55, data(s * k * 0.95, rnd, brown)); gr.addColorStop(1, data(s * k * 1.12, rnd, brown));
    g.fillStyle = gr; g.fill(); g.strokeStyle = data(s * k * 0.75, rnd, brown); g.lineWidth = 0.8; g.stroke(); g.restore();
  }
  g.strokeStyle = data(Math.min(1, s * 1.3), rnd, brown); g.lineWidth = Math.max(1, l * 0.016); g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -l * 0.9); g.stroke();
  g.restore();
}
/** Rosette of leaves, dark at the back, bright in front. */
function cluster(g, r, shape, { n, len, wid, R = 512, spread = 1, minShade = 0.36 }) {
  const c = R / 2;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1), a = i * 2.399963 + r.range(-0.3, 0.3);
    const d = c * spread * (0.66 * (1 - t) ** 0.8 + 0.02) * r.range(0.75, 1.1) - len * 0.3 * Math.max(0, t - 0.55) / 0.45;
    const l = len * r.range(0.8, 1.15) * (1 - 0.12 * t), out = a + r.range(-0.55, 0.55);
    const lim = c - 5, bx = Math.sin(a) * d, by = -Math.cos(a) * d;
    let L = l; while (Math.hypot(bx + Math.sin(out) * L, by - Math.cos(out) * L) > lim && L > 20) L *= 0.93;
    leaf(g, shape, c + bx, c + by, out, L, wid * L, minShade + (0.92 - minShade) * t ** 0.85 * r.range(0.85, 1.12), r());
  }
}
function blade(g, x, y, h, w, bend, s, rnd, brown = 0, root = 256) {
  const gr = g.createLinearGradient(0, y, 0, y - h);
  gr.addColorStop(0, data(s * 0.45, rnd, brown)); gr.addColorStop(0.5, data(s * 0.85, rnd, brown)); gr.addColorStop(1, data(s * 1.1, rnd, brown));
  g.fillStyle = gr; const bx = x; x = root + (x - root) * 0.5; bend += bx - x; g.beginPath(); g.moveTo(x - w / 2, y);
  g.quadraticCurveTo(x - w * 0.4 + bend * 0.25, y - h * 0.6, x + bend, y - h); g.quadraticCurveTo(x + w * 0.6 + bend * 0.35, y - h * 0.55, x + w / 2, y); g.fill();
}
const petal = (g, l, w) => { g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(w, -l * 0.35, w * 0.8, -l * 1.02, 0, -l); g.bezierCurveTo(-w * 0.8, -l * 1.02, -w, -l * 0.35, 0, 0); };
function flower5(g, x, y, rad, a, col, col2, core, line = 'rgba(90,40,70,.42)') {
  g.save(); g.translate(x, y); g.rotate(a);
  for (let i = 0; i < 5; i++) {
    g.save(); g.rotate(i * TAU / 5); petal(g, rad, rad * 0.62);
    const gr = g.createLinearGradient(0, 0, 0, -rad); gr.addColorStop(0, col2); gr.addColorStop(0.55, col); gr.addColorStop(1, col);
    g.fillStyle = gr; g.fill(); g.strokeStyle = line; g.lineWidth = Math.max(1, rad * 0.045); g.stroke(); g.restore();
  }
  g.fillStyle = core; g.beginPath(); g.arc(0, 0, rad * 0.2, 0, TAU); g.fill(); g.restore();
}
function head(g, n, rad, wid, light, dark, core, coreR, rings = 1, r) {
  g.save(); g.translate(128, 128);
  for (let k = 0; k < rings; k++) {
    const R = rad * (1 - k * 0.24);
    for (let i = 0; i < n; i++) {
      g.save(); g.rotate((i + k * 0.5) * TAU / n + (r ? r.range(-0.06, 0.06) : 0)); petal(g, R * (r ? r.range(0.92, 1.03) : 1), wid * (1 - k * 0.15));
      const gr = g.createLinearGradient(0, 0, 0, -R); gr.addColorStop(0, dark); gr.addColorStop(0.6, light); gr.addColorStop(1, light);
      g.fillStyle = gr; g.fill(); g.strokeStyle = 'rgba(60,40,60,.3)'; g.lineWidth = 1.4; g.stroke(); g.restore();
    }
  }
  if (coreR) {
    g.fillStyle = core; g.beginPath(); g.arc(0, 0, coreR, 0, TAU); g.fill();
    for (let i = 0; i < 60; i++) { const d = coreR * Math.sqrt(i / 60), a = i * 2.4; g.fillStyle = i % 2 ? 'rgba(255,255,210,.45)' : 'rgba(70,35,0,.35)'; g.beginPath(); g.arc(Math.cos(a) * d, Math.sin(a) * d, coreR * 0.09 + 0.6, 0, TAU); g.fill(); }
  }
  g.restore();
}
const green = (r, l = 1) => `rgb(${c255(r.range(0.24, 0.42) * l)},${c255(r.range(0.45, 0.62) * l)},${c255(r.range(0.1, 0.2) * l)})`;
function stem(g, r, x0, x1, y1, w = 4) { g.strokeStyle = green(r, 0.85); g.lineWidth = w; g.beginPath(); g.moveTo(x0, 254); g.quadraticCurveTo(x0, (254 + y1) / 2, x1, y1); g.stroke(); }
function meadowBase(g, r) {
  for (let i = 0; i < 16; i++) {
    const x = r.range(50, 206), h = r.range(50, 120), b = r.range(-34, 34); g.fillStyle = green(r, r.range(0.7, 1.1));
    g.beginPath(); g.moveTo(x - 5, 255); g.quadraticCurveTo(x + b * 0.2 - 3, 255 - h * 0.6, x + b, 255 - h); g.quadraticCurveTo(x + b * 0.3 + 5, 255 - h * 0.5, x + 5, 255); g.fill();
  }
}
const meadow = (draw, n, lo, hi) => (g, r) => {
  meadowBase(g, r); const heads = [];
  for (let i = 0; i < n; i++) { const x = 40 + (i + 0.5) * 176 / n + r.range(-10, 10), y = r.range(lo, hi); stem(g, r, 128 + (x - 128) * 0.35, x, y); heads.push([x, y]); }
  heads.forEach(([x, y]) => draw(g, r, x, y));
};
function speckle(g, r, n, cols, lo, hi) { for (let i = 0; i < n; i++) { g.fillStyle = r.pick(cols); g.globalAlpha = r.range(0.15, 0.6); g.beginPath(); g.ellipse(r() * 256, r() * 256, r.range(lo, hi), r.range(lo, hi), r() * 3, 0, TAU); g.fill(); } g.globalAlpha = 1; }

const DRAW = {
  oak: (g, r) => cluster(g, r, 'oval', { n: 40, len: 128, wid: 0.62 }),
  maple: (g, r) => cluster(g, r, 'maple', { n: 30, len: 142, wid: 1.0 }),
  birch: (g, r) => cluster(g, r, 'round', { n: 54, len: 86, wid: 0.62, spread: 1.12 }),
  box: (g, r) => cluster(g, r, 'round', { n: 96, len: 64, wid: 0.62, spread: 1.2, minShade: 0.32 }),
  spruce: (g, r) => {
    const needles = (x, y, a, l, s) => { // a side twig covered with needles
      const n = Math.round(l / 5), rn = r();
      for (let i = 0; i < n; i++) {
        const t = i / n, px = x + Math.sin(a) * l * t, py = y - Math.cos(a) * l * t;
        for (const sd of [-1, 1]) {
          const na = a + sd * r.range(0.6, 0.95), nl = r.range(20, 27) * (1.05 - t * 0.45);
          g.strokeStyle = data(s * (0.55 + 0.55 * t) * r.range(0.85, 1.1), rn); g.lineWidth = 3.4; g.beginPath(); g.moveTo(px, py); g.lineTo(px + Math.sin(na) * nl, py - Math.cos(na) * nl); g.stroke();
        }
      }
      g.strokeStyle = data(s * 0.5, rn, 0.6); g.lineWidth = 2.5; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.sin(a) * l * 0.8, y - Math.cos(a) * l * 0.8); g.stroke();
    };
    g.lineCap = 'round';
    for (let i = 0; i < 13; i++) {
      const t = i / 12, y = 494 - t * 400, len = 205 * (1 - t * 0.72) * (0.2 + 0.8 * Math.min(1, t * 3.2) ** 0.7);
      for (const sd of [-1, 1]) needles(256, y, sd * r.range(0.86, 1.08), len * r.range(0.88, 1.05), r.range(0.55, 0.85) * (0.75 + 0.35 * t));
    }
    needles(256, 500, 0, 470, 0.95);
  },
  pine: (g, r) => {
    g.lineCap = 'round';
    for (let k = 0; k < 15; k++) {
      const t = k / 14, a = k * 2.4, d = 150 * (1 - t) ** 0.7, cx = 256 + Math.sin(a) * d, cy = 256 + Math.cos(a) * d, rn = r(), s = 0.42 + 0.5 * t;
      for (let i = 0; i < 58; i++) {
        const na = r() * TAU, l = r.range(60, 98), q = Math.min(1, (250 - Math.hypot(cx + Math.sin(na) * l - 256, cy + Math.cos(na) * l - 256)) / 30 + 1);
        g.strokeStyle = data(s * r.range(0.7, 1.15), rn); g.lineWidth = 3.6; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.sin(na) * l * Math.max(0.3, q), cy + Math.cos(na) * l * Math.max(0.3, q)); g.stroke();
      }
      g.fillStyle = data(s * 0.6, rn, 0.8); g.beginPath(); g.arc(cx, cy, 6, 0, TAU); g.fill();
    }
  },
  willow: (g, r) => {
    for (const [x0, h, s0] of [[70, 440, 0.55], [186, 470, 0.6], [128, 500, 0.8]]) {
      const wob = r.range(-14, 14), px = (t) => x0 + Math.sin(t * 5 + x0) * 8 + wob * t;
      g.strokeStyle = data(0.55, 0.3, 0.3); g.lineWidth = 3; g.beginPath(); for (let t = 0; t <= 1; t += 0.1) g.lineTo(px(t), 4 + t * h * 0.94); g.stroke();
      for (let i = 0; i < 38; i++) { const t = i / 38, sd = i % 2 ? 1 : -1; leaf(g, 'narrow', px(t), 4 + t * h * 0.94, Math.PI + sd * r.range(-0.75, -0.3), 62 * (1 - t * 0.35) * r.range(0.8, 1.1), 15, s0 * r.range(0.8, 1.2), r()); }
    }
  },
  reeds: (g, r) => {
    for (let i = 0; i < 17; i++) blade(g, r.range(50, 206), 511, r.range(240, 470), r.range(10, 17), r.range(-60, 60), r.range(0.55, 1), r(), 0, 128);
    for (const [x, y] of [[84, 60], [128, 16], [170, 90]]) {
      g.strokeStyle = data(0.75, 0.4, 0.25); g.lineWidth = 5; g.beginPath(); g.moveTo(128 + (x - 128) * 0.3, 511); g.quadraticCurveTo(x, 300, x, y); g.stroke();
      g.lineCap = 'round'; g.strokeStyle = data(0.5, 0.5, 1); g.lineWidth = 17; g.beginPath(); g.moveTo(x, y + 34); g.lineTo(x, y + 104); g.stroke();
      g.strokeStyle = data(0.75, 0.5, 1); g.lineWidth = 5; g.beginPath(); g.moveTo(x - 3, y + 34); g.lineTo(x - 3, y + 100); g.stroke();
    }
  },
  blossom: (g, r) => {
    for (let i = 0; i < 12; i++) { const a = r() * TAU, d = r.range(90, 170); g.fillStyle = green(r, 1.1); g.save(); g.translate(256 + Math.sin(a) * d, 256 - Math.cos(a) * d); g.rotate(a); g.beginPath(); g.ellipse(0, -30, 15, 38, 0, 0, TAU); g.fill(); g.restore(); }
    const n = 52;
    for (let i = 0; i < n; i++) { const t = i / n, a = i * 2.4 + r.range(-0.3, 0.3), d = 212 * Math.sqrt(1 - t) * r.range(0.85, 1.03), l = 236 + 19 * t; flower5(g, 256 + Math.sin(a) * d, 256 - Math.cos(a) * d, r.range(38, 52), r() * 6, `rgb(${l | 0},${l * 0.97 | 0},${l * 0.98 | 0})`, `rgb(${l | 0},${l * 0.84 | 0},${l * 0.88 | 0})`, '#f0b860', 'rgba(225,150,170,.35)'); if (i % 7 === 0) { g.save(); g.translate(256 + Math.sin(a + 0.5) * d, 256 - Math.cos(a + 0.5) * d); g.rotate(a); g.fillStyle = green(r, 1.35); g.beginPath(); g.ellipse(0, -14, 9, 26, 0, 0, TAU); g.fill(); g.restore(); } }
  },
  twig: (g, r) => {
    g.lineCap = 'round';
    const br = (x, y, a, l, w, d) => {
      const n = 4; let px = x, py = y, an = a;
      for (let i = 0; i < n; i++) {
        const x1 = px + Math.sin(an) * l / n, y1 = py - Math.cos(an) * l / n; g.strokeStyle = `hsl(28,14%,${46 + d * 9}%)`; g.lineWidth = Math.max(3.2, w * (1 - i / n * 0.55)); g.beginPath(); g.moveTo(px, py); g.lineTo(x1, y1); g.stroke(); px = x1; py = y1; an += r.range(-0.14, 0.14);
        if (d < 3 && (d || i > 0 || true)) for (const s of [-1, 1]) if (r.chance([0.85, 0.5, 0.3][d])) br(px, py, an + s * r.range(0.45, 0.85), l * r.range(0.42, 0.6) * (1 - i * 0.1), w * 0.55, d + 1);
      }
    };
    br(256, 510, 0, 420, 13, 0);
  },
  grass: (g, r) => { for (let i = 0; i < 46; i++) { const x = r.range(70, 442), e = 1 - Math.abs(x - 256) / 250; blade(g, x, 256, r.range(90, 235) * (0.55 + 0.45 * e), r.range(13, 20), r.range(-52, 52) + (x - 256) * 0.16, r.range(0.55, 1), r()); } },
  tall: (g, r) => {
    for (let i = 0; i < 40; i++) { const x = r.range(80, 432); blade(g, x, 256, r.range(110, 225), r.range(9, 14), r.range(-60, 60) + (x - 256) * 0.2, r.range(0.55, 1), r(), r.chance(0.2) ? 0.35 : 0); }
    for (let i = 0; i < 5; i++) {
      const x = r.range(130, 382), tx = x + r.range(-40, 40) + (x - 256) * 0.2, ty = r.range(12, 60); g.strokeStyle = data(0.85, 0.5, 0.5); g.lineWidth = 3; g.beginPath(); g.moveTo(x, 256); g.quadraticCurveTo(x, 130, tx, ty); g.stroke();
      for (let k = 0; k < 9; k++) { g.fillStyle = data(1, 0.6, 0.42); g.beginPath(); g.ellipse(tx + (k % 2 ? 5 : -5), ty + k * 6, 4.5, 8, k % 2 ? 0.5 : -0.5, 0, TAU); g.fill(); }
    }
  },
  fern: (g, r) => {
    g.strokeStyle = data(0.6, 0.4, 0.4); g.lineWidth = 5; g.beginPath(); g.moveTo(128, 510); g.lineTo(128, 20); g.stroke();
    for (let i = 0; i < 25; i++) { const t = i / 25, y = 480 - t * 465, l = 116 * Math.sin(Math.min(1, t * 2.2 + 0.25) * Math.PI / 2) * (1 - t * 0.88); for (const s of [-1, 1]) leaf(g, 'narrow', 128, y, s * r.range(1.05, 1.25), l, 24 * (1 - t * 0.5), 0.55 + 0.4 * t + r.range(-0.08, 0.08), r()); }
  },
  ivy: (g, r) => cluster(g, r, 'maple', { n: 30, len: 62, wid: 1.1, R: 256, spread: 1.1 }),
  herb: (g, r) => cluster(g, r, 'oval', { n: 26, len: 92, wid: 0.5, R: 256 }),
  mfDaisy: meadow((g, r, x, y) => { g.save(); g.translate(x - 128 * 0.2, y - 128 * 0.2); g.scale(0.2, 0.2); head(g, 12, 122, 30, '#ffffff', '#cfd6e0', '#f3b71c', 40); g.restore(); }, 6, 32, 110),
  mfPoppy: meadow((g, r, x, y) => { flower5(g, x, y, 34, r() * 6, '#e8361f', '#7a0c10', '#241018'); }, 4, 40, 110),
  mfBlue: meadow((g, r, x, y) => { g.save(); g.translate(x - 25.6, y - 25.6); g.scale(0.2, 0.2); head(g, 11, 122, 26, '#6d86f5', '#3b3aa8', '#5a2f91', 34, 2); g.restore(); }, 5, 32, 115),
  mfYellow: meadow((g, r, x, y) => { flower5(g, x, y, r.range(20, 27), r() * 6, '#ffd62a', '#ef9a10', '#b87408'); }, 7, 28, 120),
  daisy: (g, r) => head(g, 14, 124, 27, '#ffffff', '#c9cfdd', '#f2ae17', 36, 1, r),
  rose: (g, r) => {
    g.save(); g.translate(128, 128);
    [[122, 6, 0.8], [98, 6, 0.9], [74, 5, 0.98], [50, 4, 0.92], [28, 3, 0.8]].forEach(([R, n, l], k) => {
      for (let i = 0; i < n; i++) {
        g.save(); g.rotate(i * TAU / n + k * 0.7 + r.range(-0.1, 0.1)); const gr = g.createRadialGradient(0, -R * 0.45, R * 0.1, 0, -R * 0.45, R * 0.62);
        const a = c255(l * 0.66), b = c255(l); gr.addColorStop(0, `rgb(${a},${a},${a})`); gr.addColorStop(1, `rgb(${b},${b},${b})`); g.fillStyle = gr;
        g.beginPath(); g.ellipse(0, -R * 0.5, R * 0.6, R * 0.5, 0, 0, TAU); g.fill(); g.strokeStyle = 'rgba(70,20,40,.34)'; g.lineWidth = 2.2; g.stroke(); g.restore();
      }
    }); g.restore();
  },
  pansy: (g) => {
    g.save(); g.translate(128, 124);
    const p = (x, y, rx, ry, a, c) => { g.save(); g.rotate(a); g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, TAU); g.fillStyle = c; g.fill(); g.strokeStyle = 'rgba(40,20,60,.35)'; g.lineWidth = 2; g.stroke(); g.restore(); };
    p(0, -62, 56, 58, -0.55, '#d6d0e0'); p(0, -62, 56, 58, 0.55, '#d6d0e0'); p(0, -58, 52, 54, -1.75, '#fff'); p(0, -58, 52, 54, 1.75, '#fff'); p(0, 56, 66, 62, 0, '#fff');
    g.fillStyle = 'rgba(40,14,66,.9)'; for (const [a, l] of [[Math.PI, 62], [-1.8, 48], [1.8, 48]]) { g.save(); g.rotate(a); petal(g, l, 26); g.fill(); g.restore(); }
    g.fillStyle = '#ffd22e'; g.beginPath(); g.arc(0, 2, 14, 0, TAU); g.fill(); g.restore();
  },
  sunflower: (g, r) => head(g, 18, 125, 22, '#ffce1f', '#e88a08', '#5b3210', 56, 2, r),
  aster: (g, r) => head(g, 20, 124, 18, '#ffffff', '#b9a9b8', '#f0a81e', 24, 3, r),
  tulip: (g) => { // side view of the cup, bottom = stem
    const p = (x, w, c0, c1, top) => { const gr = g.createLinearGradient(0, 256, 0, top); gr.addColorStop(0, c0); gr.addColorStop(1, c1); g.fillStyle = gr; g.beginPath(); g.moveTo(128, 255); g.bezierCurveTo(x - w * 1.3, 235, x - w * 1.15, 90, x, top); g.bezierCurveTo(x + w * 1.15, 90, x + w * 1.3, 235, 128, 255); g.fill(); g.strokeStyle = 'rgba(80,20,30,.3)'; g.lineWidth = 3; g.stroke(); };
    p(74, 62, '#a9a08c', '#dcdcdc', 14); p(182, 62, '#a9a08c', '#dcdcdc', 14); p(128, 70, '#c9c0a0', '#ffffff', 8);
  },
  hydrangea: (g, r) => { for (let i = 0; i < 27; i++) { const t = i / 27, a = i * 2.4, d = 92 * Math.sqrt(1 - t * 0.98), l = 150 + 105 * t; flower5(g, 128 + Math.sin(a) * d, 128 - Math.cos(a) * d, 35, r() * 6, `rgb(${l | 0},${l | 0},${l | 0})`, `rgb(${l * 0.62 | 0},${l * 0.6 | 0},${l * 0.66 | 0})`, '#fbf6d0'); } },
  lavender: (g, r) => {
    for (const [x, y0] of [[70, 40], [128, 8], [188, 52]]) {
      g.strokeStyle = green(r, 1.1); g.lineWidth = 6; g.beginPath(); g.moveTo(128 + (x - 128) * 0.4, 255); g.lineTo(x, y0 + 20); g.stroke();
      for (let i = 0; i < 26; i++) { const t = i / 26, l = 150 + 105 * r(); g.fillStyle = `rgb(${l | 0},${l * 0.93 | 0},${l | 0})`; g.beginPath(); g.ellipse(x + r.range(-1, 1) * 17 * (0.45 + t * 0.55), y0 + 8 + t * 116, 9, 12, r.range(-0.6, 0.6), 0, TAU); g.fill(); }
    }
  },
  bark: (g, r) => {
    g.fillStyle = '#c4beb6'; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 78; i++) { // vertically periodic ridges
      const x0 = r() * 256, a1 = r.range(2, 8), p1 = r() * 6, dark = r.chance(0.55); g.strokeStyle = dark ? `rgba(70,56,46,${r.range(0.15, 0.5)})` : `rgba(235,226,212,${r.range(0.2, 0.6)})`; g.lineWidth = r.range(1.5, dark ? 7 : 5);
      for (const ox of [-256, 0, 256]) { g.beginPath(); for (let y = 0; y <= 256; y += 16) g.lineTo(x0 + ox + Math.sin(y / 256 * TAU + p1) * a1 + Math.sin(y / 256 * TAU * 3 + p1 * 2) * a1 * 0.35, y); g.stroke(); }
    }
    for (let i = 0; i < 40; i++) { g.strokeStyle = 'rgba(50,40,34,.5)'; g.lineWidth = r.range(1, 2.5); const x = r() * 256, y = r() * 256; g.beginPath(); g.moveTo(x, y); g.lineTo(x + r.range(8, 22), y + r.range(-5, 5)); g.stroke(); }
  },
  birchbark: (g, r) => {
    g.fillStyle = '#efebe2'; g.fillRect(0, 0, 256, 256); speckle(g, r, 60, ['#d6cfc2', '#fffdf8', '#cdbfae'], 6, 22);
    for (let i = 0; i < 34; i++) { g.fillStyle = `rgba(40,36,34,${r.range(0.5, 0.95)})`; g.beginPath(); g.ellipse(r() * 256, r() * 256, r.range(6, 26), r.range(1.2, 3.6), r.range(-0.08, 0.08), 0, TAU); g.fill(); }
    for (let i = 0; i < 4; i++) { g.fillStyle = 'rgba(34,30,30,.9)'; const x = r() * 256, y = r.range(40, 216); g.beginPath(); g.moveTo(x - 24, y); g.quadraticCurveTo(x, y - 34, x + 24, y); g.quadraticCurveTo(x, y + 10, x - 24, y); g.fill(); }
  },
  stone: (g, r) => {
    g.fillStyle = '#d2cdc6'; g.fillRect(0, 0, 256, 256); speckle(g, r, 420, ['#f6f1ea', '#a49d96', '#8c8580', '#e4dccd'], 2, 13); g.lineCap = 'round';
    for (let i = 0; i < 7; i++) { g.strokeStyle = 'rgba(84,76,72,.45)'; g.lineWidth = r.range(1, 2.4); let x = r() * 256, y = r() * 256, a = r() * 6; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 6; k++) { a += r.range(-0.7, 0.7); x += Math.cos(a) * 16; y += Math.sin(a) * 16; g.lineTo(x, y); } g.stroke(); }
  },
  soil: (g, r) => { g.fillStyle = '#5a3f2b'; g.fillRect(0, 0, 256, 256); speckle(g, r, 700, ['#3a271a', '#7b5a3f', '#4a3222', '#8d6b4c'], 2, 8); },
  leaf1: (g) => leaf(g, 'oak', 128, 246, 0, 236, 190, 0.85, 0.5),
  leaf2: (g) => leaf(g, 'maple', 128, 246, 0, 236, 236, 0.85, 0.5),
  petal: (g) => { g.translate(128, 246); petal(g, 230, 120); const gr = g.createLinearGradient(0, 0, 0, -230); gr.addColorStop(0, '#d8b0b8'); gr.addColorStop(1, '#fff'); g.fillStyle = gr; g.fill(); },
  blade: (g) => leaf(g, 'oval', 64, 254, 0, 250, 100, 0.72, 0.5),
  solid: (g) => { g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 256); },
};
const DATA_TILES = new Set(['oak', 'maple', 'birch', 'box', 'spruce', 'pine', 'willow', 'reeds', 'grass', 'tall', 'fern', 'ivy', 'herb', 'leaf1', 'leaf2', 'blade']);

let cached = null;
export function foliageAtlas(size = 2048) {
  if (cached) return cached;
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = size; return c; };
  const a = mk(), g = a.getContext('2d', { willReadFrequently: true }), k = size / S;
  const b = mk(), h = b.getContext('2d', { willReadFrequently: true });
  for (const [name, [x, y, w, t]] of Object.entries(TILES)) {
    g.save(); g.setTransform(k, 0, 0, k, x * U * k, y * U * k); g.beginPath(); g.rect(0, 0, w * U, t * U); g.clip(); DRAW[name](g, rng('atlas' + name)); g.restore();
    // opaque backdrop so that filtered edges never pick up black
    h.setTransform(k, 0, 0, k, 0, 0); h.fillStyle = DATA_TILES.has(name) ? data(0.45, 0.5) : name === 'twig' ? '#8c8078' : name.startsWith('mf') ? '#5d8a2a' : name === 'lavender' ? '#b4a8b8' : '#d8d2d2';
    h.fillRect(x * U, y * U, w * U, t * U);
  }
  h.setTransform(1, 0, 0, 1, 0, 0);
  for (const o of [[3, 0], [-3, 0], [0, 3], [0, -3], [1.5, 1.5], [-1.5, -1.5], [0, 0]]) h.drawImage(a, o[0] * k, o[1] * k);
  const A = g.getImageData(0, 0, size, size).data, img = h.getImageData(0, 0, size, size), B = img.data;
  for (let i = 3; i < A.length; i += 4) B[i] = A[i];
  const tex = new THREE.DataTexture(new Uint8Array(B.buffer), size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true; tex.anisotropy = 4; tex.needsUpdate = true;
  tex.userData = { size };
  a.width = a.height = 0; b.width = b.height = 0;
  return (cached = tex);
}
