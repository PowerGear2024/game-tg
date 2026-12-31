/** Sculpted head: skull surface with eye planes, nose/lip patches, eyeballs with lids, ears, brows, beard, age lines. */
import * as THREE from 'three';
import { TAU, KIND, lerp, sat, smooth, gauss, rgb, mixc, mulc, lum } from './meshkit.js';
import { LAYER } from './material.js';
import { B, eyeFrames } from './rig.js';

const V = THREE.Vector3, PI = Math.PI, DEG = PI / 180;
const seg = (n, lod, min = 4) => Math.max(min, Math.round(n * [1, 0.56, 0.32][lod]));

/** Attach the head surface functions to D: D.skull(dx,dy,dz,out), D.S(az,el,lift,out[,nrm]), D.face(x,y,off,out). */
export function headSurface(D) {
  const { rx, ry, rz, hs, cY, cZ } = D, sh = D.look.face.shape, child = D.age === 'child', e = D.eye;
  const jt = { round: 0.07, oval: 0.13, square: 0.02, heart: 0.2, long: 0.12 }[sh] ?? 0.12, chinF = { square: 0.012, heart: 0.004, long: 0.012 }[sh] ?? 0.006;
  const cheek = (child ? 0.03 : D.body === 'stout' ? 0.028 : D.f ? 0.022 : 0.017) * hs, jawC = (sh === 'square' ? 0.02 : 0) * hs;
  const old = D.age === 'senior' ? 0.6 : 0;
  const raw = (dx, dy, dz, o) => {
    const n = 2.35, m = Math.pow(Math.pow(Math.abs(dx), n) + Math.pow(Math.abs(dy), n) + Math.pow(Math.abs(dz), n), -1 / n);
    let x = dx * m, y = dy * m, z = dz * m; const dn = -y, fr = smooth(-0.2, 0.6, dz);
    x *= 1 - jt * smooth(0.1, 1, dn) - 0.06 * smooth(0.4, 1, y); z *= dz < 0 ? 1 - 0.34 * smooth(0.05, 0.95, dn) : 1 - 0.1 * smooth(0.45, 1, dn);
    o.set(x * rx, y * ry, z * rz);
    const ax = Math.abs(dx), ck = gauss(ax - 0.56, 0.24) * gauss(dy + 0.36 + old * 0.1, 0.22) * fr;
    o.x += Math.sign(dx) * cheek * ck; o.z += cheek * 0.8 * ck; o.y -= cheek * 0.3 * ck * (1 + old);
    o.x += Math.sign(dx) * jawC * gauss(ax - 0.62, 0.2) * gauss(dy + 0.62, 0.16);
    const mz = gauss(dx, 0.3) * fr; o.z += (0.012 * gauss(dy + 0.56, 0.2) + chinF * 1.6 * gauss(dy + 0.86, 0.12)) * hs * mz; // muzzle, chin
    o.z += 0.006 * hs * gauss(dy - 0.42, 0.25) * fr;  // forehead
    o.y += cY; o.z += cZ;
    return o;
  };
  const inv = (fn, x, y, out) => { // front point with given x,y
    let gx = x / rx, gy = (y - cY) / ry; const p = out;
    for (let k = 0; k < 9; k++) { const r2 = Math.min(0.96, gx * gx + gy * gy), gz = Math.sqrt(1 - r2), l = 1 / Math.hypot(gx, gy, gz); fn(gx * l, gy * l, gz * l, p); gx += ((x - p.x) / rx) * 0.9; gy += ((y - p.y) / ry) * 0.9; }
    return p;
  };
  // eye planes
  const F = inv(raw, e.x, e.y, new V()); const nx = Math.sin(e.tilt) * Math.cos(0.03), ny = 0.03, nz = Math.cos(e.tilt) * Math.cos(0.03);
  F.z -= 0.006 * hs; const inset = Math.sqrt(e.R * e.R - e.rho * e.rho);
  D.eyeC = { x: F.x - nx * inset, y: F.y - ny * inset, z: F.z - nz * inset };
  D.skull = (dx, dy, dz, o) => {
    raw(dx, dy, dz, o);
    if (dz > 0.1) {
      const s = o.x < 0 ? -1 : 1, qx = o.x * s - F.x, qy = o.y - F.y, qz = o.z - F.z, h = qx * nx + qy * ny + qz * nz, lx = qx * nz - qz * nx;
      const r = Math.hypot(lx, qy / e.sy) / e.rho;
      if (r < 2.7) { const w = 1 - smooth(1.0, 2.7, r), d = h * w + (r < 1.25 ? 0.03 * hs * smooth(1.25, 0.98, r) : 0); o.x -= nx * d * s; o.y -= ny * d; o.z -= nz * d; }
    }
    return o;
  };
  const p1 = new V(), p2 = new V(), n = new V();
  const at = (az, el, o) => { const c = Math.cos(el); return D.skull(Math.sin(az) * c, Math.sin(el), Math.cos(az) * c, o); };
  D.S = (az, el, lift, out, nrm) => {
    const h = 0.06; at(az, Math.min(el, PI / 2), out); if (el > 1.5) el = 1.5;
    if (lift || nrm) { at(az + h / Math.max(0.2, Math.cos(el)), el, p1).sub(at(az - h / Math.max(0.2, Math.cos(el)), el, p2)); n.copy(p1); at(az, Math.min(1.56, el + h), p1).sub(at(az, el - h, p2)); n.cross(p1).normalize(); out.addScaledVector(n, lift); if (nrm) nrm.copy(n); }
    return out;
  };
  // front heightmap for face decals
  const G = 40, X = 0.226 * hs, Y0 = cY - ry * 0.98, Y1 = cY + ry * 0.7, zz = new Float32Array((G + 1) * (G + 1)), q = new V();
  for (let j = 0; j <= G; j++) for (let i = 0; i <= G / 2; i++) { const x = X * (1 - (2 * i) / G); inv(raw, x, lerp(Y0, Y1, j / G), q); zz[j * (G + 1) + G - i] = zz[j * (G + 1) + i] = q.z; }
  // decals near the eye rims must sit on the flattened surface
  for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) { const x = Math.abs(X * ((2 * i) / G - 1)), y = lerp(Y0, Y1, j / G), k = j * (G + 1) + i, h = (x - F.x) * nx + (y - F.y) * ny + (zz[k] - F.z) * nz, r = Math.hypot(x - F.x, (y - F.y) / e.sy) / e.rho; if (r < 2.7) zz[k] -= (h / nz) * (1 - smooth(1.0, 2.7, r)); }
  const Z = (x, y) => { const u = sat((x / X + 1) / 2) * G, v = sat((y - Y0) / (Y1 - Y0)) * G, i = Math.min(G - 1, u | 0), j = Math.min(G - 1, v | 0), a = u - i, b = v - j, k = j * (G + 1) + i; return (zz[k] * (1 - a) + zz[k + 1] * a) * (1 - b) + (zz[k + G + 1] * (1 - a) + zz[k + G + 2] * a) * b; };
  D.faceZ = Z;
  D.face = (x, y, off, out) => { const h = 0.012 * hs, gx = (Z(x + h, y) - Z(x - h, y)) / (2 * h), gy = (Z(x, y + h) - Z(x, y - h)) / (2 * h), l = 1 / Math.hypot(gx, gy, 1); return out.set(x - gx * l * off, y - gy * l * off, Z(x, y) + l * off); };
  // face bones
  const set = (b, x, y, z) => D.bind.set([x, y, z], B[b] * 3);
  D.mouth = { y: cY - 0.172 * hs, w: { small: 0.041, wide: 0.056, full: 0.047 }[D.look.face.mouth] * hs || 0.034 * hs };
  D.brow = { x: 0.098 * hs, y: e.y + e.rho * e.sy + 0.013 * hs }; D.cheek = { x: 0.15 * hs, y: cY - 0.142 * hs };
  for (const [s, sg] of [['L', 1], ['R', -1]]) {
    set('eye' + s, sg * D.eyeC.x, D.eyeC.y, D.eyeC.z); set('lidU' + s, sg * D.eyeC.x, D.eyeC.y, D.eyeC.z); set('lidL' + s, sg * D.eyeC.x, D.eyeC.y, D.eyeC.z);
    set('brow' + s, sg * D.brow.x, D.brow.y, Z(D.brow.x, D.brow.y)); set('mouth' + s, sg * D.mouth.w, D.mouth.y, Z(D.mouth.w, D.mouth.y));
    set('cheek' + s, sg * D.cheek.x, D.cheek.y, Z(D.cheek.x, D.cheek.y)); set('hair' + s, sg * rx * 0.95, cY - 0.02 * hs, -0.02 * hs);
  }
  set('jaw', 0, cY - 0.06 * hs, 0); set('lipU', 0, D.mouth.y, Z(0, D.mouth.y)); set('lipD', 0, D.mouth.y, Z(0, D.mouth.y));
  set('hairB', 0, cY + 0.02 * hs, -rz * 0.95); set('hairB2', 0, cY - 0.24 * hs, -rz * 1.0);
  eyeFrames(D);
  return D;
}

