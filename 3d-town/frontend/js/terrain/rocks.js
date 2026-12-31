/** Everything made of rock: bank walls, boulders, cliffs with roots, distant islets. One triplanar material, merged geometry. */
import * as THREE from 'three';
import { rng, weatherize, clamp } from '../lib/shared.js';
import { walkLine, smoothLine, noise2, smooth } from './fields.js';
import { L } from './surfaces.js';

/** Growing merged geometry: position, normal, colour, uv. */
export class Bag {
  constructor() { this.p = []; this.n = []; this.c = []; this.u = []; this.i = []; }
  get count() { return this.p.length / 3; }
  get tris() { return this.i.length / 3; }
  v(x, y, z, nx, ny, nz, r, g, b, u = 1, v = 0) { this.p.push(x, y, z); this.n.push(nx, ny, nz); this.c.push(r, g, b); this.u.push(u, v); return this.p.length / 3 - 1; }
  tri(a, b, c) { this.i.push(a, b, c); }
  /** Flat quad a,b,c,d (counter-clockwise seen from outside). */
  quad(a, b, c, d, col, uv = null, k = 1) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const q = [a, b, c, d].map((p, i) => this.v(p[0], p[1], p[2], nx, ny, nz, col.r * k, col.g * k, col.b * k, uv ? uv[i][0] : 1, uv ? uv[i][1] : 0));
    this.i.push(q[0], q[1], q[2], q[0], q[2], q[3]);
  }
  *build() {
    if (!this.i.length) return null;
    const N0 = 24000, fill = function* (T, a, f) { const o = new T(a.length); for (let s = 0; s < a.length; s += N0) { for (let i = s, e = Math.min(a.length, s + N0); i < e; i++) o[i] = f(a[i]); yield; } return o; }, id = (v) => v;
    const g = new THREE.BufferGeometry(), C = yield* fill(Uint8Array, this.c, (v) => clamp(v * 170, 0, 255));
    const N = yield* fill(Int8Array, this.n, (v) => clamp(v * 127, -127, 127));
    g.setAttribute('position', new THREE.BufferAttribute(yield* fill(Float32Array, this.p, id), 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3, true)); g.setAttribute('color', new THREE.BufferAttribute(C, 3, true)); g.setAttribute('uv', new THREE.BufferAttribute(yield* fill(Float32Array, this.u, id), 2));
    g.setIndex(new THREE.BufferAttribute(yield* fill(this.count > 65535 ? Uint32Array : Uint16Array, this.i, id), 1)); g.computeBoundingSphere();
    this.p = this.n = this.c = this.u = this.i = null; return g;
  }
}
/** Vertex colours are stored ×2/3 so tints may go up to 1.5; materials undo it. */
export const COLOR_SCALE = 1.5;

