/** The town's New Year tree: ~11 m spruce, toys, garlands, star, presents and the low fence, all inside the fountain's 3.2 m collider. */
import * as THREE from 'three';
import { G, rng, clamp } from '../lib/shared.js';
import { BOT, TOP, crownR, skeleton, foliageGeometry, foliageMaterial, foliageDepth, HU } from './foliage.js';
import { Kit, toyMaterial, TOYS, present, starGeo } from './toys.js';
import { Balls } from './lights.js';

const WARM = new THREE.Color('#ffb04a'), BC = [new THREE.Color('#ff2a18'), new THREE.Color('#19e04a'), new THREE.Color('#2a6bff')], AMBER = new THREE.Color('#ffa01e');
const GLASS = ['#c00f1e', '#c00f1e', '#c00f1e', '#e2a02a', '#e2a02a', '#e2a02a', '#cfd6e0', '#1d5fc2', '#0f7a3c', '#7a2a9a', '#d8588a', '#1f9aa8'].map((c) => new THREE.Color(c));

export class Tree {
  constructor(quality = 'high') {
    this.group = new THREE.Group(); this.group.name = 'new-year-tree'; const R = rng('newyear-2027'), V3 = THREE.Vector3; this.bulbs = [];
    const sk = this.sk = skeleton();
    const tips = sk.map((b) => ({ b, t: b.at(0.97), m: b.at(0.8) }));
    const near = (p, max) => { let best = null, bd = max * max; for (const q of tips) { if (Math.abs(q.t.y - p.y) > max) continue; const d = q.t.distanceToSquared(p); if (d < bd) { bd = d; best = q; } } return best; };

    // --- garlands: two warm spirals and three coloured ones, resting on the branches
    const kit = new Kit(), wires = [];
    const spiral = (turns, phase, step, r, pick, strand, y0, y1, lift) => {
      const pts = [], p = new V3(), len = []; let L = 0; const N = 1400;
      for (let i = 0; i <= N; i++) { const t = i / N, k = 1 - Math.pow(1 - t, 1.55), y = y0 + (y1 - y0) * k, a = phase + turns * Math.PI * 2 * t, rr = crownR(y) * 0.985; p.set(Math.cos(a) * rr, y, Math.sin(a) * rr); const q = near(p, 0.6); if (q) { const w = 0.85 * (1 - Math.sqrt(q.t.distanceToSquared(p)) / 0.6); p.lerp(q.t, w); } else { p.x *= 0.95; p.z *= 0.95; } p.y += lift; pts.push(p.clone()); }
      for (let q = 0; q < 3; q++) for (let i = 1; i < N; i++) pts[i].lerp(new V3().addVectors(pts[i - 1], pts[i + 1]).multiplyScalar(0.5), 0.6);
      for (let i = 1; i <= N; i++) { L += pts[i].distanceTo(pts[i - 1]); len.push(L); }
      let next = 0, n = 0; for (let i = 0; i < N; i++) if (len[i] >= next) { next += step; const c = pick(n), out = new V3(pts[i].x, 0, pts[i].z).normalize(), o = R.range(0.02, 0.07); this.bulbs.push({ p: [pts[i].x + out.x * o, pts[i].y + R.range(-0.045, 0.03), pts[i].z + out.z * o], r: r * R.range(0.92, 1.08), c: c.c, u: len[i] / L, s: c.s }); n++; }
      wires.push(pts.filter((_, i) => i % 14 === 0));
    };
    spiral(12, 0, 0.155, 0.0165, () => ({ c: WARM, s: 3 }), 3, BOT + 0.12, TOP - 0.15, 0.03); spiral(12, Math.PI, 0.155, 0.0165, () => ({ c: WARM, s: 3 }), 3, BOT + 0.25, TOP - 0.2, 0.03);
    spiral(8.5, 1.1, 0.25, 0.027, (n) => { const i = n % 4; return i < 3 ? { c: BC[i], s: i } : { c: AMBER, s: 0 }; }, 0, BOT + 0.05, TOP - 0.3, 0.05); spiral(-8.5, 2.3, 0.27, 0.027, (n) => { const i = (n * 3 + 1) % 4; return i < 3 ? { c: BC[i], s: i } : { c: AMBER, s: 1 }; }, 0, BOT + 0.2, TOP - 0.5, 0.05);

    // --- light the garlands throw on everything around them
    const cell = 0.55, grid = new Map(), key = (x, y, z) => ((x + 64) << 14) | ((y + 8) << 7) | (z + 64); for (const b of this.bulbs) { const k = key(Math.floor(b.p[0] / cell), Math.floor(b.p[1] / cell), Math.floor(b.p[2] / cell)); let l = grid.get(k); if (!l) grid.set(k, (l = [])); l.push(b); }
    const glow = this.glowAt = (x, y, z, o) => {
      o[0] = o[1] = o[2] = o[3] = 0; const X = Math.floor(x / cell), Y = Math.floor(y / cell), Z = Math.floor(z / cell);
      for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) { const l = grid.get(key(X + i, Y + j, Z + k)); if (l) for (const b of l) { const dx = b.p[0] - x, dy = b.p[1] - y, dz = b.p[2] - z, d = dx * dx + dy * dy + dz * dz; if (d > 0.3) continue; const f = (1 - d / 0.3) ** 2 / (d * 22 + 0.32); if (b.s === 3) o[3] += f * 0.19; else { o[0] += b.c.r * f * 0.36; o[1] += b.c.g * f * 0.36; o[2] += b.c.b * f * 0.36; } } }
      for (let i = 0; i < 4; i++) o[i] = Math.sqrt(clamp(o[i], 0, 1));
    };
    const g4 = [0, 0, 0, 0], glowRGB = (x, y, z) => { glow(x, y, z, g4); const w = g4[3] * g4[3]; return [g4[0] * g4[0] + w, g4[1] * g4[1] + w * 0.6, g4[2] * g4[2] + w * 0.24]; };

