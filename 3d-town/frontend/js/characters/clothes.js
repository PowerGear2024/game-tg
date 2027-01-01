/** Garments as real shells over the body profile: hems with thickness, plackets, collars, pockets, folds, pleats, shoes. */
import * as THREE from 'three';
import { TAU, KIND, lerp, sat, smooth, gauss, rgb, mixc, mulc, lum } from './meshkit.js';
import { LAYER } from './material.js';
import { B, armMatrix } from './rig.js';
import { seg, torsoW, armW, legW, armLoft, elbowRows, legLoft, hand, foot, buildSkin } from './body.js';

import { MAYOR_TOPS, GOLD, mayorFront, mayorSleeve, stripe } from './mayor.js';

const V = THREE.Vector3, PI = Math.PI;
/** soft folds, -1..1 */
const fold = (a, y, s) => 0.6 * Math.sin(y * 34 + Math.sin(a * 2 + s) * 1.6 + s) + 0.4 * Math.sin(y * 61 - a * 3 + s * 2.1);

/** Garment tables. len = hem (torso f), sl = sleeve length 0..1, off = ease in metres. */
const TOPS = {
  swim: { len: -0.05, sl: 0.1, off: 0.006, flare: 0, neck: 'scoop', layer: 'fabric' }, // shower and bath
  tshirt: { len: -0.05, sl: 0.42, off: 0.012, flare: 0.012, neck: 'crew', layer: 'fabric' },
  shirt: { len: -0.05, sl: 0.97, off: 0.013, flare: 0.012, neck: 'collar', layer: 'fabric', buttons: 1, cuff: 1 },
  sweater: { len: -0.02, sl: 0.98, off: 0.021, flare: 0.002, neck: 'roll', layer: 'knit', rib: 1, kind: KIND.knit },
  hoodie: { len: -0.03, sl: 0.98, off: 0.023, flare: 0.002, neck: 'hood', layer: 'fabric', rib: 1, zip: 1, kanga: 1 },
  jacket: { len: 0.0, sl: 0.98, off: 0.027, flare: 0.0, neck: 'stand', layer: 'leather', open: 0.62, zip: 1, rib: 1, pockets: 1, inner: 1, rough: 0.55 },
  coat: { len: -0.5, sl: 0.98, off: 0.03, flare: 0.03, neck: 'lapel', layer: 'fabric', open: 0.68, dbl: 1, belt: 1, pockets: 1, inner: 1 },
  vest: { len: 0.0, sl: 0.97, off: 0.024, flare: 0.004, neck: 'vneck', layer: 'fabric', open: 0.62, buttons: 1, inner: 2, pockets: 1 },
  blouse: { len: -0.02, sl: 0.9, off: 0.014, flare: 0.016, neck: 'peter', layer: 'fabric', buttons: 1, puff: 1, bow: 1 },
  dress: { len: -0.58, sl: 0.3, off: 0.013, flare: 0.09, neck: 'scoop', layer: 'fabric', skirt: 1, puff: 0.6, sash: 1 },
  uniform: { len: -0.05, sl: 0.97, off: 0.018, flare: 0.006, neck: 'collar', layer: 'fabric', buttons: 1, cuff: 1, chest: 2, straps: 1, belt2: 1 },
  pajama: { len: -0.08, sl: 0.95, off: 0.022, flare: 0.014, neck: 'pj', layer: 'fabric', buttons: 1, piping: 1, chest: 1 },
  ...MAYOR_TOPS,
  overalls: { len: 0.0, sl: 0.42, off: 0.012, flare: 0.0, neck: 'crew', layer: 'fabric', bib: 1 },
};
const PAT = { stripes: ['stripes', 1, 8], check: ['check', 12, 6], dots: ['dots', 14, 7], print: ['print', 8, 4] };