export function skinTones(look) {
  const s0 = rgb(look.skin), dark = lum(s0) < 0.5, k = smooth(0.45, 0.8, lum(s0)), s = [sat(s0[0] * lerp(1.03, 0.985, k)), s0[1] * lerp(0.97, 0.885, k), s0[2] * lerp(0.92, 0.775, k)]; // peach base
  return { base: s, blush: mixc(s, dark ? '#a8483a' : '#f0756a', 0.5), shade: mixc(s, dark ? '#3a1a12' : '#b5593f', 0.35), line: mixc(s, dark ? '#2a120c' : '#8f4a36', 0.5), lip: look.gender === 'f' && look.age !== 'child' ? mixc(s, dark ? '#8c2f35' : '#d9535c', 0.6) : mixc(s, dark ? '#6e3230' : '#c96a58', 0.16) };
}

export function buildHead(g, D, lod) {
  const { hs, cY, look } = D, f = look.face, T = (D.tones ||= skinTones(look)), old = D.age === 'senior' ? f.wrinkles || 0.5 : 0, hairC = rgb(look.hair.color);
  const beardC = mixc(hairC, '#000000', 0.12), stub = f.beard === 'stubble';
  const inBeard = (az, el) => { const a = Math.abs(az); return smooth(1.75, 1.45, a) * smooth(lerp(-0.42, 0.05, smooth(0.35, 1.4, a)), lerp(-0.6, -0.12, smooth(0.35, 1.4, a)), el); };
  const jawW = (p) => { const y = (cY - p.y) / hs, k = 0.62 * smooth(0.17, 0.235, y) * smooth(-0.02, 0.12, p.z); return k > 0.01 ? [B.head, 1 - k, B.jaw, k] : [B.head, 1]; };
  D.jawW = jawW;
  // --- skull: columns and rows concentrate on the face
  const nu = seg(46, lod, 12), nv = seg(32, lod, 9), ux = (u) => { const x = u * 2 - 1; return (Math.sign(x) * lerp(Math.abs(x), Math.pow(Math.abs(x), 1.75), 0.72)) / 2 + 0.5; };
  const pu = new V(), blushK = (D.age === 'child' ? 0.85 : D.f ? 0.72 : 0.5) * (0.55 + 0.7 * (f.blush ?? 0.4));
  const skinAt = (D.skinAt = (p) => {
    const x = Math.abs(p.x) / hs, y = (p.y - cY) / hs, fr = p.z > 0 ? 1 : 0, c = mixc(T.base, T.blush, blushK * gauss(x - 0.155, 0.042) * gauss(y + 0.142, 0.033) * fr);
    const r = Math.hypot((x * hs - D.eye.x), (p.y - D.eye.y) / D.eye.sy) / D.eye.rho; return fr && r < 1.7 ? mixc(c, T.shade, 0.34 * smooth(1.6, 1.0, r) * (p.y > D.eye.y ? 1 : old * 0.5)) : c;
  });
  g.grid((u, v, p) => {
    const az = (ux(u) * 2 - 1) * Math.PI, el = (v - 0.5) * Math.PI, c = Math.cos(el); D.skull(Math.sin(az) * c, Math.sin(el), Math.cos(az) * c, p);
  }, nu, nv, {
    layer: f.freckles && lod < 2 ? LAYER.freckles : LAYER.skin, kind: KIND.skin, rough: 0.62, w: (u, v, p) => jawW(p),
    c: (u, v, p) => { const c = skinAt(p); return stub ? mixc(c, beardC, 0.36 * inBeard((ux(u) * 2 - 1) * Math.PI, (v - 0.5) * Math.PI)) : c; },
    c2: (u, v, p) => mixc(T.base, T.line, 0.75), shade: (u, v, p) => 1 - 0.1 * smooth(-0.6, -1.0, (p.y - cY) / D.ry),
    us: 1, vs: 1,
  }, { wrap: true, nfn: (u, v, p, n) => { if (p.z < 0.05 * hs) return; const r = Math.hypot(Math.abs(p.x) - D.eye.x, (p.y - D.eye.y) / D.eye.sy) / D.eye.rho; if (r < 3) { D.face(p.x, p.y, 1, pu); pu.x -= p.x; pu.y -= p.y; pu.z -= D.faceZ(p.x, p.y); n.lerp(pu.normalize(), smooth(3, 2.2, r) * smooth(0.2, 0.16, Math.abs(p.x) / hs)).normalize(); } } });
  if (f.freckles && lod < 2) { // re-map uv of the skull so that the freckle tile sits on the nose/cheeks
    const n = (nu + 1) * (nv + 1), b = g.count - n; for (let k = b; k < g.count; k++) { const z = g.p[k * 3 + 2], x = g.p[k * 3] / hs, y = (g.p[k * 3 + 1] - cY) / hs; const ok = z > 0.02; g.uv[k * 2] = 0.5 + (ok ? x : Math.sign(x) * 0.2) / 0.42; g.uv[k * 2 + 1] = 0.5 + (ok ? y + 0.1 : 0.21) / 0.42; }
  }
  const face = D.face, m = D.mouth;
  // --- nose: a height field that melts into the face
  const NS = { button: [0.036, 0.04, 0.026, 0.55, 0.9], small: [0.031, 0.036, 0.02, 0.5, 0.8], long: [0.035, 0.062, 0.031, 0.3, 0.9], wide: [0.048, 0.042, 0.026, 0.5, 1.3], hook: [0.035, 0.064, 0.034, 0.5, 0.9] }[f.nose] || [0.036, 0.04, 0.026, 0.5, 1];
  const F0 = D.f, child = D.age === 'child', nk = child ? 0.74 : F0 ? 0.82 : 0.92, nY = cY - 0.108 * hs, nw = NS[0] * hs * nk, nh = NS[1] * hs * nk, nd = NS[2] * hs * (child ? 0.7 : F0 ? 0.78 : 0.95);
  const nn = seg(16, lod, 5);
  g.grid((u, v, p) => {
    const a = u * 2 - 1, b = v * 2 - 1, up = b > 0; // b=1 bridge, b=-1 underside
    const body = Math.pow(sat(1 - a * a), 2.4) * (up ? Math.pow(sat(1 - Math.pow(b, 1.5)), 1.7) : Math.pow(sat(1 - b * b), 1.1));
    const tip = gauss(a, 0.36) * gauss(b + 0.12, 0.36) * 0.45, wings = (gauss(Math.abs(a) - 0.55, 0.2) * gauss(b + 0.42, 0.24)) * 0.32 * NS[4], hook = f.nose === 'hook' ? gauss(a, 0.3) * gauss(b - 0.35, 0.22) * 0.3 : 0;
    const edge = sat((1 - Math.max(Math.abs(a), Math.abs(b))) * 6), hgt = ((body * 0.62 + tip + wings + hook) * nd - 0.001) * edge - 0.0008 * (1 - edge);
    const yy = nY + b * nh * (up ? 1 : 0.62) * 1.05, xx = a * nw * (up ? lerp(1, 0.72, b) : 1);
    face(xx, yy, hgt, p); if (b < 0) p.y += 0;
  }, nn, nn, { kind: KIND.skin, layer: LAYER.skin, rough: 0.58, w: [B.head, 1], c: (u, v) => mixc(T.base, T.blush, 0.5 * gauss(u - 0.5, 0.2) * gauss(v - 0.38, 0.17)), shade: (u, v) => 1 - 0.16 * gauss(v - 0.12, 0.09) * gauss(u - 0.5, 0.26) }, { out: new V(0, 0, 1), nfn: (u, v, p, n) => { const e = Math.max(Math.abs(u * 2 - 1), Math.abs(v * 2 - 1)); if (e > 0.72) { face(p.x, p.y, 1, pu); pu.x -= p.x; pu.y -= p.y; pu.z -= D.faceZ(p.x, p.y); n.lerp(pu.normalize(), smooth(0.72, 1, e)).normalize(); } } });

  mouth(g, D, lod, T); eyes(g, D, lod, T); ears(g, D, lod, T); brows(g, D, lod, T);
  if (lod < 2) cheeks(g, D, T);
  if (lod === 0 && old > 0.15) wrinkles(g, D, T, old);
  if (!['none', 'stubble'].includes(f.beard)) beard(g, D, lod, beardC);
}

