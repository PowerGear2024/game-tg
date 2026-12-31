/** Pose authoring helpers on top of Fk: Euler setters, two-bone IK for arms and legs, hand orientation, frame-space targets. */
import * as THREE from 'three';
import { B, NB, Fk } from './rig.js';

const V = THREE.Vector3, Qt = THREE.Quaternion;
const S = { L: { clav: B.clavL, arm: B.armL, fore: B.foreL, hand: B.handL, fing: B.fingL, fing2: B.fing2L, thumb: B.thumbL, thigh: B.thighL, shin: B.shinL, foot: B.footL, toe: B.toeL, sg: 1 }, R: { clav: B.clavR, arm: B.armR, fore: B.foreR, hand: B.handR, fing: B.fingR, fing2: B.fing2R, thumb: B.thumbR, thigh: B.thighR, shin: B.shinR, foot: B.footR, toe: B.toeR, sg: -1 } };
export const SIDE = S;
const eu = new THREE.Euler(), q0 = new Qt(), q1 = new Qt(), q2 = new Qt(), A = new V(), K = new V(), T = new V(), dir = new V(), pv = new V(), X = new V(), Y = new V(), Z = new V(), v0 = new V(), v1 = new V(), m4 = new THREE.Matrix4();

export class Pose extends Fk {
  constructor(D) { super(D); this.propM = new THREE.Matrix4(); this.propSet = false; this.s = D.s; this.seat = 0; }
  reset() { const q = this.q; q.fill(0); for (let i = 3; i < q.length; i += 4) q[i] = 1; this.t.fill(0); this.sy.fill(1); this.propSet = false; }

  /** yaw(y)·pitch(x)·roll(z) */
  r(b, x = 0, y = 0, z = 0) { eu.set(x, y, z, 'YXZ'); q0.setFromEuler(eu); const i = b * 4, q = this.q; q[i] = q0.x; q[i + 1] = q0.y; q[i + 2] = q0.z; q[i + 3] = q0.w; return this; }
  /** multiply an extra local rotation */
  add(b, x = 0, y = 0, z = 0) { eu.set(x, y, z, 'YXZ'); q0.setFromEuler(eu); const i = b * 4, q = this.q; q1.set(q[i], q[i + 1], q[i + 2], q[i + 3]).multiply(q0); q[i] = q1.x; q[i + 1] = q1.y; q[i + 2] = q1.z; q[i + 3] = q1.w; return this; }
  hips(x, y, z, rx = 0, ry = 0, rz = 0) { const s = this.s; this.t[0] = x * s; this.t[1] = y * s; this.t[2] = z * s; return this.r(B.hips, rx, ry, rz); }
  back(x = 0, y = 0, z = 0) { this.r(B.spine, x * 0.5, y * 0.45, z * 0.5); return this.r(B.chest, x * 0.5, y * 0.55, z * 0.5); }
  head(x = 0, y = 0, z = 0) { this.r(B.neck, x * 0.4, y * 0.4, z * 0.4); return this.r(B.head, x * 0.6, y * 0.6, z * 0.6); }
  torso() { this.range(B.hips, B.head); this.bone(B.clavL); this.bone(B.clavR); return this; }
  clav(side, up = 0, fwd = 0) { const b = S[side]; this.r(b.clav, 0, -b.sg * fwd, b.sg * up); this.bone(b.clav); return this; }

  /** arm by angles: swing forward, abduct, twist inwards, elbow bend, wrist */
  arm(side, sw = 0, ab = 0.12, tw = 0, el = 0.2, wr = 0) {
    const b = S[side], g = b.sg; eu.set(-sw, 0, g * ab, 'XZY'); q0.setFromEuler(eu); q1.setFromAxisAngle(Y.set(0, 1, 0), -g * tw); q0.multiply(q1);
    this.setq(b.arm, q0); this.r(b.fore, -el, 0, 0); this.r(b.hand, -wr * 0.3, 0, -g * wr); return this;
  }
  side(s) { return S[s]; }
  setq(b, q) { const i = b * 4, a = this.q; a[i] = q.x; a[i + 1] = q.y; a[i + 2] = q.z; a[i + 3] = q.w; }
  getQ(b, out) { const i = b * 4, a = this.Q; return out.set(a[i], a[i + 1], a[i + 2], a[i + 3]); }
  getP(b, out) { const i = b * 3, a = this.P; return out.set(a[i], a[i + 1], a[i + 2]); }

