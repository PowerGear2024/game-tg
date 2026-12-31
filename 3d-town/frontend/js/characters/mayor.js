/** The governor's own wardrobe: tailored three-piece suit, fur-collared coat, silk robe, chain of office, watch. */
import * as THREE from 'three';
import { TAU, KIND, lerp, sat, smooth, gauss, rgb, mixc, mulc, lum } from './meshkit.js';
import { LAYER } from './material.js';
import { armMatrix, B } from './rig.js';
import { seg, torsoW, armW, legW, armLoft } from './body.js';

const V = THREE.Vector3, PI = Math.PI, _w = new V();
export const GOLD = '#d6ab5e'; // soft champagne gold, thin accents only
export const MAYOR_TOPS = {
  mayor_suit: { len: -0.12, sl: 0.93, off: 0.022, flare: 0.007, neck: 'peak', layer: 'fabric', open: 0.44, inner: 3, pad: 1.75, waist: 0.0145, rough: 0.62, gap: 0.6 },
  mayor_coat: { len: -0.56, sl: 0.95, off: 0.033, flare: 0.02, neck: 'fur', layer: 'fabric', open: 0.5, inner: 3, pad: 1.7, waist: 0.012, rough: 0.8, gap: 0.62 },
  mayor_robe: { len: -0.6, sl: 0.92, off: 0.024, flare: 0.02, neck: 'shawl', layer: 'print', open: 0.38, inner: 4, sash: 1, rough: 0.34, gap: 0.5 },
};
/** exclusive ids → the shapes the generic builders know, plus flags */
export function expand(o) {
  const r = { ...o };
  if (o.bottom === 'mayor_trousers') { r.bottom = 'trousers'; r.mTr = true; }
  if (o.shoes === 'mayor_shoes') { r.shoes = 'shoes'; r.mSh = true; }
  if (o.hat === 'mayor_fedora') { r.hat = 'fedora'; r.mHat = true; }
  if (o.glasses === 'mayor_shades') { r.glasses = 'sun'; r.mGl = true; }
  return r;
}
const metal = (w, c = GOLD, rough = 0.24) => ({ c, kind: KIND.metal, rough, w });

