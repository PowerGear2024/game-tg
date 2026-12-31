/** Body proportions, bones, flat-array FK and the GPU skeleton. Model space: feet at y=0, facing +z, character's left = +x. */
import * as THREE from 'three';
import { keyed, sat, lerp, gauss } from './meshkit.js';

export const BONES = ['hips', 'spine', 'chest', 'neck', 'head',
  'clavL', 'armL', 'foreL', 'handL', 'fingL', 'fing2L', 'thumbL', 'clavR', 'armR', 'foreR', 'handR', 'fingR', 'fing2R', 'thumbR',
  'thighL', 'shinL', 'footL', 'toeL', 'thighR', 'shinR', 'footR', 'toeR',
  'skirt', 'hairB', 'hairB2', 'hairL', 'hairR',
  'jaw', 'eyeL', 'eyeR', 'lidUL', 'lidUR', 'lidLL', 'lidLR', 'browL', 'browR', 'mouthL', 'mouthR', 'lipU', 'lipD', 'cheekL', 'cheekR',
  'elbL', 'elbR', 'twiL', 'twiR', 'shrL', 'shrR']; // helpers: half elbow, half wrist twist, shoulder without twist
export const B = Object.fromEntries(BONES.map((n, i) => [n, i]));
export const NB = BONES.length;
const par = { hips: null, spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck', skirt: 'hips', hairB: 'head', hairB2: 'hairB', hairL: 'head', hairR: 'head',
  jaw: 'head', eyeL: 'head', eyeR: 'head', lidUL: 'head', lidUR: 'head', lidLL: 'head', lidLR: 'head', browL: 'head', browR: 'head', mouthL: 'head', mouthR: 'head', lipU: 'head', lipD: 'head', cheekL: 'head', cheekR: 'head' };
for (const s of ['L', 'R']) Object.assign(par, { ['clav' + s]: 'chest', ['arm' + s]: 'clav' + s, ['fore' + s]: 'arm' + s, ['hand' + s]: 'fore' + s, ['fing' + s]: 'hand' + s, ['fing2' + s]: 'fing' + s, ['thumb' + s]: 'hand' + s,
  ['elb' + s]: 'arm' + s, ['twi' + s]: 'fore' + s, ['shr' + s]: 'clav' + s, ['thigh' + s]: 'hips', ['shin' + s]: 'thigh' + s, ['foot' + s]: 'shin' + s, ['toe' + s]: 'foot' + s });
export const PARENT = BONES.map((n) => (par[n] ? B[par[n]] : -1));
export const BIND_A = 0.55; // arms are modelled this far from the body

const HEAD_H = { child: 0.49, teen: 0.535, young: 0.56, adult: 0.565, senior: 0.565 };
const HREF = { child: 1.15, teen: 1.5, young: 1.65, adult: 1.66, senior: 1.6 };

