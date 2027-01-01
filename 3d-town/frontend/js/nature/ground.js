/** Where grass may grow (raster mask from world data) and the ground cover itself: tufts, meadow flowers, reeds, litter, falling leaves. */
import * as THREE from 'three';
import { G, weatherize, rng, terrainHeight, toWorld } from '../lib/shared.js';
import { uvOf } from './atlas.js';
import { U, WIND, COVERAGE, lean, SEAS } from './material.js';
import { PAL } from './geo.js';

const RES = 0.25, CELL = 4;
export const NONE = 0, LAWN = 1, WILD = 2, FOREST = 3, SHORE = 4, LUSH = 5;

function inPoly(p, x, z) { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > z) !== (p[j][1] > z) && x < (p[j][0] - p[i][0]) * (z - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; }
function segD(x, z, a, b) { const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t); }

export class Mask {
  /** box: [x0, z0, x1, z1] = one piece of the big city, `world.inland` = no coast in it; without a box the whole world. */
  constructor(world, catalog, box = null) {
    if (box) { this.x0 = box[0]; this.z0 = box[1]; this.w = Math.round((box[2] - box[0]) / RES); this.h = Math.round((box[3] - box[1]) / RES); this.d = new Uint8Array(this.w * this.h); this.todo = this._paint(world, catalog); return; }
    const E = world.edge, xs = E.map((p) => p[0]), zs = E.map((p) => p[1]);
    this.x0 = Math.floor(Math.min(...xs)) - 2; this.z0 = Math.floor(Math.min(...zs)) - 2; this.w = Math.ceil((Math.max(...xs) + 2 - this.x0) / RES); this.h = Math.ceil((Math.max(...zs) + 2 - this.z0) / RES);
    this.d = new Uint8Array(this.w * this.h); const it = this._paint(world, catalog); while (!it.next().done);
  }
  *_paint(world, catalog) {
    const E = world.edge; if (world.inland) this.d.fill(LAWN); else this.poly(E, LAWN, -0.35); yield;
    const Z = { forest: FOREST, farm: WILD, beach: NONE, parking: NONE, plaza: NONE, site: WILD, park: LAWN };
    for (const z of world.zones || []) if (z.type in Z) this.poly(z.poly, Z[z.type], 0, true);
    yield;
    // lush strips first, hard exclusions afterwards
    for (const f of world.fences || []) this.seg([f.ax, f.az], [f.bx, f.bz], 0.5, LUSH);
    for (const b of world.buildings || []) this.rect(b.x, b.z, b.w / 2 + 0.75, b.d / 2 + 0.75, b.rotY, LUSH);
    for (const t of world.trees || []) this.circle(t.x, t.z, 0.65, LUSH, true); for (const t of world.rocks || []) this.circle(t.x, t.z, (t.r || 0.6) + 0.35, LUSH, true);
    yield; for (const w of world.water?.bodies || []) { this.poly(w.poly, SHORE, 1.3, true); }
    for (const z of world.zones || []) if (z.type === 'beach') this.poly(z.poly, NONE, 0);
    for (const w of world.water?.bodies || []) this.poly(w.poly, NONE, 0.12);
    yield; for (const r of world.roads || []) { const p = r.points, hw = r.width / 2 + (r.sidewalk || 0) + 0.12, n = p.length - (r.closed ? 0 : 1); for (let i = 0; i < n; i++) this.seg(p[i], p[(i + 1) % p.length], hw, NONE); }
    yield; for (const p of world.plazas || []) p.shape === 'circle' ? this.circle(p.x, p.z, p.r + 0.12, NONE) : this.poly(p.poly, NONE, 0.12);
    for (const b of world.buildings || []) {
      this.rect(b.x, b.z, b.w / 2 + 0.12, b.d / 2 + 0.12, b.rotY, NONE);
      for (const s of b.supports || []) if (s.hw && s.y < 1.5) { const [x, z] = toWorld(b, s.x, s.z); this.rect(x, z, s.hw + 0.1, s.hd + 0.1, b.rotY + (s.rotY || 0), NONE); }
      for (const o of b.doors || []) if (o.kind === 'entry' || o.kind === 'back') { const [x, z] = toWorld(b, o.x, o.z); this.circle(x, z, 1.15, NONE); }
    }
    yield; for (const s of world.supports || []) this.rect(s.x, s.z, s.hw + 0.06, s.hd + 0.06, s.rotY || 0, NONE);
    for (const f of world.forbid || []) if (f.kind === 'crop' || f.kind === 'bed') f.shape === 'circle' ? this.circle(f.x, f.z, f.r + 0.05, NONE) : f.shape === 'rect' ? this.rect(f.x, f.z, f.w / 2 + 0.05, f.d / 2 + 0.05, f.rotY || 0, NONE) : this.poly(f.poly, NONE, 0.05);
    for (const b of world.beds || []) b.shape === 'circle' ? this.circle(b.x, b.z, b.r + 0.02, NONE) : this.rect(b.x, b.z, b.w / 2 + 0.02, b.d / 2 + 0.02, b.rotY || 0, NONE);
    for (const g of world.gates || []) this.circle(g.x, g.z, (g.width || 1.8) / 2 + 0.2, NONE);
    for (const i of world.interact || []) this.circle(i.x, i.z, 0.45, NONE);
    yield; for (const t of world.trees || []) this.circle(t.x, t.z, 0.24 * (t.scale || 1), NONE); for (const t of world.bushes || []) this.circle(t.x, t.z, (t.r || 0.6) * 0.7, NONE); for (const t of world.rocks || []) this.circle(t.x, t.z, (t.r || 0.6) * 0.85, NONE);
    for (const p of world.props || []) { const k = catalog?.props?.[p.kind], s = p.scale || 1; if (k && (p.y || 0) < 0.6 && k.w > 0.3) this.rect(p.x, p.z, k.w * s / 2 + 0.06, k.d * s / 2 + 0.06, p.rotY || 0, NONE); }
    for (const f of world.fences || []) if (f.kind === 'hedge') this.seg([f.ax, f.az], [f.bx, f.bz], 0.3, NONE); else if (f.kind === 'stone') this.seg([f.ax, f.az], [f.bx, f.bz], 0.2, NONE);
  }
  at(x, z) { const i = Math.floor((x - this.x0) / RES), j = Math.floor((z - this.z0) / RES); return i < 0 || j < 0 || i >= this.w || j >= this.h ? 0 : this.d[j * this.w + i]; }
  _fill(x0, z0, x1, z1, test, v, keep) {
    const i0 = Math.max(0, Math.floor((x0 - this.x0) / RES)), i1 = Math.min(this.w - 1, Math.ceil((x1 - this.x0) / RES)), j0 = Math.max(0, Math.floor((z0 - this.z0) / RES)), j1 = Math.min(this.h - 1, Math.ceil((z1 - this.z0) / RES));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = j * this.w + i; if (keep && !this.d[k]) continue; if (test(this.x0 + (i + 0.5) * RES, this.z0 + (j + 0.5) * RES)) this.d[k] = v; }
  }
  poly(p, v, grow = 0, keep = false) { // scanline fill, then a stroke that grows or erodes the outline
    const n = p.length, xs = []; let z0 = 1e9, z1 = -1e9; for (const q of p) { z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
    for (let j = Math.max(0, Math.floor((z0 - this.z0) / RES)); j <= Math.min(this.h - 1, Math.ceil((z1 - this.z0) / RES)); j++) {
      const z = this.z0 + (j + 0.5) * RES; xs.length = 0;
      for (let i = 0, k = n - 1; i < n; k = i++) if ((p[i][1] > z) !== (p[k][1] > z)) xs.push((p[k][0] - p[i][0]) * (z - p[i][1]) / (p[k][1] - p[i][1]) + p[i][0]);
      xs.sort((a, b) => a - b);
      for (let q = 0; q + 1 < xs.length; q += 2) for (let i = Math.max(0, Math.ceil((xs[q] - this.x0) / RES - 0.5)), e = Math.min(this.w - 1, Math.floor((xs[q + 1] - this.x0) / RES - 0.5)); i <= e; i++) { const k = j * this.w + i; if (!keep || this.d[k]) this.d[k] = v; }
    }
    if (grow) for (let i = 0; i < n; i++) this.seg(p[i], p[(i + 1) % n], Math.abs(grow), grow < 0 ? NONE : v);
  }
  circle(x, z, r, v, keep) { this._fill(x - r, z - r, x + r, z + r, (a, b) => (a - x) ** 2 + (b - z) ** 2 < r * r, v, keep); }
  seg(a, b, r, v) { this._fill(Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r, Math.max(a[0], b[0]) + r, Math.max(a[1], b[1]) + r, (x, z) => segD(x, z, a, b) < r, v, v !== NONE); }
  rect(x, z, hw, hd, rot, v) { const c = Math.cos(rot), s = Math.sin(rot), m = Math.hypot(hw, hd); this._fill(x - m, z - m, x + m, z + m, (a, b) => { const dx = a - x, dz = b - z; return Math.abs(dx * c - dz * s) < hw && Math.abs(dx * s + dz * c) < hd; }, v, v !== NONE); }
}

