/** Drives one Pose: base clip ↔ upper-body overlay ↔ additive look-at/breathing/springs/face, all with snapshot crossfades. */
import * as THREE from 'three';
import { B, NB } from './rig.js';
import { Pose, SIDE, blendQ } from './pose.js';
import { ANIMS, HOLD, FIDGETS, OVER, idle, sit, loco, cycleLength } from './clips.js';
import { sat, smooth, lerp } from './meshkit.js';

const damp = (c, t, l, dt) => c + (t - c) * (1 - Math.exp(-l * dt)), clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
/** lid closed 0..1, lower lid raise, brow lift, brow angry(+)/sad(-), smile, mouth width, upper lip, lower lip, jaw */
const EMO = {
  neutral: [0, 0.06, 0.05, 0, 0.95, 0.14, 0, 0, 0], happy: [0.02, 0.55, 0.35, -0.08, 1.35, 0.5, 0.05, 0.5, 0.25], laugh: [0.56, 1.9, 0.75, -0.12, 1.7, 0.95, 0.4, 1.55, 0.95], surprised: [-0.32, -0.15, 1.35, -0.15, 0.1, -0.5, 0.35, 1.25, 0.9],
  sad: [0.2, 0.1, 0.35, -1, -1.25, -0.1, 0, 0, 0], angry: [0.2, 0.3, -0.75, 1, -0.95, -0.05, 0.05, 0.15, 0.05], sleepy: [0.52, 0.1, 0.25, -0.12, 0.2, -0.15, 0, 0.1, 0.05], love: [-0.06, 0.45, 0.6, -0.2, 1.4, 0.3, 0, 0.12, 0.05], worried: [0.02, 0.1, 0.5, -0.8, -0.7, -0.22, 0, 0.12, 0.05],
};
const SEATABLE = new Set(['eat', 'drink', 'talk', 'gesture', 'argue', 'phone', 'read', 'laugh', 'type', 'chess', 'guitar', 'paint', 'fish', 'rest', 'examine', 'play']);
const ARM0 = B.spine, ARM1 = B.thumbR + 1, Q = new THREE.Quaternion(), Q2 = new THREE.Quaternion(), E3 = new THREE.Euler(), V1 = new THREE.Vector3(), V2 = new THREE.Vector3(), V3 = new THREE.Vector3();

export class Animator {
  constructor(D, seed) {
    this.D = D; this.p = new Pose(D); this.seed = seed; this.t = seed * 40; this.tb = 0; this.to = 0; const L = D.look;
    this.f = D.f; this.old = D.age === 'senior'; this.child = D.age === 'child'; this.stoop = this.old ? 0.13 : D.age === 'teen' ? 0.035 : 0.0; this.armAb = 0.2 + (D.body === 'stout' ? 0.08 : D.body === 'athletic' ? 0.05 : 0);
    this.v = 0; this.ph = seed; this.moving = false; this.seated = false; this.drop = 0.45; this.lean = 0; this.bank = 0; this.turn = 0; this.swing = 0; this.busy = null; this.air = 0; this.snow = 0; this.tired = 0; this.vy = 0;
    this.base = idle; this.baseKey = 'idle'; this.fade = 1; this.fadeT = 0.25; this.over = null; this.oKey = ''; this.oW = 0; this.oFade = 1; this.umbW = 0;
    const n = NB * 4; this.snapQ = new Float32Array(n); this.snapT = new Float32Array(NB * 3); this.snapS = new Float32Array(NB).fill(1); this.lastQ = new Float32Array(n); this.lastT = new Float32Array(NB * 3); this.lastS = new Float32Array(NB).fill(1); this.preQ = new Float32Array(n); this.oSnap = new Float32Array(n); this.oLast = new Float32Array(n);
    this.F = new Float32Array(9); this.gaze = [0, 0]; this.eye = [0, 0]; this.look = [0, 0]; this.sac = [0, 0, 0]; this.glance = [0, 0, 2]; this.blink = 1 + seed * 3; this.blinkK = 0; this.vis = [0, 0, 0, 0]; this.visT = 0;
    this.spr = new Float32Array(20); this.fid = null; this.fidT = 5 + seed * 9; this.anim = 'idle'; this.first = true; this.lookW = 1;
    const es = L.face.eyeShape; this.lidOpen = ({ round: 0.82, almond: 0.76, sleepy: 0.68, wide: 0.9 }[es] || 0.82) - (this.f ? 0 : 0.04) - (this.old ? 0.08 : 0) + 0.12; this.lowOpen = 0.5 - (this.old ? 0.05 : 0);
  }

