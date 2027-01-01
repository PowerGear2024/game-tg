/** Everything festive around the tree: strings of lights, arches with banners, wreaths, small firs, snowmen. Static: one toy mesh, one needle mesh, one banner. */
import * as THREE from 'three';
import { G, rng, weatherize, terrainHeight } from '../lib/shared.js';
import { makePlan } from '../buildings/plan.js';
import { buildShell } from '../buildings/shell.js';
import { CELL, HU } from './foliage.js';
import { bow, starGeo } from './toys.js';

const V3 = THREE.Vector3, V = (x, y, z) => new V3(x, y, z), WARM = new THREE.Color('#ffb04a'), COL = ['#ff2a18', '#19e04a', '#2a6bff', '#ffa01e'].map((c) => new THREE.Color(c)), UP = V(0, 1, 0);
const NEAR = 62; // buildings this close to the square are dressed

/** Needle cards of any shape, in the vertex format of the tree's material. */
class Fir {
  constructor() { this.c = []; this.ranges = {}; }
  card(p, d, s, len, w, cell, { ao = 0.85, snow = 0.7, glow = 0.4 } = {}) { this.c.push([p.clone(), d.clone().normalize(), s.clone().normalize(), len, w, cell, ao, snow, glow]); }
  /** Garland along points, `r` thick. */
  rope(pts, r, R, o = {}) {
    const c = new THREE.CatmullRomCurve3(pts, o.closed || false), L = c.getLength(), n = Math.round(L * (o.dens || 20)), T = V(0, 0, 0), A = V(0, 0, 0), B = V(0, 0, 0), P = V(0, 0, 0);
    for (let i = 0; i < n; i++) { const t = (i + R()) / n; c.getPointAt(t, P); c.getTangentAt(t, T); A.crossVectors(T, Math.abs(T.y) > 0.9 ? V(1, 0, 0) : UP).normalize(); B.crossVectors(T, A); const a = R() * 6.283, out = A.clone().multiplyScalar(Math.cos(a)).addScaledVector(B, Math.sin(a)), d = out.clone().addScaledVector(T, 0.8 + R() * 0.5); this.card(P.clone().addScaledVector(out, r * 0.1), d, V(0, 0, 0).crossVectors(d, R() < 0.5 ? out : T).addScaledVector(out, 0.2), r * R.range(1.5, 2.1), r * 1.3, R() < 0.5 ? 2 : 1, { snow: Math.max(0.15, out.y), glow: o.glow ?? 0.55, ao: 0.7 + 0.3 * R() }); }
  }
  /** Little fir tree, `h` high. */
  tree(x, y, z, h, R) {
    const n = Math.round(h * 9); for (let k = 0; k < n; k++) { const t = k / (n - 1), r = 0.42 * h * Math.pow(1 - t, 0.85) + 0.03, m = Math.max(4, Math.round(11 * (1 - t) + 3)); for (let i = 0; i < m; i++) { const a = (i + R() * 0.7 + k * 0.5) / m * 6.283, o = V(Math.cos(a), 0, Math.sin(a)), len = r * R.range(0.88, 1.12) + 0.05, d = o.clone(); d.y = -0.32 + t * 0.9; const s = V(-o.z, R.range(-0.35, 0.35), o.x); this.card(V(x, y + t * h * 0.93, z).addScaledVector(o, 0.02), d, s, len, Math.max(0.16, len * 0.75), k % 2, { ao: 0.9, snow: 0.9, glow: 0.5 }); } }
    this.card(V(x, y + h * 0.88, z), UP, V(1, 0, 0), h * 0.16, 0.12, 2); this.card(V(x, y + h * 0.88, z), UP, V(0, 0, 1), h * 0.16, 0.12, 2);
  }
  begin(id) { this._b = [id, this.c.length]; } end() { this.ranges[this._b[0]] = [this._b[1] * 12, (this.c.length - this._b[1]) * 12]; }
  * steps() {
    const N = this.c.length, pos = new Float32Array(N * 18), nor = new Int8Array(N * 24), uv = new Float32Array(N * 12), fx = new Uint8Array(N * 24), gl = new Uint8Array(N * 24), ix = new Uint32Array(N * 12), nm = V(0, 0, 0), c = V(0, 0, 0);
    let k = -1; for (const [p, d, s, len, w, cell, ao, snow, glow] of this.c) {
      if (++k % 120 === 119) yield;
      const [u0, v0] = CELL[cell]; nm.crossVectors(s, d).normalize(); if (nm.y < 0) nm.negate(); nm.multiplyScalar(0.55).addScaledVector(d, 0.6); nm.y += 0.35; nm.normalize();
      for (let r = 0; r < 3; r++) for (let e = 0; e < 2; e++) { const i = k * 6 + r * 2 + e, t = r / 2; c.copy(p).addScaledVector(d, len * t).addScaledVector(s, (e - 0.5) * w); c.y -= 0.12 * len * t * t; c.toArray(pos, i * 3); nor.set([nm.x * 127, nm.y * 127, nm.z * 127, 0], i * 4); uv.set([u0 + 0.004 + e * 0.492, v0 + 0.004 + t * 0.492], i * 2); fx.set([ao * (0.55 + 0.45 * t) * 255, snow * 255, 0, (k * 97) % 255], i * 4); gl.set([0, 0, 0, glow * (0.6 + 0.4 * t) * 255], i * 4); }
      const o = k * 6; ix.set([o, o + 1, o + 2, o + 1, o + 3, o + 2, o + 2, o + 3, o + 4, o + 3, o + 5, o + 4], k * 12);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('aFx', new THREE.BufferAttribute(fx, 4, true)); g.setAttribute('aGl', new THREE.BufferAttribute(gl, 4, true)); g.setIndex(new THREE.BufferAttribute(ix, 1)); g.computeBoundingSphere(); this.c = []; return g;
  }
}

/**
 * Collects the decor in small steps (`yield`). Bulbs go to `bulbs` of the caller, solid parts to `kit`.
 * plan: poles, arches, snowmen from shared/holiday.json (Freedom Square); without it the decor follows lamps, houses and planters of `world` (the old square).
 */
export function* dressTown(world, kit, bulbs, tree, plan = null) {
  const R = rng('decor-2027'), fir = new Fir(), props = world.props || [], Y = (x, z) => { try { return terrainHeight(world, x, z) || 0; } catch { return 0; } }, kitRanges = {}, idxOf = () => kit.parts.reduce((a, q) => a + q.geo.index.count, 0); let group = 0;
  const wire = (pts, r = 0.006) => kit.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), Math.max(3, pts.length - 1), r, 3), '#10160f', { r: 0.9 });
  const bulb = (p, r, c, s, u) => bulbs.push({ p: [p.x, p.y, p.z], r, c, u, s: s + 10 * group });
  /** Hanging string: catenary-like sag. */
  const string = (a, b, sag, step, r, colour) => {
    const L = a.distanceTo(b), at = (t) => { const p = V(0, 0, 0).lerpVectors(a, b, t); p.y -= sag * 4 * t * (1 - t); return p; }, n = Math.max(2, Math.round(L / step)), q = Math.max(4, Math.round(L / 1.6)); kit.snow = 0; wire(Array.from({ length: q + 1 }, (_, i) => at(i / q))); kit.snow = 0.8;
    for (let i = 1; i < n; i++) { const p = at(i / n); p.y -= r * 1.3; const c = (i * 3 + (L * 10 | 0)) % 4; if (colour) bulb(p, r, COL[c], c < 3 ? c : 0, i / n); else bulb(p, r, WARM, 3, i / n); }
  };
  kit.glow = [0.12, 0.07, 0.03]; kit.snow = 0.8;

  // --- the ring of lamps and the canopy from the tree
  const T = V(tree.x, tree.y, tree.z), lamps = plan ? [] : props.filter((p) => p.kind === 'lamp_street' && Math.hypot(p.x - T.x, p.z - T.z) < 17).map((p) => ({ p, a: Math.atan2(p.z - T.z, p.x - T.x), t: V(p.x, Y(p.x, p.z) + 2.76, p.z) })).sort((a, b) => a.a - b.a);
  for (let i = 0; i < lamps.length; i++) {
    yield; const l = lamps[i];
    const o = V(Math.cos(l.a), 0, Math.sin(l.a)); string(V(T.x, T.y + 8.5, T.z).addScaledVector(o, 0.8), l.t, 1.35, 0.36, 0.024, false);
    const n = lamps[(i + 1) % lamps.length]; if (lamps.length > 2) string(l.t, n.t, Math.min(0.62, 0.05 * l.t.distanceTo(n.t)), 0.42, 0.036, true);
    const y0 = l.t.y - 2.76, turns = 3.5, pts = Array.from({ length: 22 }, (_, k) => { const t = k / 21, a = t * turns * 6.283; return V(l.t.x + Math.cos(a) * 0.065, y0 + 0.62 + t * 1.75, l.t.z + Math.sin(a) * 0.065); }); fir.rope(pts, 0.085, R, { dens: 17 });
    for (let k = 1; k < 12; k++) { const t = k / 12, a = t * turns * 6.283 + 0.4; bulb(V(l.t.x + Math.cos(a) * 0.13, y0 + 0.62 + t * 1.75, l.t.z + Math.sin(a) * 0.13), 0.017, WARM, 3, t); }
    kit.push(new THREE.Matrix4().makeRotationY(Math.atan2(-o.x, -o.z)).setPosition(l.t.x - o.x * 0.07, y0 + 2.42, l.t.z - o.z * 0.07)); bow(kit, 0.36, '#b3121f'); kit.pop();
  }

  // --- Freedom Square: candy poles in a ring, warm strings from the crown to them, coloured ones between them
  const candy = (x, y, z, h, r) => { const c = new THREE.CylinderGeometry(r, r, h, 10, 1), u = c.attributes.uv; for (let i = 0; i < u.count; i++) u.setXY(i, u.getX(i) * 0.4, u.getY(i) * h * 2.4); kit.add(c, '#c4101c', { r: 0.25, p: 1, at: [x, y + h / 2, z] }); kit.add(new THREE.SphereGeometry(r * 1.8, 10, 7), '#e0a840', { r: 0.2, m: 1, at: [x, y + h + r, z] }); kit.add(new THREE.CylinderGeometry(r * 2.3, r * 2.8, 0.18, 10), '#1d5a34', { r: 0.6, at: [x, y + 0.09, z] }); };
  if (plan) {
    const H = 4.4, P = plan.poles.map(([x, z]) => V(x, T.y + H, z)); for (let i = 0; i < P.length; i++) {
      yield; const p = P[i], o = V(p.x - T.x, 0, p.z - T.z).normalize(), n = P[(i + 1) % P.length]; candy(p.x, T.y, p.z, H, 0.1); string(V(T.x, T.y + 12.6, T.z).addScaledVector(o, 1.5), p, 1.6, 0.42, 0.036, false); string(p, n, 0.9, 0.5, 0.055, true);
      kit.push(new THREE.Matrix4().makeRotationY(Math.atan2(-o.x, -o.z)).setPosition(p.x - o.x * 0.12, p.y - 0.35, p.z - o.z * 0.12)); bow(kit, 0.55, '#b3121f'); kit.pop();
      const pts = Array.from({ length: 16 }, (_, k) => { const t = k / 15, a = t * 15.7; return V(p.x + Math.cos(a) * 0.11, T.y + 1.0 + t * 2.6, p.z + Math.sin(a) * 0.11); }); fir.rope(pts, 0.11, R, { dens: 13 }); for (let k = 0; k < 14; k++) { const t = k / 14, a = t * 15.7 + 0.4; bulb(V(p.x + Math.cos(a) * 0.2, T.y + 1.0 + t * 2.6, p.z + Math.sin(a) * 0.2), 0.024, WARM, 3, t); }
    }
    for (const q of plan.props || []) { // strings of lights under the roofs of the stalls
      const c = Math.cos(q.rotY), s = Math.sin(q.rotY), city = q.kind === 'kiosk_city', w = city ? 1.5 : 1.34, y = T.y + (city ? 2.52 : 2.1), at = (x, z, dy = 0) => V(q.x + x * c + z * s, y + dy, q.z - x * s + z * c), f = city ? 1.24 : 0.92; string(at(-w, f), at(w, f), 0.14, 0.2, 0.03, true); for (const e of [-1, 1]) string(at(e * w, f), at(e * w, -0.8, city ? 0 : 0.42), 0.08, 0.26, 0.026, false);
    } yield;
  }

  // --- two arches over the streets, boards face the square
  const boards = [], A = plan ? plan.arches.map((a, i) => ({ ...a, sx: i ? -1 : 1 })) : [1, -1].map((sx) => ({ sx })); for (const { sx, ...pl } of A) {
    yield; const pair = plan ? [0, 1].map((k) => ({ t: V(pl.x, T.y, pl.z + (k ? 1 : -1) * (pl.half + 0.32)) })) : lamps.filter((l) => Math.sign(l.t.x) === sx && Math.abs(l.t.x) > 13); if (pair.length < 2) continue; const [a, b] = pair.sort((p, q) => p.t.z - q.t.z), x = (a.t.x + b.t.x) / 2, z = (a.t.z + b.t.z) / 2, half = (b.t.z - a.t.z) / 2 - 0.32, y = plan ? T.y : Y(x, z), face = plan ? pl.rotY : Math.atan2(T.x - x, 0) || Math.PI / 2 * -sx;
    kit.push(new THREE.Matrix4().makeRotationY(face).setPosition(x, y, z)); const W = half * 2, B0 = 2.95, H = W / 7;
    for (const s of [-1, 1]) {
      const c = new THREE.CylinderGeometry(0.075, 0.075, B0 + H + 0.18, 10, 1); { const u = c.attributes.uv; for (let i = 0; i < u.count; i++) u.setXY(i, u.getX(i) * 0.4, u.getY(i) * 9); } kit.add(c, '#c4101c', { r: 0.25, p: 1, at: [s * half, (B0 + H + 0.18) / 2, 0] }); kit.add(new THREE.SphereGeometry(0.13, 12, 9), '#e0a840', { r: 0.2, m: 1, at: [s * half, B0 + H + 0.28, 0] }); kit.add(new THREE.CylinderGeometry(0.17, 0.2, 0.16, 12), '#1d5a34', { r: 0.6, at: [s * half, 0.08, 0] });
      kit.push(new THREE.Matrix4().makeTranslation(s * (half - 0.02), B0 + H + 0.02, 0.13)); bow(kit, 0.5, '#b3121f'); kit.pop();
    }
    kit.add(new THREE.BoxGeometry(W - 0.15, H, 0.07), '#5a1018', { r: 0.6, at: [0, B0 + H / 2, 0] }); for (const yy of [B0, B0 + H]) kit.add(new THREE.BoxGeometry(W - 0.12, 0.07, 0.13), '#e0a840', { r: 0.3, m: 0.9, at: [0, yy, 0] }); kit.snow = 1; kit.add(new THREE.CylinderGeometry(0.075, 0.075, W - 0.3, 6, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(0), '#eef4ff', { r: 0.9, at: [0, B0 + H + 0.03, 0], sc: [1, 0.7, 1] }); kit.snow = 0.8;
    kit.add(starGeo(0.42, 0.18, 0.1), '#ffc23c', { r: 0.25, m: 0.5, e: 0.4, at: [0, B0 + H + 0.42, 0] }); const M = kit.m.clone(), at = (lx, ly, lz) => V(lx, ly, lz).applyMatrix4(M); kit.pop();
    for (const zz of [0.12, -0.12]) { const q = []; for (let i = 0; i <= 24; i++) { const u = i / 24, sag = Math.abs(Math.sin(u * Math.PI * 4)) * 0.17; q.push(at((u - 0.5) * (W - 0.2), B0 + H + 0.1 - sag, zz)); } fir.rope(q, 0.12, R, { dens: 22, glow: 0.7 }); }
    for (const s of [-1, 1]) for (let k = 0; k < 16; k++) { const t = k / 16, an = t * 22 + s; bulb(at(s * half + Math.cos(an) * 0.1, 0.25 + t * (B0 - 0.2), Math.sin(an) * 0.1), 0.018, WARM, 3, t); }
    for (const f of [1, -1]) { const n = Math.round(W / 0.24); for (let i = 0; i <= n; i++) for (const yy of [B0 - 0.05, B0 + H + 0.02]) { const c = i % 4; bulb(at((i / n - 0.5) * (W - 0.2), yy, f * 0.1), 0.028, yy < B0 ? WARM : COL[c], yy < B0 ? 3 : c < 3 ? c : 0, i / n); } }
    bulb(at(0, B0 + H + 0.42, 0), 0.11, new THREE.Color('#ffb63c'), 4, 0); boards.push({ M, W: W - 0.2, H: H - 0.08, y: B0 + H / 2, side: sx });
  }

  // --- houses round the square: warm icicles under the eaves, wreaths beside the doors
  const houses = [], places = (world.buildings || []).filter((b) => b.access === 'public' && Math.hypot(b.x - T.x, b.z - T.z) < NEAR);
  for (const b of plan ? [] : places) {
    yield;    group = houses.length + 1; const cs = Math.cos(b.rotY || 0), sn = Math.sin(b.rotY || 0), by = Y(b.x, b.z), W = (x, y, z) => V(b.x + x * cs + z * sn, by + y, b.z - x * sn + z * cs), k0 = idxOf(); fir.begin(group);
    try {
      const P = makePlan(b); yield; buildShell(null, null, P, null).next(); const E = P.roofs.main.edges(P.roofs.main.faces()).eave;
      for (const e of E) { const a = V(...e.a), c = V(...e.b), L = a.distanceTo(c); if (!e.level || L < 1.2) continue; const n = Math.round(L / 0.3); for (let i = 0; i <= n; i++) { const p = V(0, 0, 0).lerpVectors(a, c, i / n), drops = [1, 3, 2, 1, 2][i % 5]; for (let q = 0; q < drops; q++) bulb(W(p.x + e.out[0] * 0.05, p.y - 0.07 - q * 0.13, p.z + e.out[1] * 0.05), 0.019, WARM, 3, i / n); } }
    } catch (err) { console.warn('holiday eaves', b.id, err.message); }
    yield; const door = (b.doors || []).find((d) => d.kind === 'entry'); if (door) {
      const lv = b.levels[0], wall = lv.walls.find((w) => w.ext && Math.abs(w.az - w.bz) < 0.01 && Math.abs(w.az - door.z) < 0.2 && Math.min(w.ax, w.bx) <= door.x && Math.max(w.ax, w.bx) >= door.x), busy = []; if (wall) { const d = Math.sign(wall.bx - wall.ax); for (const o of wall.openings || []) { const cx = wall.ax + d * o.t; busy.push([cx - o.w / 2, cx + o.w / 2]); } } busy.push([door.x - door.w / 2, door.x + door.w / 2]);
      let best = null; for (const s of [1, -1]) for (let q = 0.5; q < 2.4; q += 0.1) { const x = door.x + s * (door.w / 2 + q); if (busy.some(([l, r]) => x > l - 0.44 && x < r + 0.44)) continue; if (!best || q < best[1]) best = [x, q]; break; }
      const wx = best ? best[0] : door.x, wy = door.y + (best ? 1.68 : door.h + 0.55), wz = door.z + 0.24, c = [], n = 14; for (let i = 0; i < n; i++) { const a = i / n * 6.283; c.push(W(wx + Math.cos(a) * 0.3, wy + Math.sin(a) * 0.3, wz)); }
      fir.rope(c, 0.115, R, { closed: true, dens: 52, glow: 0.6 }); for (let i = 0; i < 12; i++) { const a = i / 12 * 6.283 + 0.2; if (i % 2) bulb(W(wx + Math.cos(a) * 0.3, wy + Math.sin(a) * 0.3, wz + 0.11), 0.016, WARM, 3, i / 12); else kit.add(new THREE.OctahedronGeometry(0.036, 1), i % 4 ? '#e0a840' : '#c00f1e', { r: 0.15, m: 0.8, at: W(wx + Math.cos(a) * 0.3, wy + Math.sin(a) * 0.3, wz + 0.1).toArray() }); }
      const p = W(wx, wy - 0.29, wz + 0.12); kit.push(new THREE.Matrix4().makeRotationY(b.rotY || 0).setPosition(p.x, p.y, p.z)); bow(kit, 0.36, '#b3121f'); kit.pop();
    }
    fir.end(); kitRanges[group] = [k0, idxOf() - k0]; houses.push({ id: b.id, x: b.x, z: b.z, cs, sn, hw: b.w / 2, hd: b.d / 2, group });
  } group = 0;

  // --- firs in the stone planters
  yield; for (const p of plan ? [] : props) if (p.kind === 'planter' && Math.hypot(p.x - T.x, p.z - T.z) < 70) { yield; const y = Y(p.x, p.z) + (p.y || 0) + 0.6, h = 1.75; fir.tree(p.x, y, p.z, h, R); for (let i = 0; i < 26; i++) { const t = (i + 0.5) / 26, a = t * 19, r = 0.40 * h * Math.pow(1 - t, 0.85) + 0.03, q = V(p.x + Math.cos(a) * r, y + 0.03 + t * h * 0.9, p.z + Math.sin(a) * r); bulb(q, 0.018, WARM, 3, t); if (i % 3 === 0 && t < 0.85) kit.add(new THREE.OctahedronGeometry(0.045 - 0.015 * t, 1), i % 2 ? '#c00f1e' : '#e0a840', { r: 0.12, m: 0.85, at: [p.x + Math.cos(a + 1.4) * r * 1.02, q.y - 0.05, p.z + Math.sin(a + 1.4) * r * 1.02] }); } kit.add(starGeo(0.1, 0.045, 0.03), '#ffc23c', { e: 0.45, r: 0.3, m: 0.5, at: [p.x, y + h * 1.03, p.z] }); }

  // --- snowmen in the round flower beds
  const man = (x, z, s, hat, scarf, rot = null) => {
    kit.snow = 0.25; kit.glow = [0.05, 0.035, 0.015]; kit.push(new THREE.Matrix4().makeRotationY(rot ?? Math.atan2(T.x - x, 13 - z)).scale(V(s, s, s)).setPosition(x, plan ? T.y : Y(x, z) + 0.12, z)); const SN = '#eaf1fb', ball = (r, y, sy = 0.9) => kit.add(new THREE.SphereGeometry(r, plan ? 10 : 14, plan ? 6 : 9), SN, { r: 0.92, at: [0, y, 0], sc: [1, sy, 1], grad: 0.82 }); ball(0.44, 0.32); ball(0.32, 0.90); ball(0.225, 1.33, 0.95);
    for (const e of [-1, 1]) { kit.add(new THREE.OctahedronGeometry(0.027, plan ? 0 : 1), '#15130f', { r: 0.5, at: [e * 0.078, 1.385, 0.2] }); kit.add(new THREE.CylinderGeometry(0.013, 0.02, 0.52, 5), '#4a3322', { r: 0.95, at: [e * 0.47, 1.08, 0.03], rot: [0, 0, -e * 1.05] }); for (const q of plan ? [-1, 1] : [-1, 0, 1]) kit.add(new THREE.CylinderGeometry(0.006, 0.01, 0.15, 3), '#4a3322', { r: 0.95, at: [e * (0.735 + 0.02 * Math.abs(q)), 1.235 + q * 0.05, 0.03 + q * 0.02], rot: [q * 0.3, 0, -e * (1.05 - q * 0.55)] }); }
    for (let i = 0; i < 5; i++) { const a = (i - 2) * 0.32; kit.add(new THREE.IcosahedronGeometry(0.016, 0), '#15130f', { r: 0.6, at: [Math.sin(a) * 0.14, 1.265 - Math.cos(a) * 0.03 + 0.012, 0.197 - Math.abs(a) * 0.045] }); } kit.add(new THREE.ConeGeometry(0.036, 0.27, 8).rotateX(Math.PI / 2), '#e8731c', { r: 0.7, at: [0, 1.33, 0.32] }); for (let i = 0; i < 3; i++) kit.add(new THREE.OctahedronGeometry(0.028, plan ? 0 : 1), '#15130f', { r: 0.5, at: [0, 1.03 - i * 0.125, 0.292 + i * 0.012] });
    kit.add(new THREE.TorusGeometry(0.205, 0.052, 5, 12).rotateX(Math.PI / 2), scarf, { r: 0.9, at: [0, 1.15, 0], sc: [1, 0.85, 1] }); kit.add(new THREE.BoxGeometry(0.105, 0.36, 0.035), scarf, { r: 0.9, at: [0.11, 0.97, 0.275], rot: [-0.2, 0, 0.12] }); kit.add(new THREE.BoxGeometry(0.105, 0.05, 0.037), '#f3ead8', { r: 0.9, at: [0.127, 0.83, 0.303], rot: [-0.2, 0, 0.12] }); kit.snow = 1;
    if (hat === 0) { kit.add(new THREE.CylinderGeometry(0.17, 0.165, 0.27, 16), '#1b1b22', { r: 0.55, at: [0.02, 1.62, -0.02], rot: [-0.06, 0, -0.1] }); kit.add(new THREE.CylinderGeometry(0.275, 0.275, 0.025, 18), '#1b1b22', { r: 0.55, at: [0.008, 1.49, -0.01], rot: [-0.06, 0, -0.1] }); kit.add(new THREE.CylinderGeometry(0.172, 0.17, 0.05, 16), scarf, { r: 0.6, at: [0.012, 1.525, -0.012], rot: [-0.06, 0, -0.1] }); }
    else if (hat === 1) { kit.add(new THREE.CylinderGeometry(0.115, 0.18, 0.24, 14), '#8d99a6', { r: 0.35, m: 0.8, at: [0.03, 1.6, -0.03], rot: [-0.15, 0, -0.2] }); kit.add(new THREE.TorusGeometry(0.18, 0.012, 5, 16).rotateX(Math.PI / 2), '#8d99a6', { r: 0.35, m: 0.8, at: [0.008, 1.48, -0.012], rot: [-0.15, 0, -0.2] }); }
    else { kit.add(new THREE.SphereGeometry(0.215, 14, 8, 0, 6.29, 0, 1.5), '#b3121f', { r: 0.95, at: [0, 1.42, -0.015], rot: [-0.12, 0, 0], sc: [1, 1.05, 1] }); kit.add(new THREE.TorusGeometry(0.212, 0.036, 6, 20).rotateX(Math.PI / 2), '#f3ead8', { r: 0.98, at: [0, 1.43, -0.01], rot: [-0.12, 0, 0] }); kit.add(new THREE.IcosahedronGeometry(0.062, 1), '#f3ead8', { r: 0.98, at: [0, 1.67, -0.045] }); }
    kit.pop();
  };
  yield; if (plan) for (const m of plan.snowmen) { man(m.x, m.z, m.s, m.hat, m.scarf, m.rotY); yield; } else {
  man(-6.85, 9.55, 1, 0, '#b3121f'); yield; man(6.95, 9.4, 1.04, 2, '#1f7a3e'); man(8.35, 9.75, 0.66, 1, '#1f4f9c'); }
  kit.snow = 0; kit.glow = [0, 0, 0]; return { fir, houses, kitRanges, boards };
}

