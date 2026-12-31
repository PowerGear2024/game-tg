/** Hats, glasses, scarves, bags. Hats sit on the skull ellipsoid; hair.js presses the hair under them. */
import * as THREE from 'three';
import { TAU, KIND, lerp, sat, smooth, gauss, rgb, mixc, mulc, lum, curve } from './meshkit.js';
import { LAYER } from './material.js';
import { B } from './rig.js';
import { seg, torsoW } from './body.js';

const V = THREE.Vector3, PI = Math.PI;

export function buildHat(g, D, lod, o) {
  if (o.hat === 'none') return;
  const { rx, ry, rz, cY, cZ, hs } = D, c = rgb(o.hatColor), H = [B.head, 1], N = seg(36, lod, 12);
  const eR = (y) => Math.pow(sat(1 - Math.pow(Math.abs(y), 2.35)), 1 / 2.35);
  /** point on the hat: azimuth, normalised height, radius factor, tilt */
  let tilt = -0.1, yb = 0.2;
  const P = (a, y, k, p) => { const x = Math.sin(a) * rx * k, z = Math.cos(a) * rz * k * 1.02; return p.set(x, cY + y * ry - tilt * -1 * z * 1.0, cZ + z); };
  const outA = (u, v, p, q) => q.set(p.x, (p.y - cY) * 0.8, p.z - cZ);
  const st = (x) => ({ c, layer: LAYER.fabric, us: 10, vs: 5, rough: 0.88, w: H, ...x });
  /** dome from the band to the top; prof exponent e, bulge b */
  const crown = (top, k, e, s, o2 = {}) => { const r0 = eR(yb) * k; return g.grid((u, v, p) => { const a = u * TAU, t = v, y = lerp(yb, top, Math.sin((t * PI) / 2)), r = r0 * Math.pow(sat(1 - Math.pow((y - yb) / (top - yb), e)), 1 / e) * (1 + (o2.b || 0) * Math.sin(t * PI)); P(a, y, r * (o2.shape ? o2.shape(a, t) : 1), p); if (o2.post) o2.post(p, a, t); }, N, seg(12, lod, 5), s, { wrap: true, out: outA }); };
  const band = (y0, y1, k, th, s) => g.grid((u, v, p) => { const a = u * TAU, y = lerp(y0, y1, v); P(a, y, eR(yb) * k + (th * Math.sin(PI * (0.08 + 0.84 * v))) / rx, p); }, N, lod ? 2 : 5, s, { wrap: true, out: outA });
  const brim = (r1, droop, s, shape = () => 1, curl = 0, snap = 0) => { const r0 = eR(yb) * 1.06; for (const side of [1, -1]) g.grid((u, v, p) => { const a = u * TAU, w = r1 * shape(a), k = r0 + (w * v) / rx; P(a, yb, k, p); p.y += (-droop * v * v + (curl * Math.pow(Math.abs(Math.sin(a)), 2) - snap * Math.cos(a)) * v * v) * hs + side * 0.0045 * hs * (1 - 0.7 * v * v); }, N, seg(7, lod, 3), { ...s, shade: side < 0 ? 0.78 : 1 }, { wrap: true, out: new V(0, side, 0) }); g.grid((u, v, p) => { const a = u * TAU, b = v * TAU, w = r1 * shape(a), k = r0 + w / rx; P(a, yb, k + (Math.cos(b) * 0.0045 * hs) / rx, p); p.y += (-droop + (curl * Math.pow(Math.abs(Math.sin(a)), 2) - snap * Math.cos(a))) * hs + Math.sin(b) * 0.0045 * hs; }, N, lod ? 3 : 5, { ...s, c: s.edge || s.c }, { wrap: true, out: (u, v, p, q) => q.set(p.x * Math.cos(v * TAU), Math.sin(v * TAU) * 0.2, p.z * Math.cos(v * TAU)) }); };
  const visor = (len, spread, droop, s, th = 0.009) => { const r0 = eR(yb) * 1.05; for (const side of [1, -1]) g.grid((u, v, p) => { const a = (u * 2 - 1) * spread, e = Math.sqrt(sat(1 - Math.pow(Math.abs(u * 2 - 1), 2.6))); P(a, yb, r0, p); const z0 = p.z, x = u * 2 - 1; p.z += len * hs * v * e; p.x *= 1 + 0.03 * v; p.y += (-droop * v * v - 0.055 * x * x * (0.4 + v) + 0.014) * hs + side * th * 0.5 * hs * (1 - 0.8 * Math.pow(v, 4)); }, seg(20, lod, 8), seg(7, lod, 3), { ...s, shade: side < 0 ? 0.75 : 1 }, { out: new V(0, side, 0.05) }); };

  if (o.hat === 'cap') {
    const light = mixc(c, '#ffffff', lum(c) > 0.7 ? 0 : 0.78); yb = 0.25;
    crown(1.2, 1.1, 2.5, st({ c: (u) => { const a = Math.abs(u < 0.5 ? u : u - 1) * 360; return a < 52 ? light : c; }, us: 12 }));
    if (lod < 2) for (let i = 0; i < 6; i++) { const a0 = (i / 6) * TAU + PI / 6, pts = []; for (let j = 0; j <= 8; j++) { const y = lerp(yb, 1.2, Math.sin((j / 8) * PI / 2)), r = eR(yb) * 1.1 * Math.pow(sat(1 - Math.pow((y - yb) / (1.2 - yb), 2.5)), 0.4); pts.push(P(a0, y, r * 1.004, new V())); } g.sweep(pts, pts.map((p) => new V(p.x, p.y - cY, p.z - cZ).normalize()), (u) => [Math.cos(u * TAU) * 0.0028 * hs, Math.sin(u * TAU) * 0.0014 * hs], 4, 10, st({ c: mulc(c, 0.8) })); }
    visor(0.25, 1.12, 0.02, st({ c: mulc(c, 0.96), us: 4 })); band(yb - 0.02, yb + 0.07, 1.1, 0.004 * hs, st({ c: mulc(c, 0.85) }));
    g.ellipsoid(P(0, 1.21, 0, new V()), [0.014 * hs, 0.008 * hs, 0.014 * hs], 9, 5, st({ c: mulc(c, 0.85) }));
    if (lod === 0) g.grid((u, v, p) => { const a = (u - 0.5) * 0.5, y = lerp(0.46, 0.86, v); P(a, y, eR(yb) * 1.12 * Math.pow(sat(1 - Math.pow((y - yb) / (1.2 - yb), 2.5)), 0.4) * 1.004, p); }, 6, 6, st({ c: light, c2: c, layer: LAYER.logo, us: 1, vs: -1, v0: 1 }), { out: new V(0, 0.2, 1) });
  } else if (o.hat === 'beanie') {
    yb = 0.18; const w2 = lum(c) > 0.75 ? mulc(c, 0.7) : '#f5f1ea';
    crown(1.27, 1.115, 2.2, st({ c: (u, v) => (v > 0.32 && v < 0.51 ? w2 : c), layer: LAYER.knit, kind: KIND.knit, us: 11, vs: 6 }), { b: 0.02 });
    band(yb - 0.05, yb + 0.27, 1.115, 0.021 * hs, st({ c: mulc(c, 0.9), layer: LAYER.rib, us: 12, vs: 1, kind: KIND.knit }));
    g.ellipsoid(P(0, 1.38, 0.0, new V()), 0.052 * hs, seg(16, lod, 7), seg(11, lod, 5), st({ c: w2, layer: LAYER.fluff, us: 3, vs: 2 }), { dis: (d) => 1 + 0.06 * Math.sin(d.x * 17) * Math.sin(d.y * 15) * Math.cos(d.z * 16) });
  } else if (o.hat === 'straw') {
    yb = 0.31; tilt = -0.07; const s = st({ c: '#e3bd74', layer: LAYER.straw, us: 14, vs: 5, rough: 0.9 });
    crown(1.1, 1.11, 4.2, s); brim(0.145, 0.03, { ...s, vs: 3 }, (a) => 1 + 0.05 * Math.sin(a * 3)); band(yb + 0.01, yb + 0.2, 1.11, 0.006 * hs, st({ c: lum(c) > 0.85 ? '#7a3b2e' : mulc(c, 0.9), us: 8 }));
  } else if (o.hat === 'fedora') {
    yb = 0.31; tilt = -0.09; const s = st({ rough: 0.95, layer: LAYER.fluff, us: 9, vs: 4 });
    crown(1.34, 1.1, 6, s, { shape: (a, t) => 1 - 0.13 * smooth(0.1, 0.95, t), post: (p, a, t) => { // teardrop crease and two pinches at the front
      const f = smooth(0.35, 0.95, t), X = p.x / hs, Z = (p.z - cZ) / hs, fr = smooth(-0.04, 0.15, Z); p.y -= hs * (0.075 * f * gauss(X, 0.042) * (1 - 0.35 * smooth(0.02, -0.2, Z)) + 0.03 * f * smooth(0.02, -0.18, Z)); p.y += 0.014 * hs * f * fr; p.x *= 1 - 0.42 * smooth(0.25, 0.9, t) * fr; } });
    brim(0.135, 0.02, s, (a) => 1 + 0.12 * Math.cos(a) * Math.cos(a), 0.05, 0.03); band(yb + 0.01, yb + 0.22, 1.1, 0.005 * hs, st(o.mHat ? { c: '#0b0c10', layer: LAYER.plain, kind: KIND.leather, rough: 0.2 } : { c: mulc(c, 0.5) })); if (o.mHat) band(yb + 0.205, yb + 0.225, 1.108, 0.003 * hs, st({ c: '#d6ab5e', layer: LAYER.plain, kind: KIND.metal, rough: 0.25 }));
  } else if (o.hat === 'beret') {
    yb = 0.34; tilt = -0.1; const s = st({ layer: LAYER.fluff, us: 9, vs: 4, rough: 0.96 });
    g.grid((u, v, p) => { const a = u * TAU, r0 = eR(yb) * 1.1, r = v < 0.4 ? lerp(r0, r0 * 1.2, Math.sin((v / 0.4) * PI / 2)) : r0 * 1.2 * Math.pow(sat(1 - Math.pow((v - 0.4) / 0.6, 2.2)), 0.55), y = yb + 0.46 * smooth(0, 0.35, v) + 0.46 * smooth(0.3, 0.9, v); P(a, y, r, p); p.x += 0.05 * hs * smooth(0.1, 0.6, v) * (rx / 0.236); p.y -= 0.42 * Math.max(0, p.x) * smooth(0.1, 0.45, v) * smooth(1.05, 0.6, v); }, N, seg(13, lod, 6), s, { wrap: true, out: outA });
    band(yb - 0.04, yb + 0.09, 1.1, 0.007 * hs, st({ c: mulc(c, 0.8) })); g.tube([P(0, 1.2, 0, new V()).add(new V(0.03 * hs, 0, 0)), P(0, 1.36, 0, new V()).add(new V(0.045 * hs, 0, 0))], 0.007 * hs, 6, 2, s, { capB: true });
  } else if (o.hat === 'chef') {
    yb = 0.26; tilt = -0.05; const w = lum(c) > 0.7 ? c : rgb('#fbfaf6'), s = st({ c: w, us: 6, vs: 3 });
    g.grid((u, v, p) => { const a = u * TAU, r0 = eR(yb) * 1.09, pf = 1 + 0.05 * Math.sin(a * 12) * smooth(0.3, 0.6, v), r = v < 0.35 ? r0 : v < 0.6 ? lerp(r0, r0 * 1.26, smooth(0.35, 0.6, v)) : r0 * 1.26 * Math.pow(sat(1 - Math.pow((v - 0.6) / 0.4, 2.4)), 0.6), y = yb + (v < 0.35 ? (v / 0.35) * 0.52 : 0.52 + 0.75 * Math.sin(((v - 0.35) / 0.65) * PI / 2)); P(a, y, r * pf, p); p.x += 0.02 * hs * smooth(0.5, 1, v); }, N + 12, seg(16, lod, 7), { ...s, shade: (u, v) => 1 - 0.12 * gauss(v - 0.37, 0.05) - 0.06 * (0.5 - 0.5 * Math.sin(u * TAU * 12)) * smooth(0.35, 0.6, v) }, { wrap: true, out: outA }); band(yb - 0.02, yb + 0.5, 1.095, 0.003 * hs, s);
  } else if (o.hat === 'police') {
    yb = 0.33; tilt = -0.14; const nv = lum(c) > 0.5 ? rgb('#2b3a5c') : c;
    g.grid((u, v, p) => { const a = u * TAU, r0 = eR(yb) * 1.1, fr = Math.cos(a), y = yb + 0.24 * smooth(0, 0.3, v) + (0.36 + 0.14 * fr * smooth(1, 0.6, v)) * smooth(0.2, 0.6, v) + 0.18 * smooth(0.55, 0.9, v), r = v < 0.55 ? lerp(r0, r0 * 1.24, smooth(0.25, 0.55, v)) : r0 * 1.24 * Math.pow(sat(1 - Math.pow((v - 0.55) / 0.45, 3)), 0.5); P(a, y, r, p); }, N, seg(14, lod, 6), st({ c: nv }), { wrap: true, out: outA });
    band(yb - 0.02, yb + 0.24, 1.1, 0.004 * hs, st({ c: '#1b1e26' })); band(yb + 0.0, yb + 0.05, 1.125, 0.003 * hs, st({ c: '#d9b45c', kind: KIND.metal, rough: 0.35 })); visor(0.1, 0.95, 0.02, st({ c: '#15171d', layer: LAYER.plain, kind: KIND.leather, rough: 0.16 }));
    const q = P(0, yb + 0.36, eR(yb) * 1.18, new V()); g.grid((u, v, p) => { const t = u * TAU, r = v * 0.03 * hs * (1 + 0.2 * Math.cos(t * 6)); p.set(q.x + Math.sin(t) * r, q.y + Math.cos(t) * r * 1.15, q.z + 0.008 * hs * (1 - v * v)); }, 18, 3, st({ c: (u, v) => (v < 0.4 ? rgb('#c9413a') : rgb('#f0cf62')), kind: KIND.metal, rough: 0.3 }), { wrap: true, out: new V(0, 0, 1) });
  } else if (o.hat === 'helmet') {
    yb = 0.27; tilt = -0.08; const y = lum(c) < 0.25 ? rgb('#f2b632') : c, s = st({ c: y, layer: LAYER.plain, kind: KIND.leather, rough: 0.28 });
    crown(1.22, 1.13, 2.3, s); brim(0.026, 0.012, s, (a) => 1 + 1.4 * Math.pow(sat(Math.cos(a)), 2));
    for (const x of [-0.055, 0, 0.055]) { const pts = []; for (let i = 0; i <= 10; i++) { const e = lerp(0.35, PI - 0.35, i / 10), yy = yb + (1.24 - yb) * Math.sin(e); pts.push(new V(x * hs, cY + yy * ry * (1 - Math.abs(x) * 0.3) + tilt * Math.cos(e) * rz, cZ + Math.cos(e) * rz * 1.12)); } g.sweep(pts, pts.map((p) => new V(0, p.y - cY, p.z - cZ).normalize()), (u) => [Math.cos(u * TAU) * 0.011 * hs, Math.sin(u * TAU) * 0.009 * hs], 6, seg(14, lod, 6), s); }
  } else if (o.hat === 'headscarf') {
    const s = st({ c2: lum(c) > 0.6 ? '#b8503e' : '#f4e9d2', layer: LAYER.print, us: 5, vs: 4 }), edge = (az) => { const a = Math.abs(az); return a < 1.1 ? lerp(0.72, 0.5, smooth(0, 1.1, a)) : a < 2 ? lerp(0.5, -0.62, smooth(1.0, 1.8, a)) : -0.62; };
    g.grid((u, v, p) => { const az = (u * 2 - 1) * PI, el = lerp(PI / 2, edge(az), v); D.S(az, el, (0.06 + 0.006 * Math.sin(az * 5 + v * 4) * v - 0.05 * smooth(0.8, 1, v)) * hs, p); }, N + 6, seg(14, lod, 6), s, { wrap: true, out: outA });
    if (lod < 2) { const k = new V(0, D.chinY - 0.012 * hs, cZ + rz * 0.72); for (const q of [1, -1]) { g.sweep([D.S(q * 1.45, 0.05, 0.046 * hs, new V()), D.S(q * 1.2, -0.75, 0.024 * hs, new V()), k], [new V(q, 0, 0.4), new V(q * 0.7, -0.3, 0.8), new V(0, -0.3, 1)], (u, t) => [Math.cos(u * TAU) * lerp(0.05, 0.014, t) * hs, Math.sin(u * TAU) * 0.007 * hs], 8, 10, s); g.sweep([k, k.clone().add(new V(q * 0.035 * hs, -0.03 * hs, 0.014 * hs)), k.clone().add(new V(q * 0.06 * hs, -0.075 * hs, 0.01 * hs))], new V(0, 0.2, 1), (u, t) => [Math.cos(u * TAU) * (0.01 + 0.022 * t) * hs, Math.sin(u * TAU) * 0.005 * hs], 8, 5, s, { capB: true }); } g.ellipsoid(k, 0.017 * hs, 8, 6, s); }
  } else if (o.hat === 'earflap') {
    yb = 0.16; tilt = -0.04; const fur = mixc(c, '#efe0c4', 0.72), fs = st({ c: fur, layer: LAYER.fluff, us: 14, vs: 3, rough: 0.98 });
    crown(1.22, 1.11, 2.8, st({ layer: LAYER.leather, us: 5, vs: 3 }));
    g.grid((u, v, p) => { const a = (u * 2 - 1) * 0.92, y = lerp(yb, 0.82, v), k = eR(yb) * 1.12 * (1 - 0.1 * v * v); P(a, y, k + (0.026 * Math.sqrt(sat(Math.min(v * 5, (1 - v) * 5, (1 - Math.abs(u * 2 - 1)) * 8))) * hs * (1 + 0.1 * Math.sin(a * 21) * Math.sin(v * 9))) / rx, p); }, seg(18, lod, 7), seg(8, lod, 4), fs, { out: new V(0, 0.1, 1) });
    for (const q of [1, -1]) g.grid((u, v, p) => { const az = q * lerp(1.02, 2.3, u), w = 1 - 0.3 * smooth(0.5, 1, v) * Math.abs(u * 2 - 1); D.S(az * lerp(1, w, 0.4) , lerp(0.24, -0.66 + 0.18 * Math.abs(u * 2 - 1), v), (0.038 + 0.024 * Math.sqrt(sat(Math.min(v * 6, (1 - v) * 6, u * 8, (1 - u) * 8))) * (1 + 0.1 * Math.sin(u * 17) * Math.sin(v * 13))) * hs, p); }, seg(12, lod, 5), seg(10, lod, 4), fs, { out: new V(q, 0, 0) });
    g.grid((u, v, p) => { const a = PI + (u * 2 - 1) * 1.3; P(a, lerp(yb - 0.32, yb + 0.12, v), eR(yb) * 1.1 + (0.024 * Math.sqrt(sat(Math.min(v * 5, (1 - v) * 5)))) * hs / rx, p); }, seg(16, lod, 6), seg(6, lod, 3), fs, { out: new V(0, 0, -1) });
  }
}