  /** s: { anim, emo, talk, prop, umbrella, lookLocal: Vector3|null (model space), seat: height above floor|0 } */
  update(dt, s) {
    const p = this.p; dt = Math.min(dt, 0.25); this.snow = damp(this.snow, s.snow || 0, 2, dt); this.tired = damp(this.tired, s.tired || (s.emo === 'sleepy' ? 0.7 : 0), 2, dt); this.t += dt; this.tb += dt; this.to += dt;
    const def = ANIMS[s.anim] || ANIMS.idle; if (s.anim !== this.anim) { this.anim = s.anim; this.fid = null; }
    const can = !!def.seat || SEATABLE.has(s.anim); this.moving = this.v > 0.15 && !def.lie && !def.seat; this.seated = !this.moving && !def.lie && (!!s.ride || !!def.seat || (can && s.seat > 0.25)); this.drop = s.ride || s.seat > 0.12 ? s.seat : 0.45; // s.ride: aboard of a car nobody gets up, whatever he does
    // phase locked to the distance travelled: the planted foot does not slide
    if (this.moving) this.ph += (this.v * dt * (this.back ? -1 : 1)) / (cycleLength(this.D, Math.max(0.35, this.v)) * this.stepK()); else if (Math.abs(this.turn) > 0.9) this.ph += dt * Math.min(2.2, 0.9 + Math.abs(this.turn) * 0.3);
    this.ph -= Math.floor(this.ph);
    // --- base
    this.meet = s.meet; let fn, key; if (def.lie) { fn = def.b; key = s.anim; } else if (this.moving) { fn = loco; key = 'loco'; } else if (def.b && (can || !s.ride)) { fn = def.b; key = s.anim + (this.seated ? 's' : ''); } else if (this.seated) { fn = sit; key = 'sit'; } else if (Math.abs(this.turn) > 1.1 && s.anim !== 'hug') { fn = loco; key = 'turn'; } else { fn = idle; key = 'idle'; }
    if (key !== this.baseKey) { const was = this.baseKey; this.snapQ.set(this.lastQ); this.snapT.set(this.lastT); this.snapS.set(this.lastS); this.fade = this.first ? 1 : 0; const slow = def.lie || was === 'sleep' || was === 'wake'; this.fadeT = slow ? 0.55 : key === 'loco' || was === 'loco' || key === 'turn' || was === 'turn' ? 0.2 : fn === sit || was.startsWith('sit') ? 0.35 : 0.28; this.base = fn; this.baseKey = key; this.tb = 0; }
    p.reset(); const loop = key === 'idle' || key === 'sit' || key === 'loco' || key === 'sleep'; this.base(p, loop ? this.t : def.once ? Math.min(this.tb, def.once) : this.tb, this);
    if (this.fade < 1) { this.fade = Math.min(1, this.fade + dt / this.fadeT); const w = smooth(0, 1, this.fade); blendQ(p.q, this.snapQ, p.q, w); for (let i = 0; i < p.t.length; i++) p.t[i] = lerp(this.snapT[i], p.t[i], w); for (let i = 0; i < NB; i++) p.sy[i] = lerp(this.snapS[i], p.sy[i], w); }
    this.lastQ.set(p.q); this.lastT.set(p.t); this.lastS.set(p.sy);
    const baseProp = p.propSet && this.fade > 0.4; if (this.air > 0.01 && !this.seated && !def.lie) this.jump(p, this.air); if (!this.seated && !def.lie) this.plant(dt, s.terrain, s.gy || 0); else this.pel = this.land = 0;

    // --- additive: breathing, gaze driven head and chest
    const lie = !!def.lie, br = Math.sin(this.t * (this.moving ? 3.4 : 1.7) + this.seed * 6); p.add(B.chest, -0.012 * br, 0, 0); p.add(B.head, 0.007 * br, 0, 0);
    this.gazeUpdate(dt, s, def, lie); if (!lie) { const [y, x] = this.look, w = this.lookW; p.add(B.chest, x * 0.08 * w, y * (this.moving ? 0.08 : 0.18) * w, 0); p.add(B.neck, x * 0.35 * w, y * 0.35 * w, 0); p.add(B.head, x * 0.5 * w, y * 0.42 * w, -y * 0.06 * w); }
    p.torso();

    // --- overlay
    let o = null, ok = ''; const work = def.b && !this.moving && !def.lie; if (def.o) { o = def.o; ok = s.anim; } else if (s.prop && HOLD[s.prop] !== null && !work && !lie && s.prop !== 'umbrella') { o = HOLD[s.prop] || OVER.hold; ok = 'h' + s.prop; }
    if (def.lie) o = null; this.fidget(dt, s, o, def); if (!o && this.fid) { o = this.fid[0]; ok = 'f' + this.fid[2]; }
    if (o && ok !== this.oKey) { if (this.oW > 0.02) { this.oSnap.set(this.oLast); this.oFade = 0; } else this.oFade = 1; this.over = o; this.oKey = ok; this.to = 0; }
    this.oW = damp(this.oW, o ? 1 : 0, o ? 9 : 8, dt); if (this.first) this.oW = o ? 1 : 0; if (!o && this.oW < 0.01) { this.oW = 0; this.over = null; this.oKey = ''; }
    this.busy = s.umbrella ? 'L' : null;
    if (this.over && !o) { p.propSet = baseProp; blendQ(p.q, p.q, this.oLast, smooth(0, 1, this.oW), ARM0, ARM1); } else if (this.over) {
      p.propSet = baseProp && !def.o; this.preQ.set(p.q); this.over(p, this.fid && this.over === this.fid[0] ? this.to : def.o === OVER.wave ? this.to : this.t, this);
      if (this.oFade < 1) { this.oFade = Math.min(1, this.oFade + dt / 0.28); blendQ(p.q, this.oSnap, p.q, smooth(0, 1, this.oFade), ARM0, ARM1); }
      this.oLast.set(p.q); const w = smooth(0, 1, this.oW); if (w < 0.999) blendQ(p.q, this.preQ, p.q, w, ARM0, ARM1);
    }
    this.umbW = this.first ? (s.umbrella ? 1 : 0) : damp(this.umbW, s.umbrella && !lie ? 1 : 0, 9, dt);
    if (this.umbW > 0.01) { p.range(B.hips, B.clavL); p.mix('L', smooth(0, 1, this.umbW), () => OVER.umbrella(p, this.t, this)); }
    this.touch(dt, s.touch, (S) => !lie && !this.seated && !(this.over && this.oW > 0.05) && (S === 'L' ? !s.umbrella : !s.prop) && !work);
    this.limit(dt); if (s.near !== false) { p.torso(); const legs = !this.seated && !lie; p.settle('L', legs); p.settle('R', legs); this.limit(dt, 'endQ', 14); } this.springs(dt, lie); this.face(dt, s, def); p.all(); this.first = false;
  }