    // --- needles
    this.mat = foliageMaterial(); this.geoHi = foliageGeometry(sk, { glow, dens: 0.88 }); this.geoLo = foliageGeometry(skeleton('spruce', 0.62), { dens: 0.36, size: 1.75, glow, seed: 'far' });
    const leaf = this.leaf = new THREE.Mesh(this.geoHi, this.mat); leaf.castShadow = leaf.receiveShadow = true; leaf.customDepthMaterial = foliageDepth(); leaf.name = 'tree-needles';
    leaf.onBeforeShadow = (r, o, c, sc, geo) => { geo.setDrawRange(0, Math.floor(geo.userData.cards * (geo === this.geoHi ? 0.34 : 0.8)) * 12); }; leaf.onAfterShadow = (r, o, c, sc, geo) => { geo.setDrawRange(0, Infinity); };
    this.group.add(leaf);

    kit.stack = [new THREE.Matrix4()];
    // --- star
    kit.glow = [0, 0, 0]; const st = { r: 0.24, m: 0.55, e: 0.16 }; kit.push(new THREE.Matrix4().makeTranslation(0, TOP + 0.42, 0));
    kit.add(starGeo(0.52, 0.22, 0.15), '#ffc23c', st); kit.add(starGeo(0.52, 0.22, 0.15), '#ffc23c', { ...st, rot: [0, Math.PI / 2, 0], sc: 0.8 }); kit.add(starGeo(0.36, 0.05, 0.045, 4), '#ffe6a0', { ...st, e: 0.35, rot: [0, 0, Math.PI / 4], sc: 1.15 });
    for (let i = 0; i < 5; i++) { const a = Math.PI / 2 + i * Math.PI * 0.4; kit.add(new THREE.CylinderGeometry(0.012, 0.012, 0.5, 4), '#fff2c0', { e: 0.5, at: [Math.cos(a) * 0.25, Math.sin(a) * 0.25, 0.10], rot: [0, 0, a - Math.PI / 2], sc: [1, 0.8, 1] }); }
    kit.add(new THREE.ConeGeometry(0.09, 0.4, 10, 1, true), '#e0a840', { r: 0.25, m: 1, at: [0, -0.42, 0] }); kit.pop();
    this.bulbs.push({ p: [0, TOP + 0.44, 0.0], r: 0.2, c: new THREE.Color('#ffb63c'), u: 0, s: 4 });