export function buildGlasses(g, D, lod, o) {
  if (o.glasses === 'none') return;
  const { hs, eye: e } = D, sun = o.glasses === 'sun', sq = o.glasses === 'square', w = [B.head, 1], mg = o.mGl, c = mg ? '#d6ab5e' : sun ? '#16171b' : sq ? '#2c2a2e' : '#8a5a2c', fr = { c, kind: (sun || sq) && !mg ? KIND.leather : KIND.metal, rough: 0.25, w };
  const zf = D.eyeC.z + e.R * 1.17, r = (mg ? 0.072 : sun ? 0.069 : 0.062) * hs, ys = mg ? 0.74 : sun ? 0.8 : sq ? 0.78 : 1, n = sq ? 0.42 : sun ? 0.62 : 1, wrap = 0.3, cy = e.y + 0.002 * hs;
  const pt = (s, a, k, p) => { const ca = Math.cos(a), sa = Math.sin(a), x = Math.sign(ca) * Math.pow(Math.abs(ca), n) * r * k, y = Math.sign(sa) * Math.pow(Math.abs(sa), n) * r * ys * k * (sun ? 1 + 0.08 * ca * s : 1); return p.set(s * e.x + x, cy + y, zf - Math.max(0, s * x + 0.02 * hs) * wrap); };
  for (const s of [1, -1]) {
    const N = seg(24, lod, 10), th = (mg ? 0.0034 : sun ? 0.0068 : 0.0052) * hs;
    g.grid((u, v, p) => { const a = u * TAU, b = v * TAU; pt(s, a, 1 + (Math.cos(b) * th) / r, p); p.z += Math.sin(b) * th * 1.1; }, N, lod ? 4 : 7, fr, { wrap: true, out: (u, v, p, q) => { const a = u * TAU, b = v * TAU; q.set(Math.cos(a) * Math.cos(b), Math.sin(a) * Math.cos(b), Math.sin(b)); } });
    if (sun) g.grid((u, v, p) => { pt(s, u * TAU, v, p); p.z += 0.006 * hs * (1 - v * v); }, N, 3, { c: (u, v) => (mg ? mixc('#7a604c', '#07080c', smooth(-0.75, 0.45, v * Math.sin(u * TAU))) : mixc('#0c0e13', '#33415a', sat(0.5 + 0.7 * v * Math.sin(u * TAU)))), kind: KIND.eye, rough: 0.08, w }, { wrap: true, out: new V(0, 0, 1) });
    const a = pt(s, s > 0 ? 0.25 : PI - 0.25, 1, new V()), ear = D.S(s * 1.5, -0.02, 0.012 * hs, new V()), mid = D.S(s * 1.12, 0.0, 0.014 * hs, new V()), end = D.S(s * 1.78, -0.12, 0.014 * hs, new V());
    g.tube([a, mid, ear, end], (mg ? 0.003 : 0.0046) * hs, 5, seg(12, lod, 5), fr);
  }
  const b0 = pt(1, PI - 0.3, 1, new V()), b1 = pt(-1, 0.3, 1, new V()); g.tube([b0, new V(0, cy + 0.02 * hs, zf + 0.007 * hs), b1], (mg ? 0.0032 : sun ? 0.006 : 0.0045) * hs, 6, 7, fr);
}