const CUBES = {};
function cube(seg) {
  if (CUBES[seg]) return CUBES[seg];
  const g = new THREE.BoxGeometry(2, 2, 2, seg, seg, seg), p = g.attributes.position, map = new Map(), V = [], re = [];
  for (let i = 0; i < p.count; i++) { const k = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`; if (!map.has(k)) { map.set(k, V.length); V.push([p.getX(i), p.getY(i), p.getZ(i)]); } re.push(map.get(k)); }
  const I = []; for (let i = 0; i < g.index.count; i += 3) I.push([re[g.index.getX(i)], re[g.index.getX(i + 1)], re[g.index.getX(i + 2)]]);
  g.dispose(); return (CUBES[seg] = { V, I });
}
const _p = new THREE.Vector3(), _e = new THREE.Euler(), _q = new THREE.Quaternion();
/** One unique weathered stone. round 0 = block, 1 = boulder. */
export function stone(bag, R, x, y, z, sx, sy, sz, { yaw = 0, pitch = 0, roll = 0, round = 0.3, seg = 2, col = [1, 1, 1], jit = 0.1, moss = 0, open = false, wet = 0 } = {}) {
  const { V, I } = cube(seg), P = [], base = bag.count; _q.setFromEuler(_e.set(pitch, yaw, roll, 'YXZ'));
  const cuts = []; for (let k = 0; k < (round > 0.5 ? 6 : 3); k++) { const a = R() * 6.283, h = R.range(-0.3, 0.95), r = Math.sqrt(1 - h * h); cuts.push([Math.cos(a) * r, h, Math.sin(a) * r, R.range(0.72, 0.95)]); }
  for (const v of V) {
    const l = Math.hypot(v[0], v[1], v[2]), m = Math.max(Math.abs(v[0]), Math.abs(v[1]), Math.abs(v[2])), k = 1 - round * (1 - m / l * 1.12) - (1 - round) * 0.13 * (l - 1) / 0.73;
    let a = v[0] * k + (R() - 0.5) * 2 * jit, b = v[1] * k + (R() - 0.5) * 1.4 * jit, c = v[2] * k + (R() - 0.5) * 2 * jit;
    for (const u of cuts) { const d = a * u[0] + b * u[1] + c * u[2] - u[3] * (round > 0.5 ? 1 : 1.25); if (d > 0) { a -= u[0] * d; b -= u[1] * d; c -= u[2] * d; } }
    _p.set(a * sx, b * sy, c * sz).applyQuaternion(_q); P.push([_p.x + x, _p.y + y, _p.z + z]);
  }
  const N = V.map(() => [0, 0, 0]);
  for (const [a, b, c] of I) { const A = P[a], B = P[b], C = P[c], ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2], n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]; for (const q of [a, b, c]) for (let k = 0; k < 3; k++) N[q][k] += n[k]; }
  const t = R.range(0.84, 1.12), w = R.range(-0.04, 0.05);
  P.forEach((p, i) => { const n = N[i], l = Math.hypot(n[0], n[1], n[2]) || 1, up = n[1] / l, k = t * (0.80 + 0.20 * clamp((p[1] - y) / sy + 0.6, 0, 1)), g = moss * smooth(0.35, 0.95, up); bag.v(p[0], p[1], p[2], n[0] / l, up, n[2] / l, (col[0] + w) * k * (1 - 0.42 * g), col[1] * k * (1 - 0.10 * g), (col[2] - w) * k * (1 - 0.66 * g), 1, wet); });
  for (const [a, b, c] of I) if (!open || V[a][1] > -0.9 || V[b][1] > -0.9 || V[c][1] > -0.9) bag.tri(base + a, base + b, base + c);   // hidden underside skipped
}

export function rockMaterial(surf, uni) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 });
  return weatherize(m, { extraKey: 'terrain-rock', extra(sh) {
    Object.assign(sh.uniforms, surf.uniforms, { uSeason: uni.uSeason });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n varying vec2 vTx;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vTx=uv;').replace(/^/, '#define USE_UV\n');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      precision highp sampler2DArray; uniform sampler2DArray uAlb,uNrm; uniform vec4 uSeason; varying vec2 vTx;
      void rockTri(vec3 p, float sc, vec3 n, out vec3 c, out vec3 nn){ vec3 w=pow(abs(n),vec3(4.)); w/=w.x+w.y+w.z; w=max(w-.12,0.); w/=w.x+w.y+w.z; c=vec3(0.); nn=vec3(0.); vec3 q=p/sc, dx=dFdx(q), dy=dFdy(q);
        if(w.x>0.){ vec4 a=textureGrad(uAlb,vec3(q.zy,${L.rock}.),dx.zy,dy.zy),b=textureGrad(uNrm,vec3(q.zy,${L.rock}.),dx.zy,dy.zy); vec2 t=b.xy*2.-1.; c+=w.x*pow(a.rgb,vec3(2.2))*b.b; nn+=w.x*vec3(0.,t.y,t.x); }
        if(w.y>0.){ vec4 a=textureGrad(uAlb,vec3(q.xz,${L.rock}.),dx.xz,dy.xz),b=textureGrad(uNrm,vec3(q.xz,${L.rock}.),dx.xz,dy.xz); vec2 t=b.xy*2.-1.; c+=w.y*pow(a.rgb,vec3(2.2))*b.b; nn+=w.y*vec3(t.x,0.,t.y); }
        if(w.z>0.){ vec4 a=textureGrad(uAlb,vec3(q.xy,${L.rock}.),dx.xy,dy.xy),b=textureGrad(uNrm,vec3(q.xy,${L.rock}.),dx.xy,dy.xy); vec2 t=b.xy*2.-1.; c+=w.z*pow(a.rgb,vec3(2.2))*b.b; nn+=w.z*vec3(t.x,t.y,0.); } }
      vec3 rkN;`)
      .replace('#include <color_fragment>', `diffuseColor.rgb*=vColor*${COLOR_SCALE.toFixed(1)};
        { vec3 c=diffuseColor.rgb; float gr=smoothstep(.0,.03,c.g-max(c.r,c.b)); c=mix(c,dot(c,vec3(.25,.6,.15))*vec3(1.42,1.12,.64),gr*uSeason.w*.85); diffuseColor.rgb=mix(c,c*vec3(1.5,1.02,.55),gr*uSeason.z*.7); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.78,.83,.94),step(vTx.x,.01)*gr*smoothstep(.08,.55,gSnow)*.9); }   // turf, moss and distant trees follow the season
        rkN=vec3(0.); if(vTx.x>.01){ vec3 rc; rockTri(vWzPos,vTx.y<-.5?7.5:3.2,normalize(vWzNormal),rc,rkN); rkN*=vTx.x; diffuseColor.rgb*=mix(vec3(1.),rc*1.22,vTx.x); }
        float uw=smoothstep(-.40,-1.3,vWzPos.y)*step(.5,vTx.y); float wl=smoothstep(-.22,-.40,vWzPos.y)*step(.5,vTx.y); diffuseColor.rgb*=mix(vec3(1.),vec3(.60,.66,.60),wl); diffuseColor.rgb*=mix(vec3(1.),vec3(.45,.72,.70),uw);`)
      .replace('#include <normal_fragment_maps>', 'normal=normalize(normal+mat3(viewMatrix)*rkN*.85);');
  } });
}

