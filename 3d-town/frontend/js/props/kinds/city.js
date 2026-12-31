/** Big-city street furniture: lamps and masts, tram / trolley stops and wires, metro pavilion, kiosks, signals, billboards, garages. */
import { def, KINDS } from '../registry.js';
import { stone, iron, paint, plain, glow, glass, cloth, mat } from '../kit.js';
import { T, planks } from '../parts.js';
import { awning } from './street.js';

const PI = Math.PI;
const GRAPH = iron('#3b4149', { m: 0.3, r: 0.45 }), GRAN = stone('#8d8a88'), GRANL = stone('#bdb9b2'), GRAND = stone('#5f5d60'), GLASS = glass('#b9d6dc'), OPAL = glow('#ffe3b4', 0.7), OPALOFF = plain('#d8d4c8', { r: 0.3 }), BLUE = paint('#1f5fa8'), WHITE = paint('#f1efe8');
const STRIP = glow('#ffefcf', 0.6);

// ---------------------------------------------------------------- light
def('lamp_city', (k, p) => { // cast-iron candelabrum of the centre: two arms with opal globes and a finial
  const B = p.broken, H = 4.5, G = B ? OPALOFF : OPAL;
  k.box(0.4, 0.1, 0.4, GRAN, { at: [0, 0, 0], b: 0.015 });
  k.lathe([[0.19, 0.1], [0.19, 0.18], [0.14, 0.24], [0.12, 0.55], [0.15, 0.62], [0.1, 0.72], [0.065, 1.1], [0.05, H - 0.5], [0.075, H - 0.44], [0.055, H - 0.34], [0.04, H + 0.1], [0.07, H + 0.16], [0.03, H + 0.26], [0, H + 0.42]], T.iron, { seg: 12, crease: 0.5, keep: true });
  if (!k.lod) k.ring(8, () => k.box(0.018, 0.3, 0.02, T.iron, { at: [0, 0.25, 0.128], tz: 0.7 }));
  for (const s of [-1, 1]) {
    k.tube([[s * 0.04, H - 0.38, 0], [s * 0.32, H - 0.62, 0], [s * 0.6, H - 0.5, 0], [s * 0.66, H - 0.24, 0]], 0.024, T.iron, { curve: 5, seg: 6, keep: true });
    if (!k.lod) k.tube([[s * 0.05, H - 0.72, 0], [s * 0.2, H - 0.76, 0], [s * 0.28, H - 0.66, 0], [s * 0.2, H - 0.6, 0]], 0.013, T.iron, { curve: 5, seg: 5 });
    k.g([s * 0.66, H - 0.26, 0], [0, 0, B && s > 0 ? -0.35 : 0], () => { k.lathe([[0.03, 0], [0.1, 0.05], [0.115, 0.09], [0.09, 0.1]], T.iron, { seg: 10 }).sphere(0.18, G, { at: [0, 0.25, 0], seg: 14, rings: 8, keep: true }).lathe([[0.07, 0.41], [0.05, 0.46], [0, 0.54]], T.iron, { seg: 8 }); });
  }
  k.light([0, H - 0.02, 0], { range: 13, intensity: 1.25, halo: 0.6 }); for (const s of [-1, 1]) k.light([s * 0.66, H, 0], { range: 0.1, intensity: 0.02, halo: 1 });
}, { lamp: true, broken: true });

