/** Main entrance of the Central Park (1952, rebuilt 2006): white double colonnade on both sides of a wide passage, one entablature over all, vases and flower beds. Front +z = Sumska. */
import { balustrade, column, lantern } from './parts.js';
import { front, band, bed, pilaster, dentils, vase, windows } from './house.js';
import { text } from './letters.js';
const W = '#f6f2e8', W2 = '#e7dfcf', ST = '#a59d97', CX = [3.75, 6.1, 8.45, 10.8], CZ = 1.55, H0 = 0.34, H1 = 6.5, E = 7.7;
export function* build(P) {
  const { shell: k, core: c, fine: f } = P; k.g0 = c.g0 = f.g0 = 0.55; const low = k.q < 1;
  k.flat([[-13.6, -2.6], [13.6, -2.6], [13.6, 2.6], [-13.6, 2.6]], 0.045, '#b6ada4', { s: 'tiles' });
  for (const s of [-1, 1]) {
    for (const x of CX) for (const z of [-CZ, CZ]) { k.box(s * x, z, 1.1, 1.1, 0, H0, ST, { s: 'granite', topS: 'granite' }); column(low ? f : c, s * x, z, 0.4, H0, H1, W, { n: 9, glow: [1, 0.7] }); k.cyl(s * x, z, 0.37, 0.33, H0 + 0.1, H1 - 0.05, 6, W, { top: false, glow: [1, 0.7] }); } yield;
    // end piers with a niche and a vase in it
    k.box(s * 12.75, 0, 1.5, 4.3, 0, 0.6, ST, { s: 'granite', topS: 'granite' }); k.box(s * 12.75, 0, 1.3, 4.1, 0.6, H1, W, { top: false, glow: [1, 0.7] }); for (const z of [-1, 1]) front(P, s * 12.75, z * 2.05, z > 0 ? 0 : Math.PI, () => { pilaster(c, 0, 0.9, 0.12, 0.6, H1, W, { glow: [1, 0.7] }); for (let j = 0; j < 4; j++) f.box(0, 0.13, 0.5, 0.06, 1.5 + j * 1.2, 2.3 + j * 1.2, W2, { top: false }); });
    front(P, s * 13.4, 0, s * Math.PI / 2, () => { c.box(0, 0.06, 2.6, 0.12, 1.4, 5.6, W2, { bot: true }); vase(c, 0, 1.4, 0.3, 1.5, W); }); lantern(P, s * 3.75, 3.4, CZ + 0.4, 1.35); lantern(P, s * 8.45, 3.4, CZ + 0.4, 1.35); bed(P, s * 8.5, 3.55, 7.4, 1.1, 0.42); yield;
  }
  // entablature: architrave, frieze, cornice, soffit with lamps
  k.box(0, 0, 27, 4.1, H1, H1 + 0.42, W, { top: false, glow: [0.8, 0.8] }); k.box(0, 0, 26.8, 3.9, H1 + 0.42, E - 0.3, W2, { top: false, glow: [0.7, 0.7] }); k.box(0, 0, 28, 5.1, E - 0.3, E, W, { bot: '#b9ae98', top: W, glow: [0.7, 0.7] }); k.flat([[-13.5, -2.05], [13.5, -2.05], [13.5, 2.05], [-13.5, 2.05]], H1, '#e9dfc8', { s: 'plain', down: true, glow: 0.95 }); c.box(0, 0, 27.3, 4.4, E - 0.5, E - 0.3, W, { bot: '#b9ae98', top: false, glow: [0.7, 0.7] });
  for (const z of [0, Math.PI]) front(P, 0, z ? -1.95 : 1.95, z, () => { dentils(f, 26.6, E - 0.68, E - 0.5, 0, 0.22, W, 0.42, 0.2); for (const s of [-1, 1]) for (const x of CX) for (let i = -1; i <= 1; i++) f.box(s * x + i * 0.2, 0.04, 0.12, 0.08, H1 + 0.5, E - 0.72, W, { top: false }); }); for (const s of [-1, 1]) for (const x of [4.9, 7.3, 9.6]) c.box(s * x, 0, 0.4, 0.4, H1 - 0.06, H1 - 0.01, '#ffe9c4', { s: 'lampN', bot: true, top: false }); yield;
  // middle: attic with the name, flanked by vases
  k.box(0, 0, 10.4, 2.6, E, E + 1.55, W, { top: W, glow: [0.9, 0.7] }); k.box(0, 0, 11, 3.2, E + 1.55, E + 1.8, W, { bot: '#b9ae98', glow: [0.6, 0.6] }); c.box(0, 0, 10.7, 2.9, E, E + 0.2, W, { glow: [0.9, 0.9] }); for (const r of [0, Math.PI]) front(P, 0, r ? -1.3 : 1.3, r, () => { text(r ? f : c, 0, E + 0.52, 0.02, 'ЦЕНТРАЛЬНИЙ ПАРК', 0.66, '#3f7a4c', { depth: 0.12, t: 0.17, gap: 0.27, edgeCol: '#2f5f3a' }); });
  for (const s of [-1, 1]) { vase(k, s * 4.3, E + 1.8, 0, 1.5, W, { glow: 0.5 }); for (const z of [-2.1, 2.1]) balustrade(P, s > 0 ? 5.6 : -13.4, s > 0 ? 13.4 : -5.6, z, E, 0.8, W, 0.42); for (const x of [6.1, 10.8]) for (const z of [-2.1, 2.1]) vase(z < 0 ? f : c, s * x, E + 0.84, z, 0.95, W); }
}
export const solids = () => [-1, 1].flatMap((s) => [...CX.flatMap((x) => [-CZ, CZ].map((z) => [s * x, z, 0.55, 0.55, 0, 0, H1])), [s * 12.75, 0, 0.75, 2.15, 0, 0, E], [s * 8.5, 3.55, 3.7, 0.55, 0, 0, 0.42]]).concat([[0, 0, 13.5, 2.1, 0, H1, E + 0.5]]);
export const doors = [];
export const lamps = [-8.4, 0, 8.4].map((x) => ({ pos: [x, 5, x ? 0.5 : 2.8], color: '#ffe0b0', intensity: 20, range: 13 }));
export const light = { by: 'none', flood: [1.0, 0.88, 0.68], power: 0.8 };
