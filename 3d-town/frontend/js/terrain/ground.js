/** Ground: one conforming adaptive mesh + raised sidewalks/curbs, one splat shader driven by the distance-field masks. */
import * as THREE from 'three';
import { G, clamp, rng, toWorld } from '../lib/shared.js';
import { RANGE, SHORE_RANGE, walkLine, smoothLine } from './fields.js';
import { bakeMaps, groundMaterial } from './groundmat.js';
import { compiled, gpuDone, offscreen } from './slice.js';

export const WALK_Y = 0.045, CURB_Y = 0.075;

/** shore: surfaces end at the waterline (their distance becomes positive in water). */
function* maskTexture(F, chans, shore = null) {
  const { w, h } = F, d = new Uint8ClampedArray(w * h * 4), step = 100000;
  for (let c = 0; c < chans.length; c++) { const [g, r] = chans[c], k = 127.5 / r; for (let s = 0; s < g.length; s += step) { const e = Math.min(g.length, s + step); if (shore) for (let i = s; i < e; i++) d[i * 4 + c] = 127 + Math.max(g[i], -shore[i]) * k; else for (let i = s; i < e; i++) d[i * 4 + c] = 127 + g[i] * k; yield; } }
  return dataTex(d, w, h);
}
function dataTex(d, w, h) {
  const t = new THREE.DataTexture(new Uint8Array(d.buffer), w, h, THREE.RGBAFormat); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}

/** Quadtree with shared border vertices → no cracks. finest = 1 m near water, rims and slopes. */
function* terrainGeometry(F, world, fine, circles) {
  const NX = Math.ceil(F.sx / 8), NZ = Math.ceil(F.sz / 8), W = NX * 8 + 1, key = (i, j) => j * W + i, leaves = [], used = new Set();
  const X = (i) => F.x0 + i, Z = (j) => F.z0 + j;
  const want = (i, j, s) => {
    const x = X(i + s / 2), z = Z(j + s / 2), sh = F.at(F.shore, x, z), e = F.at(F.edge, x, z);
    if (e < -s * 0.75 - 2.2) return 99;                                // off the island
    if (sh > -s * 0.75 - 3 && sh < s * 0.75 + 0.3) return fine;
    if (Math.abs(e + 0.75) < s * 0.75 + 0.8) return fine;
    for (const h of world.hills || []) if (Math.hypot(x - h.x, z - h.z) < h.r + s * 0.7) return Math.max(fine, h.h / (h.r * h.r) > 0.03 ? 1 : 2);
    return 8;
  };
  const split = (i, j, s) => {
    const q = want(i, j, s); if (q === 99) return;
    if (s > q) { const h = s / 2; split(i, j, h); split(i + h, j, h); split(i, j + h, h); split(i + h, j + h, h); return; }
    leaves.push(i, j, s); used.add(key(i, j)).add(key(i + s, j)).add(key(i, j + s)).add(key(i + s, j + s));
  };
  // 64 m tiles: index ranges stay local, so the mesh can be cut into chunks along `tiles`
  for (let J = 0; J < NZ; J += 8) for (let I = 0; I < NX; I += 8) { yield; for (let j = J; j < Math.min(NZ, J + 8); j++) for (let i = I; i < Math.min(NX, I + 8); i++) split(i * 8, j * 8, 8); }
  // 0 no paving within reach, 2 touches a round plaza, 1 anything else (the fields are distances: a sparse probe is exact enough)
  const kindOf = (i, j, s) => {
    const n = Math.max(1, s >> 1), d = s / n, reach = 0.95 + d * 0.71; let k = 0;
    for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) {
      const x = X(i + (a + 0.5) * d), z = Z(j + (b + 0.5) * d);
      for (const c of circles) if (Math.hypot(x - c.x, z - c.z) < c.r + reach) return 2;
      if (!k && Math.min(F.at(F.asphalt, x, z), F.at(F.cobble, x, z), F.at(F.slab, x, z), F.at(F.gravel, x, z)) < reach) k = 1;
    }
    return k;
  };

  const pos = [], land = [], parts = [[], [], []], vid = new Map(), cut = new Map();
  const add = (x, z, l) => { pos.push(x, F.height(x, z), z); land.push(l); return land.length - 1; };
  const V = (i, j) => { const k = key(i, j) * 2; let v = vid.get(k); if (v === undefined) { const x = X(i), z = Z(j); vid.set(k, v = add(x, z, F.land(x, z) + 0.12)); } return v; };
  const mid = (a, b) => {
    const k = a < b ? a * 4e6 + b : b * 4e6 + a; let v = cut.get(k);
    if (v === undefined) { const t = land[a] / (land[a] - land[b]); cut.set(k, v = add(pos[a * 3] + (pos[b * 3] - pos[a * 3]) * t, pos[a * 3 + 2] + (pos[b * 3 + 2] - pos[a * 3 + 2]) * t, 1e-6)); }
    return v;
  };
  let idx = parts[0]; const tri = (a, b, c) => {
    const t = [a, b, c], o = [];
    for (let i = 0; i < 3; i++) { const p = t[i], q = t[(i + 1) % 3]; if (land[p] > 0) o.push(p); if ((land[p] > 0) !== (land[q] > 0)) o.push(mid(p, q)); }
    for (let i = 2; i < o.length; i++) idx.push(o[0], o[i - 1], o[i]);
  };
  for (let l = 0; l < leaves.length; l += 3) {
    const i = leaves[l], j = leaves[l + 1], s = leaves[l + 2], ring = []; idx = parts[kindOf(i, j, s)]; if (l % 90 === 0) yield;
    for (let k = 0; k < s; k++) if (used.has(key(i, j + k))) ring.push(V(i, j + k));
    for (let k = 0; k < s; k++) if (used.has(key(i + k, j + s))) ring.push(V(i + k, j + s));
    for (let k = 0; k < s; k++) if (used.has(key(i + s, j + s - k))) ring.push(V(i + s, j + s - k));
    for (let k = 0; k < s; k++) if (used.has(key(i + s - k, j))) ring.push(V(i + s - k, j));
    if (ring.length === 4) { if ((i + j) / s & 1) { tri(ring[0], ring[1], ring[2]); tri(ring[0], ring[2], ring[3]); } else { tri(ring[1], ring[2], ring[3]); tri(ring[1], ring[3], ring[0]); } } else {
      const x = X(i + s / 2), z = Z(j + s / 2), c = add(x, z, F.land(x, z) + 0.12);
      for (let k = 0; k < ring.length; k++) tri(c, ring[k], ring[(k + 1) % ring.length]);
    }
  }
  return { pos, parts };
}

