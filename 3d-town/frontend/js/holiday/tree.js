/**
 * The New Year tree. TreeModel = geometry built once, in small steps (`yield`); Tree = one standing tree: place, scale and level of detail.
 * Scale 1 = 11.3 m with the star, 3.2 m of ground (the tree of the old quarter); the tree of Freedom Square is the same model, larger.
 * Triangles by level: full ~82k, near ~24k, lite ~9k, far ~2.8k.
 */
import * as THREE from 'three';
import { G, rng, clamp } from '../lib/shared.js';
import { BOT, TOP, crownR, skeleton, foliageSteps, foliageMaterial, foliageDepth, needleData, setNeedles, HU } from './foliage.js';
import { Kit, toyMaterial, TOYS, present, starGeo } from './toys.js';
import { Balls, Bulbs, ballData, bulbData } from './lights.js';
import { once } from '../perf/bake.js';

const WARM = new THREE.Color('#ffb04a'), BC = [new THREE.Color('#ff2a18'), new THREE.Color('#19e04a'), new THREE.Color('#2a6bff')], AMBER = new THREE.Color('#ffa01e');
const GLASS = ['#c00f1e', '#c00f1e', '#c00f1e', '#e2a02a', '#e2a02a', '#e2a02a', '#cfd6e0', '#1d5fc2', '#0f7a3c', '#7a2a9a', '#d8588a', '#1f9aa8'].map((c) => new THREE.Color(c));

