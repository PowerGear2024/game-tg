/** Builds a skinned pet: SDF body + ears, eyes, nose, whiskers, tufts, collar → one geometry, one material. */
import * as THREE from 'three';
import { weatherize, G, rng } from '../lib/shared.js';
import { Shape, polygonize, polygonizeGen, drain } from './sdf.js';

export const B = { hips: 0, spine: 1, chest: 2, neck: 3, head: 4, jaw: 5, earL: 6, earR: 7, tail: 8, fl: 12, fr: 15, hl: 18, hr: 21, N: 24 };
const PARENT = [-1, 0, 1, 2, 3, 4, 4, 4, 0, 8, 9, 10, 2, 12, 13, 2, 15, 16, 0, 18, 19, 0, 21, 22];
export { PARENT };
const MIRROR = Array.from({ length: B.N }, (_, i) => i === 6 ? 7 : i === 7 ? 6 : i >= 12 && i < 15 ? i + 3 : i >= 15 && i < 18 ? i - 3 : i >= 18 && i < 21 ? i + 3 : i >= 21 ? i - 3 : i);
const lerp = (a, b, t) => a + (b - a) * t, ss = (a, b, x) => { x = Math.max(0, Math.min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
const _col = new THREE.Color();
const FLAG = { fur: 0, eye: 1, gloss: 2, skin: 3 };

/** Collects vertices of all parts. */
class Mesher {
  constructor() { this.pos = []; this.nor = []; this.c = []; this.d = []; this.e = []; this.si = []; this.sw = []; this.idx = []; this.cache = new Map(); }
  rgb(hex) { let v = this.cache.get(hex); if (!v) { _col.set(hex); v = [_col.r, _col.g, _col.b]; this.cache.set(hex, v); } return v; }
  v(p, n, c, d, u, v, flag, mask, w) {
    const i = this.pos.length / 3; this.pos.push(p[0], p[1], p[2]); this.nor.push(n[0], n[1], n[2]);
    const a = this.rgb(c), b = this.rgb(d || c); this.c.push(a[0], a[1], a[2]); this.d.push(b[0], b[1], b[2]); this.e.push(u, v, flag, mask);
    for (let k = 0; k < 4; k++) { this.si.push(w[k] ? w[k][0] : 0); this.sw.push(w[k] ? w[k][1] : 0); }
    return i;
  }
  /** any three geometry, rigid to a bone */
  geo(g, bone, col, flag = FLAG.gloss, uvw = null) {
    const p = g.attributes.position, n = g.attributes.normal, o = this.pos.length / 3, w = [[bone, 1]];
    for (let i = 0; i < p.count; i++) this.v([p.getX(i), p.getY(i), p.getZ(i)], [n.getX(i), n.getY(i), n.getZ(i)], col, col, uvw ? uvw[i * 2] : 0, uvw ? uvw[i * 2 + 1] : 0, flag, -1, w);
    if (g.index) for (let i = 0; i < g.index.count; i++) this.idx.push(o + g.index.getX(i)); else for (let i = 0; i < p.count; i++) this.idx.push(o + i);
    g.dispose();
  }
  /** cupped leaf along a quadratic curve; W = width direction; two-sided, inner side = +cross(T, W) */
  leaf(P0, P1, P2, W, len, prof, { thick = 0.006, cup = 0.3, nu = 5, nv = 6, outer, inner, flag = 0, weight, paint = null, innerMask = 1, flip = 1 }) {
    const T = new THREE.Vector3(), w = new THREE.Vector3(...W).normalize(), N = new THREE.Vector3(), g = [];
    for (let side = 0; side < 2; side++) {
      const base = this.pos.length / 3, P = [];
      for (let j = 0; j <= nv; j++) {
        const v = j / nv, q = (a) => lerp(lerp(P0[a], P1[a], v), lerp(P1[a], P2[a], v), v);
        T.set(P1[0] - P0[0], P1[1] - P0[1], P1[2] - P0[2]).multiplyScalar(1 - v).add(N.set(P2[0] - P1[0], P2[1] - P1[1], P2[2] - P1[2]).multiplyScalar(v)).normalize();
        N.crossVectors(T, w).normalize().multiplyScalar(flip);
        const hw = prof(v) * len;
        for (let i = 0; i <= nu; i++) {
          const u = i / nu * 2 - 1, th = (side ? -1 : 1) * thick * Math.sqrt(Math.max(0, 1 - u * u)) * (1 - v * 0.6), k = cup * hw * u * u + th;
          P.push([q(0) + w.x * hw * u + N.x * k, q(1) + w.y * hw * u + N.y * k, q(2) + w.z * hw * u + N.z * k, u, v]);
        }
      }
      const at = (i, j) => P[Math.max(0, Math.min(nv, j)) * (nu + 1) + Math.max(0, Math.min(nu, i))];
      for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
        const a = at(i + 1, j), b = at(i - 1, j), c = at(i, j + 1), d = at(i, j - 1), p = at(i, j);
        T.set(c[0] - d[0], c[1] - d[1], c[2] - d[2]); N.set(a[0] - b[0], a[1] - b[1], a[2] - b[2]); T.cross(N).normalize().multiplyScalar((side ? -1 : 1) * flip);
        const o = paint ? paint(p, p[3], p[4], side) : null;
        const isIn = side === 0;
        const m = o ? o.m : isIn ? (0.72 - Math.abs(p[3]) - Math.max(0, p[4] - 0.72) * 2.4) * 2 * innerMask : -1;
        this.v(p, [T.x, T.y, T.z], o ? o.c : outer, o ? o.d : inner || outer, 0, 0, flag, m, weight(p[4]));
      }
      const f = (side === 0) === (flip > 0);
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
        const a = base + j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
        if (f) this.idx.push(a, c, b, b, c, d); else this.idx.push(a, b, c, b, d, c);
      }
    }
  }
  build(scale) {
    const g = new THREE.BufferGeometry(), F = (a, n) => new THREE.Float32BufferAttribute(a, n);
    g.setAttribute('position', F(this.pos, 3)); g.setAttribute('normal', F(this.nor, 3)); g.setAttribute('color', F(this.c, 3));
    g.setAttribute('aC2', F(this.d, 3)); g.setAttribute('aEye', F(this.e, 4));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4)); g.setAttribute('skinWeight', F(this.sw, 4));
    g.setIndex(this.idx); g.scale(scale, scale, scale);
    return g;
  }
}

