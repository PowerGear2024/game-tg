/** Instanced small creatures: part-posed in the vertex shader (wings, head, legs, tail) + decal quads. */
import * as THREE from 'three';
import { weatherize, G } from '../lib/shared.js';
import { Shape, polygonize } from './sdf.js';

const C = new THREE.Color();
export const PART = { body: 0, wing: 1, head: 2, legA: 3, legB: 4, tail: 5 };

export class PartMesh {
  constructor() { this.p = []; this.n = []; this.c = []; this.a = []; this.t = []; this.i = []; }
  /** col: hex or fn(p, tag)→hex ; tint 0..1 or fn */
  sdf(shape, cell, part, piv, col, tint = 0, opt) { const m = polygonize(shape, cell, opt); this.push(m.pos, m.nor, m.idx, part, piv, col, tint); return this; }
  geo(g, part, piv, col, tint = 0) { const q = g.index ? g.toNonIndexed() : g; const n = q.attributes.position.count; this.push(q.attributes.position.array, q.attributes.normal.array, Array.from({ length: n }, (_, i) => i), part, piv, col, tint); return this; }
  push(pos, nor, idx, part, piv, col, tint) {
    const b = this.p.length / 3, q = [0, 0, 0];
    for (let i = 0; i < pos.length; i += 3) { q[0] = pos[i]; q[1] = pos[i + 1]; q[2] = pos[i + 2]; this.p.push(...q); this.n.push(nor[i], nor[i + 1], nor[i + 2]); C.set(typeof col === 'function' ? col(q, nor[i + 1]) : col); this.c.push(C.r, C.g, C.b); this.a.push(piv[0], piv[1], piv[2], part); this.t.push(typeof tint === 'function' ? tint(q) : tint); }
    for (const i of idx) this.i.push(b + i);
  }
  /** flat wing pair: outline(u 0..1) → [front z, back z], spans from the pivot */
  wings(piv, span, outline, col, tint = 0, nu = 6, nz = 2, lift = 0) {
    for (const s of [1, -1]) {
      const pos = [], nor = [], idx = [];
      for (let i = 0; i <= nu; i++) for (let j = 0; j <= nz; j++) { const u = i / nu, [f, b] = outline(u), v = j / nz; pos.push(piv[0] * s + s * u * span, piv[1] + lift * Math.sin(v * Math.PI) * (1 - u * 0.6), piv[2] + f + (b - f) * v); nor.push(0, 1, 0); }
      for (let i = 0; i < nu; i++) for (let j = 0; j < nz; j++) { const a = i * (nz + 1) + j, d = a + nz + 1; if (s < 0) idx.push(a, a + 1, d, d, a + 1, d + 1); else idx.push(a, d, a + 1, d, d + 1, a + 1); }
      this.push(pos, nor, idx, PART.wing, [piv[0] * s, piv[1], piv[2]], (p) => typeof col === 'function' ? col((Math.abs(p[0]) - piv[0]) / span, p) : col, typeof tint === 'function' ? (p) => tint((Math.abs(p[0]) - piv[0]) / span) : tint);
    }
    return this;
  }
  eyes(x, y, z, r, part, piv, col = '#120c0c', white = true) { for (const s of [1, -1]) { this.geo(new THREE.SphereGeometry(r, r > 0.012 ? 8 : 6, r > 0.012 ? 6 : 4).translate(x * s, y, z), part, piv, col); if (white) this.geo(new THREE.OctahedronGeometry(r * 0.36).translate(x * s + r * (s > 0 ? 0.55 : -0.35), y + r * 0.45, z + r * 0.62), part, piv, '#ffffff'); } return this; }
  build() {
    const g = new THREE.BufferGeometry(), F = (a, n) => new THREE.Float32BufferAttribute(a, n);
    g.setAttribute('position', F(this.p, 3)); g.setAttribute('normal', F(this.n, 3)); g.setAttribute('color', F(this.c, 3)); g.setAttribute('aPart', F(this.a, 4)); g.setAttribute('aTint', F(this.t, 1)); g.setIndex(this.i); return g;
  }
}