const order = (l) => l.map((b, i) => [(i * 0.6180339) % 1, b]).sort((a, b) => a[0] - b[0]).map((q) => q[1]); // any prefix is an even thinning
const flat = (g) => { if (!g.boundingSphere) g.computeBoundingSphere(); const s = g.boundingSphere; return { at: Object.entries(g.attributes).map(([k, a]) => [k, a.array, a.itemSize, a.normalized]), index: g.index.array, ball: [s.center.x, s.center.y, s.center.z, s.radius], userData: g.userData }; };
const solid = (d) => { const g = new THREE.BufferGeometry(); for (const [k, a, n, norm] of d.at) g.setAttribute(k, new THREE.BufferAttribute(a, n, norm)); g.setIndex(new THREE.BufferAttribute(d.index, 1)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(...d.ball.slice(0, 3)), d.ball[3]); g.userData = d.userData; return g; };
/** Everything of the tree that is only numbers; runs in the second thread (perf/bake.js). */
export function* treeData() { return yield* new TreeModel().data(); }
export class TreeModel {
  constructor() { this.ready = false; }
  /** atOnce: nobody can wait for a second thread (previews without a queue). */
  * build(atOnce = false) {
    let d = null; if (!atOnce) { let r; once('holiday/tree.js', 'treeData').then((v) => { r = v || null; }, () => { r = null; }); while (r === undefined) yield 'wait'; d = r; }
    d ||= yield* this.data(); yield; setNeedles(d.needles); this.mat = foliageMaterial(); this.depth = foliageDepth(); yield; for (const k of ['far', 'lite', 'near', 'full', 'toys']) this[k] = solid(d[k]); Object.assign(this, d.n); yield;
    this.toyMat = toyMaterial(0.6); this.balls = new Balls(d.balls); yield; this.bulbM = new Bulbs(d.bulbs); this.bulbs = { length: d.bulbs.n }; this.ready = true; return this;
  }
  * data() {
    const R = rng('newyear-2027'), V3 = THREE.Vector3; this.bulbs = [];
    const sk = this.sk = skeleton();
    const tips = sk.map((b) => ({ b, t: b.at(0.97), m: b.at(0.8) }));
    const near = (p, max) => { let best = null, bd = max * max; for (const q of tips) { if (Math.abs(q.t.y - p.y) > max) continue; const d = q.t.distanceToSquared(p); if (d < bd) { bd = d; best = q; } } return best; };

    // --- garlands: two warm spirals and three coloured ones, resting on the branches
    yield; const kit = new Kit(), wires = [];
    const spiral = (turns, phase, step, r, pick, strand, y0, y1, lift) => {
      const pts = [], p = new V3(), len = []; let L = 0; const N = 1400;
      for (let i = 0; i <= N; i++) { const t = i / N, k = 1 - Math.pow(1 - t, 1.55), y = y0 + (y1 - y0) * k, a = phase + turns * Math.PI * 2 * t, rr = crownR(y) * 0.985; p.set(Math.cos(a) * rr, y, Math.sin(a) * rr); const q = near(p, 0.6); if (q) { const w = 0.85 * (1 - Math.sqrt(q.t.distanceToSquared(p)) / 0.6); p.lerp(q.t, w); } else { p.x *= 0.95; p.z *= 0.95; } p.y += lift; pts.push(p.clone()); }
      for (let q = 0; q < 3; q++) for (let i = 1; i < N; i++) pts[i].lerp(new V3().addVectors(pts[i - 1], pts[i + 1]).multiplyScalar(0.5), 0.6);
      for (let i = 1; i <= N; i++) { L += pts[i].distanceTo(pts[i - 1]); len.push(L); }
      let next = 0, n = 0; for (let i = 0; i < N; i++) if (len[i] >= next) { next += step; const c = pick(n), out = new V3(pts[i].x, 0, pts[i].z).normalize(), o = R.range(0.02, 0.07); this.bulbs.push({ p: [pts[i].x + out.x * o, pts[i].y + R.range(-0.045, 0.03), pts[i].z + out.z * o], r: r * R.range(0.92, 1.08), c: c.c, u: len[i] / L, s: c.s }); n++; }
      wires.push(pts.filter((_, i) => i % 14 === 0));
    };
    spiral(12, 0, 0.155, 0.0165, () => ({ c: WARM, s: 3 }), 3, BOT + 0.12, TOP - 0.15, 0.03); spiral(12, Math.PI, 0.155, 0.0165, () => ({ c: WARM, s: 3 }), 3, BOT + 0.25, TOP - 0.2, 0.03);
    yield; spiral(8.5, 1.1, 0.25, 0.027, (n) => { const i = n % 4; return i < 3 ? { c: BC[i], s: i } : { c: AMBER, s: 0 }; }, 0, BOT + 0.05, TOP - 0.3, 0.05); yield; spiral(-8.5, 2.3, 0.27, 0.027, (n) => { const i = (n * 3 + 1) % 4; return i < 3 ? { c: BC[i], s: i } : { c: AMBER, s: 1 }; }, 0, BOT + 0.2, TOP - 0.5, 0.05);

    // --- light the garlands throw on everything around them
    const cell = 0.55, grid = new Map(), key = (x, y, z) => ((x + 64) << 14) | ((y + 8) << 7) | (z + 64); for (const b of this.bulbs) { const k = key(Math.floor(b.p[0] / cell), Math.floor(b.p[1] / cell), Math.floor(b.p[2] / cell)); let l = grid.get(k); if (!l) grid.set(k, (l = [])); l.push(b); }
    const glow = this.glowAt = (x, y, z, o) => {
      o[0] = o[1] = o[2] = o[3] = 0; const X = Math.floor(x / cell), Y = Math.floor(y / cell), Z = Math.floor(z / cell);
      for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) { const l = grid.get(key(X + i, Y + j, Z + k)); if (l) for (const b of l) { const dx = b.p[0] - x, dy = b.p[1] - y, dz = b.p[2] - z, d = dx * dx + dy * dy + dz * dz; if (d > 0.3) continue; const f = (1 - d / 0.3) ** 2 / (d * 22 + 0.32); if (b.s === 3) o[3] += f * 0.19; else { o[0] += b.c.r * f * 0.36; o[1] += b.c.g * f * 0.36; o[2] += b.c.b * f * 0.36; } } }
      for (let i = 0; i < 4; i++) o[i] = Math.sqrt(clamp(o[i], 0, 1));
    };
    const g4 = [0, 0, 0, 0], glowRGB = (x, y, z) => { glow(x, y, z, g4); const w = g4[3] * g4[3]; return [g4[0] * g4[0] + w, g4[1] * g4[1] + w * 0.6, g4[2] * g4[2] + w * 0.24]; };

