/** Shared palettes and small reusable pieces: legs, handles, drawer fronts, books, dishes, food, plants. */
import { rrect, archPts, TAU, lum, mix } from '../kit.js';
import { good } from '../textures.js';

const { sin, cos, PI, min, max, floor } = Math;
export { rrect, archPts, TAU, lum, mix, good };
export const WOODS = ['#ad7443', '#93623c', '#c4935c', '#7a5136', '#d6a970', '#a56b41'];
export const PAINTS = ['#ece4d6', '#7fa39a', '#8fb0c4', '#d9c7a8', '#c9785a', '#5f7f6a'];
export const FABS = ['#94745e', '#c0623a', '#5f7f6a', '#3f5f86', '#c99a3a', '#8a4a56', '#8f9a94', '#d2bb94'];
export const ACC = ['#e8b45a', '#f0e2c8', '#d9704a', '#7fa39a', '#c8553d', '#4f6f8f'];
export const BOOKC = ['#8a2f2a', '#2f5a6f', '#c9973a', '#3f6a45', '#5a3a6a', '#d9c7a0', '#a8562f', '#27405c', '#7a2f4a', '#e6dcc4', '#48756f', '#b5432f'];
export const pick = (a, i) => a[((i % a.length) + a.length) % a.length];
export const wood = (p, o = 0) => p.w || p.c || pick(WOODS, p.v + o);

// ---- hardware & joinery ----------------------------------------------------------------------------------------------
export function knob(k, x, y, z, r = .014, c) { k.brass(c); k.at(x, y, z, 0, PI / 2, 0, () => k.lathe(0, 0, 0, [[r * .45, 0], [r * .45, r * .9], [r, r * 1.3], [r * .85, r * 2], [0, r * 2.2]], { s: 8 })); }
export function handle(k, x, y, z, w = .12, vert = false, c) { k.met(c || '#b9a27c'); const a = vert ? [0, w / 2] : [w / 2, 0], q = (s, d) => [x + a[0] * s, y + a[1] * s, z + d]; k.tube([q(-1, 0), q(-1, .022), q(-.7, .028), q(.7, .028), q(1, .022), q(1, 0)], .0055, 5, { cap: false }); }
/** Shaker-style front: frame + inset panel. z = back plane, thickness t. */
export function front(k, x, y, z, w, h, c, { t = .02, fr = .05, paint = true, pc } = {}) {
  const S = () => (paint ? k.paint(c) : k.wood(c)); fr = min(fr, w * .28, h * .28); S();
  if (h < .16) { S(); k.box(x, y, z + t / 2, w, h, t, .007); k.tile(x, y + h * .17, z + t + .004, w * .88, h * .66, .006, .8); return; }
  for (const s of [-1, 1]) { k.slab(x + s * (w - fr) / 2, y, z + t / 2, fr, h, t, 'xXYZ', 1); k.slab(x, y + (s > 0 ? h - fr : 0), z + t / 2, w - fr * 2, fr, t, 'yYZ', 0); }
  if (pc) k.wood(pc); const g = h > w ? 1 : 0; k.slab(x, y + fr * .9, z + t * .28, w - fr * 1.8, h - fr * 1.8, t * .5, 'Z', g); k.tile(x, y + fr * 1.45, z + t * .85, w - fr * 2.9, h - fr * 2.9, .012, .6, g);
}
export function turned(k, x, z, h, r = .03, y = 0) { k.lathe(x, y, z, [[0, 0], [r * .55, 0], [r * .7, h * .06], [r * .5, h * .14], [r * .75, h * .3], [r, h * .55], [r * .7, h * .7], [r * 1.05, h * .74], [r * .7, h * .78], [r * 1.1, h * .82], [r * 1.1, h]], { s: 10 }); }
export function taper(k, x, z, h, r = .026, dx = 0, dz = 0, y = 0) { k.tube([[x + dx, y + r * .32, z + dz], [x, y + h, z]], (t) => r * (.55 + .45 * t), 8); }
export function foot(k, x, z, h, w = .05) { k.box(x, 0, z, w, h, w, .008, 1); }
/** Rounded slab (tabletop) with a softened outline in the xz plane; y = bottom. */
export function top(k, x, y, z, w, d, t = .035, r = .05, b = .01) { k.at(x, y, z, 0, -PI / 2, 0, () => k.prism(rrect(0, -d / 2, w, d, r, r > .08 ? 5 : 3), 0, t, b)); }