const WARM = [[0.86, 0.84, 0.84], [0.74, 0.74, 0.77], [0.92, 0.85, 0.80], [0.68, 0.67, 0.70]];

/** Stones lining the water. blocked(x,z) → 0 free, 1 keep low (bridge / pier), 2 nothing. */
export function* bankStones(F, chunkOf, blocked, quality, seed = 'banks') {
  const R = rng(seed), few = quality === 'low' ? 1.5 : 1;
  for (const line of yield* F.shoreLines()) {
    const p = smoothLine(line, 2), at = []; let n = 0;
    walkLine(p, 1.2 * few, (...a) => at.push(a), () => R.range(0.86, 1.14));
    for (const [x, z, tx, tz] of at) {
      if (n++ % 16 === 0) yield; if (F.at(F.edge, x, z) < 0.1) continue; const bl = blocked(x, z); if (bl === 2) continue;
      let ox = -tz, oz = tx; if (F.at(F.shore, x + ox * 0.4, z + oz * 0.4) > F.at(F.shore, x - ox * 0.4, z - oz * 0.4)) { ox = -ox; oz = -oz; }   // towards water
      const b = F.coarse(F.built, x, z), sand = F.coarse(F.beach, x, z), yaw = Math.atan2(-tz, tx), bag = chunkOf(x, z), low = bl ? -0.16 : 0;
      if (b > 0.52) {
        const len = R.range(0.59, 0.75) * few, h = R.range(0.26, 0.34), top = R.range(0.03, 0.13) + low, o = R.range(0.10, 0.20);
        stone(bag, R, x + ox * o, top - h, z + oz * o, len, h, R.range(0.26, 0.36), { yaw: yaw + R.range(-0.1, 0.1), pitch: R.range(-0.05, 0.05), roll: R.range(-0.06, 0.06), round: R.range(0.12, 0.35), jit: 0.07, open: true, wet: 1, col: R.pick(WARM), moss: R.range(0, 0.7) });
        if (n % 9 === 0) { const w = R.range(0.55, 0.9), q = R.range(0.34, 0.5); stone(bag, R, x + ox * q, -0.62 + R.range(-0.08, 0.1), z + oz * q, w, R.range(0.3, 0.42), R.range(0.3, 0.45), { yaw: yaw + R.range(-0.25, 0.25), roll: R.range(-0.12, 0.12), round: 0.4, jit: 0.1, open: true, wet: 1, col: R.pick(WARM), moss: 0.3 }); }
        if (R.chance(0.08) && !bl) { const s = R.range(0.5, 0.85), q = R.range(0.35, 0.65); stone(bag, R, x + ox * q, R.range(-0.42, -0.22), z + oz * q, s, s * R.range(0.65, 0.9), s * R.range(0.75, 1), { yaw: R() * 6, round: 0.85, seg: 3, jit: 0.09, open: true, wet: 1, col: R.pick(WARM), moss: R.range(0.2, 1) }); }
      } else if (sand < 0.3 && R.chance(0.42)) {
        const s = R.chance(0.2) ? R.range(0.4, 0.75) : R.range(0.14, 0.34), q = R.range(0.2, 1.5);
        stone(bag, R, x + ox * q, F.height(x + ox * q, z + oz * q) + s * 0.25, z + oz * q, s, s * R.range(0.55, 0.8), s * R.range(0.7, 1), { yaw: R() * 6, round: 0.9, seg: s > 0.38 ? 3 : 2, jit: 0.1, open: true, wet: 1, col: R.pick(WARM), moss: R.range(0, 0.9) });
      }
    }
  }
}