    // --- ground: trunk, snow, presents, fence
    kit.add(new THREE.CylinderGeometry(0.05, 0.27, 7.5, 10, 6).translate(0, 3.75, 0), '#4a3322', { r: 0.95, grad: 0.7 });
    kit.snow = 0; const core = new THREE.ConeGeometry(1.35, 7.6, 14, 6, true).translate(0, 5.4, 0); kit.add(core, '#040a06', { r: 1 }); kit.snow = 1;
    const mound = new THREE.CircleGeometry(3.12, 40, 0, Math.PI * 2); { const q = new THREE.RingGeometry(0.01, 3.12, 48, 9).rotateX(-Math.PI / 2), a = q.attributes.position; for (let i = 0; i < a.count; i++) { const x = a.getX(i), z = a.getZ(i), r = Math.hypot(x, z) / 3.12, an = Math.atan2(z, x); a.setY(i, 0.015 + 0.20 * Math.pow(Math.max(0, 1 - r * r), 0.7) * (1 + 0.18 * Math.sin(an * 3 + 1) + 0.12 * Math.sin(an * 7 + r * 5)) + 0.03 * Math.sin(x * 4.1) * Math.sin(z * 3.7) * (1 - r)); } q.computeVertexNormals(); kit.add(q, '#e9f0fb', { r: 0.9 }); mound.dispose(); }
    const heap = (x, z) => 0.02 + 0.17 * Math.pow(Math.max(0, 1 - (x * x + z * z) / 9.7), 0.7), put = []; for (let i = 0, tries = 0; i < 24 && tries < 400; tries++) { const s = i < 7 ? R.range(0.5, 0.72) : R.range(0.26, 0.46), a = R() * 6.283, r = R.range(0.75, 2.5), x = Math.cos(a) * r, z = Math.sin(a) * r; if (put.some((q) => Math.hypot(q[0] - x, q[1] - z) < (q[2] + s) * 0.62)) continue; put.push([x, z, s]); kit.glow = [0.10, 0.06, 0.025]; kit.push(new THREE.Matrix4().makeRotationY(R() * 6).setPosition(x, heap(x, z) - 0.02, z)); const h = present(kit, R, s); if (i < 5) { kit.push(new THREE.Matrix4().makeRotationY(R.range(0.3, 0.9)).setPosition(R.range(-0.05, 0.05), h + 0.01, R.range(-0.05, 0.05))); present(kit, R, s * 0.55); kit.pop(); } kit.pop(); i++; }
    kit.glow = [0.05, 0.03, 0.012]; const FR = 3.02, FN = 18;
    for (let i = 0; i < FN; i++) { // white pickets between green posts with gold knobs
      const a = i / FN * 6.2832, x = Math.cos(a) * FR, z = Math.sin(a) * FR; kit.push(new THREE.Matrix4().makeRotationY(Math.PI / 2 - a).setPosition(x, 0, z));
      kit.add(new THREE.CylinderGeometry(0.042, 0.05, 0.56, 8), '#1d5a34', { r: 0.4, at: [0, 0.28, 0] }); kit.add(new THREE.SphereGeometry(0.058, 7, 5), '#e0a840', { r: 0.22, m: 1, at: [0, 0.6, 0] }); kit.add(new THREE.CylinderGeometry(0.056, 0.056, 0.03, 8), '#e0a840', { r: 0.25, m: 1, at: [0, 0.545, 0] }); kit.pop();
      const w = 6.2832 * FR / FN; for (let j = 1; j < 6; j++) { const a1 = a + 6.2832 / FN * j / 6, hh = 0.36 + 0.11 * Math.sin(Math.PI * j / 6); kit.push(new THREE.Matrix4().makeRotationY(Math.PI / 2 - a1).setPosition(Math.cos(a1) * FR, 0, Math.sin(a1) * FR)); kit.add(extr6(0.052, hh), j % 2 ? '#f4efe4' : '#c4202a', { r: 0.5, grad: 0.75, at: [0, 0.03, 0] }); kit.pop(); } void w;
      this.bulbs.push({ p: [x * 1.0, 0.69, z * 1.0], r: 0.03, c: WARM, u: i / FN, s: 3 });
    }
    for (const y of [0.14, 0.32]) kit.add(new THREE.TorusGeometry(FR - 0.035, 0.019, 4, 64).rotateX(Math.PI / 2), '#1d5a34', { r: 0.45, at: [0, y, 0] });
    this.nBase = kit.parts.reduce((a, q) => a + q.geo.index.count, 0); kit.snow = 0.5;
    // --- toys: big ones low, small ones high, spread so that neighbours differ
    const spots = [], used = []; for (const q of R.pick([tips])) for (const s of [0.99, 0.84]) spots.push({ b: q.b, s, w: R() }); spots.sort((a, b) => a.w - b.w);
    const balls = [], names = ['cane', 'bell', 'heart', 'man', 'bow', 'star', 'icicle', 'soldier', 'flake', 'bow', 'cane', 'house', 'icicle', 'drum', 'bow', 'bird', 'cone', 'bell', 'star']; let ti = 0;
    const p = new V3(), M = new THREE.Matrix4();
    for (const q of spots) {
      q.b.at(q.s, p); const h = q.b.h, out = [q.b.ca, q.b.sa], big = 1 - 0.55 * h; const min = 0.33 * big + 0.04; if (p.y > TOP - 0.45 || used.some((u) => u.distanceToSquared(p) < min * min)) continue; used.push(p.clone()); const ox = q.s < 0.9 ? 0.2 : 0.13 * (1 - 0.6 * h); p.x += out[0] * ox; p.z += out[1] * ox;
      const toy = used.length % 5 < 1 && h < 0.86; const gl = glowRGB(p.x, p.y - 0.12, p.z);
      if (!toy) {
        const cl = h < 0.7 && R() < 0.16 ? 3 : 1; for (let i = 0; i < cl; i++) { const r = (cl === 3 ? 0.062 : R.pick([0.085, 0.1, 0.115, 0.14, 0.165])) * (0.62 + 0.5 * big), a = i * 2.1 + R(), dx = cl === 3 ? Math.cos(a) * r * 1.0 : 0, dz = cl === 3 ? Math.sin(a) * r * 1.0 : 0, drop = r * 1.3 + 0.03 + i * r * 0.5; balls.push({ p: [p.x + dx + out[0] * r * 0.4, p.y - drop, p.z + dz + out[1] * r * 0.4], r, c: R.pick(GLASS), k: R.pick([0, 0, 0, 0, 1, 1, 2, 3, 3]), g: gl.map((v) => v * 0.8), a: 1 }); }
      } else {
        const n = names[ti++ % names.length], k0 = kit.parts.length, s = (n === 'icicle' ? 1.35 : 1.28) * (0.62 + 0.42 * big); kit.glow = gl.map((v) => v * 0.55); M.makeRotationY(Math.atan2(out[0], out[1]) + R.range(-0.35, 0.35)).scale(new V3(s, s, s)).setPosition(p.x, p.y - 0.045, p.z); kit.push(M); kit.add(new THREE.CylinderGeometry(0.002, 0.002, 0.06, 3), '#e0a840', { at: [0, 0.03, 0], m: 0.9, r: 0.3 }); TOYS[n](kit, R); kit.pop(); (this.kinds ||= {})[n] = kit.parts.slice(k0).reduce((a, q) => a + q.geo.index.count / 3, 0);
      }
    }
    // bead strands: swags from tip to tip
    const beads = [];
    for (const [y, n, col] of [[2.0, 12, '#e2a02a'], [3.25, 11, '#c00f1e'], [4.5, 10, '#d8dde6'], [5.7, 9, '#e2a02a'], [6.9, 8, '#c00f1e'], [7.95, 6, '#e2a02a'], [8.85, 5, '#d8dde6']]) {
      const c = new THREE.Color(col), rr = crownR(y) + 0.05, ph = R() * 6; for (let i = 0; i < n; i++) { const a0 = ph + i / n * 6.2832, da = 6.2832 / n, ln = rr * da * 1.12, m = Math.ceil(ln / 0.058); for (let j = 0; j < m; j++) { const t = j / m, a = a0 + da * t, sag = Math.sin(Math.PI * t) ** 0.9 * 0.2 * rr / 2.4, r = crownR(y - sag) * 1.0 + 0.055; balls.push({ p: [Math.cos(a) * r, y - sag, Math.sin(a) * r], r: j % 6 === 0 ? 0.031 : 0.021, c, k: 4, cap: false, g: [0.35, 0.22, 0.1], a: 1 }); } }
    }
    this.nBalls = balls.length; void beads;