  /** shorter steps for old people, on snow and when tired */
  stepK() { return (this.old ? 0.84 : this.child ? 0.95 : 1) * (1 - 0.16 * this.snow) * (1 - 0.14 * this.tired); }

  /** forearms and hands never flip: cap the angular speed at 26 rad/s */
  limit(dt, key = 'armQ', R = 13) {
    const q = this.p.q, l = (this[key] ||= new Float32Array(NB * 4)), max = Math.cos(Math.min(1.5, R * dt)); for (let b = ARM0; b < ARM1; b++) { const i = b * 4; if (!this.first) { Q.set(l[i], l[i + 1], l[i + 2], l[i + 3]); Q2.set(q[i], q[i + 1], q[i + 2], q[i + 3]); const d = Math.abs(Q.dot(Q2)); if (d < max) { Q.slerp(Q2, Math.min(1, (R * dt) / Math.acos(Math.min(1, d)))); q[i] = Q.x; q[i + 1] = Q.y; q[i + 2] = Q.z; q[i + 3] = Q.w; } } l[i] = q[i]; l[i + 1] = q[i + 1]; l[i + 2] = q[i + 2]; l[i + 3] = q[i + 3]; }
  }

  /** feet follow stairs, slopes and kerbs; the pelvis gives way; the knees take a landing */
  plant(dt, ter, y) {
    this.s0y = ter ? y : 0; if (!ter) this.fby = undefined;
    const p = this.p, D = this.D, g = (this.fg ||= [0, 0, 0, 0]); this.land = (this.land || 0) * Math.exp(-7.5 * dt); this.pel ||= 0; const ld = this.land * Math.min(1, (this.landT = (this.landT || 0) + dt) * 14), w = 1 - this.air;
    let any = ld > 0.004 || Math.abs(this.pel) > 0.002; const H = (this.fh ||= [0, 0, 0, 0]); p.bone(B.hips); p.range(B.thighL, B.toeR);
    for (let i = 0; i < 2; i++) { const j = (i ? B.footR : B.footL) * 3, x = p.P[j], z = p.P[j + 2], lift = p.P[j + 1] - D.ank; let h = 0, sl = 0; if (ter && w > 0.05) { const a = ter(x, z - 0.05), b = ter(x, z + D.foot * 0.55), fz = (this.fz ||= [0, 0]), fwd = this.moving && z > fz[i] + 1e-4, c = ter(x, z), sw = fwd ? 1 : smooth(0.004, 0.03, lift), step = Math.abs(b - a) > 0.1; h = lerp(step ? c : (a + b) / 2, Math.max(a, b, c, fwd ? ter(x, z + 0.16) : c), sw) * w; fz[i] = z; sl = step ? 0 : Math.atan2(b - a, D.foot * 0.55 + 0.05) * (1 - 0.5 * sw) * w; } H[i] = h; H[i + 2] = sl; }
    const by = this.s0y || 0, dy = by - (this.fby ?? by); this.fby = by; g[0] -= dy; g[1] -= dy; // heights are kept in the world while the body rises
    for (let i = 0; i < 4; i++) { g[i] = this.first || Math.abs(g[i]) > 0.5 ? H[i] : damp(g[i], H[i], i > 1 ? 14 : H[i] > g[i] ? 45 : 22, dt); if (Math.abs(g[i]) > 0.003) any = true; }
    this.pel = damp(this.pel, Math.max(-0.2, Math.min(g[0], g[1], 0)), 12, dt); if (!any) return;
    const T = this.fT ||= [new THREE.Vector3(), new THREE.Vector3()], R = this.fR ||= [new THREE.Quaternion(), new THREE.Quaternion()]; for (let i = 0; i < 2; i++) { p.getP(i ? B.footR : B.footL, T[i]); p.getQ(i ? B.footR : B.footL, R[i]); }
    p.t[1] += this.pel - 0.13 * ld * p.s; p.add(B.spine, 0.28 * ld, 0, 0); p.add(B.head, -0.16 * ld, 0, 0); p.bone(B.hips);
    for (let i = 0; i < 2; i++) { const b = SIDE[i ? 'R' : 'L']; p.getQ(b.thigh, Q); V1.set(0, 0, 1).applyQuaternion(Q); p.ik(b.thigh, b.shin, b.foot, D.thigh, D.shin, T[i].x, T[i].y + g[i], T[i].z, V1.x, V1.y, V1.z, -1, 1.06); Q.setFromAxisAngle(V1.set(1, 0, 0), -g[i + 2]).multiply(R[i]); p.setLocal(b.foot, Q); }
  }

