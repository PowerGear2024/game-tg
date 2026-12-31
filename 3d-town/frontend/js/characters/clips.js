/** Every animation is a function (p: Pose, t: seconds in clip, a: actor) writing a full or upper-body pose. Hand targets are IK'd so they fit every body size. */
import * as THREE from 'three';
import { B } from './rig.js';
import { sat, smooth, lerp } from './meshkit.js';

const V = THREE.Vector3, PI = Math.PI, sin = Math.sin, cos = Math.cos;
const v = (x, y, z) => new V(x, y, z);
const T1 = v(0, 0, 0), T2 = v(0, 0, 0), T3 = v(0, 0, 0), T4 = v(0, 0, 0), F1 = v(0, 0, 0), F2 = v(0, 0, 0), P1 = v(0, 0, 0), P2 = v(0, 0, 0), PO = v(0, 0, 0);
/** smooth pseudo noise -1..1 */
const nz = (t, k) => (sin(t * 0.73 + k * 1.7) + sin(t * 1.31 + k * 3.1) * 0.7 + sin(t * 0.37 + k) * 0.8) / 2.5;
/** 0→1→0 pulse on [a,b] with soft edges e */
const pulse = (x, a, b, e = 0.15) => smooth(a, a + e, x) * smooth(b, b - e, x);
const cyc = (t, n) => ((t % n) + n) % n;

/* ------------------------------------------------------------ standing base */
/** generic stance. o: crouch (m), lean, twist, side, width, stagger, sway */
export function stance(p, t, a, o = {}) {
  const sway = (o.sway ?? 1) * 0.6, st = a.stoop, x = (o.side || 0) + sway * 0.012 * sin(t * 0.8 + a.seed);
  p.hips(x, -(o.crouch || 0) - 0.004, (o.back || 0) - (o.lean || 0) * 0.07, (o.lean || 0) * 0.3, (o.twist || 0) * 0.35, sway * 0.012 * sin(t * 0.8 + a.seed + 0.4));
  p.back((o.lean || 0) * 0.7 + st, (o.twist || 0) * 0.65, -sway * 0.014 * sin(t * 0.8 + a.seed));
  p.head(-(o.lean || 0) * 0.45 - st * 0.7 + (o.nod || 0), (o.look || 0) - (o.twist || 0) * 0.4, o.tilt || 0).torso(); p.stand(o.width ?? 1.25, o.stagger ?? 0.02, 0.18);
}
export function idle(p, t, a) {
  // slow weight shifts between the legs, relaxed asymmetry
  const c = cyc(t * 0.115 + a.seed * 0.37, 2), sh = smooth(0, 0.16, c) - smooth(1, 1.16, c), k = sh * 2 - 1, br = sin(t * 1.9 + a.seed);
  p.hips(0.02 * k, -0.007 - 0.002 * br, 0, 0.01, 0.05 * k + 0.02 * nz(t * 0.4, a.seed), 0.03 * k);
  p.back(a.stoop + 0.015 * br * 0.4, -0.03 * k + 0.03 * nz(t * 0.5, a.seed + 4), -0.045 * k); p.head(-a.stoop * 0.7 + 0.02 * nz(t * 0.6, a.seed + 2), 0.1 * nz(t * 0.35, a.seed + 9), 0.02 * k).torso();
  const x = p.D.hipX, s = p.s; p.foot('L', x * 1.2, p.D.ank, 0.018 * s * (1 - sh), 0, 0.2 + 0.1 * (1 - sh)); p.foot('R', -x * 1.2, p.D.ank, 0.018 * s * sh, 0, 0.2 + 0.1 * sh);
  const hold = a.f ? 0.02 : 0; for (const [S, q] of [['L', 1], ['R', 0]]) { const o = q ? 0 : 2; p.clav(S, 0.01 * br, 0); p.arm(S, 0.03 + 0.03 * nz(t * 0.5, a.seed + o), a.armAb + hold + 0.015 * br, 0.25, 0.24 + 0.05 * nz(t * 0.4, a.seed + o + 5), 0.05).curl(S, 0.28 + 0.06 * nz(t * 0.3, o), 0.2); }
}

/* ------------------------------------------------------------ locomotion */
export function cycleLength(D, sp) { return (D.thigh + D.shin) * (1.12 + (sp < 2.6 ? 0.36 * sp : 0.36 * 2.6 + 0.75 * (sp - 2.6))); }
export function loco(p, t, a) {
  const D = p.D, s = p.s, sp = a.v, ph = a.ph, rf = smooth(2.5, 3.7, sp), wk = smooth(0.1, 1.1, sp), be = lerp(0.62, 0.36, rf) - 0.06 * smooth(3.7, 4.8, sp), C = cycleLength(D, Math.max(0.35, sp)) * a.stepK(), ti = a.tired, T = a.v < 0.12 ? 0 : be * C, lift = lerp(0.05, 0.12, rf) * s * (0.5 + 0.5 * wk) * (1 + 0.7 * a.snow) * (1 - 0.45 * ti) * (a.old ? 0.75 : a.child ? 1.2 : 1), old = (a.old ? 0.65 : a.child ? 1.12 : 1) * (1 - 0.4 * ti), w2 = 2 * PI;
  const bob = lerp(-0.012 * cos(2 * w2 * (ph - 0.06)), 0.03 * cos(2 * w2 * (ph - be * 0.5)) * -1, rf) * wk, tw = sin(w2 * (ph + 0.22));
  p.hips(lerp(0.016, 0.006, rf) * sin(w2 * (ph - 0.06)) * -1 * -1 * wk, -0.016 - 0.012 * rf + bob, 0, 0.02 + 0.06 * rf, -0.11 * tw * wk, 0.045 * sin(w2 * (ph - 0.03)) * wk * (a.f ? 1.35 : 0.8));
  p.back(0.03 * wk + 0.13 * rf + a.stoop + a.lean + 0.14 * ti + 0.05 * a.snow, 0.2 * tw * wk * old, -0.03 * sin(w2 * (ph - 0.03)) * wk - a.bank * 0.5); p.head(-0.03 * wk - 0.13 * rf + 0.1 * ti + 0.05 * a.snow - a.stoop * 0.7 - a.lean * 0.6 + 0.02 * cos(2 * w2 * ph) * wk, -0.09 * tw * wk, a.bank * 0.3).torso();
  for (const S of ['L', 'R']) {
    const g = S === 'L' ? 1 : -1, q = cyc(ph + (g > 0 ? 0 : 0.5), 1), ball = D.foot * 0.4; let z, y = D.ank, pit, toe = 0;
    const off = lerp(0.72, 1.0, rf) * wk, str = -0.34 * wk * (1 - rf * 0.8);
    if (q < be) { const u = q / be; z = T * (0.5 - u); pit = str * smooth(0.2, 0, u) + off * smooth(0.62, 1.0, u); toe = pit > 0 ? pit * 0.75 : 0; }
    else { const u = (q - be) / (1 - be), m = (-T / be) * (1 - be), u2 = u * u, u3 = u2 * u; z = (2 * u3 - 3 * u2 + 1) * (-T / 2) + (u3 - 2 * u2 + u) * m + (-2 * u3 + 3 * u2) * (T / 2) + (u3 - u2) * m; pit = lerp(off + rf * 0.5 * sin(PI * Math.min(1, u * 1.6)), str, smooth(0.05, 0.85, u)); y += lift * Math.pow(sin(PI * Math.min(1, u * 1.02)), 0.9) + rf * 0.065 * s * sin(PI * Math.min(1, u * 1.35)) * (u < 0.74 ? 1 : 0); toe = pit > 0 ? pit * 0.4 * (1 - u) : 0; }
    if (pit > 0) { y += sin(pit) * ball; z += (1 - cos(pit)) * ball; } else { y += (1 - cos(pit)) * 0.05 * s; }
    if (a.v < 0.12) { y = D.ank + Math.max(0, sin(w2 * q)) * 0.045 * s; pit = Math.max(0, sin(w2 * q + 0.5)) * 0.3; }
    p.foot(S, g * D.hipX * lerp(1.0, 0.62, rf * 0.7 + 0.1), y, z + (0.0) * s, pit, lerp(0.12, 0.02, rf), toe, 1.05);
    const sw = sin(w2 * (ph + (g > 0 ? 0.5 : 0) + 0.2)), amp = lerp(0.42, 0.85, rf) * wk * old; // arms oppose the legs
    p.clav(S, 0.03 * rf, 0.1 * sw * wk); p.arm(S, 0.02 + amp * sw + 0.12 * rf, a.armAb + 0.03 + 0.17 * rf, 0.3 + 0.3 * rf, lerp(0.28 + 0.2 * Math.max(0, sw) * wk, 1.65 + 0.25 * sw, rf), 0.04).curl(S, lerp(0.3, 0.72, rf), lerp(0.2, 0.5, rf)); p.add(p.side(S).hand, 0.2 * wk * (1 - 0.5 * rf) * cos(w2 * (ph + (g > 0 ? 0.5 : 0) + 0.14)), 0, 0); // the hand trails the forearm
  }
}