    kit.snow = 0; kit.glow = [0, 0, 0]; for (const w of wires) kit.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(w, false, 'catmullrom', 0.2), w.length, 0.004, 3), '#0c2415', { r: 0.9 });
    this.kinds.total = kit.parts.reduce((a, q) => a + q.geo.index.count / 3, 0); this.kinds.n = ti; this.toyMat = toyMaterial(0.6); const toys = this.toys = new THREE.Mesh(kit.build(), this.toyMat); toys.castShadow = toys.receiveShadow = true; toys.name = 'tree-toys'; this.group.add(toys);
    this.balls = new Balls(balls); this.group.add(this.balls.mesh); this.far = false; this.setQuality(quality);
  }
  setQuality(q) { this.quality = q; const a2c = q === 'high'; for (const m of [this.mat, this.balls.material]) if (m.alphaToCoverage !== a2c) { m.alphaToCoverage = a2c; m.needsUpdate = true; } this.lodAt = q === 'low' ? 9 : q === 'medium' ? 30 : 48; this.leaf.receiveShadow = q !== 'low'; this.toys.castShadow = q === 'high'; this.lod(this._d ?? 0, true); }
  lod(d, force) { this._d = d; const far = d > this.lodAt * (this.far ? 0.93 : 1.05); if (far === this.far && !force) return; this.far = far; this.leaf.geometry = far ? this.geoLo : this.geoHi; this.toys.geometry.setDrawRange(0, far ? this.nBase : Infinity); }
  stats() { const t = (g) => g.index.count / 3; return { kinds: this.kinds, needlesHigh: t(this.geoHi), needlesFar: t(this.geoLo), toys: t(this.toys.geometry), balls: this.nBalls, bulbs: this.bulbs.length }; }
  dispose() { this.geoHi.dispose(); this.geoLo.dispose(); this.toys.geometry.dispose(); this.mat.dispose(); this.toyMat.dispose(); this.balls.dispose(); this.group.removeFromParent(); }
}
function extr6(w, h) { const s = new THREE.Shape([[-w / 2, 0], [w / 2, 0], [w / 2, h - w * 0.5], [0, h], [-w / 2, h - w * 0.5]].map((p) => new THREE.Vector2(...p))); return new THREE.ExtrudeGeometry(s, { depth: 0.022, bevelEnabled: false }).translate(0, 0, -0.011); }
export { HU };
void G;