function mouth(g, D, lod, T) {
  const { hs, face, mouth: m } = D, full = D.look.face.mouth === 'full' ? 1.35 : 1, F = D.f;
  const nu = seg(16, lod, 6), cu = (u) => u * 2 - 1;
  const W = (up, dn) => (u, v) => { const a = cu(u), c = a * a, k = 1 - c, d = up + (dn - up) * v; return [a > 0 ? B.mouthL : B.mouthR, c, B.lipU, k * (1 - d), B.lipD, k * d]; };
  const line = (a) => -0.0022 * hs * (1 - a * a);
  if (lod < 2) {
    g.grid((u, v, p) => { const a = cu(u); face(a * m.w, m.y + line(a) + lerp(0.0026, -0.0026, v) * hs * (1 - a * a * 0.8), 0.0024 * hs, p); }, nu, 4, { c: (u, v) => mixc('#3d1214', '#7c2a2a', v * 0.7), kind: KIND.skin, rough: 0.5, w: W(0, 1) }, { out: new V(0, 0, 1) });
    // teeth and tongue ride between the lips and collapse behind the upper lip when closed
    g.grid((u, v, p) => { const a = cu(u) * 0.8; face(a * m.w, m.y + line(a) + lerp(0.0046, 0.0016, v) * hs, 0.0038 * hs, p); }, nu, 1, { c: '#fbf6ee', kind: KIND.eye, rough: 0.3, w: (u, v) => W(0, 0.36)((u - 0.5) * 0.8 + 0.5, v) }, { out: new V(0, 0, 1) });
    g.grid((u, v, p) => { const a = cu(u) * 0.62; face(a * m.w, m.y + line(a) - 0.001 * hs - lerp(0, 0.003, v) * hs, 0.0031 * hs, p); }, seg(8, lod, 4), 1, { c: '#d9646a', kind: KIND.skin, rough: 0.4, w: (u, v) => W(0.62, 1)((u - 0.5) * 0.62 + 0.5, v) }, { out: new V(0, 0, 1) });
  }
  const lip = (sg, h, bulge) => g.grid((u, v, p) => {
    const a = cu(u), k = Math.pow(1 - a * a, 0.6), bow = sg > 0 ? 1 - 0.28 * gauss(a, 0.14) : 1;
    face(a * m.w * 1.04, m.y + line(a) + sg * (0.0019 * hs * (1 - a * a * 0.8) + v * h * hs * k * bow), (0.0042 + bulge * Math.sin(Math.PI * Math.min(1, v * 0.86 + 0.14)) * (0.35 + 0.65 * k)) * hs, p);
  }, nu, seg(4, lod, 2), { c: (u, v) => mixc(T.lip, T.base, smooth(0.55, 1, v)), kind: KIND.skin, rough: F ? 0.36 : 0.55, w: sg > 0 ? W(0, 0) : W(1, 1), shade: (u, v) => 1 - 0.18 * (1 - v) }, { out: new V(0, 0, 1) });
  const fem = F && D.age !== 'child'; lip(1, (fem ? 0.0075 : 0.005) * full, (fem ? 0.0036 : 0.0016) * full); lip(-1, (fem ? 0.01 : 0.0075) * full, (fem ? 0.005 : 0.003) * full);
}