    // --- needles
    yield; const needles = yield* needleData(); yield;
    this.far = yield* foliageSteps(skeleton('spruce-far', 0.28), { dens: 0.1, size: 3.0, shell: 2.0, glow, seed: 'horizon' }); this.lite = yield* foliageSteps(skeleton('spruce', 0.42), { dens: 0.25, size: 2.15, shell: 1.0, glow, seed: 'lite' });
    this.near = yield* foliageSteps(skeleton('spruce', 0.62), { dens: 0.47, size: 1.5, shell: 0.95, glow, seed: 'far' }); this.full = yield* foliageSteps(sk, { glow, dens: 1.05 });

    kit.stack = [new THREE.Matrix4()];
    const star = (lite) => {
    kit.glow = [0, 0, 0]; const st = { r: 0.24, m: 0.55, e: 0.16 }; kit.push(new THREE.Matrix4().makeTranslation(0, TOP + 0.42, 0));
    kit.add(starGeo(0.52, 0.22, 0.15), '#ffc23c', st); kit.add(starGeo(0.52, 0.22, 0.15), '#ffc23c', { ...st, rot: [0, Math.PI / 2, 0], sc: 0.8 }); kit.add(starGeo(0.36, 0.05, 0.045, 4), '#ffe6a0', { ...st, e: 0.35, rot: [0, 0, Math.PI / 4], sc: 1.15 });
    if (!lite) for (let i = 0; i < 5; i++) { const a = Math.PI / 2 + i * Math.PI * 0.4; kit.add(new THREE.CylinderGeometry(0.012, 0.012, 0.5, 4), '#fff2c0', { e: 0.5, at: [Math.cos(a) * 0.25, Math.sin(a) * 0.25, 0.10], rot: [0, 0, a - Math.PI / 2], sc: [1, 0.8, 1] }); }
    kit.add(new THREE.ConeGeometry(0.09, 0.4, 10, 1, true), '#e0a840', { r: 0.25, m: 1, at: [0, -0.42, 0] }); kit.pop();
    };
    const nStart = kit.parts.length; star(true); this.nStar = tris(kit); this.lay(kit, true); this.nLite = tris(kit); yield; const nHead = kit.parts.length; void nStart;
    const FR = 3.02, FN = 18; this.bulbs = order(this.bulbs); for (let i = 0; i < FN; i++) { const a = i / FN * 6.2832; this.bulbs.unshift({ p: [Math.cos(a) * FR, 0.69, Math.sin(a) * FR], r: 0.03, c: WARM, u: i / FN, s: 3 }); }
    this.bulbs.unshift({ p: [0, TOP + 0.44, 0.0], r: 0.2, c: new THREE.Color('#ffb63c'), u: 0, s: 4 });