// iA: wing angle, head pitch, head yaw, leg swing ; iB: oscillation amplitude, rate, phase, wing fold ; iC: tint
const DECL = `attribute vec4 aPart; attribute float aTint; attribute vec4 iA; attribute vec4 iB; attribute vec3 iC;
void crRot(inout vec2 v, float a){ float c=cos(a), s=sin(a); v=vec2(c*v.x-s*v.y, s*v.x+c*v.y); }
void crPose(inout vec3 p, inout vec3 n, float tm){
  int id = int(aPart.w+0.5); if (id==0) return; vec3 q = p-aPart.xyz; float osc = iB.x*sin(tm*iB.y+iB.z);
  if (id==1) { float s = sign(aPart.x), d = abs(q.x);
    vec3 f = vec3(s*(0.010+0.10*d-0.75*d*d), q.z*0.62-d*0.22, 0.012-d*0.80+q.z*0.12);
    float tip = iB.x*sin(tm*iB.y+iB.z-0.9), a = iA.x+osc, b = (iA.x*0.5+tip*0.75)*smoothstep(0.0,1.0,d*CRK);
    vec3 w = q; w.x = s*(cos(a)*d*0.55+cos(a+b)*d*0.45); w.y = q.y + sin(a)*d*0.55+sin(a+b)*d*0.45;
    vec3 wn = normalize(vec3(-s*sin(a+b), cos(a+b), 0.0));
    q = mix(w, f, iB.w); n = normalize(mix(wn, vec3(s,0.45,0.1), iB.w)); }
  else if (id==2) { crRot(q.yz, iA.y); crRot(n.yz, iA.y); crRot(q.zx, iA.z); crRot(n.zx, iA.z); }
  else if (id<5) { float a = (id==3?1.0:-1.0)*iA.w; a = mix(1.35, a, iB.w); crRot(q.yz, a); crRot(n.yz, a); }
  else { crRot(q.zx, osc); crRot(n.zx, osc); }
  p = aPart.xyz+q; }`;

function partMaterial(k, rough) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: rough, side: THREE.DoubleSide }), decl = DECL.replace('CRK', k.toFixed(2));
  weatherize(m, { snow: 0, wet: 0.3, extraKey: 'herd' + k, extra(sh) {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + decl)
      .replace('#include <color_vertex>', '#include <color_vertex>\n vColor.rgb *= mix(vec3(1.0), iC, aTint);')
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normal; vec3 crP = position; crPose(crP, objectNormal, gTime);')
      .replace('#include <begin_vertex>', 'vec3 transformed = crP;');
  } });
  const d = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  d.onBeforeCompile = (sh) => { sh.uniforms.gTime = G.time; sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float gTime;\n' + decl).replace('#include <begin_vertex>', 'vec3 transformed = position; vec3 crN = vec3(0.0,1.0,0.0); crPose(transformed, crN, gTime);'); };
  d.customProgramCacheKey = () => 'herdD' + k;
  return [m, d];
}

export class Herd {
  constructor(geo, cap, { wing = 4, shadow = false, rough = 0.85 } = {}) {
    const [m, d] = partMaterial(wing, rough), im = this.mesh = new THREE.InstancedMesh(geo, m, cap); im.customDepthMaterial = d; im.castShadow = shadow; im.receiveShadow = true; im.frustumCulled = false; im.visible = false;
    this.cap = cap; this.n = 0; this.M = im.instanceMatrix.array; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const at = (name, k) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * k), k); a.setUsage(THREE.DynamicDrawUsage); geo.setAttribute(name, a); return a; };
    this.a = at('iA', 4); this.b = at('iB', 4); this.c = at('iC', 3); this.cc = new THREE.Color();
  }
  begin() { this.n = 0; }
  /** R = Ry(yaw)·Rx(pitch, nose down)·Rz(roll) */
  put(x, y, z, yaw, pitch, roll, s, wing, headP, headY, leg, amp, rate, ph, fold, tint, sy = s) {
    const i = this.n; if (i >= this.cap || s < 0.004) return; this.n++;
    const cy = Math.cos(yaw), sn = Math.sin(yaw), cx = Math.cos(pitch), sx = Math.sin(pitch), cz = Math.cos(roll), sz = Math.sin(roll), M = this.M, o = i * 16;
    M[o] = (cy * cz + sn * sx * sz) * s; M[o + 1] = cx * sz * s; M[o + 2] = (-sn * cz + cy * sx * sz) * s; M[o + 3] = 0;
    M[o + 4] = (-cy * sz + sn * sx * cz) * sy; M[o + 5] = cx * cz * sy; M[o + 6] = (sn * sz + cy * sx * cz) * sy; M[o + 7] = 0;
    M[o + 8] = sn * cx * s; M[o + 9] = -sx * s; M[o + 10] = cy * cx * s; M[o + 11] = 0; M[o + 12] = x; M[o + 13] = y; M[o + 14] = z; M[o + 15] = 1;
    const A = this.a.array, B = this.b.array, c = this.c.array, k = i * 4; A[k] = wing; A[k + 1] = headP; A[k + 2] = headY; A[k + 3] = leg; B[k] = amp; B[k + 1] = rate; B[k + 2] = ph; B[k + 3] = fold; c[i * 3] = tint.r; c[i * 3 + 1] = tint.g; c[i * 3 + 2] = tint.b;
  }
  end() { const im = this.mesh; im.visible = this.n > 0; im.count = this.n; if (this.n) { im.instanceMatrix.needsUpdate = this.a.needsUpdate = this.b.needsUpdate = this.c.needsUpdate = true; } }
  dispose() { this.mesh.geometry.dispose(); this.mesh.material.dispose(); this.mesh.customDepthMaterial.dispose(); this.mesh.dispose(); }
}

