/** Northern building of the university: a long seven-storey arc with projecting ends and a taller middle. Origin 71 m from the centre of the round. */
import { at, block, column, steps, door, roofBits, rad, lantern } from './parts.js';
const R0 = 71, C = '#c5b390', L = '#d9caa9', B = '#a8917a', FH = 2.75, pol = (a, r) => [Math.sin(a * rad) * r, R0 - Math.cos(a * rad) * r], p3 = (a) => { const [x, z] = pol(a, R0); return [x, 0, z]; };
export function* build(P) {
  const { shell: k, core: c } = P, base = { fh: FH, col: C, base: B, baseS: 'rust', trim: L, gf: 3.2, plinth: 0.8, down: true, s: 'st' };
  let H = block(P, 0, R0 - 69, 11, 14, { ...base, fl: 8, nf: 5, topS: 'stSmall', cor: 0.6 }); roofBits(P, 0, R0 - 70, 9, 10, H - 0.5, 4); const e = R0 - 62;
  for (let i = 0; i <= 5; i++) c.box(-5.35 + i * 2.14, e + 0.12, 0.55, 0.3, 4, 0.8 + 3.2 + 6 * FH, L, { glow: [0.9, 0.9] }); for (const x of [-3.2, -1.07, 1.07, 3.2]) column(k, x, e + 1.7, 0.34, 0.4, 4.4, L, { sq: true, glow: [1, 0.4] }); k.box(0, e + 1.1, 8.2, 2.4, 4.4, 5.1, L, { bot: true, glow: [0.6, 0.3] }); steps(k, 0, e + 2.3, 9, 2, 0.4); k.box(0, e + 1.2, 9, 2.4, 0, 0.4, '#a59d97', { s: 'granite', topS: 'granite' }); for (const x of [-2.1, 0, 2.1]) door(P, x, e + 0.05, 1.5, 2.7, 0.4, L, { lamps: false }); lantern(P, -4.6, 3, e, 1.3); lantern(P, 4.6, 3, e, 1.3); yield;
  for (const s of [-1, 1]) {
    at(P, ...p3(s * 9.2), -s * 9.2 * rad, () => { const h = block(P, 0, R0 - 69.6, 13.2, 11.4, { ...base, fl: 7, nf: 6, hide: 'lr' }); roofBits(P, 0, R0 - 70, 11, 8, h - 0.5, 9 + s); for (let i = 1; i < 6; i += 1) c.box(-6.6 + i * 2.2, R0 - 63.8, 0.46, 0.24, 4, 0.8 + 3.2 + 6 * FH, L, { glow: [0.1, 0.9] }); }); yield;
    at(P, ...p3(s * 16.2), -s * 16.2 * rad, () => { const h = block(P, 0, R0 - 69, 7, 17, { ...base, fl: 7, nf: 2, s: 'stWide' }); roofBits(P, 0, R0 - 70, 6, 12, h - 0.5, 13 + s); for (const q of [-1, 0, 1]) c.box(q * 3.2, R0 - 60.4, 0.6, 0.26, 4, 0.8 + 3.2 + 6 * FH, L, { glow: [0.1, 0.9] }); }); yield;
  }
}
export function solids() { const out = [[0, R0 - 69, 5.5, 7, 0, -1, 25]], put = (a, r, w, d) => { const [x, z] = pol(a, r); out.push([x, z, w / 2, d / 2, -a * rad, -1, 22]); }; for (const s of [-1, 1]) { put(s * 9.2, 69.6, 13.2, 11.4); put(s * 16.2, 69, 7, 17); } for (const x of [-3.2, -1.07, 1.07, 3.2]) out.push([x, R0 - 60.3, 0.4, 0.4, 0, -1, 5]); return out; }
/** R0 - 62 = the wall with the doors */
export const supports = () => [{ kind: 'flat', x: 0, z: R0 - 60.8, hw: 4.5, hd: 1.2, y: 0.4 }, { kind: 'ramp', x: 0, z: R0 - 59.36, hw: 4.5, hd: 0.34, y: 0.4, y1: 0 }];
export const doors = [{ id: 'main', x: 0, y: 0.4, z: R0 - 62, rotY: 0, w: 1.5, h: 2.7, kind: 'double' }];
export const light = { office: 1, share: 0.7, flood: [0.92, 0.96, 1.0], power: 0.6 };