/** Tapered steel mast with optional lamp arm and wire bracket (both towards +z = the road). */
function mast(k, p, lamp) {
  const H = lamp ? 7.6 : 6.9, arm = p.arm ?? 1.9, y = 6.1;
  k.lathe([[0.17, 0], [0.17, 0.05], [0.13, 0.06], [0.125, 0.9], [0.11, 0.93], [0.06, H]], GRAPH, { seg: 10, crease: 0.4, keep: true }); if (!k.lod) k.box(0.1, 0.32, 0.02, T.ironL, { at: [0, 0.45, 0.118] });
  if (lamp) {
    k.tube([[0, H - 0.5, 0], [0, H + 0.05, 0.12], [0, H + 0.16, arm * 0.5], [0, H + 0.17, arm - 0.2]], 0.036, GRAPH, { curve: 6, seg: 7, keep: true });
    k.box(0.26, 0.07, 0.66, GRAPH, { at: [0, H + 0.13, arm + 0.05], rot: [0.05, 0, 0], tx: 0.8, tz: 0.9, keep: true }).box(0.2, 0.02, 0.5, p.broken ? T.lampOff : STRIP, { at: [0, H + 0.115, arm + 0.06], rot: [0.05, 0, 0], keep: true });
    k.light([0, H - 0.1, arm], { range: 15, intensity: 1.35, halo: 0.8 });
  } else k.sphere(0.075, GRAPH, { at: [0, H, 0], seg: 8 });
  const w = p.wire ?? (lamp ? 0 : 3); if (w) { // bracket: the contact wire hangs at z = w, 5.75 m up
    k.tube([[0, y, 0], [0, y + 0.05, w + 0.25]], 0.028, GRAPH, { seg: 6, keep: true }).tube([[0, y + 0.72, 0], [0, y + 0.08, w * 0.8]], 0.012, T.ironL, { seg: 4, keep: k.lod < 2 }); if (w > 4) k.tube([[0, y + 0.72, 0], [0, y + 0.06, w * 0.42]], 0.01, T.ironL, { seg: 4 }); k.hoop(0.085, 0.1, 0.05, GRAPH, { at: [0, y - 0.02, 0], seg: 10 });
    for (const z of p.trolley ? [w - 0.3, w + 0.3] : [w]) k.lathe([[0.012, -0.32], [0.012, -0.2], [0.045, -0.18], [0.03, -0.13], [0.045, -0.1], [0.03, -0.05], [0.014, -0.03], [0.014, 0.05]], paint('#7d3f2c', { r: 0.3 }), { at: [0, y, z], seg: 8, keep: k.lod < 2 });
  }
}
def('lamp_mast', (k, p) => mast(k, p, true), { lamp: true, broken: true });
def('wire_pole', (k, p) => mast(k, p, false));

/** One span of contact line: unit length along x, stretched by the caller. y 0 = the contact wire. */
function span(k, z, short) {
  const W = plain('#2b2d31', { r: 0.5, j: 0 }), r = k.far ? 0.017 : 0.0095, n = [10, 6, 4][k.lod], y = (u) => (short ? 0.6 : 0.18 + 0.42 * (2 * u - 1) ** 2);
  k.tube([[-0.5, 0, z], [0.5, 0, z]], r * 1.15, W, { seg: 4, keep: true });
  if (!k.far) { k.tube(Array.from({ length: n + 1 }, (_, i) => [i / n - 0.5, y(i / n), z]), r * 0.8, W, { seg: 4, keep: true }); if (k.lod < 2 && !short) for (let i = 1; i < 6; i++) k.sheet((u, v) => [i / 6 - 0.5 + (u - 0.5) * 0.0006, v * y(i / 6), z], 1, 1, W, { double: true, keep: true }); }
}
def('wire_tram', (k, p) => span(k, 0, p.s), { internal: true, bake: true });
def('wire_trolley', (k, p) => { for (const z of [-0.3, 0.3]) span(k, z, p.s); }, { internal: true, bake: true });

// ---------------------------------------------------------------- transport
const VEH = { tram: 'Трамвай', trolley: 'Троллейбус', bus: 'Автобус' };
/** Glass shelter of the city lines; W × D like its collider. */
export function transitStop(k, p, W, D) {
  const t = /trolley/.test(p.kind || '') ? 'trolley' : /bus/.test(p.kind || '') ? 'bus' : 'tram', C = { tram: '#c8402f', trolley: '#1f7a8c', bus: '#1c5fb8' }[t], H = 2.42, zb = -D / 2 + 0.08, X = W / 2 - 0.06, name = p.text || p.name || 'Остановка';
  k.box(W, 0.07, D, GRANL, { b: 0.015 });
  for (const x of [-X, 0, X]) k.box(0.07, H, 0.07, GRAPH, { at: [x, 0.05, zb], keep: true }); for (const s of [-1, 1]) k.box(0.06, H, 0.06, GRAPH, { at: [s * X, 0.05, 0.16], keep: true });
  for (const s of [-1, 1]) k.box(W / 2 - 0.16, 1.85, 0.018, GLASS, { at: [s * W / 4, 0.32, zb], b: 0, keep: true }).box(0.018, 1.85, D * 0.5, GLASS, { at: [s * X, 0.32, (zb + 0.16) / 2], b: 0, keep: true }); if (k.lod < 2) k.box(W - 0.2, 0.05, 0.03, plain('#ffffff', { j: 0 }), { at: [0, 1.3, zb + 0.014], b: 0 });
  k.box(W + 0.1, 0.13, D + 0.2, GRAPH, { at: [0, H + 0.03, 0.04], b: 0.03, keep: true }).box(W, 0.02, 0.16, STRIP, { at: [0, H + 0.015, -0.05], b: 0, keep: true });
  k.box(W + 0.02, 0.3, 0.06, paint(C), { at: [0, H + 0.14, D / 2 + 0.05], b: 0.01, keep: true }).text(name, W * 0.8, 0.25, { at: [W * 0.06, H + 0.29, D / 2 + 0.0815], bg: C, fg: '#ffffff', style: 'flat', res: 88 }); k.text(t, 0.24, 0.24, { at: [-W / 2 + 0.22, H + 0.29, D / 2 + 0.082], style: 'transit', bg: C, res: 96 });
  for (let i = 0; i < 3; i++) k.box(W * 0.68, 0.035, 0.11, T.honey, { at: [0, 0.43, zb + 0.18 + i * 0.125], keep: k.lod < 2 || i === 1 }); for (const s of [-1, 0, 1]) k.box(0.05, 0.4, 0.34, GRAPH, { at: [s * W * 0.28, 0.05, zb + 0.3], keep: k.lod < 2 });
  k.box(0.62, 1.0, 0.03, GRAPH, { at: [W / 2 - 0.5, 1.0, zb + 0.035] }).text((VEH[t] + (p.lines ? ' ' + p.lines : '')).trim(), 0.56, 0.93, { at: [W / 2 - 0.5, 1.5, zb + 0.0525], style: 'timetable', res: 200 });
  k.box(0.72, 1.0, 0.03, GRAPH, { at: [-W / 2 + 0.52, 1.0, zb + 0.035] }).text(ADS[(p.v || 0) % ADS.length], 0.66, 0.93, { at: [-W / 2 + 0.52, 1.5, zb + 0.0525], style: 'city', res: 220 });
  k.light([0, H - 0.1, 0.1], { range: 8, intensity: 0.75, halo: 0 });
}
def('tram_stop', (k, p) => transitStop(k, { kind: 'tram', ...p }, 4.2, 1.6), { variants: 4 });
{ const old = KINDS.bus_stop.fn; KINDS.bus_stop.fn = (k, p) => (/tram|trolley/.test(p.kind || '') ? transitStop(k, p, 3.4, 1.5) : old(k, p)); }