/** Soft quads on ground/water: 0 contact shadow, 1 ripple ring, 2 V-wake, 3 fish silhouette */
export class Decals {
  constructor(cap) {
    const g = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2); this.d = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); this.d.setUsage(THREE.DynamicDrawUsage); g.setAttribute('iD', this.d);
    const m = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 });
    m.onBeforeCompile = (sh) => {
      sh.uniforms.gTime = G.time; sh.uniforms.gNight = G.night;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 iD; varying vec4 vD; varying vec2 vP;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vD=iD; vP=position.xz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vD; varying vec2 vP; uniform float gTime; uniform float gNight;').replace('#include <color_fragment>', `
        float k=vD.x, a=0.0, r=length(vP); vec3 col=vec3(0.0);
        vec3 foam=vec3(0.82,0.93,1.0)*(1.0-0.72*gNight);
        if (k<0.5) { a = smoothstep(1.0,0.15,r)*0.42; col=vec3(0.05,0.05,0.07); }
        else if (k<1.5) { float p=vD.z; a = (smoothstep(0.10,0.0,abs(r-p))+0.6*smoothstep(0.08,0.0,abs(r-p*0.6)))*(1.0-p)*step(r,1.0); col=foam; }
        else if (k<2.5) { float z=(vP.y+1.0)*0.5, w=abs(vP.x)-(0.12+0.62*(1.0-z)); a = smoothstep(0.13,0.0,abs(w))*smoothstep(0.0,0.75,z)*smoothstep(1.02,0.85,z)*(0.65+0.35*sin((1.0-z)*22.0+gTime*5.0)); a+=0.35*smoothstep(0.5,0.0,abs(vP.x)/(0.2+0.6*(1.0-z)))*smoothstep(0.35,0.8,z)*smoothstep(1.0,0.8,z)*(0.5+0.5*sin((1.0-z)*30.0+gTime*6.0)); col=foam; }
        else { float z=vP.y, x=vP.x+sin(z*2.6-vD.z)*0.16*(0.55-z*0.45); float body=1.0-length(vec2(x/0.34,(z-0.25)/0.68)); float tl=1.0-smoothstep(0.0,0.14,abs(x)-0.30*clamp((-0.35-z)*1.7,0.0,1.0)); tl*=step(z,-0.3)*step(-0.93,z); a=max(smoothstep(0.0,0.35,body),tl*0.8)*0.5; col=vec3(0.02,0.07,0.10); }
        diffuseColor = vec4(col, a*vD.y); if (diffuseColor.a<0.004) discard;`);
    };
    const im = this.mesh = new THREE.InstancedMesh(g, m, cap); im.frustumCulled = false; im.renderOrder = 3; im.visible = false; this.M = im.instanceMatrix.array; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.cap = cap; this.n = 0;
  }
  begin() { this.n = 0; }
  put(kind, x, y, z, yaw, w, l, alpha, p = 0) {
    const i = this.n; if (i >= this.cap || alpha < 0.01) return; this.n++; const c = Math.cos(yaw), s = Math.sin(yaw), M = this.M, o = i * 16;
    M[o] = c * w; M[o + 1] = 0; M[o + 2] = -s * w; M[o + 3] = 0; M[o + 4] = 0; M[o + 5] = 1; M[o + 6] = 0; M[o + 7] = 0; M[o + 8] = s * l; M[o + 9] = 0; M[o + 10] = c * l; M[o + 11] = 0; M[o + 12] = x; M[o + 13] = y; M[o + 14] = z; M[o + 15] = 1;
    const d = this.d.array; d[i * 4] = kind; d[i * 4 + 1] = alpha; d[i * 4 + 2] = p; d[i * 4 + 3] = 0;
  }
  end() { const im = this.mesh; im.visible = this.n > 0; im.count = this.n; if (this.n) { im.instanceMatrix.needsUpdate = true; this.d.needsUpdate = true; } }
  dispose() { this.mesh.geometry.dispose(); this.mesh.material.dispose(); this.mesh.dispose(); }
}

// ---------------------------------------------------------------- models (metres, facing +z, feet at y=0)
const cone = (r, h, seg = 7) => new THREE.ConeGeometry(r, h, seg).rotateX(Math.PI / 2).translate(0, 0, h / 2);
const leg = (r0, r1, h, seg = 6) => new THREE.CylinderGeometry(r0, r1, h, seg, 1, true).translate(0, -h / 2, 0);
function birdLegs(m, x, y, z, r, col) { for (const s of [1, -1]) { const p = [x * s, y, z], id = s > 0 ? PART.legA : PART.legB; m.geo(leg(r, r * 0.8, y, 4).translate(...p), id, p, col); for (const a of [-0.5, 0, 0.5, Math.PI]) m.geo(cone(r * 0.9, y * 0.42, 3).rotateY(a).translate(p[0], r, p[2]), id, p, col); } }
const flatTail = (w, l, y, z, ang) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-w * 0.35, 0, 0, w * 0.35, 0, 0, w, 0, -l, 0, 0.004, -l * 1.08, -w, 0, -l], 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4]); return g.rotateX(ang).translate(0, y, z); };

export const MODELS = {
  pigeon() {
    const m = new PartMesh(), H = [0, 0.135, 0.055];
    m.sdf(new Shape().cone(0, [0, 0.098, -0.075], [0, 0.115, 0.045], 0.03, 0.055, 0.02).ell(0, [0, 0.105, 0.0], [0.052, 0.05, 0.075], 0.03), 0.03, 0, H, (p) => p[1] < 0.075 ? '#b9bfca' : p[2] > 0.055 ? '#7f7f9a' : '#949daf', 0.75);
    m.sdf(new Shape().cone(0, [0, 0.13, 0.055], [0, 0.185, 0.075], 0.036, 0.025, 0.02).ell(0, [0, 0.203, 0.085], [0.029, 0.029, 0.033], 0.015), 0.019, 2, H, (p) => p[1] < 0.163 ? (p[1] < 0.143 ? '#80648f' : '#4f8f7c') : '#6d7588', 0.4);
    m.geo(cone(0.0095, 0.032, 5).translate(0, 0.199, 0.112), 2, H, '#3d3b41').geo(new THREE.SphereGeometry(0.0095, 5, 4).translate(0, 0.207, 0.115), 2, H, '#e9e4e2').eyes(0.024, 0.21, 0.098, 0.0075, 2, H, '#e0762c', false).eyes(0.0275, 0.21, 0.1005, 0.0048, 2, H, '#120c0c', false);
    m.geo(flatTail(0.045, 0.11, 0.1, -0.08, -0.12), 0, H, (p) => p[2] < -0.16 ? '#3f4552' : '#8790a2', 0.7);
    m.wings([0.034, 0.138, 0.03], 0.27, (u) => [0.045 * (1 - u * u) + 0.012 * u, -0.085 + 0.055 * u * u - 0.02 * u], (u, p) => u > 0.8 ? '#4a5060' : p[2] < -0.02 && u > 0.12 && u < 0.62 ? '#4d5363' : '#a3abbb', 0.75, 5, 2, 0.006);
    birdLegs(m, 0.022, 0.066, 0.005, 0.0052, '#d9705f'); return m.build();
  },
  sparrow() {
    const m = new PartMesh(), H = [0, 0.085, 0.035];
    m.sdf(new Shape().cone(0, [0, 0.062, -0.035], [0, 0.074, 0.022], 0.025, 0.04, 0.02), 0.022, 0, H, (p) => p[1] < 0.062 || p[2] > 0.045 ? '#e6d6bd' : Math.sin(p[0] * 260) > 0.2 ? '#7c5433' : '#a5764a', 0.4);
    m.sdf(new Shape().ell(0, [0, 0.114, 0.042], [0.029, 0.027, 0.03], 0.01).cone(0, [0, 0.085, 0.03], [0, 0.105, 0.038], 0.028, 0.024, 0.01), 0.018, 2, H, (p) => p[1] > 0.122 ? '#8a5230' : Math.abs(p[0]) > 0.014 ? (p[2] > 0.05 ? '#3a2a22' : '#efe4d2') : p[1] < 0.1 ? '#3a2a22' : '#8a5230', 0.25);
    m.geo(cone(0.0075, 0.019, 5).translate(0, 0.111, 0.067), 2, H, '#4a3a30').eyes(0.0195, 0.119, 0.061, 0.0055, 2, H);
    m.geo(flatTail(0.02, 0.055, 0.066, -0.048, 0.28), 0, H, '#6d4a30', 0.4);
    m.wings([0.022, 0.092, 0.012], 0.115, (u) => [0.028 * (1 - u * u), -0.05 + 0.035 * u * u], (u) => u > 0.32 && u < 0.45 ? '#efe2cc' : u > 0.7 ? '#5d3f29' : '#94663e', 0.35, 4, 1, 0.004);
    birdLegs(m, 0.012, 0.038, 0.004, 0.0028, '#b98a6a'); return m.build();
  },
  sky() {
    const m = new PartMesh(), H = [0, 0, 0.2];
    m.geo(new THREE.SphereGeometry(1, 8, 6).scale(0.055, 0.055, 0.2), 0, H, '#ffffff', 1).geo(cone(0.045, 0.16, 6).translate(0, 0.008, 0.14), 0, H, '#e8e8e8', 1).geo(flatTail(0.07, 0.17, 0.0, -0.15, 0), 0, H, '#cfcfcf', 1);
    m.wings([0.03, 0.02, 0.05], 0.62, (u) => [0.05 + 0.05 * Math.sin(u * 2.4) - 0.09 * u * u, -0.1 + 0.05 * u + 0.02 * u * u], (u) => u > 0.82 ? '#5a5a5a' : '#ffffff', 1, 6, 1); return m.build();
  },
  duck() {
    const m = new PartMesh(), H = [0, 0.1, 0.115], C1 = (p) => Math.abs(p[0]) > 0.055 && p[1] > 0.02 && p[2] < 0.07 && p[2] > -0.15 ? (p[2] < -0.045 && p[2] > -0.085 ? '#3f63b8' : '#8f7f6d') : p[2] < -0.17 ? '#f3efe6' : p[2] > 0.09 ? '#8a5638' : p[1] < 0.02 ? '#cfc4b2' : '#b3a48f';
    m.sdf(new Shape().cone(0, [0, 0.035, -0.09], [0, 0.035, 0.08], 0.075, 0.085, 0.04).cone(0, [0, 0.06, -0.12], [0, 0.115, -0.225], 0.05, 0.014, 0.05).ell(0, [0.07, 0.06, -0.02], [0.034, 0.05, 0.12], 0.02), 0.04, 0, H, C1, 0.35);
    m.sdf(new Shape().cone(0, [0, 0.07, 0.11], [0, 0.17, 0.13], 0.045, 0.034, 0.03).ell(0, [0, 0.205, 0.145], [0.05, 0.047, 0.055], 0.02), 0.028, 2, H, (p) => p[1] < 0.112 ? '#8a5638' : p[1] < 0.137 ? '#ffffff' : '#ffffff', (p) => p[1] < 0.112 ? 0.2 : p[1] < 0.137 ? 0.15 : 1);
    m.geo(new THREE.SphereGeometry(1, 8, 5).scale(0.024, 0.011, 0.042).rotateX(0.12).translate(0, 0.192, 0.213), 2, H, '#f0a52c').eyes(0.04, 0.217, 0.172, 0.0095, 2, H); return m.build();
  },
  chicken() {
    const m = new PartMesh(), H = [0, 0.23, 0.08];
    m.sdf(new Shape().cone(0, [0, 0.185, -0.055], [0, 0.185, 0.05], 0.09, 0.082, 0.05).cone(0, [0, 0.22, -0.09], [0, 0.33, -0.165], 0.055, 0.03, 0.05).ell(0, [0.08, 0.19, -0.02], [0.028, 0.055, 0.085], 0.015), 0.042, 0, H, (p) => p[1] > 0.27 && p[2] < -0.12 ? '#6b6058' : '#ffffff', 1);
    m.sdf(new Shape().cone(0, [0, 0.2, 0.065], [0, 0.31, 0.1], 0.058, 0.034, 0.03).ell(0, [0, 0.332, 0.108], [0.04, 0.041, 0.043], 0.02), 0.029, 2, H, '#ffffff', 1);
    m.geo(cone(0.016, 0.04, 6).translate(0, 0.328, 0.143), 2, H, '#f0a93a').eyes(0.034, 0.342, 0.127, 0.0088, 2, H);
    for (const [y, z, r] of [[0.377, 0.12, 0.017], [0.385, 0.1, 0.019], [0.375, 0.078, 0.015]]) m.geo(new THREE.SphereGeometry(r, 6, 4).scale(0.5, 1.15, 1).translate(0, y, z), 2, H, '#dd3b30'); m.geo(new THREE.SphereGeometry(0.014, 6, 4).scale(0.6, 1.4, 0.8).translate(0, 0.297, 0.143), 2, H, '#dd3b30');
    birdLegs(m, 0.035, 0.11, 0.005, 0.0085, '#eeb04a'); return m.build();
  },
  cow() {
    const m = new PartMesh(), H = [0, 0.86, 0.42], pt = (p, x, y, z, r) => Math.hypot(p[0] - x, p[1] - y, p[2] - z) < r + Math.sin(p[1] * 19 + p[2] * 13) * 0.025, patch = (p) => pt(p, 0.24, 0.8, 0.12, 0.2) || pt(p, -0.24, 0.74, -0.2, 0.23) || pt(p, 0.2, 0.86, -0.42, 0.17) || pt(p, -0.1, 0.98, 0.3, 0.16) ? '#4a3830' : p[1] < 0.5 && p[2] < -0.1 ? '#efb9ae' : '#ebe3d6';
    m.sdf(new Shape().cone(0, [0, 0.72, -0.38], [0, 0.73, 0.3], 0.245, 0.25, 0.1).cone(0, [0, 0.8, 0.28], [0, 0.88, 0.46], 0.19, 0.14, 0.1).ell(0, [0, 0.46, -0.22], [0.1, 0.07, 0.1], 0.05), 0.092, 0, H, patch);
    m.sdf(new Shape().ell(0, [0, 0.98, 0.58], [0.16, 0.165, 0.17], 0.05).cone(0, [0, 0.92, 0.66], [0, 0.87, 0.78], 0.115, 0.105, 0.05), 0.066, 2, H, (p) => p[2] > 0.74 ? '#efb3a6' : p[0] > 0.03 && p[1] > 0.92 ? '#4a3830' : '#ebe3d6');
    for (const s of [1, -1]) { m.geo(new THREE.SphereGeometry(1, 7, 5).scale(0.09, 0.032, 0.05).rotateZ(-0.35 * s).translate(0.2 * s, 1.04, 0.53), 2, H, s > 0 ? '#4a3830' : '#ebe3d6'); m.geo(new THREE.ConeGeometry(0.03, 0.13, 7).rotateZ(-0.55 * s).translate(0.1 * s, 1.17, 0.54), 2, H, '#e9dcc0'); m.geo(new THREE.SphereGeometry(0.017, 5, 4).translate(0.045 * s, 0.895, 0.878), 2, H, '#7a4a44'); }
    m.eyes(0.115, 1.02, 0.7, 0.032, 2, H);
    for (const [x, z, id] of [[0.14, 0.27, 3], [-0.14, 0.27, 4], [0.14, -0.4, 4], [-0.14, -0.4, 3]]) { const p = [x, 0.55, z]; m.geo(new THREE.CylinderGeometry(0.085, 0.056, 0.47, 8, 2, true).translate(x, 0.315, z), id, p, '#ebe3d6').geo(new THREE.CylinderGeometry(0.06, 0.07, 0.09, 8).translate(x, 0.045, z), id, p, '#4b3b35'); }
    m.geo(new THREE.CylinderGeometry(0.016, 0.02, 0.42, 5).translate(0, -0.21, 0).rotateX(0.18).translate(0, 0.86, -0.61), 5, [0, 0.86, -0.6], '#ebe3d6').geo(new THREE.SphereGeometry(0.045, 6, 5).scale(0.8, 1.5, 0.8).translate(0, 0.43, -0.69), 5, [0, 0.86, -0.6], '#4a3830');
    m.geo(new THREE.TorusGeometry(0.165, 0.018, 5, 14).rotateX(0.5).translate(0, 0.86, 0.45), 0, H, '#c0392b').geo(new THREE.CylinderGeometry(0.03, 0.05, 0.075, 8).translate(0, 0.69, 0.54), 0, H, '#e8b93c'); return m.build();
  },
  sheep() {
    const m = new PartMesh(), H = [0, 0.55, 0.24], S = new Shape().cone(0, [0, 0.44, -0.17], [0, 0.46, 0.15], 0.2, 0.2, 0.08).ell(0, [0, 0.55, 0.22], [0.13, 0.14, 0.13], 0.06).ell(0, [0, 0.47, -0.38], [0.06, 0.07, 0.06], 0.04);
    S.fur = (x, y, z) => 0.03 * (Math.abs(Math.sin(x * 19 + 1) * Math.sin(y * 21) * Math.sin(z * 19)) ** 0.5 - 0.35);
    m.sdf(S, 0.062, 0, H, (p, ny) => ny < -0.2 ? '#e0d4c0' : '#ebe4d8', 0.5);
    m.sdf(new Shape().ell(0, [0, 0.615, 0.36], [0.085, 0.09, 0.1], 0.03).cone(0, [0, 0.59, 0.4], [0, 0.565, 0.47], 0.066, 0.052, 0.03), 0.05, 2, H, '#4d4340');
    m.geo(new THREE.SphereGeometry(1, 8, 6).scale(0.1, 0.06, 0.08).translate(0, 0.7, 0.32), 2, H, '#ebe4d8', 0.5);
    for (const s of [1, -1]) m.geo(new THREE.SphereGeometry(1, 6, 5).scale(0.065, 0.022, 0.035).rotateZ(-0.45 * s).translate(0.115 * s, 0.63, 0.325), 2, H, '#4d4340'); m.eyes(0.058, 0.637, 0.433, 0.0175, 2, H, '#f4efe4', false).eyes(0.062, 0.637, 0.441, 0.0115, 2, H, '#120c0c', false);
    for (const [x, z, id] of [[0.09, 0.13, 3], [-0.09, 0.13, 4], [0.09, -0.2, 4], [-0.09, -0.2, 3]]) m.geo(new THREE.CylinderGeometry(0.04, 0.032, 0.32, 7).translate(x, 0.16, z), id, [x, 0.34, z], (p) => p[1] < 0.05 ? '#2e2826' : '#4d4340'); return m.build();
  },
  squirrel() {
    const m = new PartMesh(), H = [0, 0.13, 0.06], f = '#c4622a';
    m.sdf(new Shape().cone(0, [0, 0.062, -0.055], [0, 0.09, 0.045], 0.047, 0.036, 0.03), 0.028, 0, H, (p) => p[1] < 0.06 ? '#f4e4cc' : f, 0.5);
    m.sdf(new Shape().ell(0, [0, 0.145, 0.083], [0.037, 0.036, 0.042], 0.015).ell(0, [0, 0.133, 0.115], [0.018, 0.016, 0.02], 0.02), 0.022, 2, H, (p) => p[1] < 0.13 ? '#f4e4cc' : f, 0.5);
    for (const s of [1, -1]) m.geo(new THREE.ConeGeometry(0.013, 0.05, 5).translate(0.022 * s, 0.195, 0.07), 2, H, '#8f4119', 0.4); m.eyes(0.028, 0.153, 0.106, 0.0095, 2, H).geo(new THREE.SphereGeometry(0.006, 5, 4).translate(0, 0.139, 0.136), 2, H, '#2a1a18');
    m.sdf(new Shape().cone(0, [0, 0.055, -0.09], [0, 0.11, -0.145], 0.022, 0.042, 0.03).cone(0, [0, 0.11, -0.145], [0, 0.2, -0.13], 0.042, 0.05, 0.03).cone(0, [0, 0.2, -0.13], [0, 0.245, -0.165], 0.046, 0.022, 0.03), 0.035, 5, [0, 0.055, -0.08], (p) => p[2] < -0.165 ? '#e08a4a' : '#b3551f', 0.5);
    for (const [x, z, id] of [[0.026, 0.045, 3], [-0.026, 0.045, 4], [0.034, -0.05, 4], [-0.034, -0.05, 3]]) m.geo(new THREE.CapsuleGeometry(0.0125, 0.045, 2, 5).translate(x, 0.034, z), id, [x, 0.065, z], '#9c4a1c', 0.4); return m.build();
  },
  frog() {
    const m = new PartMesh(), H = [0, 0.05, 0.03], g = '#6fae3a';
    m.sdf(new Shape().cone(0, [0, 0.032, -0.03], [0, 0.048, 0.032], 0.029, 0.033, 0.02).ell(0, [0.02, 0.078, 0.036], [0.0135, 0.0135, 0.0135], 0.008), 0.0185, 0, H, (p, ny) => ny < -0.1 || (p[2] > 0.045 && p[1] < 0.048) ? '#e4e8b0' : Math.sin(p[2] * 150) * Math.sin(p[0] * 170) > 0.5 ? '#4d8a2a' : g, 0.4);
    m.eyes(0.0245, 0.081, 0.043, 0.0085, 0, H, '#17120c');
    for (const [s, id] of [[1, 3], [-1, 3]]) { const p = [0.03 * s, 0.035, -0.03]; m.geo(new THREE.SphereGeometry(1, 7, 5).scale(0.014, 0.017, 0.032).rotateX(0.5).translate(0.037 * s, 0.03, -0.02), id, p, '#5c9a30', 0.4).geo(new THREE.SphereGeometry(1, 6, 4).scale(0.011, 0.006, 0.027).translate(0.044 * s, 0.006, 0.0), id, p, '#5c9a30', 0.4); m.geo(new THREE.CapsuleGeometry(0.0075, 0.024, 2, 5).rotateZ(0.35 * s).translate(0.031 * s, 0.018, 0.045), 0, H, '#6fae3a', 0.4); } return m.build();
  },
  butterfly() {
    const m = new PartMesh(), H = [0, 0, 0.02]; m.geo(new THREE.SphereGeometry(1, 6, 5).scale(0.005, 0.005, 0.026), 0, H, '#2a1f1f').geo(cone(0.0012, 0.03, 3).rotateX(-0.6).rotateY(0.4).translate(0.002, 0, 0.022), 0, H, '#2a1f1f').geo(cone(0.0012, 0.03, 3).rotateX(-0.6).rotateY(-0.4).translate(-0.002, 0, 0.022), 0, H, '#2a1f1f');
    const L = (f, b, sp, col) => { const st = m.p.length; m.wings([0.003, 0.002, 0], sp, (u) => [f[0] + (f[1] - f[0]) * Math.sin(u * 1.6), b[0] + (b[1] - b[0]) * Math.sin(u * 1.35) + (u > 0.8 ? (f[1] - b[1]) * (u - 0.8) * 2.2 : 0)], col, (u) => u > 0.84 ? 0 : 1, 6, 2); return st; };
    L([0.012, 0.05], [0.0, 0.0], 0.062, (u) => u > 0.84 ? '#2b2020' : '#ffffff'); L([0.002, -0.004], [-0.012, -0.052], 0.046, (u) => u > 0.84 ? '#2b2020' : '#f2e6e0'); return m.build();
  },
  bee() {
    const m = new PartMesh(), H = [0, 0, 0.01]; m.geo(new THREE.SphereGeometry(1, 8, 7).rotateX(Math.PI / 2).scale(0.0105, 0.0105, 0.0165), 0, H, (p) => p[2] > 0.009 || (p[2] > -0.006 && p[2] < 0.0005) || p[2] < -0.0125 ? '#2b2018' : '#f5bc2f');
    m.wings([0.004, 0.009, 0.003], 0.021, (u) => [0.006 * Math.sin(u * 3), -0.011 * Math.sin(0.4 + u * 2.4)], '#eef6ff', 0, 3, 1); return m.build();
  },
  dragonfly() {
    const m = new PartMesh(), H = [0, 0, 0.02]; m.geo(new THREE.SphereGeometry(1, 6, 5).scale(0.008, 0.009, 0.016), 0, H, '#ffffff', 1).geo(new THREE.SphereGeometry(0.0085, 6, 5).scale(1.35, 1, 0.9).translate(0, 0.001, 0.02), 0, H, '#3a5f52', 0.3).geo(new THREE.CylinderGeometry(0.0038, 0.0028, 0.075, 5).rotateX(Math.PI / 2).translate(0, 0, -0.048), 0, H, (p) => Math.sin(p[2] * 420) > 0.6 ? '#222222' : '#ffffff', 1);
    for (const z of [0.007, -0.01]) m.wings([0.004, 0.006, z], 0.066, (u) => [0.0065 * Math.sin(0.5 + u * 2.5), -0.0065 * Math.sin(0.5 + u * 2.5)], (u) => u > 0.8 && u < 0.95 ? '#4f6a70' : '#dcf1f7', 0, 4, 1); return m.build();
  },
  fish() {
    const m = new PartMesh(), H = [0, 0, 0.05]; m.geo(new THREE.SphereGeometry(1, 9, 7).rotateX(Math.PI / 2).scale(0.028, 0.048, 0.125), 0, H, (p) => p[1] > 0.012 ? '#5d7f8f' : p[1] < -0.022 ? '#f2efe2' : '#b9cfd4').eyes(0.02, 0.012, 0.085, 0.0075, 0, H);
    const t = new THREE.BufferGeometry(); t.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.01, -0.1, 0, 0.055, -0.19, 0, 0, -0.16, 0, -0.01, -0.1, 0, 0, -0.16, 0, -0.055, -0.19, 0, 0.01, -0.1, 0, 0, -0.16, 0, -0.01, -0.1], 3)); t.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(9).fill([1, 0.2, 0]).flat(), 3)); m.geo(t, 5, [0, 0, -0.095], '#d9774a');
    const d = new THREE.BufferGeometry(); d.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.04, 0.04, 0, 0.08, -0.03, 0, 0.035, -0.06], 3)); d.setAttribute('normal', new THREE.Float32BufferAttribute([1, 0.2, 0, 1, 0.2, 0, 1, 0.2, 0], 3)); m.geo(d, 0, H, '#d9774a'); return m.build();
  },
};