// ---- books & papers ----------------------------------------------------------------------------------------------------
export function books(k, x0, x1, y, z, hm, d = .17, { lean = true, dens = 1 } = {}) { // spines face +z at z
  let x = x0; const r = k.r;
  while (x < x1 - .016) {
    if (r() > dens) { x += .03 + r() * .05; continue; }
    const w = min(x1 - x, .018 + r() * .026), h = hm * (.7 + r() * .28), dd = d * (.8 + r() * .2), c = pick(BOOKC, floor(r() * 12)); k.matt(c, .7);
    const tilt = lean && r() < .06 && x + h * .25 < x1; k.at(x + w / 2, y, z - dd / 2, 0, 0, tilt ? -.2 : 0, () => { k.slab(0, 0, 0, w * .96, h, dd, 'xXZ'); k.paper().slab(0, h - .004, -.004, w * .8, .001, dd - .01, 'Y'); if (r() < .7) { k.brass().slab(0, h * .78, dd / 2, w * .96, .006, .002, 'Z'); k.slab(0, h * .16, dd / 2, w * .96, .006, .002, 'Z'); } else k.paper('#f0e2b8').slab(0, h * .5, dd / 2, w * .7, h * .22, .002, 'Z'); });
    x += w + (tilt ? h * .2 : .0015);
  }
}
export function bookFlat(k, x, y, z, ry = 0, w = .15, h = .028, d = .21, c = '#8a2f2a') { k.at(x, y, z, ry, () => { k.matt(c, .65).box(0, 0, 0, w, h, d, .004); k.paper().slab(.004, .005, 0, w, h - .01, d - .012, 'XzZ'); k.brass().slab(0, h, 0, w * .5, .001, d * .1, 'Y'); }); }
export function openBook(k, x, y, z, ry = 0, s = 1) { k.at(x, y, z, ry, () => { k.matt('#7a3a2a').box(0, 0, 0, .3 * s, .008, .21 * s, .003); for (const q of [-1, 1]) { k.paper(); k.sheet((u, v) => [q * u * .142 * s, .008 + .02 * sin(PI * min(1, u * 1.15 + .02)) * (1 - u * .5), (v - .5) * .2 * s], 5, 1, { flip: q > 0 }); k.matt('#8a8a92'); for (let i = 0; i < 6; i++) k.slab(q * .074 * s, .0245 - Math.abs(0), (-.075 + i * .028) * s, .09 * s, .0008, .004, 'Y'); } }); }
export function paper(k, x, y, z, ry = 0, i = 48, w = .15, h = .21) { k.at(x, y, z, ry, () => k.img(0, 0, 0, w, h, good(i), { rough: .95, horiz: true })); }