export function dress(g, D, outfit, lod) {
  const o = outfit, T = { ...(TOPS[o.top] || TOPS.tshirt) }, k = D.kg, tw = torsoW(D), TX = D.torso, L = D.upper + D.fore;
  const c = rgb(o.topColor), c2 = rgb(o.topColor2 || mulc(c, 0.8)), dark = mulc(c, 0.72), hasPat = PAT[o.pattern];
  const light = o.top === 'uniform' && lum(c) > 0.62; if (light) { T.straps = T.belt2 = 0; T.chest = 1; } // medical and kitchen whites
  const base = { c, c2, layer: LAYER[T.layer], us: 8, vs: 8, rough: T.rough ?? 0.88, kind: T.kind ?? KIND.cloth };
  const body = hasPat ? { ...base, layer: LAYER[hasPat[0]], us: hasPat[1], vs: hasPat[2] } : base;
  const trim = { ...base, c: T.piping || light ? c2 : dark, c2: undefined, layer: LAYER.fabric };
  const F = D.f, S = (a, f, off, p) => TX(a, f, off, p);
  const hemF = T.len, eas = T.off * k;
  const cover = { neck: 0.8, arm: 0, leg: 0, gloves: o.gloves };
  const longCoat = hemF < -0.2 && !T.skirt;

  // ---- lower body -------------------------------------------------------
  let bottom = o.bottom || 'trousers', bc = rgb(o.bottomColor || '#3d4652'), bLayer = LAYER.fabric;
  if (T.bib) { bottom = bottom === 'shorts' ? 'shorts' : 'trousers'; bc = c; bLayer = LAYER.denim; }
  if (bottom === 'none' && !T.skirt) bottom = 'shorts';
  if (T.skirt && ['trousers', 'jeans', 'shorts', 'skirt'].includes(bottom)) bottom = 'none';
  if (longCoat && bottom === 'skirt') bottom = 'none'; // the coat covers it
  g.tag = 2; cover.leg = lowerBody(g, D, lod, bottom, bc, bLayer, o, T);

  g.tag = 4; // ---- torso shell ------------------------------------------------------
  const topF = { crew: 0.945, collar: 0.95, roll: 0.95, hood: 0.94, stand: 0.945, lapel: 0.945, vneck: 0.93, peter: 0.945, scoop: 0.9, pj: 0.94, peak: 0.935, fur: 0.93, shawl: 0.93 }[T.neck];
  const tc = T.bib ? c2 : c, tst = T.bib ? { ...body, c: c2, c2: c } : body; // under overalls the shirt has the second colour
  const vF = T.open || (['collar', 'pj'].includes(T.neck) ? 0.84 : T.neck === 'vneck' ? 0.6 : 9); // height where the front opening starts
  const mayor = T.inner > 2, gold = mayor ? rgb(o.topColor2 || GOLD) : null;
  const gapTop = T.gap || { stand: 0.42, lapel: 0.62, vneck: 0.5, collar: 0.3, pj: 0.42 }[T.neck] || 0, gap = (f) => (f > vF ? gapTop * Math.pow(sat((f - vF) / (topF - vF)), 0.75) : 0);
  const hemEase = (f) => T.flare * k * smooth(0.32, 0.0, f) * (T.skirt || longCoat ? 0 : 1);
  const waistIn = T.belt || T.sash ? 0.006 * k : 0;
  const off = (a, f) => { const x = Math.abs(Math.sin(a)); let r = eas + hemEase(f) + 0.0028 * k * fold(a, f, 1) * (0.35 + smooth(0.5, 0.1, f)) - waistIn * gauss(f - 0.33, 0.07); if (T.rib) { r += 0.011 * k * gauss(f - hemF - 0.2, 0.09); r -= 0.006 * k * smooth(hemF + 0.12, hemF + 0.05, f); } if (T.pad) r += T.pad * k * (0.013 * smooth(0.55, 0.98, x) * gauss(f - 0.86, 0.075) - (T.waist ? T.waist * (0.3 + 0.7 * x) : 0.005) * gauss(f - 0.36, 0.1)); return r + 0.002 * k * x; };
  const lowF = Math.max(hemF, T.skirt || longCoat ? 0.3 : -9), nu = seg(34, lod, 10), nv = seg(20, lod, 6);
  D.sleeveOn = T.sl > 0.6; D.skirtOff = null; D.shell = off; // accessories (bags, straps) sit on top of it
  g.grid((u, v, p) => {
    if (v === 0) v = -1; // folded hem
    const f = v < 0 ? lowF + 0.012 : lerp(lowF, topF, v), G = gap(f), a = G + u * (TAU - 2 * G);
    S(a, f, v < 0 ? off(a, f) - 0.012 * k : off(a, f) * (1 - 0.25 * smooth(0.86, 1, v)), p);
    if (v < 0) p.y = D.torsoY(lowF) + 0.002;
  }, nu, nv, { ...tst, w: tw, shade: (u, v, p) => 1 - 0.2 * smooth(0.12, 0, v) * (T.rib ? 0.4 : 1) - 0.12 * smooth(0.5, 0.95, Math.abs(p.x) / D.shX) * gauss(v - 0.72, 0.12) }, { wrap: gapTop === 0, out: (u, v, p, q) => q.set(p.x, 0.001, p.z) });
  if (T.rib && lod < 2) g.grid((u, v, p) => S(u * TAU, lerp(hemF - 0.015, hemF + 0.075, v), eas * 0.62 + 0.004 * k * Math.sin(v * PI), p), nu, lod ? 2 : 4, { ...trim, c: mulc(tc, 0.88), layer: LAYER.rib, us: 9, vs: 1, w: tw }, { wrap: true });

  g.tag = 3; // inner shirt visible in the neckline
  if (T.inner && !mayor) {
    let ic = T.inner === 2 ? c2 : rgb(o.topColor2 || '#e9e6df'); const sk = rgb(D.look.skin), near = Math.hypot(ic[0] - sk[0], ic[1] - sk[1], ic[2] - sk[2]); if (T.inner !== 2 && near < 0.75 && ic[0] - ic[1] > 0.08 && ic[0] - ic[1] < 0.45) ic = rgb('#f3efe6'); // never reads as a bare chest
    g.grid((u, v, p) => S(lerp(-1, 1, u), lerp(vF - 0.06, 0.945, v), eas * 0.35, p), seg(14, lod, 5), seg(8, lod, 3), { c: ic, layer: LAYER.fabric, us: 3, vs: 3, rough: 0.9, w: tw }, { out: new V(0, 0, 1) });
    if (lod < 2) neckBand(g, D, lod, 0.945, { c: mulc(ic, 0.94), layer: LAYER.rib, us: 8, vs: 1, rough: 0.9, w: tw }, 0.006 * k, 0.018 * k);
    if (T.inner === 2 && lod === 0) { collar(g, D, lod, { c: mulc(ic, 1.03), layer: LAYER.fabric, us: 6, vs: 1, rough: 0.9, w: tw }, { f: 0.94, up: 0.022 * k, down: 0.03 * k, gap: 0.12, tip: 0.02 * k, r: eas * 0.5 }); }
  }

  g.tag = 4; // ---- skirts and coat tails -------------------------------------------
  if (T.skirt || longCoat) {
    const len = hemF, pl = T.skirt ? 11 : 0, op = longCoat ? 0.1 : 0;
    skirt(g, D, lod, { f0: 0.34, f1: Math.max(len, -(D.torsoF(0) * -1) + 0.12), ease: eas, flare: (T.skirt ? 0.085 : 0.045) * k, pleats: pl, open: op, st: { ...body, vs: body.vs * 0.9 }, hemC: T.skirt && o.pattern === 'none' ? c2 : null });
  }

  // ---- neckline ---------------------------------------------------------
  const col = { ...trim, c: mulc(tc, 0.93), w: tw, us: 8, vs: 1 };
  if (T.neck === 'crew' || T.neck === 'scoop') neckBand(g, D, lod, topF, { ...col, layer: LAYER.rib }, eas * 0.72, 0.017 * k);
  if (T.neck === 'roll') g.grid((u, v, p) => { const a = u * TAU, f = lerp(0.93, 1.035, Math.sin(v * PI * 0.62)), o1 = 0.012 * k + 0.011 * k * Math.sin(v * PI); S(a, f, o1, p); if (v > 0.62) p.y -= (v - 0.62) * 0.05 * k; }, seg(26, lod, 8), seg(8, lod, 4), { ...col, layer: LAYER.rib, us: 9, kind: KIND.knit }, { wrap: true, out: (u, v, p, q) => q.set(p.x, 0, p.z) });
  if (T.neck === 'collar') collar(g, D, lod, col, { f: 0.945, up: 0.026 * k, down: 0.036 * k, gap: 0.16, tip: 0.026 * k, r: eas * 0.75 });
  if (T.neck === 'pj') collar(g, D, lod, { ...col, c: tc }, { f: 0.925, up: 0.012 * k, down: 0.04 * k, gap: 0.32, tip: 0.03 * k, r: eas * 0.9, pipe: c2 });
  if (T.neck === 'peter') collar(g, D, lod, { ...col, c: mixc(tc, '#ffffff', 0.55) }, { f: 0.94, up: 0.008 * k, down: 0.044 * k, gap: 0.1, tip: 0.006 * k, r: eas * 0.9, round: 1 });
  if (T.neck === 'stand') collar(g, D, lod, { ...col, c: mulc(tc, 0.9), layer: LAYER.leather }, { f: 0.935, up: 0.04 * k, down: 0.036 * k, gap: 0.42, tip: 0.016 * k, r: eas * 0.8 });
  if (T.neck === 'lapel') lapels(g, D, lod, { ...col, c: mulc(tc, 0.9) }, { gap, vF, topF, off, eas });
  if (T.neck === 'hood') hood(g, D, lod, { ...col, c: tc, us: 5, vs: 3 }, eas, c2);

  g.tag = 5; if (mayor) mayorFront(g, D, lod, o, T, { off, gap, vF, eas, tw, tc, gold, front: (a, f, d, p) => S(a, f, off(a, f) + d, p) });

  // ---- front details ----------------------------------------------------
  const front = (a, f, d, p) => S(a, f, off(a, f) + d, p);
  if (lod < 2) {
    const strip = (a0, a1, f0, f1, th, st, nv2 = 12) => g.patch((u, v, d, p) => front(lerp(a0, a1, u), lerp(f0, f1, v), d, p), 3, seg(nv2, lod, 4), th, { w: tw, rough: 0.85, ...st }, { out: new V(0, 0, 1), sink: -0.002 });
    const fTop = vF < 1 ? vF : topF - 0.005, fLow = Math.max(lowF + 0.015, T.belt || T.skirt ? 0.36 : -1);
    if (T.zip) { strip(-0.055, 0.055, fLow, fTop + 0.01, 0.0032 * k, { c: mulc(c, 0.8), layer: LAYER.fabric, us: 1, vs: 8 }); strip(-0.026, 0.026, fLow, fTop + 0.012, 0.0055 * k, { c: '#c9ccd2', layer: LAYER.zip, us: 1, vs: 7, kind: KIND.metal, rough: 0.4 });
      const p = front(0, fTop - 0.03, 0.007 * k, new V()); g.box(p, [0.007 * k, 0.02 * k, 0.004 * k], { c: '#d8dade', kind: KIND.metal, rough: 0.35, w: tw }); }
    if (T.buttons) {
      strip(-0.085, 0.085, fLow, fTop + 0.02, 0.0035 * k, { ...body, c: T.piping ? tc : mulc(tc, 1.03), us: hasPat ? 0.6 : 1 });
      const n = T.skirt ? 3 : 5, bcol = T.piping ? c2 : o.top === 'uniform' && !light ? '#e2c56a' : light ? c2 : mixc(tc, lum(tc) > 0.6 ? '#7d6a58' : '#ffffff', 0.65);
      for (let i = 0; i < n; i++) button(g, front, 0, lerp(fLow + 0.05, fTop - 0.02, i / (n - 1)), 0.0068 * k, bcol, tw, o.top === 'uniform' && !light ? KIND.metal : KIND.leather, 0.004 * k);
    }
    if (T.dbl) for (const a of [-0.2, 0.2]) for (const f of [0.42, 0.53, 0.64]) button(g, front, a, f, 0.0088 * k, mixc(c, '#20150e', 0.72), tw, KIND.leather, 0.001);
    const pocket = (a, f, wd, h, flap, st = {}) => { g.patch((u, v, d, p) => front(a + (u - 0.5) * wd * (1 - 0.06 * (1 - v)), f + (v - 0.5) * h, d, p), 6, 6, 0.0048 * k, { ...body, c: mulc(tc, 0.97), w: tw, ...st }, { out: (u, v, p, q) => q.set(p.x, 0, p.z), edge: 0.12 }); if (flap) g.patch((u, v, d, p) => front(a + (u - 0.5) * wd * 1.08, f + h * (0.5 - 0.3 * v * (1 - 0.35 * Math.abs(u * 2 - 1))) + 0.004, d, p), 6, 3, 0.0085 * k, { ...body, c: mulc(tc, 0.92), w: tw, ...st }, { out: (u, v, p, q) => q.set(p.x, 0, p.z), edge: 0.12 }); };
    if (T.chest) { pocket(0.52, 0.7, 0.42, 0.115, T.chest === 2); if (T.chest === 2) pocket(-0.52, 0.7, 0.42, 0.115, true); }
    if (T.pockets) for (const s of [1, -1]) { if (longCoat) pocket(s * 0.8, 0.26, 0.42, 0.045, false, { c: mulc(tc, 0.88) }); else g.patch((u, v, d, p) => front(s * lerp(0.52, 1.0, u), 0.24 + (v - 0.5) * 0.035 + u * 0.05, d, p), 6, 2, 0.006 * k, { ...base, c: mulc(c, 0.8), w: tw }, { out: (u, v, p, q) => q.set(p.x, 0, p.z) }); }
    if (T.kanga) g.patch((u, v, d, p) => { const x = u * 2 - 1, w2 = lerp(0.95, 0.52, smooth(0.35, 0.95, v)); front(x * w2, lerp(0.09, 0.33, v), d, p); }, 12, 8, 0.0075 * k, { ...base, c: mulc(tc, 0.95), w: tw }, { out: (u, v, p, q) => q.set(p.x, 0, p.z), edge: 0.1 });
    if (o.pattern === 'logo') { // printed emblem, front and back (reference hoodie)
      const lg = (a0, f, wd, h) => g.grid((u, v, p) => front(a0 + (u - 0.5) * wd, f + (v - 0.5) * h, 0.0045 * k, p), 8, 8, { c: tc, c2: lum(tc) < 0.55 ? '#eef0f3' : mulc(tc, 0.35), layer: LAYER.logo, us: 1, vs: -1, v0: 1, rough: 0.7, w: tw }, { out: (u, v, p, q) => q.set(p.x, 0, p.z) });
      if (T.zip || T.buttons) lg(0.5, 0.67, 0.42, 0.13); else lg(0, 0.6, 1.0, 0.27); lg(PI, 0.6, 1.15, 0.33);
    }
    if (T.straps && lod === 0) { for (const s of [1, -1]) g.patch((u, v, d, p) => { S(s * PI / 2 + (u - 0.5) * 0.42, lerp(0.85, 0.93, v), eas + 0.004 + d, p); }, 4, 5, 0.006 * k, { ...trim, w: tw }, { out: new V(s * 0.5, 1, 0) }); badge(g, front, 0.48, 0.79, k, tw); }
    if (T.belt || T.sash || T.belt2) {
      const bf = T.belt2 ? 0.1 : 0.335, bw = T.sash ? 0.05 : 0.038, bcx = T.belt2 ? '#2a2522' : T.sash ? (mayor ? mulc(gold, 0.72) : c2) : mayor ? '#0e0f14' : mulc(c, 0.75), lth = T.belt2 || (mayor && T.belt);
      g.grid((u, v, p) => S(u * TAU, bf + (v - 0.5) * bw * 1.2, eas + hemEase(bf) + 0.0025 * k + 0.0055 * k * Math.sin(v * PI), p), nu, 4, { c: bcx, layer: lth ? LAYER.leather : LAYER.fabric, us: 8, vs: 1, kind: lth || mayor ? KIND.leather : KIND.cloth, rough: mayor ? 0.22 : lth ? 0.45 : 0.85, w: tw }, { wrap: true, out: (u, v, p, q) => q.set(p.x, 0, p.z) });
      if (!T.sash) { const p = S(0, bf, eas + hemEase(bf) + 0.009 * k, new V()); buckle(g, p, k, tw); } else bow(g, S(mayor ? 0.12 : PI, bf, eas + (mayor ? 0.022 : 0.012) * k, new V()), k * 1.25, bcx, tw, mayor ? 1 : -1);
    }
    if (T.bow && F) bow(g, S(0, 0.925, eas + 0.016 * k, new V()), k * 0.8, c2, tw, 1);
  }
  if (T.bib) bib(g, D, lod, bc, eas, tw, S);

  g.tag = 0; // ---- sleeves ----------------------------------------------------------
  const slc = T.inner === 2 ? c2 : tc, sst = T.inner === 2 ? { ...base, c: c2, c2: undefined, layer: LAYER.fabric } : tst, se = T.inner === 2 ? eas * 0.55 : eas * 0.86;
  for (const s of ['L', 'R']) {
    const end = T.sl, y1 = -end * L, cuffed = T.cuff || T.rib || (T.puff && T.sl > 0.5), nvS = seg(T.sl > 0.6 ? 22 : 15, lod, 5), rows = elbowRows(D, 0, end);
    const puff = (t) => (T.puff ? T.puff * 0.014 * k * (T.sl > 0.5 ? gauss(t - 0.72, 0.16) * 1.2 + 0.6 * gauss(t - 0.1, 0.12) : Math.sin(PI * sat(t / end) * 0.9) * 1.3) : 0);
    const r = (t, a, v) => {
      const R0 = D.armR(0) + se, cap = t < 0 ? Math.sqrt(sat(1 - Math.pow((-t * L) / (R0 * 1.02), 2))) : 1;
      let R = (D.armR(Math.max(0, t)) + se + puff(Math.max(0, t))) * Math.max(0.05, cap) + 0.0036 * k * fold(a, t * 1.2, 3) * smooth(0.12, 0.3, t) * (0.5 + gauss(t - 0.52, 0.1) + 0.6 * smooth(0.75, 0.95, t));
      if (T.pad) R += 0.011 * T.pad * k * smooth(0.3, 0, t) * cap;
      if (!cuffed) R += 0.007 * k * smooth(end - 0.2, end, t) * (T.sl < 0.6 ? 1 : 0.5); else R += 0.008 * k * gauss(t - end + 0.13, 0.06) - 0.004 * k * smooth(end - 0.05, end, t);
      return v > 0.999 ? R - 0.009 * k : R;
    };
    const rowY = (v) => (v > 0.999 ? y1 + 0.004 : (() => { const w0 = Math.min(1, v / (1 - 1 / nvS)), R0 = D.armR(0) + se, c = 0.22; return w0 < c ? R0 * Math.cos((w0 / c) * PI / 2) : lerp(0, y1, rows((w0 - c) / (1 - c))); })());
    armLoft(g, D, s, 0, 0, r, seg(17, lod, 6), nvS, { ...sst, us: hasPat && T.inner !== 2 ? Math.max(1, Math.round(body.us * 0.4)) : 4, vs: hasPat && T.inner !== 2 ? body.vs * 0.75 : 5, shade: (u, v) => 1 - 0.2 * gauss(v - 1, 0.03) - 0.1 * smooth(0.3, 0.05, v) }, { rowY, capA: true, out: (u, v, p, q) => { const sg = s === 'L' ? 1 : -1, t = lerp(0, y1, v), cx = sg * D.shX + -t * Math.sin(0.55) * sg, cy = D.shY + t * Math.cos(0.55); q.set(p.x - cx, p.y - cy, p.z); } });
    if (cuffed && lod < 2) armLoft(g, D, s, y1 + (T.rib ? 0.032 : 0.034) * k, y1 - 0.004, (t, a, v) => D.armR(t) + se * 0.55 + 0.0052 * k * Math.sin(PI * Math.pow(v, 0.6) * 0.92), seg(17, lod, 6), 4, { ...trim, c: T.rib ? mulc(slc, 0.88) : mulc(slc, 1.02), layer: T.rib ? LAYER.rib : LAYER.fabric, us: T.rib ? 4 : 3, vs: 1 });
    if (mayor) mayorSleeve(g, D, lod, s, o, T, { gold });
    cover.arm = Math.max(0, end - 0.08);
  }
  if (o.gloves) for (const s of ['L', 'R']) { if (mayor) { hand(g, D, s, lod, { c: '#1d130e', layer: LAYER.leather, us: 2, vs: 2, rough: 0.38, kind: KIND.leather }, 1.04); continue; } const gc = o.glovesColor || (['farm', 'work'].includes(D.look.job) ? '#c79a5b' : mixc(o.scarf && o.scarf !== 'none' ? o.scarf : c, '#30343c', 0.45)); hand(g, D, s, lod, { c: gc, layer: LAYER.knit, us: 2, vs: 2, rough: 0.92, kind: KIND.knit }, 1.14); armLoft(g, D, s, -L * 0.93, -L * 1.03, (t, a, v) => D.armR(1) + (0.008 + 0.004 * Math.sin(v * PI)) * k, seg(12, lod, 6), 3, { c: mulc(gc, 0.85), layer: LAYER.rib, us: 4, rough: 0.92 }); }

  if (o.apron && o.apron !== 'none') apron(g, D, lod, rgb(o.apron), tw, front, k, T.skirt || bottom === 'skirt');
  shoes(g, D, lod, o, cover, bottom);
  g.tag = 1; buildSkin(g, D, lod, cover); g.tag = 0;
}

