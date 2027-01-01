/**
 * Ordinary houses beyond the view ring (CONTRACT §24): all of the city in one draw, culled house by house, ≤ 100 triangles each: outer walls, the real roof,
 * windows with their frames, chimney, porch, towers. Shapes and colours come from the same plan and roof code as the near houses, so that nothing jumps when they change places.
 *   setRows(rows)        index.json `far` without blocks and landmarks: [x, z, rotY, w, d, height, ground, wall, roof, id]
 *   setHome(m)           design of an owner {b, design: {plan, porch, style} | null, x, z} (message op 'home'), loaded or not
 *   setRecord(b)         a full record, when a loaded house gets another shape · want(id) look again: plot, site, built and paint are read from Buildings.mem
 *   near(id, on)         the real house is there (the distant one melts away in FADE seconds) or is gone (it is back at once)
 * Shapes: shared/farhouses.json, made by tools/worldgen/farhouses.py. A house missing there gets a plain body with a gable roof.
 */
import * as THREE from 'three';
import { G, rng, weatherize } from '../lib/shared.js';
import { L, LAYERS, SCALE } from './textures.js';
import { Mesher } from './mesher.js';
import { makePlan, enter } from './plan.js';
import { planRoofs } from './shell.js';
import { ROOF_LAYER, planeAxes, upward } from './roof.js';
import { BU } from './blockmat.js';

const MAX = 100, VERTS = 212, SPARE = 16, FADE = 0.5, WALL = { timber: L.PLASTER, plaster: L.PLASTER, stone: L.STONE, brick: L.BRICK, logs: L.WOOD, siding: L.SIDING, panel: L.PANEL };
const hex = (n) => `#${n.toString(16).padStart(6, '0')}`, _c = new THREE.Color(), _m = new THREE.Matrix4();