/** Raised sidewalks (clipped cell mesh) and curb stones along both borders. Lowered at crossings. */
/** box {x0, z0, sx, sz}: only that part (a chunk of the city), following the relief. */
export function* sidewalks(F, out, drop, deck, box = null, cell = 1.2) {
  const B = box || F, H = box ? (x, z) => F.ground(x, z) : () => 0;
  const f = (x, z) => { const s = F.at(F.shore, x, z); return Math.max(F.at(F.wide, x, z), -F.at(F.asphalt, x, z), -F.at(F.street, x, z), 0.35 - s, 0.2 - F.at(F.edge, x, z), -deck(x, z)); };
  const nx = Math.ceil(B.sx / cell - 1e-6), nz = Math.ceil(B.sz / cell - 1e-6), W = nx + 1, v = new Float32Array(W * (nz + 1));
  let any = false;
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) { if (i === 0 && j % 12 === 0) yield; const x = B.x0 + i * cell, z = B.z0 + j * cell; const q = F.at(F.wide, x, z) < 1 ? f(x, z) : 1; v[j * W + i] = q || 1e-5; any ||= q < 0; }
  if (!any) return;
  const push = (x, y, z, n, k, s) => { out.pos.push(x, y, z); out.nrm.push(n[0], n[1], n[2]); out.kind.push(k); out.s.push(s); return out.kind.length - 1; }, up = [0, 1, 0];
  const vm = new Map(), vert = (id, x, z) => { let q = vm.get(id); if (q === undefined) vm.set(id, q = push(x, H(x, z) + WALK_Y * (0.35 + 0.65 * drop(x, z)), z, box ? F.normal(x, z) : up, 1, 0)); return q; };
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    if (i === 0 && j % 16 === 0) yield; if (v[j * W + i] >= 0 && v[j * W + i + 1] >= 0 && v[j * W + W + i] >= 0 && v[j * W + W + i + 1] >= 0) continue;
    const c = [[i, j], [i, j + 1], [i + 1, j + 1], [i + 1, j]], o = [];
    const val = c.map(([a, b]) => v[b * W + a]); if (val.every((q) => q >= 0)) continue;
    for (let k = 0; k < 4; k++) {
      const [a, b] = c[k], [p, q] = c[(k + 1) % 4], va = val[k], vb = val[(k + 1) % 4], ia = b * W + a, ib = q * W + p;
      if (va < 0) o.push(vert(ia * 3, B.x0 + a * cell, B.z0 + b * cell));
      if ((va < 0) !== (vb < 0)) { const lo = Math.min(ia, ib), dir = Math.abs(ia - ib) === 1 ? 1 : 2, t = va / (va - vb); o.push(vert(lo * 3 + dir, B.x0 + (a + (p - a) * t) * cell, B.z0 + (b + (q - b) * t) * cell)); }
    }
    for (let k = 2; k < o.length; k++) out.idx.push(o[0], o[k - 1], o[k]);
  }
  for (const line of yield* F.contours((x, z) => (F.at(F.wide, x, z) < 1 ? f(x, z) : 1), cell, B)) {
    const p = simplify(smoothLine(line, 1), 0.025); let s = 0, prev = null;
    for (let i = 0; i < p.length; i++) {
      if (i % 40 === 0) yield; const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)]; let tx = b[0] - a[0], tz = b[1] - a[1]; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
      if (i) s += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
      let ox = -tz, oz = tx; const [x, z] = p[i];
      if (box && !line.closed && (i === 0 || i === p.length - 1)) { const e = 0.3, gx = f(x + e, z) - f(x - e, z), gz = f(x, z + e) - f(x, z - e), q = Math.hypot(gx, gz); if (q > 1e-4) { ox = gx / q; oz = gz / q; } }   // both chunks see the same direction at their common border if (f(x + ox * 0.3, z + oz * 0.3) < f(x - ox * 0.3, z - oz * 0.3)) { ox = -ox; oz = -oz; }   // outwards
      const road = F.at(F.asphalt, x, z) < 0.25, k = 0.35 + 0.65 * drop(x, z), top = (road ? CURB_Y : 0.058) * k, wIn = road ? 0.2 : 0.12, bev = 0.03;
      const prof = road ? [[-wIn, WALK_Y * k - 0.02], [-wIn + 0.015, top], [0.02 - bev, top], [0.03, top - bev], [0.045, -0.06]] : [[-wIn, top], [0.02 - bev, top], [0.045, -0.06]];
      const ns = road ? [[-0.7, 0.7], [0, 1], [0.25, 0.97], [0.85, 0.5], [1, 0.05]] : [[-0.1, 1], [0.35, 0.93], [1, 0.1]];
      const h = H(x, z), row = prof.map(([o, y], q) => push(x + ox * o, h + y, z + oz * o, [ox * ns[q][0], ns[q][1], oz * ns[q][0]], road ? 2 : 2.4, s));
      if (prev) { const flip = ox * tz - oz * tx > 0; for (let q = 0; q + 1 < Math.min(prev.length, row.length); q++) { const A = prev[q], B = row[q], C = row[q + 1], D = prev[q + 1]; if (flip) out.idx.push(A, B, C, A, C, D); else out.idx.push(A, C, B, A, D, C); } }
      prev = row;
    }
  }
}