  /** two-bone IK. bend = +1 arm, -1 leg; returns reach error */
  ik(b0, b1, b2, L1, L2, tx, ty, tz, px, py, pz, bend, stretch = 1) {
    this.q[b0 * 4] = this.q[b0 * 4 + 1] = this.q[b0 * 4 + 2] = 0; this.q[b0 * 4 + 3] = 1; this.bone(b0); this.getP(b0, A);
    dir.set(tx, ty, tz).sub(A); let d = dir.length() || 1e-4; const full = (L1 + L2) * 0.998, err = d - full; dir.multiplyScalar(1 / d); let k = 1;
    if (stretch > 1 && d > full * 0.965) { const a0 = full * 0.965, w = full - a0, de = full - w * Math.exp(-(d - a0) / w); k = Math.min(stretch, d / de); d = Math.min(d, de * k); } else if (err > 0) d = full; // soft knee
    L1 *= k; L2 *= k; this.sy[b0] = this.sy[b1] = k;
    d = Math.max(d, bend > 0 ? Math.sqrt(L1 * L1 + L2 * L2 - 1.56 * L1 * L2) : Math.abs(L1 - L2) + 0.02 * L1 + 1e-4); // the elbow closes to 141° at most
    const c = Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d))), s = Math.sqrt(1 - c * c);
    pv.set(px, py, pz); pv.addScaledVector(dir, -pv.dot(dir)); if (pv.lengthSq() < 1e-6) pv.set(0, 0, bend < 0 ? 1 : -1).addScaledVector(dir, -dir.z * (bend < 0 ? 1 : -1)); pv.normalize();
    K.copy(A).addScaledVector(dir, c * L1).addScaledVector(pv, s * L1); T.copy(A).addScaledVector(dir, d);
    Y.subVectors(A, K).normalize(); Z.copy(pv).multiplyScalar(-bend); Z.addScaledVector(Y, -Z.dot(Y)).normalize(); X.crossVectors(Y, Z);
    m4.makeBasis(X, Y, Z); q1.setFromRotationMatrix(m4); this.setLocal(b0, q1);
    Y.subVectors(K, T).normalize(); Z.crossVectors(X, Y).normalize(); m4.makeBasis(X, Y, Z); q1.setFromRotationMatrix(m4); this.setLocal(b1, q1);
    this.bone(b2); return err;
  }
  /** set a bone's world rotation */
  setLocal(b, qw) { const p = PAR[b]; this.getQ(p, q2).invert().multiply(qw); this.setq(b, q2); this.bone(b); }

  /** wrist to a model-space point; pole = where the elbow points */
  reach(side, x, y, z, px = 0.45, py = -0.75, pz = -0.5) { const b = S[side]; this.bone(b.clav); this.sy[b.arm] = 1; return this.ik(b.arm, b.fore, b.hand, this.D.upper, this.D.fore, x, y, z, px * b.sg, py, pz, 1); }
  /** orient the hand: fingers along f, palm facing p (model space). The forearm shares the twist through its helper bone. */
  aim(side, fx, fy, fz, px, py, pz) {
    const b = S[side], g = b.sg; Y.set(-fx, -fy, -fz).normalize(); X.set(-px * g, -py * g, -pz * g); X.addScaledVector(Y, -X.dot(Y)).normalize(); Z.crossVectors(X, Y); m4.makeBasis(X, Y, Z); q1.setFromRotationMatrix(m4);
    this.setLocal(b.hand, q1); return this;
  }
  /** palm centre to a point with an orientation */
  grip(side, tgt, f, p, pole = DOWN) { const H = this.D.hand; v1.copy(f).normalize(); const x = tgt.x - v1.x * H * 0.47 - p.x * H * 0.17, y = tgt.y - v1.y * H * 0.47 - p.y * H * 0.17, z = tgt.z - v1.z * H * 0.47 - p.z * H * 0.17; this.reach(side, x, y, z, pole.x, pole.y, pole.z); return this.aim(side, f.x, f.y, f.z, p.x, p.y, p.z); }
  /** wrist: ±60° swing, ±80° forearm turn */
  wrist(side) {
    const i = S[side].hand * 4, q = this.q; let x = q[i], y = q[i + 1], z = q[i + 2], w = q[i + 3]; if (w < 0) { x = -x; y = -y; z = -z; w = -w; } const l = Math.hypot(y, w); let a = l < 1e-4 ? 0 : 2 * Math.atan2(y, w); const tw = (this.tw ||= { L: 0, R: 0 }); if (Math.abs(a - tw[side]) > Math.PI && Math.abs(a) > 1.4 && Math.abs(a) > 2.2) a += a < 0 ? 2 * Math.PI : -2 * Math.PI; // no flip through the back
    const c = Math.cos(a / 2), s = Math.sin(a / 2); let sx = x * c + z * s, sz = z * c - x * s, sw = l; a = tw[side] = Math.max(-1.4, Math.min(1.4, a)); const m = Math.hypot(sx, sz); if (m > 0.5) { sx *= 0.5 / m; sz *= 0.5 / m; sw = 0.866; }
    const c2 = Math.cos(a / 2), s2 = Math.sin(a / 2); q[i] = sx * c2 - sz * s2; q[i + 1] = sw * s2; q[i + 2] = sz * c2 + sx * s2; q[i + 3] = sw * c2; this.bone(S[side].hand); return this;
  }

  /** signed distance to head+hair+hat; N = way out */
  headSD(p) {
    const D = this.D, j = B.head * 3, H = D.halo; this.getQ(B.head, q0); L1.set(p.x - this.P[j], p.y - this.P[j + 1], p.z - this.P[j + 2]).applyQuaternion(q2.copy(q0).invert()); L1.x += D.bind[j]; L1.y += D.bind[j + 1] - D.cY; L1.z += D.bind[j + 2] - D.cZ;
    const r = L1.length() || 1e-5; N.copy(L1).multiplyScalar(1 / r).applyQuaternion(q0); if (!H) return r - D.rx; const u = (Math.atan2(L1.x, L1.z) / (2 * Math.PI) + 1) * HA, v = (Math.asin(Math.max(-1, Math.min(1, L1.y / r))) / Math.PI + 0.5) * HE - 0.5;
    const i = Math.floor(u), k = Math.max(0, Math.min(HE - 2, Math.floor(v))), fu = u - i, fv = Math.max(0, Math.min(1, v - k)), a = i % HA, b = (i + 1) % HA; return r - ((H[k * HA + a] * (1 - fu) + H[k * HA + b] * fu) * (1 - fv) + (H[(k + 1) * HA + a] * (1 - fu) + H[(k + 1) * HA + b] * fu) * fv);
  }
  /** signed distance to the dressed torso, skirt included */
  torsoSD(p, legs) {
    const D = this.D, f0 = this.bodyF(p), b = f0 > 0.5 ? B.chest : f0 > 0.22 ? B.spine : B.hips, j = b * 3; this.getQ(b, q0); L1.set(p.x - this.P[j], p.y - this.P[j + 1], p.z - this.P[j + 2]).applyQuaternion(q2.copy(q0).invert()); L1.y += D.bind[j + 1]; L1.z += D.bind[j + 2];
    const f = D.torsoF(L1.y); if (f > 0.97 || f < (legs ? (D.skirtOff ? -0.75 : -0.5) : 0)) return 1; const fc = Math.max(0.03, f), a0 = Math.atan2(L1.x, L1.z); let o = D.shell ? D.shell(a0, Math.max(0.05, Math.min(0.9, f))) : 0.024 * D.kg; if (D.skirtOff && f < 0.33) o = Math.max(o, D.skirtOff(f));
    const w = Math.abs(D.torso(Math.PI / 2, fc, o, v0).x), d = Math.abs(D.torso(L1.z >= 0 ? 0 : Math.PI, fc, o, v0).z), r = Math.hypot(L1.x, L1.z) || 1e-5, k = Math.pow(Math.pow(Math.abs(L1.x) / w, 2.35) + Math.pow(Math.abs(L1.z) / d, 2.35), 1 / 2.35);
    N.set(L1.x / (w * w), 0, L1.z / (d * d)).normalize().applyQuaternion(q0); return (r * (1 - 1 / Math.max(k, 0.15))) * Math.min(1, Math.abs(N.x * p.x + N.z * p.z) / r + 0.35);
  }
  bodyF(p) { const D = this.D, y = (b) => this.P[b * 3 + 1]; this.getQ(B.hips, q0); v0.set(0, 1, 0).applyQuaternion(q0); const h = B.hips * 3; return D.torsoF(D.bind[h + 1]) + ((p.x - this.P[h]) * v0.x + (p.y - this.P[h + 1]) * v0.y + (p.z - this.P[h + 2]) * v0.z) / (D.neckY - D.hipY); }
  /** deepest contact of one arm: returns depth, PUSH = direction, ELB = elbow push */
  contact(side, legs) {
    const b = S[side], D = this.D, H = D.hand; let best = 0; PUSH.set(0, 0, 0); ELB.set(0, 0, 0); this.getP(b.fore, eP); this.getP(b.hand, wP); this.getQ(b.hand, q1); this.bone(b.fing); this.bone(b.fing2); this.getP(b.fing, kP); this.getP(b.fing2, tP); this.getQ(b.fing2, q3); tP2.set(0, -H * 0.2, 0).applyQuaternion(q3).add(tP); pP.set(-b.sg * H * 0.02, -H * 0.3, 0).applyQuaternion(q1).add(wP); const wr = D.armR(1);
    for (let i = 0; i < 8; i++) {
      const P = i === 0 ? tP2 : i === 1 ? tP : i === 2 ? kP : i === 3 ? pP : i === 4 ? wP : i < 7 ? fP.lerpVectors(wP, eP, i === 5 ? 0.35 : 0.7) : eP, R = i === 0 ? H * 0.06 : i === 1 ? H * 0.075 : i === 2 ? H * 0.11 : i === 3 ? H * 0.155 : i === 4 ? wr + 0.004 : D.armR(i === 5 ? 0.85 : i === 6 ? 0.68 : 0.53) + (D.sleeveOn ? 0.012 * D.kg : 0.003);
      for (let k = 0; k < 2; k++) { if (i === 7 && k) continue; const d = k ? this.torsoSD(P, legs) : this.headSD(P), pen = R - 0.003 - d; if (pen <= 0) continue; if (i > 5) { ELB.addScaledVector(N, pen); if (i === 7) continue; } const g = i === 5 ? 1.4 : i === 6 ? 2 : 1; if (pen > best) best = pen; const have = PUSH.dot(N); if (pen * g > have) PUSH.addScaledVector(N, pen * g - Math.max(0, have)); }
    }
    return best;
  }
  /** hands rest on surfaces instead of sinking into head, hair, hat, torso or skirt; joints stay inside their limits */
  settle(side, legs) {
    const b = S[side]; this.bone(b.clav); this.bone(b.arm); this.bone(b.fore); this.bone(b.hand); this.wrist(side); this.getQ(b.hand, qH); this.getP(b.hand, W); let moved = false;
    for (let n = 0; n < 5; n++) {
      if (this.contact(side, legs) < 0.0015) break; moved = true; W.addScaledVector(PUSH, 1.02); this.getQ(b.arm, q1); pl.set(0, 0, -1).applyQuaternion(q1); const l = this.D.upper; pl.addScaledVector(ELB, 3 / l);
      this.ik(b.arm, b.fore, b.hand, this.D.upper, this.D.fore, W.x, W.y, W.z, pl.x, pl.y, pl.z, 1); q1.copy(qH); this.setLocal(b.hand, q1); this.wrist(side);
    }
    return moved;
  }
  /** finger curl 0 flat … 1 fist */
  curl(side, c = 0.25, th = c) { const b = S[side], g = b.sg; this.r(b.fing, 0, 0, -g * c * 1.35); this.r(b.fing2, 0, 0, -g * c * 1.55); this.r(b.thumb, th * 0.25, 0, -g * th * 0.75); return this; }

  /** ankle to model-space point; foot pitch (+ toes down), yaw outwards */
  foot(side, x, y, z, pitch = 0, yaw = 0, toe = 0, stretch = 1.06, kx = 0) {
    const b = S[side], g = b.sg, D = this.D; const e = this.ik(b.thigh, b.shin, b.foot, D.thigh, D.shin, x, y, z, Math.sin(yaw * g) + kx * g, 0.0, 1, -1, stretch);
    eu.set(pitch, yaw * g, 0, 'YXZ'); q1.setFromEuler(eu); this.setLocal(b.foot, q1); this.r(b.toe, -toe, 0, 0); return e;
  }
  /** both feet planted; w = half stance width factor, st = stagger */
  stand(w = 1, st = 0, yaw = 0.16) { const D = this.D, x = D.hipX * w; this.foot('L', x, D.ank, st * this.s, 0, yaw); this.foot('R', -x, D.ank, -st * this.s, 0, yaw); return this; }

  /** point given in bind space of a bone → current model space */
  at(b, x, y, z, out) { const D = this.D, j = b * 3; out.set(x - D.bind[j], y - D.bind[j + 1], z - D.bind[j + 2]); this.getQ(b, q0); out.applyQuaternion(q0); out.x += this.P[j]; out.y += this.P[j + 1]; out.z += this.P[j + 2]; return out; }
  /** chest-relative point: metres·s from the sternum front */
  ch(x, y, z, out) { const D = this.D; if (z > 0.13) z += this.belly ??= Math.max(0, D.torso(0, 0.5, D.shell ? D.shell(0, 0.5) : 0.024 * D.kg, v0).z / this.s - 0.137); return this.at(B.chest, x * this.s, D.torsoY(0.62) + y * this.s, z * this.s, out); }
  /** direction in chest space → model space */
  dirC(x, y, z, out) { this.getQ(B.chest, q0); return out.set(x, y, z).applyQuaternion(q0).normalize(); }
  /** skull surface point → model space */
  S(az, el, lift, out) { this.D.S(az, el, lift, v1); return this.at(B.head, v1.x, v1.y, v1.z, out); }
  hipHand(side, k) { const D = this.D, g = side === 'L' ? 1 : -1; v2.set(g * 0.158 * D.kg, D.torsoY(0.2), 0.035 * D.kg); this.at(B.hips, v2.x, v2.y, v2.z, v2); this.clav(side, 0.04, -0.05); this.grip(side, v2, v3.set(-g * 0.35, -0.55, 0.75), v4.set(-g, 0, 0), v5.set(1, 0.1, -0.35)); return this.curl(side, 0.35, 0.05); }
  /** blend the arm written by fn over the present arm */
  mix(side, w, fn) { const b = S[side], i0 = b.clav * 4, n = 28, q = this.q; for (let i = 0; i < n; i++) tmp[i] = q[i0 + i]; fn(); if (w < 1) { for (let i = 0; i < n; i++) tmp2[i0 + i] = tmp[i]; blendQ(q, tmp2, q, w, b.clav, b.clav + 7); } this.range(b.clav, b.clav + 6); return this; }
  mouth(out, fwd = 0.02) { const D = this.D; return this.at(B.head, 0, D.mouth.y, D.faceZ(0, D.mouth.y) + fwd * this.s, out); }
  prop(pos, y, z) { Y.copy(y).normalize(); Z.copy(z).addScaledVector(Y, -z.dot(Y)).normalize(); X.crossVectors(Y, Z); this.propM.makeBasis(X, Y, Z).setPosition(pos); this.propSet = true; return this; }
  /** hand frame matrix (rotation + palm centre) */
  handM(side, out) { const b = S[side], H = this.D.hand; this.getQ(b.hand, q1); out.makeRotationFromQuaternion(q1); v0.set(-b.sg * H * 0.17, -H * 0.47, 0).applyQuaternion(q1); this.getP(b.hand, v1).add(v0); return out.setPosition(v1); }
}
const L1 = new V(), N = new V(), PUSH = new V(), ELB = new V(), eP = new V(), wP = new V(), kP = new V(), tP = new V(), tP2 = new V(), pP = new V(), fP = new V(), W = new V(), pl = new V(), q3 = new Qt(), qH = new Qt();
export const HA = 36, HE = 18;
const tmp = new Float32Array(28), tmp2 = new Float32Array(NB * 4), v2 = new V(), v3 = new V(), v4 = new V(), v5 = new V();
const DOWN = new V(0.45, -0.75, -0.5);
import { PARENT as PAR } from './rig.js';

/** q ← nlerp(a, b, w) for bones [i0, i1) */
export function blendQ(out, a, b, w, i0 = 0, i1 = NB) {
  for (let i = i0 * 4; i < i1 * 4; i += 4) {
    const s = a[i] * b[i] + a[i + 1] * b[i + 1] + a[i + 2] * b[i + 2] + a[i + 3] * b[i + 3] < 0 ? -w : w, k = 1 - w;
    const x = a[i] * k + b[i] * s, y = a[i + 1] * k + b[i + 1] * s, z = a[i + 2] * k + b[i + 2] * s, q = a[i + 3] * k + b[i + 3] * s, l = 1 / (Math.sqrt(x * x + y * y + z * z + q * q) || 1);
    out[i] = x * l; out[i + 1] = y * l; out[i + 2] = z * l; out[i + 3] = q * l;
  }
}