const LINES = { 1: '#c8402f', 2: '#2f6fb0', 3: '#3f8f4f' };
def('metro_entrance', (k, p) => { // street pavilion, doors towards +z: open porch z 1.1 … 3.5, lit lobby behind the glass
  const C = LINES[p.line] || p.color || LINES[2], W = 4.2, D = 7, H = 3.1, lite = k.lod === 2, WALL = plain('#e9ddc4', { r: 0.6, e: 0.1, always: 1, j: 0.02 });
  k.box(W, 0.1, D, GRAN, { at: [0, 0, 0], b: 0.02, keep: true }); for (const s of [-1, 1]) k.box(0.32, 0.55, D - 0.1, GRAND, { at: [s * 1.94, 0.05, 0], b: 0.02, keep: true }); k.box(W, H, 0.3, GRAND, { at: [0, 0.05, -D / 2 + 0.15], b: 0.02, keep: true });
  const n = lite ? 2 : 5, L = D - 0.45; for (const s of [-1, 1]) { k.box(0.02, H - 0.75, L, GLASS, { at: [s * 1.95, 0.6, 0.1], b: 0, keep: true }); for (let i = 0; i <= n; i++) k.box(0.09, H - 0.5, 0.09, GRAPH, { at: [s * 1.95, 0.55, 0.1 - L / 2 + (L * i) / n], keep: true }); k.box(0.07, 0.06, L, GRAPH, { at: [s * 1.95, 1.75, 0.1] }); }
  // roof: a low vault with a lit rim
  k.sheet((u, v) => { const a = (u - 0.5) * 2; return [a * (W / 2 + 0.22), H + 0.62 - 0.42 * a * a, (v - 0.5) * (D + 0.5)]; }, 10, 1, GRAPH, { flip: true, keep: true, minU: 5 }); k.sheet((u, v) => { const a = (u - 0.5) * 2; return [a * (W / 2 + 0.2), H + 0.55 - 0.42 * a * a, (v - 0.5) * (D + 0.46)]; }, 10, 1, WHITE, { keep: true, minU: 5 });
  for (const s of [-1, 1]) k.box(0.14, 0.16, D + 0.5, GRAPH, { at: [s * (W / 2 + 0.17), H + 0.08, 0], b: 0.02, keep: true }); for (const s of [-1, 1]) for (const e of [D / 2 + 0.2, -D / 2 - 0.2]) if (s > 0) k.slab(Array.from({ length: 9 }, (_, i) => { const a = 1 - i / 4; return [a * (W / 2 + 0.2), H + 0.6 - 0.42 * a * a]; }).concat([[-W / 2 - 0.2, H + 0.06], [W / 2 + 0.2, H + 0.06]]), 0.06, e > 0 ? paint(C) : GRAND, { at: [0, 0, e], keep: true });
  k.text(p.text || p.name || 'Метро', 2.9, 0.3, { at: [0.3, H + 0.27, D / 2 + 0.2315], bg: C, fg: '#ffffff', style: 'flat', res: 104 }); k.text('М', 0.34, 0.34, { at: [-1.42, H + 0.27, D / 2 + 0.232], style: 'metro', bg: C, res: 128 });
  // lobby: doors at z 1.1, warm wall, ticket gates
  const z = 1.08; for (const x of [-1.86, -0.93, 0, 0.93, 1.86]) k.box(0.08, 2.3, 0.1, GRAPH, { at: [x, 0.1, z], keep: true }); k.box(3.8, 0.6, 0.1, GRAPH, { at: [0, 2.4, z], keep: true }).text('ВХОД', 1.2, 0.3, { at: [0, 2.7, z + 0.052], bg: '#3b4149', fg: '#ffe9bd', style: 'flat', res: 72 });
  for (let i = 0; i < 4; i++) { const x = -1.395 + i * 0.93; k.box(0.82, 2.22, 0.02, GLASS, { at: [x, 0.14, z], b: 0, keep: true }); if (k.lod < 2) k.box(0.035, 0.5, 0.06, T.brass, { at: [x + (i % 2 ? -0.32 : 0.32), 0.95, z + 0.04] }); }
  k.box(3.8, 2.9, 0.05, WALL, { at: [0, 0.1, -1.6], keep: true }).box(3.7, 0.03, 0.5, STRIP, { at: [0, H - 0.12, -0.3], b: 0, keep: true }); if (k.lod < 2) { for (const x of [-1.2, -0.4, 0.4, 1.2]) k.box(0.2, 0.95, 0.9, T.steel, { at: [x, 0.1, -0.5], b: 0.03 }).box(0.12, 0.02, 0.3, glow('#6fe08a', 0.5, { always: 1 }), { at: [x, 1.05, -0.2], b: 0 }); k.box(3.7, 0.5, 0.02, paint(C), { at: [0, 0.6, -1.57], b: 0 }).text('Схема метро', 1.3, 1.0, { at: [-1.0, 1.75, -1.57], style: 'metromap', res: 256 }).text('М', 0.8, 0.8, { at: [1.0, 1.75, -1.57], style: 'metro', bg: C, res: 128 }); }
  // the letter on the roof
  k.box(0.1, 0.5, 0.1, GRAPH, { at: [0, H + 0.55, D / 2 - 0.5], keep: true }).box(0.86, 0.86, 0.2, WHITE, { at: [0, H + 1.0, D / 2 - 0.5], b: 0.03, keep: true }); for (const s of [1, -1]) k.text('М', 0.8, 0.8, { at: [0, H + 1.43, D / 2 - 0.5 + s * 0.102], rot: [0, s > 0 ? 0 : PI, 0], style: 'metro', bg: C, res: 128, e: 0.35 });
  k.light([0, 2.7, 2.2], { range: 9, intensity: 1.1, halo: 0 }); k.light([0, 2.5, -0.3], { range: 6, intensity: 0.7, halo: 0, always: true });
}, { bake: true });