  /** a free hand rests on a rail or takes a door handle; t = {side, pos, dir, up} in model space */
  touch(dt, t, free) {
    const p = this.p, sh = (this.shk = damp(this.shk || 0, t?.shake && free('R') ? 1 : 0, 7, dt)); if (sh > 0.01) { const l = (this.shl = t?.shake ? smooth(0.78, 1.05, t.gap) : this.shl || 0) * sh; p.add(B.spine, 0.16 * l, 0.2 * sh, 0); p.add(B.chest, 0.08 * l, 0.22 * sh, 0); p.add(B.head, -0.26 * l, -0.38 * sh, 0); } // the right shoulder goes to the partner
    const R = this.D.upper + this.D.fore + this.D.hand * 0.55; let on = t && free(t.side); if (on) { p.torso(); p.getP(SIDE[t.side].arm, V1); on = V1.distanceTo(t.pos) < R * (this.tc?.k > 0.3 ? 1.06 : 0.98); } if (on) { this.tc ||= { pos: new THREE.Vector3(), dir: new THREE.Vector3(), n: new THREE.Vector3(), k: 0 }; if (this.tc.k < 0.02 || this.tc.side === t.side) { this.tc.side = t.side; this.tc.door = t.door; this.tc.curl = t.curl; this.tc.n.copy(t.n); if (this.tc.k < 0.02) this.tc.pos.copy(t.pos); else this.tc.pos.lerp(t.pos, 1 - Math.exp(-18 * dt)); this.tc.dir.copy(t.dir); } }
    const c = this.tc; if (!c) return; c.k = damp(c.k, on && c.side === t.side ? 1 : 0, 8, dt); if (c.k < 0.02) return; const b = SIDE[c.side]; 
    p.mix(c.side, smooth(0, 1, c.k), () => { p.clav(c.side, 0.05, 0.12); p.grip(c.side, c.pos, c.dir, V2.copy(c.n), V3.set(0.7, -0.7, -0.4)); p.curl(c.side, c.curl, 0.4); });
  }