const TILE = ['grass', 'tall', 'mfDaisy', 'mfPoppy', 'mfBlue', 'mfYellow', 'reeds', 'herb', 'leaf1', 'leaf2', 'petal'];
const T = Object.fromEntries(TILE.map((t, i) => [t, i]));
const noise = (x, z) => 0.5 + 0.25 * (Math.sin(x * 0.31 + 1.7) * Math.cos(z * 0.27) + Math.sin(x * 0.13 - z * 0.17 + 4));

function coverMaterial(falling) {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, side: THREE.DoubleSide, ...COVERAGE });
  const rects = TILE.map((t) => new THREE.Vector4(...uvOf(t)));
  const extra = (sh) => {
    Object.assign(sh.uniforms, U, { uRect: { value: rects }, uMf: mf, uFallH: { value: 1 } });
    sh.vertexShader = sh.vertexShader.replace('varying vec3 vWzPos;', `varying vec3 vWzPos;
        uniform float gSnow; attribute vec4 iA; attribute vec4 iB; uniform vec4 uRect[11]; uniform vec3 uLeafA[16]; uniform vec3 uLeafB[16]; uniform vec4 uMf; uniform vec4 uFocus;
        varying vec2 vNUv; varying vec4 vNat; varying vec3 vCA; ${WIND}`)
      .replace('#include <beginnormal_vertex>', `int tz = int(iB.z + 0.5), tk = tz % 16; bool flat_ = tk >= 8; float cR = cos(iA.w), sR = sin(iA.w);
        vec3 objectNormal = flat_ ? vec3(0.0, 1.0, 0.0) : normalize(vec3((position.x*cR + position.z*sR)*0.6, 1.0, (position.z*cR - position.x*sR)*0.6));`)
      .replace('#include <begin_vertex>', falling ? `
        float cyc = gTime*(0.10 + 0.05*iB.w) + iB.w*7.0, ft = fract(cyc), fh = iB.x; bool pet = tk == 10; float amt = pet ? uMf.z : uMf.y;
        float sz = iB.y * step(fract(iB.w*17.3 + floor(cyc)*0.618), amt*1.1 - 0.05) * smoothstep(0.0, 0.05, ft);
        float sp = gTime*(2.0 + iB.w*2.5) + iB.w*50.0; vec3 q = vec3(position.x, 0.0, position.y - 0.5) * sz; if (abs(position.z) > 0.001) q = vec3(0.0);
        float land = smoothstep(0.94, 0.90, ft); float ca = cos(sp*land), sa = sin(sp*land); q = vec3(q.x*ca, q.x*sa, q.z); q = vec3(q.x*cR + q.z*sR, q.y + q.z*sin(sp*0.7)*0.7*land, q.z*cR - q.x*sR);
        float fall = min(1.0, ft/0.9); vec3 transformed = vec3(iA.x, iA.y + fh*(1.0 - fall) + 0.05, iA.z) + q;
        transformed.xz += gWindDir * fall * (0.6 + gWind*4.5) + vec2(sin(sp*0.6), cos(sp*0.5)) * 0.35 * land;
        vec4 rc = uRect[tk]; vNUv = vec2(mix(rc.x, rc.z, position.x + 0.5), mix(rc.w, rc.y, position.y)); float rn = fract(iB.w*91.7);
        vCA = pet ? vec3(1.0, 0.62, 0.74) : mix(uLeafA[tz / 16], uLeafB[tz / 16], rn) * (0.8 + 0.4*rn); vNat = vec4(1.0, rn, 1.0, pet ? 0.0 : 1.0);` : `
        vec3 transformed; float fd = distance(iA.xz, uFocus.xy); float ed = 1.0 - smoothstep(uFocus.w*0.8, uFocus.w, fd + iB.w*2.0);
        vec4 rc = uRect[tk]; vNUv = vec2(mix(rc.x, rc.z, aU), mix(rc.w, rc.y, position.y)); float rn = iB.w; float md = 1.0, ao = 0.62 + 0.38*position.y;
        if (flat_) {
          float amt = tk == 10 ? uMf.z : uMf.y, s = iB.y * step(rn, amt) * ed; vec2 q = vec2(aU - 0.5, position.y - 0.5) * s * step(aC, 0.5);
          transformed = vec3(iA.x + q.x*cR + q.y*sR, iA.y + 0.03 + 0.05*rn + (aU - 0.5)*s*0.25*sin(rn*40.0), iA.z - q.x*sR + q.y*cR); ao = 1.0; md = tk == 10 ? 0.0 : 1.0;
          vCA = tk == 10 ? vec3(1.0, 0.68, 0.79) : mix(uLeafA[int(iB.x + 0.5)], uLeafB[int(iB.x + 0.5)], fract(rn*7.7)) * (0.7 + 0.3*fract(rn*13.1));
        } else {
          bool mfl = tk >= 2 && tk <= 5; float gw = (mfl ? clamp(uMf.x*1.3 - rn*0.3, 0.0, 1.0) : uMf.w) * ed * (1.0 - 0.45*gSnow); if (tk == 0 || tk == 7) gw *= 1.0 - smoothstep(0.1, 0.5, gSnow); // short lawn is buried
          vec3 q = vec3(position.x*iB.y, position.y*iB.x*gw, position.z*iB.y) * vec3(min(1.0, gw*2.0), 1.0, min(1.0, gw*2.0));
          vec2 vd = iA.xz - cameraPosition.xz; float vl = max(length(vd), 0.01); vd /= vl; // cards turn to the camera and lean away when seen from above
          float ya = (fract(rn*5.3 + aC*0.5) - 0.5)*1.5, cy = cos(ya), sy = sin(ya); vec2 si = vec2(-vd.y*cy - vd.x*sy, vd.x*cy - vd.y*sy); float le = 0.12 + 0.75*clamp((cameraPosition.y - iA.y)/(vl + 0.5*cameraPosition.y), 0.0, 1.0);
          transformed = vec3(iA.x, iA.y - 0.02 + q.y*(1.0 - (mfl ? 0.0 : 0.25*le)), iA.z); transformed.xz += si*(aU - 0.5)*iB.y*min(1.0, gw*2.0) + vd*(q.y*le*(mfl ? 0.4 : 1.0)) + vec2(cR, sR)*(aC - 0.5)*0.30;
          float gu = natGust(iA.xz)*(0.15 + gWind), k = position.y*position.y*iB.x*gw;
          transformed.xz += gWindDir * gu * 0.75 * k + vec2(sin(gTime*2.7 + iA.x*2.1 + rn*6.0), cos(gTime*2.3 + iA.z*1.9)) * 0.10 * k * (0.3 + gu); transformed.y -= gu*gu*0.18*k;
          vCA = mfl ? vec3(1.0) : mix(uLeafA[tk == 7 ? 13 : 15], uLeafB[tk == 7 ? 13 : 15], clamp(rn*0.75 + 0.35*sin(iA.x*0.23)*sin(iA.z*0.19) + 0.1, 0.0, 1.0)); md = mfl ? 0.0 : 1.0;
        }
        vNat = vec4(ao, rn, 1.0, md);`);
    if (!falling) sh.vertexShader = sh.vertexShader.replace('attribute vec4 iA;', 'attribute vec4 iA; attribute float aU; attribute float aC;');
    lean(sh);
    // snow rests on the tips of the blades, the stalks stay straw-coloured
    sh.fragmentShader = sh.fragmentShader.replace('wzS = smoothstep(0.25, 0.75, wzUp', 'wzS = smoothstep(0.25, 0.75, wzUp - (1.0 - vNat.x)*3.0').replace('#include <common>', `#include <common>
        uniform sampler2D natAtlas; uniform float uSize; varying vec2 vNUv; varying vec4 vNat; varying vec3 vCA;`)
      .replace('#include <color_fragment>', `
        vec2 nDx = dFdx(vNUv)*uSize, nDy = dFdy(vNUv)*uSize; float nMip = max(0.0, 0.5*log2(max(dot(nDx,nDx), dot(nDy,nDy)))); vec4 nTx = texture2D(natAtlas, vNUv); float nAl = nTx.a*(1.0 + nMip*0.2);
        #ifdef ALPHA_TO_COVERAGE
          diffuseColor.a = clamp((nAl - 0.42)/max(fwidth(nAl), 0.001) + 0.5, 0.0, 1.0); if (diffuseColor.a < 0.02) discard;
        #else
          if (nAl < 0.42) discard;
        #endif
        if (vNat.w > 0.5) diffuseColor.rgb = mix(vCA, mix(vec3(0.62,0.46,0.20), vec3(0.30,0.17,0.075), nTx.b), nTx.b*0.85) * (0.30 + 0.90*nTx.r) * mix(vec3(0.18,0.24,0.20), vec3(1.0), vNat.x);
        else diffuseColor.rgb = pow(nTx.rgb, vec3(2.2)) * vCA * mix(0.45, 1.0, vNat.x);`)
      .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;');
  };
  return weatherize(mat, { snow: falling ? 0 : 0.9, wet: 0.6, extra, extraKey: 'nature-cover' + (falling ? 'F' : '') });
}
const mf = { value: new THREE.Vector4(1, 0, 0, 1) }; // meadow flowers, autumn litter, petals, grass height