/** Shared clock of the signals: 24 s cycle, the crossing directions take turns. → 'red' | 'redyellow' | 'yellow' | 'green' */
export function signalPhase(rotY, t = Date.now() / 1000) { const a = Math.abs(Math.sin(rotY)) > 0.7071 ? 12 : 0, c = (t + a) % 24; return c < 9 ? 'green' : c < 11 ? 'yellow' : c < 22.6 ? 'red' : 'redyellow'; }
def('traffic_light', (k) => { // faces +z (drivers), pedestrian head on the back; state/param light: red | yellow | green | off, otherwise the shared clock
  const H = 3.3; k.cyl(0.13, 0.12, 0.08, T.concrete, { seg: 10 }).lathe([[0.075, 0.05], [0.07, 0.8], [0.05, 0.84], [0.045, H]], GRAPH, { seg: 10, crease: 0.4, keep: true });
  const lens = (y, on, c, z, x = 0, r = 0.095) => { k.mover('sig', [x, y, z + 0.004], () => k.cyl(r * 0.97, r * 0.97, 0.022, glow(c, 0.95, { always: 1 }), { at: [0, 0, 0], rot: [PI / 2, 0, 0], seg: 14, b: 0, keep: true }), { on, range: 60, own: true }); k.cyl(r, r, 0.02, plain(c === '#ff3b2a' ? '#4c1512' : c === '#ffc02e' ? '#4b3a10' : '#123c22', { r: 0.2 }), { at: [x, y, z], rot: [PI / 2, 0, 0], seg: 14, b: 0, keep: true }); if (k.lod < 2) k.lathe([[r + 0.012, 0], [r + 0.016, 0.13], [r + 0.006, 0.13], [r + 0.004, 0]], GRAPH, { at: [x, y, z], rot: [PI / 2, 0, 0], seg: 12, arc: PI * 1.1, a0: PI * 0.45 }); };
  k.box(0.32, 0.94, 0.2, GRAPH, { at: [0, H - 0.75, 0.13], b: 0.04, keep: true }); [['red', '#ff3b2a', 0.31], ['yellow', '#ffc02e', 0], ['green', '#2fe07a', -0.31]].forEach(([n, c, y]) => lens(H - 0.28 + y, n, c, 0.232));
  k.box(0.24, 0.5, 0.16, GRAPH, { at: [0, 2.02, -0.12], b: 0.03, keep: true }); k.g([0, 0, -0.12], [0, PI, 0], () => { lens(2.4, 'stand', '#ff3b2a', 0.09, 0, 0.075); lens(2.17, 'walk', '#2fe07a', 0.09, 0, 0.075); }); k.box(0.1, 0.16, 0.07, paint('#e0b23a'), { at: [0, 1.05, 0.075] });
});
def('bollard', (k, p) => {
  if (p.v === 0) k.lathe([[0.1, 0], [0.1, 0.05], [0.07, 0.08], [0.065, 0.62], [0.085, 0.66], [0.07, 0.7], [0.075, 0.78], [0.05, 0.86], [0, 0.9]], T.iron, { seg: 12, crease: 0.5, keep: true }).hoop(0.064, 0.071, 0.06, T.white, { at: [0, 0.46, 0], seg: 12 });
  else if (p.v === 1) k.cyl(0.17, 0.13, 0.12, GRAN, { seg: 12, keep: true }).sphere(0.22, GRANL, { at: [0, 0.31, 0], seg: 16, rings: 9, keep: true });
  else k.cyl(0.075, 0.075, 0.9, T.steel, { seg: 12, keep: true }).hoop(0.074, 0.079, 0.1, paint('#c8402f'), { at: [0, 0.68, 0], seg: 12 });
}, { variants: 3 });