/* ---------------------------------------------------------------- parts */
function neckBand(g, D, lod, f, st, r, h) {
  g.grid((u, v, p) => { const a = v * TAU, d = 1; D.torso(u * TAU, f, r + Math.cos(a) * 0.0048 * D.kg * d, p); p.y += Math.sin(a) * h * 0.5; }, seg(28, lod, 9), lod ? 4 : 7, { ...st, us: 1, vs: 1 }, { wrap: true, out: (u, v, p, q) => q.set(p.x * (Math.cos(v * TAU) + 0.01), Math.sin(v * TAU) * 0.05, p.z * (Math.cos(v * TAU) + 0.01)) });
}

/** Folded collar: stands up by `up`, then falls outside by `down`; points at the front. */
function collar(g, D, lod, st, o) {
  const k = D.kg, n = seg(30, lod, 10), nv = lod ? 4 : 8, p2 = new V();
  const at = (u, v, p) => {
    const a = o.gap + u * (TAU - 2 * o.gap), e = Math.min(u, 1 - u) * 2, fr = smooth(0.3, 0.02, e), rf = o.round ? Math.sqrt(sat(Math.min(1, e * 9))) : 1;
    const up = o.up * (1 - 0.35 * fr), dn = (o.down + o.tip * fr) * lerp(0.35, 1, rf);
    if (v < 0.4) { const t = v / 0.4; D.torso(a, o.f, o.r + 0.001, p); D.torso(a, 1.02, 0.009 * k, p2); p.lerp(p2, 0.55 * t); p.y = D.torsoY(o.f) + up * t; }
    else { const t = (v - 0.4) / 0.6; D.torso(a, lerp(1.0, o.f - 0.02, t), o.r, p); const y = D.torsoY(o.f) + up - (up + dn) * t; const fy = Math.min(1, D.torsoF(y)); D.torso(a + (u < 0.5 ? -1 : 1) * 0.12 * fr * t * (o.round ? 0.2 : 0.4), fy, o.r * 1.02 + 0.0075 * k + 0.004 * k * Math.sin(t * PI), p); p.y = y; }
  };
  g.grid(at, n, nv, { ...st, shade: (u, v) => (v < 0.35 ? 0.8 : 1) }, { out: (u, v, p, q) => q.set(p.x, v > 0.3 && v < 0.5 ? 0.1 : 0, p.z).multiplyScalar(v < 0.3 ? 0.01 : 1) });
  if (o.pipe && lod === 0) g.tube(Array.from({ length: 25 }, (_, i) => { const p = new V(); at(i / 24, 1, p); return p.add(new V(p.x, 0, p.z).normalize().multiplyScalar(0.002)); }), 0.0026 * k, 5, 40, { ...st, c: o.pipe });
}

