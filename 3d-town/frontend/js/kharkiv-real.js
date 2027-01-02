// @ts-check
/**
 * Lazy 1:1 Real-Scale Kharkiv district renderer (`shared/kharkiv_real_1to1.json`).
 * Stands east of the playable city (`x >= 1885`, Freedom Square 1:1 at 3693, -35).
 * Streams 128 m cells with windowed procedural facades, 9 multi-part iconic landmarks,
 * 2,454 real roads (+Y upward), 183 rivers, 155 parks, 1,185 railways, 30 Metro pylons,
 * seasonal trees, and local building colliders. Zero draw calls while in the main city.
 */
import * as THREE from 'three';
import { G } from './lib/shared.js';
import { faces, inset, middle } from './buildings/roofs.js';

const CELL = 128;
const VIEW_R = 560;
const SOLID_R = 200;

const SEASON_GROUND = { spring: 0x95b874, summer: 0x86a868, autumn: 0xa89668, winter: 0xdce6f2 };
const SEASON_PARK = { spring: 0x6ea655, summer: 0x568d44, autumn: 0x9c8e4b, winter: 0xd5e1ef };
const SEASON_WATER = { spring: 0x3e88c2, summer: 0x3880ba, autumn: 0x4d7fa3, winter: 0xa9c4dc };
const SEASON_CROWN = {
  spring: [0x6ead52, 0x84c260, 0x99cc6b, 0x5c9b46],
  summer: [0x3f7e32, 0x4f913d, 0x5e9e42, 0x366d2c],
  autumn: [0xd47b2a, 0xc95a2a, 0xe0a233, 0x8f9c3e],
  winter: [0xd8e4f2, 0xc8d7e8, 0xe5edf7, 0xb8c8dc],
};
const METRO_HEX = { red: 0xd93829, blue: 0x2563eb, green: 0x16a34a };

/** @param {number[]} flat */
function toPairs(flat) {
  /** @type {Array<[number, number]>} */
  const out = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push([flat[i], flat[i + 1]]);
  return out;
}

/** @param {Array<[number, number]>} p */
function area2(p) {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s;
}

const tmpC = new THREE.Color();
/** @param {string | undefined} hex @param {string} fb */
function rgbOf(hex, fb, shade = 1) {
  try { tmpC.set(hex || fb); } catch { tmpC.set(fb); }
  return [tmpC.r * shade, tmpC.g * shade, tmpC.b * shade];
}

/**
 * Push a flat ribbon quad whose triangle normal is guaranteed `+Y` upward:
 * `(v1 - v0) x (v2 - v0)` has positive `y`.
 */
function pushRibbon(pos, nor, col, idx, pts, hw, y, c) {
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 0.05) continue;
    const nx = (-(b[1] - a[1]) / l) * hw;
    const nz = ((b[0] - a[0]) / l) * hw;
    const s = pos.length / 3;
    pos.push(
      a[0] - nx, y, a[1] - nz,
      a[0] + nx, y, a[1] + nz,
      b[0] + nx, y, b[1] + nz,
      b[0] - nx, y, b[1] - nz,
    );
    for (let k = 0; k < 4; k++) {
      nor.push(0, 1, 0);
      col.push(c[0], c[1], c[2]);
    }
    idx.push(s, s + 1, s + 2, s, s + 2, s + 3);
  }
}

function makeSimpleGeo(pos, nor, col, idx) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