export function buildScarf(g, D, lod, o) {
  if (!o.scarf || o.scarf === 'none' || o.top === 'mayor_coat') return; // that coat has its own silk scarf
  const k = D.kg, c = rgb(o.scarf), st = { c, c2: mixc(c, lum(c) > 0.6 ? '#7a3a30' : '#ffffff', 0.7), layer: LAYER.knit, kind: KIND.knit, us: 2, vs: 16, rough: 0.95, w: torsoW(D) }, y0 = D.torsoY(0.965), pts = [];
  const r = (0.033) * k; for (let i = 0; i <= 26; i++) { const a = (i / 26) * TAU * 1.35 + 0.5, p = new V(); D.torso(a, 0.95, 0.026 * k + 0.006 * k * Math.sin(a * 2), p); p.y = y0 + (0.012 + 0.016 * Math.sin(a * 1.0 + 2) + (i > 19 ? 0.017 : 0)) * k; p.multiply(new V(1.12, 1, 1.12)); pts.push(p); }
  g.sweep(pts, new V(0, 1, 0), (u, t) => { const a = u * TAU, w = 1 + 0.08 * Math.sin(t * 40) * Math.sin(a * 2); return [Math.cos(a) * r * 0.72 * w, Math.sin(a) * r * 1.05 * w]; }, seg(10, lod, 6), seg(44, lod, 14), { ...st, vs: 18 }, { capA: true, capB: true });
  for (const [a, len, dz] of [[0.42, 0.36, 0.012], [0.22, 0.27, 0.024]]) { // hanging ends with stripes and fringe
    const P = [0, 0.33, 0.66, 1].map((t) => { const f = lerp(0.95, 0.95 - len, t), p = new V(); D.torso(a + t * 0.12, f, (D.shell ? D.shell(0, 0.6) : 0.02) + dz * k + 0.006 * k, p); return p; });
    g.sweep(P, P.map((p) => new V(p.x * 0.6, 0, 1).normalize()), (u, t) => { const b = u * TAU, cs = Math.cos(b); return [Math.sign(cs) * Math.pow(Math.abs(cs), 0.6) * 0.031 * k * lerp(0.75, 1, smooth(0, 0.4, t)), Math.sin(b) * 0.0085 * k]; }, seg(10, lod, 6), seg(10, lod, 4), { ...st, vs: 5, c: (u, t) => (t > 0.66 && t < 0.74) || (t > 0.8 && t < 0.88) ? st.c2 : c }, { capB: true });
    if (lod === 0) for (let i = 0; i < 6; i++) { const q = P[3].clone().add(new V((i / 5 - 0.5) * 0.054 * k, 0.003, 0)); g.tube([q, q.clone().add(new V(0, -0.022 * k, 0.002))], 0.0036 * k, 5, 1, { ...st, c: mulc(c, 0.92), us: 1, vs: 1 }, { capB: true }); }
  }
}