/* ------------------------------------------------------------ sitting */
export function sit(p, t, a, o = {}) {
  const D = p.D, s = p.s, drop = a.drop, hy = 0.082 * D.kg, L = D.thigh + D.shin, floor = -drop + D.ank, reach = Math.hypot(hy - floor, D.thigh * 0.8) < L * 1.24;
  const v0 = Math.floor(a.seed * 5) % 3, sh = nz(t * 0.25, a.seed), lean = (o.lean || 0) + (a.child ? 0.02 : 0);
  p.t[0] = 0.006 * sh * s; p.t[1] = hy - D.hipY - 0.02 * s; const zh = Math.max(0.02, Math.min(0.12, 0.27 - D.thigh * 0.72)) + (o.z ?? 0); p.t[2] = zh; p.r(B.hips, -0.1 + lean * 0.4, 0.03 * sh, 0.012 * sh);
  p.back(0.09 + a.stoop * 0.8 + lean * 0.7 + 0.012 * sin(t * 1.8 + a.seed), (o.twist || 0) - 0.04 * sh, -0.02 * sh); p.head(-0.02 - lean * 0.5 + 0.03 * nz(t * 0.5, a.seed + 3), 0.12 * nz(t * 0.3, a.seed + 7), 0.03 * sh).torso();
  for (const S of ['L', 'R']) {
    const g = S === 'L' ? 1 : -1, wd = a.f ? 1.05 : 1.45;
    if (reach) { // feet on the floor, small shuffles; some people cross their ankles
      const tuck = v0 === 1 && a.f ? 0.03 * -g : 0, z = 0.285 - zh + (v0 === 2 ? 0.05 * g : 0.012 * g) * s + 0.01 * s * nz(t * 0.2, g + a.seed), tap = o.still ? 0 : pulse(cyc(t + a.seed * 7, 11), 3, 5, 0.2) * Math.max(0, sin(t * 9)) * (g > 0 ? 0.12 : 0);
      p.foot(S, g * D.hipX * wd + tuck * s, floor, z + p.t[2], -tap, a.f ? 0.03 : 0.22, 0, 1.26, a.f ? -0.05 : 0.25);
    } else { // short legs dangle and swing
      const sw = 0.34 * sin(t * (1.6 + 0.3 * a.seed) + (g > 0 ? 0 : 2.2)) * (0.6 + 0.4 * sin(t * 0.31 + a.seed)); p.r(g > 0 ? B.thighL : B.thighR, -1.42, 0, g * 0.1); p.r(g > 0 ? B.shinL : B.shinR, 1.32 - sw, 0, 0); p.r(g > 0 ? B.footL : B.footR, 0.3 + sw * 0.3, 0, 0);
    }
    // hands rest on the thighs
    p.clav(S, 0, 0); if (o.arms !== false) { const x = g * (D.hipX * 1.1 + 0.012 * s), z = p.t[2] + D.thigh * 0.62 + 0.01 * s * nz(t * 0.4, g), y = hy + D.legR(0.3) + 0.028 * s; p.grip(S, T1.set(x, y, z), F1.set(-g * 0.35, -0.25, 1), P1.set(0, -1, -0.12), PO.set(0.8, -0.5, -0.35)); p.curl(S, 0.22 + 0.05 * nz(t * 0.4, g), 0.12); }
  }
}

/* ------------------------------------------------------------ lying: slot = body centre, +z is towards the feet */
export function sleep(p, t, a) {
  const D = p.D, s = p.s, m = Math.floor(a.seed * 11) % 3, side = m === 0 ? 0 : m === 1 ? 1 : -1, br = sin(t * 1.15 + a.seed), roll = side * 1.18;
  p.t[1] = (side ? 0.128 : 0.112) * D.kg - D.hipY - 0.02 * s + 0.004 * br * s; p.t[2] = D.H * 0.5 - D.hipY + (side ? 0.03 : 0);
  p.r(B.hips, 0, 0, 0); const q = p.q; const e = new THREE.Quaternion().setFromAxisAngle(T1.set(1, 0, 0), -PI / 2).multiply(new THREE.Quaternion().setFromAxisAngle(T1.set(0, 1, 0), roll)); q[0] = e.x; q[1] = e.y; q[2] = e.z; q[3] = e.w;
  p.back(side ? 0.22 : -0.02 + 0.012 * br, 0, -side * 0.05); p.head(side ? 0.12 : 0.16, 0, side ? -side * 0.16 : 0.12 * nz(t * 0.05, a.seed)); p.torso();
  if (side) { // curled on the side
    const lo = side > 0 ? 'L' : 'R', up = side > 0 ? 'R' : 'L', leg = (S, h, k) => { p.r(S === 'L' ? B.thighL : B.thighR, -h, 0, 0); p.r(S === 'L' ? B.shinL : B.shinR, k, 0, 0); p.r(S === 'L' ? B.footL : B.footR, 0.35, 0, 0); };
    leg(lo, 0.45, 0.75); leg(up, 0.85, 1.2); p.arm(lo, 1.25, -0.05, 0.6, 1.9, 0).curl(lo, 0.4); p.arm(up, 0.95, -0.12, 0.7, 1.15, 0).curl(up, 0.35);
  } else { for (const [S, g] of [['L', 1], ['R', -1]]) { p.r(g > 0 ? B.thighL : B.thighR, 0.0, 0, g * 0.09); p.r(g > 0 ? B.shinL : B.shinR, 0.06, 0, 0); p.r(g > 0 ? B.footL : B.footR, 0.45, g * 0.4, 0); } p.ch(0.05, -0.13, 0.17 + 0.006 * br, T1); p.clav('L').grip('L', T1, p.dirC(-1, -0.25, 0.1, F1), p.dirC(0, 0, -1, P1), p.dirC(1, -0.3, 0, PO)); p.curl('L', 0.25); p.clav('R').arm('R', 0.05, 0.3, 0.2, 0.35).curl('R', 0.3); }
}
/** wake: from lying to sitting on the bed, stretch, rub eyes */
export function wake(p, t, a) {
  const D = p.D, s = p.s, k = smooth(0.1, 1.1, t), st = pulse(t, 1.3, 3.1, 0.5), c = cyc(Math.max(0, t - 3.4), 6), rub = t > 3.4 ? pulse(c, 0.2, 1.7, 0.3) : 0, br = sin(t * 1.7);
  p.t[1] = lerp(0.112 * D.kg, 0.085 * D.kg, k) - D.hipY - 0.02 * s; p.t[2] = lerp(D.H * 0.5 - D.hipY, 0.0, k * 0.5); p.r(B.hips, lerp(-PI / 2, -0.12, k), 0, 0);
  p.back(0.12 * k - 0.32 * st + 0.02 * br, 0.1 * st * sin(t * 2), 0); p.head(-0.02 - 0.3 * st + 0.1 * rub, 0.1 * nz(t * 0.4, a.seed) * k, 0).torso();
  for (const [S, g] of [['L', 1], ['R', -1]]) {
    p.r(g > 0 ? B.thighL : B.thighR, -1.4 * k, 0, g * 0.08); p.r(g > 0 ? B.shinL : B.shinR, 0.12, 0, 0); p.r(g > 0 ? B.footL : B.footR, 0.25, 0, 0);
    p.clav(S, 0.3 * st, 0); p.arm(S, lerp(0.05, 0.55, k), 0.2, 0.3, 0.5); if (st > 0.01) { p.mix(S, st, () => { p.ch(g * (0.16 + 0.05 * sin(t * 2)), 0.42, 0.02, T1); p.reach(S, T1.x, T1.y, T1.z, 1, -0.1, 0.2); }); }
    if (g < 0 && rub > 0.01) p.mix(S, rub, () => { p.at(B.head, -D.eye.x, D.eye.y - 0.012, D.eyeC.z + D.eye.R + 0.02, T1); T1.x += 0.008 * sin(t * 13); p.grip(S, T1, F1.set(0.4, 0.8, -0.1), P1.set(0.1, -0.1, -1), PO.set(0.9, -0.6, 0.1)); });
    p.curl(S, 0.35 + 0.3 * st);
  }
}