/** eyeball: flattened ball turned towards `dir`, carries (u,v) for the painted iris */
function eye(M, c, dir, r, col, lid, seg) {
  const g = new THREE.SphereGeometry(1, seg, Math.ceil(seg * 0.6), 0, Math.PI * 2, 0, Math.PI * 0.62).rotateX(Math.PI / 2), p = g.attributes.position, uv = [];
  for (let i = 0; i < p.count; i++) uv.push(p.getX(i), p.getY(i));
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
  g.scale(r, r, r * 0.48); g.applyQuaternion(q); g.translate(c[0], c[1], c[2]);
  const o = M.d.length; M.geo(g, B.head, col, FLAG.eye, uv);
  const l = M.rgb(lid); for (let i = o; i < M.d.length; i += 3) { M.d[i] = l[0]; M.d[i + 1] = l[1]; M.d[i + 2] = l[2]; }
}

/** Joint layout (unscaled) shared by the mesh, the skeleton and the animator. */
export function anatomy(s) {
  const A = { spec: s, J: [] }, J = A.J, h = s.leg, z0 = -s.L / 2, z1 = s.L / 2, w = s.stance, hr = s.headR;
  A.hipY = h; A.sho = [0, h, z1];
  J[B.hips] = [0, h, z0]; J[B.spine] = [0, h + 0.012, z0 + s.L * 0.38]; J[B.chest] = [0, h + 0.012, z0 + s.L * 0.72];
  J[B.neck] = [0, h + s.chest * 0.45, z1 + 0.015];
  A.head = [0, h + s.chest * 0.45 + s.neckUp, z1 + 0.015 + s.neckFwd];
  J[B.head] = [0, A.head[1] - hr * 0.45, A.head[2] - hr * 0.3];
  J[B.jaw] = [0, A.head[1] - hr * s.muzDrop - s.muzR * 0.6, A.head[2] + hr * 0.45];
  const mirror = (b) => { const p = J[b]; J[MIRROR[b]] = [-p[0], p[1], p[2]]; };
  J[B.earL] = s.ear === 'cat' ? [hr * 0.52, A.head[1] + hr * 0.62, A.head[2] - hr * 0.1] : s.ear === 'erect' ? [hr * 0.5, A.head[1] + hr * 0.68, A.head[2] - hr * 0.15] : [hr * 0.72, A.head[1] + hr * 0.5, A.head[2] - hr * 0.1];
  // tail chain
  const t0 = [0, h + s.hip * 0.55, z0 - s.hip * 0.85], ang = { plume: [0.5, 0.35, 0.3, 0.2], saber: [-0.9, 0.12, 0.25, 0.35], curl: [0.9, 0.95, 1.1, 1.1], pom: [0.7, 0.6, 0.6, 0.5], cat: [0.35, 0.35, 0.3, -0.35], catfluff: [0.35, 0.35, 0.3, -0.2] }[s.tail] || [0.4, 0.3, 0.2, 0.1];
  let a = ang[0], p = t0; const seg = s.tailL / 4; A.tailPts = [p];
  for (let i = 0; i < 4; i++) { J[B.tail + i] = p; p = [0, p[1] + Math.sin(a) * seg, p[2] - Math.cos(a) * seg]; A.tailPts.push(p); a += ang[i + 1] || 0; }
  A.tailT = (q) => { let bd = 1e9, bt = 0; for (let i = 0; i < 4; i++) { const u = A.tailPts[i], v = A.tailPts[i + 1], dy = v[1] - u[1], dz = v[2] - u[2]; const k = Math.max(0, Math.min(1, ((q[1] - u[1]) * dy + (q[2] - u[2]) * dz) / (dy * dy + dz * dz))); const d = (q[1] - u[1] - dy * k) ** 2 + (q[2] - u[2] - dz * k) ** 2; if (d < bd) { bd = d; bt = (i + k) / 4; A._u = (q[1] - u[1] - dy * k) * Math.cos(Math.atan2(dy, -dz)) + (q[2] - u[2] - dz * k) * Math.sin(Math.atan2(dy, -dz)); } } return bt; };
  A.under = (q) => { A.tailT(q); return A._u < 0 ? Math.min(1, -A._u / (s.tailR * 0.7)) : 0; };
  // legs: shoulder/hip, elbow/knee, ankle
  A.ankF = 0.052 + s.paw * 0.2; A.ankH = 0.062 + s.paw * 0.2;
  J[B.fl] = [w, h - 0.02, z1 - 0.005]; J[B.fl + 1] = [w * 1.05, lerp(A.ankF, h, 0.52), z1 - 0.045]; J[B.fl + 2] = [w, A.ankF, z1 - 0.005];
  J[B.hl] = [w * 0.95, h - 0.005, z0 + 0.005]; J[B.hl + 1] = [w * 1.12, lerp(A.ankH, h, 0.46), z0 + 0.05]; J[B.hl + 2] = [w, A.ankH, z0 - 0.045];
  mirror(B.earL); for (let i = 0; i < 3; i++) { mirror(B.fl + i); mirror(B.hl + i); }
  A.scale = s.s;
  return A;
}