/** All measurements the builders and the animator need. */
export function dims(look) {
  const D = { look, H: look.height, age: look.age, f: look.gender === 'f', body: look.body };
  const child = D.age === 'child', teen = D.age === 'teen', H = D.H;
  const hh = (D.hh = HEAD_H[D.age] * (1 + ((H - HREF[D.age]) / HREF[D.age]) * 0.45));
  D.chinY = H - 0.035 - hh;
  const s = (D.s = D.chinY / 1.04);                      // body scale
  const g = (D.g = child ? 1.3 : teen ? 1.1 : 1.08);       // extra girth for small bodies
  D.kg = s * g;
  const st = D.body === 'stout', sl = D.body === 'slim', at = D.body === 'athletic', F = D.f && !child;
  D.neckY = D.chinY + 0.005 * s; D.hipY = D.chinY * (child ? 0.485 : 0.515);
  D.shY = lerp(D.hipY, D.neckY, 0.785); D.shX = (F ? 0.118 : 0.13) * D.kg * (at ? 1.1 : sl ? 0.93 : st ? 1.08 : 1);
  D.hipX = 0.071 * D.kg * (st ? 1.12 : 1); D.ank = 0.068 * s * (child ? 1.12 : 1);
  const leg = D.hipY - D.ank; D.thigh = leg * 0.51; D.shin = leg * 0.49;
  D.upper = (child ? 0.2 : 0.19) * s; D.fore = (child ? 0.185 : 0.176) * s; D.hand = 0.128 * s * (child ? 1.12 : F ? 0.94 : 1.02);
  D.foot = 0.228 * s * (child ? 1.15 : F ? 0.94 : 1.02);
  const W = (st ? 1.17 : sl ? 0.9 : 1), wt = W * (at ? 0.98 : 1) * (F ? 0.88 : 1), top = W * (at ? 1.1 : 1) * (F ? 0.9 : 1), hp = W * (F ? 1.03 : 0.98), be = st ? 0.055 : child ? 0.012 : D.age === 'senior' ? 0.018 : 0;
  // f: 0 = hip joints, 1 = neck base  → half width, front depth, back depth
  const K = [[-0.2, 0.04 * hp, 0.04, 0.05], [-0.1, 0.104 * hp, 0.07, 0.1], [0.03, 0.143 * hp, 0.098, 0.121], [0.18, 0.146 * lerp(hp, wt, 0.4), 0.104 + be * 0.7, 0.108], [0.37, 0.133 * wt, 0.1 + be, 0.095],
    [0.58, 0.142 * lerp(wt, top, 0.6), 0.105 + be * 0.45 + (F ? 0.014 : 0), 0.1], [0.74, 0.143 * top, 0.104 + (F ? 0.006 : at ? 0.01 : 0), 0.1], [0.85, 0.12 * top, 0.088, 0.09], [0.92, 0.089 * top, 0.069, 0.074], [0.965, 0.068, 0.059, 0.064], [1.02, 0.055, 0.054, 0.056], [1.2, 0.053, 0.053, 0.055]];
  const kf = keyed(K), q = [0, 0, 0], exp = 2 / 2.35;
  /** torso surface: angle a (0 front, + to left), f height fraction, offset outward */
  D.torso = (a, f, off, out) => {
    kf(f, q); const sn = Math.sin(a), cs = Math.cos(a), k = D.kg;
    let w = q[0] * k + off, d = (cs >= 0 ? q[1] : q[2]) * k + off;
    if (F) d += cs > 0 ? 0.016 * k * gauss(f - 0.63, 0.085) * gauss(Math.abs(sn) - 0.5, 0.3) : 0;
    return out.set(Math.sign(sn) * Math.pow(Math.abs(sn), exp) * w, lerp(D.hipY, D.neckY, f), Math.sign(cs) * Math.pow(Math.abs(cs), exp) * d);
  };
  D.torsoY = (f) => lerp(D.hipY, D.neckY, f); D.torsoF = (y) => (y - D.hipY) / (D.neckY - D.hipY);
  const lim = D.kg * (st ? 1.14 : sl ? 0.9 : at ? 1.1 : 1);
  const ar = keyed([[0, 0.053], [0.2, 0.049], [0.42, 0.041], [0.53, 0.0425], [0.68, 0.041], [0.88, 0.032], [1, 0.0285]]), lr = keyed([[0, 0.087], [0.25, 0.078], [0.5, 0.058], [0.62, 0.058], [1, 0.042]]), o1 = [0];
  D.armR = (t) => ar(t, o1)[0] * lim * (child ? 0.86 : 1) * (F ? 0.88 : 1); D.legR = (t) => lr(t, o1)[0] * lim * (F ? 0.98 : 1);

  // head
  const hs = hh / 0.55, sh = look.face.shape;
  D.hs = hs; D.rx = 0.254 * hs * ({ round: 1.04, oval: 1.0, square: 1.02, heart: 1.03, long: 0.96 }[sh] || 1); D.ry = hh / 2; D.rz = 0.238 * hs;
  D.cY = D.chinY + D.ry; D.cZ = 0.018 * hs;
  const hips = [0, D.hipY + 0.02 * s, 0], sp = [0, D.torsoY(0.3), 0], ch = [0, D.torsoY(0.58), 0], nk = [0, D.torsoY(0.95), -0.004], hd = [0, D.chinY + 0.055 * hs, 0];
  D.bind = new Float32Array(NB * 3); const set = (n, x, y, z) => D.bind.set([x, y, z], B[n] * 3);
  set('hips', ...hips); set('spine', ...sp); set('chest', ...ch); set('neck', ...nk); set('head', ...hd); set('skirt', 0, D.torsoY(0.2), 0);
  // eyes
  const es = hs * 0.97 * ({ child: 1.06, teen: 1.0 }[D.age] || 0.95) * ({ wide: 1.05, sleepy: 0.98, almond: 0.98 }[look.face.eyeShape] || 1) * (D.f ? 1.03 : 0.96);
  D.eye = { x: 0.106 * hs * (sh === 'long' ? 0.96 : 1), y: D.cY - 0.05 * hs, R: 0.069 * es, rho: 0.0505 * es, sy: { wide: 1.5, almond: 1.34, sleepy: 1.36, round: 1.44 }[look.face.eyeShape] || 1.44, tilt: 0.2, roll: { almond: 0.12, sleepy: -0.06 }[look.face.eyeShape] || 0.03 };
  // arm chain in rest space (hanging down)
  D.off = new Float32Array(NB * 3);
  D.finish = () => {
    for (let b = 0; b < NB; b++) { const p = PARENT[b]; if (p < 0) { D.off.set(D.bind.subarray(b * 3, b * 3 + 3), b * 3); continue; } for (let k = 0; k < 3; k++) D.off[b * 3 + k] = D.bind[b * 3 + k] - D.bind[p * 3 + k]; }
    for (const [S, sg] of [['L', 1], ['R', -1]]) {
      const o = (n, x, y, z) => D.off.set([x, y, z], B[n + S] * 3);
      o('fore', 0, -D.upper, 0); o('elb', 0, -D.upper, 0); o('twi', 0, -D.fore, 0); o('hand', 0, -D.fore, 0); o('fing', 0, -D.hand * 0.5, 0); o('fing2', 0, -D.hand * 0.24, 0); o('thumb', sg * -0.004 * s, -D.hand * 0.16, D.hand * 0.2);
    }
  };
  for (const [S, sg] of [['L', 1], ['R', -1]]) {
    set('clav' + S, sg * D.shX * 0.35, D.shY, 0); set('arm' + S, sg * D.shX, D.shY, 0);
    const c = Math.cos(BIND_A), sn = Math.sin(BIND_A) * sg, at2 = (x, y, z) => [sg * D.shX + x * c - y * sn, D.shY + x * sn + y * c, z];
    set('fore' + S, ...at2(0, -D.upper, 0)); set('elb' + S, ...at2(0, -D.upper, 0)); set('twi' + S, ...at2(0, -D.upper - D.fore, 0)); set('shr' + S, sg * D.shX, D.shY, 0); set('hand' + S, ...at2(0, -D.upper - D.fore, 0));
    set('fing' + S, ...at2(0, -D.upper - D.fore - D.hand * 0.5, 0)); set('fing2' + S, ...at2(0, -D.upper - D.fore - D.hand * 0.74, 0)); set('thumb' + S, ...at2(sg * -0.004 * s, -D.upper - D.fore - D.hand * 0.16, D.hand * 0.2));
    set('thigh' + S, sg * D.hipX, D.hipY, 0); set('shin' + S, sg * D.hipX, D.hipY - D.thigh, 0); set('foot' + S, sg * D.hipX, D.ank, 0); set('toe' + S, sg * D.hipX, 0.02 * s, D.foot * 0.42);
  }
  return D;
}