/** Island sides, rim boulders, hanging roots. */
export function* cliffs(F, bag, quality) {
  const R = rng('cliff'), lines = (yield* F.contours((x, z) => -F.land(x, z), 1)).filter((l) => l.closed).sort((a, b) => b.pts.length - a.pts.length); if (!lines.length) return;
  const raw = smoothLine(lines[0], 1), step = quality === 'high' ? 2.7 : 3, P = []; walkLine(raw, step, (x, z) => P.push([x, z])); P.pop();
  let cx = 0, cz = 0; for (const [x, z] of P) { cx += x / P.length; cz += z / P.length; }
  // level 0 is a skirt tucked under the turf so no gap can show
  const lev = [[-1.0, -0.5], [-0.02, -0.02], [-0.13, 0.17], [-0.5, 0.06], [-0.85, 0.2], [-1.5, 0.75], [-2.9, 0.95], [-3.3, 0.35], [-5.6, 0.7], [-6.4, 0.0], [-9.6, 0.5], [-10.6, -0.7], [-15, -1.0], [-21, -5], [-29, -14]];
  const M = P.length, rows = [];
  const grass = [0.36, 0.42, 0.16], soil = [0.30, 0.20, 0.13];
  for (let i = 0; i < M; i++) {
    if (i % 12 === 0) yield;
    const a = P[(i + M - 1) % M], b = P[(i + 1) % M]; let tx = b[0] - a[0], tz = b[1] - a[1]; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    let ox = tz, oz = -tx; if (F.land(P[i][0] + ox, P[i][1] + oz) > F.land(P[i][0] - ox, P[i][1] - oz)) { ox = -ox; oz = -oz; }
    const [x, z] = P[i], y0 = F.height(x, z), mouth = F.at(F.shore, x, z) < 0.6, row = [], sc = 1 + 0.35 * (noise2(x * 0.03, z * 0.03) - 0.5) * 2;
    lev.forEach(([y, o], k) => {
      const deep = k > 4 ? smooth(1, 6, -y) : 0, blk = Math.floor(noise2(x * 0.27 + k * 7.1, z * 0.27) * 5) / 5 - 0.4 + (Math.floor(noise2(x * 0.09 + (k >> 1) * 3.3, z * 0.09) * 4) / 4 - 0.4) * 0.8, fine = noise2(x * 0.5 + k * 3.7, z * 0.5) - 0.5;
      // calm rock beside a waterfall: no ledges sticking into the water
      let calm = 1, back = 0; if (k > 3) for (const f of F.falls) { const c = Math.cos(f.rotY), q = Math.sin(f.rotY), u = Math.abs((x - f.x) * c - (z - f.z) * q); if (Math.abs((x - f.x) * q + (z - f.z) * c) < 9) { calm = Math.min(calm, 0.12 + 0.88 * smooth(f.width / 2 + 2, f.width / 2 + 9, u)); back = Math.max(back, smooth(f.width / 2 + 7, f.width / 2 - 0.5, u)); } }
      let off = o + (k > 4 ? blk * (1.5 + 2.6 * deep) + fine * 0.8 : fine * 0.1) * calm, yy = k < 5 ? y0 + (mouth ? y * 0.5 : k === 3 ? y - 0.38 * noise2(x * 0.8, z * 0.8) + 0.12 : y) : y0 * (1 - deep) + y * (1 + (sc - 1) * deep) + fine * 0.7 * deep;
      off -= (Math.max(off, 0) + 0.5) * back;           // the rock face steps back behind a waterfall
      if (mouth && k > 0 && k < 7) off = -0.05 * (k - 1);
      let px = x + ox * off, pz = z + oz * off;
      if (k > 10) { const f = [0, 0.05, 0.22, 0.5][k - 11] || 0; px += (cx - px) * f; pz += (cz - pz) * f; }
      row.push([px, yy, pz]);
    });
    row.mouth = mouth; rows.push(row);
  }
  // blend facet normals with the smooth surface normal: chiselled, but no tile pattern
  yield; const smoothN = []; for (let i = 0; i < M; i++) { const r = rows[i]; if (i % 40 === 0) yield; smoothN.push(r.map((p, k) => { const a = rows[(i + M - 1) % M][k], b = rows[(i + 1) % M][k], u = r[Math.max(0, k - 1)], d = r[Math.min(r.length - 1, k + 1)], t = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - u[0], d[1] - u[1], d[2] - u[2]]; const n = [t[1] * v[2] - t[2] * v[1], t[2] * v[0] - t[0] * v[2], t[0] * v[1] - t[1] * v[0]], l = Math.hypot(...n) || 1; return n.map((q) => q / l); })); }
  const face = (q, ids, col, uv) => { const n0 = bag.count; bag.quad(q[0], q[1], q[2], q[3], col, uv); for (let e = 0; e < 4; e++) { const o = (n0 + e) * 3, m = ids[e], f = [bag.n[o], bag.n[o + 1], bag.n[o + 2]], sg = f[0] * m[0] + f[1] * m[1] + f[2] * m[2] < 0 ? -1 : 1, w = 0.72, r = f.map((h, c) => h * (1 - w) + m[c] * sg * w), l = Math.hypot(...r) || 1; for (let c = 0; c < 3; c++) bag.n[o + c] = r[c] / l; } };
  const flip = (() => { let s = 0; for (let i = 0; i < M; i++) { const a = P[i], b = P[(i + 1) % M]; s += a[0] * b[1] - b[0] * a[1]; } return s > 0; })();
  const c3 = new THREE.Color();
  for (let i = 0; i < M; i++) {
    if (i % 12 === 0) yield;
    const A = rows[i], B = rows[(i + 1) % M], mouth = A.mouth || B.mouth;
    for (let k = 0; k + 1 < lev.length; k++) {
      const y = lev[k][0], strata = 0.90 + 0.16 * Math.sin(y * 2.3 + noise2(P[i][0] * 0.05, P[i][1] * 0.05) * 5), sh = 1 - 0.35 * smooth(6, 24, -y), t = strata * sh * R.range(0.985, 1.015);
      let tex = 1; if (k < 3 && !mouth) { tex = 0; c3.setRGB(grass[0] * 0.5, grass[1] * 0.5, grass[2] * 0.4); } else if (k < 5 && !mouth) { tex = 0.35; c3.setRGB(soil[0], soil[1], soil[2]); } else c3.setRGB(1.0 * t, 0.94 * t, 0.88 * t * (1 + 0.12 * smooth(8, 24, -y)));
      const uv = [[tex, -1], [tex, -1], [tex, -1], [tex, -1]];
      const nA = smoothN[i], nB = smoothN[(i + 1) % M]; if (flip) face([A[k], B[k], B[k + 1], A[k + 1]], [nA[k], nB[k], nB[k + 1], nA[k + 1]], c3, uv); else face([B[k], A[k], A[k + 1], B[k + 1]], [nB[k], nA[k], nA[k + 1], nB[k + 1]], c3, uv);
    }
    const a = A[lev.length - 1], b = B[lev.length - 1], tip = [cx, -40, cz]; c3.setRGB(0.55, 0.5, 0.5); if (flip) bag.quad(a, b, tip, tip, c3); else bag.quad(b, a, tip, tip, c3);
  }
  // rim boulders
  const at = []; walkLine([...P, P[0]], quality === 'high' ? 2.7 : 3.1, (...a) => at.push(a), () => R.range(0.75, 1.3)); let n = 0;
  for (const [x, z, tx, tz] of at) {
    if (n++ % 16 === 0) yield; if (F.at(F.shore, x, z) < 1.0 || F.at(F.edge, x, z) > 0.2) continue;
    let ox = tz, oz = -tx; if (F.land(x + ox, z + oz) > F.land(x - ox, z - oz)) { ox = -ox; oz = -oz; }
    const y0 = F.height(x, z), yaw = Math.atan2(-tz, tx) + R.range(-0.3, 0.3), dens = noise2(x * 0.08 + 4, z * 0.08);
    if (dens > 0.44) { const s = R.range(0.5, 1.05), o = R.range(0.15, 0.5); stone(bag, R, x + ox * o, y0 - s * R.range(0.45, 0.85), z + oz * o, s * 1.5, s, s * 0.9, { yaw, roll: R.range(-0.15, 0.15), round: 0.65, seg: 2, open: true, jit: 0.12, col: R.pick(WARM), moss: R.range(0.3, 1) }); }
    if (R.chance(0.17)) { const s = R.range(0.95, 1.7), o = R.range(0.5, 1.0); stone(bag, R, x + ox * o, y0 - R.range(1.7, 2.6), z + oz * o, s * 1.3, s, s, { yaw, roll: R.range(-0.2, 0.2), round: 0.5, open: true, jit: 0.13, col: R.pick(WARM) }); }
  }
  yield;
  // roots
  const rootN = quality === 'low' ? 40 : 110; c3.setRGB(0.42, 0.29, 0.19);
  for (let q = 0; q < rootN; q++) {
    const i = R.int(0, M - 1), A = rows[i]; if (A.mouth) continue; const [x, , z] = A[2], y = A[3][1] - 0.05; const len = R.range(1.2, 3.4), dx = A[5][0] - A[4][0], dz = A[5][2] - A[4][2], dl = Math.hypot(dx, dz) || 1; const pts = [[x, y, z]]; const o0 = R.range(0.3, 0.9);
    for (let s = 1; s <= 5; s++) { const t = s / 5; pts.push([x + dx / dl * o0 * Math.sin(t * 2.2) + R.range(-0.16, 0.16), y - len * t, z + dz / dl * o0 * Math.sin(t * 2.2) + R.range(-0.16, 0.16)]); }
    tube(bag, pts, (t) => 0.055 * (1 - t * 0.8), 3, c3, 0);
  }
}