// ---------------------------------------------------------------- print
const ADS = ['Мой Харьков\nгород, где рады всем', 'Берегите воду\nона общая', 'Посадите дерево\nво дворе станет тише', 'Чистый двор\nначинается с нас', 'Пешком полезно\nгород рядом', 'Уступите место\nстаршим приятно'];
def('billboard', (k, p) => {
  const W = 3.6, H = 1.9, y = 2.5; k.box(0.8, 0.12, 0.8, T.concrete, { b: 0.03 }).cyl(0.16, 0.13, y + 0.2, GRAPH, { seg: 12, keep: true }).box(W + 0.16, H + 0.16, 0.3, GRAPH, { at: [0, y, 0], b: 0.03, keep: true });
  for (const s of [1, -1]) k.g([0, 0, 0], [0, s > 0 ? 0 : PI, 0], () => { k.text(p.text || ADS[(p.v + (s < 0 ? 3 : 0)) % 6], W, H, { at: [0, y + 0.08 + H / 2, 0.1515], style: 'city', res: 200, r: 0.5, e: 0.1 }); if (k.lod < 2) for (const x of [-1.1, 0, 1.1]) k.bar([x, y - 0.02, 0.12], [x, y - 0.12, 0.55], 0.025, 0.025, GRAPH).box(0.3, 0.05, 0.1, GRAPH, { at: [x, y - 0.13, 0.58] }).box(0.24, 0.012, 0.07, STRIP, { at: [x, y - 0.078, 0.58], b: 0 }); });
  k.light([0, y + 1, 1.4], { range: 6, intensity: 0.55, halo: 0 }); k.light([0, y + 1, -1.4], { range: 6, intensity: 0.55, halo: 0 });
}, { variants: 6 });
def('citylight', (k, p) => {
  k.box(1.1, 0.12, 0.3, GRAN, { b: 0.02 }).box(0.9, 0.3, 0.14, GRAPH, { at: [0, 0.1, 0], keep: true }).box(1.3, 1.95, 0.2, GRAPH, { at: [0, 0.4, 0], b: 0.05, keep: true });
  for (const s of [1, -1]) k.text(p.text || ADS[(p.v + (s < 0 ? 2 : 0)) % 6], 1.14, 1.75, { at: [0, 1.38, s * 0.1015], rot: [0, s > 0 ? 0 : PI, 0], style: 'city', res: 300, r: 0.25, e: 0.28 });
  k.light([0, 1.4, 0.7], { range: 4.5, intensity: 0.45, halo: 0 });
}, { variants: 6 });
def('street_plate', (k, p) => { // enamel plate on a wall, wall behind (−z), origin bottom centre
  k.box(1.15, 0.3, 0.02, paint('#1c4f94', { r: 0.25 }), { at: [0, 0, 0.012], b: 0.006, keep: true }).text(p.text || p.name || 'Улица Сумская', 1.11, 0.26, { at: [0, 0.15, 0.0235], bg: '#1c4f94', fg: '#ffffff', border: '#ffffff', style: 'flat', res: 80, r: 0.3 });
});
def('city_sign', (k, p) => { // stele with the city's name
  k.box(2.1, 0.16, 0.6, GRAN, { b: 0.03, keep: true }).box(1.9, 2.3, 0.22, GRANL, { at: [0, 0.14, 0], b: 0.02, tx: 0.98, keep: true }).box(1.96, 0.1, 0.27, BLUE, { at: [0, 2.44, 0], b: 0.015, keep: true });
  for (const s of [1, -1]) { k.text(p.text || 'ХАРЬКОВ', 1.7, 0.42, { at: [0, 1.9, s * 0.1115], rot: [0, s > 0 ? 0 : PI, 0], bg: '#1c4f94', fg: '#ffffff', style: 'flat', res: 128 }); k.text('', 1.7, 1.2, { at: [0, 1.0, s * 0.1115], rot: [0, s > 0 ? 0 : PI, 0], style: 'skyline', res: 190 }); }
});

