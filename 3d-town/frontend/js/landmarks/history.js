/** Historical museum: the red brick house of the old city pawnshop with light stone trim, arched windows and a stepped gable, behind it a wing of glass. Front +z = Constitution Square. */
import { lantern, roofBits, steps, mix } from './parts.js';
import { archTrim, archWin } from './classic.js';
import { front, band, windows, pilaster, dentils, cornice, obelisk } from './house.js';
import { text } from './letters.js';
const C = '#a5523c', W = '#e9dfcb', ST = '#756a62', RF = '#54605e', GL = '#8fb3b8', PL = 0.7, Y1 = 5.1, Y2 = 10.0, FB = -4.6;
export function* build(P) {
  const { shell: k, core: c, fine: f } = P; k.g0 = c.g0 = f.g0 = 0.58; const z0 = FB, z1 = 12.6, zm = (z0 + z1) / 2, d = z1 - z0;
  k.box(0, zm, 13.8, d + 0.2, 0, PL, ST, { s: 'granite', top: false }); k.box(0, zm, 13.6, d, PL, Y1, C, { s: { f: 'brk', b: 'brk', l: 'brkArch', r: 'brkArch' }, ns: 6, m: 1, top: false, glow: [1, 0.75] }); k.box(0, zm, 13.6, d, Y1, Y2, C, { s: { f: 'brk', b: 'brk', l: 'brkArch', r: 'brkArch' }, ns: 6, m: 1, top: false, glow: [0.75, 0.5] }); cornice(P, 0, zm, 13.6, d, Y2, 0.45, W, { h: 0.55, roof: RF, glow: [0.6, 0.6] });
  k.quad([[-7, Y2 + 0.5, z1 + 0.1], [0, Y2 + 2.8, z1 + 0.1], [0, Y2 + 2.8, z0], [-7, Y2 + 0.5, z0]], RF, { s: 'copper' }); k.quad([[0, Y2 + 2.8, z1 + 0.1], [7, Y2 + 0.5, z1 + 0.1], [7, Y2 + 0.5, z0], [0, Y2 + 2.8, z0]], RF, { s: 'copper' }); k.quad([[7, Y2 + 0.5, z0], [-7, Y2 + 0.5, z0], [0, Y2 + 2.8, z0], [0, Y2 + 2.8, z0]], C, { s: 'brk' }); yield; yield;
  front(P, 0, z1, 0, () => {
    // two tall arched windows on both sides of a projecting portal bay
    for (const s of [-1, 1]) { const x = s * 4.55; for (const q of [-1.1, 1.1]) { archWin(P, x + q, 0, PL + 0.7, 1.35, 3.0, W, { s: 'archOne', wall: C, glow: [1, 0.8], t: 0.17 }); archWin(P, x + q, 0, Y1 + 0.9, 1.35, 3.3, W, { s: 'archOne', wall: C, glow: [0.8, 0.6], t: 0.17 }); c.box(x + q, 0.14, 1.9, 0.28, PL + 0.5, PL + 0.7, W, { bot: true }); c.box(x + q, 0.14, 1.9, 0.28, Y1 + 0.7, Y1 + 0.9, W, { bot: true }); } for (const q of [-2.1, 2.1]) for (let j = 0; j < 9; j++) (j % 2 ? f : c).box(x + q * 0.985, 0.08, j % 2 ? 0.4 : 0.62, 0.16, PL + j * 1.02, PL + j * 1.02 + 0.56, W, { s: { f: 'plain', b: false, l: 'plain', r: 'plain' }, glow: [0.8, 0.8] }); }
    k.box(0, 0.35, 4.9, 0.7, 0, PL, ST, { s: 'granite', top: false }); k.box(0, 0.35, 4.8, 0.7, PL, Y2 + 0.4, C, { s: { f: 'brk', b: false, l: 'brk', r: 'brk' }, top: false, glow: [1, 0.55] });
  });
  front(P, 0, z1 + 0.7, 0, () => {
    archWin(P, 0, 0, PL, 2.1, 3.6, W, { s: 'archOne', wall: C, leaf: true, glow: [1, 0.9], t: 0.34, d: 0.3 }); for (const s of [-1, 1]) { k.cyl(s * 1.62, 0.18, 0.2, 0.18, PL + 0.4, Y1 - 0.85, 8, W, { top: false, glow: [1, 0.9] }); c.box(s * 1.62, 0.18, 0.56, 0.5, PL, PL + 0.4, W); c.box(s * 1.62, 0.18, 0.56, 0.5, Y1 - 0.85, Y1 - 0.55, W, { bot: true }); } c.box(0, 0.24, 4.2, 0.6, Y1 - 0.55, Y1 - 0.2, W, { bot: true, glow: [0.9, 0.9] }); for (let i = -1; i <= 1; i++) archWin(P, i * 1.28, 0, Y1 + 0.9, 0.95, 3.3, W, { s: 'archOne', wall: C, glow: [0.85, 0.65], t: 0.15 }); text(c, 0, Y1 - 0.13, 0.02, 'МУЗЕЙ', 0.56, '#f0d28a', { depth: 0.1, t: 0.17, glow: [1, 1], gap: 0.36 });
    for (const s of [-1, 1]) pilaster(c, s * 2.16, 0.42, 0.16, Y1, Y2 + 0.3, W, { glow: [0.8, 0.5] });
    // stepped gable
    const G = [[2.4, 0.4, 1.5], [1.75, 1.5, 2.6], [1.0, 2.6, 3.6]]; for (const [hw, a, b] of G) { k.box(0, -0.4, hw * 2, 0.8, Y2 + a, Y2 + b, C, { s: 'brk', top: W, glow: [0.6, 0.4] }); c.box(0, -0.4, hw * 2 + 0.24, 1.04, Y2 + b, Y2 + b + 0.16, W, { bot: true }); } for (const s of [-1, 1]) { obelisk(c, s * 2.1, Y2 + 1.66, -0.4, 0.4, 1.3, W); obelisk(c, s * 1.4, Y2 + 2.76, -0.4, 0.36, 1.1, W); } archWin(P, 0, 0.02, Y2 + 0.9, 0.9, 1.5, W, { s: 'archOne', wall: C, t: 0.14 }); c.box(0, 0.12, 5.1, 0.3, Y2 + 0.2, Y2 + 0.5, W, { bot: true, glow: [0.6, 0.6] });
  }); yield;
  front(P, 0, z1, 0, () => { for (const s of [-1, 1]) { band(c, s * 4.6, 4.4, 0.2, Y1 - 0.12, Y1 + 0.16, W, { glow: [0.9, 0.9] }); for (let i = 0; i < 8; i++) f.box(s * (2.75 + i * 0.57), 0.14, 0.28, 0.28, Y2 - 0.5, Y2 + 0.1, i % 2 ? W : C, { bot: true, top: false }); } });
  for (const s of [-1, 1]) front(P, s * 6.8, zm, s * Math.PI / 2, () => { const cw = d / 6; band(c, 0, d, 0.18, Y1 - 0.12, Y1 + 0.16, W); for (let i = 0; i < 6; i++) { const x = -d / 2 + (i + 0.5) * cw; archTrim(c, x, 0, PL + 0.62, cw - 1.28, 3.25, 0.17, 0.12, W, { seg: 5, key: false }); archTrim(c, x, 0, Y1 + 0.69, cw - 1.28, 3.62, 0.17, 0.12, W, { seg: 5, key: false }); f.box(x, 0.12, cw - 0.8, 0.24, PL + 0.44, PL + 0.6, W, { bot: true }); f.box(x, 0.12, cw - 0.8, 0.24, Y1 + 0.5, Y1 + 0.67, W, { bot: true }); } for (let i = 0; i <= 6; i++) pilaster(f, -d / 2 + 0.25 + i * (d - 0.5) / 6, 0.4, 0.14, PL, Y2 - 0.1, mix(C, '#40200f', 0.15), { caps: false }); dentils(f, d, Y2 - 0.16, Y2 + 0.12, 0, 0.34, W, 0.5); }); yield; yield;
  // glass wing of the new halls
  const a = -12.8, b = FB, m = (a + b) / 2; k.box(0, m, 13.9, b - a, 0, 0.5, '#8f9496', { s: 'granite', top: false }); k.box(0, m, 13.7, b - a, 0.5, Y2 + 1.2, GL, { s: 'curtain', nf: 7, ns: 4, m: 4, top: false, glow: [0.3, 0.3] }); k.box(0, m, 14.1, b - a + 0.3, Y2 + 1.2, Y2 + 1.6, '#d9dcdc', { bot: '#8d9496', top: '#7d8488' }); roofBits(P, 0, m, 10, 6, Y2 + 1.6, 9); for (let i = 0; i <= 7; i++) c.box(-6.85 + i * 13.7 / 7, a - 0.1, 0.12, 0.2, 0.5, Y2 + 1.2, '#dfe3e4', { s: 'metal', top: false });
  for (const s of [-1, 1]) for (let i = 0; i <= 4; i++) c.box(s * 6.95, a + i * (b - a) / 4, 0.2, 0.12, 0.5, Y2 + 1.2, '#dfe3e4', { s: 'metal', top: false });
  k.box(0, z1 + 1.15, 3.6, 0.9, 0, PL, '#a59d97', { s: 'granite', topS: 'granite' }); steps(k, 0, z1 + 1.6, 3.6, 4, PL); for (const s of [-1, 1]) lantern(P, s * 2.1, 3.1, z1 + 0.7, 1.3);
}
export const solids = () => [[0, 0, 6.95, 12.8, 0, 0, Y2 + 1], [0, 12.95, 2.45, 0.35, 0, 0, Y2 + 3]];
export const supports = () => [{ kind: 'flat', x: 0, z: 13.75, hw: 1.8, hd: 0.45, y: PL }, { kind: 'ramp', x: 0, z: 14.88, hw: 1.8, hd: 0.68, y: PL, y1: 0 }];
export const doors = [{ id: 'main', x: 0, y: PL, z: 13.3, rotY: 0, w: 1.95, h: 2.5, kind: 'double' }];
export const lamps = [{ pos: [0, 3.3, 15], color: '#ffd9a4', intensity: 36, range: 13 }];
export const light = { by: 'office', flood: [1.0, 0.78, 0.5], power: 0.95 };
