import * as C from './common.js';
import { MISC, pic, L } from '../textures.js';
const { pick, WOODS, FABS, ACC, lum, mix, rrect, TAU } = C;
const { sin, cos, PI, min, max, abs, floor } = Math;

/** Soft roll arm / back made of a horizontal capsule. */
const pads = (k, x, y, z, w, h, d, c, seam, e1 = .5) => { k.fab(c); k.cush(x, y, z, w, h, d, { seam, e1 }); };
/** Sofa back + seat run along x. */
function seating(k, x0, x1, { seatY = .45, zf, zb, backH, n, c, seam }) {
  const w = (x1 - x0) / n;
  for (let i = 0; i < n; i++) { const x = x0 + w * (i + .5); pads(k, x, seatY - .15, (zf + zb) / 2 + .05, w * .995, .155, zf - zb - .1, c, seam); k.at(x, seatY - .02, zb + .1, 0, -.16, 0, () => pads(k, 0, 0, 0, w * .97, backH - seatY + .02, .17, lum(c, 1.05), seam, .38)); }
}
function throwPillow(k, x, y, z, s, c, ry = 0, rx = -.3, rz = 0, style = 0) { k.at(x, y, z, ry, rx, rz, () => { style === 1 ? k.knit(c) : style === 2 ? k.check(c) : k.fab(c); k.pillow(0, 0, 0, s, s, .13, { seam: lum(c, .75) }); if (style === 3) { k.fab(lum(c, 1.5)); for (const q of [-1, 1]) k.box(q * s * .12, -s * .3, .058, .012, s * .6, .006, .002); } }); }
function blanket(k, x, w, c, pts) { k.knit(c); const P = pts; k.sheet((u, v) => { const t = v * (P.length - 1), i = min(P.length - 2, floor(t)), f = t - i; return [x + (u - .5) * w + sin(v * 5) * .008, P[i][0] + (P[i + 1][0] - P[i][0]) * f + .004 * sin(u * 14), P[i][1] + (P[i + 1][1] - P[i][1]) * f + .004 * sin(u * 11 + v * 6)]; }, 6, 14, { uw: w, vw: 1.3 }); k.fab(lum(c, 1.4)); const e = P[P.length - 1]; for (let i = 0; i < 10; i++) k.rod([x - w / 2 + (i + .5) * w / 10, e[0] + .005, e[1]], [x - w / 2 + (i + .5) * w / 10, e[0] - .035, e[1] + .002], .003, 3); }