/** Thin tube along points; uv.x = tex flag for the rock material or a running coordinate for wood. */
export function tube(bag, pts, rad, sides, col, tex = 0) {
  let prev = null; const up = new THREE.Vector3(), t = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  pts.forEach((p, i) => {
    const q0 = pts[Math.max(0, i - 1)], q1 = pts[Math.min(pts.length - 1, i + 1)]; t.set(q1[0] - q0[0], q1[1] - q0[1], q1[2] - q0[2]).normalize(); up.set(Math.abs(t.y) > 0.9 ? 1 : 0, Math.abs(t.y) > 0.9 ? 0 : 1, 0); a.crossVectors(up, t).normalize(); b.crossVectors(t, a);
    const r = rad(i / (pts.length - 1)), row = []; for (let k = 0; k < sides; k++) { const an = k / sides * 6.2832, c = Math.cos(an), s = Math.sin(an), nx = a.x * c + b.x * s, ny = a.y * c + b.y * s, nz = a.z * c + b.z * s; row.push(bag.v(p[0] + nx * r, p[1] + ny * r, p[2] + nz * r, nx, ny, nz, col.r, col.g, col.b, tex, 0)); }
    if (prev) for (let k = 0; k < sides; k++) { const n = (k + 1) % sides; bag.tri(prev[k], prev[n], row[n]); bag.tri(prev[k], row[n], row[k]); }
    prev = row;
  });
}