function lapels(g, D, lod, st, { gap, vF, topF, off, eas }) {
  const k = D.kg;
  for (const s of [1, -1]) g.patch((u, v, d, p) => { // v along the opening from the button to the shoulder
    const f = lerp(vF - 0.01, topF - 0.01, v), wd = 0.5 * Math.sin(PI * Math.pow(v, 0.8) * 0.86) + 0.1 - (v > 0.7 && v < 0.78 ? 0.1 * u : 0), a = s * (gap(f) - 0.06 + u * wd); D.torso(a, f + 0.01 * u, off(a, f) + 0.004 * k + d + 0.004 * k * u, p);
  }, 5, seg(12, lod, 5), 0.006 * k, { ...st, us: 2, vs: 3 }, { out: (u, v, p, q) => q.set(p.x * 0.6, 0, 1), edge: 0.1 });
  collar(g, D, lod, st, { f: topF - 0.01, up: 0.03 * k, down: 0.04 * k, gap: 0.62, tip: 0.012 * k, r: eas * 0.95 });
}

function hood(g, D, lod, st, eas, c2) {
  const k = D.kg, y0 = D.torsoY(0.95), n = seg(26, lod, 9);
  // rolled hood lying on the shoulders: thick at the back, thin at the front
  const pts = [], rad = []; for (let i = 0; i <= 14; i++) { const a = lerp(0.2, TAU - 0.2, i / 14), b = 0.5 - 0.5 * Math.cos(a), p = new V(); D.torso(a, 0.955, eas + (0.007 + 0.027 * b * b) * k, p); p.y = y0 + (0.0 - 0.012 * b * b + 0.012 * Math.sin(a) * Math.sin(a)) * k; pts.push(p); rad.push((0.014 + 0.03 * Math.pow(b, 1.6)) * k); }
  const R = (t) => { const x = t * 14, i = Math.min(13, x | 0); return lerp(rad[i], rad[i + 1], x - i); };
  g.sweep(pts, new V(0, 1, 0), (u, t) => { const a = u * TAU, r = R(t) * (1 + 0.05 * Math.sin(a * 3 + t * 9)); return [Math.cos(a) * r * 0.86, Math.sin(a) * r * 0.95]; }, seg(12, lod, 6), n, { ...st, us: 2, vs: 5 }, { capA: true, capB: true });
  // bag of the hood: soft pointed flap on the back
  g.grid((u, v, p) => { const x = u * 2 - 1, wd = lerp(0.95, 0.12, Math.pow(v, 1.5)); const a = PI + x * wd, f = lerp(0.95, 0.64, v), puff = 0.034 * k * Math.sqrt(sat(1 - x * x)) * Math.sqrt(sat(1 - Math.pow(v, 3))) * (0.75 + 0.35 * Math.sin(v * 2.6)); D.torso(a, f, eas + puff - 0.004 * k * smooth(0.8, 1, Math.max(Math.abs(x), v)), p); }, seg(16, lod, 6), seg(10, lod, 4), st, { out: new V(0, 0.1, -1) });
  if (lod === 0) for (const s of [1, -1]) { const P = [0.945, 0.86, 0.78, 0.71].map((f, i) => D.torso(s * (0.3 - i * 0.012), f, eas + 0.0095 * k, new V())); g.tube(P, 0.0036 * k, 6, 9, { c: lum(st.c) < 0.5 ? '#e8e8ea' : c2, rough: 0.85, w: st.w }); g.tube([P[3], P[3].clone().add(new V(0, -0.016 * k, 0.0005))], 0.0044 * k, 6, 1, { c: '#c9ccd2', kind: KIND.metal, rough: 0.4, w: st.w }, { capB: true }); }
}