const PLUR = (n, a, b, c) => (n % 10 === 1 && n % 100 !== 11 ? a : n % 10 > 1 && n % 10 < 5 && (n % 100 < 10 || n % 100 > 20) ? b : c), pad = (n) => String(n).padStart(2, '0');
/** Boards of the arches: canvas with two rows, gold letters glow in the dark. */
export class Banner {
  constructor(boards, low, twin = null) {
    if (twin) { this.tex = twin.tex; this.twin = true; } else { this.k = low ? 0.5 : 1; const c = this.cv = document.createElement('canvas'); c.width = 1792 * this.k; c.height = 512 * this.k; this.x = c.getContext('2d', { willReadFrequently: true }); this.t = ['', '']; const t = this.tex = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = low ? 2 : 8; } const t = this.tex;
    const P = [], N = [], U = [], I = [], v = V(0, 0, 0); this.pos = V(0, 0, 0); for (const b of boards) for (const f of [1, -1]) { const o = P.length / 3, r = b.side > 0 ? 0.5 : 0, n = V(0, 0, f).transformDirection(b.M); for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { v.set(sx * b.W / 2 * f, b.y + sy * b.H / 2, f * 0.045).applyMatrix4(b.M); P.push(v.x, v.y, v.z); N.push(n.x, n.y, n.z); U.push((sx + 1) / 2, r + (sy + 1) / 4); } I.push(o, o + 1, o + 2, o, o + 2, o + 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setIndex(I);
    const m = weatherize(new THREE.MeshStandardMaterial({ map: t, roughness: 0.7 }), { snow: 0, wet: 0.3, extraKey: 'holiday-banner', extra: (sh) => { Object.assign(sh.uniforms, HU); sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uOn;').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n{ float l = smoothstep(0.25, 0.75, diffuseColor.g); totalEmissiveRadiance += diffuseColor.rgb * (l * 1.35 + 0.10) * uOn; }'); } });
    this.mesh = new THREE.Mesh(g, m); this.mesh.name = 'holiday-banner'; this.mesh.raycast = () => {};
  }
  row(i, text) {
    if (this.t[i] === text) return; this.t[i] = text; const x = this.x, W = 1792, H = 256, y = i ? 256 : 0; x.save(); x.scale(this.k, this.k); x.beginPath(); x.rect(0, y, W, H); x.clip(); const g = x.createLinearGradient(0, y, 0, y + H); g.addColorStop(0, '#8e0f1c'); g.addColorStop(0.5, '#a81524'); g.addColorStop(1, '#6d0a15'); x.fillStyle = g; x.fillRect(0, y, W, H);
    const R = rng('flakes' + i); x.strokeStyle = 'rgba(255,190,190,.20)'; x.lineWidth = 3; for (let k = 0; k < 30; k++) { const cx = R() * W, cy = y + R() * H, r = R.range(10, 26); x.beginPath(); for (let a = 0; a < 3; a++) { const q = a * Math.PI / 3 + k; x.moveTo(cx - Math.cos(q) * r, cy - Math.sin(q) * r); x.lineTo(cx + Math.cos(q) * r, cy + Math.sin(q) * r); } x.stroke(); }
    x.textAlign = 'center'; x.textBaseline = 'middle'; let s = 158; const font = () => { x.font = `900 ${s}px Georgia,"Times New Roman",serif`; }; font(); const wide = x.measureText(text).width / s; while (wide * s > W - 170 && s > 60) s -= 4; font(); x.lineJoin = 'round'; x.lineWidth = 16; x.strokeStyle = '#4a0510'; x.strokeText(text, W / 2, y + H / 2 + 8); const q = x.createLinearGradient(0, y + 50, 0, y + 210); q.addColorStop(0, '#fff3c4'); q.addColorStop(0.55, '#ffd970'); q.addColorStop(1, '#f7b83c'); x.fillStyle = q; x.fillText(text, W / 2, y + H / 2 + 8);
    for (const e of [-1, 1]) { const cx = W / 2 + e * (W / 2 - 52), cy = y + H / 2; x.fillStyle = '#ffd970'; x.beginPath(); for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + k * Math.PI / 5, r = k % 2 ? 13 : 30; x.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); } x.fill(); } x.restore(); this.tex.needsUpdate = true;
  }
  /** `left` seconds to the midnight of `event` (≤ 0: it has come). */
  set(event, year, left, happy) {
    const old = event === 'oldnewyear', day = 86400; this.row(0, old && left < 2 * day ? 'Зі Старим Новим роком!' : 'З Новим роком!');
    const n = Math.max(0, Math.ceil(left)), h = Math.floor(n / 3600), m = Math.floor(n % 3600 / 60), s = n % 60, d = Math.ceil(n / day), what = old ? 'До Старого Нового року' : 'До Нового року';
    this.row(1, left <= 0 ? happy || (old ? 'Зі Старим Новим роком!' : `З Новим ${year} роком!`) : old && left > 2 * day ? `З Новим ${year} роком!` : left > 2 * day ? `${what} ${d} ${PLUR(d, 'день', 'дні', 'днів')}` : h > 0 ? `${what} ${h} год ${pad(m)} хв` : m > 0 ? `${what} ${pad(m)}:${pad(s)}` : `${what} ${s}`);
  }
  dispose() { if (!this.twin) this.tex.dispose(); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
void G;