// ---------------------------------------------------------------- things to use
def('bench_city', (k, p) => { // long park bench: cast sides, curved slats
  const W = [T.honey, paint('#3f6b52')][p.v % 2], L = 2.2, pr = [[0.27, 0.43], [0.13, 0.41], [-0.02, 0.405], [-0.16, 0.42], [-0.24, 0.53], [-0.28, 0.67], [-0.32, 0.81]];
  for (const x of k.lod === 2 ? [-1, 1] : [-1, 0, 1]) { k.tube([[x, 0.02, 0.3], [x, 0.2, 0.2], [x, 0.385, 0.26], [x, 0.37, 0], [x, 0.39, -0.18], [x, 0.6, -0.29], [x, 0.86, -0.36]], 0.025, T.iron, { curve: 3, seg: 6, keep: true }).tube([[x, 0.38, -0.12], [x, 0.2, -0.2], [x, 0.02, -0.32]], 0.025, T.iron, { curve: 3, seg: 6, keep: true }); if (x && k.lod < 2) k.tube([[x, 0.4, 0.25], [x, 0.62, 0.27], [x, 0.64, 0.05], [x, 0.63, -0.26]], 0.02, T.iron, { curve: 4, seg: 6 }); }
  pr.forEach(([z, y], i) => { const a = i < 3 ? 0.03 : i === 3 ? 0.5 : 1.25; k.box(L, 0.032, 0.115, W, { at: [0, y, z], rot: [a, 0, 0], irr: 0.004, keep: true }); });
}, { variants: 2 });
def('bin_city', (k) => { k.cyl(0.23, 0.23, 0.05, GRAPH, { seg: 14 }).lathe([[0.2, 0.05], [0.235, 0.12], [0.235, 0.66], [0.215, 0.68], [0.2, 0.6]], GRAPH, { seg: 18, crease: 0.5, keep: true }); for (const s of [-1, 1]) k.box(0.03, 0.2, 0.1, GRAPH, { at: [s * 0.2, 0.66, 0], keep: k.lod < 2 }); k.lathe([[0.25, 0.84], [0.255, 0.87], [0.18, 0.93], [0, 0.96]], GRAPH, { seg: 18, crease: 0.5, keep: true }).lathe([[0.25, 0.84], [0, 0.84]].reverse(), T.black, { seg: 14 }); k.hoop(0.234, 0.24, 0.05, T.steel, { at: [0, 0.52, 0], seg: 18 }); });
const GOODS = { coffee: ['КОФЕ', '#6a4632', '#f3e3c8'], bakery: ['ВЫПЕЧКА', '#b7772f', '#fff1d6'], press: ['ПРЕССА', '#2f5f95', '#eef3f8'], flowers: ['ЦВЕТЫ', '#4f7f5a', '#f6f0e2'] }, GK = Object.keys(GOODS);
def('kiosk_city', (k, p) => { // glass street kiosk, window towards +z
  const g = GOODS[p.goods] ? p.goods : GK[p.v % 4], [name, c, c2] = GOODS[g], C = paint(p.color || c), W = 2.8, D = 2.2, H = 2.5, z = D / 2 - 0.06;
  k.box(W, 0.12, D, GRAN, { b: 0.02, keep: true }).box(W - 0.1, 0.86, D - 0.1, C, { at: [0, 0.12, 0], b: 0.03, keep: true }).box(W - 0.1, H - 0.96, 0.08, C, { at: [0, 0.96, -D / 2 + 0.09], keep: true }); for (const x of [-1, 1]) for (const s of [-1, 1]) k.box(0.09, H - 0.96, 0.09, GRAPH, { at: [x * (W / 2 - 0.1), 0.96, s * (z - 0.04)], keep: true });
  for (const s of [-1, 1]) k.box(0.018, H - 1.0, D - 0.3, GLASS, { at: [s * (W / 2 - 0.08), 0.98, 0], b: 0, keep: true }); for (const s of [-1, 1]) k.box(0.72, H - 1.0, 0.018, GLASS, { at: [s * 0.92, 0.98, z - 0.03], b: 0, keep: true }); k.box(1.16, 0.05, 0.42, T.honey, { at: [0, 0.97, z + 0.06], b: 0.01, keep: true });
  k.box(W + 0.24, 0.12, D + 0.24, GRAPH, { at: [0, H, 0], b: 0.04, keep: true }).box(W + 0.02, 0.4, D + 0.02, C, { at: [0, H + 0.12, 0], b: 0.05, keep: true }).box(W - 0.3, 0.03, 0.7, STRIP, { at: [0, H - 0.04, 0.2], b: 0, keep: true }); for (const s of [1, -1]) k.text(p.text && p.text !== 'Киоск' ? p.text : name, 1.9, 0.31, { at: [0, H + 0.32, s * (D / 2 + 0.0115)], rot: [0, s > 0 ? 0 : PI, 0], bg: p.color || c, fg: '#fff6e0', style: 'flat', res: 112 });
  awning(k, W - 0.3, H - 0.04, D / 2 + 0.1, H - 0.34, D / 2 + 0.8, c, c2, 8);
  k.box(W - 0.5, 1.3, 0.03, plain(c2, { e: 0.14 }), { at: [0, 1.0, -D / 2 + 0.16], b: 0, keep: true });
  if (k.lod < 2) {
    for (const y of [1.35, 1.75]) k.box(W - 0.5, 0.03, 0.26, T.honey, { at: [0, y, -D / 2 + 0.3] });
    if (g === 'coffee') { k.box(0.5, 0.42, 0.36, T.steel, { at: [-0.85, 1.0, -0.35], b: 0.03 }).box(0.44, 0.06, 0.05, T.black, { at: [-0.85, 1.22, -0.16] }); for (let i = 0; i < 9; i++) k.cyl(0.035, 0.045, 0.11, i % 3 ? T.white : C, { at: [-0.95 + i * 0.24, 1.38 + (i % 2) * 0.4, -D / 2 + 0.3], seg: 8 }); for (let i = 0; i < 3; i++) k.cyl(0.035, 0.047, 0.12, T.white, { at: [0.2 + i * 0.13, 1.02, z + 0.1], seg: 9 }).cyl(0.05, 0.045, 0.018, T.black, { at: [0.2 + i * 0.13, 1.14, z + 0.1], seg: 9 }); }
    else if (g === 'bakery') { for (let i = 0; i < 10; i++) k.sphere(1, plain(['#d59a4a', '#c07f35', '#e3b266'][i % 3], { r: 0.6 }), { at: [-1.0 + (i % 5) * 0.5, 1.42 + (i > 4) * 0.4, -D / 2 + 0.3], s: [0.13, 0.06, 0.08], seg: 9, rings: 5 }); for (let i = 0; i < 4; i++) k.hoop(0.035, 0.085, 0.045, plain('#c98a3e'), { at: [-0.4 + i * 0.24, 1.02, z + 0.08], seg: 10 }); }
    else if (g === 'press') { k.text('', 2.1, 0.66, { at: [0, 1.55, -D / 2 + 0.18], style: 'mags', res: 192 }); for (const s of [-1, 1]) k.text('', 0.68, 0.62, { at: [s * 0.95, 0.55, D / 2 - 0.044], style: 'mags', res: 192 }); for (let i = 0; i < 4; i++) k.box(0.24, 0.02 + i * 0.004, 0.3, T.white, { at: [-0.42 + i * 0.28, 1.02, z + 0.08], b: 0 }); }
    else { const F = ['#e5486f', '#f7c23a', '#ffffff', '#a879de', '#f28a4a']; for (let i = 0; i < 6; i++) k.g([-0.95 + i * 0.38, 1.38, -D / 2 + 0.34], null, () => { k.cyl(0.07, 0.09, 0.2, T.steel, { seg: 9 }); for (let j = 0; j < 7; j++) k.sphere(0.045, plain(F[(i + j) % 5]), { at: [Math.cos(j * 2.4) * 0.07, 0.27 + (j % 3) * 0.035, Math.sin(j * 2.4) * 0.07], seg: 6, rings: 4 }); }); } // cut flowers behind glass, all year
  }
  k.light([0, 2.2, 0.9], { range: 6.5, intensity: 0.8, halo: 0.3 });
}, { variants: 4 });