// ---- shape ------------------------------------------------------------------------------------------------------------
/** What the distance needs of a full record (house at height 0 or on its hill). */
export function lightOf(b) {
  const y = b.y && Math.abs(b.levels[0].y - b.y) < 0.5 ? b.y : 0, doors = new Map((b.doors || []).map((d) => [d.id, d])), low = (f) => { const o = { ...f }; for (const k of ['y', 'y0', 'y1', 'roofY']) if (y && typeof o[k] === 'number') o[k] -= y; return o; };
  return { w: b.w, d: b.d, style: { ...b.style }, doors: (b.doors || []).filter((d) => d.kind === 'entry').slice(0, 1).map((d) => ({ id: 'd', kind: 'entry', x: d.x })), features: (b.features || []).map(low),
    levels: b.levels.map((l) => ({ level: l.level, y: l.y - y, h: l.h, outline: l.outline, rooms: [], walls: l.walls.filter((w) => w.ext).map((w) => ({ ...w, openings: (w.openings || []).map((o) => ({ ...o, door: undefined, color: doors.get(o.door)?.color })) })) })) };
}
/** Body and gable roof for a house nobody has described. */
function plain([, , , w, d, h, , wall, roof]) {
  const n = Math.max(1, Math.round((h - 2.8) / 3)), P = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
  return { w, d, doors: [], features: [], style: { wall: 'plaster', wallColor: hex(wall), roof: 'gable', roofRidge: 'x', roofPitch: 35, roofMat: 'tile', roofColor: hex(roof) }, levels: Array.from({ length: n }, (_, i) => ({ level: i, y: 0.2 + 3 * i, h: 2.8, outline: P, rooms: [], walls: P.map((a, k) => { const b = P[(k + 1) % 4], len = Math.hypot(b[0] - a[0], b[1] - a[1]), c = Math.floor(len / 3); return { ax: a[0], az: a[1], bx: b[0], bz: b[1], ext: true, openings: Array.from({ length: c }, (_q, j) => ({ kind: 'window', t: len * (j + 0.5) / c, w: 1.2, h: 1.3, sill: 0.9 })) }; }) })) };
}
const size = (f) => (Math.abs(Math.sin(f.rotY ?? 0)) > 0.7 ? [f.d, f.w] : [f.w, f.d]);
/** Without points that lie on a line between their neighbours or on top of each other. */
function tidy(p) { const q = p.filter((a, i) => { const c = p[(i + 1) % p.length]; return Math.hypot(a[0] - c[0], a[1] - c[1]) > 0.04; }); return q.filter((a, i) => { const b = q[(i + q.length - 1) % q.length], c = q[(i + 1) % q.length], l = Math.hypot(c[0] - b[0], c[1] - b[1]) || 1; return Math.abs((a[0] - b[0]) * (c[1] - b[1]) - (a[1] - b[1]) * (c[0] - b[0])) / l > 0.03; }); }
const spread = (p) => { let s = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s) / 2; };
/** A second colour in few bits: shutters in one byte, beams in two. */
const c8 = (c) => { _c.set(c); const q = (v, k) => Math.round(Math.sqrt(v) * k); return 1 + q(_c.r, 5) * 36 + q(_c.g, 5) * 6 + q(_c.b, 5); }, c16 = (c) => { _c.set(c); const q = (v, k) => Math.round(Math.sqrt(v) * k), n = q(_c.r, 31) * 2048 + q(_c.g, 63) * 32 + q(_c.b, 31); return [n >> 8, n & 255]; };
/** Frame, pane and shutters of a window in two triangles; the shader draws them. uv = metres from the corner, meta = colour of the shutters, kind, width, height. */
function glass(m, x0, y0, x1, y1, z, trim, pub, shut = null) {
  m.mat(L.PLAIN, trim); if (shut) { m.layer = 0; x0 -= 0.46; x1 += 0.46; } m.grow(4, 6); const s = m.n, N = m.D(0, 0, 1), rank = m.rand(); m.group = pub ? 2 : 1; m.flags = Math.min(255, (x1 - x0) * 50); m.aux = Math.min(255, (y1 - y0) * 50);
  for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) { const i = m.vert(m.P(x, y, z), N, 0, 0, rank); m.uv[i * 2] = x - x0; m.uv[i * 2 + 1] = y - y0; m.meta[i * 4] = shut ? c8(shut) : 0; } m.tri3(s, s + 1, s + 2); m.tri3(s, s + 2, s + 3); m.group = m.flags = m.aux = 0;
}