function sofaBase(p) {
  const { W, H, D, v } = p, c = p.c || pick(FABS, v), ac = p.c2 || pick(ACC, v), seam = lum(c, .72), st = v % 4, f = D / 2, b = -D / 2;
  return { W, H, D, v, c, ac, seam, st, f, b };
}
export function sofa(k, p) {
  const { W, H, c, ac, seam, st, f, b, v } = sofaBase(p), wd = (p.w || pick(WOODS, v + 1));
  if (st === 2) { // wooden frame with loose cushions (ref. 1)
    k.wood(wd); for (const s of [-1, 1]) { const x = s * (W / 2 - .055); k.box(x, 0, f - .06, .075, .62, .075, .014); k.box(x, 0, b + .06, .07, .8, .07, .014); k.box(x, .6, .01, .11, .045, .86, .018, 2); k.box(x, .22, 0, .05, .09, .76, .01, 2); for (let i = 0; i < 3; i++) k.box(x, .31, -.2 + i * .2, .03, .3, .07, .006); }
    k.box(0, .2, f - .07, W - .14, .1, .05, .012); k.box(0, .2, b + .07, W - .14, .1, .05, .012); k.box(0, .74, b + .05, W - .12, .08, .05, .02); k.box(0, .27, 0, W - .16, .025, .74, .004); for (let i = 0; i < 9; i++) k.box(-W / 2 + .2 + i * (W - .4) / 8, .3, b + .05, .05, .45, .022, .005);
    seating(k, -W / 2 + .09, W / 2 - .09, { zf: f - .02, zb: b + .1, backH: .8, n: 2, c, seam });
  } else {
    const aw = st === 1 ? .22 : .19, legs = st === 3 ? .13 : .1;
    k.wood(wd); for (const x of [-1, 1]) for (const z of [-1, 1]) st === 1 ? C.turned(k, x * (W / 2 - .12), z * (.45 - .11), legs + .02, .03) : C.taper(k, x * (W / 2 - .12), z * (.45 - .11), legs + .02, .026, x * .025, z * .02);
    k.fab(c).box(0, legs, 0, W - .06, .2, .84, .03);
    k.quadric(0, legs + .37, b + .11, W / 2 - .04, .37, .1, .35, .2, 24, 8);
    if (st === 1) { // rolled arms, buttoned back
      for (const s of [-1, 1]) { const x = s * (W / 2 - .115); k.fab(c).box(x, legs, .02, aw - .04, .4, .82, .03); k.tube([[x, .54, f - .06], [x, .54, .2], [x, .55, b + .12]], .11, 14); k.fab(lum(c, .85)); k.at(x, .54, f - .056, 0, PI / 2, 0, () => k.lathe(0, 0, 0, [[.1, 0], [.09, .012], [.03, .014], [0, .018]], { s: 14 })); k.brass(); for (let i = 0; i < 9; i++) { const a = i * TAU / 9; k.ball(x + cos(a) * .088, .54 + sin(a) * .088, f - .045, .006, .006, .006, 5); } }
      k.fab(c); k.tube([[-W / 2 + .14, H - .095, b + .11], [0, H - .09, b + .11], [W / 2 - .14, H - .095, b + .11]], .09, 14);
      seating(k, -W / 2 + .22, W / 2 - .22, { zf: f - .02, zb: b + .2, backH: .74, n: 2, c, seam }); k.fab(seam); for (let i = 0; i < 8; i++) k.ball(-W / 2 + .36 + i * (W - .72) / 7, .64, b + .39 - .03, .013, .013, .008, 6);
    } else {
      const ah = st === 3 ? .56 : .6; for (const s of [-1, 1]) { k.fab(c); k.cush(s * (W / 2 - aw / 2), legs + .02, .01, aw, ah - legs, .87, { e1: .32, e2: st === 3 ? .5 : .22, seam, s: 20, n: 8 }); }
      seating(k, -W / 2 + aw, W / 2 - aw, { zf: f - .02, zb: b + .13, backH: H - .03, n: st === 3 ? 3 : 2, c, seam });
    }
  }
  const y = .62; throwPillow(k, -W / 2 + .4, y, -.05, .36, ac, .35, -.28, .08, v % 4); throwPillow(k, W / 2 - .4, y, -.05, .36, mix(ac, '#ffffff', .35), -.35, -.28, -.1, (v + 2) % 4); if (v % 2 === 0) throwPillow(k, -W / 2 + .66, y - .03, .02, .3, lum(ac, .75), .1, -.35, -.06, 3);
  if (st !== 2 && v % 3 !== 2) { const x = W / 2 - .1; k.knit(mix(ac, '#f6ead4', .5)); const top = st === 1 ? .655 : .605; k.sheet((u, q) => { const t = q * 2 - 1, z = .12 + (u - .5) * .34; const hw = st === 1 ? .115 : .098; const y1 = abs(t) < .4 ? top - .005 * t * t : top - (abs(t) - .4) / .6 * (t < 0 ? .25 : .13), xx = x + max(-1, min(1, t / .4)) * hw * (abs(t) < .4 ? 1 : 1.02); return [min(W / 2, xx), y1 + .004 + .004 * sin(u * 12), z]; }, 5, 14, { uw: .34, vw: .5 }); }
  k.shadows = [[0, 0, W * .97, .84, .55, .1]];
}
export function sofa_corner(k, p) {
  const { W, D, c, ac, seam, v, b } = sofaBase(p), wd = (p.w || pick(WOODS, v + 1)), lg = .1, aw = .18, sd = .9, x1 = W / 2, x0 = -W / 2; // main run along the back, chaise on the +x side
  k.wood(wd); for (const [x, z] of [[x0 + .1, b + .1], [x0 + .1, b + sd - .1], [x1 - .1, b + .1], [x1 - .1, D / 2 - .1], [x1 - .8, D / 2 - .1], [x1 - .8, b + sd - .1]]) C.taper(k, x, z, lg + .02, .026);
  k.fab(c); k.box(0, lg, b + .45, W - .06, .2, .84, .03); k.box(x1 - .45, lg, .02, .84, .2, D - .06, .03);
  k.quadric(0, .47, b + .1, W / 2 - .02, .37, .1, .35, .2, 24, 8); k.quadric(x1 - .1, .45, b + .62, .1, .39, .62, .35, .2, 20, 8); k.cush(x1 - .1, .12, .2, .2, .47, D - .43, { e1: .32, e2: .22, seam });
  k.cush(x0 + aw / 2, .12, b + .46, aw, .48, .87, { e1: .32, e2: .22, seam });
  const sx = x1 - .9, n = 2, w = (sx - x0 - aw) / n; for (let i = 0; i < n; i++) { const x = x0 + aw + w * (i + .5); pads(k, x, .3, b + .55, w * .995, .155, .68, c, seam); k.at(x, .43, b + .23, 0, -.16, 0, () => pads(k, 0, 0, 0, w * .97, .4, .17, lum(c, 1.05), seam)); }
  pads(k, x1 - .55, .3, .09, .69, .155, D - .22, c, seam); k.at(x1 - .5, .43, b + .23, 0, -.16, 0, () => pads(k, 0, 0, 0, .66, .4, .17, lum(c, 1.05), seam)); k.at(x1 - .23, .43, b + .72, -PI / 2, -.16, 0, () => pads(k, 0, 0, 0, .6, .38, .16, lum(c, 1.05), seam));
  throwPillow(k, x0 + .36, .62, b + .4, .36, ac, .4, -.28, .08, v % 4); throwPillow(k, x1 - .42, .62, b + .46, .36, mix(ac, '#ffffff', .4), -.7, -.28, 0, (v + 1) % 4); throwPillow(k, x1 - .72, .6, b + .42, .3, lum(ac, .75), -.1, -.32, .1, 3);
  k.knit(mix(ac, '#f6ead4', .55)); k.sheet((u, q) => { const z = D / 2 - .5 + (u - .5) * .4, t = q * 2 - 1, x = x1 - .55 + t * .37, e = max(0, abs(t) - .92) / .08; return [x, .462 - e * .16 + .004 * sin(u * 10 + q * 7), z + .012 * sin(q * 9)]; }, 6, 14, { uw: .4, vw: .8, flip: true });
  k.shadows = [[0, b + .45, W * .97, .84, .5, .1], [x1 - .45, .1, .84, D * .9, .4, .1]];
}
export function armchair(k, p) {
  const { W, H, D, v } = p, c = p.c || pick(FABS, v + 1), ac = p.c2 || pick(ACC, v + 1), seam = lum(c, .72), wd = (p.w || pick(WOODS, v)), f = D / 2, b = -D / 2, st = v % 4;
  k.wood(wd); const li = st === 1 ? .2 : .1; if (st !== 2) for (const s of [-1, 1]) { C.turned(k, s * (W / 2 - li), f - li, .15, .028); C.taper(k, s * (W / 2 - li), b + li, .15, .026, 0, -.03); }
  if (st === 0) { // wingback
    k.fab(c).box(0, .12, .01, W - .1, .19, D - .08, .03); k.at(0, .3, b + .13, 0, -.08, 0, () => { k.fab(c); k.cush(0, 0, 0, W - .2, .59, .17, { e1: .4, e2: .3, seam, n: 10 }); k.fab(seam); for (let r = 0; r < 3; r++) for (let i = 0; i < 4 - r % 2; i++) k.ball((i - (3 - r % 2) / 2) * .16, .3 + r * .1, .082, .011, .011, .008, 6); });
    for (const s of [-1, 1]) { k.fab(c); k.cush(s * (W / 2 - .085), .16, .03, .165, .45, D - .1, { e1: .35, e2: .3, seam }); k.at(s * (W / 2 - .1), .55, b + .2, s * -.12, () => { k.fab(c); k.cush(0, 0, 0, .1, .32, .3, { e1: .5, e2: .5, seam }); }); }
  } else if (st === 1) { // round tub
    k.fab(c).cyl(0, .12, 0, W / 2 - .05, W / 2 - .04, .18, { s: 22, b: .02, sz: D / W }); k.sheet((u, q) => { // shell: outer wall up, round rim, inner wall down
      const a = PI + (u - .5) * 4.5, R = W / 2 - .075, e = Math.pow(max(0, 1 - Math.pow(abs(u - .5) * 2, 6)), .25), h = .6 + .16 * (1 - Math.pow(abs(u - .5) * 2, 2)), t = .065 * (.35 + .65 * e); let r, y; if (q < .4) { r = R + t; y = .14 + (h - .14) * q / .4; } else if (q > .6) { r = R - t; y = h - (h - .28) * (q - .6) / .4; } else { const f2 = (q - .4) / .2 * PI; r = R + t * cos(f2); y = h + t * sin(f2); } return [sin(a) * r, y, cos(a) * r * D / W]; }, 20, 12, { uw: 2.2, vw: 1.2, flip: true });
  } else if (st === 2) { // wooden frame lounge
    k.wood(wd); for (const s of [-1, 1]) { const x = s * (W / 2 - .035); k.box(x, 0, f - .07, .055, .6, .06, .014); k.box(x, .58, 0, .07, .04, D - .04, .018, 2); k.bar([x, 0, b + .06], [x, .86, b + .05], .05, .06, .012); k.box(x, .26, 0, .04, .07, D - .16, .01, 2); } k.box(0, .24, f - .09, W - .1, .07, .035, .01); k.box(0, .24, b + .1, W - .1, .07, .035, .01); k.box(0, .8, b + .05, W - .1, .07, .035, .014); for (let i = 0; i < 5; i++) k.box(-.28 + i * .14, .3, b + .055, .05, .52, .018, .005);
  } else { // English roll arm
    k.fab(c).box(0, .12, 0, W - .08, .19, D - .08, .03); k.quadric(0, .52, b + .13, W / 2 - .06, .35, .11, .35, .25, 22, 8); for (const s of [-1, 1]) { const x = s * (W / 2 - .1); k.box(x, .12, .02, .13, .38, D - .1, .03); k.tube([[x, .52, f - .05], [x, .52, 0], [x, .53, b + .14]], .095, 14); k.fab(lum(c, .85)).at(x, .52, f - .048, 0, PI / 2, 0, () => k.lathe(0, 0, 0, [[.085, 0], [.075, .012], [0, .016]], { s: 14 })); }
  }
  const iw = st === 2 ? W - .14 : st === 1 ? W - .3 : W - .34; pads(k, 0, .295, .06, iw, .155, D - .24, lum(c, 1.05), seam);
  if (st) k.at(0, .42, b + .22, 0, -.2, 0, () => pads(k, 0, 0, 0, iw - .02, .42, .15, lum(c, 1.05), seam));
  throwPillow(k, .04, .6, -.02, .32, ac, .15, -.3, .1, (v + 1) % 4); k.shadows = [[0, 0, W * .92, D * .9, .55, .1]];
}
export function coffee_table(k, p) {
  const { W, H, D, v } = p, c = C.wood(p, 0), st = v % 4;
  if (st === 1) { C.top(k.wood(c), 0, H - .035, 0, W, D, .035, D / 2 - .01, .01); for (const x of [-1, 1]) for (const z of [-1, 1]) C.taper(k, x * (W / 2 - .28), z * (D / 2 - .14), H - .03, .03, x * .07, z * .05); C.top(k, 0, .14, 0, W * .62, D * .55, .018, .12); }
  else if (st === 2) { k.wood(c); for (const s of [-1, 1]) { k.box(s * (W / 2 - .04), 0, 0, .05, H - .05, D - .06, .01, 1); } C.top(k, 0, H - .05, 0, W, D, .05, .03, .012); k.box(0, .12, 0, W - .1, .025, D - .1, .006); C.bookFlat(k, -.2, .145, .02, .2); C.bookFlat(k, -.19, .173, .02, -.1, .14, .024, .2, '#2f5a6f'); k.wicker().box(.22, .145, 0, .34, .14, .34, .02); }
  else if (st === 3) { k.brass(); for (const x of [-1, 1]) for (const z of [-1, 1]) k.rod([x * (W / 2 - .05), 0, z * (D / 2 - .05)], [x * (W / 2 - .05), H - .03, z * (D / 2 - .05)], .012, 6); for (const z of [-1, 1]) k.rod([-W / 2 + .05, .1, z * (D / 2 - .05)], [W / 2 - .05, .1, z * (D / 2 - .05)], .008, 5); k.surf('#f4f1ea', L.marble, .18, 0, 1, 1); C.top(k, 0, H - .03, 0, W, D, .03, .06); }
  else { k.wood(c); for (let i = 0; i < 5; i++) k.box(0, H - .045, -D / 2 + (i + .5) * D / 5, W, .045, D / 5 - .004, .009, 0); for (const x of [-1, 1]) for (const z of [-1, 1]) { k.box(x * (W / 2 - .065), 0, z * (D / 2 - .065), .085, H - .045, .085, .012, 1); } k.box(0, H - .12, 0, W - .16, .075, D - .16, .008); k.box(0, .1, 0, W - .16, .025, D - .14, .006); C.bookFlat(k, .25, .125, 0, .3, .17, .03, .23); }
  const y = H; k.deco(-.05, 0, .2, () => { // runner + snacks
    if (st !== 3) { k.fab(p.c2 || pick(ACC, v + 2)); k.box(0, y, 0, .4, .004, D * .94, .001); }
    if (st === 1) C.tea(k, 0, y + .004, 0, '#5f8f8a'); else if (st === 2) C.fruit(k, 0, y + .004, 0, .12, true); else if (st === 3) C.vase(k, .02, y, 0, .17, .045, '#c98a90', 'mixed'); else C.pot(k, 0, y + .004, 0, .105, .11, '#b9bec4', { ry: .5 });
  });
  k.deco(-.38, .1, .11, () => (st === 3 ? C.openBook(k, -.36, y, .05, .3) : C.plate(k, -.38, y, .1, .1, pick(['pasta', 'cookies', 'pie'], v)))); k.deco(.36, .12, .1, () => C.plate(k, .36, y, .1, .1, pick(['pie', 'cookies', 'pasta'], v))); k.deco(.33, -.16, .05, () => C.mug(k, .33, y, -.17, pick(ACC, v), 1)); k.deco(-.3, -.18, .05, () => C.mug(k, -.3, y, -.18, pick(ACC, v + 3), 2.4));
  k.shadows = [[0, 0, W * .94, D * .92, .38, .16]];
}
export function tv_stand(k, p) {
  const { W, H, D, v } = p, c = C.wood(p, 1), z = D / 2, st = v % 3; k.wood(c);
  const y0 = .1; for (const x of [-1, 1]) for (const q of [-1, 1]) C.taper(k, x * (W / 2 - .1), q * (D / 2 - .07), y0 + .01, .024, x * .03, q * .015);
  C.top(k, 0, H - .03, 0, W, D, .03, .03); k.box(0, y0, -.004, W - .03, .025, D - .02, .006); for (const x of [-1, 1]) k.box(x * (W / 2 - .03), y0, -.004, .028, H - y0 - .02, D - .02, .006, 1); k.slab(0, y0, -D / 2 + .012, W - .06, H - y0 - .02, .008, 'Z', 0);
  for (const x of [-.27, .27]) k.box(x * W / 1.6, y0, -.006, .022, H - y0 - .02, D - .03, .004, 1);
  const w = W / 2 - .3, xs = W / 2 - .03 - w / 2 - .012; if (st === 1) { for (const s of [-1, 1]) { for (let i = 0; i < 9; i++) k.wood(lum(c, .9)).box(s * xs - w / 2 + (i + .5) * w / 9, y0 + .03, z - .014, w / 9 - .006, H - y0 - .07, .016, .004, 1); C.knob(k, s * (xs - w * .36), .28, z - .004, .012); } } else for (const s of [-1, 1]) { const f = H - y0 - .065; if (st === 0) { C.front(k, s * xs, y0 + .03, z - .02, w, f, c, { paint: false }); C.knob(k, s * (xs - w * .32), .28, z, .012); } else for (let i = 0; i < 2; i++) { C.front(k, s * xs, y0 + .03 + i * f / 2, z - .02, w, f / 2 - .008, p.c2 || '#ece4d6', {}); C.handle(k, s * xs, y0 + .03 + (i + .5) * f / 2, z, .12); } }
  k.wood(c).box(0, .29, -.01, .5, .018, D - .04, .004); C.books(k, -.22, .05, .125, .06, .15, .16); k.plas('#26262b').box(.12, .31, 0, .2, .055, .2, .008); k.glow('#6fe08a', 1).box(.18, .33, .1, .008, .008, .004, .001); C.folded(k, .15, .125, 0, .18, .2, 2, ['#c98a5a', '#7fa39a'], .05);
  k.deco(-W / 2 + .13, 0, .08, () => { C.planter(k, -W / 2 + .13, H, 0, .055, .09, pick(C.POTS, v)); C.plant(k, 'succulent', -W / 2 + .13, H + .08, 0, .07, .1); }); k.deco(W / 2 - .13, 0, .07, () => { C.candle(k, W / 2 - .15, H, .03, .08, null); C.candle(k, W / 2 - .08, H, -.05, .12, null); });
}
export function tv(k, p) {
  const { W, H, v } = p, wall = p.opt === 'wall', y0 = wall ? .02 : .09, h = H - y0 - .005; k.plas('#1b1b20', .35);
  if (wall) k.iron('#2b2b30').box(0, .2, -.045, .4, .3, .03, .005); else { k.met('#4a4a52', .35).box(0, 0, 0, .46, .014, .118, .006); k.box(0, .012, -.02, .1, y0 + .04, .022, .006); }
  k.plas('#1b1b20', .35).box(0, y0, -.005, W, h, .036, .012); k.box(0, y0 + .08, -.032, W * .7, h * .6, .03, .012); k.met('#8a8a94').box(0, y0 + .008, .0135, W * .3, .006, .002, .001);
  k.plas('#0c0e14', .08).slab(0, y0 + .022, .0125, W - .03, h - .036, .002, 'Z'); k.lit('on', () => k.glow('#58e07a', 1).box(W / 2 - .05, y0 + .007, .014, .012, .005, .002, .001));
  k.sprite('on', 4, 0, y0 + .022, .0165, W - .034, h - .04, { ori: 'q', p: v }); k.sprite('on', 6, 0, H / 2, .02, 2.2, 1.7, { color: '#7fa8ff', a: .28, ori: 's' }); k.lights.push({ key: 'on', x: 0, y: H * .5, z: .5, color: '#9fc0ff', intensity: 2.2, range: 4, flicker: true });
}
export function rug(k, p) {
  const { W, H, D, v } = p, st = v % 5, tint = p.c ? mix(p.c, '#ffffff', .55) : '#ffffff';
  if (st === 3) { // round braided
    const R = [1, .83, .66, .49, .32, .16], cs = [p.c || '#c8553d', '#f0e2c4', p.c2 || '#e8a83c', '#f0e2c4', '#7fa39a', '#f0e2c4']; R.forEach((r, i) => k.knit(cs[i]).cyl(0, 0, 0, W / 2 * r, W / 2 * r, H - .008 + i * .0014, { s: 34, b: .004, cap: 2, sz: D / W })); return;
  }
  k.surf(tint, L['rug' + (st === 4 ? 0 : st)], .98, 0, 1, 1); if (st === 4) k.col = mix(p.c || '#6f8fb8', '#ffffff', .35);
  const n = 12; k.sheet((u, q) => [(u - .5) * (W - .09), H * .86 + .0008 * sin(u * 30), (.5 - q) * D], n, 1, { uvr: D / W > .5 && st === 1 ? [0, 0, 1.4, 1] : [0, 0, 1, 1] }); k.knit('#d9c8a4'); for (const s of [-1, 1]) { k.box(0, 0, s * (D / 2 - .012), W - .09, H * .93, .024, .008); k.box(s * (W / 2 - .052), 0, 0, .02, H * .93, D, .008); }
  k.fab('#efe2c2'); for (const s of [-1, 1]) for (let i = 0; i < 30; i++) k.slab(s * (W / 2 - .022), .001, -D / 2 + (i + .5) * D / 30, .042, .006, .016, 'Y');
}
export function floor_lamp(k, p) {
  const { W, H, v } = p, sh = p.c || pick(['#f3dcae', '#e9b48a', '#f0e6d0', '#cfd8c0'], v), st = v % 3, R = W / 2 - .005;
  if (st === 1) { k.wood((p.w || pick(WOODS, v))); for (let i = 0; i < 3; i++) { const a = i * TAU / 3 + .3; k.rod([sin(a) * R, .012, cos(a) * R], [sin(a) * .02, H - .36, cos(a) * .02], .016, 7, .012); } k.brass().cyl(0, H - .4, 0, .035, .03, .05, { s: 10 }); }
  else { (st ? k.wood((p.w || pick(WOODS, v))) : k.brass('#b98a4a')).lathe(0, 0, 0, [[0, 0], [.14, 0], [.145, .012], [.12, .026], [.04, .036], [.018, .06]], { s: 20 }); k.lathe(0, 0, 0, [[.014, .05], [.013, H * .3], [.024, H * .31], [.013, H * .33], [.012, H - .3]], { s: 8 }); }
  if (st === 2) { k.brass('#b98a4a').tube([0, 1, 2, 3, 4, 5].map((i) => [0, H - .3 + .26 * sin(i / 5 * 2.2), .0 - .1 * (1 - cos(i / 5 * 2.2)) * 1]), .009, 6); }
  lampShade(k, 0, H - .33, 0, R, R * .66, .3, sh); k.sprite('on', 6, 0, H - .18, 0, 1.5, 1.5, { color: '#ffb45a', a: .7, ori: 's' }); k.shadows = [[0, 0, .26, .26, .5, .12]];
}
/** Fabric shade whose inner glow is a switchable range; with trim rings and a bulb. */
export function lampShade(k, x, y, z, r0, r1, h, c, { s = 22, bulb = true, trim = true } = {}) {
  k.lit('on', () => { k.surf(mix(c, '#ffd79a', .25), L.weave, .9, 0, 4, 4, 0, 'o', .3); k.lathe(x, y, z, [[r0, 0], [r1, h]], { s }); k.surf(mix(c, '#ffe6b8', .5), L.plain, .9, 0, 1, 1, 0, 'o', .55); k.lathe(x, y, z, [[r1 * .97, h], [r0 * .97, .002]], { s }); });
  if (trim) { k.fab(lum(c, .72)); k.loop(x, y + .004, z, r0 * .99, r0 * .99, 1, .005, s, 4); k.loop(x, y + h - .003, z, r1, r1, 1, .0045, s, 4); }
  if (bulb) k.lit('on', () => k.glow('#fff0c8', 1).ball(x, y + h * .45, z, .032, .042, .032, 8));
}
export function table_lamp(k, p) {
  const { W, H, v } = p, sh = p.c2 || pick(['#f3dcae', '#f0e6d0', '#e9b48a', '#dfe6d2'], v), b = p.c || pick(['#4f7a78', '#c26a3f', '#e9e2d2', '#6a5a8a'], v), st = v % 4, R = W / 2 - .003;
  if (st === 1) { k.wood((p.w || pick(WOODS, v))).lathe(0, 0, 0, [[0, 0], [.07, 0], [.07, .016], [.02, .03], [.03, .08], [.014, .12], [.028, .16], [.012, .2], [.01, H - .19]], { s: 12 }); } else if (st === 3) { k.brass().lathe(0, 0, 0, [[0, 0], [.075, 0], [.075, .01], [.012, .022], [.01, H - .19]], { s: 14 }); } else k.cer(b, .2).lathe(0, 0, 0, [[0, 0], [.045, 0], [.05, .008], st ? [.075, .07] : [.082, .1], st ? [.075, .13] : [.05, .18], [.02, .21], [.012, H - .18]], { s: 16 });
  lampShade(k, 0, H - .205, 0, R, R * .62, .2, sh, { s: 18 }); k.sprite('on', 6, 0, H - .1, 0, 1, 1, { color: '#ffb45a', a: .65, ori: 's' }); k.shadows = [];
}
export function picture(k, p) {
  const { W, H, D, v } = p, fc = p.c || pick(['#8a5230', '#c9a04a', '#ece4d6', '#3a3230', '#a8693a'], v), n = v % 6;
  const frame = (x, y, w, h, i, gold, mat = true) => { const t = .035; const S = () => (gold ? k.brass('#cfa24e') : k.wood(fc)); for (const s of [-1, 1]) { S().box(x + s * (w - t) / 2, y, 0, t, h, D * .9, .011, 1); S().box(x, y + (s > 0 ? h - t : 0), 0, w, t, D * .92, .011, 0); } if (mat) k.paper('#f6f0e2').slab(x, y + t * .8, -D * .1, w - t * 1.6, h - t * 1.6, .004, 'Z'); const m = mat ? .035 : 0; k.img(x, y + t * .8 + m, -D * .1 + .004, w - t * 1.6 - m * 2, h - t * 1.6 - m * 2, pic(i), { rough: .75 }); k.matt('#4a3a2c').slab(x, y + .01, -D / 2 + .002, w - .02, h - .02, .002, 'zZ'); };
  const j = p.art ?? (v * 5) % 12; if (n === 2) { frame(-W * .27, 0, W * .46, H * .56, j + 1); frame(W * .27, H * .44, W * .46, H * .56, j + 4); frame(-W * .27, H * .62, W * .46, H * .38, j + 7, false, false); frame(W * .27, 0, W * .46, H * .38, j + 9, false, false); }
  else if (n === 4) { for (const s of [-1, 1]) { k.brass().at(s * W * .25, H / 2, 0, 0, PI / 2, 0, () => k.lathe(0, -.02, 0, [[W * .24, 0], [W * .245, .02], [W * .225, .038], [W * .2, .03], [W * .2, .02]], { s: 24, sz: 1.18 })); const a = pic(j + (s > 0 ? 3 : 0)); disc(k, s * W * .25, H / 2, 0, W * .205, a, 22, 1.18, .66); } }
  else frame(0, 0, W, H, j, n === 1 || n === 5, n !== 3);
}
export function plant_big(k, p) {
  const { W, H, v } = p, t = pick(['monstera', 'ficus', 'palm', 'snake', 'fern'], v), pc = p.c || pick(C.POTS, v), r = .15, h = t === 'snake' ? .32 : .28, R = W / 2 - .01;
  C.planter(k, 0, 0, 0, r + (v % 2) * .015, h, pc, v % 3); if (t === 'fern') { k.wood((p.w || pick(WOODS, v))); } C.plant(k, t, 0, h * .82, 0, R, t === 'fern' ? H * .55 : H - h * .82 - .03, t === 'fern' ? 1.4 : 1.15); k.shadows = [[0, 0, r * 1.7, r * 1.7, .6, .12], [0, 0, W * .8, W * .8, .16, .2]];
}
export function plant_small(k, p) {
  const { W, H, v } = p, t = pick(['fern', 'tulip', 'succulent', 'cactus', 'lavender', 'ivy', 'daisy', 'monstera'], v), pc = p.c || pick(C.POTS, v + 1), h = .13, r = .07; C.planter(k, 0, 0, 0, r, h, pc, v % 3); const R = W / 2 - .004;
  if (['tulip', 'lavender', 'daisy'].includes(t)) C.bouquet(k, 0, h * .85, 0, R * .92, t, H - h - .02, 9); else C.plant(k, t, 0, h * .85, 0, t === 'cactus' ? .07 : R * .95, t === 'succulent' ? .12 : t === 'ivy' ? .1 : H - h * .85 - .015, .75); k.shadows = [[0, 0, r * 1.7, r * 1.7, .45, .06]];
}
export function bookshelf(k, p) {
  const { W, H, D, v } = p, c = C.wood(p), st = v % 3, z = D / 2, t = .028; k.wood(c);
  for (const s of [-1, 1]) k.box(s * (W / 2 - t / 2 - .01), 0, -.003, t, H - .04, D - .012, .005, 1); k.box(0, H - .045, 0, W, .045, D, .012); k.box(0, 0, -.006, W - .05, .08, D - .03, .006); k.wood(lum(c, .72)).slab(0, .06, -z + .014, W - .06, H - .1, .004, 'Z', 1);
  const y0 = st === 1 ? .62 : .08, hh = (H - .06 - y0) / (st === 1 ? 4 : 5), m = st === 1 ? 4 : 5; k.wood(c); for (let i = 0; i < m; i++) k.box(0, y0 + i * hh - .0, -.002, W - .06, .024, D - .025, .004);
  if (st === 1) { for (const s of [-1, 1]) { C.front(k, s * (W / 4 - .012), .09, z - .022, W / 2 - .04, .52, p.c2 || c, { paint: !!p.c2 }); C.knob(k, s * .035, .38, z - .003, .012); } }
  if (st === 2) k.wood(c).box(0, .08, -.004, .022, H - .13, D - .03, .004, 1);
  for (let i = 0; i < m; i++) {
    const y = y0 + i * hh + .024, a = -W / 2 + .05, b = W / 2 - .05, zf = z - .035, mode = (i + v) % 4, hm = hh - .05;
    if (mode === 0) C.books(k, a, b - .02, y, zf, hm, .19); else if (mode === 1) { C.books(k, a, .08, y, zf, hm, .19); C.planter(k, .22, y, .0, .05, .075, pick(C.POTS, i + v)); C.plant(k, 'ivy', .22, y + .065, .02, .1, .1, .7); C.bookFlat(k, .37, y, -.02, 0, .12, .026, .18); } else if (mode === 2) { C.vase(k, a + .09, y, 0, min(.2, hm), .05, pick(ACC, i + v)); C.books(k, -.22, .2, y, zf, hm, .19); for (const q of [0, 1, 2]) C.bookFlat(k, .33, y + q * .029, -.02, .1 * q, .17 - q * .01, .027, .2, pick(C.BOOKC, q * 3 + i)); } else { C.books(k, a, -.12, y, zf, hm, .19); k.wicker('#c08f52').box(.14, y, -.01, .3, hm * .62, .22, .015); k.wood(lum(c, .8)).box(.14, y + hm * .4, .102, .08, .02, .006, .003); C.books(k, .32, b, y, zf, hm, .19); }
  }
}
export function* fireplace(k, p) {
  const { W, H, D, v } = p, st = v % 3, b = -D / 2, f = D / 2, c = p.c || pick(['#a89a86', '#b5654a', '#b8b0a4'], v), g = k.r;
  const ow = .78, oh = .66, oy = .14, pw = W - .06, dz = D - .1; // firebox opening
  k.stone(c); const zc = b + dz / 2; // hearth slab
  k.stone(lum(c, .85)); C.top(k, 0, 0, 0, W, D, .1, .03, .015);
  // inner firebox
  k.matt('#2a211c').slab(0, .1, b + .1, ow + .04, oh + .1, .002, 'Z'); for (const s of [-1, 1]) k.slab(s * (ow / 2 + .012), .1, 0, .002, oh + .1, dz - .06, s > 0 ? 'x' : 'X'); k.slab(0, .1, 0, ow, .012, dz - .08, 'Y');
  const block = (x, y, w, h, z0, z1, edge) => { k.stone(mix(c, pick(['#8a7a68', '#c4b6a0', '#9a9286', '#b09a80'], floor(g() * 4)), g() * .5)); if (edge) k.box(x, y, (z0 + z1) / 2, w - .008, h - .008, z1 - z0, st === 1 ? .006 : .016); else k.tile(x, y, z1, w - .008, h - .008, st === 1 ? .006 : .016); };
  const rowH = st === 1 ? .075 : .125, bw = st === 1 ? .17 : .25, zf = b + dz;
  k.matt(lum(c, .55)); for (const s of [-1, 1]) k.box(s * (ow / 2 + (pw - ow) / 4), .1, zc, (pw - ow) / 2 - .012, 1.02, dz - .012, .004); k.box(0, oy + oh, zc, pw - .012, 1.12 - oy - oh, dz - .012, .004); k.box(0, 1.2, b + .165, .9, H - 1.2, .33, .004); // mortar core
  const row = (y, x0, x1, z0, z1, odd) => { let x = x0 - (odd ? bw * .5 : 0); while (x < x1 - .02) { let w = bw * (st === 1 ? 1 : .75 + g() * .55), e = min(x1, x + w); if (x1 - e < .06) e = x1; const s = max(x0, x); if (e - s > .02) block((s + e) / 2, y, e - s, rowH, z0, z1, s <= -pw / 2 + .01 || e >= pw / 2 - .01 || (z1 && y < oy + oh - .02 && (abs(s - ow / 2) < .01 || abs(e + ow / 2) < .01))); x = e; } };
  let i = 0; for (let y = .1; y < 1.1; y += rowH, i++) { if (i % 3 === 0) yield; if (y < oy + oh - .02) { row(y, -pw / 2, -ow / 2 - .0, b, zf, i % 2); row(y, ow / 2, pw / 2, b, zf, i % 2); } else if (y + rowH <= 1.125) row(y, -pw / 2, pw / 2, b, zf, i % 2); }
  // arch voussoirs over the opening
  const nA = 7; for (let j = 0; j < nA; j++) { const a = (j - (nA - 1) / 2) * .135; k.at(sin(a) * 1.05, oy + oh - 1.05 + cos(a) * 1.05 + .0, 0, 0, 0, -a, () => { k.stone(lum(c, j === 3 ? 1.35 : 1.18)).box(0, -.02, zf - .06, .132, .15, .14, .014); }); }
  // chimney breast, tapered
  i = 0; for (let y = 1.2; y < H - .01; y += rowH, i++) { if (i % 3 === 0) yield; const h = min(rowH, H - y), w = 1.02 - .1 * min(1, (y - 1.2) / .5); if (h > .04) { let x = -w / 2 - (i % 2 ? bw * .5 : 0); while (x < w / 2 - .02) { let e = min(w / 2, x + bw * (st === 1 ? 1 : .8 + g() * .5)); if (w / 2 - e < .06) e = w / 2; const s = max(-w / 2, x); if (e - s > .02) { k.stone(mix(c, pick(['#8a7a68', '#c4b6a0', '#9a9286'], floor(g() * 3)), g() * .5)); if (s <= -w / 2 + .01 || e >= w / 2 - .01) k.box((s + e) / 2, y, b + .17, e - s - .008, h - .008, .34, st === 1 ? .006 : .014); else k.tile((s + e) / 2, y, b + .34, e - s - .008, h - .008, st === 1 ? .006 : .014); } x = e; } } }
  yield; // mantel beam
  k.wood(p.c2 || pick(['#7a4a2a', '#5f3a22', '#8a5230'], v)).box(0, 1.12, 0, W, .085, D, .018); for (const s of [-1, 1]) k.box(s * (W / 2 - .16), 1.0, f - .1, .09, .12, .13, .014, 1);
  // logs, grate, embers
  k.iron('#232326'); for (const x of [-.24, .24]) { k.rod([x, .12, zf - .1], [x, .3, zf - .1], .011, 5); k.ball(x, .31, zf - .1, .02, .02, .02, 6); k.rod([x, .15, zf - .1], [x, .15, b + .13], .009, 5); }
  const log = (x, y, z, r, l, ry, rz = 0) => k.at(x, y, z, ry, 0, rz, () => { k.wood('#5a3a24').tube([[-l / 2, 0, 0], [0, .006, .004], [l / 2, 0, 0]], r, 8, { cap: false }); k.wood('#d3a066'); for (const s of [-1, 1]) k.at(s * l / 2, 0, 0, 0, 0, -s * PI / 2, () => k.cyl(0, -.002, 0, r * .97, r * .97, .004, { s: 8, cap: 2, b: .001 })); });
  log(0, .2, zc - .02, .048, .56, .08); log(0, .2, zc + .09, .042, .5, -.12); log(.02, .275, zc + .03, .045, .48, .25, .1); k.lit('on', () => { for (let j = 0; j < 16; j++) k.glow(j % 2 ? '#ff6a1a' : '#ff9a30', .9).ball((g() - .5) * .5, .125 + g() * .02, zc + (g() - .5) * .22, .022, .014, .02, 5); });
  k.sprite('on', 0, -.13, .17, zc + .03, .3, .42, { ph: 1 }); k.sprite('on', 0, .12, .17, zc + .02, .32, .48, { ph: 4 }); k.sprite('on', 0, 0, .19, zc + .06, .36, .54, { ph: 7 }); k.sprite('on', 0, .22, .16, zc + .08, .2, .28, { ph: 9 }); k.sprite('on', 0, -.24, .16, zc + .08, .2, .26, { ph: 2.4 });
  k.sprite('on', 6, 0, .42, zf + .05, 2.6, 2.2, { color: '#ff8a2a', a: .85, ori: 's', p: 1 }); k.sprite('on', 10, 0, .108, f - .03, 1.5, .9, { color: '#ff8a30', a: .8, ori: 'h' }); k.lights.push({ key: 'on', x: 0, y: .5, z: f + .25, color: '#ff9a45', intensity: 9, range: 7, flicker: true });
  // mantel dressing
  const m = 1.205; C.vase(k, -.55, m, 0, .18, .05, '#5f8f8a', pick(['tulip', 'lavender', 'mixed'], v)); C.candle(k, .52, m, .06, .1); C.candle(k, .62, m, -.02, .15); C.planter(k, .3, m, 0, .055, .08, '#c26a3f'); C.plant(k, 'fern', .3, m + .07, 0, .13, .15, .6); k.wood('#8a5230').box(-.28, m, .03, .15, .15, .02, .006); k.img(-.28, m + .015, .0405, .12, .12, pic(v + 3)); if (st !== 1) C.bookFlat(k, .05, m, .04, .2, .14, .03, .18, '#2f5a6f');
  // tools
  k.iron('#2b2b30'); k.rod([W / 2 - .06, .1, f - .05], [W / 2 - .06, .62, f - .05], .007, 5); k.ball(W / 2 - .06, .635, f - .05, .014, .018, .014, 6); k.box(W / 2 - .06, .1, f - .05, .06, .1, .012, .004); k.shadows = [[0, 0, W, D, .5, .1]];
}
export function clock_wall(k, p) {
  const { W, H, D, v } = p, R = W / 2, st = v % 3, c = p.c || pick(['#8a5230', '#c9a04a', '#ece4d6', '#4f7a78'], v); k.at(0, H / 2, 0, () => {
    k.at(0, 0, -D / 2, 0, PI / 2, 0, () => { (st === 1 ? k.brass() : st === 2 ? k.cer(c) : k.wood(c)); k.lathe(0, 0, 0, [[R * .92, 0], [R, .012], [R * .97, .036], [R * .86, .044], [R * .84, .026]], { s: 28 }); });
    k.surf('#fff', MISC.clock[0], .6, 0, 1, 1); disc(k, 0, 0, -D / 2 + .028, R * .86, st === 1 ? MISC.clock2 : MISC.clock); hands(k, R * .8, -D / 2 + .036);
  });
}
export function disc(k, x, y, z, r, a, s = 24, sy = 1, ku = 1) { k.surf('#fff', a[0], .55, 0, 1, 1); k.begin(); const B = k.B, st = B.p.length / 3, cu = (a[1] + a[3]) / 2, cv = (a[2] + a[4]) / 2, du = (a[3] - a[1]) / 2 * ku, dv = (a[4] - a[2]) / 2; k.v(x, y, z, 0, 0, 1, cu, cv); for (let i = 0; i <= s; i++) { const t = i * TAU / s; k.v(x + cos(t) * r, y + sin(t) * r * sy, z, 0, 0, 1, cu + cos(t) * du, cv + sin(t) * dv); } for (let i = 0; i < s; i++) B.i.push(st, st + 1 + i, st + 2 + i); }
/** Clock hands at 12 o'clock; index.js turns them (part.hand). Pivot is the current frame origin. */
export function hands(k, r, z) {
  const m = k.M, pv = [m[3], m[7], m[11]], h = (n, l, w, dz) => k.part('hand', pv, () => { k.iron('#241c18').box(0, -l * .14, z + dz, w, l * 1.1, .003, .001); k.box(0, l * .7, z + dz, w * 1.7, l * .2, .003, .001); }, { hand: n });
  h('h', r * .55, .012, 0); h('m', r * .82, .008, .004); k.brass().at(0, 0, z, 0, PI / 2, 0, () => k.cyl(0, 0, 0, .01, .008, .01, { s: 8 })); (k.anim = k.anim || []).push({ type: 'clock' });
}
export function clock_grandfather(k, p) {
  const { W, H, D, v } = p, c = p.c || pick(['#7a4428', '#5f3a22', '#9c5a33'], v), f = D / 2; k.wood(c);
  k.box(0, 0, 0, W, .1, D, .014); k.box(0, .1, -.005, W - .06, .32, D - .04, .01, 1); C.front(k, 0, .13, f - .032, W - .14, .26, c, { paint: false }); k.box(0, .42, 0, W - .02, .04, D - .01, .014); const w = W - .16; k.box(0, .46, -.06, w, .86, D - .14, .006, 1); for (const s of [-1, 1]) k.box(s * (w / 2 - .02), .46, f - .06, .045, .86, .04, .008, 1); k.box(0, .46, f - .06, w - .08, .05, .04, .006); k.box(0, 1.27, f - .06, w - .08, .05, .04, .006);
  k.matt('#2a1a12').slab(0, .5, f - .125 + .046, w - .08, .78, .002, 'Z'); k.glass('#dfeef0', .14).slab(0, .5, f - .055, w - .09, .78, .002, 'Z');
  k.wood(c).box(0, 1.32, 0, W - .02, .04, D - .01, .014); k.box(0, 1.36, -.01, W - .06, .44, D - .05, .01, 1); for (const s of [-1, 1]) k.at(0, 1.36, 0, () => { C.turned(k.wood(lum(c, .85)), s * (W / 2 - .045), f - .035, .43, .02); });
  k.wood(c).at(0, 1.79, 0, () => k.prism(C.rrect(0, 0, W, .05, .01), -D / 2, D / 2, .008)); k.prism([[-W / 2 + .03, 1.83], [W / 2 - .03, 1.83], [W / 2 - .03, 1.87], [.12, 1.96], [.05, 1.9], [-.05, 1.9], [-.12, 1.96], [-W / 2 + .03, 1.87]], -f + .03, f - .04, .008); k.brass().ball(0, H - .045, f - .1, .026, .034, .026, 9); k.cyl(0, H - .1, f - .1, .016, .01, .04, { s: 8 }); for (const s of [-1, 1]) k.ball(s * (W / 2 - .06), 1.9, f - .1, .02, .028, .02, 8);
  k.brass().at(0, 1.58, f - .033, 0, PI / 2, 0, () => k.lathe(0, 0, 0, [[.175, 0], [.18, .01], [.165, .014], [.16, .006]], { s: 24 })); disc(k, 0, 1.58, f - .027, .162, MISC.clock2); k.at(0, 1.58, f - .025, () => hands(k, .15, .002));
  k.part('pend', [0, 1.26, 0], () => { k.brass().rod([0, 1.26, f - .07], [0, .74, f - .07], .005, 5); k.at(0, .69, f - .075, 0, PI / 2, 0, () => k.lathe(0, 0, 0, [[0, 0], [.055, .002], [.06, .008], [.04, .014], [0, .016]], { s: 16 })); }, { pend: true }); k.anim.push({ type: 'pendulum' });
  k.brass(); for (const s of [-1, 1]) { k.rod([s * .07, 1.27, f - .072], [s * .07, 1.0, f - .072], .002, 3); k.cyl(s * .07, .86, f - .072, .015, .015, .14, { s: 8 }); }
}
export function chess_table(k, p) {
  const { W, H, v } = p, c = C.wood(p); k.wood(c); C.top(k, 0, H - .035, 0, W, W, .035, .05); k.lathe(0, 0, 0, [[.05, .08], [.075, .16], [.04, .26], [.06, .4], [.035, .5], [.09, H - .05], [.16, H - .034]], { s: 14 }); for (let i = 0; i < 4; i++) k.at(0, 0, 0, i * PI / 2 + PI / 4, () => k.tube([[0, .16, .03], [0, .1, .16], [0, .03, .28], [0, .022, .34]], (t) => .032 - .01 * t, 7));
  k.wood(lum(c, .7)).box(0, H, 0, .52, .006, .52, .002); k.img(0, H + .0065, 0, .47, .47, MISC.chess, { rough: .35, horiz: true }); const s = .47 / 8;
  k.deco(0, 0, .26, () => { const man = (i, j, t, w) => { const x = (i - 3.5) * s, z = (j - 3.5) * s, y = H + .0068, h = [.034, .044, .046, .05, .058, .062][t], r = .014 + t * .0012; k.wood(w ? '#efd9ae' : '#4a2a1a', .35).lathe(x, y, z, [[0, 0], [r, 0], [r, .006], [r * .55, .012], [r * .4, h * .62], [r * .75, h * .66], [r * .5, h * .7], [r * .68, h * .84], [0, h]].filter((q, a) => t || (a !== 5 && a !== 6)), { s: t ? 6 : 5 }); if (t === 1) k.box(x, y + h * .8, z, .01, .02, .024, .004); if (t === 5) { k.box(x, y + h, z, .004, .014, .004, .001); k.box(x, y + h + .006, z, .011, .004, .004, .001); } }; const back = [2, 1, 3, 4, 5, 3, 1, 2], out = { '0,6': 1, '4,6': 1, '4,1': 1, '3,1': 1, '6,7': 1, '2,0': 1 }; for (let i = 0; i < 8; i++) { if (!out[i + ',7']) man(i, 7, back[i], 1); if (!out[i + ',0']) man(i, 0, back[i], 0); if (!out[i + ',6']) man(i, 6, 0, 1); if (!out[i + ',1']) man(i, 1, 0, 0); } man(4, 4, 0, 1); man(4, 3, 0, 0); man(5, 5, 1, 1); man(5, 2, 3, 0); man(0, 4, 0, 1); man(3, 2, 0, 0); }); k.shadows = [[0, 0, .5, .5, .5, .16]];
}
export function chest(k, p) {
  const { W, H, D, v } = p, c = C.wood(p), f = D / 2, h = .33; k.wood(c); for (let i = 0; i < 3; i++) { k.box(0, .03 + i * (h - .03) / 3, f - .014, W - .03, (h - .03) / 3 - .003, .024, .006); k.box(0, .03 + i * (h - .03) / 3, -f + .014, W - .03, (h - .03) / 3 - .003, .024, .006); } for (const s of [-1, 1]) k.box(s * (W / 2 - .03), .03, 0, .03, h - .03, D - .04, .005); k.box(0, .03, 0, W - .05, .02, D - .04, .002); k.box(0, 0, 0, W, .05, D, .012);
  const met = () => k.brass('#b98a4a'); for (const s of [-1, 0, 1]) { met().box(s * (W / 2 - .09), .04, f - .006, .05, h - .04, .01, .003); } met().box(0, .28, f - .003, .1, .09, .006, .003); for (const s of [-1, 1]) k.tube([[s * (W / 2 - .012), .24, -.07], [s * (W / 2 - .004), .2, -.05], [s * (W / 2 - .004), .2, .05], [s * (W / 2 - .012), .24, .07]], .007, 5);
  k.fab('#8a4a56').box(0, .05, 0, W - .09, .16, D - .08, .03); k.brass('#f0c04a'); for (let i = 0; i < 12; i++) k.at((k.r() - .5) * W * .7, .21 + k.r() * .02, (k.r() - .5) * D * .5, k.r() * 3, k.r() * .7, 0, () => k.cyl(0, 0, 0, .02, .02, .005, { s: 9, b: .001 })); C.bookFlat(k, -.2, .21, 0, .4);
  k.part('lid', [0, h, -f + .02], () => { const n = 7, R = D / 2 - .004, rh = H - h - .002; for (let i = 0; i < n; i++) { const a0 = PI * i / n, a1 = PI * (i + 1) / n; k.wood(c); const pt = (a, q) => [cos(a) * R * q, h + sin(a) * rh * q]; const [z0, y0] = pt(a0, 1), [z1, y1] = pt(a1, 1), [z2, y2] = pt(a1, .86), [z3, y3] = pt(a0, .86); k.at(0, 0, 0, -PI / 2, () => k.prism([[z0, y0], [z1, y1], [z2, y2], [z3, y3]], -W / 2 + .015, W / 2 - .015, .003, { g: 0 })); } for (const s of [-1, 0, 1]) { met(); k.sheet((u, q) => { const a = PI * q; return [s * (W / 2 - .09) + (u - .5) * .05, h + sin(a) * (rh + .002), cos(a) * (R + .002)]; }, 1, 12, { flip: false }); } met().box(0, h + .0, f - .005, .05, .05, .01, .003); }, { key: 'open', axis: 'x', angle: -1.75, time: .7 });
}
export function piano(k, p) {
  const { W, H, D, v } = p, c = p.c || pick(['#2a211e', '#6e3f26', '#ece4d6'], v), f = D / 2, S = () => (v % 3 === 1 ? k.wood(c, .3) : k.paint(c, .18)); S();
  k.box(0, .1, -.13, W - .04, H - .13, D - .28, .012, 1); k.box(0, H - .035, -.11, W, .035, D - .22, .01); for (const s of [-1, 1]) { k.box(s * (W / 2 - .035), 0, -.02, .07, .7, D - .05, .014, 1); C.turned(k, s * (W / 2 - .05), f - .045, .62, .032); k.box(s * (W / 2 - .04), .6, .1, .08, .16, D * .6, .018, 2); } k.box(0, .58, .1, W - .1, .05, D * .62, .01); k.box(0, 0, -.12, W - .1, .1, D - .3, .01);
  k.box(0, .74, .02, W - .16, .02, .02, .006); k.fab('#a83232').box(0, .652, .055, W - .17, .006, .01, .002); k.img(0, .652, .15, W - .17, .16, MISC.keys, { rough: .2, horiz: true }); k.cer('#fbf8f0', .2).slab(0, .632, .15, W - .17, .02, .16, 'Z'); S(); k.box(0, .62, f - .055, W - .1, .03, .025, .008);
  k.at(0, .78, .035, 0, -.22, 0, () => { k.box(0, 0, 0, .7, .26, .014, .005); k.box(0, 0, .02, .7, .012, .04, .004); for (const s of [-1, 1]) k.at(0, 0, 0, () => k.img(s * .085, .014, .01, .16, .22, MISC.papers, {})); });
  k.brass(); for (const x of [-.07, 0, .07]) k.box(x, .045, .06, .03, .01, .09, .004); S(); C.front(k, 0, .14, .0, W - .3, .4, c, { paint: v % 3 !== 1, t: .014 }); const y = H; k.deco(.48, -.1, .1, () => C.vase(k, .48, y, -.1, .16, .045, '#c98a90', 'rose')); k.deco(-.45, -.1, .1, () => { k.brass().box(-.45, y, -.1, .14, .16, .016, .004); k.img(-.45, y + .012, -.091, .12, .136, pic(7)); }); k.deco(0, -.1, .1, () => C.candle(k, .08, y, -.08, .1, null));
  k.shadows = [[0, 0, W * .97, D * .94, .5, .1]];
}
export function guitar_stand(k, p) {
  const { W, H, v } = p, c = p.c || pick(['#d08a3c', '#a8472a', '#3a3a44'], v), wd = '#6e3f26'; k.iron('#2b2b30'); k.rod([0, .1, -.04], [0, .62, -.1], .009, 6); for (let i = 0; i < 3; i++) { const a = [2.6, -2.6, 0][i]; k.rod([0, .12, -.04], [sin(a) * .15, .01, -.0 + cos(a) * .12], .008, 5); } for (const s of [-1, 1]) k.tube([[0, .14, -.04], [s * .09, .13, -.03], [s * .1, .125, .05], [s * .1, .15, .06]], .007, 5); k.tube([[-.03, .62, -.03], [-.03, .62, -.09], [.03, .62, -.09], [.03, .62, -.03]], .006, 5);
  k.at(0, .135, .01, 0, -.13, 0, () => { // body
    const el = v % 3 === 2, O = []; for (let i = 0; i < 26; i++) { const t = i * TAU / 26, y = cos(t) * -.21, q = (y + .21) / .42; const w = (el ? .15 : .175) * (1 - .32 * Math.exp(-Math.pow((q - .57) / .14, 2))) * (q > .57 ? .82 : 1); O.push([sin(t) * w * Math.pow(Math.max(0, 1 - Math.pow(abs(y / .21), 3.2)), .12) * (abs(sin(t)) < .01 ? 1 : 1), .21 + y]); }
    k.wood(lum(c, .6), .25).prism(O, -.05, .035, .006, { hard: .3 }); k.wood(c, .2).prism(O.map(([x, y]) => [x * .985, .21 + (y - .21) * .985]), .03, .039, .003, { hard: .3 });
    if (!el) { k.at(0, .27, .0395, 0, PI / 2, 0, () => { k.matt('#1a1210').cyl(0, 0, 0, .042, .042, .0008, { s: 16, cap: 2, b: 0 }); k.wood('#f0d8a8').lathe(0, 0, 0, [[.056, 0], [.054, .0016], [.044, .0016]], { s: 18 }); }); } else { k.met(); k.box(0, .16, .039, .1, .02, .008, .003); k.box(0, .27, .039, .1, .02, .008, .003); }
    k.wood(wd).box(0, .11, .039, .11, .02, .01, .004); k.wood('#4a2a1a').box(0, .3, .026, .046, .43, .022, .006, 1); k.wood(wd).box(0, .72, .012, .062, .12, .018, .006, 1); k.met('#d8d0c0'); for (let i = 0; i < 10; i++) k.slab(0, .4 + i * .03, .049, .044, .002, .001, 'Z'); for (let i = 0; i < 6; i++) k.slab(-.017 + i * .0068, .115, .0535, .0014, .62, .0004, 'Z'); k.cer('#f4efe0'); for (const s of [-1, 1]) for (let i = 0; i < 3; i++) k.ball(s * .04, .74 + i * .034, .012, .011, .008, .006, 6);
  }); k.shadows = [[0, 0, .24, .22, .4, .1]];
}
export function aquarium(k, p) {
  const { W, H, D, v } = p, c = C.wood(p, 1), f = D / 2, y0 = .62, h = H - y0 - .05; k.wood(c).box(0, .05, 0, W - .02, y0 - .09, D - .02, .008); k.box(0, 0, 0, W - .08, .05, D - .06, .004); C.top(k, 0, y0 - .04, 0, W, D, .04, .02); for (const s of [-1, 1]) { C.front(k, s * W * .24, .08, f - .02, W * .45, y0 - .15, p.c2 || c, { paint: !!p.c2, t: .018 }); C.knob(k, s * .05, .36, f - .004, .012); }
  k.straw('#dcc08a').box(0, y0, 0, W - .05, .05, D - .05, .015); k.plas('#17181c').box(0, y0 - .002, 0, W - .012, .018, D - .012, .004); k.box(0, H - .05, 0, W - .01, .05, D - .01, .01); k.glow('#dff6ff', .8).box(0, H - .052, 0, W - .1, .006, D - .1, .002);
  k.cer('#24506e', .5).slab(0, y0 + .015, -f + .02, W - .03, h, .002, 'Z'); k.stone('#8a8f94'); k.ball(-.25, y0 + .06, -.04, .09, .07, .07, 9); k.ball(-.14, y0 + .05, .03, .05, .04, .05, 8); k.at(.22, y0 + .04, -.03, .4, () => { k.wood('#6e4a2f').tube([[-.12, .02, 0], [0, .1, .02], [.12, .13, 0], [.16, .2, .02]], (t) => .025 - .015 * t, 6); });
  for (let i = 0; i < 9; i++) for (let j = 0; j < 4; j++) k.leafy(pick(['#4fa04a', '#7ac05a', '#c8506a'], i % 5 === 0 ? 2 : i)).leaf(-.42 + i * .105 + j * .008, y0 + .04, -.09 + (i % 3) * .05, i + j * 1.7, 1.35, .16 + (i * 7 % 5) * .04, .022, { bend: .5, n: 4, fold: .05 });
  const F = [['#ff8a2a', .036], ['#ffd23c', .03], ['#4fa8f0', .032], ['#ff5a4a', .028], ['#f4f0ff', .034]]; F.forEach(([fc, s], i) => { k.part('fish', [0, 0, 0], () => { k.plas(fc, .3).ball(0, 0, 0, s * .32, s * .62, s, 8); k.sf[2] = 60; k.plas('#ffffff').quadric(0, 0, s * .3, s * .335, s * .5, s * .12, 1, 1, 8, 5); k.surf(fc, L.plain, .5, 0, 1, 1, 0, 'o', .2); k.prism([[0, 0], [s * .8, s * .55], [s * .62, 0], [s * .8, -s * .55]].map(([a, b]) => [a, b]), -.002, .002, .0005); k.plas('#111'); for (const q of [-1, 1]) k.ball(q * s * .24, s * .12, s * .62, s * .1, s * .1, s * .08, 5); }, { fish: { rx: W / 2 - .1 - i * .02, rz: D / 2 - .1, y: y0 + .16 + i * .075, ry: .025, v: (.35 + i * .06) * (i % 2 ? -1 : 1), ph: i * 1.9 } }); });
  k.glass('#7fd0ea', .16); k.slab(0, y0 + .015, 0, W - .012, h - .015, D - .012, 'xXZ'); k.sprite('always', 8, 0, y0 + .03, f - .012, W - .04, h - .05, { ori: 'q', color: '#8fe0ff', a: .8 }); k.sprite('always', 6, 0, y0 + h * .6, .1, 1.7, 1.2, { ori: 's', color: '#5fc0ff', a: .22 }); k.anim = [{ type: 'fish' }];
}
export function bird_cage(k, p) {
  const { W, H, v } = p, c = p.c || pick(['#c9a04a', '#ece4d6', '#4f7a78'], v), y0 = .82, r = W / 2 - .02; k.wood((p.w || pick(WOODS, v))); k.lathe(0, 0, 0, [[0, 0], [.19, 0], [.19, .02], [.06, .05], [.026, .09], [.03, .3], [.022, .5], [.034, .7], [.12, y0 - .02], [.12, y0]], { s: 14 });
  k.brass(c); k.lathe(0, y0, 0, [[0, 0], [r, 0], [r + .008, .012], [r + .008, .045], [r - .008, .05], [r - .008, .02], [0, .02]], { s: 22 }); k.straw('#e4d09a').cyl(0, y0 + .02, 0, r - .02, r - .02, .012, { s: 16 }); const n = k.seg(20); k.brass(c); for (let i = 0; i < n; i++) { const a = i * TAU / n, s = sin(a), e = cos(a); k.tube([[s * r, y0 + .04, e * r], [s * r, y0 + .48, e * r], [s * r * .86, y0 + .6, e * r * .86], [s * r * .5, y0 + .68, e * r * .5], [0, y0 + .71, 0]], .0032, 3, { cap: false }); } k.loop(0, y0 + .26, 0, r, r, 1, .004, 20, 4); k.loop(0, y0 + .48, 0, r, r, 1, .005, 20, 4); k.ball(0, H - .056, 0, .018, .018, .018, 8); k.at(0, H - .025, 0, 0, PI / 2, 0, () => k.loop(0, 0, 0, .02, .02, 1, .004, 10, 4));
  k.wood('#b9844a').rod([-r * .85, y0 + .2, 0], [r * .85, y0 + .2, 0], .008, 6); k.rod([-r * .5, y0 + .38, .06], [r * .5, y0 + .38, .06], .007, 6); k.cer('#e8e2d2').cyl(r * .55, y0 + .03, .08, .04, .045, .035, { s: 10 }); k.cer('#8fb8d0').cyl(-r * .5, y0 + .03, .1, .035, .04, .035, { s: 10 }); k.matt('#d8b45a').cyl(r * .55, y0 + .06, .08, .036, .036, .006, { s: 9 }); k.shadows = [[0, 0, .34, .34, .5, .12]];
}
export function telescope(k, p) {
  const { W, H, v } = p, c = p.c || pick(['#c9a04a', '#ece4d6', '#3f5f86'], v), R = W / 2 - .02; k.wood((p.w || pick(WOODS, v))); for (let i = 0; i < 3; i++) { const a = i * TAU / 3; k.rod([sin(a) * R, .012, cos(a) * R], [sin(a) * .035, .95, cos(a) * .035], .018, 7, .014); k.iron().ball(sin(a) * R, .012, cos(a) * R, .02, .012, .02, 7); k.wood((p.w || pick(WOODS, v))); } k.brass().lathe(0, .5, 0, [[.0, 0], [.13, 0], [.135, .008], [0, .012]], { s: 14 }); k.cyl(0, .92, 0, .05, .045, .06, { s: 12 }); k.cyl(0, .97, 0, .022, .022, .12, { s: 8 }); for (const s of [-1, 1]) k.box(s * .055, 1.05, 0, .012, .12, .04, .004); k.rod([-.07, 1.13, 0], [.07, 1.13, 0], .01, 6);
  k.at(0, 1.13, 0, 0, -.62 - PI / 2 + PI, 0, () => { /* tube axis: local y points up-forward */ k.at(0, 0, 0, 0, 0, 0, () => { v % 3 === 1 ? k.cer(c) : k.met(c, .3); k.lathe(0, -.3, 0, [[.03, 0], [.034, .02], [.036, .22], [.045, .23], [.05, .25], [.05, .6], [.058, .61], [.06, .7], [.052, .7], [.048, .62]], { s: 16 }); k.cer('#16203a', .05).cyl(0, .33, 0, .05, .05, .004, { s: 14 }); k.iron('#2b2b30').lathe(0, -.39, 0, [[0, 0], [.02, 0], [.022, .03], [.014, .04], [.014, .1]], { s: 10 }); k.brass(); k.cyl(0, -.06, 0, .053, .053, .02, { s: 14 }); k.cyl(0, .14, 0, .053, .053, .02, { s: 14 }); k.tube([[.0, .0, -.07], [0, .2, -.07]], .012, 6); }); });
  k.shadows = [[0, 0, W * .6, W * .6, .25, .25]];
}
export function sewing_table(k, p) {
  const { W, H, D, v } = p, c = C.wood(p), f = D / 2, y = .74; C.top(k.wood(c), 0, y - .03, 0, W, D, .03, .03); k.box(0, y - .12, 0, W - .1, .09, D - .08, .008); C.knob(k, -.3, y - .075, f - .04, .011); C.knob(k, .3, y - .075, f - .04, .011);
  k.iron('#2b2b30'); for (const s of [-1, 1]) { const x = s * (W / 2 - .12); k.box(x, 0, 0, .04, .03, D - .02, .01, 2); k.tube([[x, .03, -f + .05], [x, .2, .1], [x, .42, -.1], [x, .62, .14]], .012, 6); k.tube([[x, .03, f - .05], [x, .2, -.1], [x, .42, .1], [x, .62, -.14]], .012, 6); } k.rod([-W / 2 + .12, .16, -.05], [W / 2 - .12, .16, -.05], .01, 6); k.box(0, .09, .04, .3, .015, .22, .004); k.at(W / 2 - .14, .32, 0, 0, 0, PI / 2, () => { k.loop(0, 0, 0, .15, .15, 1, .01, 22, 5); for (let i = 0; i < 5; i++) k.rod([0, 0, 0], [sin(i * TAU / 5) * .15, 0, cos(i * TAU / 5) * .15], .005, 4); });
  const b = p.c2 || pick(['#1f2a2a', '#7a2f2a', '#2f5a6f'], v); k.wood('#8a5230').box(.05, y, 0, .46, .03, .2, .008); k.paint(b, .2).box(.05, y + .03, 0, .42, .02, .17, .008); k.at(.05, y + .05, 0, () => { k.paint(b, .18); k.box(.14, 0, 0, .09, .19, .1, .025, 1); k.tube([[.16, .2, 0], [.05, .215, 0], [-.1, .21, 0], [-.15, .19, 0]], (t) => .05 - .012 * t, 10); k.box(-.15, .06, 0, .055, .15, .07, .016, 1); k.met().rod([-.15, .0, .01], [-.15, .08, .01], .005, 5); k.box(-.15, -.0, .012, .04, .005, .05, .002); k.brass().at(.19, .12, 0, 0, 0, -PI / 2, () => k.lathe(0, 0, 0, [[0, 0], [.07, 0], [.072, .012], [.05, .02], [0, .022]], { s: 16 })); k.slab(-.02, .185, .046, .12, .02, .002, 'Z'); k.cer('#e8553d').cyl(.1, .25, 0, .016, .016, .05, { s: 8 }); });
  k.fab(pick(ACC, v)); k.sheet((u, q) => [-.38 + u * .34, y + .004 + .006 * sin(u * 9 + q * 3) + (q > .8 ? 0 : 0), f - .02 - q * .4], 6, 6, { uw: .3, vw: .4 }); for (let i = 0; i < 3; i++) { const x = -.4 + i * .055; k.wood('#e0c08a').cyl(x, y + .008, -.18, .017, .017, .045, { s: 8 }); k.fab(pick(ACC, i + v)).cyl(x, y + .014, -.18, .0195, .0195, .033, { s: 9, b: .003 }); } k.shadows = [[0, 0, W * .9, D * .9, .35, .15]];
}
export function pet_bed(k, p) {
  const { W, H, D, v } = p, c = p.c || pick(['#a8765a', '#5f7f8a', '#8a4a56', '#c9a97a'], v); if (v % 3 === 1) { k.wicker('#b98a4c').lathe(0, 0, 0, [[0, 0], [W * .42, 0], [W * .49, .1], [W * .48, H * .85], [W * .43, H * .85], [W * .41, .06]], { s: 24, sz: D / W }); } else { k.fab(c); const P = []; for (let i = 0; i < 24; i++) { const a = i * TAU / 24; P.push([sin(a) * (W / 2 - .075), H * .5, cos(a) * (D / 2 - .075)]); } k.tube(P, .072, 10, { closed: true }); k.fab(lum(c, .8)).cyl(0, 0, 0, W / 2 - .06, W / 2 - .05, .07, { s: 22, sz: (D - .1) / (W - .1) }); }
  k.knit(p.c2 || '#f0e2c8'); k.quadric(0, .075, 0, W / 2 - .115, .055, D / 2 - .115, .7, .9, 20, 7); k.cer('#f4ead4', .5).at(.12, .125, .04, .6, () => { k.rod([-.045, 0, 0], [.045, 0, 0], .008, 6); for (const s of [-1, 1]) for (const q of [-1, 1]) k.ball(s * .05, 0, q * .009, .011, .01, .011, 6); });
}
export function pet_bowl(k, p) {
  const { W, H, D, v } = p, c = p.c || pick(['#4f7fa8', '#c8553d', '#7fa39a'], v); k.fab(lum(c, 1.5)).box(0, 0, 0, W, .008, D, .003); for (const s of [-1, 1]) { k.cer(c, .25).lathe(s * .095, .006, 0, [[0, 0], [.085, 0], [.09, .008], [.072, H - .012], [.066, H - .01], [.06, H * .4], [0, H * .4]], { s: 18 }); if (s < 0) k.plas('#7fc0e0', .05).cyl(s * .095, .05, 0, .066, .067, .018, { s: 14, cap: 2 }); else { k.matt('#8a5a34').cyl(s * .095, .045, 0, .064, .064, .015, { s: 12, cap: 2 }); for (let i = 0; i < 14; i++) { const q = k.r() * .05, a = i * 2.4; k.matt(i % 2 ? '#a06a3c' : '#7a4a28').ball(s * .095 + sin(a) * q, .066 + k.r() * .012, cos(a) * q, .009, .007, .009, 5); } } } k.shadows = [];
}
export function weights(k, p) {
  const { W, H, D, v } = p, c = p.c || '#3a3a40'; k.iron(c); for (const s of [-1, 1]) { k.bar([s * (W / 2 - .04), 0, D / 2 - .05], [s * (W / 2 - .04), H - .05, -D / 2 + .1], .04, .05); k.box(s * (W / 2 - .04), 0, 0, .05, .03, D, .008, 2); } for (const [y, z] of [[.2, .1], [.47, -.08]]) { k.at(0, y, z, 0, .4, 0, () => { k.iron(c).box(0, -.01, 0, W - .08, .014, .15, .004); }); const n = y > .3 ? 4 : 3; for (let i = 0; i < n; i++) { const x = (i - (n - 1) / 2) * (W - .16) / n, r = (y > .3 ? .036 : .05); k.met('#b9bec4').rod([x, y + .05, z - .07], [x, y + .05, z + .07], .011, 6); k.plas(pick([p.c2 || '#c8553d', '#3f77b8', '#3f8f5a', '#2b2b30'], i + v), .6); for (const q of [-1, 1]) k.at(x, y + .05, z + q * .055 - .02, 0, PI / 2, 0, () => k.cyl(0, 0, 0, r, r, .04, { s: 8, b: .006 })); } } k.plas('#2b2b30', .6).lathe(0, 0, .12, [[0, 0], [.05, 0], [.075, .035], [.075, .08], [.05, .115], [0, .12]], { s: 14 }); k.tube([[-.04, .1, .12], [-.045, .16, .12], [0, .175, .12], [.045, .16, .12], [.04, .1, .12]], .011, 6);
}
export function treadmill(k, p) {
  const { W, H, D, v } = p, c = p.c || pick(['#3a3f4a', '#ece8e0', '#8a2f2a'], v); k.plas(c).box(0, .03, .08, W, .12, D - .2, .03); k.plas('#1f1f24', .8).box(0, .145, .1, W - .22, .012, D - .26, .004); for (let i = 0; i < 9; i++) k.plas('#34343c').slab(0, .1575, -.5 + i * .15, W - .24, .0006, .008, 'Y'); k.plas('#17171a').box(0, .02, -D / 2 + .14, W * .9, .17, .26, .04); for (const s of [-1, 1]) { k.met('#a8adb5'); k.tube([[s * (W / 2 - .05), .1, -D / 2 + .16], [s * (W / 2 - .06), .7, -D / 2 + .12], [s * (W / 2 - .07), 1.08, -D / 2 + .08]], .024, 8); k.plas('#22222a', .8).tube([[s * (W / 2 - .07), .96, -D / 2 + .1], [s * (W / 2 - .06), .98, -D / 2 + .3], [s * (W / 2 - .06), .93, -D / 2 + .5]], .02, 8); k.iron().cyl(s * (W / 2 - .08), 0, D / 2 - .1, .02, .02, .04, { s: 8 }); }
  k.at(0, 1.03, -D / 2 + .13, 0, -.5, 0, () => { k.plas(c).box(0, 0, 0, W - .14, .24, .05, .02); k.plas('#10141c', .1).box(0, .08, .024, .3, .13, .006, .004); k.lit('on', () => k.glow('#56e0a0', .8).slab(0, .1, .031, .24, .02, .0004, 'Z')); k.sprite('on', 5, 0, .085, .031, .28, .12, { ori: 'q', p: 1 }); for (let i = 0; i < 4; i++) k.glow(pick(['#e8453c', '#58e07a', '#f2c03a', '#4fa8f0'], i), .4).box(-.09 + i * .06, .03, .025, .03, .02, .006, .003); });
}
export function* wine_rack(k, p) {
  const { W, H, D, v } = p, c = C.wood(p); k.wood(c); for (const s of [-1, 1]) k.box(s * (W / 2 - .02), 0, 0, .04, H - .03, D - .02, .008, 1); C.top(k, 0, H - .035, 0, W, D, .035, .02); k.box(0, .02, 0, W - .06, .03, D - .03, .006); const nx = 4, ny = 5, cw = (W - .08) / nx, ch = (H - .1) / ny; for (let j = 0; j <= ny; j++) for (const z of [D / 2 - .035, -D / 2 + .05]) k.wood(c).box(0, .05 + j * ch - (j === ny ? .02 : 0), z, W - .06, .022, .03, .005);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { if (!i) yield; if ((i * 3 + j * 5 + v) % 7 === 0) continue; const x = -W / 2 + .04 + (i + .5) * cw, y = .072 + j * ch + .042, bc = pick(['#2f4a34', '#4a2028', '#c9b060', '#35502f'], i + j + v); k.at(x, y, -D / 2 + .03, 0, PI / 2, 0, () => { C.bottle(k, 0, 0, 0, bc, .3, .038, false, 7); k.matt(pick(['#8a2030', '#c9a04a', '#2b2b30'], i * 2 + j)).cyl(0, .262, 0, .0165, .0165, .04, { s: 7, cap: 2 }); }); }
  k.deco(-.2, 0, .12, () => { C.bottle(k, -.26, H, 0, '#4a2028'); C.bottle(k, -.17, H, -.04, '#2f4a34'); }); k.deco(.2, 0, .12, () => { for (const x of [.14, .24]) { k.cer('#f4f8fa', .08).lathe(x, H, 0, [[0, 0], [.03, 0], [.03, .003], [.004, .008], [.004, .07], [.032, .1], [.034, .13], [.028, .16], [.027, .16], [.03, .13], [.026, .1], [0, .08]], { s: 12 }); k.plas('#7a1f34', .1).cyl(x, H + .1, 0, .029, .031, .022, { s: 10, cap: 2 }); } });
}
export function statue_small(k, p) {
  const { W, H, v } = p, c = p.c || pick(['#ddd6c8', '#b98a4a', '#8fa39a'], v), y = .55, S = () => (v % 3 === 1 ? k.met(c, .35) : k.stone(c)); k.stone('#a89e90').box(0, 0, 0, W, .06, W, .012); k.box(0, .06, 0, W - .08, .42, W - .08, .012, 1); k.box(0, .48, 0, W - .02, .07, W - .02, .02); k.brass().box(0, .22, W / 2 - .038, .2, .09, .006, .004);
  S(); if (v % 2 === 0) { // reading child
    k.lathe(0, y, 0, [[0, 0], [.15, 0], [.16, .04], [.12, .16], [.085, .32], [.1, .44], [.09, .5], [.035, .53], [.034, .58]], { s: 16, sz: .85 }); k.ball(0, y + .69, .01, .115, .125, .115, 14); k.ball(0, y + .75, -.02, .125, .1, .125, 14); k.ball(.09, y + .8, -.06, .05, .05, .05, 9); for (const s of [-1, 1]) k.tube([[s * .1, y + .45, 0], [s * .15, y + .33, .06], [s * .06, y + .3, .14]], (t) => .032 - .01 * t, 7); k.at(0, y + .3, .16, 0, .6, 0, () => { for (const s of [-1, 1]) k.at(0, 0, 0, s * .25, () => k.box(s * .05, 0, 0, .1, .13, .012, .003)); });
  } else { // bird and column abstraction
    k.lathe(0, y, 0, [[0, 0], [.1, 0], [.11, .03], [.05, .1], [.07, .3], [.05, .42], [.08, .5], [0, .52]], { s: 14 }); k.at(0, y + .62, 0, .5, -.35, 0, () => { k.ball(0, 0, 0, .07, .07, .13, 12); k.ball(0, .07, .12, .05, .05, .055, 10); k.rod([0, .07, .16], [0, .065, .205], .014, 6, .002); for (const s of [-1, 1]) k.at(s * .05, .02, -.02, 0, 0, s * .75, () => k.ball(s * .1, 0, -.04, .14, .012, .08, 10)); k.ball(0, 0, -.15, .035, .01, .07, 8); });
  }
 
}
export function easel(k, p) {
  const { W, H, D, v } = p, c = C.wood(p, 4), f = D / 2; k.wood(c); for (const s of [-1, 1]) k.bar([s * (W / 2 - .03), 0, f - .06], [s * .05, H - .03, -.02], .035, .024); k.bar([0, 0, -f + .03], [0, H - .08, -.05], .034, .024); k.at(0, .52, .115, () => { k.box(0, 0, .02, W - .16, .03, .09, .008); k.box(0, .028, .06, W - .16, .016, .012, .004); }); k.box(0, .3, .2, W - .24, .035, .02, .005);
  k.at(0, .555, .145, 0, -.155, 0, () => { k.paper('#f4efe2').box(0, 0, 0, W - .1, .5, .022, .004); k.img(0, .012, .0125, W - .124, .476, pic(p.v * 5 + 1)); k.wood(c).box(0, .5, .004, .08, .045, .03, .008); k.box(0, -.05, -.02, .035, .85, .016, .005, 1); });
  const T = ['#d8432f', '#f2c03a', '#3f77b8', '#4f9a3c']; for (let i = 0; i < 4; i++) k.plas(T[i], .4).at(-.2 + i * .05, .557, .175, 0, 0, PI / 2, () => k.cyl(0, 0, 0, .009, .006, .04, { s: 6 })); for (let i = 0; i < 2; i++) k.wood('#c9a04a').rod([.05 + i * .03, .558, .17], [.2 + i * .03, .558, .185], .004, 4); k.shadows = [[0, .1, W * .8, .4, .22, .2]];
}
export { throwPillow };