function button(g, surf, a, f, r, c, w, kind, lift = 0.004) {
  const p = surf(a, f, lift, new V()), q = surf(a, f, lift + 0.01, new V()).sub(p).normalize(), e1 = new V(0, 1, 0).cross(q).normalize(), e2 = q.clone().cross(e1);
  g.grid((u, v, o) => { const t = u * TAU, rr = v < 0.5 ? v * 2 * r * 0.82 : r * (v < 0.8 ? 1 : 1.02), z = v < 0.4 ? 0.36 * r : v < 0.7 ? 0.5 * r : -0.3 * r; o.copy(p).addScaledVector(e1, Math.cos(t) * rr).addScaledVector(e2, Math.sin(t) * rr).addScaledVector(q, z); }, 9, 3, { c, kind, rough: 0.38, w, shade: (u, v) => (v < 0.3 ? 0.88 : 1) }, { wrap: true, out: q });
}
function buckle(g, p, k, w) { const s = 0.017 * k; const P = [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([x, y]) => p.clone().add(new V(x * s, y * s * 0.8, 0))); for (let i = 0; i < 4; i++) g.tube([P[i], P[i + 1]], 0.0032 * k, 5, 1, { c: '#d9b45c', kind: KIND.metal, rough: 0.35, w }); }
function badge(g, front, a, f, k, w) { const p = front(a, f, 0.006 * k, new V()); const st = { c: '#f0cf62', kind: KIND.metal, rough: 0.3, w }; g.grid((u, v, o) => { const t = u * TAU, r = v * 0.017 * k * (1 + 0.24 * Math.cos(t * 5)); o.set(p.x + Math.sin(t) * r, p.y + Math.cos(t) * r, p.z + (1 - v) * 0.004 * k - v * 0.002); }, 20, 2, st, { wrap: true, out: new V(0, 0, 1) }); }
function bow(g, p, k, c, w, dir) {
  const st = { c, layer: LAYER.fabric, us: 1, vs: 1, rough: 0.85, w };
  for (const s of [1, -1]) {
    g.ellipsoid(p.clone().add(new V(s * 0.02 * k, 0.002 * k, 0)), [0.02 * k, 0.0125 * k, 0.007 * k], 10, 6, { ...st, shade: (u, v, q) => 0.8 + 0.25 * sat(Math.abs(q.x - p.x) / (0.03 * k)) }, { q: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, s * 0.25)) });
    g.sweep([p, p.clone().add(new V(s * 0.012 * k, -0.024 * k, dir * 0.002)), p.clone().add(new V(s * 0.022 * k, -0.05 * k, dir * 0.001))], new V(0, 0, 1), (u, t) => [Math.cos(u * TAU) * (0.004 + t * 0.006) * k, Math.sin(u * TAU) * 0.0022 * k], 6, 4, st, { capB: true });
  }
  g.ellipsoid(p, [0.0075 * k, 0.0085 * k, 0.0085 * k], 8, 6, { ...st, shade: 0.9 });
}