/** Douglas–Peucker: long straight curbs need few segments. */
export function simplify(p, tol) {
  const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1; if (p.length > 8) keep[p.length >> 1] = 1;
  const go = (a, b) => { if (b - a < 2) return; const [x, z] = p[a], dx = p[b][0] - x, dz = p[b][1] - z, l = Math.hypot(dx, dz) || 1e-9; let m = 0, k = 0; for (let i = a + 1; i < b; i++) { const d = Math.abs((p[i][0] - x) * dz - (p[i][1] - z) * dx) / l; if (d > m) { m = d; k = i; } } if (m > tol || l > 9) { k ||= (a + b) >> 1; keep[k] = 1; go(a, k); go(k, b); } };
  if (p.length > 8) { go(0, p.length >> 1); go(p.length >> 1, p.length - 1); } else keep.fill(1);
  return p.filter((_, i) => keep[i]);
}

export class Ground {
  /** addPaving(out): generator that appends the paving of stone bridges. */
  *steps(ctx, F, surf, uni, addPaving) {
    const { world } = ctx, q = this.quality = ctx.quality;
    this.uni = uni; this.renderer = ctx.renderer;
    const crossings = this.crossings = yield* findCrossings(F, world);
    const drop = (x, z) => { let k = 1; for (const c of crossings) { const dx = x - c.x, dz = z - c.z, u = Math.abs(dx * c.nx + dz * c.nz); if (Math.abs(dx * c.tx + dz * c.tz) < c.w + 3) k = Math.min(k, clamp((u - c.hw + 0.1) / 0.9, 0, 1)); } return k; };
    const circ = [0, 1, 2].map((i) => { const c = F.circles[i]; return c && Math.abs(c.r - surf.plazaR) < surf.plazaR * 0.75 ? new THREE.Vector3(c.x, c.z, c.r) : new THREE.Vector3(0, 0, 0); });
    const t = yield* terrainGeometry(F, world, q === 'low' ? 2 : 1, circ.filter((c) => c.z > 0).map((c) => ({ x: c.x, z: c.y, r: c.z })));
    const out = { pos: t.pos, idx: [], nrm: [], kind: [], s: [] }, n = [0, 1, 0];
    for (let i = 0; i < t.pos.length; i += 3) { if (i % 450 === 0) yield; F.normal(t.pos[i], t.pos[i + 2], n); out.nrm.push(n[0], n[1], n[2]); out.kind.push(0); out.s.push(0); }
    // signed distance to the nearest bridge deck rectangle: raised walks end where a deck begins
    const decks = (world.bridges || []).map((b) => [b.x, b.z, Math.cos(b.rotY), Math.sin(b.rotY), b.width / 2 + 0.6, b.length / 2 - 0.5]);
    const deck = (x, z) => { let d = 9; for (const [bx, bz, c, s, w, l] of decks) { const dx = x - bx, dz = z - bz; d = Math.min(d, Math.max(Math.abs(dx * c - dz * s) - w, Math.abs(dx * s + dz * c) - l)); } return d; };
    yield* sidewalks(F, out, drop, deck); if (addPaving) yield* addPaving(out);
    const g = new THREE.BufferGeometry(); yield;
    g.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3)); yield; g.setAttribute('normal', new THREE.Float32BufferAttribute(out.nrm, 3)); yield;
    const ks = new Float32Array(out.kind.length * 2); for (let i = 0; i < out.kind.length; i++) { ks[i * 2] = out.kind[i]; ks[i * 2 + 1] = out.s[i]; }
    g.setAttribute('aKS', new THREE.BufferAttribute(ks, 2)); yield;
    // one index range per surface class, each with its own small shader
    const parts = [...t.parts, out.idx], index = new Uint32Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0;
    parts.forEach((p, i) => { index.set(p, o); if (p.length) g.addGroup(o, p.length, i); o += p.length; }); g.setIndex(new THREE.BufferAttribute(index, 1)); g.computeBoundingSphere(); yield;

    const bank = new Float32Array(F.w * F.h); for (let j = 0, k = 0; j < F.h; j++) { if (j % 24 === 0) yield; for (let i = 0; i < F.w; i++, k++) bank[k] = F.coarse(F.built, F.x0 + i * F.step, F.z0 + j * F.step) * 2 - 1; }
    this.tex = [yield* maskTexture(F, [[F.asphalt, RANGE], [F.cobble, RANGE], [F.slab, RANGE], [F.gravel, RANGE]], F.shore), yield* maskTexture(F, [[F.dirt, RANGE], [F.build, RANGE], [F.shore, SHORE_RANGE], [bank, 1]]), dataTex(F.zoneTex.data, F.zoneTex.w, F.zoneTex.h)];
    // texel centres sit on grid nodes
    uni.uRect = { value: new THREE.Vector4(F.x0 - F.step / 2, F.z0 - F.step / 2, 1 / F.sx, 1 / F.sz) };
    this.maps = yield* bakeMaps(ctx.renderer, this.tex, uni.uRect.value, q);
    this.tex[1].dispose(); this.tex[2].dispose(); this.tex.length = 1;          // only needed for baking
    this.uniforms = { ...surf.uniforms, uM0: { value: this.tex[0] }, uMac: { value: this.maps[0].texture }, uCls: { value: this.maps[1].texture }, uNz: { value: this.maps[2].texture }, uRect: uni.uRect, uCirc: { value: circ }, uPR: { value: surf.plazaR }, uRain: uni.uRain, uSky: uni.uSky, uSeason: uni.uSeason, uReflK: uni.uReflK };
    ctx.renderer.initTexture(this.tex[0]); yield; this.sets = []; this.wx = this._weather();
    this.mesh = new THREE.Mesh(g, this._set(this.wx)); this.mesh.name = 'ground'; this.mesh.receiveShadow = true; this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 2;            // after walls and trees: they hide much of the expensive ground shader
    this.decals = yield* decalMesh(F, world, crossings, ctx);
    return this;
  }
  _weather() { const s = G.snow.value; return s > 0.7 ? 3 : s > 0.01 ? 2 : G.wet.value > 0.01 ? 1 : 0; }
  _set(wx) { return (this.sets[wx] ||= [0, 1, 2, 3].map((c) => groundMaterial(this.quality, this.uniforms, c, wx))); }
  /** Weather changes swap to shaders that have been compiled in the background, one per frame. */
  update(ctx) {
    const want = this._weather(), w = this.warming;
    if (w) {
      if (w.i < 4) w.jobs.push(warmUp(ctx, new THREE.Mesh(this.mesh.geometry, this._set(w.wx)[w.i++])));
      else if (w.jobs.every((j) => j.done())) { w.jobs.forEach((j) => j.scene.clear()); this.warming = null; (this.warm ||= [])[w.wx] = true; }
    } else if (want !== this.wx) { if (this.warm?.[want]) { this.warm[this.wx] = true; this.wx = want; this.mesh.material = this.sets[want]; } else this.warming = { wx: want, i: 0, jobs: [] }; }
  }
  /** Also called for a build that was abandoned half-way: any part may be missing. */
  dispose() { this.mesh?.geometry.dispose(); this.sets?.forEach((s) => s?.forEach((m) => m.dispose())); this.tex?.forEach((t) => t.dispose()); this.maps?.forEach((t) => t.dispose()); if (this.decals) { this.decals.geometry.dispose(); this.decals.material.dispose(); } }
}