export function buildBag(g, D, lod, o) {
  if (o.bag === 'none') return;
  const k = D.kg, c = rgb(o.bagColor), tw = torsoW(D), off = (a, f) => (D.shell ? D.shell(a, f) : 0.02 * k), st = { c, layer: LAYER.leather, us: 3, vs: 3, rough: 0.7, w: tw };
  const strap = (pts0, w, th, s) => { let la = null; const kn = pts0.map(([a, f, d]) => { if (la !== null) { while (a - la > PI) a -= TAU; while (a - la < -PI) a += TAU; } la = a; return new V(a, f, d ?? 0.012); }), cv = curve(kn), pts = []; for (let i = 0; i <= 26; i++) { const q = cv(i / 26, new V()); pts.push([q.x, q.y, q.z + 0.003]); } const P = pts.map(([a, f, d]) => D.torso(a, f, off(a, Math.min(0.9, f)) + (d ?? 0.012) * k, new V())), cc = new V(0, D.torsoY(0.55), 0); g.sweep(P, P.map((p) => { const n = p.clone().sub(cc); n.y *= p.y > D.torsoY(0.88) ? 1.6 : 0.15; return n.normalize(); }), (u) => { const x = Math.cos(u * TAU); return [Math.sign(x) * Math.sqrt(Math.abs(x)) * w * k, Math.sin(u * TAU) * th * k]; }, 8, seg(38, lod, 10), s); };
  if (o.bag === 'backpack') {
    const z = -(D.torso(PI, 0.55, off(PI, 0.55), new V()).z) , cx = new V(0, D.torsoY(0.52), 0), W = 0.112 * k, H = 0.135 * D.s * (D.age === 'child' ? 1.18 : 1), T = 0.068 * k;
    const bw = () => [B.chest, 0.75, B.spine, 0.25];
    const blob = (y, w, h, t, z0, s) => g.grid((u, v, p) => { const a = u * TAU, e = (v - 0.5) * PI, ce = Math.pow(Math.max(0, Math.cos(e)), 0.45), se = Math.sign(Math.sin(e)) * Math.pow(Math.abs(Math.sin(e)), 0.6), ca = Math.cos(a), sa = Math.sin(a); p.set(Math.sign(sa) * Math.pow(Math.abs(sa), 0.55) * w * ce, cx.y + y + se * h, -z - z0 + Math.sign(ca) * Math.pow(Math.abs(ca), 0.55) * t * ce); }, seg(22, lod, 8), seg(12, lod, 5), { ...s, w: bw() }, { wrap: true });
    blob(0, W, H, T, T * 0.86, st); blob(-0.4 * H, W * 0.78, H * 0.45, 0.028 * k, T * 1.86, { ...st, c: mulc(c, 0.9) }); blob(H * 0.62, W * 1.03, H * 0.42, T * 1.04, T * 0.9, { ...st, c: mixc(c, '#ffffff', 0.12) });
    if (lod < 2) { for (const s of [1, -1]) g.box(new V(s * W * 0.42, cx.y + H * 0.22, -z - T * 1.93), [0.012 * k, 0.05 * k, 0.008 * k], { c: '#d9b45c', kind: KIND.metal, rough: 0.4, w: bw() }); g.tube([new V(-0.025 * k, cx.y + H, -z - T * 0.6), new V(0, cx.y + H * 1.24, -z - T * 0.6), new V(0.025 * k, cx.y + H, -z - T * 0.6)], 0.006 * k, 6, 6, { ...st, c: mulc(c, 0.7), w: bw() }); }
    for (const s of [1, -1]) strap([[s * 2.6, 0.82], [s * 2.1, 0.93], [s * 1.35, 0.93], [s * 0.86, 0.84], [s * 0.9, 0.66], [s * 1.25, 0.48], [s * 2.2, 0.36]], 0.0145, 0.005, { ...st, c: mulc(c, 0.8) });
  } else {
    const msg = o.bag === 'messenger', s = -1, a = s * (PI / 2 + 0.15), f = msg ? 0.0 : -0.06, p0 = D.torso(a, Math.max(0.02, f), off(a, 0.05) + (msg ? 0.034 : 0.036) * k, new V()); p0.y = D.torsoY(f);
    const w = (msg ? 0.085 : 0.066) * k, h = (msg ? 0.062 : 0.058) * k, t = (msg ? 0.03 : 0.028) * k, bw = [B.hips, 0.8, B.spine, 0.2], q = new THREE.Quaternion().setFromAxisAngle(new V(0, 1, 0), 0.12);
    const bx = (dy, w1, h1, t1, st1) => g.grid((u, v, p) => { const b = u * TAU, e = (v - 0.5) * PI, ce = Math.pow(Math.max(0, Math.cos(e)), 0.4), ca = Math.cos(b), sa = Math.sin(b); p.set(Math.sign(sa) * Math.pow(Math.abs(sa), 0.55) * t1 * ce, dy + Math.sign(Math.sin(e)) * Math.pow(Math.abs(Math.sin(e)), 0.5) * h1, Math.sign(ca) * Math.pow(Math.abs(ca), 0.5) * w1 * ce).applyQuaternion(q).add(p0); }, seg(20, lod, 8), seg(10, lod, 5), { ...st, ...st1, w: bw }, { wrap: true });
    bx(0, w, h, t, {}); bx(h * 0.36, w * 1.04, h * 0.7, t * 1.16, { c: mulc(c, 0.86) }); if (lod < 2) g.box(p0.clone().add(new V(-t * 1.2, -h * 0.28, 0)), [0.006 * k, 0.02 * k, 0.016 * k], { c: '#d9b45c', kind: KIND.metal, rough: 0.35, w: bw });
    strap([[s * 1.75, 0.08, 0.012], [s * 1.35, 0.3], [s * 0.7, 0.52], [-s * 0.15, 0.72], [-s * 0.85, 0.88], [-s * 1.57, 0.95], [-s * 2.4, 0.87], [PI, 0.68], [s * 2.5, 0.42], [s * 1.95, 0.1, 0.012]], msg ? 0.0125 : 0.0065, 0.004, { ...st, c: mulc(c, 0.75) });
  }
}