    kit.snow = 0.5;
    // --- toys: big ones low, small ones high, spread so that neighbours differ
    const spots = [], used = []; for (const q of R.pick([tips])) for (const s of [0.99, 0.84]) spots.push({ b: q.b, s, w: R() }); spots.sort((a, b) => a.w - b.w);
    const balls = [], names = ['cane', 'bell', 'heart', 'man', 'bow', 'star', 'icicle', 'soldier', 'flake', 'bow', 'cane', 'house', 'icicle', 'drum', 'bow', 'bird', 'cone', 'bell', 'star']; let ti = 0;
    const p = new V3(), M = new THREE.Matrix4();
    let step = 0; for (const q of spots) {
      if (++step % 10 === 0) yield;
      q.b.at(q.s, p); const h = q.b.h, out = [q.b.ca, q.b.sa], big = 1 - 0.55 * h; const min = 0.33 * big + 0.04; if (p.y > TOP - 0.45 || used.some((u) => u.distanceToSquared(p) < min * min)) continue; used.push(p.clone()); const ox = q.s < 0.9 ? 0.2 : 0.13 * (1 - 0.6 * h); p.x += out[0] * ox; p.z += out[1] * ox;
      const toy = used.length % 5 < 1 && h < 0.86; const gl = glowRGB(p.x, p.y - 0.12, p.z);
      if (!toy) {
        const cl = h < 0.7 && R() < 0.16 ? 3 : 1; for (let i = 0; i < cl; i++) { const r = (cl === 3 ? 0.062 : R.pick([0.085, 0.1, 0.115, 0.14, 0.165])) * (0.62 + 0.5 * big), a = i * 2.1 + R(), dx = cl === 3 ? Math.cos(a) * r * 1.0 : 0, dz = cl === 3 ? Math.sin(a) * r * 1.0 : 0, drop = r * 1.3 + 0.03 + i * r * 0.5; balls.push({ p: [p.x + dx + out[0] * r * 0.4, p.y - drop, p.z + dz + out[1] * r * 0.4], r, c: R.pick(GLASS), k: R.pick([0, 0, 0, 0, 1, 1, 2, 3, 3]), g: gl.map((v) => v * 0.8), a: 1 }); }
      } else {
        const n = names[ti++ % names.length], k0 = kit.parts.length, s = (n === 'icicle' ? 1.35 : 1.28) * (0.62 + 0.42 * big); kit.glow = gl.map((v) => v * 0.55); M.makeRotationY(Math.atan2(out[0], out[1]) + R.range(-0.35, 0.35)).scale(new V3(s, s, s)).setPosition(p.x, p.y - 0.045, p.z); kit.push(M); kit.add(new THREE.CylinderGeometry(0.002, 0.002, 0.06, 3), '#e0a840', { at: [0, 0.03, 0], m: 0.9, r: 0.3 }); TOYS[n](kit, R); kit.pop(); kit.parts[k0].first = true; (this.kinds ||= {})[n] = kit.parts.slice(k0).reduce((a, q) => a + q.geo.index.count / 3, 0);
      }
    }
    // bead strands: swags from tip to tip
    const beads = [];
    for (const [y, n, col] of [[2.0, 12, '#e2a02a'], [3.25, 11, '#c00f1e'], [4.5, 10, '#d8dde6'], [5.7, 9, '#e2a02a'], [6.9, 8, '#c00f1e'], [7.95, 6, '#e2a02a'], [8.85, 5, '#d8dde6']]) {
      const c = new THREE.Color(col), rr = crownR(y) + 0.05, ph = R() * 6; for (let i = 0; i < n; i++) { const a0 = ph + i / n * 6.2832, da = 6.2832 / n, ln = rr * da * 1.12, m = Math.ceil(ln / 0.058); for (let j = 0; j < m; j++) { const t = j / m, a = a0 + da * t, sag = Math.sin(Math.PI * t) ** 0.9 * 0.2 * rr / 2.4, r = crownR(y - sag) * 1.0 + 0.055; balls.push({ p: [Math.cos(a) * r, y - sag, Math.sin(a) * r], r: j % 6 === 0 ? 0.031 : 0.021, c, k: 4, cap: false, g: [0.35, 0.22, 0.1], a: 1 }); } }
    }
    yield; const big = balls.filter((b) => b.k !== 4), small = balls.filter((b) => b.k === 4); this.nBig = big.length; balls.splice(0, balls.length, ...order(big), ...order(small)); this.nBalls = balls.length; void beads;
    // toys at the height of the eyes go first: the middle level shows only them
    { const head = kit.parts.splice(0, nHead), g = []; let k = null; for (const q of kit.parts) { if (q.first) g.push(k = { y: q.M.elements[13], l: [] }); k.l.push(q); } g.sort((a, b) => a.y - b.y); kit.parts = [...head, ...g.flatMap((q) => q.l)]; let n = this.nLite; for (const q of g) { const t = q.l.reduce((a, e) => a + e.geo.index.count, 0); if (n + t > this.nLite + 4800 * 3) break; n += t; } this.nNear = n; }