function bib(g, D, lod, bc, eas, tw, S) {
  const k = D.kg, st = { c: bc, c2: mixc(bc, '#e9c987', 0.8), layer: LAYER.denim, us: 5, vs: 5, rough: 0.88, w: tw }, o = eas + 0.007 * k;
  g.patch((u, v, d, p) => { const x = u * 2 - 1; S(x * lerp(1.0, 0.72, smooth(0.1, 1, v)), lerp(0.2, 0.76, v), o + d, p); }, seg(14, lod, 6), seg(10, lod, 5), 0.006 * k, st, { out: (u, v, p, q) => q.set(p.x, 0, p.z), edge: 0.08 });
  g.patch((u, v, d, p) => { const x = u * 2 - 1; S(PI + x * lerp(1.1, 0.35, smooth(0, 1, v)), lerp(0.2, 0.68, v), o + d, p); }, seg(12, lod, 6), seg(8, lod, 4), 0.005 * k, st, { out: (u, v, p, q) => q.set(p.x, 0, p.z), edge: 0.08 });
  for (const s of [1, -1]) { // straps over the shoulders
    const P = [[0.56, 0.73], [0.66, 0.85], [0.95, 0.925], [1.57, 0.945], [2.2, 0.925], [2.62, 0.82], [2.95, 0.66]].map(([a, f]) => S(s * a, f, o + 0.005 * k, new V())), c0 = new V(0, D.torsoY(0.6), 0), U = P.map((p) => p.clone().sub(c0).normalize());
    g.sweep(P, U, (u, t) => { const a = u * TAU; return [Math.sign(Math.cos(a)) * Math.pow(Math.abs(Math.cos(a)), 0.5) * 0.0145 * k, Math.sin(a) * 0.0038 * k]; }, seg(8, lod, 4), seg(18, lod, 7), { ...st, us: 1 }, { capA: true, capB: true });
    if (lod < 2) button(g, (a, f, d, p) => S(a, f, o + d, p), s * 0.57, 0.735, 0.0095 * k, '#d9b45c', tw, KIND.metal, 0.009 * k);
  }
  if (lod < 2) {
    g.patch((u, v, d, p) => S((u - 0.5) * 0.72, lerp(0.45, 0.65, v), o + 0.004 * k + d, p), 6, 6, 0.006 * k, { ...st, c: mulc(bc, 0.93) }, { out: new V(0, 0, 1), edge: 0.1 });
    for (const [a0, f0, a1, f1] of [[-0.33, 0.63, 0.33, 0.63], [0, 0.62, 0, 0.47]]) stitch(g, (t, p) => S(lerp(a0, a1, t), lerp(f0, f1, t), o + 0.0115 * k, p), k, st.c2, tw);
  }
}
function stitch(g, path, k, c, w, n = 7) { const P = Array.from({ length: n }, (_, i) => path(i / (n - 1), new V())); const up = new V(P[0].x * 0.5, 0, P[0].z || 1).normalize(); g.sweep(P, up, (u) => [Math.cos(u * TAU) * 0.0015 * k, Math.sin(u * TAU) * 0.0008 * k], 4, n * 2, { c, rough: 0.8, w }); }

function apron(g, D, lod, c, tw, front, k, over) {
  const st = { c, layer: LAYER.fabric, us: 5, vs: 6, rough: 0.9 }, up = 0.0085 * k;
  g.patch((u, v, d, p) => { const x = u * 2 - 1; front(x * lerp(0.95, 0.55, smooth(0.25, 1, v)), lerp(0.3, 0.78, v), up + d, p); }, seg(12, lod, 5), seg(8, lod, 4), 0.0035 * k, { ...st, w: tw }, { out: (u, v, p, q) => q.set(p.x, 0, p.z), edge: 0.05 });
  skirt(g, D, lod, { f0: 0.33, f1: over ? -0.44 : -0.42, ease: D.shell(0, 0.2) + up + 0.004 * k + (over ? 0.007 * k : 0), flare: (over ? 0.088 : 0.035) * k, pleats: 0, open: 0, st, part: 1.05, wave: 5 });
  g.grid((u, v, p) => front(u * TAU, 0.325 + (v - 0.5) * 0.045, up + 0.006 * k * Math.sin(v * PI), p), seg(30, lod, 9), 3, { ...st, c: mulc(c, 0.9), w: tw }, { wrap: true, out: (u, v, p, q) => q.set(p.x, 0, p.z) });
  if (lod < 2) { bow(g, front(PI, 0.325, up + 0.01 * k, new V()), k * 1.3, mulc(c, 0.92), tw, -1);
    for (const s of [1, -1]) { const P = [[0.42, 0.77], [0.6, 0.88], [1.1, 0.945], [PI, 0.96]].map(([a, f]) => front(s * a, f, up, new V())); g.sweep(P, P.map((p) => new V(p.x, 0.12, p.z).normalize()), (u) => [Math.cos(u * TAU) * 0.0075 * k, Math.sin(u * TAU) * 0.0025 * k], 6, 12, { ...st, c: mulc(c, 0.92), w: tw }); }
    g.patch((u, v, d, p) => { front((u - 0.5) * 0.95, lerp(0.09, 0.235, v), up + 0.004 * k + d, p); }, 8, 5, 0.005 * k, { ...st, c: mulc(c, 0.95), w: tw }, { out: new V(0, 0, 1), edge: 0.1 }); }
}

/** Skirt / coat tail / apron front: hangs from the waist, follows the thighs and the skirt spring bone. */
export function skirt(g, D, lod, { f0, f1, ease, flare, pleats = 0, open = 0, st, part = 0, wave = 7, hemC }) {
  const k = D.kg, nu = pleats ? (lod === 0 ? pleats * 6 : lod === 1 ? pleats * 3 : 14) : seg(40, lod, 12), nv = seg(12, lod, 4), hipW = 0.148 * k;
  const w = (u, v, p) => { const d = smooth(0.02, -0.3, D.torsoF(p.y)), x = p.x / (0.07 * k), l = smooth(-1, 1, x), t = 0.86 * d, sk = 0.3 * d, lo = smooth(-0.35, -0.9, D.torsoF(p.y)) * 0; return [B.hips, (1 - t) * (1 - sk), B.thighL, t * l, B.thighR, t * (1 - l), B.skirt, (1 - t) * sk + lo]; };
  if (!part) D.skirtOff = (f) => ease + flare * Math.pow(sat((f0 - Math.max(f, f1)) / (f0 - f1)), 1.15) + 0.006 * k;
  g.grid((u, v, p) => {
    const inner = v > 0.999, vv = inner ? 1 : Math.min(1, v * (1 + 1 / nv)), f = lerp(f0, f1, vv), a = part ? lerp(-part, part, u) : open * vv + u * (TAU - 2 * open * vv);
    const saw = pleats ? (() => { const t = (((a / TAU) * pleats) % 1 + 1) % 1; return t < 0.72 ? t / 0.72 : (1 - t) / 0.28; })() - 0.5 : 0, wv = pleats ? 0 : Math.sin(a * wave + 0.6) * 0.5;
    const fl = flare * Math.pow(vv, 1.15), fc = Math.max(0.02, f); D.torso(a, fc, ease + fl + (saw * 0.013 + wv * 0.011) * k * smooth(0.05, 0.8, vv) - (inner ? 0.009 * k : 0), p); p.y = D.torsoY(f) + (inner ? 0.004 : 0);
    if (f < 0.02) { const s = 1 + 0.1 * smooth(0.02, -0.5, f); p.z *= s; }
  }, nu, nv, { ...st, c: hemC ? (u, v) => (v > 0.86 ? hemC : rgb(st.c)) : st.c, w, shade: (u, v) => { if (!pleats) return 1 - 0.12 * smooth(0.95, 1, v); const t = ((u * pleats) % 1 + 1) % 1; return 1 - 0.2 * smooth(0.6, 0.98, t) * smooth(0.05, 0.6, v); } }, { wrap: !part && !open, out: (u, v, p, q) => q.set(p.x, 0, p.z) });
}