export function mayorFront(g, D, lod, o, T, { off, gap, vF, eas, tw, tc, gold, front }) {
  const k = D.kg, base = 0.011 * k, shirt = rgb('#f3f1ec'), silk = lum(gold) > 0.4 ? rgb('#7d5a26') : gold, M = metal(tw), side = (u, v, p, q) => q.set(p.x, 0, p.z);
  const satin = (c, r = 0.2) => ({ c, kind: KIND.leather, layer: LAYER.plain, rough: r, w: tw });
  /** torso point by x in metres instead of an angle */
  const hw = (f, r) => Math.abs(D.torso(PI / 2, f, r, _w).x), X = (x, f, r, p) => D.torso(Math.sign(x) * Math.asin(Math.min(1, Math.pow(Math.abs(x) / hw(f, r), 1.175))), f, r, p);
  const out = new V(0, 0.1, 1);
  if (T.inner === 3) {
    g.grid((u, v, p) => D.torso(lerp(-0.95, 0.95, u), lerp(0.5, 0.955, v), base * 0.55, p), seg(16, lod, 6), seg(9, lod, 4), { c: shirt, layer: LAYER.fabric, us: 4, vs: 4, rough: 0.6, w: tw }, { out });
    const wg = (f) => (f > 0.6 ? 0.42 * Math.pow((f - 0.6) / 0.35, 0.85) : 0); // waistcoat with a deep V
    for (const s of [1, -1]) g.patch((u, v, d, p) => { const f = lerp(0.36, 0.93, v); D.torso(s * lerp(wg(f) - (s > 0 ? 0.03 : 0), 1.0, u), f, base * 0.9 + d, p); }, seg(8, lod, 4), seg(14, lod, 6), 0.0045 * k, { c: mulc(tc, 0.86), layer: LAYER.fabric, us: 3, vs: 6, rough: 0.55, w: tw }, { out, edge: 0.06 });
    // shirt collar with sharp points
    g.grid((u, v, p) => {
      const a = 0.13 + u * (TAU - 0.26), e = Math.min(u, 1 - u) * 2, fr = smooth(0.34, 0.02, e), h = 0.034 * k * (1 - 0.2 * fr);
      if (v < 0.4) { D.torso(a, 0.965, 0.008 * k, p); p.y = D.torsoY(0.945) + h * (v / 0.4); }
      else { const t = (v - 0.4) / 0.6; D.torso(a + (u < 0.5 ? 1 : -1) * 0.2 * fr * t, 0.95 - 0.05 * t * fr, lerp(0.009, 0.016, t) * k, p); p.y = D.torsoY(0.945) + h - (h + (0.012 + 0.04 * fr) * k) * t; }
    }, seg(30, lod, 10), lod ? 4 : 8, { c: shirt, layer: LAYER.fabric, us: 8, rough: 0.55, w: tw }, { out: side });
    // tie: knot, blade, dimple, pin
    const tie = { ...satin(silk, 0.32), c2: mixc(silk, GOLD, 0.6), layer: LAYER.dots, us: 3, vs: 1.6 }, r0 = base * 1.25 + 0.004 * k, fK = 0.915;
    g.patch((u, v, d, p) => { const w = lerp(0.0125, 0.021, v) * k; X((u * 2 - 1) * w, lerp(fK - 0.05, fK + 0.035, v), r0 + 0.004 * k + d * (1 - 0.25 * gauss(u - 0.5, 0.12) * (1 - v)), p); }, seg(8, lod, 4), seg(6, lod, 3), 0.012 * k, tie, { out, edge: 0.3 });
    g.patch((u, v, d, p) => { const f = lerp(0.47, fK - 0.045, v), w = lerp(0.03, 0.0125, smooth(0, 1, v)) * k, x = u * 2 - 1; X(x * w, f, r0 + d * (1 - 0.5 * gauss(x, 0.25) * smooth(0.7, 1, v)), p); }, seg(8, lod, 4), seg(12, lod, 5), 0.0075 * k, { ...tie, vs: 9 }, { out, edge: 0.18 });
    if (lod < 2) { const p = X(0, 0.7, r0 + 0.01 * k, new V()); g.box(p, [0.036 * k, 0.0032 * k, 0.003 * k], M); }
  } else g.grid((u, v, p) => D.torso(lerp(-0.95, 0.95, u), lerp(0.34, 0.95, v), base * 0.6, p), seg(16, lod, 6), seg(9, lod, 4), { c: '#24262e', layer: LAYER.rib, us: 6, vs: 1, rough: 0.8, w: tw }, { out });

  const edge = (P, r, st = M) => { if (lod === 0) g.tube(P, r * k, 5, P.length * 2, st, { capA: true, capB: true }); };
  if (T.neck === 'peak') {
    // wide peak lapels in black satin
    const L0 = vF - 0.015, L1 = 0.82, at = (s, u, v, d, p) => { const wd = 0.1 + 0.4 * Math.pow(v, 0.9), f = lerp(L0, L1, v) + 0.075 * u * u * smooth(0.72, 1, v), a = s * (gap(lerp(L0, L1, v)) - 0.05 + u * wd); return D.torso(a, f, off(a, f) + 0.004 * k + d + 0.005 * k * Math.sin(u * PI) * v, p); };
    for (const s of [1, -1]) {
      g.patch((u, v, d, p) => at(s, u, v, d, p), seg(8, lod, 4), seg(15, lod, 6), 0.006 * k, satin('#0b0c11', 0.16), { out: (u, v, p, q) => q.set(p.x * 0.6, 0, 1), edge: 0.09 });
    }
    g.grid((u, v, p) => {
      const a = 0.6 + u * (TAU - 1.2), e = Math.min(u, 1 - u) * 2, fr = smooth(0.3, 0.02, e), f = 0.96 - (0.085 + 0.075 * fr) * v;
      D.torso(a + (u < 0.5 ? 1 : -1) * 0.1 * fr * v, f, lerp(0.018, 0.012, v) * k + (v > 0.25 ? off(a, 0.86) * 0.62 : 0), p); p.y = D.torsoY(f) + 0.044 * k * (1 - v) * (1 - v) * (1 - 0.6 * fr);
    }, seg(30, lod, 10), lod ? 3 : 6, satin('#0f1016', 0.2), { out: (u, v, p, q) => q.set(p.x, 0.2, p.z) });
    if (lod < 2) {
      for (const f of [0.42, 0.27]) stud(g, front(0.05, f, 0.0015 * k, new V()), 0.0095 * k, { c: '#0a0b10', kind: KIND.leather, rough: 0.25, w: tw });
      // welt with a folded linen square, flap pockets, front edge
      const pa = 0.86, pf = 0.665;
      g.patch((u, v, d, p) => front(pa + (u - 0.5) * 0.36, pf + (v - 0.5) * 0.035 + (u - 0.5) * 0.02, d, p), 6, 3, 0.006 * k, satin('#0f1016', 0.22), { out: side });
      for (const [x, h, d0] of [[0.035, 0.05, 0], [-0.02, 0.036, 0.0018 * k]]) g.patch((u, v, d, p) => front(pa + x + (u - 0.5) * 0.24 * (1 - v * 0.12), pf + 0.012 + v * h + (u - 0.5) * 0.02, 0.0005 + d0 + d, p), 4, 3, 0.003 * k, { c: '#f5f3ee', layer: LAYER.fabric, us: 1, vs: 1, rough: 0.6, w: tw }, { out: side, edge: 0.1 });
      for (const s of [1, -1]) g.patch((u, v, d, p) => front(s * (0.95 + (u - 0.5) * 0.52), 0.13 + (v - 0.5) * 0.075 - (u - 0.5) * 0.02 * s, d, p), 7, 4, 0.0045 * k, { c: mulc(tc, 0.9), layer: LAYER.fabric, us: 2, vs: 1, rough: 0.6, w: tw }, { out: side, edge: 0.12 });
      edge([0.23, 0.12, 0.0, -0.1].map((f, i) => front(0.06 + i * 0.05, f, 0.0015 * k, new V())), 0.0017, { c: '#07080b', rough: 0.9, w: tw });
    }
  }
  if (T.neck === 'fur') { // dark sable collar, hidden buttons, silk scarf
    if (o.scarf && o.scarf !== 'none') {
      const sk = satin(o.scarf, 0.34), so = (f) => base * 1.6 + 0.012 * k * smooth(0.5, 0.75, f);
      for (const s of [1, -1]) g.patch((u, v, d, p) => { const f = lerp(0.5, 0.975, v), a = s * (lerp(gap(f) * 0.42, 0.34, smooth(0.8, 1, v)) + u * 0.42); return D.torso(a, f, so(f) + 0.0035 * k * Math.sin(u * PI * 3) + d, p); }, seg(9, lod, 4), seg(14, lod, 5), 0.006 * k, sk, { out, edge: 0.12 });
      g.grid((u, v, p) => { const a = 0.36 + u * (TAU - 0.72); D.torso(a, 0.965, (0.018 + 0.006 * Math.sin(v * PI)) * k, p); p.y = D.torsoY(0.93) + 0.045 * k * v; }, seg(26, lod, 9), lod ? 3 : 5, sk, { out: side });
    }
    edge([0.46, 0.3, 0.12, -0.08].map((f, i) => front(0.06 + i * 0.02, f, 0.0015 * k, new V())), 0.0016, { c: '#050608', rough: 0.95, w: tw });
    const P = [], n = 26, fur = rgb('#4a3226');
    for (let i = 0; i <= n; i++) { const t = i / n * 2 - 1, q = Math.abs(t), s = Math.sign(t) || 1, down = smooth(0.42, 1, q), f = lerp(0.955, 0.5, down), a = q < 0.42 ? PI - (PI - 0.95) * (q / 0.42) : lerp(0.95, gap(0.5) + 0.12, Math.pow(down, 0.75)); P.push(D.torso(s * a, f, off(a, Math.min(0.88, f)) * (q < 0.42 ? 0.75 : 1) + 0.012 * k, new V())); }
    const R = (t) => lerp(0.05, 0.024, smooth(0.35, 1, Math.abs(t * 2 - 1))) * k;
    g.sweep(P, P.map((p) => new V(p.x, 0.02 * k, p.z).normalize()), (u, t) => { const a = u * TAU, r = R(t) * (1 + (lod ? 0.03 : 0.06) * Math.sin(a * 5 + t * 61) * Math.sin(t * 97 + a * 2)); return [Math.cos(a) * r * 1.12, Math.sin(a) * r * 0.72]; }, seg(17, lod, 7), seg(74, lod, 16), { c: (u, t) => mixc('#1a100b', fur, sat(0.35 + 0.65 * Math.sin(u * TAU)) * (0.8 + 0.2 * Math.sin(t * 140))), layer: LAYER.fluff, us: 3, vs: 16, rough: 0.96, w: tw }, { capA: true, capB: true });
    if (lod < 2) {
      for (const s of [1, -1]) { g.patch((u, v, d, p) => front(s * (0.95 + (u - 0.5) * 0.5), 0.2 + (v - 0.5) * 0.06, d, p), 7, 3, 0.0045 * k, { c: mulc(tc, 0.8), layer: LAYER.fabric, us: 2, vs: 1, rough: 0.8, w: tw }, { out: side, edge: 0.12 }); }
    }
  }
  if (T.neck === 'shawl') {
    const st = satin(mulc(gold, 0.72), 0.24), at = (s, u, v, d, p) => { const f = lerp(vF - 0.03, 0.93, v), a = s * (gap(f) - 0.05 + u * (0.14 + 0.42 * Math.sin(Math.min(1, v * 1.05) * PI * 0.62))); return D.torso(a, f, off(a, Math.min(0.9, f)) + 0.004 * k + d + 0.006 * k * Math.sin(u * PI), p); };
    for (const s of [1, -1]) g.patch((u, v, d, p) => at(s, u, v, d, p), seg(8, lod, 4), seg(16, lod, 6), 0.009 * k, st, { out: (u, v, p, q) => q.set(p.x * 0.6, 0, 1), edge: 0.12 });
    g.grid((u, v, p) => { const a = 0.55 + u * (TAU - 1.1), f = 0.965 - 0.12 * v; D.torso(a, f, lerp(0.02, 0.014, v) * k + (v > 0.3 ? off(a, 0.86) * 0.7 : 0), p); p.y += 0.03 * k * Math.pow(1 - v, 2); }, seg(28, lod, 10), lod ? 3 : 6, st, { out: (u, v, p, q) => q.set(p.x, 0.2, p.z) });
  }
}
/** cuffs, cuff links, watch */
export function mayorSleeve(g, D, lod, s, o, T, { gold }) {
  const k = D.kg, L = D.upper + D.fore, sg = s === 'L' ? 1 : -1, end = T.sl, w = armW(D, s), Mx = armMatrix(D, sg);
  const ring = (t0, t1, r, st, n = 4) => armLoft(g, D, s, -t0 * L, -t1 * L, (t, a, v) => D.armR(t) + r * (0.7 + 0.3 * Math.sin(v * PI)), seg(17, lod, 6), n, st), M = { c: GOLD, kind: KIND.metal, rough: 0.24 }, btn = { c: '#0a0b10', kind: KIND.leather, rough: 0.25 };
  if (T.neck === 'fur') ring(end - 0.14, end + 0.01, 0.032 * k, { c: (u, v) => mixc('#1a100b', '#4a3226', 0.3 + 0.7 * Math.sin(v * PI)), layer: LAYER.fluff, us: 4, vs: 2, rough: 0.96 }, 6);
  else if (T.neck === 'shawl') ring(end - 0.12, end + 0.005, 0.027 * k, { c: mulc(gold, 0.72), kind: KIND.leather, rough: 0.24 }, 5);
  else {
    ring(end - 0.025, end + 0.04, 0.0105 * k, { c: '#f3f1ec', layer: LAYER.fabric, us: 3, rough: 0.55 }, 3);
    if (lod < 2) { for (const [t, r, z, q] of [[end + 0.012, 0.0105, 0, M], [end - 0.035, 0.024, -0.8, btn], [end - 0.065, 0.024, -0.8, btn], [end - 0.095, 0.024, -0.8, btn]]) { const R = D.armR(t) + r * k, a = PI / 2 - z * 0.9, y = -t * L; g.ellipsoid(new V(sg * Math.sin(a) * R * 0.94, y, Math.cos(a) * R), 0.0046 * k, 8, 5, { ...q, w: w(y) }, { mat: Mx }); } }
  }
  if (o.gloves) ring(end - 0.03, 1.012, 0.009 * k, { c: '#1d130e', layer: LAYER.leather, us: 2, rough: 0.38, kind: KIND.leather }, 4);
  if (o.watch === 'mayor_watch' && s === 'L' && !o.gloves) {
    ring(0.978, 0.999, 0.006 * k, { ...M, layer: LAYER.zip, us: 6, vs: 1 }, 3);
    if (lod < 2) { const y = -0.988 * L, R = D.armR(0.988) + 0.005 * k, q = new THREE.Quaternion().setFromAxisAngle(new V(0, 0, 1), -PI / 2), c = new V(R * 0.94, y, 0); g.lathe(c, [[0, 0], [0.0135 * k, 0], [0.0143 * k, 0.002 * k], [0.013 * k, 0.0042 * k], [0.0117 * k, 0.0036 * k], [0, 0.0039 * k]], 16, { ...M, w: w(y), c: (u, v) => (v > 0.72 ? rgb('#f1ede2') : rgb(GOLD)) }, { q, mat: Mx, nv: 9 }); }
  }
  if (lod === 0 && s === 'R' && !o.gloves) { // one signet ring
    const H = D.hand, r = H * 0.069, z = -0.5 * H * 0.128, c = new V(-sg * H * 0.012, -L - H * 0.45 - H * 0.44 * 1.05 * 0.2, z), st = { ...M, w: [B['fing' + s], 1] };
    g.lathe(c, [[r * 0.98, -r * 0.3], [r * 1.2, -r * 0.24], [r * 1.24, 0], [r * 1.2, r * 0.24], [r * 0.98, r * 0.3]], 12, st, { nv: 5, mat: Mx }); g.ellipsoid(c.clone().add(new V(sg * r * 1.2, 0, 0)), [r * 0.3, r * 0.62, r * 0.62], 8, 6, st, { mat: Mx });
  }
}
/** refined gold chain over the shoulders with the crest of the town */
export function buildChain(g, D, lod, o) {
  if (o.chain !== 'mayor_chain') return;
  const k = D.kg, tw = torsoW(D), M = metal(tw), coat = o.top === 'mayor_coat', off = (a, f) => (D.shell ? D.shell(a, f) : 0.02 * k), lift = coat ? 0.05 : o.top === 'mayor_suit' ? 0.018 : 0.012;
  const path = [[0, 0.555], [0.28, 0.6], [0.55, 0.7], [0.82, 0.81], [1.05, 0.9], [1.2, 0.95]] /* ends go under the collar */, L = (s) => path.map(([a, f]) => D.torso(s * a, f, off(a, Math.min(0.88, f)) + lift * (coat ? 0.8 * smooth(0.97, 0.8, f) : 1) * k, new V()));
  const all = [...L(1).reverse(), ...L(-1).slice(1)];
  if (lod === 2) g.tube(all, 0.006 * k, 5, 22, M, { fy: 0.6 }); else links(g, all, lod ? 26 : 48, 0.0076 * k, M, true);
  const c = D.torso(0, 0.52, off(0, 0.52) + (lift + 0.006) * k, new V()), R = 0.032 * k;
  g.lathe(c, [[0, 0.007 * k], [R * 0.72, 0.0065 * k], [R * 0.8, 0.01 * k], [R * 0.96, 0.01 * k], [R * 1.04, 0.004 * k], [R * 0.95, -0.003 * k]], seg(28, lod, 12), { ...M, c: (u, v) => (v < 0.42 ? rgb('#173a7a') : rgb(GOLD)) }, { q: new THREE.Quaternion().setFromAxisAngle(new V(1, 0, 0), PI / 2), nv: 10, shape: (a, v) => 1 + (v > 0.6 ? 0.07 * Math.cos(a * 8) : 0) });
  if (lod < 2) {
    g.grid((u, v, p) => p.set(c.x + (u - 0.5) * R * 1.35, c.y + (v - 0.5) * R * 1.35, c.z + 0.0085 * k), 4, 4, { c: '#173a7a', c2: '#ffe7a0', layer: LAYER.logo, us: 1, vs: -1, v0: 1, rough: 0.3, kind: KIND.leather, w: tw }, { out: new V(0, 0, 1) });
    for (const [x, y, r] of [[0, 1.24, 0.0085], [-0.24, 1.17, 0.006], [0.24, 1.17, 0.006]]) g.ellipsoid(new V(c.x + x * R, c.y + y * R, c.z + 0.004 * k), r * k, 8, 6, M);
  }
}
/** separate links along a path */
function links(g, pts, n, r, st, plate) {
  const cp = new THREE.CatmullRomCurve3(pts, false, 'centripetal'), p = new V(), t = new V(), up = new V(), m = new THREE.Matrix4(), x = new V(), L = cp.getLength() / n;
  for (let i = 0; i <= n; i++) {
    cp.getPointAt(i / n, p); cp.getTangentAt(i / n, t); up.set(p.x, 0.03, p.z).normalize(); up.addScaledVector(t, -up.dot(t)).normalize(); x.crossVectors(up, t); m.makeBasis(x, t, up);
    const big = plate && i % 3 === 0; g.ellipsoid(p, [r * (big ? 1.12 : 0.62), L * (big ? 0.62 : 0.56), r * 0.5], big ? 8 : 6, 4, big ? st : { ...st, c: mulc(st.c, 0.92) }, { q: new THREE.Quaternion().setFromRotationMatrix(m) });
  }
}
function stud(g, p, r, st) { g.lathe(p, [[0, r * 0.42], [r * 0.55, r * 0.36], [r * 0.7, r * 0.5], [r, r * 0.3], [r, -r * 0.3]], 12, st, { q: new THREE.Quaternion().setFromUnitVectors(new V(0, 1, 0), new V(p.x * 0.7, 0, 1).normalize()), nv: 6 }); }
/** satin line down the outer seam */
export function stripe(g, D, lod, s, cut, y1) {
  const sg = s === 'L' ? 1 : -1, w = legW(D, s);
  for (const [wd, r, st] of [[0.2, 0.0034, { c: '#0b0d15', kind: KIND.leather, rough: 0.45 }]]) g.grid((u, v, p) => {
    const y = lerp(D.hipY - 0.02 * D.s, y1 + 0.004, v), t = (D.hipY - y) / (D.hipY - D.ank), a = sg * (PI / 2 + (u - 0.5) * wd), R = cut(t, a, Math.min(0.99, v)) + (r * 1.6 * Math.sin(u * PI) - 0.0012) * D.kg;
    p.set(sg * D.hipX + Math.sin(a) * R * lerp(1, 0.94, smooth(0.12, -0.15, t)), y, Math.cos(a) * R - 0.004 * D.kg * smooth(0.3, 0.9, t));
  }, lod ? 2 : 4, seg(22, lod, 6), { ...st, w: (u, v, p) => w(p.y) }, { out: new V(sg, 0, 0) });
}
