/** Hung toys, presents, star: small real geometry merged into one mesh. aM = (roughness, metalness, emissive, pattern id/10). */
import * as THREE from 'three';
import { G, weatherize, clamp } from '../lib/shared.js';
import { HU } from './foliage.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z), _c = new THREE.Color();
/** Collects geometries with per-part material data and merges them. */
export class Kit {
  constructor() { this.parts = []; this.stack = [new THREE.Matrix4()]; this.glow = [0, 0, 0]; this.snow = 0.5; }
  get m() { return this.stack[this.stack.length - 1]; }
  push(m) { this.stack.push(this.m.clone().multiply(m)); return this; }
  pop() { this.stack.pop(); return this; }
  add(geo, color, { at, rot, sc, r = 0.6, m = 0, e = 0, p = 0, grad = 1 } = {}) {
    const M = new THREE.Matrix4().compose(at ? V(...at) : V(0, 0, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(...(rot || [0, 0, 0]))), sc ? (typeof sc === 'number' ? V(sc, sc, sc) : V(...sc)) : V(1, 1, 1));
    if (!geo.index) { const n = geo.attributes.position.count, ix = new Uint32Array(n); for (let i = 0; i < n; i++) ix[i] = i; geo.setIndex(new THREE.BufferAttribute(ix, 1)); }
    this.parts.push({ geo, M: this.m.clone().multiply(M), c: Array.isArray(color) ? color : new THREE.Color(color), r, m, e, p, g: this.glow, grad, s: this.snow }); return this;
  }
  build() { const it = this.steps(); for (;;) { const r = it.next(); if (r.done) return r.value; } }
  * steps() {
    let nv = 0, ni = 0; for (const p of this.parts) { nv += p.geo.attributes.position.count; ni += p.geo.index.count; }
    const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), U = new Float32Array(nv * 2), C = new Float32Array(nv * 3), M = new Uint8Array(nv * 4), L = new Uint8Array(nv * 4), X = new Uint32Array(ni), v = V(0, 0, 0), nm = new THREE.Matrix3(); let o = 0, q = 0;
    let step = 0; for (const p of this.parts) {
      if ((step += p.geo.attributes.position.count) > 1500) { step = 0; yield; }
      const a = p.geo.attributes, n = a.position.count; nm.getNormalMatrix(p.M); const flip = p.M.determinant() < 0; p.geo.computeBoundingBox(); const y0 = p.geo.boundingBox.min.y, dy = Math.max(1e-4, p.geo.boundingBox.max.y - y0);
      for (let i = 0; i < n; i++) {
        const k = p.grad + (1 - p.grad) * ((a.position.getY(i) - y0) / dy); v.fromBufferAttribute(a.position, i).applyMatrix4(p.M).toArray(P, (o + i) * 3); v.fromBufferAttribute(a.normal, i).applyMatrix3(nm).normalize().toArray(N, (o + i) * 3);
        if (a.uv) { U[(o + i) * 2] = a.uv.getX(i); U[(o + i) * 2 + 1] = a.uv.getY(i); } const c = p.c; C[(o + i) * 3] = c.r * k; C[(o + i) * 3 + 1] = c.g * k; C[(o + i) * 3 + 2] = c.b * k;
        M.set([p.r * 255, p.m * 255, p.e * 255, p.p * 25], (o + i) * 4); L.set([clamp(p.g[0], 0, 1) * 255, clamp(p.g[1], 0, 1) * 255, clamp(p.g[2], 0, 1) * 255, p.s * 255], (o + i) * 4);
      }
      const ix = p.geo.index.array; for (let i = 0; i < ix.length; i += 3) { X[q++] = ix[i] + o; X[q++] = ix[i + (flip ? 2 : 1)] + o; X[q++] = ix[i + (flip ? 1 : 2)] + o; } o += n;
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.BufferAttribute(U, 2)); g.setAttribute('color', new THREE.BufferAttribute(C, 3)); g.setAttribute('aM', new THREE.BufferAttribute(M, 4, true)); g.setAttribute('aL', new THREE.BufferAttribute(L, 4, true)); g.setIndex(new THREE.BufferAttribute(X, 1)); g.computeBoundingSphere(); g.computeBoundingBox();
    for (const p of new Set(this.parts.map((e) => e.geo))) p.dispose(); this.parts = []; return g;
  }
}