/** Matrix taking "arm hanging down" local space (origin at shoulder) to bind space. */
export function armMatrix(D, sg) {
  return new THREE.Matrix4().makeRotationZ(BIND_A * sg).setPosition(sg * D.shX, D.shY, 0);
}

const qa = new THREE.Quaternion();
/** Bind-pose world rotations (only the arm chain is rotated). */
const BINDQ = (() => { const q = new Float32Array(NB * 4); for (let b = 0; b < NB; b++) { const n = BONES[b], m = n.match(/^(arm|fore|hand|fing|fing2|thumb|elb|twi|shr)([LR])$/); qa.setFromAxisAngle(new THREE.Vector3(0, 0, 1), m ? (m[2] === 'L' ? BIND_A : -BIND_A) : 0); q.set([qa.x, qa.y, qa.z, qa.w], b * 4); } return q; })();

/** Skeleton whose matrices are written by Fk directly (model space, detached bind). */
export class RigSkeleton extends THREE.Skeleton {
  constructor() {
    const b = new THREE.Bone(); super(new Array(NB).fill(b), new Array(NB).fill(new THREE.Matrix4()));
    this.dirty = true;
  }
  update() { if (this.dirty && this.boneTexture) { this.boneTexture.needsUpdate = true; this.dirty = false; } }
}