/* ------------------------------------------------------------ upper-body overlays */
const up = (x, y, z) => F1.set(x, y, z), pal = (x, y, z) => P1.set(x, y, z);
/** hand relative to the chest, fingers f, palm n given in chest space */
function H(p, S, x, y, z, fx, fy, fz, nx, ny, nz2, ex = 0.6, ey = -0.8, ez = -0.25) {
  const g = S === 'L' ? 1 : -1; p.ch(g * x, y, z, T1); p.dirC(g * fx, fy, fz, F1); p.dirC(g * nx, ny, nz2, P1); p.dirC(ex, ey, ez, PO); PO.x = Math.abs(ex); PO.y = ey; PO.z = ez; p.clav(S); p.grip(S, T1, F1, P1, PO);
}
const rest = (p, S, a, t) => { p.clav(S, 0, 0); p.arm(S, 0.05, a.armAb, 0.25, 0.3 + 0.04 * sin(t), 0.05).curl(S, 0.3, 0.2); };

const O = {
  phone(p, t, a) { // R holds the phone in front, thumb scrolls
    const c = cyc(t, 7), sc = pulse(c, 0.5, 5.5, 0.4); p.add(B.neck, 0.16, 0, 0); p.add(B.head, 0.16, 0.04, 0.02 * sin(t * 0.5)); p.torso(); H(p, 'R', 0.035, 0.035 + 0.004 * sin(t * 1.1), 0.245, 0.25, 0.92, 0.18, 0.05, 0.32, -0.95); p.curl('R', 0.42, 0.32 + 0.22 * sc * Math.max(0, sin(t * 4.2)));
    if (Math.floor(a.seed * 7) % 2) { H(p, 'L', 0.0, -0.02, 0.225, -0.85, 0.35, 0.1, 0.0, 0.5, -0.85); p.curl('L', 0.4, 0.3); } else if (!a.seated) rest(p, 'L', a, t);
  },
  talk(p, t, a) { talkArms(p, t, a, 0.75); },
  gesture(p, t, a) { talkArms(p, t * 1.12, a, 1.15); },
  argue(p, t, a) {
    const c = cyc(t, 5.2), jab = pulse(c, 0.1, 2.3, 0.2), hips = pulse(c, 2.5, 5.0, 0.35), h = Math.pow(Math.max(0, sin(c * 7.4)), 2) * jab; p.add(B.chest, 0.1 + 0.05 * h, 0.1 * jab, 0); p.add(B.head, 0.06 * h, 0.05 * sin(t * 5) * hips, 0); p.torso();
    H(p, 'R', 0.08 + 0.02 * jab, 0.05 + 0.07 * jab - 0.06 * h, 0.2 + 0.05 * h, -0.1, 0.35 - 0.6 * h, 0.9, -0.85, -0.3, 0.1); p.curl('R', 0.92, 0.7); p.r(B.fingR, 0, 0, 0.35 * jab + 0.9 * (1 - jab)); p.r(B.fing2R, 0, 0, 0.1 + 1.1 * (1 - jab));
    p.hipHand('L', 1); if (hips > 0.01) p.mix('R', hips, () => p.hipHand('R', 1));
  },
  eat(p, t, a) { // plate/bowl in the left hand (or on the table), right brings food to the mouth
    const c = cyc(t, 3.4), k = smooth(0.35, 0.95, c) * smooth(2.0, 1.45, c), stir = (1 - k) * sin(t * 6); p.add(B.neck, 0.1 + 0.05 * k, 0, 0); p.torso(); p.ch(-0.035 + 0.012 * stir * 0.6, -0.015, 0.225, T2); p.mouth(T3, 0.03); T3.x -= 0.028 * p.s; T3.y -= 0.03 * p.s; T1.lerpVectors(T2, T3, k); p.dirC(0.75, 0.05 + 0.45 * k, 0.35 - 0.35 * k, F1); p.dirC(0.15, -0.55 + 0.35 * k, -0.6, P1); p.clav('R'); p.grip('R', T1, F1, P1, PO.set(0.85, -0.45, 0)); p.curl('R', 0.72, 0.62);
    H(p, 'L', 0.03, -0.06, 0.215, -0.72, 0, 0.5, 0, 1, 0); p.curl('L', 0.18, 0.05);
  },
  drink(p, t, a) {
    const c = cyc(t, 5.5), k = smooth(0.3, 1.1, c) * smooth(3.2, 2.4, c); p.add(B.head, -0.2 * k, 0, 0); p.torso(); p.ch(-0.09, 0.0, 0.2, T2); p.mouth(T3, 0.055); T3.y -= 0.035 * p.s; T3.x -= 0.0; T1.lerpVectors(T2, T3, k); p.dirC(0.8, 0.15, 0.45 - 0.7 * k, F1); p.dirC(0.45 - 0.2 * k, 0.15 * k, -0.6 - 0.2 * k, P1); p.clav('R'); p.grip('R', T1, F1, P1, PO.set(0.9, -0.4, 0.05)); p.curl('R', 0.62, 0.5);
  },
  read(p, t, a) {
    const c = cyc(t, 9), pg = pulse(c, 7.6, 8.6, 0.25); p.add(B.neck, 0.15, 0, 0); p.add(B.head, 0.13, 0.07 * sin(t * 0.9), 0); p.torso(); const y = 0.0 + 0.004 * sin(t); H(p, 'L', 0.055, y, 0.235, -0.35, 0.5, 0.75, -0.55, 0.62, -0.5); H(p, 'R', 0.055 - 0.07 * pg, y + 0.05 * pg, 0.235, -0.35, 0.5, 0.75, -0.55, 0.62, -0.5); p.curl('L', 0.3, 0.25).curl('R', 0.3 + 0.2 * pg, 0.25);
    p.ch(0, y + 0.035, 0.262, T1); p.dirC(0, 0.78, 0.55, F1); p.dirC(0, 0.6, -0.78, P1); p.prop(T1, F1, P1);
  },
  wave(p, t, a) {
    const k = smooth(0, 0.3, t), w = sin(t * 9.5); p.add(B.chest, 0, 0.03, -0.04); p.add(B.head, 0, 0.0, -0.07); p.torso(); p.ch(-0.235, 0.21 + 0.01 * w, 0.075, T1); T1.y = lerp(p.P[B.chest * 3 + 1], T1.y, k); p.clav('R', 0.18, 0); p.grip('R', T1, p.dirC(-0.12 + 0.42 * w, 1, 0.05, F1), p.dirC(0, 0.05, 1, P1), PO.set(1, -0.55, -0.1)); p.curl('R', 0.05 + 0.05 * w, 0.0);
  },
  carry(p, t, a) { const b = a.moving ? 0.006 * sin(a.ph * 4 * PI) : 0.002 * sin(t * 1.8); p.add(B.chest, -0.06, 0, 0); p.torso(); for (const S of ['L', 'R']) { H(p, S, 0.118, -0.085 + b, 0.2, -0.15, 0.12, 0.95, -0.92, 0.32, 0, 0.9, -0.5, -0.5); p.curl(S, 0.22, 0.05); } p.ch(0, -0.035 + b, 0.245, T1); p.prop(T1, p.dirC(0, 1, 0, F1), p.dirC(0, 0, 1, P1)); },
  hold(p, t, a) { H(p, 'R', 0.1, -0.03 + 0.003 * sin(t * 1.4), 0.2, 0.2, 0.08, 0.95, -0.95, 0, 0.15); p.curl('R', 0.72, 0.6); }, // sticks, cups, flowers while standing or walking
  cane(p, t, a) { const m = a.moving, w = m ? sin(2 * PI * (a.ph + 0.2)) : 0; H(p, 'R', 0.215, -0.17 + (m ? 0.03 + 0.03 * Math.max(0, w) : 0), 0.125 + 0.07 * w, -0.1, 0.05 + 0.3 * w, 0.95, -0.95, 0, 0, 0.8, -0.6, -0.5); p.curl('R', 0.85, 0.6); },
  hang(p, t, a) { p.clav('R'); p.arm('R', 0.04 + (a.moving ? 0.12 * sin(2 * PI * (a.ph + 0.2)) : 0), a.armAb + 0.06, 0.15, 0.12, 0).curl('R', 0.9, 0.7); },
  tray(p, t, a) { H(p, 'R', 0.13, 0.06, 0.17, -0.1, 0.05, 1, 0, 1, 0, 0.7, -0.8, -0.2); p.curl('R', 0.08, 0.02); },
  type(p, t, a) { p.add(B.neck, 0.06, 0, 0); p.torso(); for (const [S, g] of [['L', 1], ['R', -1]]) { const k = Math.max(0, sin(t * 13 + g * 1.4)) * (sin(t * 0.9) > -0.6 ? 1 : 0); H(p, S, 0.075 + 0.014 * sin(t * 1.7 + g), -0.075 + 0.007 * k, 0.262, -0.18, -0.18, 1, 0, -1, -0.1, 0.8, -0.6, -0.5); p.curl(S, 0.28 + 0.12 * k, 0.12); } },
  chess(p, t, a) {
    const c = cyc(t + a.seed * 3, 9), mv = pulse(c, 5.4, 7.6, 0.55); p.add(B.neck, 0.16, 0, 0); p.torso(); p.at(B.head, 0.012, p.D.chinY + 0.012, p.D.faceZ(0, p.D.chinY + 0.05) * 0.93, T1); T1.y -= 0.012; p.clav('R'); p.grip('R', T1, F1.set(0.5, 0.75, -0.2), P1.set(0.05, 0.35, -0.9), PO.set(0.5, -0.9, 0.3)); p.curl('R', 0.55, 0.1);
    if (mv > 0.01) p.mix('R', mv, () => { const l = Math.max(0, sin((c - 5.9) * 2.3)); p.ch(-0.03 + 0.05 * smooth(6.2, 6.9, c), -0.04 + 0.05 * l, 0.29, T1); p.grip('R', T1, p.dirC(0.1, -0.55, 0.85, F1), p.dirC(0, -0.85, -0.5, P1)); p.curl('R', 0.5, 0.45); }); H(p, 'L', 0.03, -0.09, 0.225, -0.92, 0, 0.3, 0, -1, 0); p.curl('L', 0.2, 0.1);
  },
  knock(p, t, a) { const c = cyc(t, 1.9), h = c < 1.0 ? Math.max(0, sin(c * 6 * PI)) : 0; p.add(B.chest, 0.03, 0.08, 0); p.torso(); H(p, 'R', 0.07, 0.14, 0.24 + 0.035 * h, -0.05, 0.92, 0.12 + 0.35 * h, -0.55, 0, 0.6); p.curl('R', 0.95, 0.7); },
  sell(p, t, a) { // offers goods over a counter, counts change
    const c = cyc(t, 7.5), g = pulse(c, 0.3, 2.6, 0.5), n = pulse(c, 3.6, 6.8, 0.4); for (const S of ['L', 'R']) { H(p, S, 0.13 + 0.05 * g, -0.06 + 0.04 * g, 0.2 + 0.05 * g, 0.1 + 0.25 * g, 0.05, 0.9, -0.1, lerp(-0.6, 1, g), 0.1); p.curl(S, 0.22, 0.1); } if (n > 0.01) p.mix('R', n, () => { H(p, 'R', 0.0 + 0.02 * sin(t * 5), -0.03 + 0.015 * Math.abs(sin(t * 5)), 0.225, -0.8, -0.1, 0.4, 0, -1, 0); p.curl('R', 0.45, 0.4); }); p.add(B.neck, 0.12 * n, 0, 0);
  },
  teach(p, t, a) { const c = cyc(t, 8), b = pulse(c, 0.5, 3.6, 0.5), e = pulse(c, 4.4, 7.4, 0.4); p.add(B.chest, 0, -0.28 * b + 0.1 * e, 0); p.add(B.head, 0, 0.2 * b, 0); p.torso(); H(p, 'L', 0.08, -0.03, 0.2, -0.6, 0.35, 0.6, -0.1, 0.75, -0.5); p.curl('L', 0.4, 0.3); H(p, 'R', 0.1, 0.0, 0.2, -0.1, 0.2, 0.9, -0.85, -0.3, 0); p.curl('R', 0.65, 0.5); if (b > 0.01) p.mix('R', b, () => { H(p, 'R', 0.26, 0.2 + 0.04 * sin(t * 2.1), 0.14, 0.75, 0.1, 0.65, -0.35, -0.75, 0.4, 0.8, -0.7, -0.1); p.curl('R', 0.68, 0.5); }); if (e > 0.01) p.mix('R', e, () => { H(p, 'R', 0.14, 0.1 + 0.03 * sin(t * 4), 0.24, 0, 0.55, 0.8, -0.85, -0.1, 0.2); p.curl('R', 0.65, 0.5); }); },
  umbrella(p, t, a) { const b = a.moving ? 0.005 * sin(a.ph * 4 * PI) : 0.002 * sin(t * 1.6); H(p, 'L', 0.135, 0.02 + b, 0.185, -0.45, 0.1, 0.85, -0.85, 0, -0.45, 0.8, -0.75, -0.2); p.curl('L', 0.86, 0.7); },
  hipsHands(p, t, a) { p.hipHand('L', 1); p.hipHand('R', 1); },
  scratch(p, t, a) { const k = pulse(t, 0, 2.6, 0.5); p.add(B.head, 0.08, 0.05, 0.1 * k); p.torso(); rest(p, 'L', a, t); p.arm('R', 0.1, 0.2, 0.2, 0.4); p.mix('R', k, () => { const D = p.D; p.S(-2.35, 0.42, 0.055, T1); p.grip('R', T1, F1.set(0.25, 0.85, -0.35), P1.set(0.75, -0.2, 0.55), PO.set(1, 0.1, 0.25)); p.curl('R', 0.35 + 0.2 * sin(t * 15), 0.2); }); },
  behind(p, t, a) { for (const S of ['L', 'R']) { const g = S === 'L' ? 1 : -1; p.ch(g * 0.03, -0.17, -0.165, T1); p.clav(S, 0, -0.15); p.grip(S, T1, p.dirC(-g * 0.9, -0.35, 0, F1), p.dirC(0, 0, -1, P1), PO.set(1, -0.1, -0.6)); p.curl(S, 0.3, 0.2); } },
  crossed(p, t, a) { H(p, 'L', -0.075, -0.05, 0.15, -0.95, 0.1, -0.2, 0.1, 0, -1, 0.9, -0.55, 0.35); p.curl('L', 0.35, 0.2); H(p, 'R', -0.075, -0.005, 0.178, -0.95, 0.1, -0.25, 0.1, -0.1, -1, 0.9, -0.55, 0.35); p.curl('R', 0.4, 0.2); },
  watch(p, t, a) { const k = pulse(t, 0, 2.6, 0.45); p.add(B.neck, 0.2 * k, 0.08 * k, 0); p.torso(); rest(p, 'R', a, t); p.arm('L', 0.05, 0.16, 0.2, 0.3); p.mix('L', k, () => { H(p, 'L', 0.0, 0.0, 0.2, -0.95, 0.05, 0.15, 0, -0.6, -0.8); p.curl('L', 0.5, 0.4); }); },
};
function talkArms(p, t, a, amp) {
  // phrase-based gestures: each 1.7 s picks another move, eased between
  const n = Math.floor(t / 1.7), f = t / 1.7 - n, pick = (i) => Math.abs(sin((i + 1) * 12.9898 + a.seed * 78.2)) * 43758.5453 % 1;
  const pose = (r, S) => { const g = S === 'L' ? 0 : 1; if (r < 0.2) return [0.1, -0.03, 0.19, 0.1, 0.35, 0.85, -0.3, 0.9, 0]; if (r < 0.4) return g ? [0.2, 0.03, 0.2, 0.45, 0.4, 0.75, -0.1, 0.95, 0] : [0.12, -0.11, 0.17, -0.2, 0, 0.9, -0.5, -0.5, 0]; if (r < 0.6) return [0.19, 0.02, 0.19, 0.5, 0.45, 0.7, 0, 0.95, 0.1]; if (r < 0.8) return g ? [0.09, 0.09, 0.22, -0.05, 0.85, 0.5, -0.4, 0.1, 0.8] : [0.13, -0.12, 0.15, -0.2, 0, 0.9, -0.5, -0.5, 0]; return g ? [0.12, -0.1, 0.17, -0.2, 0, 0.9, -0.5, -0.5, 0] : [0.17, 0.05, 0.21, 0.3, 0.6, 0.7, -0.2, 0.8, 0.2]; };
  const e = smooth(0, 0.38, f), beat = sin(t * 6.3) * 0.012 * amp; p.add(B.chest, 0.01, 0.05 * nz(t * 1.3, a.seed) * amp, 0); p.add(B.head, 0.03 * sin(t * 3.1) * amp, 0.05 * nz(t, a.seed), 0.05 * nz(t * 0.8, a.seed + 3) * amp); p.torso();
  for (const S of ['L', 'R']) { if (a.busy === S) continue; const A = pose(pick(n - 1), S), C = pose(pick(n), S), q = A.map((x, i) => lerp(x, C[i], e)); const low = 1 - Math.min(1, amp); H(p, S, q[0], q[1] - 0.03 * low + (S === 'R' ? beat : -beat * 0.6), q[2], q[3], q[4], q[5], q[6], q[7], q[8]); p.curl(S, 0.2 + 0.12 * sin(t * 2.2 + (S === 'L' ? 1 : 0)), 0.1); }
}