/** One lit material for all merged holiday geometry. Patterns: 1 candy spiral, 2 dots, 3 stripes, 4 checks, 5 stars, 6 snowflakes. */
export function toyMaterial(snow = 0.55) {
  return weatherize(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide }), { snow, wet: 0.5, extraKey: 'holiday-toys', extra: (sh) => {
    Object.assign(sh.uniforms, HU);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aM, aL; varying vec4 vM, vL2; varying vec2 vPu;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvM = aM; vL2 = aL; vPu = uv;');
    sh.fragmentShader = sh.fragmentShader.replace('float wzUp = normalize(vWzNormal).y;', 'float wzUp = mix(-1.0, normalize(vWzNormal).y, vL2.a);').replace('#include <common>', `#include <common>
      varying vec4 vM, vL2; varying vec2 vPu; uniform float uOn; uniform vec4 uPulse;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      { float pt = vM.w * 10.2; vec2 p = vPu; float k = 0.0; vec3 alt = vec3(0.93, 0.90, 0.84);
        if (pt > 0.5 && pt < 1.5) { k = smoothstep(0.44, 0.52, abs(fract(p.x * 5.0 + p.y) - 0.5) * 2.0 * 0.5 + 0.22); }
        else if (pt < 0.5) k = 0.0;
        else if (pt < 2.5) { vec2 q = p * 6.0; q.x += 0.5 * mod(floor(q.y), 2.0); k = smoothstep(0.26, 0.2, length(fract(q) - 0.5)); }
        else if (pt < 3.5) { k = smoothstep(0.46, 0.54, abs(fract((p.x + p.y) * 4.0) - 0.5) * 2.0); }
        else if (pt < 4.5) { vec2 q = step(0.5, fract(p * 4.0)); k = 0.45 * q.x + 0.45 * q.y; alt = diffuseColor.rgb * 0.45; }
        else if (pt < 5.5) { vec2 q = fract(p * 4.0) - 0.5; float a = atan(q.y, q.x), r = length(q); k = smoothstep(0.02, 0.0, r - 0.17 - 0.1 * cos(a * 5.0)); alt = vec3(0.95, 0.75, 0.32); }
        else if (pt < 6.5) { vec2 q = fract(p * 3.0) - 0.5; float a = atan(q.y, q.x), r = length(q); k = step(r, 0.36) * smoothstep(0.75, 0.9, abs(cos(a * 3.0))) ; k = max(k, step(r, 0.24) * step(0.18, r) * smoothstep(0.2, 0.6, abs(cos(a * 3.0)))); }
        diffuseColor.rgb = mix(diffuseColor.rgb, alt, k); }`)
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vM.y;').replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(vM.x, 0.9, clamp(wzS, 0.0, 1.0));')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * (vL2.rgb * uOn * 0.75 + vM.z * (0.12 + 3.2 * uOn));');
  } });
}

// ---- geometry vocabulary
const tube = (pts, r, seg = 12, rad = 5, closed = false) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => V(...p)), closed), seg, r, rad, closed);
const ribbon = (pts, w, tw = 0) => { // strip along pts, width along z, slightly cupped
  const c = new THREE.CatmullRomCurve3(pts.map((p) => V(...p))), n = pts.length * 2, pos = [], ix = []; for (let i = 0; i <= n; i++) { const p = c.getPoint(i / n), k = w * (0.55 + 0.45 * Math.sin(Math.PI * Math.min(1, i / n * 1.25))), a = tw * i / n; pos.push(p.x - Math.sin(a) * k / 2, p.y, p.z - Math.cos(a) * k / 2, p.x + Math.sin(a) * k / 2, p.y, p.z + Math.cos(a) * k / 2); if (i) { const o = i * 2; ix.push(o - 2, o - 1, o, o - 1, o + 1, o); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(ix); g.computeVertexNormals(); return g;
};
export function starGeo(R, r, d, n = 5) { // faceted star, both sides
  const p = [], tri = (a, b, c) => p.push(...a, ...b, ...c); const v = (i) => { const a = Math.PI / 2 + i * Math.PI / n, q = i % 2 ? r : R; return [Math.cos(a) * q, Math.sin(a) * q, 0]; };
  for (let i = 0; i < n * 2; i++) { tri([0, 0, d], v(i), v(i + 1)); tri([0, 0, -d], v(i + 1), v(i)); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.computeVertexNormals(); return g;
}
const extr = (pts, d) => { const s = new THREE.Shape(pts.map((p) => new THREE.Vector2(...p))); return new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: true, bevelThickness: d * 0.35, bevelSize: d * 0.35, bevelSegments: 1, curveSegments: 4 }).translate(0, 0, -d / 2); };
const curveShape = (fn, d, seg = 5) => { const s = new THREE.Shape(); fn(s); return new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: true, bevelThickness: d * 0.3, bevelSize: d * 0.3, bevelSegments: 1, curveSegments: seg - 2 }).translate(0, 0, -d / 2); };