  jump(p, k) { const D = p.D, s = p.s; const rise = clamp((this.vy || 0) / 2.6, -1, 1), tk = 1 - Math.abs(rise) * 0.75, up = rise > 0; for (const [S, g] of [['L', 1], ['R', -1]]) { const a = SIDE[S]; Q.setFromAxisAngle(V1.set(1, 0, 0), -(0.12 + 0.62 * tk) * k - (g > 0 ? 0.22 : -0.1) * k * (up ? 1 : 0.4)); mulq(p.q, a.thigh, Q); Q.setFromAxisAngle(V1, (0.2 + 1.05 * tk) * k); mulq(p.q, a.shin, Q); Q.setFromAxisAngle(V1, (up ? 0.6 : 0.1) * k); mulq(p.q, a.foot, Q); p.add(a.arm, (up ? -0.75 * rise - 0.25 : -0.3) * k, 0, g * (up ? 0.3 : 0.75) * k); p.add(a.fore, -0.35 * k, 0, 0); } }

  gazeUpdate(dt, s, def, lie) {
    let ty = 0, tx = 0; const l = s.lookLocal, g = this.glance; g[2] -= dt;
    if (g[2] < 0) { g[2] = 1.6 + Math.random() * 4; const far = Math.random() < 0.55; g[0] = far ? (Math.random() - 0.5) * 1.1 : 0; g[1] = far ? (Math.random() - 0.5) * 0.24 : 0; }
    if (l) { const H = this.D.cY, dx = l.x, dz = l.z, dy = l.y - (this.seated ? H - this.D.hipY + 0.08 : H); ty = Math.atan2(dx, dz); tx = -Math.atan2(dy, Math.hypot(dx, dz)); if (Math.abs(ty) > 2.1) ty = tx = 0; } else if (!lie) { ty = g[0] * (this.moving ? 0.5 : 1); tx = g[1]; }
    const focus = ['phone', 'sit_phone', 'read', 'sit_read', 'type', 'chess', 'hammer', 'saw', 'dig', 'repair', 'cook', 'wash', 'water', 'examine', 'pickup', 'pet', 'sweep', 'sit_eat', 'eat'].includes(s.anim) && !this.moving; this.lookW = damp(this.lookW, focus && !l ? 0.12 : focus ? 0.4 : 1, 5, dt);
    ty = clamp(ty, -1.15, 1.15); tx = clamp(tx, -0.5, 0.55); this.look[0] = damp(this.look[0], ty, 5.5, dt); this.look[1] = damp(this.look[1], tx, 5.5, dt);
    // eyes lead the head and jump in saccades
    const c = this.sac; c[2] -= dt; if (c[2] < 0) { c[2] = 0.35 + Math.random() * 1.7; const k = l ? 0.05 : 0.13; c[0] = (Math.random() - 0.5) * 2 * k; c[1] = (Math.random() - 0.5) * k; }
    const down = focus ? 0.24 : 0; this.eye[0] = damp(this.eye[0], clamp(ty - this.look[0] * 0.9, -0.42, 0.42) + c[0], 28, dt); this.eye[1] = damp(this.eye[1], clamp(tx - this.look[1] * 0.9, -0.25, 0.25) + c[1] + down, 28, dt);
  }