/* ------------------------------------------------------------ whole-body actions */
const tool = (p, S = 'R') => { p.curl(S, 0.9, 0.75); };
/** both hands on a stick: top/bottom points in model space */
function twoHand(p, a1, a2, hiS, k1, k2, propY, propZ) {
  const lo = hiS === 'R' ? 'L' : 'R', d = T3.subVectors(a2, a1).normalize().clone(); // a1 upper end, a2 lower end
  for (const [S, k] of [[hiS, k1], [lo, k2]]) { const g = S === 'L' ? 1 : -1; T1.lerpVectors(a1, a2, k); P2.set(-g, 0, -0.1).addScaledVector(d, -P2.dot(d)); F2.crossVectors(d, P2).multiplyScalar(1); if (F2.z < 0) F2.negate(); p.clav(S, 0.05, 0.2); p.grip(S, T1, F2, P2.normalize(), PO.set(0.9, -0.5, -0.25)); p.curl(S, 0.92, 0.78); }
  p.prop(a1, T4.copy(d).negate(), propZ || T2.set(0, 0, 1));
}
const C = {
  idle, sit, sleep, wake,
  turn: loco, loco,
  laugh(p, t, a) { const c = sin(t * 11), k = 0.6 + 0.4 * sin(t * 0.9), b = pulse(cyc(t, 5), 2.2, 4.4, 0.5); if (a.seated) sit(p, t, a, { lean: 0.05 + 0.2 * b }); else stance(p, t, a, { lean: 0.02 + 0.3 * b, crouch: 0.012 + 0.02 * b }); p.add(B.chest, -0.1 * (1 - b) + 0.025 * c * k, 0, 0.02 * c); p.add(B.head, -0.16 * (1 - b) + 0.03 * c, 0, 0.04 * sin(t * 1.3)); p.torso(); H(p, 'R', 0.0, -0.13, 0.15 + 0.004 * c, -0.95, 0.12, 0, 0, 0, -1, 0.9, -0.6, 0.1); p.curl('R', 0.25, 0.1); if (!a.seated) { rest(p, 'L', a, t); p.mix('L', b, () => { p.at(B.shinL, p.D.hipX, p.D.hipY - p.D.thigh, p.D.legR(0.5) + 0.02, T1); p.grip('L', T1, F1.set(-0.2, -0.9, 0.3), P1.set(0, -0.2, -1)); }); } },
  hug(p, t, a) {
    const m = a.meet, d = m ? m.z / p.s : 0;
    if (m) { // a real partner: arms round the back when close, else hands on the shoulders; heads pass on opposite sides
      const far = smooth(0.36, 0.5, d), k = smooth(0, 0.5, t), pat = Math.max(0, sin(t * 7)) * 0.012; stance(p, t, a, { lean: lerp(0.1, 0.12, far), width: 1.2 }); p.add(B.head, 0.02, 0.22 * (1 - far), 0.14); p.torso();
      for (const S of ['L', 'R']) { const g = S === 'L' ? 1 : -1, x = lerp(0.05, 0.17, far) + g * m.x / p.s, z = Math.min(0.46, lerp(d + 0.1, d - 0.03, far)); H(p, S, lerp(0.3, x, k), (S === 'L' ? 0.05 : -0.03) + 0.05 * far, lerp(0.2, z, k) - pat, lerp(-0.8, -0.15, far), 0.12, lerp(-0.1, 0.9, far), lerp(-0.2, -0.95, far), 0, lerp(-0.95, -0.2, far), 1, -0.2, 0.2); }
      p.curl('L', 0.22, 0).curl('R', 0.22, 0); return;
    }
    stance(p, t, a, { lean: 0.16, width: 1.2 }); const k = smooth(0, 0.5, t), pat = Math.max(0, sin(t * 7)) * 0.02; p.add(B.head, 0, 0.32, 0.12); p.torso(); H(p, 'L', lerp(0.3, -0.02, k), 0.03, 0.31 + pat, -0.8, 0.1, 0.35 - 0.5 * k, -0.2, 0, -0.95, 1, -0.2, 0.2); H(p, 'R', lerp(0.3, 0.0, k), -0.06, 0.3, -0.8, 0.1, 0.35 - 0.5 * k, -0.2, 0, -0.95, 1, -0.2, 0.2); p.curl('L', 0.2, 0).curl('R', 0.2, 0); },
  cheer(p, t, a) { const c = cyc(t * 1.75, 1), j = Math.max(0, sin(c * PI * 2 - 0.9)) * 0.1, cr = Math.max(0, -sin(c * PI * 2 - 0.9)) * 0.05, D = p.D; p.hips(0, j - cr - 0.008, 0, 0, 0.06 * sin(t * 2.1), 0); p.back(-0.06 + cr * 1.5, 0.05 * sin(t * 3), 0.03 * sin(t * 5.5)); p.head(-0.14, 0, 0.05 * sin(t * 5.5)).torso(); const lf = j * p.s; for (const [S, g] of [['L', 1], ['R', -1]]) { p.foot(S, g * D.hipX * 1.35, D.ank + lf * 0.92, -0.02 * lf, lf * 5, 0.2, 0); p.clav(S, 0.35, 0); p.ch(g * (0.42 + 0.03 * sin(t * 11 + g)), 0.3 + 0.04 * sin(t * 11), 0.09, T1); p.grip(S, T1, F1.set(g * 0.4, 1, 0.05), P1.set(-g * 0.35, 0.1, 0.9), PO.set(g * 0.2, -1, -0.1)); p.curl(S, 0.25 + 0.3 * j * 10, 0.2); } },
  dance(p, t, a) { // three phrases, 8 beats each
    const bpm = 2.05, b = t * bpm, ph = Math.floor(b / 8 + a.seed) % 3, k = b * PI, D = p.D, s = p.s, bn = Math.abs(sin(k)), sd = sin(k * 0.5); 
    if (ph === 0) { p.hips(0.045 * sd, -0.035 + 0.03 * bn, 0, 0.03, 0.18 * sd, 0.09 * sd); p.back(0.03, -0.22 * sd, -0.13 * sd); p.head(0.05 * bn, 0.1 * sd, 0.08 * sd).torso(); for (const [S, g] of [['L', 1], ['R', -1]]) { const up2 = Math.max(0, -sd * g); p.foot(S, g * D.hipX * 1.6, D.ank + 0.018 * up2 * s, 0, 0.5 * up2, 0.25, 0.3 * up2); H(p, S, 0.15 + 0.03 * sd * g, 0.02 + 0.05 * sd * g, 0.2, 0.0, 0.55, 0.8, -0.8, 0, 0.2); p.curl(S, 0.75, 0.6); } }
    else if (ph === 1) { p.hips(0.02 * sd, -0.03 + 0.028 * bn, 0, 0, 0.35 * sin(k * 0.25), 0.05 * sd); p.back(-0.05, 0.12 * sd, -0.07 * sd); p.head(-0.08, 0, 0.12 * sd).torso(); for (const [S, g] of [['L', 1], ['R', -1]]) { const u = Math.max(0, sin(k * 0.5 + (g > 0 ? 0 : PI))); p.foot(S, g * D.hipX * 1.35, D.ank + 0.08 * u * s, 0.07 * u * s, 0.25 * u, 0.15); p.clav(S, 0.3, 0); p.ch(g * 0.19 + 0.06 * sin(k * 0.5), 0.34 + 0.04 * sin(k + g), 0.06, T1); p.grip(S, T1, F1.set(g * 0.2 + 0.3 * sd, 1, 0.1), P1.set(-g * 0.4, 0, 0.9), PO.set(1, 0, 0.1)); p.curl(S, 0.15, 0.05); } }
    else { const r = sin(k * 0.5); p.hips(0.03 * r, -0.05 + 0.035 * bn, 0, 0.06, 0.4 * r, 0); p.back(0.05, -0.5 * r, 0); p.head(0, 0.15 * r, 0.03 * r).torso(); for (const [S, g] of [['L', 1], ['R', -1]]) { p.foot(S, g * D.hipX * 1.5, D.ank + 0.012 * bn * s, 0.03 * r * g * s, 0.25 * bn, 0.2 + 0.4 * r * g); H(p, S, 0.13, -0.05 + 0.04 * bn, 0.19 - 0.1 * r * g, -0.1, 0.1, 0.95, -0.9, -0.2, 0); p.curl(S, 0.85, 0.6); } }
  },
  stretch(p, t, a) { const c = cyc(t, 7.4), u = pulse(c, 0.2, 3.2, 0.7), sd = pulse(c, 3.7, 7.2, 0.6), w = sin((c - 3.7) * 1.8) * sd; stance(p, t, a, { width: 1.5, crouch: 0.0, sway: 0.2 }); p.add(B.spine, -0.12 * u, 0, -0.16 * w); p.add(B.chest, -0.16 * u, 0, -0.2 * w); p.add(B.head, -0.22 * u, 0, -0.1 * w); p.torso(); for (const [S, g] of [['L', 1], ['R', -1]]) { rest(p, S, a, t); p.mix(S, u, () => { p.clav(S, 0.4, 0); p.ch(g * (0.37 + 0.01 * sin(t * 3)), 0.36, 0.0, T1); p.grip(S, T1, p.dirC(g * 0.25, 1, 0, F1), p.dirC(-g * 0.4, 0, 1, P1), PO.set(1, -0.3, -0.1)); }); p.mix(S, sd, () => p.hipHand(S, 1)); if (w * g > 0.02) p.mix(S, Math.min(1, w * g * 1.3), () => { p.clav(S, 0.4, 0); p.ch(g * 0.32, 0.42, 0.02, T1); p.grip(S, T1, p.dirC(-g * 0.35, 1, 0, F1), p.dirC(-g, -0.2, 0, P1), PO.set(1, 0, -0.1)); }); p.curl(S, 0.2, 0.1); } },
  rest(p, t, a) { if (a.seated) { sit(p, t, a, { lean: -0.16, z: -0.02 }); p.add(B.head, -0.1, 0, 0.06 * sin(t * 0.4)); p.torso(); return; } stance(p, t, a, { lean: -0.03, width: 1.35, stagger: 0.03 }); O.behind(p, t, a); },
  pickup(p, t, a) { const k = Math.min(1, t / 1.5), d = pulse(k, 0.02, 0.98, 0.42); stance(p, t, a, { crouch: 0.2 * d, lean: 0.95 * d, stagger: 0.05 * d, width: 1.5, sway: 0.2 }); rest(p, 'L', a, t); p.arm('R', 0.1, 0.15, 0.2, 0.3).curl('R', 0.3); p.mix('R', d, () => p.grip('R', T1.set(-0.05 * p.s, 0.09 * p.s, 0.25 * p.s), F1.set(0.1, -0.9, 0.35), P1.set(0.5, -0.2, -0.8))); p.curl('R', lerp(0.15, 0.85, smooth(0.45, 0.55, k)), 0.5); p.mix('L', d * 0.8, () => p.grip('L', T1.set(p.D.hipX, p.D.hipY * 0.72, 0.16 * p.s), F1.set(-0.2, -0.5, 0.8), P1.set(0, -0.9, -0.4))); },
  cook(p, t, a) { // stir the pot, taste, shake the pan
    const c = cyc(t, 10), ta = pulse(c, 6.2, 8.4, 0.5), r = t * 4.2; stance(p, t, a, { lean: 0.12, nod: 0.12 * (1 - ta) }); p.add(B.chest, 0, 0.03 * sin(r), 0); p.torso(); p.clav('R'); p.ch(-0.05 + 0.032 * cos(r) * (1 - ta), 0.02, 0.27 + 0.026 * sin(r) * (1 - ta), T2); p.mouth(T3, 0.05); T3.x -= 0.09 * p.s; T3.y -= 0.02; T1.lerpVectors(T2, T3, ta); p.dirC(0.75 , -0.1, 0.35, F1); p.dirC(0.1, -0.75 , -0.5, P1); p.grip('R', T1, F1, P1, PO.set(0.95, -0.3, 0)); tool(p); H(p, 'L', 0.12, -0.05 + 0.006 * Math.max(0, sin(t * 8)) * pulse(c, 2, 4, 0.3), 0.24, 0, -0.15, 1, -0.4, -0.7, 0); p.curl('L', 0.75, 0.5); },
  wash(p, t, a) { const c = cyc(t, 6), f = pulse(c, 3.4, 5.6, 0.4), r = t * 9; stance(p, t, a, { lean: 0.2 + 0.18 * f, nod: 0.1 }); for (const [S, g] of [['L', 1], ['R', -1]]) { H(p, S, 0.022, -0.03 + 0.012 * sin(r) * g, 0.25 + 0.016 * cos(r) * g, -0.3, -0.15, 0.95, -0.95, -0.1, 0); p.curl(S, 0.35, 0.15); if (f > 0.01) p.mix(S, f, () => { p.mouth(T1, 0.045); T1.x += g * 0.05 * p.s; T1.y += (0.045 + 0.02 * sin(t * 8)) * p.s; p.grip(S, T1, F1.set(-g * 0.25, 0.95, 0.05), P1.set(0, 0, -1), PO.set(0.8, -0.7, 0.4)); }); } },
  water(p, t, a) { const w = sin(t * 0.9); stance(p, t, a, { lean: 0.14, twist: 0.22 * w, nod: 0.14 }); H(p, 'R', 0.05, -0.06, 0.24, -0.1, -0.15 , 0.95, -0.95, 0, -0.1); tool(p); H(p, 'L', 0.0, -0.06, 0.265, -0.6, 0.1, 0.7, -0.3, 0.7, -0.4); p.curl('L', 0.4, 0.2); p.handM('R', M); T1.setFromMatrixPosition(M); p.prop(T1, p.dirC(0, 0.86, -0.42 - 0.06 * sin(t * 3), F1), p.dirC(0, 0.42, 0.9, P1)); },
  dig(p, t, a) { const c = cyc(t * 0.52, 1), dn = smooth(0.05, 0.28, c) * smooth(0.55, 0.38, c), th = pulse(c, 0.46, 0.86, 0.16); stance(p, t, a, { crouch: 0.07 * dn + 0.03, lean: 0.35 + 0.32 * dn - 0.25 * th, twist: 0.65 * th, stagger: 0.09, width: 1.5, sway: 0.2 }); const s = p.s; T2.set(lerp(-0.05, 0.02, th), 0.72 - 0.17 * dn + 0.02 * th, lerp(0.14, 0.18, dn)).multiplyScalar(s); T3.set(lerp(0.04, 0.42, th), 0.02 - 0.06 * dn + 0.36 * th, lerp(0.5, 0.42, th)).multiplyScalar(s); twoHand(p, v(T2.x, T2.y, T2.z), v(T3.x, T3.y, T3.z), 'R', 0.06, 0.48); },
  sweep(p, t, a) { const k = sin(t * 2.7), s = p.s; stance(p, t, a, { lean: 0.14, twist: 0.3 * k, stagger: 0.05, width: 1.45, sway: 0.2, nod: 0.1 }); twoHand(p, v((0.03 + 0.03 * k) * s, 0.86 * s, 0.2 * s), v((-0.12 + 0.26 * k) * s, 0.0, (0.46 + 0.03 * cos(t * 5.4)) * s), 'L', 0.1, 0.42); },
  hammer(p, t, a) { const c = cyc(t * 1.45, 1), u = c < 0.62 ? smooth(0, 0.62, c) : 1 - Math.pow(sat((c - 0.62) / 0.14), 2), hit = pulse(c, 0.74, 0.9, 0.05); stance(p, t, a, { crouch: 0.045, lean: 0.24 - 0.12 * u, twist: -0.12 * u, stagger: 0.05, width: 1.5, nod: 0.12 }); p.clav('R', 0.2 * u, 0); p.ch(-0.09 - 0.17 * u, -0.06 + 0.2 * u + 0.006 * hit, 0.27 - 0.09 * u, T1); p.grip('R', T1, p.dirC(0.12, -0.75 + 0.6 * u, 0.65 + 0.3 * u, F1), p.dirC(1, 0, -0.1, P1), PO.set(0.9, -0.4, -0.2)); tool(p); H(p, 'L', 0.035, -0.075, 0.285, -0.45, -0.3, 0.8, -0.5, -0.4, -0.4); p.curl('L', 0.62, 0.5); },
  saw(p, t, a) { const k = sin(t * 5.2); stance(p, t, a, { crouch: 0.04, lean: 0.34 + 0.04 * k, twist: 0.12 * k, stagger: 0.08, width: 1.6, nod: 0.1 }); H(p, 'R', 0.05, -0.09 - 0.018 * k, 0.22 + 0.055 * k, 0.05, -0.25, 0.95, -0.95, 0, 0); tool(p); p.handM('R', M); T1.setFromMatrixPosition(M); p.prop(T1, p.dirC(0, 0.95, 0.3, F1), p.dirC(0, -0.3, 0.95, P1)); H(p, 'L', 0.13, -0.11, 0.24, -0.1, -0.3, 0.9, -0.1, -1, 0); p.curl('L', 0.3, 0.2); },
  fish(p, t, a) { // hold the rod; now and then a bite and a pull
    const c = cyc(t + a.seed * 5, 14), bite = pulse(c, 10, 12.6, 0.35), o = { lean: 0.03 - 0.16 * bite, crouch: 0.02 * bite }; a.seated ? sit(p, t, a, o) : stance(p, t, a, { ...o, width: 1.5 }); p.torso(); const j = bite * 0.01 * sin(t * 17); H(p, 'R', 0.03, -0.09 + 0.05 * bite + j, 0.2, -0.1, 0.1, 0.95, -0.9, -0.15, 0); tool(p); H(p, 'L', -0.0, -0.03 + 0.07 * bite + j, 0.265, -0.35, 0.1, 0.85, -0.6, 0.6, 0); p.curl('L', 0.85, 0.7); if (bite > 0.3) p.r(B.handL, 0, 0, 0.2 * sin(t * 12)); p.handM('R', M); T1.setFromMatrixPosition(M); p.prop(T1, p.dirC(0.02, 0.5 + 0.55 * bite + j, 0.87, F1), p.dirC(0, -0.87, 0.5, P1)); },
  repair(p, t, a) { const c = cyc(t, 6.5), l = pulse(c, 4.4, 6.2, 0.4), k = sin(t * 4.4) * (1 - l); stance(p, t, a, { crouch: 0.13, lean: 0.4 - 0.2 * l, twist: 0.08 * k, stagger: 0.09, width: 1.7, nod: 0.05 }); H(p, 'R', 0.05, 0.0 + 0.035 * k, 0.28, -0.1, 0.1 + 0.4 * k, 0.9, -0.85, -0.4, 0); tool(p); H(p, 'L', 0.09, 0.0, 0.265, -0.35, 0.1, 0.9, -0.6, -0.5, 0); p.curl('L', 0.5, 0.4); if (l > 0.01) p.mix('R', l, () => { p.S(-0.55, 0.42, 0.03, T1); p.grip('R', T1, F1.set(0.75, 0.55, 0.1), P1.set(0, -0.3, -1), PO.set(1, -0.1, 0.2)); }); },
  examine(p, t, a) { const c = cyc(t, 8), w = pulse(c, 0.4, 4, 0.5); stance(p, t, a, { lean: 0.16, nod: 0.1 + 0.12 * w }); H(p, 'L', 0.05, -0.02, 0.215, -0.45, 0.45, 0.7, -0.2, 0.72, -0.55); p.curl('L', 0.3, 0.25); H(p, 'R', 0.09, -0.01, 0.26, -0.15, 0.1, 0.95, -0.7, -0.7, 0); if (w > 0.01) p.mix('R', w, () => H(p, 'R', -0.03 + 0.015 * sin(t * 7), 0.015 + 0.008 * sin(t * 11), 0.238, -0.7, -0.25, 0.5, -0.1, -0.7, -0.6)); p.curl('R', 0.55, 0.5); },
  paint(p, t, a) { const c = cyc(t, 6.2), d = pulse(c, 4.4, 5.8, 0.35), k = t * 2.3; (a.seated ? sit : stance)(p, t, a, { lean: 0.04, twist: -0.06, width: 1.4 }); p.add(B.head, 0, 0.06 * sin(t * 0.7), 0.1 * sin(t * 0.5)); p.torso(); H(p, 'L', 0.11, -0.04, 0.2, -0.35, 0.05, 0.85, 0, 1, -0.1); p.curl('L', 0.25, 0.1); H(p, 'R', 0.06 + 0.055 * sin(k), 0.1 + 0.05 * sin(k * 1.7), 0.29, -0.15, -0.35, 0.9, -0.9, -0.2, 0); if (d > 0.01) p.mix('R', d, () => H(p, 'R', -0.07, 0.01 + 0.01 * sin(t * 9), 0.23, -0.75, -0.2, 0.5, 0, -0.8, -0.3)); p.curl('R', 0.72, 0.65); },
  guitar(p, t, a) { const s2 = sin(t * 9.2), ch = Math.floor(t / 1.75) % 4; if (a.seated) sit(p, t, a, { arms: false }); else stance(p, t, a, { width: 1.45, stagger: 0.03, side: 0.012 * sin(t * 2.3) }); p.add(B.chest, 0.04, 0.02 * sin(t * 2.3), 0.03 * sin(t * 2.3)); p.add(B.head, 0.09 + 0.05 * sin(t * 4.6), 0.18, 0.06 * sin(t * 2.3)); p.torso(); p.ch(-0.02, a.seated ? -0.09 : -0.1, 0.19, T1); p.dirC(0.93, 0.36, 0.06, F1); p.prop(T1, F1, p.dirC(0, 0.05, 1, P1)); const at = (d, h, z, o) => p.ch(-0.02 + 0.93 * d - 0.36 * h, (a.seated ? -0.09 : -0.1) + 0.36 * d + 0.93 * h, 0.19 + z, o); p.clav('R'); at(-0.02, 0.03 + 0.03 * s2, 0.065, T2); p.grip('R', T2, p.dirC(0.75, -0.35 - 0.2 * s2, 0.05, F1), p.dirC(0.05, 0.1, -1, P1), PO.set(1, 0.1, 0.1)); p.curl('R', 0.45, 0.3); p.clav('L'); at([0.27, 0.3, 0.24, 0.29][ch] , -0.02, 0.02, T2); p.grip('L', T2, p.dirC(-0.15, 0.65, 0.6, F1), p.dirC(-0.5, 0.35, -0.8, P1), PO.set(0.9, -0.8, 0)); p.curl('L', 0.7 + 0.1 * (ch % 2), 0.25); },
  swing(p, t, a) { // on the swing: pump with the legs, hands on the ropes
    const k = sin(t * 2.2 + a.swing), D = p.D; sit(p, t, a, { arms: false, z: 0 }); p.r(B.hips, -0.14 - 0.22 * k, 0, 0); p.back(0.06 + 0.12 * k, 0, 0); p.head(0.02 + 0.14 * k, 0, 0).torso(); for (const [S, g] of [['L', 1], ['R', -1]]) { p.r(g > 0 ? B.thighL : B.thighR, -1.36 + 0.1 * k, 0, 0); p.r(g > 0 ? B.shinL : B.shinR, 0.95 - 0.75 * k, 0, 0); p.r(g > 0 ? B.footL : B.footR, 0.2, 0, 0); p.clav(S, 0.12, 0); p.getP(B.chest, T2); p.grip(S, T1.set(g * (D.shX + 0.075 * p.s), T2.y + 0.17 * p.s, 0.055 * p.s), F1.set(-g * 0.2, 0.25, 0.8), P1.set(-g, 0, 0), PO.set(0.7, -0.9, 0)); p.curl(S, 0.92, 0.8); } },
  slide(p, t, a) { sit(p, t, a, { arms: false, lean: -0.24 }); for (const [S, g] of [['L', 1], ['R', -1]]) { p.r(g > 0 ? B.thighL : B.thighR, -1.2, 0, g * 0.12); p.r(g > 0 ? B.shinL : B.shinR, 0.12, 0, 0); p.r(g > 0 ? B.footL : B.footR, -0.1, 0, 0); p.clav(S, 0.35, 0); p.ch(g * (0.22 + 0.02 * sin(t * 9)), 0.34 + 0.02 * sin(t * 8 + g), 0.02, T1); p.grip(S, T1, F1.set(g * 0.3, 1, 0), P1.set(0, 0, 1), PO.set(1, 0, 0)); p.curl(S, 0.05, 0); } },
  play(p, t, a) { // hopscotch-like hops, ball throw, clapping
    const b = Math.floor(t / 3.2 + a.seed * 3) % 3, u = cyc(t, 3.2); if (b === 0) { const h = Math.abs(sin(t * 6.2)), D = p.D, s = p.s, lg = Math.floor((t * 6.2) / PI) % 2; p.hips(0, -0.02 + 0.09 * h, 0, 0.02, 0.1 * sin(t * 3.1), 0); p.back(0.04, 0, 0.05 * sin(t * 6.2)); p.head(-0.03, 0, 0).torso(); for (const [S, g] of [['L', 1], ['R', -1]]) { const on = lg === (g > 0 ? 0 : 1); p.foot(S, g * D.hipX, D.ank + (0.085 * h + (on ? 0 : 0.12)) * s, on ? 0 : -0.1 * s, on ? 0.4 * h : 0.9, 0.05); p.clav(S, 0.1, 0); p.arm(S, 0.1, 0.75 + 0.25 * h, 0.2, 0.7).curl(S, 0.2); } }
    else if (b === 1) { const c = Math.abs(sin(t * 5)); stance(p, t, a, { crouch: 0.02 * c }); for (const S of ['L', 'R']) { H(p, S, 0.012 + 0.07 * c, 0.05, 0.22, -0.2, 0.55, 0.75, -1, 0, 0); p.curl(S, 0.08, 0); } p.add(B.head, 0, 0, 0.08 * sin(t * 5)); }
    else { const k = pulse(u, 0.4, 2.0, 0.4); stance(p, t, a, { crouch: 0.05 * (1 - k), lean: 0.1 * (1 - k) }); for (const S of ['L', 'R']) { H(p, S, 0.1, -0.06 + 0.28 * k, 0.22, -0.1, 0.5 + 0.3 * k, 0.7, -0.4, 0.7, -0.1); p.curl(S, 0.15, 0); } p.add(B.head, -0.25 * k, 0, 0); } },
  pet(p, t, a) { const c = sin(t * 3); stance(p, t, a, { crouch: 0.3, lean: 0.55, stagger: 0.1, width: 1.5, sway: 0.2, nod: 0.1 }); p.clav('R', 0, 0.2); p.grip('R', T1.set((-0.02 + 0.035 * c) * p.s, 0.33 * p.s, (0.42 + 0.02 * cos(t * 3)) * p.s), F1.set(0.15, -0.3, 0.9), P1.set(0, -1, -0.2)); p.curl('R', 0.25 + 0.1 * c, 0.1); p.clav('L'); p.at(B.shinL, p.D.hipX, p.D.hipY - p.D.thigh, p.D.legR(0.5) + 0.02, T1); p.grip('L', T1, F1.set(-0.4, -0.5, 0.6), P1.set(0, -0.8, -0.5)); p.curl('L', 0.3, 0.1); },
};
const M = new THREE.Matrix4();

