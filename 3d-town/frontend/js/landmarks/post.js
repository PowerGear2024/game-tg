/** Main post office on the station square (1927-29, A. Mordvinov): constructivism in reinforced concrete. Long horizontal bands of windows, a flat roof, in the middle a stair tower with tall glazing and the traces of round clocks on its upper corners, four small balconies that were made for carrier pigeons. Front +z = the square. */
import { lantern, roofBits, steps, mix } from './parts.js';
import { front, band } from './house.js';
import { text } from './letters.js';
const C = '#cfcbc0', C2 = '#b9b4a8', W = '#e4e1d8', ST = '#6b6866', RF = '#565c61', PL = 0.6, FH = 3.05, TH = 18.2, TW = 5.4, L = 27, F = 5.6, BK = -6.8;
const Y = (i) => PL + 0.55 + i * FH;
/** Ring of a clock without hands in the plaster. */
const dial = (c, x, y, z, r) => { const n = 16; for (let i = 0; i < n; i++) { const a = i / n * 6.2832, b = (i + 1) / n * 6.2832, p = (t, R) => [x + Math.cos(t) * R, y + Math.sin(t) * R, z]; c.quad([p(a, r * 0.84), p(a, r), p(b, r), p(b, r * 0.84)].reverse(), C2, { glow: [0.6, 0.6] }); } for (let i = 0; i < 12; i++) { const a = i / 12 * 6.2832; c.box(x + Math.cos(a) * r * 0.68, z, 0.09, 0.03, y + Math.sin(a) * r * 0.68 - 0.06, y + Math.sin(a) * r * 0.68 + 0.06, C2, { bot: true }); } };
export function* build(P) {
  const { shell: k, core: c, fine: f } = P; k.g0 = c.g0 = f.g0 = 0.5; const zc = (F + BK) / 2, D = F - BK, FL = 4, H = Y(FL) + 0.5;
  // wings: painted horizontal bands, the storeys step back at the ends
  k.box(0, zc, L + 0.2, D + 0.2, 0, PL, ST, { s: 'granite', top: false }); k.box(0, zc, L, D, PL, Y(0), C, { top: false, glow: [1, 1] });
  for (let i = 0; i < FL; i++) k.box(0, zc, L, D, Y(i), Y(i + 1), C, { s: 'dzLong', nf: 9, ns: 5, m: 1, top: false, glow: [0.95 - i * 0.14, 0.82 - i * 0.14] }); k.box(0, zc, L, D, Y(FL), H, C, { top: RF, glow: [0.35, 0.35] }); c.box(0, zc, L + 0.3, D + 0.3, H, H + 0.16, W, { bot: true, top: false }); k.box(0, zc, L - 0.5, D - 0.5, H - 0.1, H + 0.02, RF, { top: RF }); roofBits(P, -8, zc, 8, 7, H, 3); roofBits(P, 8, zc, 8, 7, H, 8); yield;
  for (const s of [-1, 1]) front(P, s * (TW / 2 + (L - TW) / 4), F, 0, () => { const w = (L - TW) / 2; for (let i = 0; i < FL; i++) { band(c, 0, w, 0.16, Y(i) + FH * 0.235 - 0.12, Y(i) + FH * 0.235, W, { glow: [0.8 - i * 0.1, 0.8 - i * 0.1] }); f.box(0, 0.06, w, 0.12, Y(i) + FH * 0.825, Y(i) + FH * 0.825 + 0.1, W, { bot: true }); }
    // balconies for the pigeons: small slabs with a solid front
    for (const i of [1, 2]) { const x = s * (w / 2 - 1.2), y = Y(i) + 0.15; c.box(x, 0.45, 1.5, 0.9, y - 0.14, y, W, { bot: true }); c.box(x, 0.86, 1.5, 0.1, y, y + 0.72, C2, { glow: [0.5, 0.5] }); for (const q of [-1, 1]) c.box(x + q * 0.7, 0.45, 0.1, 0.9, y, y + 0.72, C2); }
    // ground floor: counters hall with larger panes and a canopy on thin posts
    k.wall(-w / 2 + 0.4, 0.05, w / 2 - 0.4, 0.05, PL + 0.3, Y(0) + FH * 0.9, C, { s: 'shop', n: 4, m: 1, glow: [1, 0.9] }); }); yield;
  // tower: two blind shoulders, a tall glazed slot, clock traces, parapet
  const z1 = F + 0.9, zb = -1.6; k.box(0, (z1 + zb) / 2, TW, z1 - zb, PL, TH, C, { s: { f: 'plain', b: 'plain', l: 'plain', r: 'plain' }, top: RF, glow: [1, 0.5] }); k.box(0, z1 / 2, TW + 0.2, z1 + 0.2, 0, PL, ST, { s: 'granite', top: false });
  front(P, 0, z1, 0, () => { k.wall(-1.5, 0.05, 1.5, 0.05, 4.2, TH - 1.1, C, { s: 'dzStair', n: 2, m: 5, glow: [0.9, 0.5] }); for (const q of [-1.62, 1.62]) c.box(q, 0.14, 0.24, 0.28, 4.0, TH - 0.9, W, { top: W, glow: [0.95, 0.5] }); c.box(0, 0.1, 0.16, 0.2, 4.2, TH - 1.1, W, { top: false, glow: [0.9, 0.5] }); for (let i = 1; i < 5; i++) f.box(0, 0.09, 3.0, 0.16, 4.2 + i * (TH - 5.3) / 5 - 0.07, 4.2 + i * (TH - 5.3) / 5 + 0.07, W, { bot: true });
    for (const q of [-1, 1]) dial(c, q * 2.17, TH - 1.1, 0.025, 0.47); k.wall(-1.45, 0.04, 1.45, 0.04, PL, 3.35, C, { s: 'door', n: 2, m: 1, glow: [1, 1] }); k.box(0, 0.6, 4.6, 1.3, 3.4, 3.62, W, { bot: true, glow: [1, 1] }); text(c, 0, 3.72, 1.05, 'ПОШТАМТ', 0.62, '#3c4a63', { depth: 0.14, t: 0.19, gap: 0.3, glow: [1, 1] }); c.box(0, 1.12, 4.1, 0.08, 3.62, 3.72, '#5a5d61', { s: 'metal' }); });
  c.box(0, (z1 + zb) / 2, TW + 0.25, z1 - zb + 0.25, TH, TH + 0.22, W, { bot: true, top: false }); k.bar([1.6, TH, 1], [1.6, TH + 3.2, 1], 0.1, '#8d9297', { s: 'metal' }); f.bar([1.6, TH + 2.4, 1], [2.3, TH + 2.4, 1], 0.05, '#8d9297', { s: 'metal' }); yield;
  for (const s of [-1, 1]) front(P, s * TW / 2, z1 - 1.8, s * Math.PI / 2, () => { k.wall(-1.2, 0.04, 1.2, 0.04, H + 0.7, TH - 1.3, C, { s: 'dzStair', n: 2, m: 1 }); });
  // ends and the yard side
  for (const s of [-1, 1]) front(P, s * L / 2, zc, s * Math.PI / 2, () => { for (let i = 0; i < FL; i++) { band(c, 0, D, 0.14, Y(i) + FH * 0.235 - 0.12, Y(i) + FH * 0.235, W); f.box(0, 0.06, D, 0.12, Y(i) + FH * 0.825, Y(i) + FH * 0.825 + 0.1, W, { bot: true }); } }); front(P, 0, BK, Math.PI, () => { for (let i = 0; i < FL; i++) band(f, 0, L, 0.14, Y(i) + FH * 0.235 - 0.12, Y(i) + FH * 0.235, W); k.box(-5, 0.06, 2.4, 0.12, 0.05, 2.8, '#5b5f63'); k.box(6, 0.06, 2.4, 0.12, 0.05, 2.8, '#5b5f63'); k.box(0, 1.1, 20, 2.0, 0.95, 1.1, W, { bot: true }); });
  k.box(0, z1 + 0.45, 3.4, 0.9, 0, PL, '#a59d97', { s: 'granite', topS: 'granite' }); steps(k, 0, z1 + 0.9, 3.4, 4, PL); for (const s of [-1, 1]) lantern(P, s * 2.1, 2.5, z1, 1.1);
  // letter boxes beside the door
  for (const s of [-1, 1]) { k.box(s * 3.4, F + 0.35, 0.55, 0.42, 0.75, 1.65, '#2f5f9a', { s: 'metal', bot: true }); k.box(s * 3.4, F + 0.3, 0.12, 0.12, 0, 0.75, '#3c4043', { s: 'metal' }); f.box(s * 3.4, F + 0.57, 0.36, 0.04, 1.4, 1.46, '#e8c54a'); }
}
export const solids = () => [[0, (F + BK) / 2, L / 2, (F - BK) / 2, 0, 0, Y(4) + 0.5], [0, (F + 0.9 - 1.6) / 2, TW / 2, (F + 2.5) / 2, 0, 0, TH], ...[-1, 1].map((s) => [s * 3.4, F + 0.35, 0.28, 0.21, 0, 0, 1.65])];
export const supports = () => [{ kind: 'flat', x: 0, z: F + 1.35, hw: 1.7, hd: 0.45, y: PL }, { kind: 'ramp', x: 0, z: F + 2.48, hw: 1.7, hd: 0.68, y: PL, y1: 0 }];
export const doors = [{ id: 'main', x: 0, y: PL, z: F + 0.94, rotY: 0, w: 2.7, h: 2.5, kind: 'double' }];
export const lamps = [{ pos: [0, 2.9, F + 2.6], color: '#ffe2b8', intensity: 34, range: 13 }];
export const light = { by: 'office', flood: [1.0, 0.88, 0.68], power: 0.85 };