/** Writes one house into m: walls and roof always, then the rest in order of how much it is seen, until `max` triangles are used. */
export function farShape(m, rec, max = MAX, pub = false) {
  const b = { ...rec, id: 'far', lights: [], style: rec.style, features: (rec.features || []).map((f) => (f.roof === 'cone' ? { ...f, roof: 'pyramid' } : { ...f })) }, P = makePlan(b), { S } = P, n = b.levels.length, last = b.levels[n - 1], eave = last.y + last.h, R = planRoofs(P, eave), lay = WALL[S.wall] ?? L.PLASTER, col = S.wall === 'logs' ? S.log : S.color, tile = ROOF_LAYER[S.roofMat] ?? L.RTILE, more = [], beam = c16(S.beam);
  const put = (rank, tris, fn) => more.push([rank, tris, fn]); m.group = m.flags = m.aux = 0;
  // walls: one piece over all storeys where they stand above each other
  const list = [...P.facades].sort((a, c) => c.level - a.level), done = new Set();
  for (const W of list) {
    if (done.has(W)) continue; let bottom = W; for (const Q of list) if (Q !== W && !done.has(Q) && Q.level === bottom.level - 1 && Math.abs(Q.ox - W.ox) + Math.abs(Q.oz - W.oz) < 0.1 && Math.abs(Q.len - W.len) < 0.1 && Math.abs(Q.dx - W.dx) < 0.01) { done.add(Q); bottom = Q; }
    let top = null; const ye = W.y1 + (W.level === n - 1 && R.flat ? 0.45 : 0), y0 = bottom.y0;
    if (W.level === n - 1 && !R.flat && R.main.vols.length) { const q = (x) => [W.ox + W.dx * x - W.n[0] * 0.02, W.oz + W.dz * x - W.n[1] * 0.02], a = q(0), c = q(W.len), t = R.main.profile(a[0], a[1], c[0], c[1], (v) => v.tag !== 'dormer' && v.tag !== 'tower'); if (t.length > 1) { t[0][0] = 0; t[t.length - 1][0] = W.len; for (const p of t) p[1] = Math.max(p[1], ye); top = t.filter((p, i) => !i || i === t.length - 1 || Math.abs(t[i - 1][1] + (t[i + 1][1] - t[i - 1][1]) * (p[0] - t[i - 1][0]) / Math.max(1e-6, t[i + 1][0] - t[i - 1][0]) - p[1]) > 0.08); } }
    enter(m, W); m.mat(lay, col); m.group = 4 + (S.wall === 'timber' ? 1 : 0) + (S.base && S.base !== 'none' ? (S.base === 'brick' ? 4 : 2) : 0); [m.flags, m.aux] = beam; const N = m.D(0, 0, 1), w = (q) => m.polyW(q.map((p) => m.P(p[0], p[1], 0)), q.map((p) => [W.u0 + p[0], p[1]]), q.map((p) => (p[1] < 0.5 ? 0.85 : 0.94)), N);
    w([[0, y0], [W.len, y0], [W.len, ye], [0, ye]]); for (let i = 0; top && i + 1 < top.length; i++) { const a = top[i], c = top[i + 1], A = a[1] > ye + 0.02, C = c[1] > ye + 0.02; if (A || C) w([[a[0], ye], [c[0], ye], ...(C ? [c] : []), ...(A ? [a] : [])]); }
    m.group = m.flags = m.aux = 0; m.pop();
  }
  for (const W of P.facades) for (const o of W.openings) {
    const front = W.side === 'front'; if (o.kind === 'window') { put(front ? 1 : 2, 2, () => { enter(m, W); glass(m, o.x0 - 0.12, o.y0 - 0.08, o.x1 + 0.12, o.y1 + 0.12, 0.05, S.trim, pub, S.shutters ? S.shutter : null); m.pop(); }); }
    else if ((o.x1 - o.x0) * (o.y1 - o.y0) > 1.5) put(front ? 1.5 : 4, 2, () => { enter(m, W); m.mat(L.WOOD, o.color || b.style.doorColor || S.trim); m.quad([o.x0, o.y0, 0.05], [o.x1, o.y0, 0.05], [o.x1, o.y1, 0.05], [o.x0, o.y1, 0.05]); m.pop(); });
  }
  // roofs: the visible faces, thickness added, no underside
  for (const Q of [R.main, R.low]) if (Q.vols.length) for (const f of Q.faces()) {
    const pl = f.pl, ax = planeAxes(pl), t = f.v.thick * ax.sl, p = tidy(upward(f.poly)), y = (q) => pl[0] * q[0] + pl[1] * q[1] + pl[2]; if (p.length < 3 || spread(p) < 0.12) continue; const ye = Math.min(...p.map(y));
    m.mat(tile, S.roofColor); m.polyW(p.map((q) => [q[0], y(q) + t, q[1]]), p.map((q) => [q[0] * ax.ux + q[1] * ax.uz, (q[0] * ax.sx + q[1] * ax.sz) * ax.sl]), p.map((q) => 0.86 + 0.14 * Math.min(1, (y(q) - ye) / 1.5)));
  }
  const slab = (q, y, layer, color) => { m.mat(layer, color); m.quad([q[0], y, q[3]], [q[2], y, q[3]], [q[2], y, q[1]], [q[0], y, q[1]], [q[0], -q[3], q[2], -q[1]]); };
  if (R.flat) for (const q of R.rects) slab(q, eave + 0.2, L.GRAVEL, S.roofColor); for (const q of R.lowFlat) slab(q, (b.levels[1]?.y ?? eave) + 0.1, L.GRAVEL, S.roofColor); for (const g of R.glass) slab(g.q, (g.y ?? 3.2) + 0.25, L.PLAIN, '#8fa3ad');
  // where a wing takes the place of the wall, the gable of the main roof has nothing below it
  const v0 = R.main.vols[0]; if (v0) for (let i = 0; i < 4; i++) {
    const A = v0.wall[i], C = v0.wall[(i + 1) % 4], l = Math.hypot(C[0] - A[0], C[1] - A[1]), nx = (C[1] - A[1]) / l, nz = -(C[0] - A[0]) / l, h = R.main.hOf(v0, (A[0] + C[0]) / 2 - nx * 0.05, (A[1] + C[1]) / 2 - nz * 0.05);
    if (h < eave + 0.6 || P.facades.some((W) => W.level === n - 1 && Math.abs(W.n[0] - nx) + Math.abs(W.n[1] - nz) < 0.1 && Math.abs((W.ox - A[0]) * nx + (W.oz - A[1]) * nz) < 0.3 && W.len > l * 0.9)) continue;
    const q = R.main.profile(C[0] - nx * 0.05, C[1] - nz * 0.05, A[0] - nx * 0.05, A[1] - nz * 0.05, (v) => v === v0), pts = q.filter((p) => p[1] > eave + 0.02).map(([t, y]) => [C[0] + (A[0] - C[0]) * t / l, y, C[1] + (A[1] - C[1]) * t / l]).reverse(); if (!pts.length) continue;
    const all = [[C[0], eave, C[1]], [A[0], eave, A[1]], ...pts]; m.mat(lay, col); m.polyW(all, all.map((p) => [p[0] * -nz + p[2] * nx, p[1]]), all.map(() => 0.92), [nx, 0, nz]);
  }
  for (const f of b.features) {
    const w = f.w || 0.75, d = f.d || 0.6, x0 = f.x - w / 2, x1 = f.x + w / 2, z0 = f.z - d / 2, z1 = f.z + d / 2;
    if (f.kind === 'chimney') { const h = R.main.height(f.x, f.z), wl = f.mode === 'wall'; put(3, 10, () => { m.mat(L.STONE, S.stone); m.box(x0, wl ? -0.2 : h > 0 ? h - 0.6 : eave, z0, x1, Math.max(h > 0 ? h + 1.3 : eave + 1.6, wl ? 8.6 : 0), z1, { skip: 'b' }); }); }
    else if ((f.kind === 'porch' || f.kind === 'veranda') && f.roof && f.roof !== 'none') put(3.5, 8, () => { const y = f.roofY || 2.95; m.mat(tile, S.roofColor); m.box(x0 - 0.2, y, z0 - 0.2, x1 + 0.2, y + 0.3, z1 + 0.2, { skip: 'bk' }); });
    else if (f.kind === 'tower' && f.base === 'ground' && f._e) { m.mat(lay === L.WOOD ? L.PLASTER : lay, col); m.box(x0, eave - 0.1, z0, x1, f._e, z1, { skip: 'tb' }); }
    else if (f.kind === 'belltower' || (f.kind === 'tower' && f.base === 'roof')) {
      const h0 = R.main.vols.length ? Math.max(6, R.main.height(f.x, f.z)) : 6.1, W = f.w || 2, D = f.d || 2, y1 = h0 + (f.h || 3), e = 0.28, X0 = f.x - W / 2, X1 = f.x + W / 2, Z0 = f.z - D / 2, Z1 = f.z + D / 2, A = [[X0 - e, Z1 + e], [X1 + e, Z1 + e], [X1 + e, Z0 - e], [X0 - e, Z0 - e]];
      m.mat(lay, col); m.box(X0, h0 - 1.8, Z0, X1, y1, Z1, { skip: 'tb' }); m.mat(tile, S.roofColor); for (let i = 0; i < 4; i++) { const p = A[i], q = A[(i + 1) % 4], u = Math.hypot(q[0] - p[0], q[1] - p[1]); m.polyW([[p[0], y1 - 0.3, p[1]], [q[0], y1 - 0.3, q[1]], [f.x, y1 + Math.min(W, D) * 0.67, f.z]], [[0, 0], [u, 0], [u / 2, u * 0.85]]); }
    } else if (f.kind === 'dormer' && f._v) {
      const v = f._v, k = f._n, [a0, c0, a1, c1] = v.rect, w1 = k[1] ? a1 - a0 : c1 - c0, y0 = f._base - 0.3, q = Math.min(w1 - 0.5, 1) / 2, pts = [[-w1 / 2, y0], [w1 / 2, y0], [w1 / 2, v.eave], [0, v.eave + w1 / 2 * 0.85], [-w1 / 2, v.eave]];
      m.push().move(k[1] ? f.x : f._c, 0, k[1] ? f._c : f.z).rot('y', Math.atan2(k[0], k[1])); m.mat(lay === L.WOOD ? L.PLASTER : lay, col); m.polyW(pts.map((p) => m.P(p[0], p[1], 0.01)), pts, pts.map(() => 0.94)); glass(m, -q - 0.1, f._base + 0.2, q + 0.1, v.eave + 0.05, 0.04, S.trim, pub); m.pop();
    }
    else if (f.kind === 'canopy') put(2.2, 2, () => { const rot = f.rotY ?? { front: 0, back: Math.PI, left: -Math.PI / 2, right: Math.PI / 2 }[f.side] ?? 0, [cw, cd] = size({ ...f, rotY: rot }), y = f.y ?? 2.6; m.push().move(f.x, 0, f.z).rot('y', rot); m.mat(L.CARPET, b.style.awning?.color || '#c8463a'); m.quad([-cw / 2, y - 0.3, cd / 2], [cw / 2, y - 0.3, cd / 2], [cw / 2, y + 0.4, -cd / 2], [-cw / 2, y + 0.4, -cd / 2]); m.pop(); });
  }
  m.must = m.ni / 3; more.sort((a, c) => a[0] - c[0]); for (const [, t, fn] of more) if (m.ni / 3 + t <= max) fn(); return m.ni / 3;
}