/** Pose evaluation: local quaternions q, extra translations t → world (model space) Q,P → skin matrices. */
export class Fk {
  constructor(D) {
    this.D = D; this.q = new Float32Array(NB * 4); this.t = new Float32Array(NB * 3); this.Q = new Float32Array(NB * 4); this.P = new Float32Array(NB * 3);
    this.sy = new Float32Array(NB).fill(1); this.es = new Float32Array(6); // eye bones handled in skin()
    for (let b = 0; b < NB; b++) this.q[b * 4 + 3] = 1;
  }
  /** compute world transform of one bone (parents must be done) */
  bone(b) {
    const { q, t, Q, P, D, sy } = this, p = PARENT[b], i = b * 4, j = b * 3;
    let x = D.off[j] + t[j], y = D.off[j + 1] + t[j + 1], z = D.off[j + 2] + t[j + 2];
    if (p < 0) { Q[i] = q[i]; Q[i + 1] = q[i + 1]; Q[i + 2] = q[i + 2]; Q[i + 3] = q[i + 3]; P[j] = x; P[j + 1] = y; P[j + 2] = z; return; }
    y *= sy[p];
    const k = p * 4, l = p * 3, ax = Q[k], ay = Q[k + 1], az = Q[k + 2], aw = Q[k + 3], bx = q[i], by = q[i + 1], bz = q[i + 2], bw = q[i + 3];
    Q[i] = ax * bw + aw * bx + ay * bz - az * by; Q[i + 1] = ay * bw + aw * by + az * bx - ax * bz; Q[i + 2] = az * bw + aw * bz + ax * by - ay * bx; Q[i + 3] = aw * bw - ax * bx - ay * by - az * bz;
    const tx = 2 * (ay * z - az * y), ty = 2 * (az * x - ax * z), tz = 2 * (ax * y - ay * x);
    P[j] = P[l] + x + aw * tx + ay * tz - az * ty; P[j + 1] = P[l + 1] + y + aw * ty + az * tx - ax * tz; P[j + 2] = P[l + 2] + z + aw * tz + ax * ty - ay * tx;
  }
  range(a, b) { for (let i = a; i <= b; i++) this.bone(i); }
  all() { this.helpers(); this.range(0, NB - 1); }
  /** half rotations that keep the volume of elbow, wrist and shoulder */
  helpers() {
    const q = this.q; for (let s = 0; s < 2; s++) {
      const a = (s ? B.armR : B.armL) * 4, f = (s ? B.foreR : B.foreL) * 4, h = (s ? B.handR : B.handL) * 4;
      half(q, (B.elbL + s) * 4, q[f], q[f + 1], q[f + 2], q[f + 3], 1); half(q, (B.twiL + s) * 4, 0, q[h + 1], 0, q[h + 3], 1);
      const l = Math.hypot(q[a + 1], q[a + 3]) || 1, y = -q[a + 1] / l, w = q[a + 3] / l, x = q[a], z = q[a + 2], ay = q[a + 1], aw = q[a + 3]; // swing = arm · twist⁻¹
      half(q, (B.shrL + s) * 4, x * w - z * y, aw * y + ay * w, z * w + x * y, aw * w - ay * y, 0.7);
    }
  }
  skin(m) {
    const { Q, P, D, sy } = this;
    for (let b = 0; b < NB; b++) {
      const i = b * 4, j = b * 3, o = b * 16, nx = -BINDQ[i], ny = -BINDQ[i + 1], nz = -BINDQ[i + 2], nw = BINDQ[i + 3], ax = Q[i], ay = Q[i + 1], az = Q[i + 2], aw = Q[i + 3];
      const x = ax * nw + aw * nx + ay * nz - az * ny, y = ay * nw + aw * ny + az * nx - ax * nz, z = az * nw + aw * nz + ax * ny - ay * nx, w = aw * nw - ax * nx - ay * ny - az * nz;
      const xx = 2 * x * x, yy = 2 * y * y, zz = 2 * z * z, xy = 2 * x * y, xz = 2 * x * z, yz = 2 * y * z, wx = 2 * w * x, wy = 2 * w * y, wz = 2 * w * z, k = sy[b];
      const m0 = 1 - yy - zz, m1 = xy + wz, m2 = xz - wy, m4 = (xy - wz) * k, m5 = (1 - xx - zz) * k, m6 = (yz + wx) * k, m8 = xz + wy, m9 = yz - wx, m10 = 1 - xx - yy;
      const bx = D.bind[j], by = D.bind[j + 1], bz = D.bind[j + 2];
      m[o] = m0; m[o + 1] = m1; m[o + 2] = m2; m[o + 3] = 0; m[o + 4] = m4; m[o + 5] = m5; m[o + 6] = m6; m[o + 7] = 0; m[o + 8] = m8; m[o + 9] = m9; m[o + 10] = m10; m[o + 11] = 0;
      m[o + 12] = P[j] - m0 * bx - m4 * by - m8 * bz; m[o + 13] = P[j + 1] - m1 * bx - m5 * by - m9 * bz; m[o + 14] = P[j + 2] - m2 * bx - m6 * by - m10 * bz; m[o + 15] = 1;
    }
    // eyes and lids turn inside a tilted, vertically stretched socket: M = Head · Q·S·R·S⁻¹·Q⁻¹
    for (let e = 0; e < 6; e++) {
      const b = B.eyeL + e, sg = e & 1 ? -1 : 1, f = D.eyeFrame[e & 1], o = b * 16, h = B.head * 16, j = b * 3;
      const i = b * 4; qa.set(this.q[i], this.q[i + 1], this.q[i + 2], this.q[i + 3]); rm.makeRotationFromQuaternion(qa);
      am.copy(f.a).multiply(rm).multiply(f.b); hm.fromArray(m, h); am.premultiply(hm); am.toArray(m, o);
    }
  }
}
/** out ← normalised lerp(identity, q, k) */
function half(o, i, x, y, z, w, k) { if (w < 0) { x = -x; y = -y; z = -z; w = -w; } const l0 = Math.hypot(x, y, z, w) || 1, u = k === 1 ? 1 : k, v = k === 1 ? 1 : 1 - k; x = (x / l0) * u; y = (y / l0) * u; z = (z / l0) * u; w = (w / l0) * u + v; const l = 1 / (Math.hypot(x, y, z, w) || 1); o[i] = x * l; o[i + 1] = y * l; o[i + 2] = z * l; o[i + 3] = w * l; }
const rm = new THREE.Matrix4(), am = new THREE.Matrix4(), hm = new THREE.Matrix4();

/** Precompute eye socket frames: a = T·Q·S, b = a⁻¹ (bind space). */
export function eyeFrames(D) {
  D.eyeFrame = [1, -1].map((sg) => {
    const e = D.eyeC, q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.03, D.eye.tilt * sg, D.eye.roll * sg, 'YXZ'));
    const a = new THREE.Matrix4().compose(new THREE.Vector3(e.x * sg, e.y, e.z), q, new THREE.Vector3(1, D.eye.sy, 1));
    return { a, b: a.clone().invert() };
  });
}