function weightsAt(shape, x, y, z, soft) {
  const acc = weightsAt.acc || (weightsAt.acc = new Float32Array(B.N)); acc.fill(0);
  const ax = Math.abs(x); let dm = 1e9;
  for (const q of shape.p) { q._d = shape.dist(q, ax, y, z); if (q._d < dm) dm = q._d; }
  for (const q of shape.p) {
    const w = Math.exp(-(q._d - dm) / soft) * q.w; if (w < 0.01) continue;
    if (Array.isArray(q.bone)) { // gradient along the axis: [[bone,t]...]
      let h = ((ax - q.ax) * q.dx + (y - q.ay) * q.dy + (z - q.az) * q.dz) / q.ll; h = Math.max(0, Math.min(1, h));
      const g = q.bone; let i = 0; while (i < g.length - 2 && h > g[i + 1][1]) i++;
      const t = ss(g[i][1], g[i + 1][1], h); acc[g[i][0]] += w * (1 - t); acc[g[i + 1][0]] += w * t;
    } else acc[q.bone] += w;
  }
  const out = [];
  for (let k = 0; k < 4; k++) { let b = -1, m = 0.02; for (let i = 0; i < B.N; i++) if (acc[i] > m) { m = acc[i]; b = i; } if (b < 0) break; out.push([b, m]); acc[b] = 0; }
  // side by smooth sign so the middle belongs to both legs
  const s = ss(-0.02, 0.02, x), res = [];
  let sum = 0;
  for (const [b, w] of out) { const mb = MIRROR[b]; if (mb === b) res.push([b, w]); else { if (s > 0.02) res.push([b, w * s]); if (s < 0.98) res.push([mb, w * (1 - s)]); } }
  res.sort((a, b) => b[1] - a[1]); res.length = Math.min(4, res.length);
  for (const r of res) sum += r[1]; for (const r of res) r[1] /= sum;
  return res;
}

function tagAt(shape, p) { let b = 1e9, t = ''; const ax = Math.abs(p[0]); for (const q of shape.p) { const d = shape.dist(q, ax, p[1], p[2]) + (q.tagBias || 0); if (d < b) { b = d; t = q.tag; } } return t; }