/** Starts compiling an object's materials exactly as the frame will use them; done() tells when the driver is ready. */
export function warmUp(ctx, object) {
  const { renderer, scene, camera, env } = ctx, holder = new THREE.Scene(), mats = new Set(); holder.add(object); object.traverse?.((o) => { if (o.material) for (const m of [].concat(o.material)) mats.add(m); });
  const old = renderer.getRenderTarget();
  try { renderer.setRenderTarget(env?.q?.post && env.post?.scene ? env.post.scene : null); renderer.compile(holder, camera, scene); } catch { /* the first draw compiles it */ } finally { renderer.setRenderTarget(old); }
  return { scene: holder, done: compiled(renderer, [...mats]) };
}
/** Sends geometry to the GPU ahead of the first frame, mesh by mesh (generator). */
export function* upload(renderer, meshes) {
  const holder = new THREE.Scene(), cam = new THREE.Camera(), rt = new THREE.WebGLRenderTarget(1, 1), m = holder.overrideMaterial = new THREE.ShaderMaterial({ vertexShader: 'void main(){ gl_Position=vec4(2.,2.,2.,1.); }', fragmentShader: 'void main(){ gl_FragColor=vec4(0.); }' });
  const draw = (fn) => offscreen(renderer, () => { renderer.setRenderTarget(rt); fn(); });
  try {
    const probe = new THREE.Mesh(meshes[0].geometry, m); probe.frustumCulled = false; holder.add(probe); draw(() => renderer.compile(holder, cam)); yield compiled(renderer, [m]);
    for (const o of meshes) { probe.geometry = o.geometry; draw(() => renderer.render(holder, cam)); yield gpuDone(renderer); }
  } finally { m.dispose(); rt.dispose(); }
}

