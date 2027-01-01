/** Hotel «Харьков»: tall ochre slab at the round square, lower wing along the square towards Sumska. Front +z. */
import { block, balcony, steps, door, roofBits, column, lantern } from './parts.js';
import { sign } from './letters.js';
const C = '#d2b88a', L = '#e6d8b8', B = '#a87d66', FH = 2.62;
export function* build(P) {
  const { shell: k, core: c, fine: f } = P, z = 0, d = 15, e = z + d / 2, base = { fh: FH, col: C, trim: L, base: B, baseS: 'shop', gf: 3.7, plinth: 0.5, s: 'white', bay: 2.33 };
  // ten-storey slab with a deep flat cornice
  const H = block(P, -10, z, 28, d, { ...base, fl: 9, nf: 12, ns: 6, topS: 'white', cor: 1.05, par: 0.5, down: true }), y = (i) => 0.5 + 3.7 + (i - 1) * FH; roofBits(P, -16, z, 10, 10, H - 0.5, 3); roofBits(P, -3, z, 10, 10, H - 0.5, 8); yield;
  for (const x of [-22.83, -15.83, -4.17, 2.83]) for (let i = 2; i < 8; i++) balcony(P, x, e, 1.9, 0.95, y(i) + 0.1, L, { solid: i % 2 ? '#c4a678' : null }); for (const x of [-20.5, -18.2, -13.5, -11.2, -8.8, -6.5, -1.8, 0.5]) if (Math.round(x * 2) % 3) balcony(P, x, e, 1.7, 0.35, y(3) + 0.1, L); yield;
  for (const X of [-1, 1]) for (let i = 2; i < 8; i++) for (const q of [-1, 0, 1]) { if (X > 0 && i < 6) continue; for (const K of [P.core, P.fine]) K.push(X > 0 ? 4 : -24, 0, q * 4.9, X * Math.PI / 2); P.core.box(0, 0.45, 2, 0.9, y(i) - 0.08, y(i) + 0.1, L, { bot: true }); P.core.box(0, 0.86, 2, 0.1, y(i) + 0.1, y(i) + 0.95, '#c4a678'); for (const s of [-1, 1]) P.core.box(s * 0.95, 0.45, 0.1, 0.9, y(i) + 0.1, y(i) + 0.95, '#c4a678'); for (const K of [P.core, P.fine]) K.pop(); } yield;
  // pilaster strips and the entrance under a canopy
  for (const x of [-24 + 0.3, -17, -12.3, -7.7, -3, 3.7]) c.box(x, e + 0.1, 0.5, 0.24, 4.2, y(8), L, { glow: [0, 0.9] }); c.box(-10, e + 1.7, 9.5, 3.4, 3.45, 3.85, L, { bot: true, top: '#6d6a66' }); for (const x of [-14.2, -10.4, -9.6, -5.8]) column(k, x, e + 3, 0.27, 0.35, 3.45, L, { n: 8, glow: [1, 0.6] }); k.box(-10, e + 1.8, 10.5, 3.6, 0, 0.35, '#a59d97', { s: 'granite', topS: 'granite' }); steps(k, -10, e + 3.6, 10.5, 2, 0.35); for (const x of [-12, -8]) door(P, x, e + 0.02, 2, 2.6, 0.35, L, { lamps: false }); for (const x of [-12, -10, -8]) c.disc(x, e + 1.9, 0.2, 3.43, 8, '#ffe9c4', { s: 'lampW', down: true });
  // sign on the roof edge in light letters: a plain word, no brand
  sign(k, -10, H + 0.15, e + 0.55, 'ХАРЬКОВ', 1.8, 'lampW'); yield;
  // lower wings
  const h2 = block(P, 9, z + 0.6, 10, d - 1, { ...base, fl: 7, nf: 4, hide: 'l', cor: 0.7, down: true }); roofBits(P, 9, z, 7, 9, h2 - 0.5, 5); yield; const h3 = block(P, 19, z, 10, d - 2, { ...base, col: '#cbb081', fl: 6, nf: 4, hide: 'l', cor: 0.6, down: true }); roofBits(P, 19, z, 7, 9, h3 - 0.5, 6); for (const x of [5.2, 7.9, 10.1, 12.8]) for (const i of [3, 5]) balcony(P, x, z + 0.6 + (d - 1) / 2, 1.8, 0.5, y(i) + 0.1, L); for (let i = 0; i < 4; i++) lantern(P, 5.5 + i * 5.2, 3, e - (i > 1 ? 1 : 0.4) + 0.3, 1.2);
}
export { sign };
export const solids = () => [[-10, 0, 14, 7.5, 0, -1, 25], [9, 0.6, 5, 7, 0, -1, 21], [19, 0, 5, 6.5, 0, -1, 18], ...[-14.2, -10.4, -9.6, -5.8].map((x) => [x, 10.5, 0.3, 0.3, 0, -1, 3.5])];
export const supports = () => [{ kind: 'flat', x: -10, z: 9.3, hw: 5.25, hd: 1.8, y: 0.35 }, { kind: 'ramp', x: -10, z: 11.44, hw: 5.25, hd: 0.34, y: 0.35, y1: 0 }];
export const doors = [{ id: 'main', x: -12, y: 0.35, z: 7.5, rotY: 0, w: 2, h: 2.6, kind: 'double' }, { id: 'restaurant', x: -8, y: 0.35, z: 7.5, rotY: 0, w: 2, h: 2.6, kind: 'double' }];
export const light = { by: 'hotel', flood: [1.0, 0.86, 0.6], power: 0.9 };
