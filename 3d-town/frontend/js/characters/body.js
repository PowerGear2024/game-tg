/** Skin parts: neck, arms, hands, legs, feet. Clothes reuse the same weight functions so that nothing clips. */
import * as THREE from 'three';
import { TAU, KIND, lerp, sat, smooth, gauss, mixc } from './meshkit.js';
import { LAYER } from './material.js';
import { B, armMatrix } from './rig.js';
import { skinTones } from './head.js';

const V = THREE.Vector3;
export const seg = (n, lod, min = 3) => Math.max(min, Math.round(n * [0.85, 0.52, 0.28][lod]));

/** Weights of a torso point: hips→spine→chest→neck, shoulders share with the clavicles and arms. */
export const torsoW = (D) => (u, v, p) => {
  const f = D.torsoF(p.y), a = smooth(0.12, 0.42, f), b = smooth(0.42, 0.72, f), c = smooth(0.93, 1.03, f), s = p.x > 0 ? 'L' : 'R';
  const sh = 0.6 * smooth(0.5, 1.05, Math.abs(p.x) / D.shX) * smooth(0.62, 0.8, f) * (1 - c);
  const th = 0.5 * smooth(0.06, -0.12, f) * smooth(0.02, 0.05, Math.abs(p.x) / D.kg);
  if (th > 0.01) return [B.hips, 1 - th, B['thigh' + s], th];
  if (sh > 0.01) return [B.chest, b * (1 - sh), B.spine, (1 - b) * (1 - sh), B['clav' + s], sh * 0.45, B['shr' + s], sh * 0.55];
  if (c > 0) return [B.chest, 1 - c, B.neck, c];
  return [B.hips, 1 - a, B.spine, a * (1 - b), B.chest, a * b];
};

/** Arm weights for a point given in "hanging" space (y from 0 at the shoulder down). */
export const armW = (D, s) => (y) => {
  const t = -y / D.upper, u = (-y - D.upper) / D.fore;
  if (t < 0.6) { const sh = smooth(0.55, -0.15, t) * 0.92; return [B['shr' + s], sh, B['arm' + s], 1 - sh]; }
  if (u < 0.3) { const a = smooth(1.02, 0.72, t), f = smooth(0.98, 1.28, t); return [B['arm' + s], a, B['elb' + s], Math.max(0, 1 - a - f), B['fore' + s], f]; }
  const w = smooth(0.3, 0.88, u), h = smooth(0.9, 1.06, u); return [B['fore' + s], 1 - w, B['twi' + s], w * (1 - h), B['hand' + s], h];
};
export const legW = (D, s) => (y) => { // y absolute, bind space
  const t = (D.hipY - y) / D.thigh, hp = smooth(0.42, -0.3, t), kn = smooth(0.8, 1.2, t), an = smooth(D.ank * 1.5, D.ank * 0.8, y);
  return [B.hips, hp, B['thigh' + s], (1 - hp) * (1 - kn), B['shin' + s], (1 - hp) * kn * (1 - an), B['foot' + s], an];
};

/** arm rows gather at the elbow: 0..1 → 0..1 between the arm fractions t0 and t1 */
export const elbowRows = (D, t0, t1) => { const e = D.upper / (D.upper + D.fore), n = 40, c = [0]; for (let i = 0; i < n; i++) c.push(c[i] + 1 + 2.4 * gauss(lerp(t0, t1, (i + 0.5) / n) - e, 0.085)); return (v) => { const x = v * c[n]; let i = 0; while (i < n - 1 && c[i + 1] < x) i++; return (i + (x - c[i]) / (c[i + 1] - c[i])) / n; }; };
/** Limb lofts. t: 0..1 along; r(t,a) radius. */
export function armLoft(g, D, s, y0, y1, r, nu, nv, st, o = {}) {
  const sg = s === 'L' ? 1 : -1, w = armW(D, s), M = armMatrix(D, sg), yv = [];
  return g.grid((u, v, p) => {
    const a = u * TAU, y = o.rowY ? o.rowY(v) : lerp(y0, y1, v); yv[Math.round(v * nv)] = y; const R = r(-y / (D.upper + D.fore), a, v);
    p.set(Math.sin(a) * R * 0.94, y, Math.cos(a) * R);
  }, nu, nv, { ...st, w: (u, v) => w(yv[Math.round(v * nv)]) }, { wrap: true, mat: M, ...o });
}
export function legLoft(g, D, s, y0, y1, r, nu, nv, st, o = {}) {
  const sg = s === 'L' ? 1 : -1, w = legW(D, s);
  return g.grid((u, v, p) => {
    const a = u * TAU, y = o.rowY ? o.rowY(v) : lerp(y0, y1, v), t = (D.hipY - y) / (D.hipY - D.ank), R = r(t, a, v);
    const calf = 0.006 * D.kg * gauss(t - 0.66, 0.12) * (Math.cos(a) < 0 ? 1 : 0), top = smooth(0.12, -0.15, t);
    p.set(sg * D.hipX + Math.sin(a) * R * lerp(1, 0.94, top), y, Math.cos(a) * R - Math.sign(1) * calf - 0.004 * D.kg * smooth(0.3, 0.9, t));
  }, nu, nv, { ...st, w: (u, v, p) => w(p.y) }, { wrap: true, ...o });
}