// ---- material ---------------------------------------------------------------------------------------------------------
/** Colours, snow and panes as in material.js; colour of the batch = (how much of the house is there, its number). Panes come a little nearer to the eye: depth is coarse at a kilometre. */
export function makeFarHouseMaterial(tex) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 }), gains = Array.from(tex.gain, (g) => g.toFixed(3)).join(','), scl = SCALE.map(([u, v]) => `vec2(${u.toFixed(3)},${v.toFixed(3)})`).join(',');
  const extra = (sh) => {
    Object.assign(sh.uniforms, { tAlb: { value: tex.albedo }, tNrm: { value: tex.normal }, bNight: G.night, bLamps: G.lamps, bSnow: G.snow, uLit: BU.lit });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aUv; attribute vec4 aCol; attribute vec4 aMeta; varying vec2 vUvA; varying vec4 vColA; flat varying vec4 vMeta;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvUvA = aUv; vColA = vec4(aCol.rgb * aCol.rgb, aCol.a); vMeta = floor(aMeta + 0.5);')
      .replace('#include <project_vertex>', '#include <project_vertex>\nif (aMeta.y > 0.5 && aMeta.y < 2.5) gl_Position = projectionMatrix * vec4(mvPosition.xyz * (0.9985 - 2e-6 * min(-mvPosition.z, 800.0)), 1.0);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      precision highp sampler2DArray; uniform sampler2DArray tAlb; uniform sampler2DArray tNrm; uniform float bNight, bLamps, bSnow; uniform vec4 uLit; varying vec2 vUvA; varying vec4 vColA; flat varying vec4 vMeta; vec3 bEmi; float bRg; const float GAIN[${LAYERS}] = float[${LAYERS}](${gains}); const vec2 SCL[${LAYERS}] = vec2[${LAYERS}](${scl}); float band(float d, float w, float a) { return 1.0 - smoothstep(w - a, w + a, abs(d)); }`)
      .replace('#include <map_fragment>', `
        if (vColor.r < 0.995 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) >= vColor.r) discard;
        bEmi = vec3(0.0); bRg = 1.0; vec3 tint = vColA.rgb; bool win = vMeta.y > 0.5 && vMeta.y < 2.5; float lay = win ? 0.0 : vMeta.x; vec4 tx = texture(tAlb, vec3(vUvA, lay)), nx = texture(tNrm, vec3(vUvA, lay)); vec2 fw = fwidth(vUvA);
        if (win) { vec2 uv = vUvA, sz = vMeta.zw / 50.0; float shut = 0.0; if (vMeta.x > 0.5) { shut = step(uv.x, 0.46) + step(sz.x - 0.46, uv.x); uv.x -= 0.46; sz.x -= 0.92; }
          vec2 aa = fw * 0.5 + 0.001, e = smoothstep(vec2(0.12) - aa, vec2(0.12) + aa, uv) * smoothstep(vec2(0.12) - aa, vec2(0.12) + aa, sz - uv), q = clamp((uv - 0.12) / (sz - 0.24), 0.0, 1.0); float pane = e.x * e.y;
          float lit = step(fract(vColA.a * 7.13 + vColor.g * 13.7), vMeta.y > 1.5 ? uLit.z : uLit.x) * bLamps, side = smoothstep(0.30, 0.42, abs(q.x - 0.5) + 0.07 * sin(q.y * 5.0 + 1.0)), fold = 0.75 + 0.25 * sin(q.x * 46.0) * step(fw.x, 0.07), top = smoothstep(0.80, 0.86, q.y);
          vec3 inside = mix(vec3(0.10, 0.075, 0.055) * (0.7 + q.y), vec3(0.55, 0.42, 0.30) * fold, max(side, top) * 0.75); float fr = pow(1.0 - clamp(abs(dot(normalize(vViewPosition), normalize(vNormal))), 0.0, 1.0), 3.0);
          vec3 sky = mix(vec3(0.35, 0.55, 0.80), vec3(0.75, 0.86, 0.95), q.y) * (1.0 - bNight * 0.93); float streak = smoothstep(0.05, 0.0, abs(fract((q.x + q.y * 0.6) * 1.3 + 0.2) - 0.35) - 0.10);
          if (shut > 0.5) { float v = vMeta.x - 1.0; tint = vec3(floor(v / 36.0), mod(floor(v / 6.0), 6.0), mod(v, 6.0)) / 5.0; tint *= tint; pane = 0.0; }
          diffuseColor.rgb = mix(tint, inside * 0.8 + sky * (0.06 + 0.10 * streak + 0.45 * fr), pane); bRg = mix(1.0, 0.12, pane);
          float hot = 1.0 - 0.75 * length((q - vec2(0.5, 0.62)) * vec2(1.0, 0.9)), day = 0.30 * (1.0 - bNight);
          bEmi = pane * mix(vec3(1.0, 0.28, 0.035), vec3(1.0, 0.52, 0.13), hot * hot) * (0.35 + 1.15 * hot) * mix(1.0, fold * 0.85, max(side, top) * 0.8) * max(lit * mix(0.85, 1.05, bNight), day * 0.55);
        } else { bRg = nx.b;
          if (vMeta.y > 3.5) { vec2 s = SCL[int(lay + 0.5)], p = vUvA * s, a = fw * s * 0.5 + 0.001; float k = vMeta.y - 4.0, tb = mod(k, 2.0), ba = floor(k * 0.5); // beams and the base of the wall, drawn on it
            if (tb > 0.5) { float b = max(max(band(mod(p.x, 1.7) - 0.85, 0.085, a.x), band(p.y - 3.05, 0.14, a.y)), band(p.y - 5.9, 0.1, a.y)); float v = vMeta.z * 256.0 + vMeta.w; vec3 c = vec3(floor(v / 2048.0) / 31.0, mod(floor(v / 32.0), 64.0) / 63.0, mod(v, 32.0) / 31.0); tint = mix(tint, c * c, b); }
            if (ba > 0.5) tint = mix(tint, ba > 1.5 ? vec3(0.36, 0.085, 0.045) : vec3(0.40, 0.34, 0.27), 1.0 - smoothstep(0.95 - a.y, 0.95 + a.y, p.y)); }
          diffuseColor.rgb = tx.rgb * GAIN[int(vMeta.x + 0.5)] * tint * mix(1.0, nx.a, 0.65) * vColA.a;
          if (bSnow > 0.01) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.86, 0.95), smoothstep(0.30, 0.55, normalize(vWzNormal).y + 0.12 * (nx.a - 0.7)) * smoothstep(0.15, 0.85, bSnow) * 0.88); }`)
      .replace('#include <color_fragment>', '').replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = max(roughnessFactor * bRg, 0.05);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += bEmi;');
  };
  weatherize(m, { snow: 1, wet: 0.8, extra, extraKey: 'farhouse' }); m.name = 'farhouse'; return m;
}