function eyes(g, D, lod, T) {
  const { eye: e, hs } = D, R = e.R, iris = rgb(D.look.face.eyes), dark = lum(iris) < 0.3, F = D.f, child = D.age === 'child';
  [1, -1].forEach((sg, k) => {
    const M = D.eyeFrame[k].a, eb = B[k ? 'eyeR' : 'eyeL'], up = B[k ? 'lidUR' : 'lidUL'], lo = B[k ? 'lidLR' : 'lidLL'], out = (u, v, p, o) => o.set(p.x - D.eyeC.x * sg, p.y - D.eyeC.y, p.z - D.eyeC.z);
    const cap = (a0, a1, nu, nv, r, st) => g.grid((u, v, p) => { const a = u * TAU, al = lerp(a0, a1, v) * DEG; p.set(Math.sin(a) * Math.sin(al), Math.cos(a) * Math.sin(al), Math.cos(al)).multiplyScalar(r); }, nu, nv, { kind: KIND.eye, rough: 0.12, w: [eb, 1], ...st }, { wrap: true, mat: M, out });
    const nu = seg(26, lod, 10), I = 45, P = 25;
    cap(0, P, nu, lod ? 1 : 2, R * 1.004, { c: '#0d0809' });
    const hi = mixc(iris, dark ? '#b9764a' : '#ffffff', dark ? 0.4 : 0.2), lowl = mixc(iris, '#0e0706', 0.74);
    cap(P, I - 3, nu, lod ? 1 : 3, R * 1.002, { c: (u, v) => { const y = Math.cos(u * TAU), st = 1 + 0.12 * Math.sin(u * TAU * 13 + v * 2) * (lod ? 0 : 1); return mulc(mixc(mixc(lowl, mulc(iris, 0.86), smooth(0.75, -0.35, y)), hi, smooth(-0.2, -0.95, y) * 0.9), st); } });
    cap(I - 3, I, nu, 1, R * 1.001, { c: mixc(iris, '#0c0605', 0.8) });
    cap(I, 112, nu, seg(6, lod, 2), R, { c: (u, v) => mixc('#fbfaf7', '#b9aeb4', 0.75 * smooth(0.35, 1, Math.cos(u * TAU)) + 0.25 * smooth(0.12, 0.5, v)) });
    // smooth rim around the opening hides the coarse cut of the skull and the lid ends
    const E0 = -20, EC = 0, zr = (r) => Math.sqrt(Math.max(0, R * R - r * r)), z0 = zr(e.rho), pc = new V(), pf = new V(), Mi = M.clone().invert();
    g.grid((u, v, p) => {
      const a = u * TAU, r = e.rho * lerp(0.97, 1.75, v), k = smooth(0.12, 0.62, v); p.set(Math.sin(a) * r, Math.cos(a) * r, v < 0.12 ? zr(r) - 0.001 * hs : z0 + hs * Math.sin(PI * Math.min(1, Math.pow(v, 0.6) * 1.25)) * (0.0012 + 0.0026 * smooth(-0.1, 0.8, Math.cos(a))));
      pf.copy(p).applyMatrix4(M); D.face(pf.x, pf.y, lerp(0.0016, 0.0005, v) * hs * (1 + lod), pc); pc.applyMatrix4(Mi); p.z = lerp(p.z, pc.z, k);
    }, seg(30, lod, 12), lod === 0 ? 9 : lod === 1 ? 5 : 3, { c: (u, v, p) => D.skinAt(p), kind: KIND.skin, layer: LAYER.skin, rough: 0.62, w: [B.head, 1] }, { wrap: true, mat: M, out: (u, v, p, q) => q.setFromMatrixColumn(M, 2), nfn: (u, v, p, n) => { if (v > 0.2) { D.face(p.x, p.y, 1, pc); D.face(p.x, p.y, 0, pf); n.lerp(pc.sub(pf).normalize(), smooth(0.2, 0.6, v)).normalize(); } } });
    // catch lights: same side on both eyes, half-following the gaze
    const glint = (x, y, r) => { const c = new V(x, y, 1).normalize(), a = new V(0, 1, 0).cross(c).normalize(), b = c.clone().cross(a); g.grid((u, v, p) => { const t = u * TAU; p.copy(c).addScaledVector(a, Math.cos(t) * r * v).addScaledVector(b, Math.sin(t) * r * v).normalize().multiplyScalar(R * 1.019); }, seg(12, lod, 6), 2, { c: '#ffffff', kind: KIND.glow, rough: 0.3, w: [eb, 0.85, B.head, 0.15] }, { wrap: true, mat: M, out }); };
    glint(-0.24, 0.3, 0.19); if (lod < 2) glint(0.27, -0.36, 0.085);
    if (lod === 2) return lidArc();
    // lids: shells turning about the socket's x axis, modelled closed
    const lidc = (u, v) => mixc(mixc(T.base, T.shade, 0.1 + (F ? 0.14 : 0)), T.shade, smooth(0.16, 0, v) * 0.4);
    const shell = (th0, th1, r0, st, nn, mm, fn) => g.grid((u, v, p) => { const ps = (u * 2 - 1) * 82 * DEG, th = (lerp(th0, th1, v) + (1 - v) * EC * Math.pow(u * 2 - 1, 2)) * DEG, r = fn ? fn(u, v) : r0; p.set(Math.sin(ps) * r, Math.cos(ps) * Math.sin(th) * r, Math.cos(ps) * Math.cos(th) * r); }, nn, mm, st, { mat: M, out });
    const ns = seg(18, lod, 8);
    shell(E0, 118, R * 1.05, { c: lidc, kind: KIND.skin, layer: LAYER.skin, rough: 0.6, w: [up, 1] }, ns, seg(10, lod, 5), (u, v) => R * (v < 0.01 ? 1.024 : 1.052 - 0.075 * smooth(0.52, 0.8, v)));
    shell(E0, -125, R * 1.03, { c: lidc, kind: KIND.skin, layer: LAYER.skin, rough: 0.6, w: [lo, 1] }, ns, seg(8, lod, 4), (u, v) => R * (v < 0.01 ? 1.024 : 1.038));
    lidArc();
    function lidArc() { // lash line: the graphic element that makes the eye readable
      const th = F ? 18 : child ? 16 : 14, o = sg, open = lod === 2 ? 46 : 0, wt = lod === 2 ? [B.head, 1] : [up, 1];
      g.grid((u, v, p) => { const x = u * 2 - 1, wing = F ? smooth(0.0, 0.7, x * o) : 0, ps = x * (F ? 60 : 54) * DEG, thk = th * (0.35 + 0.65 * Math.cos(x * 1.35)) * (1 + wing * 0.5), t = (E0 + EC * Math.pow(x * (F ? 0.73 : 0.66), 2) + open - 2 + v * thk) * DEG, r = R * (1.03 + 0.085 * Math.sin(Math.PI * Math.min(1, v * 0.75 + 0.25)) + wing * 0.05 * v); p.set(Math.sin(ps) * r, Math.cos(ps) * Math.sin(t) * r, Math.cos(ps) * Math.cos(t) * r); }, seg(18, lod, 6), 3 - lod, { c: F ? '#1d1214' : mixc(D.look.hair.color, '#20130f', 0.75), kind: KIND.cloth, rough: 0.7, w: wt }, { mat: M, out });
    }
  });
}