// ---- dishes & food -------------------------------------------------------------------------------------------------------
export function plate(k, x, y, z, r = .11, food, c = '#fbf8f0', rim = '#7a9ab8') {
  k.cer(c).lathe(x, y, z, [[0, 0], [r * .55, 0], [r * .62, .004], [r, .016], [r * .97, .019], [r * .62, .009], [0, .008]], { s: 14 }); k.cer(rim).lathe(x, y + .0155, z, [[r * .94, .0014], [r * .86, -.0012]], { s: 14 });
  const g = k.r; if (!food) return; const b = y + .008;
  if (food === 'pasta') { k.matt('#e8b850', .5); for (let i = 0; i < 6; i++) { const a = g() * TAU, q = r * .1 + g() * r * .25; k.loop(x + cos(a) * q * .5, b + .008 + i * .0055, z + sin(a) * q * .5, r * (.5 - i * .055), r * (.47 - i * .05), 1, .008, 10, 3); } k.plas('#b8351f').ball(x, b + .04, z, r * .3, .018, r * .27, 9); k.leafy('#5fa33c').leaf(x, b + .055, z, g() * 6, .3, .035, .022, { n: 2 }); k.leaf(x, b + .055, z, 3 + g(), .3, .03, .02, { n: 2 }); }
  else if (food === 'pie') { k.matt('#c98a3f', .7).lathe(x, b, z, [[0, 0], [r * .55, 0], [r * .7, .03], [r * .62, .036], [0, .032]], { s: 14 }); k.matt('#a3282a', .3).cyl(x, b + .03, z, r * .55, r * .55, .005, { s: 12 }); k.matt('#dca254', .7); for (let i = -1; i < 2; i++) { k.box(x + i * r * .32, b + .033, z, .012, .008, r * 1.05, .003); k.box(x, b + .036, z + i * r * .32, r * 1.05, .008, .012, .003); } }
  else if (food === 'chicken') { k.matt('#b8692c', .4).quadric(x, b + .035, z, r * .5, .035, r * .36, .9, .9, 12, 6); for (const s of [-1, 1]) { k.quadric(x + s * r * .32, b + .036, z + r * .28, r * .14, .022, r * .26, 1, 1, 8, 5); k.cer('#f0e6cc').rod([x + s * r * .32, b + .036, z + r * .5], [x + s * r * .34, b + .04, z + r * .68], .005, 5); } k.leafy('#6fae3c'); for (let i = 0; i < 7; i++) k.leaf(x, b + .004, z, i * .9, .15, r * .72, .04, { n: 3 }); }
  else if (food === 'cookies') { for (let i = 0; i < 6; i++) { const a = i * 1.05, q = i < 5 ? r * .42 : 0; k.matt('#c98d4c', .9).cyl(x + cos(a * 1.2) * q, b + (i < 5 ? 0 : .013), z + sin(a * 1.2) * q, .026, .024, .012, { s: 9, b: .004 }); k.matt('#4a2a1c'); for (let j = 0; j < 3; j++) k.ball(x + cos(a * 1.2) * q + cos(j * 2.1) * .012, b + (i < 5 ? .012 : .025), z + sin(a * 1.2) * q + sin(j * 2.1) * .012, .004, .003, .004, 5); } }
  else if (food === 'salad') { for (let i = 0; i < 9; i++) k.leafy(i % 2 ? '#7fbf4a' : '#5a9a38').leaf(x, b + .005, z, i * .7, .5, r * .6, .045, { n: 3, bend: 1 }); k.plas('#d8362a'); for (let i = 0; i < 4; i++) k.ball(x + cos(i * 1.6) * r * .3, b + .028, z + sin(i * 1.6) * r * .3, .013, .013, .013, 7); }
}
export function bowl(k, x, y, z, r = .08, c = '#d9704a', fill = '#c0452a') { k.cer(c).lathe(x, y, z, [[0, 0], [r * .5, 0], [r * .5, .008], [r * .85, r * .4], [r, r * .72], [r * .95, r * .74], [r * .8, r * .45], [r * .5, r * .3]], { s: 16 }); if (fill) k.plas(fill, .3).cyl(x, y + r * .4, z, r * .83, r * .84, r * .1, { s: 14, b: .004 }); }
export function fruit(k, x, y, z, r = .13, basket) {
  if (basket) k.wicker('#b98a4c').lathe(x, y, z, [[0, .002], [r * .7, 0], [r, r * .55], [r * .92, r * .56], [r * .66, .02]], { s: 14 }); else bowl(k, x, y, z, r, '#e9e2d0', null);
  const F = [['#d8362a', 1], ['#e8a02c', 1.05], ['#8fb83c', .95], ['#d8362a', .9], ['#e8c23a', 1], ['#e8a02c', 1]]; for (let i = 0; i < 6; i++) { const a = i * TAU / 5, q = i < 5 ? r * .5 : 0, s = r * .33 * F[i][1], h = y + r * (i < 5 ? .62 : .95); k.plas(F[i][0], .32).ball(x + cos(a) * q, h, z + sin(a) * q, s, s * .92, s, 9); k.matt('#5a3a20').rod([x + cos(a) * q, h + s * .8, z + sin(a) * q], [x + cos(a) * q + .004, h + s * 1.25, z + sin(a) * q], .0025, 4); }
  k.plas('#edc93e', .45); for (let i = 0; i < 3; i++) k.tube([0, 1, 2, 3, 4].map((t) => [x + r * (-.55 + t * .28), y + r * (.95 + .22 * sin(t * PI / 4)) + i * .003, z + r * (-.35 + i * .17) + .02 * sin(t * PI / 4)]), (t) => .014 * (.35 + .65 * sin(PI * min(.96, max(.06, t)))), 6);
}
export function mug(k, x, y, z, c = '#d9704a', ry = .6, liquid = '#5a3420') { k.cer(c).lathe(x, y, z, [[0, 0], [.028, 0], [.034, .006], [.036, .08], [.033, .08], [.031, .058]], { s: 10 }); k.plas(liquid, .15).cyl(x, y + .058, z, .031, .031, .006, { s: 10, cap: 2 }); k.at(x, y, z, ry, () => k.cer(c).tube([[.034, .066, 0], [.055, .064, 0], [.06, .042, 0], [.05, .022, 0], [.034, .018, 0]], .005, 4, { cap: false })); }
export function tea(k, x, y, z, c = '#5f8f8a') { k.cer(c).lathe(x, y, z, [[0, 0], [.04, 0], [.07, .025], [.075, .055], [.055, .09], [.03, .1], [.028, .106], [.02, .112], [0, .114]], { s: 16 }); k.ball(x, y + .122, z, .011, .011, .011, 7); k.tube([[x + .06, y + .04, z], [x + .095, y + .06, z], [x + .115, y + .098, z]], (t) => .015 - .008 * t, 7); k.tube([[x - .055, y + .09, z], [x - .1, y + .092, z], [x - .108, y + .06, z], [x - .07, y + .03, z]], .006, 5); }
export function pot(k, x, y, z, r = .11, h = .12, c = '#c3c8ce', { lid = false, soup = '#d08a34', ry = 0 } = {}) {
  k.met(c, .28).lathe(x, y, z, [[0, 0], [r * .92, 0], [r, h * .1], [r, h], [r * 1.05, h + .004], [r * .96, h + .004], [r * .95, h * .5]], { s: 18 });
  k.at(x, y, z, ry, () => { k.iron('#2b2b30'); for (const s of [-1, 1]) k.tube([[s * r, h * .75, -.03], [s * (r + .03), h * .78, -.022], [s * (r + .03), h * .78, .022], [s * r, h * .75, .03]], .006, 5); });
  if (lid) { k.met(c, .25).lathe(x, y + h, z, [[r * 1.02, .003], [r * .7, .026], [r * .15, .036], [0, .036]], { s: 18 }); k.iron().ball(x, y + h + .046, z, .014, .012, .014, 8); } else if (soup) { k.plas(soup, .25).cyl(x, y + h * .7, z, r * .95, r * .95, .006, { s: 14, cap: 2 }); for (let i = 0; i < 6; i++) k.plas(pick(['#d8562a', '#7fae3c', '#f0dca0'], i), .5).ball(x + cos(i * 2.3) * r * (.2 + .1 * (i % 4)), y + h * .7 + .008, z + sin(i * 2.3) * r * (.2 + .1 * (i % 4)), .014, .008, .012, 6); }
}
export function pan(k, x, y, z, r = .11, ry = .5, food = true) { k.iron('#26262a').lathe(x, y, z, [[0, 0], [r * .8, 0], [r, .032], [r * .95, .034], [r * .78, .007], [0, .007]], { s: 16 }); k.at(x, y, z, ry, () => k.wood('#6e3f26').tube([[r * .95, .026, 0], [r * 1.5, .042, 0], [r * 2.2, .046, 0]], (t) => .008 + t * .004, 6)); if (food) for (const [a, b] of [[-.3, -.1], [.32, .22]]) { k.cer('#fbf8ee', .35).cyl(x + a * r, y + .007, z + b * r, r * .36, r * .33, .006, { s: 10, b: .003 }); k.plas('#f0a82c', .25).ball(x + a * r, y + .013, z + b * r, .017, .01, .017, 8); } }
export function kettle(k, x, y, z, c = '#c0452a', ry = .5) { k.at(x, y, z, ry, () => { k.cer(c, .22).lathe(0, 0, 0, [[0, 0], [.075, 0], [.085, .012], [.075, .07], [.045, .105], [0, .11]], { s: 16 }); k.ball(0, .118, 0, .012, .011, .012, 7); k.tube([[.065, .045, 0], [.1, .075, 0], [.12, .105, 0]], (t) => .016 - .008 * t, 7); k.iron('#2b2b30').tube([[-.055, .08, 0], [-.05, .14, 0], [0, .165, 0], [.05, .14, 0], [.055, .08, 0]], .006, 6); }); }
export function bottle(k, x, y, z, c = '#3f6a45', h = .28, r = .034, label = true, s = 9) { k.cer(c, .1).lathe(x, y, z, [[0, 0], [r * .9, 0], [r, .006], [r, h * .55], [r * .85, h * .64], [r * .36, h * .76], [r * .34, h * .95], [r * .42, h * .96], [r * .42, h], [0, h]], { s }); if (label) k.paper('#f4e8cc').lathe(x, y, z, [[r + .0012, h * .18], [r + .0012, h * .46]], { s: 10 }); }
export function jar(k, x, y, z, fill = '#c8553d', h = .12, r = .036, lid = '#c79a5c') { k.cer(mix(fill, '#ffffff', .1), .12).lathe(x, y, z, [[0, 0], [r * .9, 0], [r, .008], [r, h * .74], [r * .8, h * .84]], { s: 10 }); k.matt(lid, .5).cyl(x, y + h * .84, z, r * .88, r * .88, h * .16, { s: 10, b: .003 }); k.paper('#fbf4e2').lathe(x, y, z, [[r + .001, h * .25], [r + .001, h * .58]], { s: 6, a0: -.9, a1: .9 }); }
export function loaf(k, x, y, z, ry = 0, s = 1, c = '#c9853c') { k.at(x, y, z, ry, () => { k.matt(c, .75).quadric(0, .042, 0, .115, .046, .058, .75, .8, 14, 7); k.matt(lum(c, 1.45), .9); for (let i = -1; i < 2; i++) k.at(i * .055, .083 - Math.abs(i) * .008, 0, .5, 0, -i * .12, () => k.quadric(0, 0, 0, .008, .005, .034, 1, 1, 6, 4)); }, s); }
export function baguette(k, x, y, z, ry = 0, s = 1, rx = 0) { k.at(x, y, z, ry, rx, 0, () => { k.matt('#d29448', .75).tube([[0, .03, -.26], [0, .032, -.13], [0, .034, 0], [0, .032, .13], [0, .03, .26]], (t) => .032 * (.35 + .65 * Math.pow(sin(PI * min(.97, max(.03, t))), .5)), 8); k.matt('#f0cf94', .9); for (let i = -2; i < 3; i++) k.at(0, .062, i * .085, .6, () => k.quadric(0, 0, 0, .007, .005, .03, 1, 1, 6, 4)); }, s); }
export function cake(k, x, y, z, r = .11, c = '#f4d8dc', top2 = '#c8364a') { k.cer('#fbf8f0').lathe(x, y, z, [[0, 0], [r * .5, 0], [r * .2, .02], [r * .2, .05], [r * 1.15, .06], [r * 1.15, .066], [0, .066]], { s: 18 }); k.matt('#b87a42').cyl(x, y + .066, z, r, r, .035, { s: 18 }); k.matt(c, .6).lathe(x, y + .098, z, [[r * 1.01, 0], [r * 1.01, .045], [r * .93, .056], [0, .056]], { s: 18 }); for (let i = 0; i < 8; i++) { const a = i * TAU / 8; k.matt('#fffaf2', .6).lathe(x + cos(a) * r * .74, y + .152, z + sin(a) * r * .74, [[.014, 0], [.012, .008], [0, .02]], { s: 7 }); k.plas(top2, .25).ball(x + cos(a) * r * .74, y + .175, z + sin(a) * r * .74, .009, .01, .009, 6); } }
export function candle(k, x, y, z, h = .1, lit = 'on') { k.brass().lathe(x, y, z, [[0, 0], [.035, 0], [.035, .004], [.012, .008], [.012, .02], [.018, .024], [0, .024]], { s: 10 }); k.cer('#fbf3df', .5).cyl(x, y + .022, z, .011, .011, h, { s: 8 }); if (lit) k.sprite(lit, 0, x, y + .02 + h, z, .03, .055, { color: '#ffd9a0' }); }
export function vase(k, x, y, z, h = .2, r = .05, c = '#5f8f8a', kind) { k.cer(c, .22).lathe(x, y, z, [[0, 0], [r * .6, 0], [r * .95, h * .25], [r, h * .45], [r * .5, h * .8], [r * .62, h], [r * .5, h], [r * .38, h * .8]], { s: 14 }); if (kind) bouquet(k, x, y + h * .92, z, r * 2.6, kind); }
export function towelHang(k, x, y, z, w, h, c, t = .02) { k.fab(c); const f = (u, v) => [x + (u - .5) * w, y - v * h, z + t * .5 + .006 * sin(u * 9 + v * 2) * v]; k.sheet(f, 6, 3, { uw: w, vw: h, flip: true }); k.sheet((u, v) => [x + (u - .5) * w, y - v * h * .82, z - t * .5 - .004 * sin(u * 8) * v], 5, 2, { uw: w, vw: h }); k.sheet((u, v) => { const a = v * PI; return [x + (u - .5) * w, y + sin(a) * .012, z - cos(a) * t * .5]; }, 5, 3, { uw: w, vw: .05, flip: false }); k.fab(lum(c, 1.5)).sheet((u, v) => { const p = f(u, .78 + v * .08); return [p[0], p[1], p[2] + .0025]; }, 6, 1, { uw: w, vw: .03, flip: true }); }
export function folded(k, x, y, z, w, d, n, cols, h = .035) { for (let i = 0; i < n; i++) { k.fab(pick(cols, i)); k.quadric(x + (k.r() - .5) * .008, y + h * (i + .5), z, w / 2, h / 2 * 1.02, d / 2, .5, .22, 14, 6); } }