/** Floating islets on the horizon: turf cap, crag, a few clumped trees. */
export function* islets(world, bag, quality) {
  const R = rng('islets'); let rad = 0; for (const [x, z] of world.edge) rad = Math.max(rad, Math.hypot(x, z)); const c = new THREE.Color();
  const n = quality === 'low' ? 4 : 6;
  for (let i = 0; i < n; i++) {
    yield; const a = i / n * 6.283 + R.range(-0.25, 0.25), d = rad + R.range(55, 130), r = R.range(7, 17), X = Math.cos(a) * d, Z = Math.sin(a) * d, Y = R.range(-14, 9), S = 17;
    // lobed outline shared by all rings, blocky ledges only on the rock part (w > 0)
    const ring = (k, f, y, w) => Array.from({ length: S }, (_, n) => {
      const t = n / S * 6.2832, c = Math.cos(t), q = Math.sin(t), lobe = 1 + 0.6 * (noise2(c * 1.7 + i * 9, q * 1.7) - 0.5), ledge = w ? 0.42 * (Math.floor(noise2(c * 2.6 + i * 5 + k * 3, q * 2.6 + k * 7) * 4) / 4 - 0.4) : 0, d = r * f * (lobe + ledge);
      return [X + c * d, Y + y + (noise2(t * 2 + k, i) - 0.5) * w * 2, Z + q * d];
    });
    const rings = [ring(0, 0.5, 0.9, 0), ring(0, 1, 0, 0), ring(0, 1.03, -0.7, 0), ring(1, 1.0, -r * 0.16, 0.5), ring(2, 0.93, -r * 0.30, 0.6), ring(3, 0.80, -r * 0.36, 0.6), ring(4, 0.74, -r * 0.62, 1), ring(5, 0.50, -r * 0.72, 1), ring(6, 0.42, -r * 1.05, 1.2), ring(7, 0.20, -r * 1.22, 1.2), ring(8, 0.04, -r * 1.7, 0)];
    for (let k = -1; k + 1 < rings.length; k++) for (let s = 0; s < S; s++) { const m = (s + 1) % S; if (k < 0) { c.setRGB(0.20, 0.26, 0.07); const t = [X, Y + 1.1, Z]; bag.quad(rings[0][m], rings[0][s], t, t, c, [[0, 0], [0, 0], [0, 0], [0, 0]]); continue; } const g = k < 2, tx = g ? 0 : 1, uv = [[tx, 0], [tx, 0], [tx, 0], [tx, 0]], j = R.range(0.9, 1.1); if (g) c.setRGB(0.19 * j, 0.25 * j, 0.07); else c.setRGB(1.0 * j, 0.94 * j, 0.9 * j); bag.quad(rings[k][s], rings[k][m], rings[k + 1][m], rings[k + 1][s], c, uv); }
    for (let t = 0, q = quality === 'low' ? 2 : 4; t < q; t++) { const an = R() * 6.28, w = r * 0.75 * Math.sqrt(R()), x = X + Math.cos(an) * w, z = Z + Math.sin(an) * w, h = R.range(1.6, 2.8); c.setRGB(0.24, 0.16, 0.1); tube(bag, [[x, Y, z], [x, Y + h + 1, z]], () => 0.22, 5, c, 0); const k = R.range(0.8, 1.15), col = [0.17 * k, 0.27 * k, 0.07 * k]; for (let b = 0; b < 3; b++) { const s = R.range(0.9, 1.6), n0 = bag.count; stone(bag, R, x + R.range(-0.9, 0.9), Y + h + 1 + b * 0.55, z + R.range(-0.9, 0.9), s, s * 0.8, s, { round: 1, seg: 2, jit: 0.12, col }); for (let v = n0; v < bag.count; v++) bag.u[v * 2] = 0; } }
  }
}