/** Zebra places: world.crossings (rotY looks across the road), otherwise where a walkway centre line crosses or ends at the carriageway, at least 9 m apart. */
function* findCrossings(F, world) {
  if (world.crossings?.length) return world.crossings.map((c) => ({ x: c.x, z: c.z, tx: Math.sin(c.rotY), tz: Math.cos(c.rotY), nx: Math.cos(c.rotY), nz: -Math.sin(c.rotY), w: c.length / 2, hw: c.width / 2 }));
  const out = [], roads = F.roads.filter((r) => r.surface === 'asphalt' && r.kind === 'road');
  const add = (x, z) => {
    let best = null;
    for (const r of roads) for (let i = 1; i < r.pts.length; i++) {
      const [ax, az] = r.pts[i - 1], [bx, bz] = r.pts[i], dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz; if (l2 < 1e-6) continue;
      const u = clamp(((x - ax) * dx + (z - az) * dz) / l2, 0, 1), px = ax + dx * u, pz = az + dz * u, d = Math.hypot(x - px, z - pz);
      if (!best || d < best.d) best = { d, x: px, z: pz, nx: dx / Math.sqrt(l2), nz: dz / Math.sqrt(l2), w: r.width / 2, hw: 1.35, r };
    }
    if (!best || best.d > best.w + 1.2) return;
    const near = roads.filter((r) => r !== best.r).some((r) => r.pts.some((q) => Math.hypot(q[0] - best.x, q[1] - best.z) < r.width / 2 + 2.5));
    if (near || F.at(F.shore, best.x, best.z) < 3 || out.some((c) => Math.hypot(c.x - best.x, c.z - best.z) < 9)) return;
    best.tx = -best.nz; best.tz = best.nx; out.push(best);
  };
  for (const r of F.roads) if (r.surface !== 'asphalt') { yield; let was = false; walkLine(r.pts, 0.5, (x, z) => { const on = F.at(F.asphalt, x, z) < -0.4; if (on && !was) add(x, z); was = on; }); const e = [r.pts[0], r.pts[r.pts.length - 1]]; if (!r.closed) for (const [x, z] of e) if (F.at(F.wide, x, z) < 0.6) add(x, z); }
  return out;
}