function lowerBody(g, D, lod, type, c, layer, o, T) {
  const k = D.kg, tw = torsoW(D), jeans = type === 'jeans', tight = type === 'leggings';
  if (jeans) layer = LAYER.denim;
  const st = { c, c2: mulc(c, 1.3), layer, us: 6, vs: 7, rough: 0.9 }, e = (tight ? 0.004 : 0.0095) * k;
  if (type === 'none' || type === 'skirt') {
    if (type === 'skirt') { skirt(g, D, lod, { f0: 0.26, f1: -0.5, ease: 0.008 * k, flare: 0.07 * k, pleats: 12, st: { ...st, layer: LAYER.fabric } }); if (T.len > 0.15) g.grid((u, v, p) => D.torso(u * TAU, lerp(0.2, 0.27, v), (0.011 + 0.004 * Math.sin(v * PI)) * k, p), seg(28, lod, 9), 3, { ...st, c: mulc(c, 0.85), w: tw }, { wrap: true }); }
    // tights / underwear so that nothing is ever bare under the skirt
    const tg = mixc(c, '#2c2f3a', 0.6); g.grid((u, v, p) => D.torso(u * TAU, lerp(-0.2, 0.3, v), 0.003 * k, p), seg(22, lod, 8), seg(8, lod, 4), { c: tg, rough: 0.9, w: tw }, { wrap: true });
    const warm = ['boots'].includes(o.shoes) || ['coat', 'sweater', 'jacket'].includes(o.top);
    for (const s of ['L', 'R']) legLoft(g, D, s, D.hipY + 0.03 * k, warm ? D.ank * 0.85 : lerp(D.hipY, D.ank, 0.3), (t) => D.legR(t) + 0.002 * k, seg(16, lod, 6), seg(12, lod, 4), { c: warm ? tg : tg, rough: 0.85, layer: LAYER.fabric, us: 4, vs: 5 });
    return warm ? 1 : 0.22;
  }
  // pelvis
  g.grid((u, v, p) => { const a = u * TAU, f = lerp(-0.2, 0.3, v); D.torso(a, f, lerp(e, 0.0005 * k, smooth(T.len + 0.03, T.len + 0.12, f)) + 0.0015 * k * fold(a, f, 5) * smooth(T.len + 0.1, T.len, f), p); }, seg(30, lod, 9), seg(11, lod, 5), { ...st, w: tw, shade: (u, v) => 1 - 0.25 * smooth(0.25, 0, v) }, { wrap: true });
  const end = type === 'shorts' ? 0.44 : 0.985, L = D.hipY - D.ank, y1 = D.hipY - L * end, nv = seg(22, lod, 6), top = D.hipY + 0.035 * k;
  for (const s of ['L', 'R']) {
    const cut = (t, a, v) => {
      const cap = smooth(-0.12, 0.06, t); let ex = tight ? e : lerp(e * 1.15, type === 'shorts' ? 0.024 * k : 0.0165 * k, smooth(0.15, end, t));
      if (o.mTr) ex *= 0.5; let R = D.legR(Math.max(0, t)) * lerp(0.78, 1, cap) + ex;
      if (!tight) R += (o.mTr ? 0.35 : 1) * k * 0.0036 * fold(a, t * 1.1, s === 'L' ? 2 : 4) * (0.25 + gauss(t - 0.5, 0.09) + (type === 'shorts' ? 0 : 1.15 * smooth(0.72, 0.95, t)));
      if (o.mTr) R += 0.0085 * k * Math.pow(Math.abs(Math.cos(a)), 16) * smooth(0.05, 0.3, t);
      return v > 0.999 ? R - 0.008 * k : R;
    };
    legLoft(g, D, s, 0, 0, cut, seg(19, lod, 7), nv, { ...st, shade: (u, v) => 1 - 0.18 * smooth(0.94, 1, v) - 0.12 * smooth(0.25, 0, v) }, { rowY: (v) => (v > 0.999 ? y1 + 0.004 : lerp(top, y1, Math.min(1, v / (1 - 1 / nv)))) });
    if (o.mTr) stripe(g, D, lod, s, cut, y1);
    if (jeans && lod < 2) { // turn-ups
      legLoft(g, D, s, y1 + 0.03 * k, y1 - 0.003 * k, (t, a, v) => D.legR(t) + (0.0165 + 0.0065 * Math.sin(PI * (0.15 + 0.8 * v))) * k, seg(19, lod, 7), 4, { ...st, c: mixc(c, '#dfe8f0', 0.38) });
    }
  }
  if (T.bib) return end - 0.08;
  // belt and pockets show when the top is short
  if (lod < 2 && !tight) {
    if (T.len > 0.15) g.grid((u, v, p) => D.torso(u * TAU, lerp(0.2, 0.275, v), e + 0.004 * k * Math.sin(v * PI), p), seg(30, lod, 9), 3, { c: jeans || type === 'trousers' ? '#4a3326' : mulc(c, 0.8), layer: LAYER.leather, us: 8, kind: KIND.leather, rough: 0.5, w: tw }, { wrap: true });
    for (const s of [1, -1]) g.patch((u, v, d, p) => D.torso(PI + s * (0.55 + (u - 0.5) * 0.62), lerp(-0.045, 0.1, v), e + d, p), 5, 5, 0.0055 * k, { ...st, c: mulc(c, 0.94), w: tw }, { out: new V(0, 0, -1), edge: 0.1 });
  }
  return end - 0.08;
}