function ears(g, D, lod, T) {
  const { hs, cY } = D, h = 0.052 * hs, w = 0.036 * hs, nu = seg(18, lod, 7), nv = lod ? 5 - lod : 9;
  for (const sg of [1, -1]) {
    const c = D.S(sg * 1.62, -0.24, 0, new V()), up = new V(sg * 0.12, 1, -0.12).normalize(), back = new V(sg * 0.62, 0.05, -0.78).normalize(), nrm = new V().crossVectors(back, up).multiplyScalar(sg).normalize();
    if (nrm.x * sg < 0) nrm.negate(); c.addScaledVector(back, w * 0.55);
    g.grid((u, v, p) => {
      const a = u * TAU, fr = v < 0.62, r = fr ? v / 0.62 : lerp(1, 0.55, (v - 0.62) / 0.38), ca = Math.cos(a), sa = Math.sin(a), top = 0.5 + 0.5 * ca;
      const ww = w * lerp(0.62, 1.08, top) * (sa > 0 ? 1.12 : 0.8), rr = r * (1 - 0.06 * gauss(a - 4.4, 0.4));
      const rim = gauss(r - 0.86, 0.11), conc = -0.95 * gauss(r, 0.45), anti = 0.42 * gauss(r - 0.56, 0.1) * smooth(-0.6, 0.4, ca), z = fr ? (rim * 0.75 + conc + anti) * 0.012 * hs : -0.02 * hs * (v - 0.62) / 0.38;
      p.copy(c).addScaledVector(up, ca * h * rr).addScaledVector(back, sa * ww * rr).addScaledVector(nrm, z);
    }, nu, nv, { kind: KIND.skin, layer: LAYER.skin, rough: 0.6, w: [B.head, 1], c: (u, v) => { const r = v / 0.62; return mixc(T.base, T.blush, v < 0.62 ? 0.25 + 0.55 * gauss(r - 0.2, 0.35) : 0.25); }, shade: (u, v) => (v < 0.62 ? 1 - 0.3 * gauss(v / 0.62 - 0.15, 0.32) : 1) }, { wrap: true, out: (u, v, p, o) => o.copy(nrm).multiplyScalar(v < 0.62 ? 1 : -1) });
  }
}