export const buildQuadruped = (A, lod) => drain(quadrupedGen(A, lod));
export function* quadrupedGen(A, lod) {
  const s = A.spec, J = A.J, cat = s.kind === 'cat', S = new Shape(), M = new Mesher(), hr = s.headR, H = A.head, h = s.leg, z0 = -s.L / 2, z1 = s.L / 2;
  const fine = lod === 0, add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  // torso
  const torso = [[B.hips, 0], [B.spine, 0.42], [B.chest, 0.85]];
  S.cone(torso, [0, h - s.belly * 0.04, z0], [0, h - s.chest * 0.02, z1 - 0.02], s.belly * 1.02, s.chest * 0.96, 0.05, 'body');
  S.ell(B.hips, [0, h + 0.004, z0 - 0.012], [s.hip * 0.98, s.hip * 1.06, s.hip * 1.08], 0.06, 0, 'hip');
  S.ell(B.chest, [0, h - 0.012, z1 - 0.012], [s.chest * 0.94, s.chest * 1.14, s.chest * 1.06], 0.06, 0, 'chest');
  S.ell(B.chest, [0, h + s.chest * 0.12, z1 + s.chest * 0.62], [s.chest * 0.62, s.chest * 0.78, s.chest * 0.55], 0.06, 0, 'chest');
  S.cone([[B.chest, 0], [B.neck, 0.45], [B.head, 1]], [0, h + s.chest * 0.35, z1 + 0.005], [0, H[1] - hr * 0.3, H[2] - hr * 0.25], s.neckR * 1.22, s.neckR, 0.06, 'neck');
  // head
  S.ell(B.head, H, [hr * 1.02 * s.headW, hr * 0.94, hr * 0.97], 0.035, 0, 'head');
  S.ell(B.head, add(H, [hr * 0.46 * s.headW, -hr * 0.33, hr * 0.32]), [hr * 0.5, hr * 0.46, hr * 0.52], 0.04, 0, 'cheek');
  const mz = add(H, [0, -hr * s.muzDrop, hr * 0.62]), tip = [0, H[1] - hr * s.muzDrop - s.muzR * 0.1, H[2] + hr * 0.86 + s.muzL], mr = s.muzR;
  A.tip = tip;
  if (cat) {
    S.ell(B.head, [mr * 0.52, tip[1] - mr * 0.1, tip[2] - mr * 0.35], [mr * 0.72, mr * 0.62, mr * 0.75], 0.014, 0, 'muzzle');
    S.ell(B.head, [0, tip[1] + mr * 0.45, tip[2] - mr * 0.55], [mr * 0.5, mr * 0.55, mr * 0.7], 0.03, 0, 'muzzle');
  } else {
    S.cone(B.head, [0, mz[1] + mr * 0.2, mz[2] - 0.01], [0, tip[1] + mr * 0.12, tip[2] - mr * 0.55], mr * 1.22, mr * 0.86, 0.045, 'muzzle');
    S.ell(B.head, [mr * 0.46, tip[1] - mr * 0.16, tip[2] - mr * 0.72], [mr * 0.6, mr * 0.68, mr * 0.85], 0.02, 0, 'muzzle');
  }
  // legs
  const lr = s.legR, pw = s.paw;
  const leg = (b, front) => {
    const a = J[b], k = J[b + 1], f = J[b + 2];
    if (front) S.ell(b, [a[0] * 0.92, a[1] - 0.005, a[2]], [lr * 1.6, s.chest * 0.72, lr * 2.3], 0.05, 0, 'chest');
    else S.ell(b, [a[0] * 0.95, a[1] - s.hip * 0.28, a[2] + 0.012], [lr * 1.9 * s.haunch, s.hip * 0.98, s.hip * 0.86], 0.04, 0.25, 'hip');
    S.cone(b, a, k, lr * 1.7, lr * 1.18, 0.035, 'leg');
    S.cone(b + 1, k, f, lr * 1.16, lr * 0.92, 0.02, 'leg');
    S.cone(b + 2, f, [f[0], pw * 0.85, f[2] + 0.012], lr * 0.95, lr * 1.0, 0.015, 'leg');
    S.ell(b + 2, [f[0] * 1.01, pw * 0.78, f[2] + pw * 0.62], [pw * 0.92, pw * 0.8, pw * 1.18], 0.02, 0, 'leg');
    for (const u of [-0.55, 0.1, 0.68]) S.ell(b + 2, [f[0] + pw * u, pw * 0.5, f[2] + pw * (1.42 - Math.abs(u) * 0.28)], [pw * 0.38, pw * 0.48, pw * 0.44], 0.008, 0, 'leg');
  };
  leg(B.fl, true); leg(B.hl, false);
  // tail
  const tr = { plume: [0.7, 1.15, 1.35, 1.1, 0.35], saber: [0.85, 1.1, 1.15, 0.85, 0.25], curl: [0.8, 1, 1.05, 0.9, 0.35], pom: [0.5, 0.9, 1.5, 1.7, 1.2], cat: [1.15, 1, 0.92, 0.88, 0.7], catfluff: [0.65, 0.95, 1.15, 1.2, 0.7] }[s.tail];
  for (let i = 0; i < 4; i++) S.cone(i ? [[B.tail + i - 1, 0], [B.tail + i, 0.5]] : [[B.hips, 0], [B.tail, 0.4]], A.tailPts[i], A.tailPts[i + 1], s.tailR * tr[i], s.tailR * tr[i + 1], i ? 0.012 : 0.03, 'tail');
  for (const q of S.p) if (q.tag === 'hip' || q.tag === 'chest') q.tagBias = 0.008;
  // clumpy coat
  if (s.fur && fine) {
    const f = s.furF, a = s.fur, faceY = H[1] - hr * 0.1;
    S.fur = (x, y, z) => {
      const face = Math.max(0, 1 - Math.hypot(x / (hr * 0.95), (y - faceY) / (hr * 0.8), (z - H[2] - hr) / (hr * 0.95))), paw = ss(0.03, 0.12, y);
      const n = 1 - Math.abs(Math.sin(x * f * 1.9 + Math.sin(y * f * 0.6) * 1.6) * Math.sin((z + y * 0.5) * f * 1.1 + x * 9) * Math.sin(y * f * 0.9 + z * f * 0.3 + 1));
      return a * (n * 1.25 - 0.45) * (1 - Math.min(1, face * 2.2)) * (0.25 + 0.75 * paw);
    };
  } else if (s.fur) S.fur = () => s.fur * 0.45;
  const cell = (fine ? 0.029 : 0.05) * (cat ? 0.95 : 1), hz = H[2] - hr * 1.1, hy = H[1] - hr;
  const mesh = yield* polygonizeGen(S, cell, { fineZ: (z) => z > hz ? 0.74 : 1.12, fineY: (y) => y > hy ? 0.78 : y < 0.07 ? 0.8 : 1.1 });
  const o = { c: '#fff', d: '#fff', m: -1 }, P = [0, 0, 0], N = [0, 0, 0], tags = [];
  const lipY = tip[1] - mr * 0.52;
  for (let i = 0; i < mesh.pos.length; i += 3) {
    if (i % 45 === 0) yield;
    P[0] = mesh.pos[i]; P[1] = mesh.pos[i + 1]; P[2] = mesh.pos[i + 2]; N[0] = mesh.nor[i]; N[1] = mesh.nor[i + 1]; N[2] = mesh.nor[i + 2];
    const tag = tagAt(S, P); tags.push(tag); o.m = -1; o.c = '#ffffff'; o.d = '#000000'; s.paint(P, tag, A, o); if (Number.isNaN(o.m)) o.m = -1;
    if (tag === 'muzzle' && P[1] < lipY && N[1] < -0.45 && !cat) { o.c = o.d = '#3a2420'; }        // lips
    if (P[1] < 0.012 && N[1] < -0.7) { o.c = o.d = cat ? s.nose : '#3b2f2f'; o.m = 1; }            // paw pads
    M.v(P, N, o.c, o.d, 0, 0, FLAG.fur, o.m, weightsAt(S, P[0], P[1], P[2], 0.011));
  }
  for (const i of mesh.idx) M.idx.push(i);
  yield; // lower jaw with tongue
  const jw = J[B.jaw], jt = cat ? [0, tip[1] - mr * 0.72, tip[2] - mr * 0.6] : [0, tip[1] - mr * 0.78, tip[2] - mr * 0.95];
  o.m = -1; s.paint([0, jt[1], jt[2]], 'muzzle', A, o); const jc = o.m > 0 ? o.d : o.c;
  const jl = Math.max(0.02, jt[2] - jw[2]);
  M.geo(new THREE.SphereGeometry(1, fine ? 12 : 7, fine ? 8 : 5).scale(mr * (cat ? 0.5 : 0.62), mr * 0.42, jl * 0.62 + mr * 0.25).translate(0, jt[1], jt[2] - jl * 0.42), B.jaw, jc, FLAG.fur);
  if (fine) {
    M.geo(new THREE.SphereGeometry(1, 10, 6).scale(mr * 0.42, mr * 0.16, jl * 0.62 + mr * 0.1).translate(0, jt[1] + mr * 0.36, jt[2] - jl * 0.42 + mr * 0.12), B.jaw, s.tongue, FLAG.skin);
  }
  // nose
  const nr = cat ? mr * 0.34 : mr * 0.44, np = [0, tip[1] + mr * (cat ? 0.42 : 0.62), tip[2] - mr * 0.2], nn = [0, 0, 0];
  if (!cat) { S.project(np, nn, 3); np[2] += nr * 0.1; } else { np[2] = tip[2] + mr * 0.18; }
  const ng = new THREE.SphereGeometry(1, fine ? 12 : 6, fine ? 8 : 4), npa = ng.attributes.position;
  for (let i = 0; i < npa.count; i++) { const y = npa.getY(i); npa.setX(i, npa.getX(i) * (0.72 + 0.28 * Math.max(-1, y) + (y > 0 ? 0.12 : 0))); }   // rounded triangle
  ng.computeVertexNormals(); ng.scale(nr * 1.15, nr * 0.8, nr * 0.72).translate(...np); M.geo(ng, B.head, s.nose, FLAG.gloss);
  // eyes
  const er = hr * s.eye;
  o.m = -1; s.paint([hr * 0.5, H[1] + hr * 0.5, H[2] + hr * 0.8], 'head', A, o);
  for (const sx of [1, -1]) {
    const c = [sx * hr * s.eyeX * s.headW, H[1] + hr * s.eyeY, H[2] + hr * 0.8], n = [0, 0, 0]; const keep = S.fur; S.fur = null; S.project(c, n, 4); S.fur = keep;
    const dir = new THREE.Vector3(n[0] * 0.75, n[1] * 0.35, Math.max(0.55, n[2])).normalize();
    const q = [sx * hr * s.eyeX, H[1] + hr * (s.eyeY + 0.25), H[2] + hr * 0.7]; o.m = -1; s.paint(q, 'head', A, o);
    eye(M, [c[0] - dir.x * er * 0.18, c[1] - dir.y * er * 0.18, c[2] - dir.z * er * 0.18], dir, er, s.iris, o.m > 0 ? o.d : o.c, fine ? 18 : 10);
  }
  yield; // ears
  const E = J[B.earL], L = hr * s.earL, prof = {
    cat: (v) => 0.46 * (1 - Math.pow(v, 1.5)) + 0.012, erect: (v) => 0.43 * Math.pow(1 - v, 0.62) * (0.86 + 0.5 * v) + 0.01,
    floppy: (v) => 0.34 * s.earW * (0.55 + 0.75 * Math.sin(Math.min(1, v * 1.02) * 2.6)) * (v > 0.85 ? Math.sqrt(Math.max(0.02, (1.0 - v) / 0.15)) : 1), fluff: (v) => 0.36 * s.earW * (0.6 + 0.7 * Math.sin(v * 2.5)) * (v > 0.8 ? Math.sqrt(Math.max(0.03, (1 - v) / 0.2)) : 1),
  }[s.ear];
  for (const sx of [1, -1]) {
    const e = [E[0] * sx, E[1], E[2]], q = (x, y, z) => [e[0] + sx * x * L, e[1] + y * L, e[2] + z * L];
    let P0, P1, P2, W, cup = 0.25, th = 0.007, mask = 1;
    if (s.ear === 'cat') { P0 = q(-0.03, -0.12, 0); P1 = q(0.12, 0.4, 0.02); P2 = q(0.16, 0.92, 0); W = [1, -0.1 * sx, -0.32 * sx]; cup = 0.5; }
    else if (s.ear === 'erect') { P0 = q(-0.02, -0.15, 0); P1 = q(0.1, 0.5, 0.02); P2 = q(0.16, 1.02, 0.06); W = [1, 0, -0.45 * sx]; cup = 0.55; }
    else if (s.ear === 'floppy') { P0 = q(-0.2, 0.05, 0); P1 = q(0.85, 0.45, 0.06); P2 = q(0.58, -1.08, 0.22); W = [0.1 * sx, 0.1, 1]; cup = 0.2; th = 0.012; }
    else { P0 = q(-0.2, 0.05, 0); P1 = q(0.8, 0.35, 0.02); P2 = q(0.55, -0.95, 0.12); W = [0.05 * sx, 0, 1]; cup = 0.2; th = 0.03; mask = 0; }
    const hang = s.ear === 'floppy' || s.ear === 'fluff';
    M.leaf(P0, P1, P2, W, L, prof, { thick: th, cup, nu: fine ? 6 : 2, nv: fine ? 8 : 3, flip: hang ? sx : -1,
      weight: (v) => v < 0.12 ? [[B.head, 0.6], [sx > 0 ? B.earL : B.earR, 0.4]] : [[sx > 0 ? B.earL : B.earR, 1]],
      paint: (p, u, v, side) => { const r = {}; s.paint(p, 'ear', A, o); const out = o.m > 0 ? o.d : o.c; r.c = out; r.d = s.inner; r.m = side === 0 && mask ? (0.74 - Math.abs(u) - Math.max(0, v - 0.7) * 2.6 - Math.max(0, 0.12 - v) * 3) * 2 : -1; return r; } });
  }
  // whiskers
  if (cat && fine) for (const sx of [1, -1]) for (let i = 0; i < 3; i++) {
    const a = [sx * mr * 0.95, tip[1] - mr * 0.05 - i * mr * 0.16, tip[2] - mr * 0.15], b = [a[0] + sx * hr * 0.75, a[1] + hr * (0.16 - i * 0.15), a[2] - hr * 0.12], w = [[B.head, 1]];
    for (const f of [1, -1]) { const n = [0, 0.4, f * 0.9], y = 0.0022, k = M.v([a[0], a[1] - y, a[2]], n, '#ffffff', null, 0, 0, FLAG.skin, -1, w); M.v([a[0], a[1] + y, a[2]], n, '#ffffff', null, 0, 0, FLAG.skin, -1, w); M.v(b, n, '#ffffff', null, 0, 0, FLAG.skin, -1, w); if ((f > 0) === (sx > 0)) M.idx.push(k, k + 2, k + 1); else M.idx.push(k, k + 1, k + 2); }
  }
  // tufts: small curved locks along the hair flow
  if (s.tuft && fine) {
    const R = rng(s.tuft + s.kind + s.tail), n = mesh.pos.length / 3, wt = { chest: 1, neck: 0.8, cheek: 1.4, tail: 2.2, body: 0.5, hip: 0.6, head: 0.6, leg: 0.35, muzzle: 0 };
    let left = s.tuft, guard = 6000;
    while (left > 0 && guard--) {
      if (guard % 15 === 0) yield;
      const i = R.int(0, n - 1), t = tags[i], p = [mesh.pos[i * 3], mesh.pos[i * 3 + 1], mesh.pos[i * 3 + 2]], nn = [mesh.nor[i * 3], mesh.nor[i * 3 + 1], mesh.nor[i * 3 + 2]];
      if (!R.chance((wt[t] || 0) / 2.2)) continue;
      if ((t === 'leg' && (p[1] < 0.08 || nn[2] > 0)) || ((t === 'head' || t === 'cheek') && (p[2] > H[2] + hr * 0.45 || (t === 'head' && nn[1] < 0.2 && s.kind === 'cat')))) continue;
      let f = [0, -0.55, -1];
      if (t === 'tail') { const k = Math.min(3, Math.floor(A.tailT(p) * 4)), a = A.tailPts[k], b = A.tailPts[k + 1]; f = [0, (b[1] - a[1]) * 14, (b[2] - a[2]) * 14]; }
      else if (t === 'chest' || t === 'neck') f = [0, -1, nn[2] > 0 ? 0.1 : -0.7]; else if (t === 'cheek') f = [Math.sign(p[0]) * 0.8, -0.9, -0.5]; else if (t === 'head') f = s.kind === 'dog' ? [p[0] * 7, 0.05, p[2] > H[2] - hr * 0.2 ? 0.7 : -0.6] : [p[0] * 6, 0.35, 0.1]; else if (t === 'leg') f = [0, -0.7, -0.8];
      const k = f[0] * nn[0] + f[1] * nn[1] + f[2] * nn[2]; f = f.map((v, a) => v - nn[a] * k * 0.8); const fl = Math.hypot(...f) || 1;
      const d = f.map((v, a) => v / fl * 0.86 + nn[a] * 0.42), len = s.tuftLen * R.range(0.75, 1.25), w = len * 0.3;
      const sd = [nn[1] * d[2] - nn[2] * d[1], nn[2] * d[0] - nn[0] * d[2], nn[0] * d[1] - nn[1] * d[0]], sl = Math.hypot(...sd) || 1;
      s.paint(p, t, A, o); const W = weightsAt(S, p[0], p[1], p[2], 0.011), m = o.m + R.range(-0.1, 0.1), at = (a, b, c) => p.map((v, x) => v - nn[x] * 0.008 + d[x] * a + sd[x] / sl * b + nn[x] * c);
      const q = [at(0, -w, 0), at(0, 0, w * 0.55), at(0, w, 0), at(len * 0.55, -w * 0.7, -len * 0.05), at(len * 0.55, 0, w * 0.35), at(len * 0.55, w * 0.7, -len * 0.05), at(len, 0, -len * 0.26)];
      const nb = (x) => { const v = nn.map((c, a) => c + sd[a] / sl * x * 0.35); const l = Math.hypot(...v); return v.map((c) => c / l); };
      const id0 = q.map((v, x) => M.v(v, nb(x === 6 ? 0 : x % 3 - 1), o.c, o.d, 0, 0, FLAG.fur, m, W)), I = (a, b, c) => M.idx.push(id0[a], id0[b], id0[c], id0[a], id0[c], id0[b]);
      I(0, 1, 3); I(1, 4, 3); I(1, 2, 4); I(2, 5, 4); I(3, 4, 6); I(4, 5, 6); left--;
    }
  }
  // collar follows the neck surface
  if (s.collar) {
    const a = J[B.neck], b = J[B.head], t = 0.62, c = [0, lerp(a[1], b[1], t) + 0.004, lerp(a[2], b[2], t)], ax = new THREE.Vector3(0, b[1] - a[1], b[2] - a[2]).normalize();
    const e1 = new THREE.Vector3(1, 0, 0), e2 = new THREE.Vector3().crossVectors(ax, e1).normalize(), n = fine ? 22 : 10, rr = fine ? 5 : 3, th = s.fur > 0.01 ? 0.017 : 0.0125, base = M.pos.length / 3; let front = null;
    for (let i = 0; i <= n; i++) {
      const w = i / n * Math.PI * 2, d = e1.clone().multiplyScalar(Math.cos(w)).addScaledVector(e2, Math.sin(w)), r = Math.min(s.neckR * 1.9, S.exit(c, [d.x, d.y, d.z], s.neckR * 2)) + 0.001;
      const o3 = d.clone().multiplyScalar(r).add(new THREE.Vector3(...c));
      if (!front || o3.z > front.z) front = o3;
      for (let j = 0; j <= rr; j++) { const g = j / rr * Math.PI * 2, u = d.clone().multiplyScalar(Math.cos(g) * th * 0.62).addScaledVector(ax, Math.sin(g) * th), q = o3.clone().add(u), nn = d.clone().multiplyScalar(Math.cos(g)).addScaledVector(ax, Math.sin(g) * 0.7).normalize(); M.v([q.x, q.y, q.z], [nn.x, nn.y, nn.z], s.collar, null, 0, 0, FLAG.gloss, -1, [[B.neck, 0.5], [B.head, 0.5]]); }
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < rr; j++) { const a0 = base + i * (rr + 1) + j, b0 = a0 + rr + 1; M.idx.push(a0, a0 + 1, b0, b0, a0 + 1, b0 + 1); }
    const nI = M.idx.length; // make winding outward whatever the axis handedness
    { const i0 = M.idx[nI - 3], i1 = M.idx[nI - 2], i2 = M.idx[nI - 1], g = (i) => new THREE.Vector3(M.pos[i * 3], M.pos[i * 3 + 1], M.pos[i * 3 + 2]), nr3 = g(i1).sub(g(i0)).cross(g(i2).sub(g(i0))); if (nr3.dot(new THREE.Vector3(M.nor[i0 * 3], M.nor[i0 * 3 + 1], M.nor[i0 * 3 + 2])) < 0) for (let i = nI - n * rr * 6; i < nI; i += 3) { const x = M.idx[i]; M.idx[i] = M.idx[i + 1]; M.idx[i + 1] = x; } }
    if (s.tag) M.geo(new THREE.SphereGeometry(1, fine ? 12 : 6, fine ? 8 : 4).scale(0.021, 0.021, 0.013).translate(0, front.y - 0.024, front.z + 0.011), B.neck, s.tag, FLAG.gloss);
  }
  if (s.bow) {
    const c = [hr * 0.42, H[1] + hr * 0.92, H[2] + hr * 0.12];
    for (const x of [1, -1]) M.geo(new THREE.ConeGeometry(hr * 0.2, hr * 0.36, fine ? 10 : 5).scale(1, 1, 0.5).rotateZ(x * Math.PI / 2).translate(c[0] + x * hr * 0.17, c[1], c[2]), B.head, s.bow, FLAG.gloss);
    M.geo(new THREE.SphereGeometry(hr * 0.09, 8, 6).translate(...c), B.head, s.bow, FLAG.gloss);
  }
  return M.build(s.s);
}

