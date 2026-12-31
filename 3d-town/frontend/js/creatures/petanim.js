/** Procedural pet animation: pose vector → FK + two-bone leg IK → skin matrices. No allocations per frame. */
import * as THREE from 'three';
import { clamp, damp } from '../lib/shared.js';
import { B, PARENT } from './petmodel.js';

const NAMES = ['hy', 'bx', 'bz', 'pitch', 'roll', 'yaw', 'arch', 'curl', 'croll', 'neckP', 'neckY', 'headP', 'headY', 'headR', 'jaw', 'earP', 'earZ', 'tailP', 'tailY', 'tailC', 'tailCY', 'flat', 'by',
  'x0', 'y0', 'z0', 'p0', 'x1', 'y1', 'z1', 'p1', 'x2', 'y2', 'z2', 'p2', 'x3', 'y3', 'z3', 'p3', 'blink', 'happy'];
export const I = Object.fromEntries(NAMES.map((n, i) => [n, i]));
export const NP = NAMES.length;
const LEG = [B.fl, B.fr, B.hl, B.hr];
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1), ONE = new THREE.Vector3(1, 1, 1);
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion(), qH = new THREE.Quaternion(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3(), vk = new THREE.Vector3(), sc = new THREE.Vector3();

export class Rig {
  constructor(A) {
    const n = B.N, s = A.scale; this.A = A; this.s = s;
    this.rest = A.J.map((j) => new THREE.Vector3(...j).multiplyScalar(s));
    this.off = this.rest.map((r, i) => PARENT[i] < 0 ? r.clone() : r.clone().sub(this.rest[PARENT[i]]));
    this.q = this.rest.map(() => new THREE.Quaternion()); this.p = this.rest.map((r) => r.clone());
    this.bones = this.rest.map(() => { const b = new THREE.Bone(); b.matrixAutoUpdate = b.matrixWorldAutoUpdate = false; return b; });
    this.skeleton = new THREE.Skeleton(this.bones, this.rest.map((r) => new THREE.Matrix4().makeTranslation(-r.x, -r.y, -r.z)));
    this.breath = 0;
    if (A.spec.kind !== 'parrot') {
      this.h = A.spec.leg * s; this.L = A.spec.L * s;
      this.legs = LEG.map((b, i) => { const a = this.rest[b], k = this.rest[b + 1], f = this.rest[b + 2]; return { b, l1: a.distanceTo(k), l2: k.distanceTo(f), d1: k.clone().sub(a).normalize(), d2: f.clone().sub(k).normalize(), pole: i < 2 ? -1 : 1, parent: i < 2 ? B.chest : B.hips }; });
    }
  }
  fk(i, qLocal, parent = PARENT[i]) { this.q[i].multiplyQuaternions(this.q[parent], qLocal); this.pos(i, parent); }
  pos(i, parent = PARENT[i]) { this.p[i].copy(this.off[i]).applyQuaternion(this.q[parent]).add(this.p[parent]); }
  apply(P) {
    const { q, p, rest, h } = this;
    q[0].setFromAxisAngle(Y, P[I.yaw]).multiply(q1.setFromAxisAngle(X, -P[I.pitch])).multiply(q1.setFromAxisAngle(Z, P[I.roll]));
    p[0].set(P[I.bx] * h, P[I.hy] * h + P[I.by] * h, rest[0].z + P[I.bz] * h);
    q2.setFromAxisAngle(Y, P[I.curl]).multiply(q1.setFromAxisAngle(X, P[I.arch])).multiply(q1.setFromAxisAngle(Z, P[I.croll]));
    this.fk(1, q2); this.fk(2, q2);
    qH.setFromAxisAngle(Y, P[I.headY]).multiply(q1.setFromAxisAngle(X, -P[I.headP])).multiply(q1.setFromAxisAngle(Z, P[I.headR]));
    q[3].copy(q[2]).slerp(qH, 0.45).multiply(q1.setFromAxisAngle(X, P[I.neckP])); q3.setFromAxisAngle(Y, P[I.neckY]); q[3].premultiply(q3); this.pos(3);
    q[4].copy(qH); this.pos(4);
    this.fk(5, q1.setFromAxisAngle(X, P[I.jaw]));
    this.fk(6, q1.setFromAxisAngle(X, P[I.earP] + this.earT0).multiply(q2.setFromAxisAngle(Z, -P[I.earZ]))); this.fk(7, q1.setFromAxisAngle(X, P[I.earP] + this.earT1).multiply(q2.setFromAxisAngle(Z, P[I.earZ])));
    this.fk(8, q1.setFromAxisAngle(Y, P[I.tailY]).multiply(q2.setFromAxisAngle(X, P[I.tailP])));
    q2.setFromAxisAngle(X, P[I.tailC]).multiply(q1.setFromAxisAngle(Y, P[I.tailCY])); this.fk(9, q2); this.fk(10, q2); this.fk(11, q2);
    for (let i = 0; i < 4; i++) this.ik(i, P);
    const M = this.bones; for (let i = 0; i < B.N; i++) M[i].matrixWorld.compose(p[i], q[i], ONE);
    const b = this.breath; if (b) { sc.set(1 + b * 0.035, 1 + b * 0.03, 1); M[1].matrixWorld.scale(sc); sc.set(1 + b * 0.02, 1 + b * 0.02, 1); M[2].matrixWorld.scale(sc); }
  }
  ik(i, P) {
    const g = this.legs[i], { q, p, rest, h } = this, b = g.b, o = I.x0 + i * 4, pq = q[g.parent];
    this.pos(b, g.parent);
    const sx = i % 2 ? -1 : 1;
    v1.set(rest[b + 2].x + sx * P[o] * h, Math.max(this.rest[b + 2].y * 0.62, rest[b + 2].y + P[o + 1] * h), rest[b + 2].z + P[o + 2] * h).sub(p[b]);
    let d = v1.length(); const mx = (g.l1 + g.l2) * 0.998, mn = Math.abs(g.l1 - g.l2) + 0.004; const dc = clamp(d, mn, mx); v1.multiplyScalar(1 / Math.max(d, 1e-5)); d = dc;
    // knee plane: pole direction in the parent frame made perpendicular to the leg
    v2.set(0.12 * sx, 0.1, g.pole).applyQuaternion(pq); v2.addScaledVector(v1, -v2.dot(v1)).normalize();
    const c = clamp((g.l1 * g.l1 + d * d - g.l2 * g.l2) / (2 * g.l1 * d), -1, 1), sn = Math.sqrt(1 - c * c);
    vk.copy(v1).multiplyScalar(c * g.l1).addScaledVector(v2, sn * g.l1);
    v4.copy(v1).multiplyScalar(d).sub(vk).normalize(); vk.normalize();
    q3.copy(pq).invert();
    v3.copy(vk).applyQuaternion(q3); q1.setFromUnitVectors(g.d1, v3); q[b].multiplyQuaternions(pq, q1);
    v3.copy(v4).applyQuaternion(q3); q1.setFromUnitVectors(g.d2, v3); q[b + 1].multiplyQuaternions(pq, q1);
    this.pos(b + 1); this.pos(b + 2);
    q1.setFromAxisAngle(Y, P[I.yaw] * 0.5).multiply(q2.setFromAxisAngle(X, P[o + 3]));
    q[b + 2].copy(q[b + 1]).slerp(q1, P[I.flat]);
  }
}
Rig.prototype.earT0 = 0; Rig.prototype.earT1 = 0;

const S = Math.sin, sat = (x) => x < 0 ? 0 : x > 1 ? 1 : x, ease = (x) => { x = sat(x); return x * x * (3 - 2 * x); };
/** 0→1→0 hump inside [a,b] with soft shoulders */
const win = (t, a, b, e = 0.25) => ease((t - a) / e) * ease((b - t) / e);

/** Per-pet animator: call update(dt, st) with st = {anim, emo, speed (m/s), yawRate, look:{on,yaw,pitch}, jump, slope} */
export class PetAnim {
  constructor(A, seed) {
    this.A = A; this.rig = new Rig(A); this.cat = A.spec.kind === 'cat'; this.parrot = A.spec.kind === 'parrot';
    this.P = new Float32Array(NP); this.T = new Float32Array(NP); this.F = new Float32Array(NP);
    this.anim = ''; this.t = 0; this.time = seed * 37; this.mix = 1; this.dur = 0.3; this.phase = seed; this.seed = seed;
    this.blinkT = 2 + seed * 3; this.blinkV = 0; this.lookY = 0; this.lookP = 0; this.eyeX = 0; this.eyeY = 0; this.wag = 0; this.wagPh = 0; this.idleT = 1; this.idleY = 0; this.idleP = 0; this.idleR = 0; this.idleK = 0; this.earL = 0; this.earR = 0; this.earK = 2;
    this.tailLag = 0; this.beat = 0; this.off = [0, 0.25, 0.5, 0.75]; this.gait = 'walk'; this.squash = 0; this.sound = null;
    const s = A.spec;
    if (!this.parrot) { // derived resting heights, in leg units
      this.kLie = (Math.max(s.belly, s.hip) * 0.93) / s.leg; this.kRump = (s.hip * 0.98) / s.leg;
      this.sitP = Math.asin(clamp((s.leg * 0.99 - this.kRump * s.leg) / s.L, 0.1, 0.85)); this.LR = s.L / s.leg;
      this.sitP += this.cat ? 0.12 : 0.05;
    }
    this.pose(0, IDLE); this.P.set(this.T);
  }
  set(name) {
    if (name === this.anim) return;
    const deep = name === 'sleep' || name === 'lie' || this.anim === 'sleep' || this.anim === 'lie', loco = LOCO[name] && LOCO[this.anim];
    this.anim = name; this.t = 0; this.F.set(this.P); this.mix = 0; this.dur = deep ? 0.75 : loco ? 0.22 : name === 'jump' ? 0.12 : 0.38; this.beat = 0;
  }
  /** resolve the displayed animation from the server's name and the real displacement speed */
  resolve(anim, st) {
    if (st.jump >= 0) return 'jump';
    if (st.speed > 0.12) return st.speed / Math.sqrt(9.8 * (this.rig.h || 0.1)) > 2.1 || (anim === 'run' && st.speed > 2.2) ? 'run' : st.speed / Math.sqrt(9.8 * (this.rig.h || 0.1)) > 0.95 ? 'trot' : 'walk';
    if (LOCO[anim]) return 'idle';
    return ALIAS[anim] || (POSES[anim] ? anim : 'idle');
  }
  update(dt, st) {
    this.time += dt; this.t += dt; const P = this.P, T = this.T, k = this;
    this.set(this.resolve(st.anim, st));
    if (this.parrot) { this.updateParrot(dt, st); return; }
    this.st = st; T.fill(0); this.pose(dt, POSES[this.anim] || IDLE);
    if (this.mix < 1) { this.mix = Math.min(1, this.mix + dt / this.dur); const m = ease(this.mix); for (let i = 0; i < NP; i++) P[i] = this.F[i] + (T[i] - this.F[i]) * m; } else P.set(T);
    // secondary motion
    const asleep = this.anim === 'sleep', loco = LOCO[this.anim];
    const happy = st.emo === 'happy' || st.emo === 'love' || st.emo === 'laugh' || this.anim === 'pet' || this.anim === 'play' || this.anim === 'happy';
    const wagTo = this.cat ? (this.anim === 'play' ? 0.35 : 0) : asleep ? 0 : happy ? 1 : this.anim === 'idle' || this.anim === 'sit' ? 0.28 : loco ? 0.3 : 0.1;
    this.wag = damp(this.wag, st.emo === 'sad' || st.emo === 'angry' ? 0 : wagTo, 4, dt); this.wagPh += dt * (6 + 11 * this.wag);
    const w = S(this.wagPh) * this.wag; P[I.tailY] += w * 0.75; P[I.tailCY] += S(this.wagPh - 0.7) * this.wag * 0.32;
    if (this.wag > 0.6 && !loco) { P[I.yaw] += w * 0.05; P[I.curl] -= w * 0.05; }
    if (this.cat && !asleep) { P[I.tailY] += S(this.time * 0.9 + this.seed * 9) * 0.3; P[I.tailCY] += S(this.time * 1.3) * 0.16; P[I.tailC] += S(this.time * 0.8 + 2) * 0.1; }
    this.tailLag = damp(this.tailLag, clamp(-st.yawRate * 0.16, -0.7, 0.7), 6, dt); P[I.tailY] += this.tailLag; P[I.tailCY] += this.tailLag * 0.35;
    if (st.emo === 'sad') { P[I.headP] -= 0.25; P[I.tailP] -= 0.7; P[I.earP] -= 0.25; }
    if (st.emo === 'angry') { P[I.earP] -= 0.55; P[I.headP] -= 0.1; P[I.neckP] += 0.2; }
    // glance: owner's lookAt or idle curiosity
    if ((this.idleT -= dt) < 0) { this.idleT = 1.4 + this.rnd() * 3.5; this.idleY = this.rnd() < 0.35 ? 0 : (this.rnd() - 0.5) * 1.3; this.idleP = (this.rnd() - 0.4) * 0.4; }
    const free = FREE[this.anim] ?? 0; let ly = this.idleY * free, lp = this.idleP * free;
    if (st.look && st.look.on && !asleep) { ly = clamp(st.look.yaw, -1.15, 1.15) * Math.max(free, 0.4); lp = clamp(st.look.pitch, -0.5, 0.9) * Math.max(free, 0.4); }
    this.lookY = damp(this.lookY, ly, 5, dt); this.lookP = damp(this.lookP, lp, 5, dt);
    P[I.headY] += this.lookY; P[I.neckY] += this.lookY * 0.25; P[I.headP] += this.lookP; P[I.headR] += this.lookY * -0.08;
    this.eyeX = damp(this.eyeX, clamp((ly - this.lookY) * 1.2, -1, 1), 14, dt); this.eyeY = damp(this.eyeY, clamp((lp - this.lookP) * 1.2, -1, 1), 14, dt);
    // ears: hop with the gait and twitch
    if ((this.earK -= dt) < 0) { this.earK = 1.5 + this.rnd() * 5; if (this.rnd() < 0.5) this.earL = 1; else this.earR = 1; }
    this.earL = Math.max(0, this.earL - dt * 5); this.earR = Math.max(0, this.earR - dt * 5);
    this.rig.earT0 = S(this.earL * 9.4) * 0.35 * this.earL; this.rig.earT1 = S(this.earR * 9.4) * 0.35 * this.earR;
    // breathing + blinking
    const rate = asleep ? 1.5 : loco ? 5 : 2.4; this.brPh = (this.brPh || 0) + dt * rate; this.rig.breath = S(this.brPh) * (asleep ? 1.5 : 0.7);
    if ((this.blinkT -= dt) < 0) { this.blinkT = this.rnd() < 0.2 ? 0.28 : 1.8 + this.rnd() * 4; this.blinkV = 1; }
    this.blinkV = Math.max(0, this.blinkV - dt * 6.5);
    const bl = Math.max(P[I.blink], S(this.blinkV * Math.PI), st.emo === 'sleepy' ? 0.45 : 0), hp = Math.max(P[I.happy], (st.emo === 'love' || st.emo === 'laugh') && !asleep ? 0.9 : 0);
    const f = this.face; if (f) f.set(bl * (1 - hp), hp, this.eyeX, this.eyeY);
    if (this.jumpY) P[I.pitch] += this.jumpY;
    P[I.pitch] += st.slope || 0;
    this.rig.apply(P);
  }
  rnd() { this.seed2 = ((this.seed2 ?? Math.floor(this.seed * 1e6)) * 16807 + 11) % 2147483647; return this.seed2 / 2147483647; }
  pose(dt, fn) { const T = this.T; T[I.hy] = 1; T[I.flat] = 1; fn(T, this.t, this, dt); }
  feet(T, fx, fy, fz, hx, hy, hz) { for (let i = 0; i < 4; i++) { const o = I.x0 + i * 4, f = i < 2; T[o] = f ? fx : hx; T[o + 1] = f ? fy : hy; T[o + 2] = f ? fz : hz; } }
  cry(kind) { if (this.sound) this.sound(kind); }

  /** Parrot: fewer bones, own little repertoire. */
  updateParrot(dt, st) {
    const r = this.rig, { q, p, bones } = r, s = r.s, a = this.anim, t = this.t, tm = this.time, fly = LOCO[a] || a === 'jump', asleep = a === 'sleep' || a === 'lie';
    const P = this.pp || (this.pp = new Float32Array(12)), T = this.pt || (this.pt = new Float32Array(12)); T.fill(0); // y, pitch, headYaw, headPitch, headRoll, wingOpen, flap, tail, beak, crouch, blink, bodyYaw
    if ((this.idleT -= dt) < 0) { this.idleT = 0.7 + this.rnd() * 2.2; this.idleY = (this.rnd() - 0.5) * 1.9; this.idleP = (this.rnd() - 0.5) * 0.5; this.idleR = this.rnd() < 0.35 ? (this.rnd() - 0.5) * 1.3 : 0; this.idleK = this.rnd(); }
    if (fly) { T[5] = 1.25; T[6] = 1; T[1] = -0.65; T[3] = 0.55; T[7] = -0.3; }
    else if (asleep) { T[2] = 2.5; T[3] = -0.35; T[9] = 0.45; T[10] = 1; }
    else if (a === 'eat' || a === 'drink') { const k = 0.5 + 0.5 * S(t * 5); T[1] = -0.55 - 0.3 * k; T[3] = -0.3 - 0.35 * k; T[8] = 0.3 * k; }
    else if (a === 'play' || a === 'happy' || a === 'dance') { T[0] = Math.abs(S(t * 6)) * 0.03; T[1] = S(t * 6) * 0.15; T[4] = S(t * 3) * 0.5; T[5] = 0.7 * win(t % 2.4, 0.2, 1.4); T[6] = 0.7; T[8] = 0.25; }
    else if (a === 'bark' || a === 'talk') { T[1] = 0.1; T[3] = 0.25 + S(t * 9) * 0.1; T[8] = Math.max(0, S(t * 9)) * 0.5; T[5] = 0.18; }
    else if (a === 'wash') { T[2] = 1.7 * S(Math.floor(t / 2.5) * Math.PI + 1.57); T[3] = -0.75 + S(t * 11) * 0.1; T[5] = 0.25; T[8] = Math.max(0, S(t * 11)) * 0.25; }
    else if (a === 'pet') { T[3] = -0.5; T[4] = 0.35 + S(t * 3) * 0.12; T[10] = 0.9; T[9] = 0.2; }
    else if (a === 'stretch') { const k = win(t % 3, 0.2, 2.6, 0.5); T[5] = k * 1.35; T[1] = -0.35 * k; T[7] = -0.3 * k; }
    else { T[2] = this.idleY; T[3] = this.idleP; T[4] = this.idleR; T[0] = this.idleK > 0.75 ? Math.abs(S(tm * 7)) * 0.008 : 0; if (st.look && st.look.on) { T[2] = clamp(st.look.yaw, -1.4, 1.4); T[3] = clamp(st.look.pitch, -0.5, 0.6); } }
    for (let i = 0; i < 12; i++) P[i] = damp(P[i], T[i], i === 2 || i === 3 || i === 4 ? 13 : 10, dt);
    P[8] = T[8];
    const br = S(tm * 2.6) * 0.006, flap = P[6] * S(tm * 21);
    q[0].setFromAxisAngle(X, -P[1] + 0.1); p[0].set(0, r.rest[0].y + P[0] * s + (fly ? 0.012 * S(tm * 21 + 2) : 0) - P[9] * 0.02 * s, 0);
    qH.setFromAxisAngle(Y, P[2]).multiply(q1.setFromAxisAngle(X, -P[3])).multiply(q1.setFromAxisAngle(Z, P[4]));
    const rel = (i, par, qq) => { p[i].copy(r.rest[i]).sub(r.rest[par]).applyQuaternion(q[par]).add(p[par]); q[i].copy(qq); };
    rel(B.head, 0, qH); rel(B.jaw, B.head, q2.copy(qH).multiply(q1.setFromAxisAngle(X, P[8])));
    for (let i = 0; i < 2; i++) { const sx = i ? -1 : 1, w = i ? B.earR : B.earL, tb = i ? B.fr + 1 : B.fl + 1;
      rel(w, 0, q2.copy(q[0]).multiply(q1.setFromAxisAngle(Z, sx * (P[5] * 1.15 + flap * 0.75 * P[5] / 1.25))).multiply(q1.setFromAxisAngle(X, P[5] * 0.75)));
      rel(tb, w, q3.copy(q2).multiply(q1.setFromAxisAngle(Z, sx * (P[5] * 0.3 + P[5] * P[6] * 0.3 * S(tm * 21 - 1.1)))).multiply(q1.setFromAxisAngle(X, P[5] * 0.4))); }
    rel(B.tail, 0, q2.copy(q[0]).multiply(q1.setFromAxisAngle(X, P[7] + S(tm * 1.7) * 0.05))); rel(B.tail + 1, B.tail, q3.copy(q2).multiply(q1.setFromAxisAngle(X, S(tm * 1.7 - 0.8) * 0.06)));
    for (let i = 0; i < 2; i++) { const l = i ? B.hr : B.hl; rel(l, 0, q2.identity()); if (fly) { q[l].setFromAxisAngle(X, 0.9); p[l].y += 0.012; } else p[l].set(r.rest[l].x, r.rest[l].y + P[0] * s, r.rest[l].z); }
    for (let i = 0; i < B.N; i++) bones[i].matrixWorld.compose(p[i], q[i], ONE);
    sc.setScalar(1 + br * 2); bones[0].matrixWorld.scale(sc);
    if ((this.blinkT -= dt) < 0) { this.blinkT = 1.5 + this.rnd() * 3; this.blinkV = 1; } this.blinkV = Math.max(0, this.blinkV - dt * 7);
    if (this.face) this.face.set(Math.max(P[10], S(this.blinkV * Math.PI)), 0, 0, 0);
  }
}

const LOCO = { walk: 1, trot: 1, run: 1, fastwalk: 1 };
const FREE = { idle: 1, sit: 1, lie: 0.7, walk: 0.35, trot: 0.15 };
const ALIAS = { rest: 'lie', wake: 'stretch', drink: 'eat', meow: 'bark', talk: 'bark', wash: 'wash', cheer: 'happy', dance: 'happy', wag: 'happy', wave: 'happy', dig: 'sniff', sit_talk: 'sit', scratch: 'wash', hug: 'pet', lick: 'wash', death: 'sleep' };

const IDLE = (T, t, a) => { T[I.bx] = S(a.time * 0.7) * 0.03; T[I.roll] = S(a.time * 0.7) * 0.015; T[I.tailP] = a.cat ? 0.25 : 0.1; };
/** Foot targets move back exactly at body speed while planted, so feet never slide. */
function locomotion(T, t, a, dt) {
  const v = Math.max(0.05, a.st.speed), h = a.rig.h, run = a.anim === 'run', trot = a.anim === 'trot';
  const S0 = h * (run ? 1.25 : trot ? 1.0 : 0.85);                      // stance travel
  let f = run ? 1.9 + 0.45 / h * 0.28 : trot ? 1.3 + 0.3 / h : 0.75 + 0.22 / h, duty = S0 * f / v;
  duty = clamp(duty, run ? 0.2 : trot ? 0.34 : 0.55, run ? 0.42 : trot ? 0.55 : 0.72); f = duty * v / S0;
  if (f > 6) f = 6;                                                     // very small legs: longer reach instead of blur
  const st = duty * v / f; a.phase = (a.phase + dt * f) % 1;
  const o = run ? RUN : trot ? TROT : WALK;
  for (let i = 0; i < 4; i++) {
    const u = (a.phase + o[i]) % 1, k = I.x0 + i * 4, front = i < 2; let z, y = 0, p = 0;
    if (u < duty) { const q = u / duty; z = st * (0.5 - q); p = q > 0.75 ? (q - 0.75) * 2.4 : 0; }
    else { const q = (u - duty) / (1 - duty), e = q * q * (3 - 2 * q); z = st * (-0.5 + e); y = S(q * Math.PI) * h * (run ? 0.42 : trot ? 0.34 : 0.24); p = 0.6 * (1 - q) * 2 * S(q * Math.PI) + (front ? 0.5 : 0.3) * S(q * Math.PI); }
    T[k + 1] = y / h; T[k + 2] = z / h + (front ? 0.04 : -0.04); T[k + 3] = p; T[k] = -0.04;
  }
  const w = a.phase * Math.PI * 2;
  if (run) { T[I.by] = 0.05 + S(w + 0.6) * 0.12; T[I.pitch] = S(w - 0.7) * 0.13; T[I.arch] = S(w + 2.2) * 0.2; T[I.neckP] = 0.35 + S(w) * 0.12; T[I.headP] = 0.05; T[I.tailP] = a.cat ? 0.1 : 0.35; T[I.earP] = -0.5 + S(w - 1) * 0.3; T[I.earZ] = 0.15 + 0.15 * S(w - 1); T[I.jaw] = a.cat ? 0 : 0.35; }
  else if (trot) { T[I.by] = Math.abs(S(w)) * 0.09 - 0.02; T[I.roll] = S(w) * 0.03; T[I.neckP] = 0.12; T[I.headP] = Math.abs(S(w + 0.5)) * 0.06; T[I.tailP] = a.cat ? 0.6 : 0.55; T[I.earP] = Math.abs(S(w - 0.6)) * 0.28 - 0.12; T[I.earZ] = Math.abs(S(w - 0.6)) * 0.25; T[I.jaw] = a.cat ? 0 : 0.26; T[I.curl] = S(w) * 0.04; }
  else { T[I.by] = S(w * 2) * 0.02 - 0.02; T[I.roll] = S(w) * 0.05; T[I.yaw] = S(w) * 0.05; T[I.curl] = -S(w) * 0.06; T[I.neckP] = 0.1 + S(w * 2 + 1) * 0.05; T[I.headP] = S(w * 2) * 0.03; T[I.tailP] = a.cat ? 0.95 : 0.35; T[I.tailC] = a.cat ? 0.12 : 0; T[I.tailY] = S(w) * 0.14; }
  T[I.curl] += clamp(a.st.yawRate * 0.09, -0.28, 0.28); T[I.headY] += clamp(a.st.yawRate * 0.12, -0.45, 0.45);
}
const WALK = [0.25, 0.75, 0, 0.5], TROT = [0, 0.5, 0.5, 0], RUN = [0.52, 0.62, 0.0, 0.1];

function sit(T, t, a) {
  const c = Math.cos(a.sitP), back = a.LR * (1 - c);
  T[I.hy] = a.kRump; T[I.pitch] = a.sitP; T[I.bz] = back * 0.45 + 0.1; T[I.arch] = a.cat ? -0.02 : -0.06;
  a.feet(T, -0.05, 0, -back * 0.55 + 0.1, 0.16, 0, 0.42 + back * 0.3);
  T[I.tailP] = a.sitP * 0.2 - (a.cat ? 0.25 : 0.05); T[I.tailY] = a.cat ? 0.9 : 0; T[I.tailCY] = a.cat ? 0.5 : 0; T[I.tailC] = a.cat ? 0.1 : 0.05; T[I.neckP] = 0.05;
}
function lie(T, t, a) {
  T[I.hy] = a.kLie; T[I.pitch] = 0.02;
  if (a.cat) { a.feet(T, -0.08, -0.08, 0.1, 0.12, -0.08, 0.4); T[I.tailY] = 1.0; T[I.tailCY] = 0.45; T[I.tailP] = -0.75; T[I.tailC] = -0.05; T[I.neckP] = -0.05; T[I.headP] = 0; T[I.blink] = 0.3; }
  else { a.feet(T, 0.06, -0.09, 0.5, 0.3, -0.08, 0.42); T[I.croll] = 0; T[I.tailP] = -0.45; T[I.tailY] = 0.25; T[I.neckP] = 0; T[I.jaw] = 0.14; }
}
function sleep(T, t, a) {
  const br = S((a.brPh || 0)) * 0.012;
  T[I.hy] = a.kLie * 0.96 + br; T[I.blink] = 1; T[I.earP] = -0.18;
  if (a.cat || a.A.spec.s < 0.7) { // doughnut
    T[I.yaw] = -0.75; T[I.curl] = 0.72; T[I.roll] = 0.22; T[I.bx] = 0.1; T[I.bz] = 0.35;
    T[I.neckP] = 0.9; T[I.neckY] = 0.55; T[I.headY] = 1.75; T[I.headP] = -0.28; T[I.headR] = -0.3;
    a.feet(T, 0, -0.1, 0.1, 0, -0.1, 0.4); T[I.x0] = 0.7; T[I.z0] = -0.05; T[I.x1] = -0.55; T[I.z1] = 0.12; T[I.x2] = 0.6; T[I.z2] = 0.45; T[I.x3] = -0.5; T[I.z3] = 0.5;
    T[I.tailY] = -1.0; T[I.tailCY] = -0.75; T[I.tailP] = -0.8; T[I.tailC] = -0.02; T[I.flat] = 0.4;
  } else {
    T[I.croll] = 0.12; T[I.roll] = 0.22; T[I.curl] = 0.12;
    a.feet(T, 0.12, -0.1, 0.56, 0.3, -0.08, 0.42); T[I.x3] = 0.05; T[I.x2] = 0.5; T[I.neckP] = 1.18; T[I.headP] = -0.03; T[I.headY] = 0.22; T[I.headR] = 0.1; T[I.tailP] = -0.5; T[I.tailY] = 0.75; T[I.tailCY] = 0.3; T[I.earZ] = 0.1;
    const dream = win(t % 9, 6, 7.6); T[I.z0] += S(t * 22) * 0.05 * dream; T[I.earP] += S(t * 17) * 0.12 * dream;   // dreaming twitch
  }
}
const POSES = {
  idle: IDLE, walk: locomotion, trot: locomotion, run: locomotion, sit, lie, sleep,
  eat(T, t, a) { const c = S(t * 7.5); T[I.neckP] = a.cat ? 1.18 : 1.3; T[I.headP] = -0.5 + c * 0.06; T[I.jaw] = 0.18 + Math.max(0, c) * 0.24; T[I.arch] = 0.13; T[I.pitch] = -0.14; T[I.hy] = a.cat ? 0.86 : 1; T[I.tailP] = a.cat ? -0.1 : 0.2; if (a.cat) a.feet(T, 0, 0, 0.12, 0.05, 0, 0.12); else a.feet(T, 0.12, 0, 0.12, 0, 0, 0); T[I.by] = -0.05; T[I.blink] = a.cat ? 0.35 : 0.1; },
  sniff(T, t, a) { const c = S(t * 13) * win(t % 2.2, 0, 1.5); T[I.neckP] = 1.45 + S(t * 0.9) * 0.12; T[I.headP] = -0.45 + c * 0.05; T[I.headY] = S(t * 1.4) * 0.45; T[I.arch] = 0.1; T[I.pitch] = -0.13; T[I.tailP] = 0.35; a.feet(T, 0.08, 0, 0.1, 0, 0, 0); },
  bark(T, t, a) {
    if (a.cat) { const m = win(t % 2.6, 0.2, 1.1, 0.2); T[I.headP] = 0.28 * m; T[I.jaw] = 0.62 * m; T[I.tailP] = 0.7; T[I.neckP] = -0.1 * m; T[I.blink] = 0.4 * m; if (t % 2.6 > 0.2 && a.beat <= Math.floor(t / 2.6)) { a.beat = Math.floor(t / 2.6) + 1; a.cry('meow'); } return; }
    const c = t % 1.7, k = Math.max(win(c, 0.1, 0.36, 0.09), win(c, 0.5, 0.78, 0.09)); const n = Math.floor(t / 1.7) * 2 + (c > 0.1 ? 1 : 0) + (c > 0.5 ? 1 : 0); if (n > a.beat) { a.beat = n; a.cry('bark'); }
    T[I.headP] = 0.12 + 0.24 * k; T[I.jaw] = 0.08 + 0.55 * k; T[I.pitch] = 0.09 * k; T[I.bz] = 0.1 * k; T[I.neckP] = 0.05 + 0.18 * k; T[I.earP] = -0.35 * k; T[I.tailP] = 0.7; for (const o of [I.y0, I.y1]) T[o] = 0.13 * k;
  },
  play(T, t, a) { // bow, wiggle, pounce
    const c = t % 3.2, bow = win(c, 0, 1.9, 0.3), hop = win(c, 2.0, 2.75, 0.2);
    T[I.pitch] = -0.42 * bow + 0.2 * hop; T[I.hy] = 1 - 0.04 * bow; T[I.by] = 0.45 * hop; T[I.bz] = -0.15 * bow + 0.15 * hop; T[I.yaw] = S(t * 9) * 0.1 * bow; T[I.neckP] = -0.35 * bow; T[I.headP] = 0.12 + 0.12 * bow; T[I.headR] = S(t * 2.3) * 0.2; T[I.jaw] = a.cat ? 0 : 0.4; T[I.tailP] = 0.95; T[I.earP] = 0.1; T[I.happy] = a.cat ? 0 : 0.0;
    a.feet(T, 0.1, 0.3 * hop, 0.55 * bow + 0.35 * hop, 0.04, 0.25 * hop, -0.05 * bow);
    if (a.cat) { const b = win(c, 0.4, 1.7, 0.2) * Math.max(0, S(t * 11)); T[I.y0] += b * 0.7; T[I.z0] += b * 0.25; }
  },
  happy(T, t, a) { const b = Math.abs(S(t * 7)); T[I.by] = 0.1 * b; T[I.pitch] = 0.07 * b; T[I.y0] = 0.16 * b; T[I.y1] = 0.16 * Math.abs(S(t * 7 + 0.6)); T[I.headP] = 0.2; T[I.jaw] = a.cat ? 0 : 0.4; T[I.tailP] = 0.85; T[I.earP] = -0.15; T[I.happy] = win(t % 3, 0.4, 2.3); },
  pet(T, t, a) { // leans into the hand, eyes shut with pleasure
    if (a.cat) { T[I.arch] = -0.12 - 0.05 * S(t * 2.2); T[I.pitch] = -0.05 + 0.06 * S(t * 2.2); T[I.tailP] = 1.15; T[I.tailC] = 0.12; T[I.headP] = 0.22 + 0.08 * S(t * 2.2); T[I.headR] = S(t * 1.1) * 0.3; T[I.roll] = S(t * 1.1) * 0.07; T[I.happy] = 1; T[I.bx] = S(t * 1.1) * 0.09; }
    else { sit(T, t, a); T[I.headP] = 0.32; T[I.headR] = 0.2 * S(t * 1.2); T[I.earP] = -0.4; T[I.jaw] = 0.36; T[I.happy] = win(t % 4, 0.3, 3.4); const p = win(t % 4, 1.2, 3, 0.4); T[I.y0] = 0.45 * p; T[I.z0] += 0.42 * p; T[I.p0] = 0.7 * p; }
  },
  stretch(T, t, a) {
    const c = t % 4.4, A = win(c, 0.1, 2.0, 0.5), b = win(c, 2.2, 4.0, 0.5);
    T[I.pitch] = -0.5 * A + 0.1 * b; T[I.bz] = -0.3 * A + 0.28 * b; T[I.arch] = (a.cat ? -0.14 : -0.1) * A - 0.05 * b; T[I.neckP] = -0.25 * A + 0.1 * b; T[I.headP] = 0.18 * A + 0.35 * b; T[I.jaw] = 0.75 * win(c, 0.7, 1.7, 0.3); T[I.blink] = Math.max(A, b) * 0.95; T[I.tailP] = 0.9 * A - 0.2 * b; T[I.tailC] = 0.2 * A; T[I.earP] = -0.35 * A;
    a.feet(T, 0, 0, 0.75 * A, 0, 0, 0); T[I.z2] = -0.55 * b; T[I.p2] = 0.8 * b; T[I.z3] = -0.1 * b;
    if (a.cat && c > 4.0) T[I.arch] = 0.1;
  },
  wash(T, t, a) { // sits, licks a paw, wipes the face
    sit(T, t, a); const c = t % 5, wipe = win(c, 2.6, 4.6, 0.3), l = S(t * 8.5);
    T[I.y0] = 0.98 + 0.42 * wipe + (wipe > 0.1 ? S(t * 5) * 0.2 : l * 0.03); T[I.z0] += 0.95 - 0.1 * wipe; T[I.x0] = -0.24 - 0.02 * wipe; T[I.p0] = 1.2 - 0.9 * wipe;
    T[I.headP] = -0.32 + 0.1 * l * (1 - wipe) - 0.1 * wipe; T[I.headY] = 0.12 + 0.12 * wipe; T[I.headR] = 0.35 * wipe; T[I.neckP] = 0.5; T[I.jaw] = (0.3 + 0.2 * l) * (1 - wipe); T[I.blink] = 0.75 + 0.25 * wipe; T[I.happy] = 0; T[I.earP] = -0.2 * wipe;
  },
  jump(T, t, a) { // st.jump 0..1: crouch → leap → land
    const k = a.st.jump, up = a.st.jumpUp ? 1 : -1, cr = 1 - ease(k / 0.22), fl = win(k, 0.18, 0.86, 0.2), ld = ease((k - 0.82) / 0.1) * (1 - ease((k - 0.92) / 0.08));
    T[I.hy] = 1 - 0.4 * cr - 0.28 * ld; T[I.pitch] = (up > 0 ? 0.5 : 0.1) * fl * (1 - k) * 1.6 - 0.42 * fl * k + 0.12 * cr; T[I.arch] = -0.12 * fl; T[I.headP] = up > 0 ? 0.25 * (1 - k) : -0.35 * (1 - k); T[I.earP] = -0.35 * fl; T[I.tailP] = 0.5 * fl; T[I.neckP] = 0.2 * fl;
    a.feet(T, 0, 0.35 * fl, 0.6 * fl, 0, 0.1 * fl, -0.55 * fl * (1 - k) + 0.3 * fl * k); T[I.p2] = T[I.p3] = 0.8 * fl * (1 - k); T[I.flat] = 1 - 0.4 * fl;
  },
};
export const PET_ANIMS = Object.keys(POSES);