function shoes(g, D, lod, o, cover, bottom) {
  const k = D.s * (D.age === 'child' ? 1.2 : 1), type = o.shoes || 'sneakers', c = rgb(o.shoesColor || '#5c3d28'), L = D.foot, wd = 0.052 * k * (D.f ? 0.93 : 1);
  if (type === 'none') { cover.bareFoot = true; return; }
  const boot = type === 'boots', snk = type === 'sneakers', san = type === 'sandals', slp = type === 'slippers', soleH = (snk ? 0.024 : boot ? 0.022 : san ? 0.016 : slp ? 0.015 : 0.014) * k;
  const solec = snk ? (lum(c) > 0.82 ? '#d9dbe0' : '#f6f6f3') : slp ? mixc(c, '#ffffff', 0.5) : san ? '#7a5638' : mulc(c, 0.45);
  const outline = (v) => { const w = wd * lerp(0.8, 1, smooth(0.1, 0.62, v)) * (v < 0.13 ? Math.sqrt(sat(1 - Math.pow((0.13 - v) / 0.13, 2))) : 1) * (v > 0.72 ? Math.sqrt(sat(1 - Math.pow((v - 0.72) / 0.28, 2) * 0.98)) : 1); return Math.max(0.0015 * k, w); };
  const z = (v) => -0.31 * L + L * v, warp = (v) => (1 - Math.cos(v * PI)) / 2 * 0.72 + v * 0.28;
  for (const s of ['L', 'R']) {
    const sg = s === 'L' ? 1 : -1, x0 = sg * D.hipX, fb = B['foot' + s], tb = B['toe' + s], bend = (v) => sg * 0.007 * k * (Math.sin(v * PI) * -0.6 + v * 0.5);
    const w = (u, v, p) => { const q = smooth(0.09 * k, 0.13 * k, p.z - 0.0) * (1 - smooth(0.05 * k, 0.09 * k, p.y) * 0.5); return [fb, 1 - q, tb, q]; };
    // sole: outline slab with rounded edge and toe spring
    const spring = (v) => 0.011 * k * smooth(0.72, 1, v);
    g.grid((u, v, p) => { const a = u * TAU, sv = v, q = warp(0.5 - 0.5 * Math.cos(a)), side = Math.sin(a) >= 0 ? 1 : -1, ex = [0.0, 0.0035, 0.0055, 0.0045, 0.0][Math.round(sv * 4)] * k * (san || slp ? 0.7 : 1), yy = [0, 0.001, 0.4, 0.92, 1][Math.round(sv * 4)] * soleH, sh = Math.round(sv * 4) === 0 || Math.round(sv * 4) === 4 ? 0.86 : 1; p.set(x0 + bend(q) + side * (outline(q) * sh + ex), yy + spring(q) + (boot || type === 'shoes' ? (q < 0.36 ? 0 : 0.002 * k) : 0), z(q) + (q < 0.02 ? -ex : q > 0.98 ? ex : 0)); }, lod === 0 ? 30 : lod === 1 ? 16 : 8, lod === 2 ? 2 : 4, { c: solec, rough: 0.75, kind: KIND.leather, w, c2: mulc(c, 1), shade: (u, v) => (v < 0.2 ? 0.7 : 1) }, { wrap: true, vk: lod === 2 ? (v) => (v < 0.3 ? 0.25 : v < 0.8 ? 0.5 : 1) : undefined, capB: true, out: (u, v, p, q) => q.set(p.x - x0, 0, p.z - 0.2 * L) });
    if (san || slp) cover.bareFoot = !slp;
    if (san) {
      for (const [v0, h] of [[0.62, 0.032], [0.3, 0.062]]) strap(v0, h, 0.017 * k);
      continue;
    }
    // upper: arched sections heel→toe
    const topY = (v) => soleH + (snk || boot ? lerp(0.078, 0.047, smooth(0.28, 0.72, v)) : slp ? lerp(0.05, 0.046, v) : lerp(0.066, 0.04, smooth(0.25, 0.66, v))) * k * (v > 0.72 ? Math.pow(sat(1 - Math.pow((v - 0.72) / 0.285, 2.4)), 0.5) : 1) * (v < 0.06 ? smooth(-0.06, 0.06, v) : 1);
    const v0 = slp ? 0.42 : 0, capc = snk ? mixc(c, '#ffffff', lum(c) > 0.6 ? 0.0 : 0.82) : c;
    g.grid((u, v, p) => { const q = lerp(v0, 0.995, warp(v)), a = (u - 0.5) * PI, sn = Math.sin(a), cs = Math.cos(a), h = topY(q) - soleH * 0.6; p.set(x0 + bend(q) + Math.sign(sn) * Math.pow(Math.abs(sn), 0.78) * outline(q) * 1.0, soleH * 0.6 + spring(q) + Math.pow(cs, 0.72) * h, z(q)); }, seg(16, lod, 6), seg(16, lod, 6), { c: (u, v) => { const q = lerp(v0, 1, warp(v)); return snk && (q > 0.83 || q < 0.12) ? capc : c; }, layer: slp ? LAYER.fluff : LAYER.leather, us: 2, vs: 3, rough: snk ? 0.7 : slp ? 0.95 : o.mSh ? 0.14 : 0.42, kind: slp ? KIND.cloth : KIND.leather, w, shade: (u, v) => 1 - 0.2 * smooth(0.28, 0.5, Math.abs(u - 0.5)) }, { out: (u, v, p, q) => q.set(p.x - x0, p.y - soleH, (p.z - 0.2 * L) * 0.4) });
    // ankle collar / shaft
    const longLeg = bottom === 'jeans' || bottom === 'trousers', shaft = boot ? (longLeg ? 0.03 : 0.105) * k : (snk ? 0.02 : 0.006) * k, ya = soleH + 0.05 * k;
    if (!slp) legLoft(g, D, s, ya + shaft, ya - 0.022 * k, (t, a, v) => D.legR(t) + (boot ? 0.0125 : 0.0085) * k * (0.75 + 0.25 * Math.sin(PI * Math.min(1, v * 1.6))) + (Math.cos(a) > 0 ? 0.005 * k * v : 0.002 * k) + (boot && v < 0.16 ? 0.004 * k : 0), seg(16, lod, 6), boot ? seg(7, lod, 3) : 3, { c: boot ? (u, v) => (v < 0.2 ? mixc(c, '#f2e6d2', 0.55) : c) : mulc(c, 0.88), layer: LAYER.leather, us: 3, vs: 2, rough: boot ? 0.5 : 0.8, kind: KIND.leather });
    if ((snk || type === 'shoes') && bottom === 'shorts' || (snk && cover.leg < 0.3)) legLoft(g, D, s, D.ank + 0.055 * k, D.ank * 0.7, (t, a, v) => D.legR(t) * 0.98 + (0.003 + (v < 0.3 ? 0.002 : 0)) * k, seg(14, lod, 6), 4, { c: '#f3f1ea', layer: LAYER.rib, us: 3, rough: 0.92 });
    if (o.mSh && lod < 2) { strap(0.71, 0, 0.0036 * k, mulc(c, 0.4), 0.98); strap(0.735, 0, 0.0022 * k, mulc(c, 1.8), 0.98); if (lod === 0) for (let i = 0; i < 4; i++) strap(0.38 + i * 0.06, 0, 0.0034 * k, mulc(c, 0.4), 0.4); } // oxford: cap seam and laces
    else if (lod === 0 && (snk || boot || type === 'shoes')) for (let i = 0; i < (boot ? 3 : 4); i++) strap(0.36 + i * 0.075, 0, 0.0042 * k, snk ? '#ffffff' : mulc(c, 0.55), 0.45);
    function strap(v0, h, wid, sc = c, spanA = 1, kd = KIND.leather) { const n = 9, P = [], U = []; for (let i = 0; i < n; i++) { const a = (i / (n - 1) - 0.5) * PI * spanA, sn = Math.sin(a), cs = Math.cos(a), q = v0; const hh = h ? h * k : topYs(q) - soleH * 0.6; P.push(new V(x0 + bend(q) + Math.sign(sn) * Math.pow(Math.abs(sn), 0.78) * outline(q) * (h ? 0.97 : 1.02), soleH * 0.6 + spring(q) + Math.pow(cs, 0.72) * hh + (h ? 0.003 : 0.0025) * k, z(q))); U.push(new V(sn, cs, 0.25)); } g.sweep(P, U, (u) => [Math.sign(Math.cos(u * TAU)) * Math.sqrt(Math.abs(Math.cos(u * TAU))) * wid / 2, Math.sin(u * TAU) * 0.0032 * k], 6, 12, { c: sc, rough: 0.7, kind: KIND.leather, w }, { capA: true, capB: true }); }
    function topYs(v) { return topY(v); }
  }
}
