/** Railway station Levada: a small house of the 1950s in light plaster with a tall arched middle, a clock and two low wings. Look not confirmed. Front +z = the square; the way to the trains leads through the gates on both sides. */
import { balustrade, lantern, roofBits, steps, mix } from './parts.js';
import { archTrim, archWin, pediment } from './classic.js';
import { front, band, windows, pilaster, dentils, cornice, archRow, vase, hip, quoins, obelisk } from './house.js';
import { text } from './letters.js';
import { clock } from './uspen.js';
const C = '#e6cfa4', W = '#f8f2e2', B = '#cdb283', ST = '#80766c', RF = '#8a4d3a', PL = 0.6, H = 5.1, HM = 7.3, F = 3.6, BK = -3.8, HW = 11.3, MW = 8.6;
export function* build(P) {
  const { shell: k, core: c, fine: f } = P; k.g0 = c.g0 = f.g0 = 0.56; const zc = (F + BK) / 2, d = F - BK;
  for (const s of [-1, 1]) { const w = HW - MW / 2, x = s * (MW / 2 + w / 2); k.box(x, zc, w + 0.14, d - 0.5, 0, PL, ST, { s: 'granite', top: false }); k.box(x, zc, w, d - 0.7, PL, H, C, { s: { f: 'plain', b: 'archPlain', l: s < 0 ? 'archPlain' : false, r: s > 0 ? 'archPlain' : false }, nf: 3, ns: 3, m: 1, top: false, glow: [1, 0.75] }); k.box(x, zc, w + 0.8, d + 0.1, H, H + 0.36, W, { bot: mix(W, '#40342a', 0.4), top: RF, glow: [0.75, 0.75] }); hip(k, x - s * 0.3, zc, w + 0.9, d, H + 0.36, 1.7, RF, w - 3.5, 0.3);
    front(P, x, F - 0.35, 0, () => { archRow(P, w, 3, PL + 0.75, 1.15, 2.6, W, { wall: C, glow: [1, 0.85], t: 0.2 }); for (let i = 0; i <= 3; i++) pilaster(c, -w / 2 + (i * (w - 0.5)) / 3 + 0.25, 0.4, 0.15, PL, H - 0.06, W, { glow: [1, 0.75] }); dentils(f, w, H - 0.14, H, 0, 0.3, W, 0.42); }); front(P, s * HW, zc, s * Math.PI / 2, () => { for (let i = -1; i <= 1; i++) archTrim(f, i * (d - 0.7) / 3, 0, PL + 0.72, 1.2, 3.3, 0.18, 0.12, W, { seg: 5 }); }); } yield;
  // middle hall
  k.box(0, zc, MW + 0.16, d + 0.16, 0, PL, ST, { s: 'granite', top: false }); k.box(0, zc, MW, d, PL, HM, C, { top: false, glow: [1, 0.7] }); cornice(P, 0, zc, MW, d, HM, 0.45, W, { h: 0.45, roof: RF, glow: [0.7, 0.7] });
  for (const [z, rot, main] of [[F, 0, 1], [BK, Math.PI, 0]]) front(P, 0, z, rot, () => { k.wall(-1.75, 0.04, 1.75, 0.04, PL, HM - 0.55, C, { s: 'archOne', n: 1, m: 1, glow: [1, 0.85] }); archTrim(c, 0, 0, PL, 3.4, HM - 1.25, 0.36, 0.24, W, { glow: [1, 0.85], seg: 9 }); k.wall(-1.1, 0.09, 1.1, 0.09, PL, PL + 2.4, W, { s: 'door', n: 2, m: 1, glow: [1, 1] }); c.box(0, 0.14, 3.4, 0.28, PL + 2.45, PL + 2.72, W, { bot: true, glow: [1, 1] }); for (const q of [-3.75, -2.5, 2.5, 3.75]) { pilaster(k, q, 0.5, 0.26, PL, HM - 0.06, W, { glow: [1, 0.75] }); } dentils(f, MW, HM - 0.16, HM + 0.1, 0, 0.36, W, 0.42);
    if (main) { k.box(0, -0.4, 5.6, 0.8, HM + 0.45, HM + 1.35, C, { top: W, glow: [0.65, 0.6] }); text(c, 0, HM + 0.58, 0.02, 'ЛЕВАДА', 0.62, '#7a3f2c', { depth: 0.1, t: 0.19, gap: 0.3, glow: [1, 1] }); pediment(k, 0, -0.45, 6.2, 0.95, 1.0, HM + 1.35, W, { fill: C, roof: RF, glow: [0.6, 0.5], back: true }); clock(P, 0, HM + 1.74, 0.2, 0.3); for (const q of [-1, 1]) obelisk(c, q * 3.9, HM + 0.45, -0.3, 0.6, 1.9, W, { glow: [0.6, 0.5] }); } }); hip(k, 0, zc, MW + 0.6, d + 0.6, HM + 0.45, 1.9, RF, 3, 0.4); yield;
  for (const [z, s] of [[F, 1], [BK, -1]]) front(P, 0, z, s > 0 ? 0 : Math.PI, () => { k.box(0, 0.35, 4.6, 0.7, 0, PL, '#a59d97', { s: 'granite', topS: 'granite' }); steps(k, 0, 0.7, 4.6, 4, PL); for (const q of [-1, 1]) lantern(P, q * 2.05, 2.7, 0, 1.1); });
}
export const solids = () => [[0, (F + BK) / 2, MW / 2, (F - BK) / 2, 0, 0, HM + 1.5], ...[-1, 1].map((s) => [s * (MW / 2 + HW) / 2, (F + BK) / 2, (HW - MW / 2) / 2, (F - BK) / 2 - 0.35, 0, 0, H + 1])];
export const supports = () => [[F, 0, 1], [BK, Math.PI, -1]].flatMap(([z, rot, s]) => [{ kind: 'flat', x: 0, z: z + s * 0.35, hw: 2.3, hd: 0.35, y: PL }, { kind: 'ramp', x: 0, z: z + s * 1.38, hw: 2.3, hd: 0.68, y: PL, y1: 0, rot }]);
export const doors = [{ id: 'main', x: 0, y: PL, z: F + 0.1, rotY: 0, w: 2.1, h: 2.35, kind: 'double' }, { id: 'tracks', x: 0, y: PL, z: BK - 0.1, rotY: Math.PI, w: 2.1, h: 2.35, kind: 'double' }];
export const lamps = [{ pos: [0, 3.2, F + 1.8], color: '#ffd9a4', intensity: 32, range: 13 }];
export const light = { by: 'office', share: 1, flood: [1.0, 0.84, 0.56], power: 0.95 };