function makeBuildingMat() {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { gSnow: G.snow, gLamps: G.lamps });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aWin;\nvarying vec4 vWin;\nvarying vec3 vRn2;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWin = aWin;\nvRn2 = normal;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float gSnow;
uniform float gLamps;
varying vec4 vWin;
varying vec3 vRn2;
float krH21(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1030));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x * 7.3);
}
vec3 krGlow;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
krGlow = vec3(0.0);
if (vRn2.y > 0.35) {
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.91, 0.97), smoothstep(0.08, 0.65, gSnow) * 0.92);
} else if (vWin.z > 0.5 && vWin.y > 0.05) {
  vec2 q = vec2(vWin.x / vWin.z, vWin.y / 3.2);
  vec2 id = floor(q);
  vec2 f = fract(q);
  vec2 aa = clamp(fwidth(q) * 0.75, vec2(0.002), vec2(0.45));
  float w = 0.24;
  vec2 e = smoothstep(vec2(0.5 - w, 0.28) - aa, vec2(0.5 - w, 0.28) + aa, f)
         * (1.0 - smoothstep(vec2(0.5 + w, 0.78) - aa, vec2(0.5 + w, 0.78) + aa, f));
  float k = mix(e.x * e.y, w * 2.0 * 0.5, smoothstep(0.35, 0.9, max(aa.x, aa.y) * 2.0));
  if (vWin.y > vWin.w - 0.3) k = 0.0;
  float lit = step(0.52, krH21(id + 0.5)) * gLamps;
  diffuseColor.rgb *= 0.94 + 0.06 * step(0.12, f.y);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.1, 0.14, 0.2), k * 0.86);
  krGlow = vec3(1.0, 0.64, 0.28) * k * lit * 0.85;
}`,
      )
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += krGlow;');
  };
  m.customProgramCacheKey = () => 'kharkiv-real-1to1-v1';
  return m;
}

class MeshAcc {
  constructor() {
    /** @type {number[]} */ this.pos = [];
    /** @type {number[]} */ this.nor = [];
    /** @type {number[]} */ this.col = [];
    /** @type {number[]} */ this.win = [];
    /** @type {number[]} */ this.idx = [];
  }
  v(p, n, c, w) {
    this.pos.push(p[0], p[1], p[2]);
    this.nor.push(n[0], n[1], n[2]);
    this.col.push(c[0], c[1], c[2]);
    this.win.push(w[0], w[1], w[2], w[3]);
    return this.pos.length / 3 - 1;
  }
  q(p0, p1, p2, p3, n, c, w0, w1, w2, w3) {
    const a = this.v(p0, n, c, w0), b = this.v(p1, n, c, w1), d = this.v(p2, n, c, w2), e = this.v(p3, n, c, w3);
    this.idx.push(a, b, d, a, d, e);
  }
  face(pts, norms, c) {
    if (pts.length < 3) return;
    let fn = [0, 1, 0];
    if (!norms) {
      const u = [pts[1][0] - pts[0][0], pts[1][1] - pts[0][1], pts[1][2] - pts[0][2]];
      const v = [pts[2][0] - pts[0][0], pts[2][1] - pts[0][1], pts[2][2] - pts[0][2]];
      const gx = u[1] * v[2] - u[2] * v[1], gy = u[2] * v[0] - u[0] * v[2], gz = u[0] * v[1] - u[1] * v[0];
      const gl = Math.hypot(gx, gy, gz) || 1;
      fn = [gx / gl, gy / gl, gz / gl];
    }
    const base = pts.map((p, i) => this.v(p, norms ? norms[i] : fn, c, [0, 0, 0, 0]));
    for (let i = 2; i < base.length; i++) this.idx.push(base[0], base[i - 1], base[i]);
  }
  cap(poly, holes, y, c, up = 1) {
    const toV = (p) => p.map(([x, z]) => new THREE.Vector2(x, z));
    const tris = THREE.ShapeUtils.triangulateShape(toV(poly), holes.map(toV));
    const all = [poly, ...holes].flat();
    const base = all.map(([x, z]) => this.v([x, y, z], [0, up, 0], c, [0, 0, 0, 0]));
    for (const [a, b, d] of tris) {
      const A = all[a], B = all[b], D = all[d];
      const cross = (B[1] - A[1]) * (D[0] - A[0]) - (B[0] - A[0]) * (D[1] - A[1]);
      if ((cross > 0) === (up > 0)) this.idx.push(base[a], base[b], base[d]);
      else this.idx.push(base[a], base[d], base[b]);
    }
  }
  walls(ring, y0, y1, c, bayW, withWin) {
    const h = y1 - y0;
    const z4 = [0, 0, 0, 0];
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], e = ring[(i + 1) % ring.length];
      const W = Math.hypot(e[0] - a[0], e[1] - a[1]);
      if (W < 0.08) continue;
      const ux = (e[0] - a[0]) / W, uz = (e[1] - a[1]) / W;
      const n = [-uz, 0, ux];
      const bays = withWin ? Math.floor((W - 0.6) / bayW) : 0;
      const step = bays > 0 ? W / bays : 0;
      this.q([a[0], y0, a[1]], [e[0], y0, e[1]], [e[0], y1, e[1]], [a[0], y1, a[1]], n, c, [0, 0, step, h], [W, 0, step, h], [W, h, step, h], [0, h, step, h]);
    }
    void z4;
  }
  box(cx, y0, cz, hw, hh, hd, c) {
    const x0 = cx - hw, x1 = cx + hw, y1 = y0 + hh, z0 = cz - hd, z1 = cz + hd, z = [0, 0, 0, 0];
    this.q([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], c, z, z, z, z);
    this.q([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], c, z, z, z, z);
    this.q([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], c, z, z, z, z);
    this.q([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], c, z, z, z, z);
    this.q([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], c, z, z, z, z);
  }
  toGeo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aWin', new THREE.Float32BufferAttribute(this.win, 4));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

export class KharkivReal1to1 {
  /** @param {any} ctx */
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.group.name = 'kharkiv-real-1to1';
    this.group.visible = false;
    this.buildingMat = makeBuildingMat();
    this.groundMat = new THREE.MeshLambertMaterial({ color: SEASON_GROUND.summer });
    this.parkMat = new THREE.MeshLambertMaterial({ color: SEASON_PARK.summer });
    this.plazaMat = new THREE.MeshLambertMaterial({ color: 0xcfc3ae });
    this.waterMat = new THREE.MeshLambertMaterial({ color: SEASON_WATER.summer });
    this.roadMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.riverMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.railMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.trunkMat = new THREE.MeshLambertMaterial({ color: 0x6b4f38 });
    this.crownMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    this.trunkGeo = new THREE.CylinderGeometry(0.28, 0.42, 4.8, 6).translate(0, 2.4, 0);
    this.crownGeo = new THREE.IcosahedronGeometry(3.5, 1).scale(1, 1.15, 1).translate(0, 7.2, 0);

    this.season = 'summer';
    this.ready = false;
    this.loading = false;
    this.data = null;
    /** @type {Map<string, any>} */ this.cells = new Map();
    /** @type {Map<string, THREE.Group>} */ this.live = new Map();
    /** @type {Set<string>} */ this.solid = new Set();
    this._t = 0;
    this._baseY = 0;
  }

  async ensureLoaded() {
    if (this.ready || this.loading) return;
    this.loading = true;
    try {
      const res = await fetch('/shared/kharkiv_real_1to1.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const d = await res.json();
      this.data = d;
      this._baseY = Number(d.meta?.y || 0);
      this._buildStatic(d);
      this._indexCells(d);
      this.ready = true;
    } catch (e) {
      console.error('[kharkiv-real] load failed:', e);
    } finally {
      this.loading = false;
    }
  }

  _buildStatic(d) {
    const y = this._baseY;
    const [x0, z0, x1, z1] = d.meta.bounds;
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(x1 - x0 + 900, z1 - z0 + 900).rotateX(-Math.PI / 2),
      this.groundMat,
    );
    ground.position.set((x0 + x1) / 2, y - 0.06, (z0 + z1) / 2);
    ground.receiveShadow = true;
    this.group.add(ground);

    const addAreas = (list, dy, mat) => {
      const pos = [], nor = [], col = [], idx = [];
      for (const flat of list || []) {
        const poly = toPairs(flat);
        if (poly.length < 3) continue;
        const tris = THREE.ShapeUtils.triangulateShape(poly.map(([px, pz]) => new THREE.Vector2(px, pz)), []);
        const s = pos.length / 3;
        for (const [px, pz] of poly) { pos.push(px, y + dy, pz); nor.push(0, 1, 0); col.push(1, 1, 1); }
        for (const [a, b, c] of tris) {
          const A = poly[a], B = poly[b], D = poly[c];
          const cross = (B[1] - A[1]) * (D[0] - A[0]) - (B[0] - A[0]) * (D[1] - A[1]);
          if (cross > 0) idx.push(s + a, s + b, s + c); else idx.push(s + a, s + c, s + b);
        }
      }
      if (idx.length) this.group.add(new THREE.Mesh(makeSimpleGeo(pos, nor, col, idx), mat));
    };

    addAreas(d.parks, 0.015, this.parkMat);
    addAreas(d.water, 0.03, this.waterMat);
    addAreas(d.plazas, 0.055, this.plazaMat);

    // Rivers (+Y upward)
    {
      const pos = [], nor = [], col = [], idx = [];
      const bank = rgbOf('#a89e89', '#a89e89'), wat = rgbOf('#3a82ba', '#3a82ba');
      for (const [w, flat] of d.rivers || []) {
        const pts = toPairs(flat);
        if (pts.length < 2) continue;
        pushRibbon(pos, nor, col, idx, pts, w * 0.5 + 4, y + 0.025, bank);
        pushRibbon(pos, nor, col, idx, pts, w * 0.5, y + 0.042, wat);
      }
      if (idx.length) this.group.add(new THREE.Mesh(makeSimpleGeo(pos, nor, col, idx), this.riverMat));
    }

    // Railways (+Y upward)
    {
      const pos = [], nor = [], col = [], idx = [];
      const bal = rgbOf('#7c7366', '#7c7366'), steel = rgbOf('#393e44', '#393e44');
      for (const flat of d.railways || []) {
        const pts = toPairs(flat);
        if (pts.length < 2) continue;
        pushRibbon(pos, nor, col, idx, pts, 3.0, y + 0.06, bal);
        pushRibbon(pos, nor, col, idx, pts, 1.0, y + 0.082, steel);
      }
      if (idx.length) this.group.add(new THREE.Mesh(makeSimpleGeo(pos, nor, col, idx), this.railMat));
    }

    // Roads + sidewalks (+Y upward)
    {
      const pos = [], nor = [], col = [], idx = [];
      const side = rgbOf('#c6beb0', '#c6beb0');
      for (const [cls, w, flat] of d.roads || []) {
        const pts = toPairs(flat);
        if (pts.length < 2) continue;
        const hw = Math.max(2.5, w * 0.5);
        const major = cls === 'trunk' || cls === 'primary' || cls === 'secondary';
        const isPath = cls === 'footway' || cls === 'pedestrian';
        if (major) pushRibbon(pos, nor, col, idx, pts, hw + 3.0, y + 0.05, side);
        const hex = isPath ? '#cec3af' : cls === 'trunk' || cls === 'primary' ? '#484d54' : cls === 'secondary' ? '#52575e' : '#60666e';
        pushRibbon(pos, nor, col, idx, pts, hw, y + (isPath ? 0.095 : major ? 0.09 : 0.075), rgbOf(hex, '#585d64'));
      }
      if (idx.length) this.group.add(new THREE.Mesh(makeSimpleGeo(pos, nor, col, idx), this.roadMat));
    }

    // 30 Metro station pylons
    if (d.metro?.length) {
      const mg = new THREE.Group();
      const poleGeo = new THREE.CylinderGeometry(0.55, 0.7, 11, 8).translate(0, 5.5, 0);
      const capGeo = new THREE.BoxGeometry(3.8, 3.0, 1.2).translate(0, 11.8, 0);
      const poleMat = new THREE.MeshLambertMaterial({ color: 0x242c38 });
      for (const [mx, mz, line] of d.metro) {
        const pole = new THREE.Mesh(poleGeo, poleMat);
        const cap = new THREE.Mesh(capGeo, new THREE.MeshBasicMaterial({ color: METRO_HEX[line] || METRO_HEX.red }));
        pole.position.set(mx, y, mz);
        cap.position.set(mx, y, mz);
        mg.add(pole, cap);
      }
      this.group.add(mg);
    }

    // Build all 9 multi-part iconic 1:1 landmarks once (always visible inside real zone)
    const A = new MeshAcc();
    for (const lm of d.landmarks3d || []) {
      const sac = Boolean(lm.sac);
      if (lm.body) {
        const poly = area2(lm.poly) > 0 ? [...lm.poly].reverse() : lm.poly;
        const holes = (lm.holes || []).map((h) => (area2(h) < 0 ? [...h].reverse() : h));
        const wc = rgbOf(lm.wall, '#dfd2b5');
        A.walls(poly, y, y + 24, wc, 3.2, true);
        for (const h of holes) A.walls(h, y, y + 24, wc, 3.2, true);
        A.cap(poly, holes, y + 24, rgbOf('#636b6e', '#636b6e'), 1);
      }
      for (const p of lm.parts || []) {
        const poly = area2(p.poly) > 0 ? [...p.poly].reverse() : p.poly;
        const wc = rgbOf(p.w, '#e4decb');
        const rc = rgbOf(p.rc, p.r === 'flat' ? '#75787b' : '#5e656a');
        A.walls(poly, y + p.y0, y + p.y1, wc, 3.1, !p.m && !sac);
        const rf = p.rh > 0 ? faces(p.r, poly, y + p.y1, p.rh, true) : null;
        if (rf) for (const [pts, norms] of rf) A.face(pts, norms, rc);
        else if (p.r === 'hip' && p.rh > 0) {
          const inner = inset(poly, 4.0);
          if (inner && Math.abs(area2(inner)) > 4) {
            for (let i = 0; i < poly.length; i++) {
              const j = (i + 1) % poly.length;
              A.face([[poly[i][0], y + p.y1, poly[i][1]], [poly[j][0], y + p.y1, poly[j][1]], [inner[j][0], y + p.y1 + p.rh, inner[j][1]], [inner[i][0], y + p.y1 + p.rh, inner[i][1]]], null, rc);
            }
            A.cap(inner, [], y + p.y1 + p.rh, rc, 1);
          } else A.cap(poly, [], y + p.y1, rc, 1);
        } else A.cap(poly, [], y + p.y1, rc, 1);
        if (sac && p.rh > 0 && /dome|onion|cone/.test(p.r || '')) {
          const c = middle(poly);
          const gold = rgbOf('#e5be48', '#e5be48');
          A.box(c[0], y + p.y1 + p.rh - 0.1, c[1], 0.22, 4.2, 0.22, gold);
          A.box(c[0], y + p.y1 + p.rh + 2.4, c[1], 1.25, 0.25, 0.22, gold);
        }
      }
    }
    if (A.idx.length) this.group.add(new THREE.Mesh(A.toGeo(), this.buildingMat));
  }

  _indexCells(d) {
    const get = (k) => {
      let c = this.cells.get(k);
      if (!c) this.cells.set(k, (c = { buildings: [], trees: [] }));
      return c;
    };
    for (const b of d.buildings || []) get(`${Math.floor(b[0] / CELL)}:${Math.floor(b[1] / CELL)}`).buildings.push(b);
    for (const t of d.trees || []) get(`${Math.floor(t[0] / CELL)}:${Math.floor(t[1] / CELL)}`).trees.push(t);
  }

  _paintCrowns(crowns, seed) {
    const pal = SEASON_CROWN[this.season] || SEASON_CROWN.summer;
    const c = new THREE.Color();
    for (let i = 0; i < crowns.count; i++) {
      c.setHex(pal[(i + seed) % pal.length]);
      crowns.setColorAt(i, c);
    }
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
  }

  _mountCell(k, cx, cz) {
    const cell = this.cells.get(k);
    if (!cell || this.live.has(k)) return;
    const g = new THREE.Group();
    g.name = `kr-cell-${k}`;
    const y = this._baseY;

    if (cell.buildings.length) {
      const A = new MeshAcc();
      for (const [bx, bz, bw, bd, bh, wc, rc] of cell.buildings) {
        const hw = bw * 0.5, hd = bd * 0.5;
        const poly = [[bx - hw, bz - hd], [bx - hw, bz + hd], [bx + hw, bz + hd], [bx + hw, bz - hd]];
        A.walls(poly, y, y + bh, rgbOf(wc, '#ded5c2'), 3.2, true);
        A.cap(poly, [], y + bh, rgbOf(rc, '#686d73'), 1);
      }
      g.add(new THREE.Mesh(A.toGeo(), this.buildingMat));
    }

    if (cell.trees.length) {
      const trunks = new THREE.InstancedMesh(this.trunkGeo, this.trunkMat, cell.trees.length);
      const crowns = new THREE.InstancedMesh(this.crownGeo, this.crownMat, cell.trees.length);
      crowns.name = 'kr-crowns';
      const dum = new THREE.Object3D();
      for (let i = 0; i < cell.trees.length; i++) {
        const [tx, tz, sc] = cell.trees[i];
        dum.position.set(tx, y, tz);
        dum.scale.setScalar(sc);
        dum.rotation.y = (i * 1.7) % 6.283;
        dum.updateMatrix();
        trunks.setMatrixAt(i, dum.matrix);
        crowns.setMatrixAt(i, dum.matrix);
      }
      trunks.instanceMatrix.needsUpdate = true;
      crowns.instanceMatrix.needsUpdate = true;
      this._paintCrowns(crowns, Math.abs(cx * 7 + cz * 13));
      g.add(trunks, crowns);
    }

    this.group.add(g);
    this.live.set(k, g);
  }

  _dropCell(k) {
    const g = this.live.get(k);
    if (!g) return;
    this.group.remove(g);
    g.traverse((o) => { if (o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh)) o.geometry.dispose(); });
    this.live.delete(k);
    if (this.solid.delete(k)) this.ctx.physics?.dropArea?.(`kr:${k}`);
  }

  setClock(c) {
    const s = c?.season;
    if (!s || !SEASON_GROUND[s] || s === this.season) return;
    this.season = s;
    this.groundMat.color.setHex(SEASON_GROUND[s]);
    this.parkMat.color.setHex(SEASON_PARK[s]);
    this.waterMat.color.setHex(SEASON_WATER[s]);
    for (const [k, g] of this.live) {
      const crowns = g.getObjectByName('kr-crowns');
      if (crowns instanceof THREE.InstancedMesh) this._paintCrowns(crowns, k.length * 5);
    }
  }

  /** @param {number} dt */
  update(dt) {
    if (!this.ready || !this.group.visible) return;
    this._t -= dt;
    if (this._t > 0) return;
    this._t = 0.25;
    const f = this.ctx.focus || this.ctx.camera?.position;
    if (!f) return;
    const pcx = Math.floor(f.x / CELL), pcz = Math.floor(f.z / CELL);
    const vr = Math.ceil(VIEW_R / CELL);
    const want = new Set();
    for (let dz = -vr; dz <= vr; dz++) {
      for (let dx = -vr; dx <= vr; dx++) {
        const cx = pcx + dx, cz = pcz + dz;
        const d = Math.hypot((cx + 0.5) * CELL - f.x, (cz + 0.5) * CELL - f.z);
        if (d > VIEW_R) continue;
        const k = `${cx}:${cz}`;
        if (!this.cells.has(k)) continue;
        want.add(k);
        if (!this.live.has(k)) this._mountCell(k, cx, cz);
        if (d <= SOLID_R && !this.solid.has(k)) {
          const cell = this.cells.get(k);
          const cols = cell.buildings.map(([bx, bz, bw, bd, bh], i) => ({
            id: `krb_${k}_${i}`, t: 'b', x: bx, z: bz, hw: bw * 0.5, hd: bd * 0.5, rotY: 0,
            y0: this._baseY - 1, y1: this._baseY + bh, tag: 'house', surf: 'stone', mass: 0,
          }));
          if (cols.length) this.ctx.physics?.addArea?.({ id: `kr:${k}`, colliders: cols });
          this.solid.add(k);
        } else if (d > SOLID_R + 30 && this.solid.delete(k)) {
          this.ctx.physics?.dropArea?.(`kr:${k}`);
        }
      }
    }
    for (const k of [...this.live.keys()]) if (!want.has(k)) this._dropCell(k);
  }

  dispose() {
    for (const k of [...this.live.keys()]) this._dropCell(k);
    this.group.traverse((o) => { if (o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh)) o.geometry.dispose(); });
    this.buildingMat.dispose();
    this.groundMat.dispose();
    this.parkMat.dispose();
    this.plazaMat.dispose();
    this.waterMat.dispose();
    this.roadMat.dispose();
    this.riverMat.dispose();
    this.railMat.dispose();
    this.trunkMat.dispose();
    this.crownMat.dispose();
    this.trunkGeo.dispose();
    this.crownGeo.dispose();
  }
}