// ---- all of them ------------------------------------------------------------------------------------------------------
export class FarHouses {
  constructor(B) { this.B = B; this.at = new Map(); this.homes = new Map(); this.full = new Map(); this.todo = new Set(); this.moving = new Set(); this.here = new Set(); this.data = null; this.ms = { n: 0, max: 0, sum: 0 }; }
  setRows(rows) {
    if (this.rows) return; this.rows = new Map(rows.filter((r) => /^(house|pub)_/.test(r[9])).map((r) => [r[9], r]));
    this.load = fetch('/shared/farhouses.json').then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }).catch((e) => { console.warn('buildings: distant houses without their shapes:', e.message); return { shapes: {}, plans: {}, of: {}, plots: {}, empty: [] }; })
      .then((d) => { this.data = d; this.empty = new Set(d.empty); this.make(); for (const id of this.rows.keys()) this.want(id); for (const id of Object.keys(d.plots)) this.want(id); });
  }
  make() {
    const cap = this.cap = this.rows.size + Object.keys(this.data.plots).length + SPARE, m = this.mesh = new THREE.BatchedMesh(cap, cap * VERTS, cap * MAX * 3, makeFarHouseMaterial(this.B.tex)); m.name = 'far-houses'; m.sortObjects = false; m.frustumCulled = false; m.matrixAutoUpdate = false; m.castShadow = m.receiveShadow = false; m._initColorsTexture(); this.B.group.add(m);
  }
  setHome(m) { this.homes.set(m.b, m); this.full.delete(m.b); this.want(m.b); }
  setRecord(b) { if (!this.rows) return; this.full.set(b.id, { rec: lightOf(b), x: b.x, z: b.z, rotY: b.rotY || 0, y: b.y || 0 }); this.want(b.id); }
  /** What stands there now as {rec, x, z, rotY, y}, or null when there is no house. */
  what(id) {
    const D = this.data, q = this.B.mem.state.get(id), st = q?.state, paint = q?.style || {}, row = this.rows.get(id), lot = D.plots[id]; if (st ? st !== 'built' && st !== 'demolition' : !row || this.empty.has(id)) return null;
    const f = this.full.get(id); if (f) return { ...f, rec: { ...f.rec, style: { ...f.rec.style, ...paint } } };
    const h = this.homes.get(id), at = row ? { x: row[0], z: row[1], rotY: row[2], y: row[6] } : { x: lot[0], z: lot[1], rotY: lot[2], y: lot[3] }, d = h?.design || (row ? null : { plan: 'compact', porch: 'canopy' }); let rec;
    if (d && D.plans[d.plan]) { const { porches, ...p } = D.plans[d.plan]; rec = { ...p, features: [...p.features, ...(porches[d.porch] || [])], style: { ...p.style, ...d.style, ...paint } }; if (h?.design && h.x !== undefined) { at.x = h.x; at.z = h.z; } }
    else { if (!row) return null; const [a, own] = D.of[id] || [], s = D.shapes[a] || plain(row); rec = { ...s, style: { ...s.style, ...own, ...paint } }; }
    return { ...at, rec };
  }
  want(id) { if (!this.data || (!this.rows.has(id) && !this.data.plots[id])) return; this.todo.add(id); if (this.job) return; const self = this; this.job = true; this.B.job({ b: { id: 'far houses' }, d: 90 }, 'farhouse', (function* () { while (self.todo.size) { const [k] = self.todo; self.todo.delete(k); try { self.build(k); } catch (e) { console.error('buildings: distant', k, e); } yield; } self.job = false; })()); }
  build(id) {
    const t = performance.now(), w = this.what(id); let s = this.at.get(id); if (!w) { if (s) { s.on = false; this.show(s); } return; }
    const sig = JSON.stringify(w); if (s?.sig === sig) { s.on = true; this.show(s); return; }
    const m = (this.m ||= new Mesher(400)); m.n = m.ni = 0; m.stack.length = 0; m.o = [0, 0, 0]; m.x = [1, 0, 0]; m.y = [0, 1, 0]; m.z = [0, 0, 1]; m.ao = 1; m.seed = (rng(id)() * 1e9) | 1; const pub = id.startsWith('pub_'); farShape(m, w.rec, MAX, pub); if (m.must > MAX - 18) { m.n = m.ni = 0; farShape(m, { ...w.rec, features: w.rec.features.filter((f) => f.kind !== 'dormer') }, MAX, pub); } // windows say more than dormers
    if (m.n > VERTS || m.ni > MAX * 3) { console.warn('buildings: distant shape too big', id, m.n, m.ni / 3); return; }
    const c = Math.cos(w.rotY), q = Math.sin(w.rotY), p = m.pos, N = m.nor; for (let i = 0; i < m.n; i++) { const a = i * 3, b = i * 4, x = p[a], z = p[a + 2], u = N[b], v = N[b + 2]; p[a] = x * c + z * q + w.x; p[a + 1] += w.y; p[a + 2] = z * c - x * q + w.z; N[b] = u * c + v * q; N[b + 2] = v * c - u * q; }
    const g = m.build(), B = this.mesh; if (!s) { if (this.at.size >= this.cap) return; const k = B.addGeometry(g, VERTS, MAX * 3), i = B.addInstance(k); B.setMatrixAt(i, _m.identity()); s = { id, k, i, n: rng(id)() }; this.at.set(id, s); } else B.setGeometryAt(s.k, g);
    g.dispose(); s.sig = sig; s.tris = m.ni / 3; s.must = m.must; s.on = true; s.a = this.here.has(id) ? 0 : 1; this.show(s); const d = performance.now() - t; this.ms.n++; this.ms.sum += d; this.ms.max = Math.max(this.ms.max, d);
  }
  show(s) { const v = s.on && s.a > 0; this.mesh.setColorAt(s.i, _c.setRGB(s.a, s.n, 0)); if (s.v !== v) { s.v = v; this.mesh.setVisibleAt(s.i, v); } }
  designed(id) { return !!this.homes.get(id)?.design && !!this.at.get(id)?.on; }
  near(id, on) { if (on) this.here.add(id); else this.here.delete(id); const s = this.at.get(id); if (!s) return; if (on) this.moving.add(s); else { this.moving.delete(s); s.a = 1; this.show(s); } }
  update(dt) { for (const s of this.moving) { s.a = s.v ? Math.max(0, s.a - dt / FADE) : 0; if (!s.a) this.moving.delete(s); this.show(s); } }
  stats() { let n = 0, tris = 0, top = 0; for (const s of this.at.values()) { if (s.v) { n++; tris += s.tris; } top = Math.max(top, s.tris); } return { houses: this.at.size, shown: n, tris, top, fading: this.moving.size, ms: this.ms }; }
  dispose() { if (!this.mesh) return; this.mesh.removeFromParent(); this.mesh.dispose(); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
