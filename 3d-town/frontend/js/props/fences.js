/** Fence bays (each carries its left post) and garden gates. Bays are built at nominal length and stretched/sheared along the terrain. */
import { def } from './registry.js';
import { wood, stone, iron, paint, plain } from './kit.js';
import { T, planks, course, lantern } from './parts.js';
export const BAY = { wood: 1.7, picket: 1.5, stone: 1.4, iron: 1.7 };
const PICK = [paint('#f1ebdc', { d: 1 }), wood('#a9713f'), paint('#e9e0c8', { d: 1 }), paint('#7f9c86', { d: 1 })];
const RAIL = [T.oak, wood('#7c5133'), wood('#a06a3c')];

function post(k, kind, x, h, v, tall = 0.1) {
  if (kind === 'wood') { k.box(0.13, h + tall, 0.13, v === 1 ? T.oak : T.oakD, { at: [x, -0.12, 0], irr: 0.014, keep: true }).box(0.17, 0.05, 0.17, v === 1 ? T.oak : T.oakD, { at: [x, h + tall - 0.13, 0], b: 0.012 }).box(0.13, 0.05, 0.13, T.oakD, { at: [x, h + tall - 0.085, 0], tx: 0.25, tz: 0.25, b: 0 }); }
  else if (kind === 'picket') { k.box(0.1, h + tall + 0.02, 0.1, PICK[v], { at: [x, -0.1, 0], keep: true }).box(0.14, 0.035, 0.14, PICK[v], { at: [x, h + tall - 0.08, 0] }).sphere(k.lod < 2 ? 0.05 : 0.001, PICK[v], { at: [x, h + tall - 0.01, 0], seg: 8, rings: 5 }); }
  else if (kind === 'iron') { k.box(0.26, h * 0.96, 0.26, T.stone, { at: [x, -0.05, 0], irr: 0.02, keep: true }).box(0.33, 0.07, 0.33, T.stoneL, { at: [x, h * 0.91, 0], b: 0.015 }).sphere(0.095, T.stoneL, { at: [x, h * 0.91 + 0.15, 0], seg: 10, rings: 6 }); }
  else { k.box(0.42, h + 0.16, 0.42, T.stoneW, { at: [x, -0.1, 0], irr: 0.035, b: 0.03, keep: true }).box(0.5, 0.08, 0.5, T.stoneL, { at: [x, h + 0.05, 0], b: 0.022, irr: 0.015 }).box(0.3, 0.07, 0.3, T.stoneL, { at: [x, h + 0.13, 0], tx: 0.5, tz: 0.5, b: 0.01 }); }
}
function bay(k, kind, h, v, broken, seed) {
  const L = BAY[kind], X = L / 2; k.aoH = 0.35;
  if (kind !== 'stone') post(k, kind, -X, h, v);
  if (kind === 'wood') {
    const n = h > 0.95 ? 3 : 2; for (let i = 0; i < n; i++) { const y = h * (n === 3 ? [0.22, 0.52, 0.82] : [0.34, 0.76])[i], d = (k.R() - 0.5) * 0.035; if (broken && i === n - 1) { k.bar([-X + 0.02, y, 0.02], [X * 0.35, 0.05, 0.09], 0.045, 0.1, RAIL[v % 3], { keep: true }); continue; } if (broken && i === 0) { k.bar([-X, y, 0], [-X * 0.25, y - 0.03, 0.02], 0.045, 0.1, RAIL[v % 3], { keep: true }); continue; } k.bar([-X, y + d, 0.0], [X, y - d, 0.0], 0.05, 0.105, RAIL[v % 3], { irr: 0.012, keep: true }); }
    if (!broken && k.lod < 2) k.box(0.07, h * 0.86, 0.045, RAIL[v % 3], { at: [0, 0.06, 0.045], irr: 0.012 });
  } else if (kind === 'picket') {
    for (const y of [h * 0.26, h * 0.7]) k.box(L, 0.07, 0.03, PICK[v], { at: [0, y, -0.03], keep: true }); const n = k.far ? 4 : [9, 9, 5][k.lod], w = k.far ? 0.21 : k.lod === 2 ? 0.17 : 0.1;
    for (let i = 0; i < n; i++) { if (broken && (i === 3 || i === 4 || i === 6)) continue; const x = -X + 0.09 + ((i + 0.5) * (L - 0.1)) / n, hh = h - 0.03 + (v === 1 ? (k.R() - 0.5) * 0.05 : 0.05 * Math.sin((i / (n - 1)) * Math.PI)); if (k.lod === 2) k.box(w, hh - 0.04, 0.022, PICK[v], { at: [x, 0.04, 0], tx: 0.55, keep: true }); else k.slab([[-w / 2, 0], [w / 2, 0], [w / 2, hh - 0.07], [0, hh], [-w / 2, hh - 0.07]], 0.022, PICK[v], { at: [x, 0.04, 0], rot: [0, 0, broken && i === 5 ? 0.22 : (k.R() - 0.5) * 0.015], keep: true }); }
    if (broken) k.slab([[-0.05, 0], [0.05, 0], [0.05, h - 0.1], [0, h - 0.03], [-0.05, h - 0.1]], 0.022, PICK[v], { at: [-0.1, 0.02, 0.22], rot: [-Math.PI / 2 + 0.05, 0, 1.2] });
  } else if (kind === 'iron') {
    const I = T.iron; for (const y of [0.1, h * 0.8]) k.box(L, 0.035, 0.03, I, { at: [0, y, 0], keep: true }); k.box(L, 0.1, 0.2, T.stoneL, { at: [0, -0.04, 0], keep: true }); const n = [10, 10, 5][k.lod];
    for (let i = 0; i < n; i++) { if (broken && i > 3 && i < 7) continue; const x = -X + 0.2 + ((i + 0.3) * (L - 0.3)) / n; k.rod([x, 0.06, 0], [x, h * 0.95, 0], 0.011, I, { seg: 5, keep: true }); if (k.lod < 2) k.cyl(0.022, 0.001, 0.09, I, { at: [x, h * 0.93, 0], seg: 4, b: 0, keep: !k.lod }); if (!k.lod && i % 2 === 0 && i < n - 1) k.hoop(0.03, 0.045, 0.012, I, { at: [x + (L - 0.3) / n / 2 + 0.03, h * 0.7, -0.006], rot: [Math.PI / 2, 0, 0], seg: 10, b: 0 }); }
    if (broken) k.rod([-0.1, 0.03, 0.25], [0.3, 0.05, 0.6], 0.012, I);
  } else {
    if (k.lod === 2) return void k.box(L, h, 0.34, T.stone, { at: [0, -0.05, 0], keep: true });
    const rows = Math.max(2, Math.round(h / 0.24)); k.box(L - 0.02, h - 0.12, 0.2, T.stoneD, { at: [0, -0.05, 0], b: 0 }); const top = h - 0.09;
    for (let j = 0; j < rows; j++) { const rh = (top + 0.08) / rows, n = 3 + ((j + seed) % 2), off = 0; let x = -X; const ws = Array.from({ length: n }, () => 0.7 + k.R() * 0.7), sum = ws.reduce((a, b) => a + b); for (let i = 0; i < n; i++) { const w = (ws[i] / sum) * L; if (!(broken && j >= rows - 1 && i > 0 && i < n - 1)) k.box(w - 0.012, rh - 0.01, 0.34 + (k.R() - 0.5) * 0.05, [T.stone, T.stoneW, T.stoneD][Math.floor(k.R() * 3)], { at: [x + w / 2, -0.08 + j * rh, (k.R() - 0.5) * 0.02], irr: 0.03, b: 0.028, keep: true }); x += w; } }
    const m = 3; for (let i = 0; i < m; i++) if (!(broken && i === 1)) k.box(L / m - 0.01, 0.1, 0.42, T.stoneL, { at: [-X + (L / m) * (i + 0.5), top - 0.01, 0], irr: 0.022, b: 0.025, keep: true }); if (broken) for (let i = 0; i < 3; i++) k.rock(0.11, T.stone, { at: [-0.25 + i * 0.22, 0.07, 0.3 + (i % 2) * 0.1] });
    if (!k.lod && seed === 1) for (let i = 0; i < 7; i++) k.leaf([-0.4 + i * 0.13, h * 0.1 + 0.02, 0.17], [k.R() - 0.5, 1, 0.8], 0.16, 0.05, plain('#6f9f45', { sway: 0.03, j: 0.15 }), { double: true });
  }
}
for (const kind of Object.keys(BAY)) {
  def('fence_' + kind, (k, p) => bay(k, kind, p.h, p.col || 0, p.broken, p.v), { variants: 3, internal: true });
  def('fencepost_' + kind, (k, p) => post(k, kind, 0, p.h, p.col || 0), { internal: true });
  // leaves stand open towards −z, out of the way of the path
  def('gate_' + kind, (k, p) => {
    const W = p.w / 2, h = p.h, col = p.col || 0; for (const s of [-1, 1]) post(k, kind, s * (W + 0.02), h, col, 0.28);
    const lw = Math.min(0.95, W * 0.82), hh = h * 0.95;
    for (const s of [-1, 1]) k.g([s * (W - (kind === 'stone' ? 0.16 : 0.03)), 0, -0.06], [0, s > 0 ? Math.PI / 2 + 0.12 : Math.PI / 2 - 0.12, 0], () => { // leaf along +x → towards −z
      if (kind === 'iron' || kind === 'stone') { const I = T.iron; k.box(0.04, hh, 0.04, I, { at: [0.03, 0.06, 0], keep: true }).box(0.04, hh * 0.86, 0.04, I, { at: [lw, 0.06, 0], keep: true }); for (const y of [0.1, hh * 0.8]) k.box(lw, 0.035, 0.03, I, { at: [lw / 2, y, 0], keep: true }); for (let i = 1; i < 7; i++) k.rod([(i * lw) / 7, 0.1, 0], [(i * lw) / 7, hh * (0.92 + 0.12 * Math.sin((i / 7) * Math.PI)), 0], 0.011, I, { seg: 5 }); k.hoop(0.07, 0.09, 0.015, I, { at: [lw / 2, hh * 0.45, -0.007], rot: [Math.PI / 2, 0, 0], seg: 12 }); return; }
      const M = kind === 'picket' ? PICK[col] : RAIL[col % 3]; for (const y of [hh * 0.2, hh * 0.68]) k.box(lw, 0.07, 0.03, M, { at: [lw / 2 + 0.02, y, -0.02], keep: true }); k.bar([0.06, hh * 0.22, -0.022], [lw - 0.02, hh * 0.72, -0.022], 0.03, 0.06, M); const n = k.lod === 2 ? 4 : 7; for (let i = 0; i < n; i++) { const w = (lw / n) * (k.lod === 2 ? 0.85 : 0.74), q = hh - 0.03 - 0.1 * Math.sin((i / (n - 1)) * Math.PI) * (kind === 'picket' ? 1 : -0.6); if (k.lod === 2) k.box(w, q, 0.024, M, { at: [0.04 + ((i + 0.5) * lw) / n, 0.06, 0.008], tx: 0.6, keep: true }); else k.slab([[-w / 2, 0], [w / 2, 0], [w / 2, q - 0.05], [0, q], [-w / 2, q - 0.05]], 0.024, M, { at: [0.04 + ((i + 0.5) * lw) / n, 0.06, 0.008], keep: true }); } for (const y of [hh * 0.23, hh * 0.71]) k.box(0.2, 0.03, 0.012, T.iron, { at: [0.1, y, 0.024] });
    });
  }, { internal: true });
}
