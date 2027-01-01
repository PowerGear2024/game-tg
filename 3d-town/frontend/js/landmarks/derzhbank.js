/** State Bank on Theatre Square (1897-1900, R. Golenishchev; two storeys added in 1932 by A. Beketov and V. Petya): Florentine palace, brick under large rustication. Storeys 1 and 4 have straight windows, 2 and 3 arched ones; a balustrade with a cartouche above the second, pilasters and the name on the fourth. Front +z = Sumska. */
import { balcony, balustrade, lantern, roofBits, mix } from './parts.js';
import { archTrim, archWin } from './classic.js';
import { front, band, windows, pilaster, dentils, cornice, archRow, vase } from './house.js';
import { text } from './letters.js';
const C = '#d9c8a8', B = '#c0ad8c', W = '#efe4cb', ST = '#7d736b', RF = '#5c6468', PL = 0.5, Y1 = 4.0, Y2 = 7.4, Y3 = 10.6, Y4 = 13.3, L = 17, D = 13.4, F = 6.5, N = 7, CW = L / N;
export function* build(P) {
  const { shell: k, core: c, fine: f } = P; k.g0 = c.g0 = f.g0 = 0.55; const zc = F - D / 2, s4 = (fr, sd) => ({ f: fr, b: sd, l: sd, r: sd }), sh = { nf: N, ns: 5, m: 1, top: false };
  k.box(0, zc, L + 0.3, D + 0.3, 0, PL, ST, { s: 'granite', top: false }); k.box(0, zc, L, D, PL, Y1, B, { ...sh, s: 'rust', glow: [1, 0.85] }); k.box(0, zc, L, D, Y1, Y2, C, { ...sh, s: s4('blocks', 'arch'), glow: [0.85, 0.7] }); k.box(0, zc, L, D, Y2, Y3, C, { ...sh, s: s4('blocks', 'arch'), glow: [0.7, 0.55] }); k.box(0, zc, L, D, Y3, Y4, mix(C, '#ffffff', 0.12), { ...sh, s: 'white', glow: [0.55, 0.5] }); cornice(P, 0, zc, L, D, Y4, 0.6, W, { h: 0.55, roof: RF, glow: [0.6, 0.6] }); roofBits(P, 0, zc - 1, 11, 7, Y4 + 0.55, 5); yield;
  front(P, 0, F, 0, () => {
    archRow(P, L, N, Y1 + 0.75, 1.25, 2.3, W, { wall: C, glow: [0.9, 0.75], t: 0.26, d: 0.18, s: 'archOne', skip: (i) => i === 3 }); archRow(P, L, N, Y2 + 0.85, 1.25, 2.0, W, { wall: C, glow: [0.75, 0.6], t: 0.22, d: 0.14 });
    windows(P, L, N, PL, Y1, 1, B, { pier: 0.6, skip: (i) => i === 3, key: () => true }); windows(P, L, N, Y3, Y4, 1, W, { pier: 0.46, lintel: false });
    // string courses; balustrade above the second storey with the cartouche
    band(c, 0, L + 0.3, 0.24, Y1 - 0.14, Y1 + 0.16, W, { glow: [1, 1] }); band(k, 0, L + 0.5, 0.42, Y2 - 0.18, Y2 + 0.1, W, { glow: [0.85, 0.85] }); balustrade({ shell: k, core: c, fine: f }, -L / 2 + 0.1, -CW * 0.55, 0.28, Y2 + 0.1, 0.62, W, 0.3); balustrade(P, CW * 0.55, L / 2 - 0.1, 0.28, Y2 + 0.1, 0.62, W, 0.3); cartouche(c, f, 0, Y2 + 0.55, 0.28);
    band(c, 0, L + 0.3, 0.26, Y3 - 0.14, Y3 + 0.14, W, { glow: [0.65, 0.65] }); for (let i = 0; i <= N; i++) pilaster(c, -L / 2 + i * CW + (i ? i === N ? -0.3 : 0 : 0.3), 0.52, 0.2, Y3 + 0.14, Y4 - 0.08, W, { glow: [0.6, 0.5] }); dentils(f, L, Y4 - 0.16, Y4 + 0.12, 0, 0.46, W, 0.5);
  }); yield;
  // entrance: a shallow porch of pilasters with a balcony, lanterns, the name high above it
  k.box(0, F + 0.18, CW + 0.9, 0.36, 0, PL, ST, { s: 'granite', top: false }); k.box(0, F + 0.18, CW + 0.8, 0.36, PL, Y1, B, { s: { f: 'blocks', b: false, l: 'blocks', r: 'blocks' }, top: W, glow: [1, 0.9] });
  front(P, 0, F + 0.36, 0, () => { archWin(P, 0, 0, 0.16, 1.9, 3.3, W, { s: 'archOne', wall: B, leaf: true, glow: [1, 1], t: 0.28, d: 0.2 }); for (const q of [-1, 1]) pilaster(c, q * 1.4, 0.44, 0.22, PL, Y1 - 0.1, W, { glow: [1, 0.9] }); balcony(P, 0, 0, CW + 1.1, 0.8, Y1 + 0.2, W); for (const q of [-1.25, 1.25]) c.box(q, 0.3, 0.3, 0.6, Y1 - 0.5, Y1 + 0.02, W, { bot: true, top: false, glow: [1, 1] }); for (const s of [-1, 1]) lantern(P, s * 1.95, 2.5, -0.3, 1.2); });
  front(P, 0, F, 0, () => { archWin(P, 0, 0, Y1 + 0.25, 1.5, 2.85, W, { wall: C, glow: [1, 0.85], t: 0.28, d: 0.2 }); for (const q of [-1, 1]) pilaster(c, q * 1.12, 0.34, 0.2, Y1 + 0.2, Y2 - 0.2, W, { glow: [1, 0.8] }); k.box(0, 0.06, 6.9, 0.14, Y4 - 0.02 + 0.58, Y4 + 1.42, W, { glow: [0.6, 0.6] }); text(c, 0, Y4 + 0.78, 0.14, 'ДЕРЖАВНИЙ БАНК', 0.46, '#7a5a2c', { depth: 0.07, t: 0.18, glow: [0.9, 0.9], gap: 0.25 }); }); yield;
  // parapet with vases
  for (const s of [-1, 1]) { balustrade(P, s > 0 ? 3.6 : -L / 2 + 0.05, s > 0 ? L / 2 - 0.05 : -3.6, F + 0.2, Y4 + 0.55, 0.72, W, 0.42); vase(f, s * (L / 2 - 0.15), Y4 + 1.3, F + 0.2, 1.0, W); vase(f, s * 3.6, Y4 + 1.3, F + 0.2, 1.0, W); }
  for (const s of [-1, 1]) front(P, s * L / 2, zc, s * Math.PI / 2, () => { windows(P, D, 5, PL, Y1, 1, B, { key: () => true }); for (let i = 0; i < 5; i++) for (const [y, h] of [[Y1, Y2 - Y1], [Y2, Y3 - Y2]]) archTrim(c, -D / 2 + (i + 0.5) * D / 5, 0, y + 0.16 * h, D / 5 - 1.14, 0.74 * h, 0.2, 0.14, W, { seg: 5 }); windows(P, D, 5, Y3, Y4, 1, W, { pier: 0.46, lintel: false }); band(c, 0, D + 0.3, 0.2, Y1 - 0.14, Y1 + 0.16, W); band(c, 0, D + 0.3, 0.3, Y2 - 0.18, Y2 + 0.1, W); band(c, 0, D + 0.3, 0.22, Y3 - 0.14, Y3 + 0.14, W); for (let i = 0; i <= 5; i++) pilaster(f, -D / 2 + i * D / 5 + (i ? i === 5 ? -0.3 : 0 : 0.3), 0.5, 0.18, Y3 + 0.14, Y4 - 0.08, W); dentils(f, D, Y4 - 0.16, Y4 + 0.12, 0, 0.46, W, 0.5); }); yield;
  front(P, 0, F - D, Math.PI, () => { windows(P, L, N, PL, Y1, 1, B, { jamb: false, skip: (i) => i === 3 }); k.box(0, 0.06, 2.0, 0.12, 0.05, 2.9, '#5d4331'); c.box(0, 0.14, 2.5, 0.2, 2.9, 3.15, W, { bot: true }); lion(c, f, 0, 3.55, 0.1); });
  k.box(0, F + 0.75, 2.6, 0.8, 0, 0.16, '#a59d97', { s: 'granite', topS: 'granite' });
}
/** Oval shield in a frame of scrolls; the field stays empty. */
function cartouche(c, f, x, y, z) { const g = { glow: [0.9, 0.9] }; c.loft([[x, y - 0.5, z + 0.04, 0.04, 0.02], [x, y - 0.34, z + 0.06, 0.3, 0.05], [x, y, z + 0.08, 0.42, 0.08], [x, y + 0.34, z + 0.06, 0.36, 0.05], [x, y + 0.46, z + 0.04, 0.05, 0.02]], 12, mix(W, B, 0.35), g); const R = Array.from({ length: 11 }, (_, i) => { const a = i / 10 * Math.PI * 2; return [x + Math.sin(a) * 0.5, y - Math.cos(a) * 0.58, z + 0.08]; }); for (let i = 0; i < 10; i++) c.limb(R[i], R[i + 1], 0.075, 0.075, 5, W, g); for (const s of [-1, 1]) { f.limb([x + s * 0.4, y - 0.5, z + 0.08], [x + s * 0.95, y - 0.42, z + 0.08], 0.1, 0.05, 6, W, { cap: true, ...g }); f.limb([x + s * 0.3, y + 0.58, z + 0.08], [x + s * 0.62, y + 0.5, z + 0.08], 0.09, 0.05, 6, W, { cap: true, ...g }); } }
/** Head of a lion over the yard gate. */
function lion(c, f, x, y, z) { c.loft([[x, y - 0.35, z + 0.1, 0.18, 0.12], [x, y - 0.1, z + 0.14, 0.38, 0.22], [x, y + 0.16, z + 0.12, 0.4, 0.2], [x, y + 0.38, z + 0.05, 0.12, 0.08]], 10, '#b7a17a', { glow: [0.8, 0.8] }); f.loft([[x, y - 0.22, z + 0.34, 0.1, 0.08], [x, y - 0.06, z + 0.36, 0.16, 0.14], [x, y + 0.12, z + 0.28, 0.1, 0.1]], 8, '#c9b48d'); }
export const solids = () => [[0, F - D / 2, L / 2, D / 2, 0, 0, Y4 + 1], [0, F + 0.18, CW / 2 + 0.4, 0.18, 0, 0, Y1]];
export const supports = () => [{ kind: 'flat', x: 0, z: F + 0.75, hw: 1.3, hd: 0.4, y: 0.16 }];
export const doors = [{ id: 'main', x: 0, y: 0.18, z: F + 0.36, rotY: 0, w: 1.8, h: 2.35, kind: 'double' }];
export const lamps = [{ pos: [0, 3, F + 2], color: '#ffd9a4', intensity: 32, range: 13 }];
export const light = { by: 'office', flood: [1.0, 0.82, 0.55], power: 0.95 };