export function buildSkin(g, D, lod, cover) {
  const T = (D.tones ||= skinTones(D.look)), skin = { kind: KIND.skin, layer: LAYER.skin, rough: 0.62, c: T.base }, tw = torsoW(D);
  // neck and upper chest
  const f0 = cover.neck ?? 0.8;
  g.grid((u, v, p) => D.torso(u * TAU, lerp(f0, 1.2, v), 0, p), seg(22, lod, 8), seg(9, lod, 4), { ...skin, w: tw, shade: (u, v, p) => 1 - 0.3 * smooth(0.97, 1.12, D.torsoF(p.y)) }, { wrap: true });
  for (const s of ['L', 'R']) {
    // arm from the sleeve end to the wrist
    const L = D.upper + D.fore, y0 = -(cover.arm ?? 0) * L;
    if ((cover.arm ?? 0) < 0.93) armLoft(g, D, s, y0, -L * 1.0, (t, a) => D.armR(t) + 0.0045 * D.kg * gauss(t - 0.53, 0.035) * Math.max(0, -Math.cos(a)), seg(14, lod, 6), seg(17, lod, 5), skin, { rowY: ((f) => (v) => lerp(y0, -L, f(v)))(elbowRows(D, cover.arm ?? 0, 1)) });
    if (!cover.gloves) hand(g, D, s, lod, { ...skin, c: (u, v, p) => T.base });
    if ((cover.leg ?? 0) < 0.97) legLoft(g, D, s, lerp(D.hipY, D.ank, cover.leg ?? 0), D.ank * 0.8, (t) => D.legR(t) * 0.97, seg(16, lod, 6), seg(12, lod, 4), skin);
    if (cover.bareFoot) foot(g, D, s, lod, skin);
  }
}