// ---------------------------------------------------------------- parrot
export function parrotAnatomy(s) {
  const J = Array.from({ length: B.N }, () => [0, 0.09, 0]);
  J[B.head] = [0, 0.195, 0.012]; J[B.jaw] = [0, 0.212, 0.05]; J[B.earL] = [0.043, 0.17, 0.004]; J[B.earR] = [-0.043, 0.17, 0.004];
  J[B.fl + 1] = [0.05, 0.12, -0.02]; J[B.fr + 1] = [-0.05, 0.12, -0.02]; J[B.tail] = [0, 0.085, -0.035]; J[B.tail + 1] = [0, 0.03, -0.075]; J[B.hl] = [0.022, 0.06, 0.0]; J[B.hr] = [-0.022, 0.06, 0];
  return { spec: s, J, scale: s.s, head: [0, 0.222, 0.018] };
}
export function buildParrot(A, lod) {
  const s = A.spec, S = new Shape(), M = new Mesher(), fine = lod === 0;
  S.cone(B.hips, [0, 0.085, -0.018], [0, 0.15, 0.006], 0.036, 0.049, 0.03, 'body'); S.ell(B.hips, [0, 0.125, 0.018], [0.045, 0.055, 0.04], 0.03, 0, 'belly');
  S.cone(B.hips, [0, 0.15, 0.006], [0, 0.2, 0.012], 0.04, 0.036, 0.03, 'body'); S.ell(B.head, [0, 0.224, 0.018], [0.047, 0.045, 0.047], 0.02, 0, 'head');
  const mesh = polygonize(S, fine ? 0.0105 : 0.02, { fineY: (y) => y > 0.18 ? 0.8 : 1 });
  for (let i = 0; i < mesh.pos.length; i += 3) {
    const p = mesh.pos.slice(i, i + 3), n = mesh.nor.slice(i, i + 3), t = tagAt(S, p); let c = s.body, d = s.belly, m = p[2] > 0.02 && p[1] < 0.18 ? (0.034 - Math.abs(p[0])) * 40 : -1;
    if (t === 'head') { c = s.head; const ch = 1 - Math.hypot((Math.abs(p[0]) - 0.034) / 0.019, (p[1] - 0.208) / 0.014, (p[2] - 0.036) / 0.02), br = 1 - Math.hypot(p[0] / 0.026, (p[1] - 0.258) / 0.014, (p[2] - 0.04) / 0.024); if (br > ch) { d = s.brow; m = br * 3; } else { d = s.cheek; m = ch * 3; } }
    M.v(p, n, c, d, 0, 0, 0, m, weightsAt(S, p[0], p[1], p[2], 0.006));
  }
  for (const i of mesh.idx) M.idx.push(i);
  // hooked beak
  const bk = (r, len, bend, y, z, bone, col) => { const g = new THREE.ConeGeometry(r, len, fine ? 10 : 6, 5).rotateX(Math.PI / 2).translate(0, 0, len / 2), a = g.attributes.position; for (let i = 0; i < a.count; i++) { const k = a.getZ(i) / len; a.setY(i, a.getY(i) * 1.2 - bend * k * k); a.setZ(i, a.getZ(i) - k * k * len * 0.32); } g.computeVertexNormals(); g.translate(0, y, z); M.geo(g, bone, col, FLAG.gloss); };
  bk(0.02, 0.038, 0.03, 0.226, 0.053, B.head, s.beak); bk(0.012, 0.018, -0.002, 0.209, 0.052, B.jaw, s.beakD);
  const n = [0, 0, 0];
  for (const sx of [1, -1]) {
    const c = [sx * 0.032, 0.232, 0.045]; S.project(c, n, 4); const dir = new THREE.Vector3(n[0], n[1] * 0.3, Math.max(0.35, n[2])).normalize();
    M.geo(new THREE.SphereGeometry(1, 12, 6, 0, 7, 0, 1.4).rotateX(Math.PI / 2).scale(0.0175, 0.0175, 0.006).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir)).translate(c[0] - dir.x * 0.002, c[1], c[2] - dir.z * 0.002), B.head, '#f7f4ea', FLAG.skin);
    eye(M, [c[0] + dir.x * 0.0005, c[1], c[2] + dir.z * 0.0005], dir, 0.0132, s.iris, s.head, fine ? 14 : 8);
    // wing: shoulder leaf + long feathers on a second bone
    const wb = sx > 0 ? B.earL : B.earR, tb = sx > 0 ? B.fl + 1 : B.fr + 1, W1 = [0.1 * sx, 0.15, 1];
    M.leaf([sx * 0.036, 0.186, 0.004], [sx * 0.06, 0.15, 0.0], [sx * 0.05, 0.085, -0.03], W1, 0.1, (v) => 0.2 + 0.16 * Math.sin(v * 2.6), { thick: 0.007, cup: 0.25, nu: 5, nv: fine ? 7 : 3, outer: s.wing, inner: s.wing, flip: sx, weight: (v) => v < 0.55 ? [[wb, 1]] : [[wb, 1 - (v - 0.55) * 2.2], [tb, (v - 0.55) * 2.2]],
      paint: (p, u, v) => ({ c: s.wing, d: v > 0.75 ? s.wing2 : s.wing3, m: v > 0.75 ? (v - 0.8) * 9 : v > 0.55 ? 0.5 - Math.abs(v - 0.65) * 8 : -1 }) });
    for (let i = 0; i < (fine ? 5 : 3); i++) { const z = 0.018 - i * 0.012, L = 0.075 + i * 0.008; M.leaf([sx * 0.054, 0.118 - i * 0.002, z - 0.01], [sx * 0.053, 0.09 - i * 0.004, z - 0.026], [sx * 0.036, 0.058 - i * 0.005, z - 0.05 - i * 0.004], W1, L, (v) => 0.13 * Math.sqrt(Math.max(0.01, 1 - v * v * 0.96)), { thick: 0.003, cup: 0.1, nu: 2, nv: 4, outer: i % 2 ? s.wing2 : s.wing, inner: s.wing2, flip: sx, weight: () => [[tb, 1]] }); }
    // foot
    M.geo(new THREE.CylinderGeometry(0.007, 0.011, 0.045, 6).translate(sx * 0.022, 0.046, 0.002), sx > 0 ? B.hl : B.hr, s.body, FLAG.fur);
    for (const k of [-0.45, 0.35, Math.PI]) M.geo(new THREE.CapsuleGeometry(0.0042, 0.018, 2, 5).rotateX(Math.PI / 2).translate(0, 0.007, 0.012).rotateY(k).translate(sx * 0.022, 0.012, 0.0), sx > 0 ? B.hl : B.hr, s.foot, FLAG.skin);
  }
  for (let i = 0; i < (fine ? 6 : 3); i++) { const x = (i - (fine ? 2.5 : 1)) * 0.0075, l = 1 - Math.abs(x) * 9; M.leaf([x * 0.7, 0.09, -0.036 - i * 0.0004], [x, 0.045, -0.066], [x * 1.7, 0.045 - 0.075 * l, -0.09 - 0.03 * l], [1, 0, 0], 0.1, (v) => 0.085 * Math.sqrt(Math.max(0.01, 1 - v ** 3 * 0.97)), { thick: 0.003, cup: 0.1, nu: 2, nv: 5, outer: i % 2 ? s.tail : s.tail2, flip: 1, weight: (v) => [[B.tail, 1 - v * 0.7], [B.tail + 1, v * 0.7]] }); }
  if (fine) for (let i = 0; i < 3; i++) M.leaf([0, 0.262, 0.022 - i * 0.01], [0, 0.277 + i * 0.001, 0.012 - i * 0.012], [0, 0.279 - i * 0.004, -0.012 - i * 0.014], [1, 0, 0], 0.05, (v) => 0.14 * (1 - v * 0.8), { thick: 0.003, cup: 0.2, nu: 2, nv: 3, outer: i ? s.head : s.brow, weight: () => [[B.head, 1]] });
  return M.build(s.s);
}