const Q = { high: { R: 32, max: 13000, dens: 1, fall: 260 }, medium: { R: 26, max: 7000, dens: 0.65, fall: 140 }, low: { R: 17, max: 2600, dens: 0.4, fall: 60 } };

export class GroundCover {
  constructor(world, mask, quality) {
    this.world = world; this.mask = mask; this.cells = new Map(); this.group = new THREE.Group();
    this.fx = 1e9; this.fz = 1e9; this.dirty = false; this.count = 0; this.litterOn = false;
    this.trees = (world.trees || []).filter((t) => t.species !== 'pine' && t.species !== 'spruce'); this._bucket();
    const g = new THREE.InstancedBufferGeometry(), p = [], u = [], c = [], n = [], ix = [];
    for (let k = 0; k < 2; k++) { const a = k * 1.45 + 0.2, x = Math.cos(a) * 0.5, z = Math.sin(a) * 0.5, lx = -z * 0.5, lz = x * 0.5, o = p.length / 3; for (const [s, y] of [[-1, 0], [1, 0], [1, 1], [-1, 1]]) { p.push(x * s + lx * (y - 0.4) * (k ? 1 : -1), y, z * s + lz * (y - 0.4) * (k ? 1 : -1)); u.push(s * 0.5 + 0.5); c.push(k); n.push(0, 1, 0); } ix.push(o, o + 1, o + 2, o, o + 2, o + 3); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setAttribute('aU', new THREE.Float32BufferAttribute(u, 1)); g.setAttribute('aC', new THREE.Float32BufferAttribute(c, 1)); g.setIndex(ix);
    this.geo = g; this.mesh = new THREE.Mesh(g, coverMaterial(false)); this.mesh.name = 'nature-cover'; this.mesh.frustumCulled = false; this.mesh.receiveShadow = true; this.group.add(this.mesh);
    const f = new THREE.InstancedBufferGeometry(); f.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3)); f.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3)); f.setIndex([0, 1, 2, 0, 2, 3]);
    this.fgeo = f; this.fall = new THREE.Mesh(f, coverMaterial(true)); this.fall.name = 'nature-falling'; this.fall.frustumCulled = false; this.group.add(this.fall);
    this.setQuality(quality);
  }
  setQuality(q) {
    this.q = Q[q] || Q.high; this.cells.clear(); this.fx = 1e9;
    this.geo.dispose(); this.fgeo.dispose();
    this.A = new THREE.InstancedBufferAttribute(new Float32Array(this.q.max * 4), 4).setUsage(THREE.DynamicDrawUsage); this.B = new THREE.InstancedBufferAttribute(new Float32Array(this.q.max * 4), 4).setUsage(THREE.DynamicDrawUsage); this.geo.setAttribute('iA', this.A); this.geo.setAttribute('iB', this.B); this.geo.instanceCount = 0;
    this.FA = new THREE.InstancedBufferAttribute(new Float32Array(this.q.fall * 4), 4).setUsage(THREE.DynamicDrawUsage); this.FB = new THREE.InstancedBufferAttribute(new Float32Array(this.q.fall * 4), 4).setUsage(THREE.DynamicDrawUsage); this.fgeo.setAttribute('iA', this.FA); this.fgeo.setAttribute('iB', this.FB); this.fgeo.instanceCount = 0;
    const m = Math.ceil(this.q.R / CELL) + 1; this.ring = []; for (let i = -m; i <= m; i++) for (let j = -m; j <= m; j++) { const d = Math.hypot(i, j) * CELL; if (d < this.q.R + CELL) this.ring.push([i, j, d]); } this.ring.sort((a, b) => a[2] - b[2]);
    for (const m2 of [this.mesh.material, this.fall.material]) m2.alphaToCoverage = q !== 'low';
  }
  _bucket() { this.litter = this._litterOf(this.trees); }
  _litterOf(trees) {
    const litter = new Map();
    for (const t of trees) {
      const r = rng('lit' + t.id), n = t.species === 'sapling' ? 14 : 92, R = 2.8 * (t.scale || 1) * (t.species === 'sapling' ? 0.4 : 1), pal = t.species === 'sapling' ? PAL.linden : PAL[t.species], pet = t.species === 'cherry' ? 34 : t.species === 'apple' ? 14 : 0;
      for (let i = 0; i < n + pet; i++) { const a = r() * 6.283, d = R * Math.sqrt(r()) * 1.15, x = t.x + Math.cos(a) * d, z = t.z + Math.sin(a) * d; const k = Math.floor(x / CELL) + ',' + Math.floor(z / CELL); if (!litter.has(k)) litter.set(k, []); litter.get(k).push(x, z, r() * 6.283, pal, i >= n ? 0.085 : r.range(0.17, 0.28), i >= n ? T.petal : t.species === 'maple' ? T.leaf2 : T.leaf1, r()); }
    }
  return litter;
  }
  /** Big city: leaves under the trees of one piece; the cells of its square are grown again. */
  addPiece(key, trees, box) { (this.pieces ||= new Map()).set(key, { trees: trees.filter((t) => t.species !== 'pine' && t.species !== 'spruce'), box }); this._pieces(box); }
  dropPiece(key) { const p = this.pieces?.get(key); if (p) { this.pieces.delete(key); this._pieces(p.box); } }
  _pieces(box) { this.trees = [...this.pieces.values()].flatMap((p) => p.trees); for (const [k, c] of this.cells) { const [i, j] = c.ij; if (i * CELL > box[0] - 5 && i * CELL < box[2] + 1 && j * CELL > box[1] - 5 && j * CELL < box[3] + 1) this.cells.delete(k); } this.dirty = true; }
  _cell(ci, cj) {
    const key = ci + ',' + cj; let c = this.cells.get(key); if (c) return c;
    const W = this.world, M = this.mask, r = rng('g' + key), a = [], b = [], N = Math.round(CELL * CELL * 9), x0 = ci * CELL, z0 = cj * CELL;
    let any = false; for (let i = 0; i < 9 && !any; i++) any = M.at(x0 + (i % 3 + 0.5) * CELL / 3, z0 + ((i / 3 | 0) + 0.5) * CELL / 3) > 0;
    for (let i = 0; i < N; i++) {
      const x = x0 + ((i * 0.7548777) % 1) * CELL + r.range(-0.12, 0.12), z = z0 + ((i * 0.5698403) % 1) * CELL + r.range(-0.12, 0.12), m = M.at(x, z), rn = r(), p = r(); if (!m || !any && m !== LUSH) continue;
      const nz = noise(x, z), fl = noise(x * 2.3 + 40, z * 2.3), y = terrainHeight(W, x, z); let t = T.grass, h, w, keep;
      if (m === LAWN) { keep = 0.6 + nz * 0.35; h = 0.15 + 0.13 * nz * r.range(0.7, 1.3); w = 0.46; if (fl > 0.66 && p < 0.16) { t = p < 0.08 ? T.mfDaisy : T.mfYellow; h = 0.3; w = 0.27; } }
      else if (m === WILD) { keep = 0.75; t = p < 0.5 ? T.tall : T.grass; h = r.range(0.28, 0.5); w = 0.6; if (fl > 0.5 && p > 0.72) { t = T.mfDaisy + Math.min(3, Math.floor(r() * 4)); h = r.range(0.34, 0.46); w = 0.36; } }
      else if (m === FOREST) { keep = 0.2 + nz * 0.25; t = p < 0.4 ? T.herb : T.tall; h = t === T.herb ? 0.2 : r.range(0.22, 0.42); w = t === T.herb ? 0.34 : 0.55; if (p > 0.94) { t = T.mfBlue; h = 0.3; w = 0.3; } }
      else if (m === SHORE) { keep = nz > 0.5 ? 0.42 : 0.3; if (nz > 0.5 && p < 0.55) { t = T.reeds; h = r.range(0.9, 1.45); w = h * 0.5; } else { t = T.tall; h = r.range(0.3, 0.55); w = 0.6; } }
      else { keep = 0.8; t = p < 0.4 ? T.grass : p < 0.62 ? T.herb : p < 0.8 ? T.tall : T.mfDaisy + Math.min(3, Math.floor(r() * 4)); h = [0.26, 0.4, 0.4, 0.4, 0.36, 0.34, 0, 0.24][t] * r.range(0.8, 1.2); w = t === T.herb ? 0.36 : t >= 2 && t <= 5 ? 0.36 : 0.5; }
      if (rn > keep) continue; a.push(x, y, z, r() * 6.283); b.push(h, w, t, r());
    }
    const n = a.length / 4, la = [], lb = [], lit = this.litterOn, L = !lit ? null : this.pieces ? [...this.pieces.values()].flatMap((p) => (p.litter ||= this._litterOf(p.trees)).get(key) || []) : this.litter.get(key); if (L) for (let i = 0; i < L.length; i += 7) { if (r() > 0.4 + this.q.dens * 0.6) continue; const x = L[i], z = L[i + 1]; if (!this._land(x, z)) continue; la.push(x, terrainHeight(W, x, z) + (M.at(x, z) ? 0.03 : 0.045), z, L[i + 2]); lb.push(L[i + 3], L[i + 4], L[i + 5], L[i + 6]); }
    c = { lit, ij: [ci, cj], n, a: new Float32Array(a), b: new Float32Array(b), ln: la.length / 4, la: new Float32Array(la), lb: new Float32Array(lb) }; this.cells.set(key, c); return c;
  }
  _land(x, z) {
    const W = this.world; if (this.mask.at(x, z)) return true; if (!inPoly(W.edge, x, z)) return false;
    for (const w of W.water?.bodies || []) if (inPoly(w.poly, x, z)) return false;
    for (const b of W.buildings || []) { const dx = x - b.x, dz = z - b.z, c = Math.cos(b.rotY), s = Math.sin(b.rotY); if (Math.abs(dx * c - dz * s) < b.w / 2 + 0.1 && Math.abs(dx * s + dz * c) < b.d / 2 + 0.1) return false; }
    for (const b of W.supports || []) { const dx = x - b.x, dz = z - b.z, c = Math.cos(b.rotY || 0), s = Math.sin(b.rotY || 0); if (Math.abs(dx * c - dz * s) < b.hw && Math.abs(dx * s + dz * c) < b.hd) return false; }
    return true;
  }
  update(focus, budget = 10) {
    const w = SEAS.wi, au = SEAS.au, sp = SEAS.sp, su = SEAS.su; mf.value.set(Math.max(0, 0.8 * sp + su + 0.3 * au) * SEAS.flora, Math.max(0, au * 1.05 - 0.03) * (1 - G.snow.value), Math.max(0, sp * 1.1 - 0.08), 0.92 * sp + su + 0.95 * au + 0.62 * w);
    this.fall.visible = mf.value.y > 0.02 || mf.value.z > 0.02;
    const lit = this.fall.visible, moved = Math.hypot(focus.x - this.fx, focus.z - this.fz) > 2; U.uFocus.value.set(this.fx, this.fz, 0, this.q.R);
    if (!moved && !this.dirty && lit === this.litterOn) return;
    // new cells grow within the time budget of the frame, nearest first; what is there is put together again a few times a second
    const P = this.perf, ms = P && this.dirty ? P.slice('grass', 2) : 2, t0 = performance.now(); if (P && !moved && ms <= 0) return;
    if (moved) { this.fx = focus.x; this.fz = focus.z; } this.litterOn = lit; this.dirty = false;
    const ci = Math.floor(this.fx / CELL), cj = Math.floor(this.fz / CELL), A = this.A.array, B = this.B.array, max = this.q.max, D = this.q.dens, R = this.q.R; let n = 0;
    for (const [i, j, d] of this.ring) {
      const key = (ci + i) + ',' + (cj + j); let c = this.cells.get(key); if (c && lit && !c.lit) { this.cells.delete(key); c = null; } if (!c) { if (budget-- <= 0 || ms <= 0 || (P && performance.now() - t0 > ms)) { this.dirty = true; continue; } c = this._cell(ci + i, cj + j); }
      const f = D * (d < R * 0.35 ? 1 : d < R * 0.65 ? 0.72 : 0.45), k = Math.min(max - n, Math.ceil(c.n * f)); if (k > 0) { A.set(k === c.n ? c.a : c.a.subarray(0, k * 4), n * 4); B.set(k === c.n ? c.b : c.b.subarray(0, k * 4), n * 4); n += k; }
      if (lit) { const m = Math.min(max - n, c.ln); if (m > 0) { A.set(m === c.ln ? c.la : c.la.subarray(0, m * 4), n * 4); B.set(m === c.ln ? c.lb : c.lb.subarray(0, m * 4), n * 4); n += m; } }
    }
    P?.done('grass', performance.now() - t0); if (this.cells.size > 900) this.cells.clear();
    this.geo.instanceCount = this.count = n; this.A.clearUpdateRanges(); this.B.clearUpdateRanges(); this.A.addUpdateRange(0, n * 4); this.B.addUpdateRange(0, n * 4); this.A.needsUpdate = this.B.needsUpdate = true;
    if (moved || lit) this._falling();
  }
  _falling() {
    const near = this.near ??= []; near.length = 0; for (const t of this.trees) if (Math.hypot(t.x - this.fx, t.z - this.fz) < 32) near.push(t);
    const N = this.q.fall, A = this.FA.array, B = this.FB.array; let n = 0;
    if (near.length) for (let i = 0; i < N; i++) { const t = near[i % near.length], a = i * 2.4, s = (t.scale || 1) * (t.species === 'sapling' ? 0.4 : 1), d = 2.0 * s * Math.sqrt((i * 0.618) % 1), pet = t.species === 'cherry' || t.species === 'apple' ? i % 2 : 0; A.set([t.x + Math.cos(a) * d, terrainHeight(this.world, t.x, t.z), t.z + Math.sin(a) * d, a], n * 4); B.set([4.2 * s, pet ? 0.085 : 0.19, pet ? T.petal : (t.species === 'maple' ? T.leaf2 : T.leaf1) + 16 * (PAL[t.species] ?? 0), (i * 0.7548) % 1], n * 4); n++; }
    this.fgeo.instanceCount = n; this.FA.needsUpdate = this.FB.needsUpdate = true;
  }
  dispose() { this.geo.dispose(); this.fgeo.dispose(); this.mesh.material.dispose(); this.fall.material.dispose(); }
}
