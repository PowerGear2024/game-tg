/** Draws the cars: instanced sections near and far, glass, signs with the number and the last stop. Owner: TRANSPORT. */
import * as THREE from 'three';
import { G, clamp } from '../lib/shared.js';
import { cab, middle, dress, solidMaterial, glassMaterial } from './model.js';
import { localizeKharkiv } from '../ui/citymap-kharkiv.js';

const NEAR = { low: 34, medium: 52, high: 75 }, FAR = { low: 150, medium: 220, high: 300 };
const _m = new THREE.Matrix4(), _s = new THREE.Sphere(), _f = new THREE.Frustum(), _v = new THREE.Vector3();

/** One row for each line and direction: number in the colour of the line, name of the last stop. */
function signs(lines) {
  const rows = lines.length * 2, W = 512, H = 64, c = document.createElement('canvas'); c.width = W; c.height = H * rows; const g = c.getContext('2d');
  lines.forEach((ln, i) => [0, 1].forEach((d) => {
    const raw = ln.stops[d ? 0 : ln.stops.length - 1].name, y = (i * 2 + d) * H, name = localizeKharkiv(null, raw, 'uk') || raw; g.fillStyle = '#14171b'; g.fillRect(0, y, W, H);
    g.fillStyle = ln.color; g.fillRect(6, y + 6, 86, H - 12); g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '800 44px "Trebuchet MS", sans-serif'; g.fillText(ln.n, 49, y + H / 2 + 2);
    g.fillStyle = '#ffb52e'; g.textAlign = 'left'; let px = 40; do { g.font = `700 ${px}px "Trebuchet MS", sans-serif`; px -= 2; } while (g.measureText(name).width > W - 116 && px > 18); g.fillText(name, 106, y + H / 2 + 2);
  }));
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return { t, rows };
}
/** Boards of a cab section: over the windscreen and on both sides over the windows. */
function boards(kind = 'tram') {
  const p = [], u = [], n = [], k = [], q = (a, b, c, d, N, side) => { const V = [a, b, c, d], T = [[0, 0], [1, 0], [1, 1], [0, 1]]; for (const i of [0, 1, 2, 0, 2, 3]) { p.push(...V[i]); u.push(...T[i]); n.push(...N); k.push(side); } };
  if (kind === 'trolley') {
    q([-0.68, 2.24, 2.455], [0.68, 2.24, 2.455], [0.68, 2.46, 2.415], [-0.68, 2.46, 2.415], [0, 0.16, 0.99], 4);
    q([1.225, 2.22, 0.95], [1.225, 2.22, -0.52], [1.205, 2.4, -0.52], [1.205, 2.4, 0.95], [1, 0.1, 0], 2); q([-1.225, 2.22, -0.52], [-1.225, 2.22, 0.95], [-1.205, 2.4, 0.95], [-1.205, 2.4, -0.52], [-1, 0.1, 0], 3);
  } else {
    q([-0.56, 2.2, 2.24], [0.56, 2.2, 2.24], [0.56, 2.4, 2.17], [-0.56, 2.4, 2.17], [0, 0.3, 0.95], 4);
    q([1.19, 2.2, 0.98], [1.19, 2.2, -0.5], [1.155, 2.38, -0.5], [1.155, 2.38, 0.98], [1, 0.2, 0], 2); q([-1.19, 2.2, -0.5], [-1.19, 2.2, 0.98], [-1.155, 2.38, 0.98], [-1.155, 2.38, -0.5], [-1, 0.2, 0], 3);
  }
  const g = new THREE.BufferGeometry(), set = (a, b, c) => g.setAttribute(a, new THREE.Float32BufferAttribute(b, c)); set('position', p, 3); set('uv', u, 2); set('normal', n, 3); set('aK', k, 1); return g;
}