  fidget(dt, s, o, def) {
    if (s.touch?.busy) { this.fid = null; return; } // the hand is taken: handshake, wall
    if (this.fid) { this.fid[1] -= dt; if (this.fid[1] <= 0 || o || this.moving || this.seated || s.talk) this.fid = null; return; }
    if (s.anim !== 'idle' || o || this.moving || this.child || s.umbrella || s.talk || s.still) return; this.fidT -= dt;
    if (this.fidT < 0) { this.fidT = 7 + Math.random() * 13; const i = Math.floor(Math.random() * FIDGETS.length); this.fid = [FIDGETS[i][0], FIDGETS[i][1] * (0.8 + Math.random() * 0.5), i]; if (i === 0 || i === 4) this.fid[1] = FIDGETS[i][1]; }
  }

  springs(dt, lie) {
    const p = this.p, a = this.spr; p.torso(); p.getQ(B.head, Q); E3.setFromQuaternion(Q, 'YXZ'); const hx = E3.x, hz = E3.z, hy = p.t[1] - (this.py ?? p.t[1]); this.py = p.t[1]; const kick = dt > 0 ? clamp(hy / dt, -1.2, 1.2) : 0;
    const v = Math.min(this.v, 5), upd = (i, tx, tz, k, d) => { const h = Math.min(dt, 0.033), n = Math.max(1, Math.round(dt / h)); for (let q = 0; q < n; q++) { a[i + 1] += (-k * (a[i] - tx) - d * a[i + 1]) * h; a[i] += a[i + 1] * h; a[i + 3] += (-k * (a[i + 2] - tz) - d * a[i + 3]) * h; a[i + 2] += a[i + 3] * h; } };
    if (lie) { for (let i = 0; i < 20; i++) a[i] *= 0.8; } else {
      const wob = kick * 0.22, tr = -this.turn * 0.05; upd(0, clamp(-hx * 0.8, -0.35, 0.6) + 0.07 * v - wob, clamp(-hz * 0.8 + tr, -0.5, 0.5), 60, 7); upd(4, 0.05 * v - wob * 1.2 + 0.4 * (a[0] - clamp(-hx * 0.8, -0.35, 0.6)), tr * 1.3, 42, 5.5); upd(8, clamp(-hx * 0.8, -0.3, 0.5) + 0.05 * v - wob, clamp(-hz * 0.8, -0.25, 0.4), 70, 7); upd(12, 0.035 * v * Math.sin(this.ph * 12.566) * 0.5 - wob * 0.5 + 0.03 * v, 0.02 * v * Math.sin(this.ph * 6.283), 60, 7);
      p.r(B.hairB, Math.max(a[0], -0.12), 0, a[2]); p.r(B.hairB2, a[4], 0, a[6]); p.r(B.hairL, a[8], 0, Math.max(-0.1, a[10])); p.r(B.hairR, a[8], 0, Math.min(0.1, a[10])); p.r(B.skirt, this.seated ? 0 : a[12], 0, a[14]);
    }
  }