function brows(g, D, lod, T) {
  const { hs, brow: b, face } = D, t = D.look.face.brows, F = D.f, c = mixc(D.look.hair.color, lum(D.look.hair.color) > 0.6 ? '#7a6248' : '#000000', lum(D.look.hair.color) > 0.6 ? 0.45 : 0.18);
  const boss = D.look.outfits?.spring?.top?.startsWith('mayor') ? 1 : 0; // strong straight brows of the governor
  const hgt = (1 + 0.28 * boss) * ({ thin: 0.0085, thick: 0.0185, arched: 0.011, flat: 0.0135 }[t] || 0.012) * hs * (F ? 0.82 : 1.05), arch = { thin: 0.012, thick: 0.01, arched: 0.02, flat: 0.003 }[t] * hs || 0.01 * hs, len = (F ? 0.073 : 0.08) * hs * (D.age === 'child' ? 0.85 : 1);
  for (const sg of [1, -1]) g.grid((u, v, p) => {
    const x = u - 0.45, y = arch * (1 - Math.pow((u - 0.62) / 0.62, 2)) - 0.006 * hs * u, k = hgt * (0.55 + 0.6 * Math.sin(Math.PI * Math.pow(u, 0.7))) * smooth(1.05, 0.72, u) * smooth(-0.12, 0.1, u);
    const a = v * TAU; face(sg * (b.x + x * len), b.y - 0.007 * hs * boss + y * (1 - 0.35 * boss) - arch * 0.5 + Math.cos(a) * k * 0.5, 0.0022 * hs + Math.sin(a) * hgt * 0.42 * Math.min(1, k / hgt + 0.1), p);
  }, seg(10, lod, 4), lod ? 4 : 6, { c, kind: KIND.hair, layer: LAYER.strands, us: 0.5, vs: 0.4, rough: 0.8, w: [B[sg > 0 ? 'browL' : 'browR'], 1] }, { out: (u, v, p, o) => { face(p.x, p.y, 0.001 * hs, o); o.subVectors(p, o); if (o.lengthSq() < 1e-9) o.set(0, 0, 1); } });
}

