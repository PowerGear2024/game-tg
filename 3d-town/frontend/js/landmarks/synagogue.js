/** Choral synagogue (1909-13, project by Ya. Gevirts): brick, eclectic with Moorish and Romanesque forms. A giant recessed arch between two pylons, behind it the great dome on a round drum (42 m in life, half of it here). Front +z = Skovorody street. */
import { lantern, steps, mix } from './parts.js';
import { archTrim, archWin, dome, ngon, TAU } from './classic.js';
import { front, band, archFace, archRow, corbels, cornice, pilaster, rect, hip } from './house.js';
const B = '#a2705a', B2 = '#85503f', W = '#e6d3b1', ST = '#776c64', D = '#a3adb2', RF = '#5d6668', PL = 0.6, H = 11.2, Z = 10.2, R = 3.15, CY = 6.5;
/** Six-pointed star of thin bars, flat in the wall plane. */
const star = (k, x, y, z, r, t, col, o) => { for (const s of [1, -1]) for (let i = 0; i < 3; i++) { const p = (j) => { const a = Math.PI / 2 * s + j / 3 * TAU; return [x + Math.cos(a) * r, y + Math.sin(a) * r, z]; }; k.bar(p(i), p(i + 1), t, col, o); } };
export function* build(P) {
  const { shell: k, core: c, fine: f } = P; k.g0 = c.g0 = f.g0 = 0.5;
  // hall: two tiers of arched windows in brick
  k.box(0, -0.9, 15.4, 19.6, 0, PL, ST, { s: 'granite', top: false }); k.box(0, -0.9, 15.2, 19.4, PL, 5.6, B, { s: { f: 'brk', b: 'brk', l: 'brkArch', r: 'brkArch' }, ns: 7, m: 1, top: false, glow: [0.9, 0.6] }); k.box(0, -0.9, 15.2, 19.4, 5.6, H, B, { s: { f: 'brk', b: 'brk', l: 'brkArch', r: 'brkArch' }, ns: 7, m: 1, top: false, glow: [0.6, 0.45] }); cornice(P, 0, -0.9, 15.2, 19.4, H, 0.4, W, { h: 0.5, roof: RF, glow: [0.5, 0.5] }); yield;
  for (const s of [-1, 1]) front(P, s * 7.6, -0.9, s * Math.PI / 2, () => {
    const L = 19.4, cw = L / 7; for (let i = 0; i <= 7; i++) c.box(-L / 2 + i * cw + (i ? i === 7 ? -0.35 : 0 : 0.35), 0.16, 0.7, 0.32, PL, H - 0.9, B2, { s: { f: 'brk', b: false, l: 'brk', r: 'brk' }, top: W, glow: [0.7, 0.4] });
    for (let i = 0; i < 7; i++) { const x = -L / 2 + (i + 0.5) * cw; archTrim(f, x, 0, PL + 0.7, cw - 1.28, 3.7, 0.16, 0.1, W, { seg: 5, key: false }); archTrim(f, x, 0, 5.6 + 0.78, cw - 1.28, 4.1, 0.2, 0.12, W, { seg: 5, key: false }); } corbels(f, L, H - 0.75, 0.75, W, 0.62); band(c, 0, L, 0.14, 5.45, 5.7, W);
    // cross gable of the hall with a great window in the middle
    archFace(k, -3.4, 3.4, 0.5, H + 0.4, H + 3.5, 0, 2.3, H + 0.55, B, { s: 'brk', t: 0.3, seg: 8, vk: c, vous: [W, B2], band: 0.4, glow: [0.4, 0.4] }); k.wall(-2.3, 0.22, 2.3, 0.22, H + 0.4, H + 2.95, B, { s: 'archOne', n: 1, m: 1 }); k.box(0, -0.9, 6.8, 2.8, H + 3.5, H + 3.8, W, { bot: true, top: RF }); for (const q of [-1, 1]) k.wall(q > 0 ? 3.4 : -3.4, q > 0 ? 0.5 : -2.2, q > 0 ? 3.4 : -3.4, q > 0 ? -2.2 : 0.5, H + 0.4, H + 3.5, B, { s: 'brk' });
  }); yield;
  // front: two pylons with a tall recessed portal between them
  const top = 14.2, half = 4.5; k.box(-6.05, Z - 0.55, 3.1, 1.5, 0, PL, ST, { s: 'granite', top: false }); k.box(6.05, Z - 0.55, 3.1, 1.5, 0, PL, ST, { s: 'granite', top: false });
  front(P, 0, Z, 0, () => {
    archFace(k, -half, half, 0.3, PL, top, 0, R, CY, B, { s: 'brk', ext: 24, t: 1.9, in: mix(B, '#40342a', 0.18), inS: 'brk', vk: c, vous: [W, B2], band: 0.62, out: 0.14, glow: [0.95, 0.55], inGlow: [1, 1], seg: 14 }); for (const q of [-1, 1]) { k.wall(q > 0 ? half : -half, q > 0 ? 0.3 : -1.4, q > 0 ? half : -half, q > 0 ? -1.4 : 0.3, PL, top, B, { s: 'brk', glow: [0.9, 0.5] }); }
    k.box(0, -0.6, 2 * half + 0.5, 2.3, top, top + 0.35, W, { bot: true, top: RF, glow: [0.6, 0.6] });
  }); yield;
  front(P, 0, Z - 1.33, 0, () => {
    // back of the niche: three doors, a gallery band, the great window with the star
    k.wall(-3.4, 0, 3.4, 0, PL, CY + R + 0.3, W, { glow: [1, 1] }); for (let i = -1; i <= 1; i++) { const x = i * 1.95; archWin(P, x, 0, PL, 1.4, 2.88, W, { s: 'archOne', wall: W, leaf: true, glow: [1, 1], t: 0.2, d: 0.16, key: false }); } c.box(0, 0.16, 5.9, 0.32, PL + 3.15, PL + 3.45, W, { bot: true, glow: [1, 1] });
    for (let i = 0; i < 9; i++) f.box(-2.6 + i * 0.65, 0.12, 0.36, 0.24, PL + 3.45, PL + 3.72, i % 2 ? B2 : '#cfa564', { bot: true, glow: [1, 1] });
    k.wall(-2.35, 0.05, 2.35, 0.05, PL + 3.9, CY + 2.75, W, { s: 'foyer', n: 3, m: 1, glow: [1, 0.9] }); archTrim(c, 0, 0, PL + 3.85, 4.7, CY + 2.95 - PL - 3.85, 0.26, 0.2, B2, { glow: [1, 0.9], seg: 8, key: false }); star(c, 0, CY + 1.3, 0.24, 1.1, 0.13, '#e9c868', { s: 'gold', glow: [0.9, 0.9] });
  }); yield;
  front(P, 0, Z + 0.3, 0, () => { corbels(c, 2 * half - 0.2, top - 0.95, 0.95, W, 0.72, { glow: [0.55, 0.55] }); for (const q of [-1, 1]) { c.box(q * (half - 0.35), 0.12, 0.7, 0.24, PL, top - 0.95, B2, { s: { f: 'brk', b: false, l: 'brk', r: 'brk' }, top: W, glow: [0.95, 0.5] }); c.box(q * 3.55, 0.1, 0.9, 0.24, CY - 1.55, CY - 1.3, W, { bot: true, glow: [0.9, 0.9] }); } });
  // stepped parapet over the portal
  for (const [w, a, b] of [[7.2, 0.35, 1.1], [4.6, 1.1, 1.85], [2.2, 1.85, 2.6]]) { k.box(0, Z - 0.35, w, 1.1, top + a, top + b, B, { s: 'brk', top: false, glow: [0.45, 0.4] }); c.box(0, Z - 0.35, w + 0.25, 1.35, top + b - 0.02, top + b + 0.14, W, { bot: true, glow: [0.5, 0.5] }); } yield;
  // side pylons with octagonal turrets
  for (const s of [-1, 1]) { const x = s * 6.05; k.box(x, Z - 0.55, 2.9, 1.3, PL, 12, B, { s: { f: 'brk', b: 'brk', l: 'brk', r: 'brk' }, top: false, glow: [0.95, 0.5] }); front(P, x, Z + 0.1, 0, () => { archRow(P, 2.9, 1, PL + 0.8, 1.1, 2.9, W, { glow: [1, 0.8], t: 0.2 }); archRow(P, 2.9, 2, 5.9, 0.72, 3.6, W, { glow: [0.8, 0.6], t: 0.14 }); band(c, 0, 3.1, 0.18, 5.1, 5.4, W, { glow: [0.85, 0.85] }); corbels(f, 2.9, 11.2, 0.8, W, 0.58); k.box(0, -0.65, 3.3, 1.7, 12, 12.4, W, { bot: true, top: RF, glow: [0.55, 0.55] }); });
    const z = Z - 0.65; k.cyl(x, z, 1.15, 1.15, 12.4, 14.7, 8, B, { s: 'plain', top: false, ph: Math.PI / 8, glow: [0.6, 0.5] }); for (let i = 0; i < 8; i++) front(P, x + Math.sin(i * TAU / 8) * 1.07, z + Math.cos(i * TAU / 8) * 1.07, i * TAU / 8, () => { c.wall(-0.27, 0.02, 0.27, 0.02, 12.8, 14.2, W, { s: 'archOne', n: 1, m: 1 }); }); k.cyl(x, z, 1.35, 1.35, 14.7, 14.95, 8, W, { ph: Math.PI / 8, glow: [0.5, 0.5] }); dome(c, x, z, 14.95, 1.15, [[1.04, 0], [1.02, 0.35], [0.84, 0.8], [0.5, 1.15], [0.12, 1.35], [0.05, 1.75]], 8, D, { glow: 0.35 }); dome(k, x, z, 14.95, 1.1, [[0.95, 0], [0.78, 0.8], [0.05, 1.4]], 6, D, { glow: 0.35 }); yield; }
  // square base, drum with a ring of windows, flattened dome with ribs
  const dz = -1.6, b0 = H + 0.5; k.box(0, dz, 12.6, 12.6, b0, b0 + 1.5, B, { s: 'brk', top: RF, glow: [0.3, 0.3] }); c.box(0, dz, 12.9, 12.9, b0 + 1.5, b0 + 1.75, W, { bot: true, top: RF }); for (const a of [-1, 1]) for (const b of [-1, 1]) { c.cyl(a * 5.3, dz + b * 5.3, 0.62, 0.55, b0 + 1.7, b0 + 3.3, 8, B, { top: false }); dome(c, a * 5.3, dz + b * 5.3, b0 + 3.3, 0.66, [[1.15, 0], [1, 0.5], [0.6, 0.95], [0.08, 1.3], [0.04, 1.7]], 8, D); }
  const r = 5.35, y0 = b0 + 1.6, y1 = y0 + 2.7; k.cyl(0, dz, r, r, y0, y1, 16, B, { s: 'plain', top: false, glow: [0.45, 0.35] }); k.cyl(0, dz, r + 0.35, r + 0.35, y1, y1 + 0.35, 14, W, { top: RF, glow: [0.4, 0.4] }); yield;
  for (let i = 0; i < 16; i++) { const a = (i + 0.5) * TAU / 16, q = r * Math.cos(TAU / 32); front(P, Math.sin(a) * q, dz + Math.cos(a) * q, a, () => { (i < 4 || i > 11 ? k : c).wall(-0.52, 0.03, 0.52, 0.03, y0 + 0.5, y1 - 0.25, W, { s: 'archOne', n: 1, m: 1 }); archTrim(f, 0, 0, y0 + 0.5, 1.0, y1 - y0 - 0.77, 0.14, 0.1, W, { seg: 5, key: false }); c.box(-1.02, 0.02, 0.3, 0.3, y0 + 0.1, y1, W, { top: false }); }); if (i % 6 === 5) yield; }
  const Y = y1 + 0.35, prof = [[1.02, 0], [1.0, 0.16], [0.93, 0.36], [0.8, 0.54], [0.62, 0.69], [0.4, 0.8], [0.18, 0.86], [0.14, 0.87]]; dome(k, 0, dz, Y, r, prof, 14, D, { glow: 0.45 }); for (let i = 0; i < 16; i++) { const a = (i + 0.5) * TAU / 16; for (let j = 0; j < prof.length - 2; j++) f.bar([Math.sin(a) * prof[j][0] * r, Y + prof[j][1] * r + 0.03, dz + Math.cos(a) * prof[j][0] * r], [Math.sin(a) * prof[j + 1][0] * r, Y + prof[j + 1][1] * r + 0.03, dz + Math.cos(a) * prof[j + 1][0] * r], 0.12, '#8b969b', { s: 'metal' }); } yield;
  const ly = Y + 0.86 * r; c.cyl(0, dz, 0.75, 0.7, ly, ly + 0.9, 8, W, { glow: [0.5, 0.4] }); c.lathe(0, dz, [[0.95, ly + 0.9], [0.7, ly + 1.3], [0.22, ly + 1.6], [0.08, ly + 1.9], [0.05, ly + 2.6]], 8, D, { s: 'copper', glow: 0.5 }); star(c, 0, ly + 3.0, dz, 0.42, 0.09, '#e9c868', { s: 'gold', glow: [0.8, 0.8] });
  // steps into the niche, lamps, back apse
  k.box(0, Z - 0.75, 6.2, 1.7, 0, PL, '#a59d97', { s: 'granite', topS: 'granite' }); steps(c, 0, Z + 0.1, 5.7, 4, PL); for (const s of [-1, 1]) lantern(P, s * 3.95, 2.9, Z + 0.42, 1.3); front(P, 0, -10.6, Math.PI, () => { archRow(P, 15.2, 5, 5.9, 1.3, 3.9, W, { wall: B, skip: (i) => i === 2 }); archRow(P, 15.2, 5, PL + 1, 1.3, 2.9, W, { wall: B, skip: (i) => i === 2 }); corbels(f, 15.2, H - 0.75, 0.75, W, 0.62); band(c, 0, 15.2, 0.14, 5.45, 5.7, W); }); k.cyl(0, -10.4, 2.2, 2.2, 0, 7.4, 10, B, { s: 'plain', top: false }); c.lathe(0, -10.4, [[2.45, 7.4], [1.6, 8.4], [0.05, 8.9]], 10, RF, { s: 'copper' });
}
export const solids = () => [[0, -0.9, 7.6, 9.7, 0, 0, H + 1], [0, -1.6, 6.3, 6.3, 0, H, 17], [0, -10.9, 2.1, 1.6, 0, 0, 8], ...[-1, 1].flatMap((s) => [[s * 6.05, Z - 0.5, 1.5, 0.75, 0, 0, 14.9], [s * 3.95, Z - 0.5, 0.6, 0.85, 0, 0, 14.5]]), [0, Z - 0.5, 4.4, 0.85, 0, 9.5, 14.5]];
export const supports = () => [{ kind: 'flat', x: 0, z: Z - 0.6, hw: 3.0, hd: 0.78, y: PL }, { kind: 'ramp', x: 0, z: Z + 0.78, hw: 2.85, hd: 0.68, y: PL, y1: 0 }];
export const doors = [-1, 0, 1].map((i) => ({ id: i ? (i < 0 ? 'left' : 'right') : 'main', x: i * 1.95, y: PL, z: Z - 1.3, rotY: 0, w: 1.35, h: 2.2, kind: 'double' }));
export const lamps = [{ pos: [0, 3.8, Z + 0.6], color: '#ffd9a4', intensity: 34, range: 13 }];
export const light = { by: 'church', share: 0.9, flood: [1.0, 0.82, 0.56], power: 0.95 };