  face(dt, s, def) {
    const p = this.p, D = this.D, hs = D.hs, F = this.F; let em = s.emo && s.emo !== 'neutral' ? s.emo : def.emo || 'neutral'; const e = EMO[em] || EMO.neutral, lie = def.lie && s.anim === 'sleep';
    for (let i = 0; i < 9; i++) F[i] = this.first ? e[i] : damp(F[i], e[i], 9, dt);
    if (em === 'neutral' && (this.boss ??= !!D.look.outfits?.spring?.top?.startsWith('mayor'))) { F[0] = 0.09; F[1] = 0.13; F[3] = 0.1; } // calm confident look
    this.blink -= dt; if (this.blink < 0) { this.blink = Math.random() < 0.15 ? 0.22 : 1.8 + Math.random() * 3.6; this.blinkK = 1; } this.blinkK = Math.max(0, this.blinkK - dt / 0.17); const bl = Math.sin(Math.PI * Math.min(1, this.blinkK)) ** 0.6 || 0;
    const talk = s.talk || def.talk; let vu = 0, vd = 0, vw = 0, vj = 0; this.visT -= dt;
    if (talk) { if (this.visT < 0) { this.visT = 0.085 + Math.random() * 0.09; const r = Math.random(), pause = Math.sin(this.t * 1.3 + this.seed * 9) > 0.82; const q = pause ? [0, 0, 0, 0] : r < 0.24 ? [0.05, 0.75, 0.0, 0.6] : r < 0.45 ? [0.1, 0.42, 0.35, 0.25] : r < 0.65 ? [0.2, 0.55, -0.55, 0.35] : r < 0.82 ? [0.0, 0.2, 0.15, 0.1] : [0, 0, 0, 0]; this.vis = q; } }
    else if (def.face === 'chew') { const c = Math.sin(this.t * 9) * 0.5 + 0.5, op = smooth(0.75, 1.05, this.t % 3.4) * smooth(1.6, 1.35, this.t % 3.4); this.vis = [0.1 * op, 0.9 * op + 0.1 * c * (1 - op), 0.1 * c, 0.6 * op + 0.35 * c * (1 - op)]; } else this.vis = [0, 0, 0, 0];
    const sv = (this.sv ||= [0, 0, 0, 0]); for (let i = 0; i < 4; i++) sv[i] = damp(sv[i], this.vis[i] || 0, 26, dt); [vu, vd, vw, vj] = sv;
    const lap = em === 'laugh' ? 0.18 * Math.sin(this.t * 11) : 0, tired = lie ? 1 : 0;
    const close = lie ? 1 : clamp(F[0] + bl * 1.1, -0.35, 1), gz = this.eye, up = lerp(this.lidOpen, -0.02, Math.max(0, close)) - Math.min(0, close) * 0.6 - (1 - Math.max(0, close)) * gz[1] * 0.55, lo = this.lowOpen * (1 - clamp(lie ? 1 : F[1] + bl * 0.12, -0.2, 2.4)) + (lie ? 0 : gz[1] * 0.3 * (1 - bl));
    for (const [S, g] of [['L', 1], ['R', -1]]) {
      { // the lid slants inwards when angry, outwards when sad
        const h = Math.max(-0.02, up) * -0.5, z = g * 0.15 * F[3] * (1 - Math.max(0, bl)), i = B['lidU' + S] * 4, sx = Math.sin(h), cx = Math.cos(h), sz = Math.sin(z), cz = Math.cos(z), q = p.q; q[i] = sx * cz; q[i + 1] = sx * sz; q[i + 2] = cx * sz; q[i + 3] = cx * cz; } p.r(B['lidL' + S], Math.max(-0.72, lo), 0, 0); p.r(B['eye' + S], clamp(gz[1], -0.3, 0.34), clamp(gz[0] - g * (D.eye.tilt * 0.92), -0.55, 0.55), 0);
      const b = B['brow' + S] * 3, asym = g > 0 ? 0.1 * Math.max(0, Math.sin(this.t * 0.7 + this.seed * 9) - 0.7) : 0; const by = (0.024 * (F[2] + asym) - 0.008 * Math.max(0, F[3]) + 0.004 * Math.max(0, -F[3])) * hs, bx = -g * 0.009 * Math.max(0, F[3]) * hs; p.t[b + 1] = by; p.t[b] = bx; p.t[b + 2] = D.faceZ(D.brow.x, D.brow.y + by) - D.faceZ(D.brow.x, D.brow.y) + 0.0025 * hs * Math.max(0, -F[2]); p.r(B['brow' + S], 0, 0, g * 0.42 * F[3]);
      const ck = clamp((F[4] - 0.7) * 0.75 + (em === 'love' ? 0.5 : 0), 0, 1), cb = B['cheek' + S] * 3; p.t[cb] = g * 0.003 * ck * hs; p.t[cb + 1] = 0.012 * ck * hs * (em === 'laugh' ? 1 : 0.6); p.t[cb + 2] = 0.0095 * smooth(0, 0.3, ck) * hs;
      const m = B['mouth' + S] * 3, wide = F[5] + vw * 0.7 + 0.1 * Math.max(0, F[4]), mw = D.mouth.w, dx = 0.011 * wide * hs, dy = 0.0125 * (F[4] + (this.boss && em === 'neutral' ? (g > 0 ? 0.6 : -0.1) : 0)) * hs; p.t[m] = g * dx; p.t[m + 1] = dy; p.t[m + 2] = D.faceZ(mw + dx, D.mouth.y + dy) - D.faceZ(mw, D.mouth.y) + 0.0022 * hs * Math.max(0, wide);
    }
    const u = B.lipU * 3, d = B.lipD * 3, open = clamp(F[7] + vd * (1 - 0.4 * F[7]) + lap, 0, 1.9), dn = -(0.026 * open + 0.004 * Math.max(0, F[4])) * hs * (D.look.face.mouth === 'small' ? 0.86 : 1), uy = (0.0075 * (F[6] + vu) - 0.0035 * Math.max(0, F[4])) * hs, my = D.mouth.y;
    p.t[u + 1] = uy; p.t[u + 2] = D.faceZ(0, my + uy) - D.faceZ(0, my) + 0.004 * open * hs; p.t[d + 1] = dn; p.t[d + 2] = D.faceZ(0, my + dn) - D.faceZ(0, my) + (0.0006 + 0.009 * Math.min(1.2, open)) * hs; const j = B.jaw * 3, jw = clamp(F[8] + vj * 0.8 + lap, 0, 1.2); p.t[j + 1] = -0.016 * jw * hs; p.t[j + 2] = -0.004 * jw * hs;
  }
}
function mulq(a, b, r) { const i = b * 4; Q2.set(a[i], a[i + 1], a[i + 2], a[i + 3]).multiply(r); a[i] = Q2.x; a[i + 1] = Q2.y; a[i + 2] = Q2.z; a[i + 3] = Q2.w; }
