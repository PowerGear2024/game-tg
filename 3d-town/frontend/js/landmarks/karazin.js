/** Karazin University (former House of Projects): 14-storey stepped tower with wings along the arc. Origin 74 m from the centre of the round. */
import { at, block, column, steps, door, roofBits, rad, mix, lantern } from './parts.js';
const R0 = 74, C = '#cbb08a', L = '#dcc8a4', B = '#b99c78', FH = 2.55, pol = (a, r) => [Math.sin(a * rad) * r, R0 - Math.cos(a * rad) * r];
export function* build(P) {
  const { shell: k, core: c, fine: f } = P, base = { fh: FH, col: C, base: B, baseS: 'rust', trim: L, topS: 'stSmall', down: true, gf: 3.1, plinth: 0.9 };
  // body behind the tower
  const zb = R0 - 73; let y = block(P, 0, zb, 20, 10, { ...base, fl: 11, nf: 8 }); roofBits(P, -7, zb, 6, 8, y - 0.5, 2); roofBits(P, 7, zb, 6, 8, y - 0.5, 5); yield;
  // the tower: solid corner pylons, three tall window strips between them, a crown with small windows
  { const z = R0 - 69.6, w = 10.4, d = 11, e = z + d / 2, h = 0.9 + 3.1 + 13 * FH, ys = 4 + FH, y1 = h - FH * 2.1; k.box(0, z, w + 0.16, d + 0.16, 0, 0.9, '#6d5f58', { s: 'granite', top: false }); k.box(0, z, w, d, 0.9, h, C, { s: { f: false, b: 'st', l: 'st', r: 'st' }, bay: 2.4, fh: FH, top: false, glow: [0, 1] });
    k.wall(-w / 2, e, -3, e, 0.9, h, L, { s: 'tiles', glow: [0.95, 0.9] }); k.wall(3, e, w / 2, e, 0.9, h, L, { s: 'tiles', glow: [0.95, 0.9] }); k.wall(-3, e, 3, e, 0.9, ys, B, { s: 'rust', n: 3, m: 2 }); k.wall(-3, e, 3, e, ys, y1, C, { s: 'stTall', n: 3, m: 9, glow: [0.4, 0.8] }); k.wall(-3, e, 3, e, y1, h, L, { s: 'stSmall', n: 3, m: 2, glow: [0.8, 1] });
    for (const x of [-3.05, -1, 1, 3.05]) c.box(x, e + 0.12, 0.42, 0.3, ys, y1 + 0.2, L, { glow: [0.9, 0.6] }); c.box(0, e + 0.14, 6.6, 0.34, y1 + 0.1, y1 + 0.42, L, { bot: true });
    k.box(0, z, w + 1.1, d + 1.1, h, h + 0.4, L, { bot: '#8a765b' }); k.box(0, z, w - 0.3, d - 0.3, h + 0.4, h + 1.8, C, { s: 'stSmall', nf: 5, ns: 5, m: 1, top: false, glow: [1, 0.6] }); k.box(0, z, w + 0.3, d + 0.3, h + 1.8, h + 2.1, L, { bot: '#8a765b', top: '#5b6067' }); c.box(0, z, w + 0.5, d + 0.5, h - 0.3, h, L, { bot: '#8a765b', top: false }); c.box(0, z - 1, 5, 4.5, h + 2.1, h + 3.3, C, { top: '#5b6067' });
    k.bar([1, h + 3.2, z - 1], [1, h + 8, z - 1], 0.12, '#b9bcc0', { s: 'metal' }); c.bar([-1.6, h + 3.2, z - 1.6], [-1.6, h + 5.6, z - 1.6], 0.08, '#b9bcc0', { s: 'metal' }); for (const q of [5.4, 6.4]) c.bar([0.4, h + q, z - 1], [1.6, h + q, z - 1], 0.06, '#b9bcc0', { s: 'metal' });
    for (let i = 0; i < 14; i++) for (const s of [-1, 1]) f.box(s * (w / 2 - 0.12), e + 0.04, 0.34, 0.12, 1.2 + i * 2.5, 2.9 + i * 2.5, mix(L, '#ffffff', 0.25), { top: false }); } yield;
  // portico: a half ring of white columns under a flat entablature
  { const e = R0 - 64.1, H = 6.3, n = 10, pt = (a, r) => [Math.sin(a) * r, e + Math.cos(a) * r * 0.72], ring = (r) => Array.from({ length: 17 }, (_, i) => pt(-Math.PI / 2 + i / 16 * Math.PI, r)); k.prism(ring(6.9), 0, 0.25, '#a59d97', { s: 'granite', topS: 'granite' }); k.prism(ring(6.4), 0.25, 0.5, '#aea69f', { s: 'granite', topS: 'granite' });
    for (let i = 0; i < n; i++) { const [x, z] = pt(-Math.PI / 2 + (i + 0.5) / n * Math.PI, 5.6); column(k, x, z, 0.33, 0.5, H, '#efe6d3', { n: 10, glow: [1, 0.5] }); } k.prism(ring(6.1), H, H + 1.0, '#efe6d3', { bot: true, top: '#8d8a84', glow: [0.7, 0.5] }); c.prism(ring(6.5), H + 1.0, H + 1.22, '#f3ecdc', { bot: true, top: '#8d8a84' });
    for (const x of [-2.7, 0, 2.7]) door(P, x, e + 0.02, 1.8, 3, 0.5, '#efe6d3', { lamps: false }); for (const s of [-1, 1]) for (const x of [1.4, 3.6]) c.disc(s * x, e + 2.2, 0.22, H - 0.02, 8, '#fff1d6', { s: 'lampW', down: true }); } yield;
  for (const s of [-1, 1]) {
    // ten-storey shoulders stepping forward
    at(P, ...p3(s * 10.6), -s * 10.6 * rad, () => { const H = block(P, 0, R0 - 71, 7.6, 13.4, { ...base, fl: 10, nf: 3 }); roofBits(P, 0, R0 - 72, 6, 9, H - 0.5, 7 + s); }); yield;
    // wings along the arc and the end pavilions
    at(P, ...p3(s * 15.6), -s * 15.6 * rad, () => { const H = block(P, 0, R0 - 71.8, 9.4, 10.4, { ...base, fl: 8, nf: 4, hide: 'lr' }); roofBits(P, 0, R0 - 72, 8, 8, H - 0.5, 3 + s); for (const q of [-1, 0, 1]) c.box(q * 2.35, R0 - 66.5, 0.5, 0.26, 4, 0.9 + 3.1 + 6 * FH, L, { glow: [0.2, 0.9] }); }); yield;
    at(P, ...p3(s * 20.6), -s * 20.6 * rad, () => { const H = block(P, 0, R0 - 70, 8, 17.6, { ...base, fl: 8, nf: 3 }); roofBits(P, 0, R0 - 72, 6, 12, H - 0.5, 11 + s); for (const q of [-1, 1]) c.box(q * 1.33, R0 - 61.1, 0.5, 0.26, 4, 0.9 + 3.1 + 6 * FH, L, { glow: [0.2, 0.9] }); lantern(P, 0, 3.1, R0 - 61.2, 1.3); }); yield;
  }
}
const p3 = (a) => { const [x, z] = pol(a, R0); return [x, 0, z]; };
export function solids() {
  const out = [[0, 1, 10, 5, 0, -1, 32], [0, R0 - 69.6, 5.2, 5.5, 0, -1, 40]], put = (a, r, w, d, h) => { const [x, z] = pol(a, r); out.push([x, z, w / 2, d / 2, -a * rad, -1, h]); };
  for (const s of [-1, 1]) { put(s * 10.6, 71, 7.6, 13.4, 29); put(s * 15.6, 71.8, 9.4, 10.4, 24); put(s * 20.6, 70, 8, 17.6, 24); } for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i + 0.5) / 10 * Math.PI; out.push([Math.sin(a) * 5.6, R0 - 64.1 + Math.cos(a) * 5.6 * 0.72, 0.4, 0.4, 0, -1, 6.4]); } return out;
}
/** two low steps in half ellipses, laid out as rectangles */
export const supports = () => { const e = R0 - 64.1, f = (hw, d, y) => ({ kind: 'flat', x: 0, z: e + d / 2, hw, hd: d / 2, y }); return [f(6.1, 2.2, 0.25), f(4.6, 3.7, 0.25), f(2.9, 4.5, 0.25), f(5.5, 2.1, 0.5), f(4.1, 3.5, 0.5), f(2.5, 4.2, 0.5)]; };
export const doors = [{ id: 'main', x: 0, y: 0.5, z: R0 - 64.1, rotY: 0, w: 1.8, h: 3, kind: 'double' }];
export const light = { office: 1, share: 0.8, flood: [1.0, 0.95, 0.86], power: 0.75 };