/** name → base clip (b), overlay (o), default prop, flags. Missing base = idle/sit/walk chosen by the actor. */
export const ANIMS = {
  idle: {}, walk: {}, fastwalk: {}, run: {}, umbrella_walk: { umbrella: true }, sit: { seat: 1 }, sit_talk: { seat: 1, o: O.talk, talk: 1 }, sit_eat: { seat: 1, o: O.eat, prop: 'spoon', prop2: 'bowl', face: 'chew' }, sit_read: { seat: 1, o: O.read, prop: 'book' }, sit_phone: { seat: 1, o: O.phone, prop: 'phone' },
  lie: { b: sleep, lie: 1 }, sleep: { b: C.sleep, lie: 1 }, wake: { b: C.wake, lie: 1 }, eat: { o: O.eat, prop: 'spoon', prop2: 'bowl', face: 'chew' }, drink: { o: O.drink, prop: 'cup' }, talk: { o: O.talk, talk: 1 }, gesture: { o: O.gesture, talk: 1 }, argue: { o: O.argue, talk: 1, emo: 'angry' }, laugh: { b: C.laugh, emo: 'laugh' },
  wave: { o: O.wave, emo: 'happy' }, phone: { o: O.phone, prop: 'phone' }, read: { o: O.read, prop: 'book' }, knock: { o: O.knock }, pickup: { b: C.pickup, once: 1.5 }, carry: { o: O.carry, prop: 'box' }, carry_walk: { o: O.carry, prop: 'box' }, cheer: { b: C.cheer, emo: 'laugh' }, dance: { b: C.dance, emo: 'happy' }, hug: { b: C.hug, emo: 'love' },
  rest: { b: C.rest }, stretch: { b: C.stretch }, cook: { b: C.cook, prop: 'ladle' }, wash: { b: C.wash }, water: { b: C.water, prop: 'wateringcan' }, dig: { b: C.dig, prop: 'shovel' }, hammer: { b: C.hammer, prop: 'hammer' }, saw: { b: C.saw, prop: 'saw' }, sweep: { b: C.sweep, prop: 'broom' }, type: { seat: 1, o: O.type }, fish: { b: C.fish, prop: 'rod' }, repair: { b: C.repair, prop: 'wrench' }, sell: { o: O.sell, talk: 0.4 }, teach: { o: O.teach, prop: 'pointer', prop2: 'book', talk: 1 }, examine: { b: C.examine, prop: 'pen', prop2: 'clipboard' }, paint: { b: C.paint, prop: 'brush', prop2: 'palette' }, guitar: { b: C.guitar, prop: 'guitar', emo: 'happy' }, chess: { seat: 1, o: O.chess }, swing: { b: C.swing, seat: 1, emo: 'happy' }, slide: { b: C.slide, seat: 1, emo: 'laugh' }, play: { b: C.play, emo: 'happy' }, pet: { b: C.pet, emo: 'happy' },
};
/** what to do with the free right hand when only a prop is known */
export const HOLD = { mayor_cane: O.cane, phone: O.phone, cup: O.hold, plate: O.tray, tray: O.tray, book: O.read, bag: O.hang, basket: O.hang, wateringcan: O.hang, box: O.carry, broom: O.hold, hammer: O.hang, wrench: O.hang, rod: O.hold, brush: O.hold, flowers: O.hold, ball: O.carry, leash: O.hold, clipboard: O.hang, guitar: null, bowl: O.tray, palette: O.tray, sandwich: O.hold, shovel: O.hold, saw: O.hang, ladle: O.hang, spoon: O.hold };
/** idle fidgets: [clip, seconds, who] */
export const FIDGETS = [[O.scratch, 2.7], [O.hipsHands, 5.5], [O.behind, 7], [O.crossed, 6.5], [O.watch, 2.7]];
export const OVER = O;