// ---------------------------------------------------------------- material
const VERT = `attribute vec3 aC2; attribute vec4 aEye; varying vec3 vC2; varying vec4 vEyeA; varying vec3 vRest;`;
const FRAG = `varying vec3 vC2; varying vec4 vEyeA; varying vec3 vRest; uniform vec4 uFace; uniform vec4 uKind; uniform float gNightC; float gEyeHl; float gFurN; float gLid;
float cN(vec3 p){ vec3 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); vec2 e=vec2(0.0,1.0);
 #define H3(q) fract(sin(dot(q,vec3(127.1,311.7,74.7)))*43758.5453)
 return mix(mix(mix(H3(i),H3(i+e.yxx),f.x),mix(H3(i+e.xyx),H3(i+e.yyx),f.x),f.y),mix(mix(H3(i+e.xxy),H3(i+e.yxy),f.x),mix(H3(i+e.xyy),H3(i+e.yyy),f.x),f.y),f.z);}`;
// uFace: blink, happy, lookX, lookY ; uKind: slit pupil, fur scale, eye open (surprise), -
const COLOR = `
 gEyeHl = 0.0; gFurN = 0.5; gLid = 0.0;
 if (vEyeA.z < 0.5) {
   vec3 q = vRest * uKind.y; gFurN = cN(q*vec3(150.0,55.0,70.0))*0.6 + cN(q*vec3(310.0,120.0,140.0))*0.4;
   float m = smoothstep(-0.13, 0.13, vEyeA.w + (gFurN-0.5)*0.55);
   diffuseColor.rgb = mix(diffuseColor.rgb, vC2, m) * (0.87 + 0.26*gFurN);
 } else if (vEyeA.z < 1.5) {
   vec2 e = vEyeA.xy, p = e - uFace.zw*0.2; float r = length(p), R = length(e);
   vec3 iris = diffuseColor.rgb * (0.7 + 0.95*smoothstep(0.55,-0.7,p.y));
   float wide = max(gNightC, uKind.z);
   float pr = uKind.x > 0.5 ? length(p/vec2(mix(0.36,0.62,wide),0.76)) : length(p)/mix(0.56,0.66,wide);
   vec3 c = mix(vec3(0.012,0.008,0.01), iris, smoothstep(0.9,1.08,pr));
   c = mix(c, diffuseColor.rgb*0.12, smoothstep(0.86,0.95,max(R, r*0.97)));
   float hl = smoothstep(0.27,0.2,length((e-vec2(-0.28,0.36))*vec2(1.0,0.9))) + 0.75*smoothstep(0.13,0.08,length(e-vec2(0.3,-0.3)));
   c = mix(c, vec3(1.0), clamp(hl,0.0,1.0)); gEyeHl = clamp(hl,0.0,1.0);
   float bl = clamp(uFace.x,0.0,1.0), hp = uFace.y, x2 = e.x*e.x;
   float shut = -0.34 + 0.3*x2, up = mix(1.02-0.34*x2, shut, bl), lo = mix(-1.4, shut-0.02, smoothstep(0.55,1.0,bl));
   float lid = max(smoothstep(up-0.03,up+0.03,e.y), smoothstep(lo+0.03,lo-0.03,e.y)); lid = max(lid, smoothstep(0.35,0.6,hp));
   float ln = (1.0 - smoothstep(0.06,0.12, abs(e.y-mix(up, 0.22-0.8*x2, step(0.45,hp))))) * smoothstep(0.98,0.8,abs(e.x));
   c = mix(c, vC2*(0.8+0.12*e.y), lid); c = mix(c, vC2*0.12, ln); gEyeHl *= 1.0-lid; gLid = lid;
   diffuseColor.rgb = c;
 }`;