/** Hand in hanging space: palm faces the body, fingers down, thumb forward. */
export function hand(g, D, s, lod, st, fat = 1) {
  const sg = s === 'L' ? 1 : -1, H = D.hand, M = armMatrix(D, sg).multiply(new THREE.Matrix4().makeTranslation(0, -D.upper - D.fore, 0)), h = B['hand' + s], f1 = B['fing' + s], f2 = B['fing2' + s], th = B['thumb' + s];
  const wr = D.armR(1), pw = H * 0.265 * fat, pt = H * 0.155 * fat, kn = H * 0.5;
  // palm
  g.grid((u, v, p) => {
    const a = u * TAU, k = smooth(0, 0.55, v), w = lerp(wr, pw, k) * (v > 0.75 ? 1 - 0.12 * smooth(0.75, 1, v) : 1), t = lerp(wr * 0.94, pt, k), sn = Math.sin(a), cs = Math.cos(a), e = 0.8;
    p.set(Math.sign(sn) * Math.pow(Math.abs(sn), e) * t - sg * H * 0.012 * k, lerp(H * 0.06, -kn * 1.04, v), Math.sign(cs) * Math.pow(Math.abs(cs), e) * w);
  }, seg(14, lod, 6), seg(7, lod, 3), { ...st, w: (u, v) => { const k = smooth(0.82, 1, v) * 0.4; const wk = smooth(0.12, 0, v) * 0.5; return [h, 1 - k - wk, f1, k, B['fore' + s], wk]; } }, { wrap: true, mat: M, capB: true });
  // fingers
  if (lod === 0) {
    const L = [0.4, 0.46, 0.44, 0.36], n = 4, r0 = H * 0.069 * fat;
    for (let i = 0; i < n; i++) {
      const z = (1.5 - i) * H * 0.128 * fat, len = H * L[i] * 1.05, x0 = -sg * H * 0.012;
      g.grid((u, v, p) => {
        const a = u * TAU, tip = v > 0.8 ? Math.sqrt(sat(1 - Math.pow((v - 0.8) / 0.2, 2))) : 1, y = -kn * 0.9 - len * v, R = r0 * (1 - 0.13 * v) * Math.max(0.02, tip) * (1 + 0.06 * gauss(v - 0.45, 0.06));
        p.set(x0 + Math.sin(a) * R * 1.02 - sg * H * 0.05 * v * v, y, z * (1 + v * 0.1) + Math.cos(a) * R);
      }, 8, 9, { ...st, w: (u, v) => { const k = smooth(0.0, 0.22, v), m = smooth(0.4, 0.62, v); return [h, 1 - k, f1, k * (1 - m), f2, k * m]; } }, { wrap: true, mat: M });
    }
  } else g.grid((u, v, p) => { // mitten
    const a = u * TAU, tip = v > 0.6 ? Math.sqrt(sat(1 - Math.pow((v - 0.6) / 0.4, 2))) : 1; p.set(Math.sin(a) * pt * 0.85 * Math.max(0.03, tip) - sg * H * 0.03 * v, -kn * 0.95 - H * 0.46 * v, Math.cos(a) * pw * 0.96 * Math.max(0.03, tip));
  }, seg(12, lod, 5), 5 - lod, { ...st, w: (u, v) => { const m = smooth(0.35, 0.65, v); return [f1, 1 - m, f2, m]; } }, { wrap: true, mat: M });
  // thumb
  const A = new V(-sg * H * 0.01, -H * 0.1, H * 0.13 * fat), Bp = new V(-sg * H * 0.05, -H * 0.3, H * 0.31 * fat), C = new V(-sg * H * 0.075, -H * 0.5, H * 0.35 * fat);
  g.tube([A, Bp, C], (t) => H * 0.082 * fat * (1 - 0.18 * t) * (t > 0.8 ? Math.sqrt(sat(1.0001 - Math.pow((t - 0.8) / 0.2, 2))) : 1), seg(8, lod, 5), seg(8, lod, 4), { ...st, w: (u, t) => { const k = smooth(0.12, 0.42, t); return [h, 1 - k, th, k]; } }, { mat: M });
}

export function foot(g, D, s, lod, st) {
  const sg = s === 'L' ? 1 : -1, L = D.foot * 0.94, x0 = sg * D.hipX, k = D.kg, f = B['foot' + s], t = B['toe' + s];
  const w = (u, v) => { const q = smooth(0.58, 0.74, v); return [f, 1 - q, t, q]; };
  g.grid((u, v, p) => {
    const a = u * TAU, z = -0.052 * k + L * v, wd = (0.03 + 0.013 * smooth(0.1, 0.65, v)) * k * Math.sqrt(sat(1 - Math.pow(Math.max(0, (v - 0.8) / 0.2), 2))) * Math.sqrt(sat(v * 7 + 0.05)), h = lerp(0.066, 0.022, smooth(0.15, 0.85, v)) * k;
    p.set(x0 + Math.sin(a) * wd + sg * 0.004 * k * v, 0.012 * k + (0.5 + 0.5 * Math.cos(a)) * h * Math.min(1, 0.4 + wd / (0.03 * k)), z);
  }, seg(12, lod, 6), seg(10, lod, 4), { ...st, w }, { wrap: true, capA: true });
  if (lod === 0) for (let i = 0; i < 5; i++) g.ellipsoid(new V(x0 - sg * (0.026 - i * 0.0135) * k, 0.021 * k, -0.052 * k + L * (0.985 - i * i * 0.012)), [0.0092 * k * (i ? 0.82 : 1.15), 0.0095 * k, 0.014 * k], 7, 5, { ...st, w: [t, 1] });
}