// ---- plants --------------------------------------------------------------------------------------------------------------
export const POTS = ['#c26a3f', '#e9e2d2', '#4f7a78', '#8a5a3c', '#d9a24a', '#6a7078'];
export function planter(k, x, y, z, r, h, c = '#c26a3f', style = 0) {
  if (style === 2) k.wicker('#c08f52'); else k.cer(c, style === 1 ? .25 : .8);
  const P = style === 1 ? [[0, 0], [r * .62, 0], [r * .92, h * .3], [r, h * .62], [r * .9, h * .97], [r * .84, h], [r * .78, h * .97], [r * .78, h * .8]] : style === 2 ? [[0, 0], [r * .8, 0], [r * .96, h * .35], [r, h * .75], [r * .93, h], [r * .86, h], [r * .84, h * .8]] : [[0, 0], [r * .68, 0], [r * .7, h * .02], [r * .88, h * .74], [r, h * .75], [r, h * .98], [r * .96, h], [r * .88, h], [r * .86, h * .8]];
  k.lathe(x, y, z, P, { s: 16 }); if (style === 0) k.cer(lum(c, .8), .8).lathe(x, y, z, [[r * .755, h * .24], [r * .775, h * .34]], { s: 16 }); k.matt('#4a3020', 1).cyl(x, y + h * .78, z, r * .86, r * .8, h * .08, { s: 12, cap: 2 });
}
/** Leafy plant growing from (x,y,z). R = max horizontal radius, H = height. */
export function plant(k, type, x, y, z, R, H, dens = 1) {
  const g = k.r, n = (a) => max(3, Math.round(a * dens * (k.q < .8 ? .75 : 1)));
  if (type === 'ficus') { // small tree
    k.wood('#7a5230'); const tops = []; k.tube([[x, y, z], [x + R * .08, y + H * .25, z], [x - R * .04, y + H * .48, z]], (t) => .018 - .006 * t, 6);
    for (let i = 0; i < 5; i++) { const a = i * TAU / 5 + .4, h = y + H * (.55 + .27 * ((i * 2) % 5) / 5), p = [x + cos(a) * R * .42, h, z + sin(a) * R * .42]; k.wood('#7a5230').tube([[x - R * .02, y + H * (.3 + i * .04), z], p], .006, 4); tops.push(p); } tops.push([x, y + H * .84, z]);
    for (const [px, py, pz] of tops) for (let i = 0; i < n(13); i++) { const a = i * 2.4 + g(), t = i / 13; k.leafy(pick(['#4f8f3a', '#3f7d35', '#63a344'], i)); const L = R * .5 * (.75 + g() * .3); k.leaf(px, py + (t - .4) * H * .1, pz, a, .9 - t * 1.4, L, L * .52, { bend: 1.1, n: 3 }); }
  } else if (type === 'monstera') {
    for (let i = 0; i < n(13); i++) { const t = i / 13, a = i * 2.4 + g() * .4, h = H * (.4 + .5 * (1 - t)), q = R * (.25 + .5 * t); const p = [x + sin(a) * q, y + h * (1 - t * .25), z + cos(a) * q]; k.leafy('#5a8a40').tube([[x, y, z], [x + sin(a) * q * .5, y + h * .62, z + cos(a) * q * .5], p], .0045, 4, { cap: false }); k.leafy(pick(['#3f8a3e', '#4a9a44', '#357a3a'], i)); const L = min(R * .82, H * .36); k.leaf(p[0] - sin(a) * L * .16, p[1], p[2] - cos(a) * L * .16, a, .45 - t * .4, min(L, R - q + L * .15), L * .85, { bend: 1.15, fold: .18, n: 5, tip: .15, c2: '#7cbf5a' }); }
  } else if (type === 'snake') { for (let i = 0; i < n(12); i++) { const a = i * 2.4, q = R * .34 * Math.sqrt(i / 12), L = H * (.62 + g() * .36); k.leafy(i % 2 ? '#4a7d4a' : '#3d6e46').leaf(x + sin(a) * q, y - .01, z + cos(a) * q, a, 1.47 - q / R * .22, L, R * .3, { bend: .12, fold: .55, n: 5, tip: .02, c2: '#c9c860' }); } }
  else if (type === 'palm') { k.wood('#8a6a42').lathe(x, y, z, [0, 1, 2, 3, 4, 5].flatMap((i) => [[.03 - i * .002, H * .08 * i], [.024 - i * .002, H * .08 * (i + .9)]]), { s: 8 }); for (let i = 0; i < n(11); i++) { const a = i * 2.4, up = 1.15 - (i / 11) * 1.05, L = R * 1.02, by = y + H * .46, bend = 1.5; const P = []; let q = 0, h = 0, e = up; for (let j = 0; j <= 6; j++) { P.push([x + sin(a) * q, by + h, z + cos(a) * q]); q += cos(e) * L / 5.6; h += sin(e) * H * .5 / 6 * 1.15; e -= bend / 6; } k.leafy('#5a9a3e').tube(P, .004, 3, { cap: false }); for (let j = 1; j < 7; j++) for (const s of [-1, 1]) k.leafy(j % 2 ? '#4f9a3f' : '#62ad48').leaf(P[j][0], P[j][1], P[j][2], a + s * (1.15 - j * .09), .25, L * .34 * sin(PI * (j + 1) / 8.5) * 1.15, .036, { bend: .7, n: 2, fold: .1 }); } }
  else if (type === 'ivy') { for (let i = 0; i < n(9); i++) { const a = i * 2.4, q = R * (.55 + g() * .4), P = [[x, y, z], [x + sin(a) * q * .55, y + H * .5 * (1 - i / 14), z + cos(a) * q * .55], [x + sin(a) * q * .95, y + H * .12, z + cos(a) * q * .95], [x + sin(a) * q, y - H * (.2 + .5 * g()), z + cos(a) * q]]; k.leafy('#5d8a42').tube(P, .003, 3, { cap: false }); for (let s = 0; s < 3; s++) for (let j = 0; j < 3; j++) { const t = j / 3, A = P[s], B = P[s + 1]; k.leafy(pick(['#5aa345', '#468a3c', '#7cba52'], i + j)).leaf(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t, a + (j % 2 ? 1 : -1) * 1.1, .3, .055, .046, { n: 2, tip: .05 }); } } }
  else if (type === 'fern') { for (let i = 0; i < n(26); i++) { const a = i * 2.4; k.leafy(pick(['#6aa83f', '#558f38', '#7fbb4c'], i)).leaf(x, y, z, a, 1.35 - (i / 26) * 1.1, min(H, R * 1.15) * (.85 + g() * .15), .05, { bend: 1.5, n: 4, fold: .2 }); } }
  else if (type === 'succulent') { for (let r = 0; r < 4; r++) for (let i = 0; i < 8 - r; i++) k.leafy(r % 2 ? '#7fae8a' : '#6a9f82').leaf(x, y + r * H * .16, z, i * TAU / (8 - r) + r * .4, .25 + r * .36, R * (1 - r * .2), R * .42, { bend: -.35, n: 3, c2: '#c98a90' }); }
  else if (type === 'cactus') { k.leafy('#4f8f55'); k.sf[2] = 0; k.tg = 'o'; k.lathe(x, y, z, [[R * .3, 0], [R * .42, H * .2], [R * .42, H * .75], [R * .28, H * .94], [0, H]], { s: 10 }); k.tube([[x + R * .35, y + H * .4, z], [x + R * .8, y + H * .42, z], [x + R * .85, y + H * .7, z]], R * .2, 7); k.tube([[x - R * .35, y + H * .3, z], [x - R * .75, y + H * .33, z], [x - R * .78, y + H * .54, z]], R * .18, 7); flower(k, x, y + H, z, R * .3, '#e46a8a', 0); }
  else bouquet(k, x, y, z, R, type, H);
}
export function flower(k, x, y, z, r, c, kind = 0) { // 0 simple, 1 tulip, 2 daisy, 3 double
  k.leafy(c); k.jit = .04;
  if (kind === 1) { for (let i = 0; i < 6; i++) k.petal(x, y - r * .6, z, i * TAU / 6, i % 2 ? 1.2 : 1.35, r * 1.5, r * .95); return; }
  const n = kind === 2 ? 8 : 5; for (let i = 0; i < n; i++) k.petal(x, y, z, i * TAU / n, .3, r, r * (kind === 2 ? .55 : 1.05)); if (kind === 3) for (let i = 0; i < 4; i++) k.petal(x, y + r * .08, z, i * TAU / 4 + .5, .85, r * .72, r * .8);
  k.matt(kind === 2 ? '#e8a82c' : '#f2c84a').ball(x, y + r * .16, z, r * .26, r * .2, r * .26, 5);
}
const FCOL = { mixed: ['#e4556f', '#f2b43c', '#fbf4ea', '#9a6ad0', '#f08a4a'], rose: ['#d8324a', '#f08aa0', '#fbe4e4'], tulip: ['#e8453c', '#f2c03a', '#e87aa8', '#f7f0ea'], daisy: ['#fdfaf2'], lavender: ['#8a6ad0', '#a888e0'], sun: ['#f2b41e'], blue: ['#4f7fd8', '#7aa8f0', '#f4f6ff'] };
export function bouquet(k, x, y, z, R, type = 'mixed', H = R * 1.3, n0 = 9) {
  const cols = FCOL[type] || FCOL.mixed, n = max(5, Math.round(n0 * (k.q < .8 ? .7 : 1))), g = k.r;
  for (let i = 0; i < n; i++) {
    const a = i * 2.4, q = R * .72 * Math.sqrt((i + .3) / n), h = H * (.95 - .4 * (q / R) - g() * .12), px = x + sin(a) * q, pz = z + cos(a) * q; k.leafy('#5a8f3c').tube([[x + sin(a) * q * .15, y - .02, z + cos(a) * q * .15], [px, y + h, pz]], .003, 3, { cap: false });
    if (type === 'lavender') { k.leafy(pick(cols, i)); k.tg = 'o'; for (let j = 0; j < 4; j++) k.ball(px, y + h - j * .018, pz, .011, .012, .011, 5); } else flower(k, px, y + h, pz, R * (type === 'sun' ? .42 : .3), pick(cols, i), type === 'tulip' ? 1 : type === 'daisy' || type === 'sun' ? 2 : 3);
    if (i % 2 === 0) k.leafy(pick(['#5f9a3f', '#4a8538'], i)).leaf(x, y, z, a + 1, .9, R * .85, R * .3, { bend: 1, n: 3 });
  }
}