/** hidden under the skin at rest; the cheek bones push them out in a smile or a blush */
function cheeks(g, D, T) {
  const { hs, face, cheek: c } = D, r = 0.05 * hs, bl = mixc(T.base, T.blush, 0.95);
  for (const sg of [1, -1]) g.grid((u, v, p) => { const a = u * TAU, q = v * r; face(sg * (c.x + Math.cos(a) * q * 0.95), c.y + Math.sin(a) * q * 0.72, (-0.0052 + 0.0085 * Math.pow(1 - v * v, 1.4)) * hs - 0.0035 * hs, p); }, 14, 5, { c: (u, v, p) => mixc(bl, D.skinAt(p), smooth(0.2, 0.95, v)), kind: KIND.skin, layer: LAYER.skin, rough: 0.62, w: [B[sg > 0 ? 'cheekL' : 'cheekR'], 1] }, { wrap: true, out: new V(0, 0, 1), nfn: (u, v, p, n) => { face(p.x, p.y, 1, o1); o1.x -= p.x; o1.y -= p.y; o1.z -= D.faceZ(p.x, p.y); n.lerp(o1.normalize(), 0.35 + 0.65 * v).normalize(); } });
}
const o1 = new V();

function wrinkles(g, D, T, k) {
  const { hs, cY, face } = D, c = mixc(T.base, T.line, 0.35 + 0.4 * k), z = new V(0, 0, 1);
  const line = (pts, w) => { const P = pts.map(([x, y]) => face(x * hs, cY + y * hs, 0.0012 * hs, new V())); g.sweep(P, z, (u, t) => { const a = u * TAU, r = w * hs * Math.sin(Math.PI * sat(t * 0.92 + 0.04)); return [Math.cos(a) * r, Math.sin(a) * 0.0012 * hs]; }, 4, 8, { c, kind: KIND.skin, rough: 0.7, w: (u, v, p) => D.jawW(p) }); };
  for (const s of [1, -1]) {
    line([[0.052 * s, -0.112], [0.066 * s, -0.135], [0.07 * s, -0.162]], 0.0022 * (0.6 + k));
    line([[0.066 * s, -0.122], [0.095 * s, -0.127], [0.122 * s, -0.117]], 0.0019 * (0.4 + k));
    if (k > 0.35) { line([[0.158 * s, -0.045], [0.17 * s, -0.036], [0.18 * s, -0.024]], 0.0018); line([[0.158 * s, -0.056], [0.172 * s, -0.056], [0.183 * s, -0.052]], 0.0018); }
  }
  line([[-0.075, 0.112], [-0.03, 0.119], [0.03, 0.117], [0.08, 0.111]], 0.002 * (0.5 + k)); if (k > 0.45) line([[-0.06, 0.135], [0, 0.141], [0.062, 0.135]], 0.0019);
}