export class Trams {
  constructor(ctx, net, lines, kind = 'tram') {
    this.ctx = ctx; this.group = new THREE.Group(); this.group.name = 'trams'; const n = net.cars.length, C = dress(kind, cab), M = dress(kind, middle), solid = (this.solid = solidMaterial()), glass = (this.glass = glassMaterial());
    const make = (geo, mat, count, name, shadow) => { const g = geo, a = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aCar', a); const o = new THREE.InstancedMesh(g, mat, count); o.instanceMatrix.setUsage(THREE.DynamicDrawUsage); o.name = name; o.frustumCulled = false; o.castShadow = o.receiveShadow = shadow; o.count = 0; o.visible = false; o.car = a; this.group.add(o); return o; };
    this.near = [make(C.near, solid, n * 2, 'tram cab', true), make(M.near, solid, n, 'tram middle', true)];
    this.panes = [make(C.glass, glass, n * 2, 'tram cab glass', false), make(M.glass, glass, n, 'tram middle glass', false)];
    this.far = [make(C.far, solid, n * 2, 'tram cab far', false), make(M.far, solid, n, 'tram middle far', false)];
    for (const o of this.panes) o.renderOrder = 3;
    const { t, rows } = signs(lines), mat = new THREE.MeshBasicMaterial({ map: t });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = 'attribute float aK; attribute vec4 aCar;\n' + sh.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>\n vMapUv.y = 1.0 - (aCar.y + 1.0 - uv.y) / ${rows.toFixed(1)};`)
        .replace('#include <project_vertex>', '{ int c = int(aCar.x + 0.5), b = c - 1, k = int(aK + 0.5); if (c > 0 && ((k == 2 && (b & 2) != 0) || (k == 3 && (b & 4) != 0) || (k == 4 && (b & 8) != 0))) transformed = vec3(0.0, 1.0, 0.0); }\n#include <project_vertex>');
    };
    mat.customProgramCacheKey = () => `tramsign${rows}`; this.sign = make(boards(kind), mat, n * 2, 'tram signs', false); this.signMat = mat;
    this.tris = Object.fromEntries([['near', this.near], ['panes', this.panes], ['far', this.far]].map(([k, [a, b]]) => [k, (a.geometry.attributes.position.count * 2 + b.geometry.attributes.position.count) / 3]));
  }
  /** cars: [{x,y,z,frames:[{x,z,ux,uz,y0,y1}x3],open:[left,right],lead,row,cut}] ; cut = null or [cut of every section] */
  draw(cars) {
    const cam = this.ctx.camera, q = this.ctx.quality, N = this.nearM ?? NEAR[q] ?? 52, F = FAR[q] || 220, all = [...this.near, ...this.panes, ...this.far, this.sign]; for (const o of all) o.count = 0;
    _f.setFromProjectionMatrix(_m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)); this.shown = 0;
    for (const c of cars) {
      const d = _v.set(c.x, c.y + 1.5, c.z).distanceTo(cam.position); c.far = d; if (d > F && !c.metro) continue; _s.center.copy(_v); _s.radius = 8.5; if (d > 26 && !_f.intersectsSphere(_s)) continue; this.shown++;
      for (let i = 0; i < 3; i++) {
        const f = c.frames[i], dy = f.y1 - f.y0, flip = i === 0 ? -1 : 1, sl = dy / Math.hypot(4.8, dy), cs = Math.sqrt(1 - sl * sl), ux = f.ux * flip, uz = f.uz * flip, sy = sl * flip, mid = i === 1 ? 1 : 0;
        // columns: left, up, along
        _m.set(uz, -ux * sy, ux * cs, f.x, 0, cs, sy, (f.y0 + f.y1) / 2, -ux, -uz * sy, uz * cs, f.z, 0, 0, 0, 1);
        const put = (o, a, b, e, g) => { const k = o.count++; o.setMatrixAt(k, _m); o.car.setXYZW(k, a, b, e, g); }, cut = c.cut ? c.cut[i] : 0, L = flip > 0 ? c.open[0] : c.open[1], R = flip > 0 ? c.open[1] : c.open[0], lead = c.lead * flip;
        if (d < N) { put(this.near[mid], cut, L, R, lead); put(this.panes[mid], cut, L, R, lead); } else put(this.far[mid], 0, L, R, lead);
        if (!mid && d < N * 1.6 && (!c.metro || c.nth === 0 && i === 2)) put(this.sign, cut, c.row, 0, 0);
      }
    }
    for (const o of all) { o.visible = o.count > 0; if (o.count) { o.instanceMatrix.needsUpdate = true; o.car.needsUpdate = true; } }
    this.signMat.color.setScalar(clamp(0.72 + G.lamps.value * 0.5, 0, 1.2));
  }
}