/** Worn road paint: centre dashes, zebras, stop lines, parking bays. */
function* decalMesh(F, world, crossings, ctx) {
  const pos = [], uv = [], idx = [];
  // paint follows the deck of stone road bridges
  const Y = (x, z) => { for (const b of world.bridges || []) { if (b.material !== 'stone') continue; const c = Math.cos(b.rotY), s = Math.sin(b.rotY), v = (x - b.x) * s + (z - b.z) * c, t = 2 * v / b.length; if (Math.abs(t) < 1 && Math.abs((x - b.x) * c - (z - b.z) * s) < b.width / 2) return 0.05 * Math.min(1, (1 - Math.abs(t)) * b.length / 2.4) + b.rise * (1 - t * t) + 0.014; } return 0.006; };
  const quad = (a, b, c, d) => { const n = pos.length / 3; for (const p of [a, b, c, d]) { pos.push(p[0], Y(p[0], p[1]), p[1]); uv.push(p[0], p[1]); } idx.push(n, n + 1, n + 2, n, n + 2, n + 3); };
  const bar = (x, z, tx, tz, l, w) => { const a = tx * l / 2, b = tz * l / 2, c = -tz * w / 2, d = tx * w / 2; quad([x - a - c, z - b - d], [x - a + c, z - b + d], [x + a + c, z + b + d], [x + a - c, z + b - d]); };
  const roads = F.roads.filter((r) => r.surface === 'asphalt' && r.kind === 'road' && r.width >= 3.8);
  const clear = (x, z, self) => !crossings.some((c) => Math.hypot(c.x - x, c.z - z) < c.hw + 1.4) && !roads.some((r) => r !== self && nearLine(r.pts, x, z) < r.width / 2 + 0.9);
  for (const r of roads) { const at = []; walkLine(r.pts, 2.6, (...a) => at.push(a)); let n = 0; for (const [x, z, tx, tz] of at) { if (n++ % 8 === 0) yield; if (clear(x, z, r) && F.at(F.asphalt, x, z) < -r.width * 0.36) bar(x, z, tx, tz, 1.25, 0.11); } }
  for (const c of crossings) {
    yield;
    const n = Math.max(3, Math.floor((c.w * 2 - 0.5) / 0.85));
    for (let i = 0; i < n; i++) { const o = (i - (n - 1) / 2) * 0.85; bar(c.x + c.tx * o, c.z + c.tz * o, c.nx, c.nz, c.hw * 2 - 0.3, 0.46); }
    for (const s of [-1, 1]) { const o = -s * c.w / 2; bar(c.x + c.nx * s * (c.hw + 0.75) + c.tx * o, c.z + c.nz * s * (c.hw + 0.75) + c.tz * o, c.tx, c.tz, c.w - 0.35, 0.2); }
  }
  const bays = world.parkings?.length ? world.parkings : (world.props || []).filter((p) => /^car_|^van$/.test(p.kind) && (world.zones || []).some((z) => z.type === 'parking' && insideP(z.poly, p.x, p.z)));
  for (const p of bays) {
    const at = (x, z) => toWorld(p, x, z), hw = (p.w || 2.44) / 2, hd = (p.d || 5) / 2;
    for (const [x0, z0, x1, z1] of [[-hw, -hd, -hw, hd], [hw, -hd, hw, hd], [-hw, hd, hw, hd]]) { const a = at(x0, z0), b = at(x1, z1), l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (F.at(F.asphalt, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2) < -0.1) bar((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (b[0] - a[0]) / l, (b[1] - a[1]) / l, l + 0.1, 0.1); }
  }
  if (!idx.length) return null;
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); g.setIndex(idx);
  const m = new THREE.MeshStandardMaterial({ color: '#d9d2c2', roughness: 0.75, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { gSnow: G.snow, gWet: G.wet });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n varying vec2 vQ;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vQ=uv;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\n varying vec2 vQ; uniform float gSnow,gWet; float dh(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5453);} float dn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(dh(i),dh(i+vec2(1,0)),f.x),mix(dh(i+vec2(0,1)),dh(i+vec2(1,1)),f.x),f.y);}`)
      .replace('#include <color_fragment>', 'float wr=dn(vQ*3.)*.45+dn(vQ*14.)*.35+dn(vQ*46.)*.2; diffuseColor.a=(.30+.58*smoothstep(.22,.55,wr))*(1.-smoothstep(.15,.6,gSnow)); diffuseColor.rgb*=1.-.25*gWet;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(roughness,.3,gWet);');
  };
  const mesh = new THREE.Mesh(g, m); mesh.receiveShadow = true; mesh.renderOrder = 3; mesh.name = 'road-paint'; return mesh;
}
const insideP = (p, x, z) => { let r = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > z) !== (p[j][1] > z) && x < (p[j][0] - p[i][0]) * (z - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) r = !r; return r; };
export function nearLine(p, x, z) { let b = 1e9; for (let i = 1; i < p.length; i++) { const [ax, az] = p[i - 1], dx = p[i][0] - ax, dz = p[i][1] - az, u = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1e-9), 0, 1); b = Math.min(b, Math.hypot(x - ax - dx * u, z - az - dz * u)); } return b; }