export function bow(k, s, color, o = {}) {
  const q = { r: 0.38, m: 0.1, ...o };
  for (const d of [-1, 1]) {
    k.add(ribbon([[0, 0, 0.01], [d * 0.35 * s, 0.24 * s, 0.05 * s], [d * 0.72 * s, 0.2 * s, 0], [d * 0.7 * s, -0.08 * s, 0], [d * 0.3 * s, -0.06 * s, 0.03 * s], [0, 0, 0.02]], 0.34 * s), color, q);
    k.add(ribbon([[0, 0, 0.03 * s], [d * 0.18 * s, -0.3 * s, 0.09 * s], [d * 0.24 * s, -0.62 * s, 0.03 * s], [d * 0.42 * s, -0.95 * s, 0.08 * s]], 0.26 * s, d * 0.7), color, q);
  }
  k.add(new THREE.IcosahedronGeometry(0.14 * s, 0), color, { ...q, sc: [1, 0.85, 1.15], at: [0, 0, 0.04 * s] }); return k;
}
const WOOD = '#c08a4e', RED = '#b3121f', CREAM = '#f3e6cc', GOLD = '#e0a840', ICING = '#fff6ea';
/** All toys hang from the origin downwards. */
export const TOYS = {
  cane(k) { k.add(tube([[-0.1, -0.1, 0], [-0.095, -0.035, 0], [-0.045, 0, 0], [0.01, -0.02, 0], [0.03, -0.085, 0], [0.03, -0.22, 0], [0.03, -0.38, 0]], 0.021, 16, 6), '#c4101c', { r: 0.18, p: 1 }); bow(k.push(new THREE.Matrix4().makeTranslation(0.03, -0.13, 0.02)), 0.13, '#157a35'); k.pop(); },
  bell(k) { const pr = [[0.001, 0], [0.035, -0.005], [0.055, -0.035], [0.062, -0.09], [0.078, -0.14], [0.108, -0.172], [0.105, -0.182], [0.07, -0.15]]; k.add(new THREE.LatheGeometry(pr.map((p) => new THREE.Vector2(...p)), 10), GOLD, { r: 0.2, m: 1 }); k.add(new THREE.IcosahedronGeometry(0.026, 0), GOLD, { r: 0.25, m: 1, at: [0, -0.185, 0] }); k.add(new THREE.TorusGeometry(0.018, 0.005, 3, 6), GOLD, { r: 0.3, m: 1, at: [0, 0.012, 0] }); bow(k.push(new THREE.Matrix4().makeTranslation(0, 0.01, 0.035)), 0.16, RED); k.pop(); },
  bow(k, R) { bow(k, R.range(0.26, 0.34), R.pick([RED, RED, GOLD])); },
  man(k) {
    const o = { r: 0.8 }, B = '#9a5a26', d = 0.035; k.push(new THREE.Matrix4().makeTranslation(0, -0.07, 0));
    k.add(new THREE.CylinderGeometry(0.068, 0.068, d, 14).rotateX(Math.PI / 2), B, o); k.add(extr([[-0.05, -0.05], [-0.15, -0.055], [-0.165, -0.085], [-0.15, -0.115], [-0.065, -0.115], [-0.06, -0.18], [-0.105, -0.27], [-0.085, -0.305], [-0.05, -0.3], [0, -0.215], [0.05, -0.3], [0.085, -0.305], [0.105, -0.27], [0.06, -0.18], [0.065, -0.115], [0.15, -0.115], [0.165, -0.085], [0.15, -0.055], [0.05, -0.05]], d * 0.8), B, o);
    for (const z of [-1, 1]) { const f = d * 0.62 * z, ic = { r: 0.7, sc: [1, 1, 0.45] }, dot = (x, y, r, c = ICING) => k.add(new THREE.IcosahedronGeometry(r * 1.1, 0), c, { ...ic, at: [x, y, f] }); dot(-0.024, 0.014, 0.009, '#2a1408'); dot(0.024, 0.014, 0.009, '#2a1408'); dot(0, -0.085, 0.012, '#c4101c'); dot(0, -0.13, 0.012, '#157a35'); k.add(tube([[-0.03, -0.016, f], [0, -0.032, f * 1.1], [0.03, -0.016, f]], 0.0045, 4, 3), ICING, { r: 0.7 }); for (const x of [-1, 1]) { k.add(tube([[x * 0.13, -0.06, f], [x * 0.138, -0.085, f * 1.1], [x * 0.13, -0.112, f]], 0.005, 2, 3), ICING, { r: 0.7 }); k.add(tube([[x * 0.052, -0.275, f], [x * 0.075, -0.265, f * 1.1], [x * 0.098, -0.262, f]], 0.005, 2, 3), ICING, { r: 0.7 }); } } k.pop();
  },
  heart(k) { const f = (q) => (s) => { s.moveTo(0, -0.24 * q - 0.03 * (1 - q)); s.bezierCurveTo(-0.05, -0.19, -0.14, -0.13 * q, -0.12, -0.05); s.bezierCurveTo(-0.1, 0.01, -0.02, 0.01, 0, -0.045); s.bezierCurveTo(0.02, 0.01, 0.1, 0.01, 0.12, -0.05); s.bezierCurveTo(0.14, -0.13 * q, 0.05, -0.19, 0, -0.24); }; k.add(curveShape(f(1), 0.032), '#9a5a26', { r: 0.8 }); k.add(curveShape(f(1), 0.05, 4), RED, { r: 0.35, sc: [0.72, 0.72, 0.8], at: [0, -0.03, 0] }); },
  star(k, R) { k.add(starGeo(0.15, 0.066, 0.04), R.pick([GOLD, '#d9dde4', RED, GOLD]), { r: 0.26, m: 0.85, at: [0, -0.15, 0] }); },
  flake(k) { const o = { r: 0.3, m: 0.35 }; for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3, M = new THREE.Matrix4().makeRotationZ(a).setPosition(0, -0.15, 0); k.push(M); k.add(new THREE.BoxGeometry(0.014, 0.145, 0.012), '#eef6ff', { ...o, at: [0, 0.072, 0] }); for (const s of [-1, 1]) for (const [y, l] of [[0.07, 0.05], [0.108, 0.034]]) k.add(new THREE.BoxGeometry(0.011, l, 0.011), '#eef6ff', { ...o, at: [s * l * 0.36, y + l * 0.35, 0], rot: [0, 0, -s * 0.85] }); k.pop(); } },
  icicle(k, R) { const l = R.range(0.22, 0.4), pr = [[0.017, 0], [0.02, -0.06 * l], [0.013, -0.3 * l], [0.012, -0.45 * l], [0.007, -0.75 * l], [0.0005, -l]]; k.add(new THREE.LatheGeometry(pr.map((p) => new THREE.Vector2(...p)), 6), '#dcefff', { r: 0.06, m: 0.15 }); },
  soldier(k) {
    const cy = (a, b, h, y, c, o = {}, s = 8) => k.add(new THREE.CylinderGeometry(a, b, h, s), c, { r: 0.35, at: [0, y, 0], ...o });
    cy(0.032, 0.036, 0.075, -0.045, '#16161c'); cy(0.0365, 0.0365, 0.012, -0.08, GOLD, { m: 0.9, r: 0.25 }); cy(0.03, 0.03, 0.05, -0.11, '#eab98c'); cy(0.046, 0.04, 0.1, -0.185, RED); cy(0.0465, 0.0465, 0.014, -0.225, GOLD, { m: 0.9, r: 0.25 });
    for (const x of [-1, 1]) { k.add(new THREE.CylinderGeometry(0.019, 0.017, 0.105, 7), '#1c3a8a', { at: [x * 0.022, -0.285, 0], r: 0.35 }); k.add(new THREE.BoxGeometry(0.034, 0.02, 0.055), '#16161c', { at: [x * 0.022, -0.345, 0.008], r: 0.3 }); k.add(new THREE.CylinderGeometry(0.013, 0.013, 0.095, 6), RED, { at: [x * 0.058, -0.185, 0], rot: [0, 0, x * 0.12], r: 0.35 }); k.add(new THREE.IcosahedronGeometry(0.018, 0), GOLD, { at: [x * 0.052, -0.14, 0], r: 0.3, m: 0.8, sc: [1, 0.6, 1] }); k.add(new THREE.IcosahedronGeometry(0.0055, 0), '#101010', { at: [x * 0.011, -0.103, 0.029] }); }
    k.add(new THREE.BoxGeometry(0.03, 0.013, 0.01), '#fff', { at: [0, -0.128, 0.029] });
  },
  drum(k) { k.add(new THREE.CylinderGeometry(0.075, 0.075, 0.09, 12, 1, true), RED, { r: 0.3, at: [0, -0.09, 0] }); for (const y of [-0.045, -0.135]) k.add(new THREE.TorusGeometry(0.076, 0.009, 3, 12).rotateX(Math.PI / 2), GOLD, { r: 0.25, m: 0.95, at: [0, y, 0] }); k.add(new THREE.CylinderGeometry(0.07, 0.07, 0.004, 14), CREAM, { at: [0, -0.043, 0] }); for (let i = 0; i < 12; i++) { const a = (i + 0.5) / 12 * 6.283, s = i % 2 ? 1 : -1; k.add(new THREE.CylinderGeometry(0.0035, 0.0035, 0.094, 3), CREAM, { at: [Math.cos(a) * 0.078, -0.09, Math.sin(a) * 0.078], rot: [0, -a, 0] , sc: [1, 1, 1] }); void s; } },
  house(k) { k.add(new THREE.BoxGeometry(0.13, 0.1, 0.1), WOOD, { r: 0.7, at: [0, -0.16, 0] }); k.add(extr([[-0.085, 0], [0, 0.075], [0.085, 0], [0.075, -0.004], [0, 0.058], [-0.075, -0.004]], 0.115), RED, { r: 0.5, at: [0, -0.108, 0] }); k.add(extr([[-0.09, 0.006], [0, 0.09], [0.09, 0.006], [0.07, 0.01], [0, 0.072], [-0.07, 0.01]], 0.122), '#f4f8ff', { r: 0.8, at: [0, -0.106, 0] }); k.add(extr([[-0.062, 0], [0, 0.053], [0.062, 0]], 0.09), WOOD, { at: [0, -0.11, 0] }); for (const z of [-1, 1]) { k.add(new THREE.BoxGeometry(0.032, 0.036, 0.004), '#ffc860', { e: 0.55, at: [-0.035, -0.155, z * 0.052] }); k.add(new THREE.BoxGeometry(0.03, 0.058, 0.004), '#157a35', { at: [0.028, -0.18, z * 0.052] }); } k.add(new THREE.BoxGeometry(0.022, 0.05, 0.022), '#8a3b2a', { at: [0.045, -0.05, 0] }); },
  cone(k) { for (let l = 0; l < 6; l++) { const y = -0.02 - l * 0.028, r = 0.045 * Math.sin(0.55 + l * 0.42) + 0.008; k.add(new THREE.ConeGeometry(r + 0.012, 0.045, 8, 1), l % 2 ? '#7a4a26' : '#8d5a30', { r: 0.75, at: [0, y, 0], rot: [0, l * 0.4, 0] }); } k.add(new THREE.ConeGeometry(0.03, 0.02, 7), '#f4f8ff', { at: [0, 0, 0], r: 0.9 }); },
  bird(k) { k.add(new THREE.SphereGeometry(0.055, 8, 6), '#c8202a', { r: 0.4, sc: [0.9, 0.95, 1.2], at: [0, -0.07, 0] }); k.add(new THREE.SphereGeometry(0.056, 8, 5, 0, 6.29, 0, 1.45), '#3b4552', { r: 0.5, sc: [0.93, 0.95, 1.22], at: [0, -0.066, -0.008], rot: [-0.25, 0, 0] }); k.add(new THREE.SphereGeometry(0.036, 7, 5), '#23262c', { r: 0.4, at: [0, -0.02, 0.052] }); k.add(new THREE.ConeGeometry(0.01, 0.026, 5).rotateX(Math.PI / 2), '#2a2a2a', { at: [0, -0.022, 0.095] }); k.add(new THREE.BoxGeometry(0.035, 0.008, 0.08), '#23262c', { at: [0, -0.06, -0.09], rot: [0.35, 0, 0] }); for (const x of [-1, 1]) k.add(new THREE.SphereGeometry(0.006, 5, 4), '#ffffff', { r: 0.1, at: [x * 0.03, -0.012, 0.072] }); },
};