    kit.snow = 0; kit.glow = [0, 0, 0]; for (const w of wires) kit.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(w, false, 'catmullrom', 0.2), w.length, 0.004, 3), '#0c2415', { r: 0.9 });
    // the full ground and star replace the simple ones: they are drawn after them, so the full level starts behind the simple part
    this.nFull0 = this.nLite; star(false); yield; this.lay(kit, false, R); this.kinds.n = ti; yield;
    const toys = yield* kit.steps(); yield; const { nStar, nLite, nNear, nFull0, nBig, nBalls, kinds } = this;
    return { needles, far: flat(this.far), lite: flat(this.lite), near: flat(this.near), full: flat(this.full), toys: flat(toys), balls: ballData(balls), bulbs: bulbData(this.bulbs), n: { nStar, nLite, nNear, nFull0, nBig, nBalls, kinds } };
  }
  /** Trunk, mound, presents and fence. lite: ~2k triangles. */
  lay(kit, lite, R = rng('presents')) {
    if (lite) {
      kit.snow = 0; kit.glow = [0, 0, 0]; kit.add(new THREE.CylinderGeometry(0.2, 0.27, 2.4, 6, 1, true).translate(0, 1.2, 0), '#4a3322', { r: 0.95 }); kit.add(new THREE.ConeGeometry(1.35, 7.6, 9, 1, true).translate(0, 5.4, 0), '#0a1a10', { r: 1 }); kit.snow = 1;
      const q = new THREE.RingGeometry(0.01, 3.12, 20, 3).rotateX(-Math.PI / 2), a = q.attributes.position; for (let i = 0; i < a.count; i++) { const r2 = (a.getX(i) ** 2 + a.getZ(i) ** 2) / 9.73; a.setY(i, 0.015 + 0.20 * Math.pow(Math.max(0, 1 - r2), 0.7)); } q.computeVertexNormals(); kit.add(q, '#e9f0fb', { r: 0.9 });
      const C = ['#b3121f', '#1d6b3a', '#1f4f9c', '#e0a840', '#f3ead8', '#7a2a9a'], B = ['#e0a840', '#f3ead8', '#e0a840', '#a50f1c', '#c4101c', '#e0a840']; kit.glow = [0.10, 0.06, 0.025]; for (let i = 0; i < 14; i++) { const A = i * 2.39996, r = 1.15 + 1.3 * ((i * 0.618) % 1), s = i % 3 ? 0.42 : 0.66, h = s * (0.6 + 0.5 * ((i * 0.38) % 1)), w = s * 0.55 + 0.02; kit.push(new THREE.Matrix4().makeRotationY(i * 1.7).setPosition(Math.cos(A) * r, 0.1, Math.sin(A) * r)); kit.add(new THREE.BoxGeometry(s, h, s * 0.9), C[i % 6], { r: 0.35, at: [0, h / 2, 0], p: [0, 2, 6][i % 3] }); kit.add(new THREE.BoxGeometry(s + 0.02, h + 0.02, w * 0.25), B[i % 6], { r: 0.25, m: 0.25, at: [0, h / 2, 0] }); kit.add(new THREE.BoxGeometry(w * 0.25, h + 0.02, s * 0.9 + 0.02), B[i % 6], { r: 0.25, m: 0.25, at: [0, h / 2, 0] }); kit.pop(); }
      kit.glow = [0.05, 0.03, 0.012]; const n = 54; for (let i = 0; i < n; i++) { const A = i / n * 6.2832, post = i % 3 === 0; kit.push(new THREE.Matrix4().makeRotationY(Math.PI / 2 - A).setPosition(Math.cos(A) * 3.02, 0, Math.sin(A) * 3.02)); kit.add(new THREE.BoxGeometry(post ? 0.09 : 0.11, post ? 0.62 : 0.45, post ? 0.09 : 0.03), post ? '#1d5a34' : i % 3 === 1 ? '#f4efe4' : '#c4202a', { r: 0.5, at: [0, post ? 0.31 : 0.24, 0] }); kit.pop(); }
      for (const y of [0.14, 0.32]) kit.add(new THREE.TorusGeometry(2.985, 0.02, 3, 27).rotateX(Math.PI / 2), '#1d5a34', { r: 0.45, at: [0, y, 0] }); return;
    }
    kit.add(new THREE.CylinderGeometry(0.05, 0.27, 7.5, 10, 6).translate(0, 3.75, 0), '#4a3322', { r: 0.95, grad: 0.7 });
    kit.snow = 0; const core = new THREE.ConeGeometry(1.35, 7.6, 14, 6, true).translate(0, 5.4, 0); kit.add(core, '#0a1a10', { r: 1 }); kit.snow = 1;
    const mound = new THREE.CircleGeometry(3.12, 40, 0, Math.PI * 2); { const q = new THREE.RingGeometry(0.01, 3.12, 48, 9).rotateX(-Math.PI / 2), a = q.attributes.position; for (let i = 0; i < a.count; i++) { const x = a.getX(i), z = a.getZ(i), r = Math.hypot(x, z) / 3.12, an = Math.atan2(z, x); a.setY(i, 0.015 + 0.20 * Math.pow(Math.max(0, 1 - r * r), 0.7) * (1 + 0.18 * Math.sin(an * 3 + 1) + 0.12 * Math.sin(an * 7 + r * 5)) + 0.03 * Math.sin(x * 4.1) * Math.sin(z * 3.7) * (1 - r)); } q.computeVertexNormals(); kit.add(q, '#e9f0fb', { r: 0.9 }); mound.dispose(); }
    const heap = (x, z) => 0.02 + 0.17 * Math.pow(Math.max(0, 1 - (x * x + z * z) / 9.7), 0.7), put = []; for (let i = 0, tries = 0; i < 24 && tries < 400; tries++) { const s = i < 7 ? R.range(0.5, 0.72) : R.range(0.26, 0.46), a = R() * 6.283, r = R.range(0.75, 2.5), x = Math.cos(a) * r, z = Math.sin(a) * r; if (put.some((q) => Math.hypot(q[0] - x, q[1] - z) < (q[2] + s) * 0.62)) continue; put.push([x, z, s]); kit.glow = [0.10, 0.06, 0.025]; kit.push(new THREE.Matrix4().makeRotationY(R() * 6).setPosition(x, heap(x, z) - 0.02, z)); const h = present(kit, R, s); if (i < 5) { kit.push(new THREE.Matrix4().makeRotationY(R.range(0.3, 0.9)).setPosition(R.range(-0.05, 0.05), h + 0.01, R.range(-0.05, 0.05))); present(kit, R, s * 0.55); kit.pop(); } kit.pop(); i++; }
    kit.glow = [0.05, 0.03, 0.012]; const FR = 3.02, FN = 18;
    for (let i = 0; i < FN; i++) { // white pickets between green posts with gold knobs
      const a = i / FN * 6.2832, x = Math.cos(a) * FR, z = Math.sin(a) * FR; kit.push(new THREE.Matrix4().makeRotationY(Math.PI / 2 - a).setPosition(x, 0, z));
      kit.add(new THREE.CylinderGeometry(0.042, 0.05, 0.56, 8), '#1d5a34', { r: 0.4, at: [0, 0.28, 0] }); kit.add(new THREE.SphereGeometry(0.058, 7, 5), '#e0a840', { r: 0.22, m: 1, at: [0, 0.6, 0] }); kit.add(new THREE.CylinderGeometry(0.056, 0.056, 0.03, 8), '#e0a840', { r: 0.25, m: 1, at: [0, 0.545, 0] }); kit.pop();
      const w = 6.2832 * FR / FN; for (let j = 1; j < 6; j++) { const a1 = a + 6.2832 / FN * j / 6, hh = 0.36 + 0.11 * Math.sin(Math.PI * j / 6); kit.push(new THREE.Matrix4().makeRotationY(Math.PI / 2 - a1).setPosition(Math.cos(a1) * FR, 0, Math.sin(a1) * FR)); kit.add(extr6(0.052, hh), j % 2 ? '#f4efe4' : '#c4202a', { r: 0.5, grad: 0.75, at: [0, 0.03, 0] }); kit.pop(); } void w;
    }
    for (const y of [0.14, 0.32]) kit.add(new THREE.TorusGeometry(FR - 0.035, 0.019, 4, 64).rotateX(Math.PI / 2), '#1d5a34', { r: 0.45, at: [0, y, 0] });
  }
  dispose() { for (const g of [this.full, this.near, this.lite, this.far, this.toys]) g?.dispose(); this.mat?.dispose(); this.depth?.dispose(); this.toyMat?.dispose(); this.balls?.dispose(); this.bulbM?.dispose(); }
}
const tris = (kit) => kit.parts.reduce((a, q) => a + q.geo.index.count, 0);
/** The same attributes under another geometry object: own draw range or number of copies, no second upload. */
function share(g) {
  const n = g.isInstancedBufferGeometry ? new THREE.InstancedBufferGeometry() : new THREE.BufferGeometry(); for (const [k, a] of Object.entries(g.attributes)) n.setAttribute(k, a); n.setIndex(g.index); if (g.isInstancedBufferGeometry) n.instanceCount = g.instanceCount;
  n.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 5.8, 0), 7.2); return n;
}