export function petMaterial(spec) {
  const u = { uFace: { value: new THREE.Vector4() }, uKind: { value: new THREE.Vector4(spec.kind === 'cat' ? 1 : 0, 1 / (spec.kind === 'parrot' ? 0.45 : 1) / spec.s, 0, 0) } };
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0 });
  weatherize(m, { snow: 0, wet: 0.25, extraKey: 'pet', extra(sh) {
    sh.uniforms.uFace = u.uFace; sh.uniforms.uKind = u.uKind; sh.uniforms.gNightC = G.night;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + VERT).replace('#include <begin_vertex>', '#include <begin_vertex>\n vC2 = aC2; vEyeA = aEye; vRest = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + FRAG)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + COLOR)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n if (vEyeA.z > 0.5) roughnessFactor = vEyeA.z < 1.5 ? mix(0.18,0.85,gLid) : vEyeA.z < 2.5 ? 0.38 : 0.7;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (vEyeA.z < 0.5) { vec3 q = vRest*uKind.y; normal = normalize(normal + (vec3(gFurN, cN(q*vec3(170.0,60.0,75.0)+9.0), 0.5)-0.5)*0.3); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (vEyeA.z < 0.5) { float nv = 1.0 - clamp(dot(normal, normalize(vViewPosition)),0.0,1.0); diffuseColor.rgb *= 1.0 + 0.55*nv*nv*nv; }
        totalEmissiveRadiance += vec3(0.55)*gEyeHl*(1.0-0.55*gNightC);`);
  } });
  return { material: m, face: u.uFace.value, kind: u.uKind.value };
}