const PAPER = ['#b3121f', '#146b34', '#1f4f9c', '#e8dcc2', '#d9a02e', '#7b2a86', '#c43a5e', '#2d8c8c', '#f0ece4'];
/** Wrapped box standing on y = 0. */
export function present(k, R, s) {
  const w = s * R.range(0.75, 1.25), d = s * R.range(0.75, 1.15), h = s * R.range(0.55, 1.15), ci = R.int(0, PAPER.length - 1), c = PAPER[ci], rb = ci === 0 || ci === 6 ? R.pick(['#e0a840', '#f3ead8']) : ci === 4 ? '#a50f1c' : R.pick(['#c4101c', '#e0a840']), p = R.int(0, 6), o = { r: 0.32, m: 0.05 }; const t = 0.012;
  const box = (x, y, z, W, H, D, col, q) => { const g = new THREE.BoxGeometry(W, H, D); const u = g.attributes.uv, n = g.attributes.normal; for (let i = 0; i < u.count; i++) { const ax = Math.abs(n.getX(i)) > 0.5 ? [D, H] : Math.abs(n.getY(i)) > 0.5 ? [W, D] : [W, H]; u.setXY(i, u.getX(i) * ax[0] / 0.55, u.getY(i) * ax[1] / 0.55); } k.add(g, col, { ...o, ...q, at: [x, y, z] }); };
  box(0, h / 2, 0, w, h, d, c, { p: p === 1 ? 2 : p, grad: 0.72 }); const lid = R() < 0.55; if (lid) box(0, h - 0.035 * s, 0, w * 1.05, 0.13 * s + 0.02, d * 1.05, c, { p: p === 1 ? 2 : p }); const W = lid ? 1.05 : 1, top = lid ? h + 0.032 * s + 0.01 : h, bw = 0.12 * s + 0.02;
  box(0, top / 2, 0, w * W + t, top + t, bw, rb, { m: 0.25, r: 0.25 }); box(0, top / 2, 0, bw, top + t, d * W + t, rb, { m: 0.25, r: 0.25 });
  k.push(new THREE.Matrix4().makeRotationY(R() * 3).setPosition(0, top + t, 0)); for (let i = 0; i < 2; i++) { k.push(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0, i * 1.5 + 0.3, 0))); for (const e of [-1, 1]) k.add(ribbon([[0, 0, 0], [e * 0.16 * s, 0.2 * s, 0], [e * 0.38 * s, 0.19 * s, 0], [e * 0.34 * s, 0.02 * s, 0], [e * 0.12 * s, 0.03 * s, 0], [0, 0.02 * s, 0]], 0.17 * s), rb, { r: 0.3, m: 0.2 }); k.pop(); } k.add(new THREE.SphereGeometry(0.06 * s, 6, 5), rb, { r: 0.3, m: 0.2, at: [0, 0.04 * s, 0] }); k.pop();
  return h;
}