function beard(g, D, lod, c) {
  const { hs, cY, face, mouth: m, S } = D, type = D.look.face.beard, st = { c, c2: mulc(c, 1.25), kind: KIND.hair, layer: LAYER.strands, rough: 0.82, us: 5, vs: 1, w: (u, v, p) => D.jawW(p) };
  const th = { full: 0.034, short: 0.012, goatee: 0.022 }[type] * hs, mustache = ['full', 'mustache', 'goatee', 'short'].includes(type);
  if (type === 'full' || type === 'short') {
    const nu = seg(44, lod, 12), nv = seg(13, lod, 5);
    g.grid((u, v, p) => {
      const a = (u * 2 - 1) * 1.72, x = Math.abs(a), top = type === 'short' ? (x < 0.4 ? lerp(-0.8, -0.63, smooth(0.12, 0.4, x)) : lerp(-0.63, -0.36, smooth(0.4, 1.45, x)) + 0.5 * smooth(1.36, 1.6, x)) : x < 0.42 ? lerp(-0.74, -0.5, smooth(0.1, 0.42, x)) : lerp(-0.5, -0.04, smooth(0.42, 1.5, x)) + 0.34 * smooth(1.35, 1.62, x);
      const bot = lerp(-1.32, -0.75, smooth(0.5, 1.6, x)), el = lerp(top, bot, v), e = Math.min(1, v * 5) * Math.min(1, (1 - v) * 3.5) * smooth(1.72, 1.55, x);
      const tuft = 1 + 0.16 * Math.sin(a * 17 + Math.sin(v * 5) * 0.8) * smooth(0.15, 0.6, v);
      S(a, el, (v < 0.01 || v > 0.99 ? -0.004 : 0.004) * hs + th * Math.sqrt(sat(e)) * (0.65 + 0.6 * gauss(x, 0.7) * v) * tuft, p); if (type === 'full') p.y -= 0.026 * hs * gauss(x, 0.55) * smooth(0.25, 0.8, v);
    }, nu, nv, { ...st, c: type === 'short' ? (u, v) => mixc(D.look.skin, c, 0.45 + 0.55 * smooth(0, 0.3, v)) : c, shade: (u, v) => 0.86 + 0.16 * smooth(0.6, 0.1, v) }, { out: (u, v, p, o) => o.set(p.x, p.y - cY, p.z) });
  }
  if (type === 'goatee') g.grid((u, v, p) => { const a = u * 2 - 1, y = m.y - lerp(0.016, 0.1, v) * hs, k = lerp(0.03, 0.042, Math.sin(v * 2.6)) * hs * (1 - 0.55 * smooth(0.55, 1, v)); const e = sat((1 - Math.abs(a)) * 3) * sat(v * 6) * sat((1 - v) * 4); face(a * k, y, -0.001 + th * Math.sqrt(e) * (1 + 0.1 * Math.sin(a * 11)), p); p.y -= 0.012 * hs * smooth(0.5, 1, v); }, seg(14, lod, 6), seg(9, lod, 4), { ...st, us: 1.6 }, { out: new V(0, -0.2, 1) });
  if (mustache) for (const s of [1, -1]) { // full moustache: follows the upper lip past its corners, thins out, runs into the beard
    const solo = type === 'mustache', big = solo || type === 'full' ? 1.22 : 1, W = Math.max(m.w, 0.044 * hs), y = m.y;
    const K = [[0.0, 0.0175, 0.0105], [0.3, 0.0192, 0.0146], [0.68, 0.0155, 0.0128], [1.02, type === 'short' ? 0.0085 : 0.0045, 0.0088], ...(type === 'short' ? [[1.24, 0.0045, 0.0062], [1.44, 0.0055, 0.0014]] : solo ? [[1.3, -0.0125, 0.0052], [1.5, -0.014, 0.0012]] : [[1.22, -0.017, 0.0068], [1.27, -0.04, 0.0062]])];
    const P = K.map(([x, d]) => face(s * x * W, y + d * hs, 0.0028 * hs, new V())), hr = (t) => { const q = t * (K.length - 1), n = Math.min(K.length - 2, Math.floor(q)); return lerp(K[n][2], K[n + 1][2], smooth(0, 1, q - n)) * hs * (0.55 + 0.45 * big); };
    g.sweep(P, P.map((p) => new V(p.x * 0.7, 0, p.z).normalize()), (u, t) => { const a = u * TAU, r = hr(t); return [Math.cos(a) * r * (1 + 0.07 * Math.sin(t * 38 + a * 2)), Math.sin(a) * r * 0.62]; }, seg(12, lod, 5), seg(17, lod, 5), { ...st, c: (u, t) => mixc(c, mulc(c, 1.7), 0.5 * sat(Math.sin(u * TAU)) * (0.6 + 0.4 * Math.sin(t * 60))), us: 1.4, vs: 1.2, w: (u, t) => { const e = smooth(0.15, 0.75, t); return [B.lipU, 0.5 * (1 - e), s > 0 ? B.mouthL : B.mouthR, 0.5 * e, B.head, 0.5]; } }, { capA: true, capB: true });
  }
}