// ---------------------------------------------------------------- yards
function garages(k, p, n, W) {
  const w = W / n, D = 6, H = 2.45, Cs = ['#5f7d6a', '#7c5a48', '#4f6f8c', '#8a8d90', '#a0623c', '#6d7a4e']; k.box(W, 0.08, D, T.concrete, { keep: true, b: 0 }); k.box(W, H, 0.14, T.brick, { at: [0, 0, -D / 2 + 0.07], b: 0, keep: true });
  for (let i = 0; i <= n; i++) k.box(0.18, H, D - 0.16, T.brick, { at: [-W / 2 + 0.09 + ((W - 0.18) * i) / n, 0, 0], b: 0, keep: true });
  k.box(W + 0.1, 0.16, D + 0.3, plain('#6d6f72', { r: 0.95 }), { at: [0, H, 0.02], rot: [-0.012, 0, 0], b: 0.02, keep: true });
  for (let i = 0; i < n; i++) { const x = -W / 2 + w * (i + 0.5), C = paint(Cs[Math.floor(k.R() * 6)], { r: 0.55 }), z = D / 2 - 0.12; k.box(w - 0.3, H - 0.05, 0.05, C, { at: [x, 0.04, z], b: 0, keep: true }); if (k.lod === 2) continue; for (const s of [-1, 1]) { k.box((w - 0.36) / 2, H - 0.3, 0.05, C, { at: [x + s * (w - 0.3) / 4, 0.14, z + 0.035], b: 0.012 }); for (const y of [0.32, 1.95]) k.box(0.3, 0.05, 0.03, T.iron, { at: [x + s * (w / 2 - 0.36), y, z + 0.066] }); } k.box(0.12, 0.14, 0.05, T.iron, { at: [x, 1.05, z + 0.075] }); k.text(String(i + 1), 0.26, 0.26, { at: [x - w / 4, 1.8, z + 0.0615], bg: '#ece7da', fg: '#33302b', style: 'flat', res: 48 }); }
}
def('garage_row', (k, p) => garages(k, p, 6, 20), { bake: true });
def('garage_pair', (k, p) => garages(k, p, 4, 13.2), { bake: true });
def('goal', (k) => { // mouth towards +z
  const W = paint('#f4f4f0'), x = 1.46, r = 0.04, N = plain('#e8ecee', { j: 0 }); k.tube([[-x, 0, 0.44], [-x, 1.96, 0.44]], r, W, { seg: 8, keep: true }).tube([[x, 0, 0.44], [x, 1.96, 0.44]], r, W, { seg: 8, keep: true }).tube([[-x - r, 1.96, 0.44], [x + r, 1.96, 0.44]], r, W, { seg: 8, keep: true });
  for (const s of [-1, 1]) k.tube([[s * x, 1.94, 0.42], [s * x, 1.86, 0], [s * x, 0.04, -0.46], [s * x, 0.04, 0.42]], 0.018, W, { seg: 5, keep: k.lod < 2 }); k.tube([[-x, 0.04, -0.46], [x, 0.04, -0.46]], 0.018, W, { seg: 5, keep: k.lod < 2 });
  if (k.lod === 2) return; const back = (u, v) => [(-1 + 2 * u) * x, v < 0.2 ? 1.94 - v * 0.4 : 1.86 - ((v - 0.2) / 0.8) * 1.82, v < 0.2 ? 0.42 - v * 2.1 : -((v - 0.2) / 0.8) * 0.46], n = k.lod ? 5 : 16, m = k.lod ? 4 : 11;
  for (let i = 0; i <= n; i++) k.tube([back(i / n, 0), back(i / n, 0.2), back(i / n, 1)], 0.004, N, { seg: 3, keep: true }); for (let j = 0; j <= m; j++) k.tube([back(0, j / m), back(1, j / m)], 0.004, N, { seg: 3, keep: true });
  for (const s of [-1, 1]) for (let j = 1; j < m; j++) { const y = (1.86 * j) / m, z0 = -0.46 * (1 - y / 1.86); k.tube([[s * x, y, 0.42], [s * x, y, z0]], 0.004, N, { seg: 3, keep: true }); }
});