/** level: 0 full · 1 near · 2 lite · 3 far. Distances are for scale 1. */
const LEVEL = { high: [[0, 34], [1, 85], [2, 130], [3, 1e9]], medium: [[1, 48], [2, 85], [3, 1e9]], low: [[2, 45], [3, 1e9]] };
export class Tree {
  constructor(model, quality = 'high', { pos = new THREE.Vector3(), scale = 1 } = {}) {
    const M = this.model = model, mesh = (g, m, n) => { const o = new THREE.Mesh(g, m); o.name = n; o.raycast = () => {}; this.group.add(o); return o; }; this.pos = pos; this.scale = scale; this.group = new THREE.Group(); this.group.name = 'new-year-tree'; this.group.position.copy(pos); this.group.scale.setScalar(scale);
    const leaf = this.leaf = mesh(M.near, M.mat, 'tree-needles'); leaf.castShadow = leaf.receiveShadow = true; leaf.customDepthMaterial = M.depth;
    leaf.onBeforeShadow = (r, o, c, sc, geo) => { geo.setDrawRange(0, Math.floor(geo.index.count / 6 * (geo === M.full ? 0.26 : geo === M.near ? 0.55 : 0.8)) * 6); }; leaf.onAfterShadow = (r, o, c, sc, geo) => { geo.setDrawRange(0, Infinity); };
    this.toys = mesh(share(M.toys), M.toyMat, 'tree-toys'); this.toys.castShadow = this.toys.receiveShadow = true;
    this.balls = mesh(share(M.balls.mesh.geometry), M.balls.material, 'holiday-balls'); this.bulbs = mesh(share(M.bulbM.mesh.geometry), M.bulbM.mesh.material, 'holiday-bulbs'); this.bulbs.renderOrder = 55; this.bulbs.onBeforeRender = M.bulbM.mesh.onBeforeRender; this.setQuality(quality);
  }
  setQuality(q) { this.quality = q; const a2c = q === 'high', M = this.model; for (const m of [M.mat, M.balls.material]) if (m.alphaToCoverage !== a2c) { m.alphaToCoverage = a2c; m.needsUpdate = true; } this.leaf.receiveShadow = q !== 'low'; this.lod(this._d ?? 0, true); }
  /** d: metres to the camera; least: the finest level allowed (one full tree at most). */
  lod(d, force) {
    this._d = d; const L = LEVEL[this.quality] || LEVEL.high, x = d / this.scale; let l = L.find((q) => x < q[1] * (q[0] === this.level ? 1.06 : 1))[0]; if (l === this.level && !force) return; this.level = l;
    const M = this.model, g = this.toys.geometry, end = M.toys.index.count; this.leaf.geometry = [M.full, M.near, M.lite, M.far][l]; this.leaf.castShadow = l < 3 && this.quality !== 'low'; this.toys.castShadow = l === 0; this.toys.visible = true;
    if (l === 0) g.setDrawRange(M.nLite, end - M.nLite); else g.setDrawRange(0, l === 1 ? M.nNear : l === 2 ? M.nLite : M.nStar);
    this.balls.geometry.instanceCount = l < 2 ? M.nBalls : l === 2 ? Math.min(M.nBalls, M.nBig + 60) : 60; this.bulbs.geometry.instanceCount = l < 2 ? M.bulbs.length : l === 2 ? 900 : 330;
  }
  triangles() { const g = this.toys.geometry.drawRange, n = this.model.toys.index.count; return Math.round(this.leaf.geometry.index.count / 3 + Math.min(g.count, n - g.start) / 3 + this.balls.geometry.instanceCount * 2 + this.bulbs.geometry.instanceCount * 2); }
  dispose() { this.toys.geometry.dispose(); this.balls.geometry.dispose(); this.bulbs.geometry.dispose(); this.group.removeFromParent(); }
}
function extr6(w, h) { const s = new THREE.Shape([[-w / 2, 0], [w / 2, 0], [w / 2, h - w * 0.5], [0, h], [-w / 2, h - w * 0.5]].map((p) => new THREE.Vector2(...p))); return new THREE.ExtrudeGeometry(s, { depth: 0.022, bevelEnabled: false }).translate(0, 0, -0.011); }
export { HU };
void G;
