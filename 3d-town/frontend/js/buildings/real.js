/**
 * Houses of the real map (tools/worldgen/real): any outline, courtyards, same facades as the apartment blocks.
 *   setFar(rows)             real_far.json, the whole city: [id, [x,z,..], y, low, floors, wall, roof, 'hip'|'flat', shop, holes?] → one light mesh per 256 m
 *   add(key, list) / remove(key)   chunk list `real`; detail by distance, one budget of triangles for all
 * Outline: anticlockwise seen from above, the outside is on the right of every edge, edge 0 = street front. `edges` = street sides, `blind` = walls shared with a neighbour.
 */
import * as THREE from 'three';
import { G, rng } from '../lib/shared.js';
import { L } from './textures.js';
import { Mesher } from './mesher.js';
import { shade } from './facade.js';
import { context, storey, plain, paint, Q as wall, snowPad, BASE, STO } from './blockface.js';
import { PAT } from './blockmat.js';
import { faces, inset, middle } from './roofs.js';

const LOD = { low: { near: 22, mid: 75, tris: 60000, D: 1, page: 60000 }, medium: { near: 36, mid: 110, tris: 140000, D: 2, page: 130000 }, high: { near: 50, mid: 150, tris: 330000, D: 2, page: 260000 } };
const BAY = { center: 2.55, center2: 2.5, stalin: 2.9, khru: 2.9, panel: 3.1, low: 3.4, works: 3 }, WIN = { center: 1.15, center2: 1.0, stalin: 1.3, khru: 1.55, panel: 1.55, low: 1.0, works: 2.15 };
const CO = { center: [[-0.12, 0.08, 0.16], [0.08, 0.26, 0.42], [0.26, 0.36, 0.56]], center2: [[-0.1, 0.08, 0.12], [0.08, 0.22, 0.36]], stalin: [[-0.16, 0.08, 0.2], [0.08, 0.3, 0.62], [0.3, 0.42, 0.78]] };
const TILE = 256, len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]), area2 = (p) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0);

/** Openings of one wall: bays of equal width, doors and shop fronts on the ground floor of street sides. */
function bays(r, C, i, W, ring) {
  const low = r.kind === 'low', fam = low ? 'low' : r.kind === 'works' ? 'works' : C.fam, n = Math.floor((W - 0.7) / BAY[fam]), blind = !ring && r.blind?.includes(i), street = !ring && (i === 0 || r.edges?.includes(i)); if (n < 1 || blind) return () => [];
  const step = W / n, w = Math.min(WIN[fam], step - 0.7), shops = street && !low ? r.use || [] : [], first = i ? (r.edges || []).filter(Boolean).indexOf(i) + 1 : 0, /* wall 0, then the other street sides: four shops each */ cache = [];
  return (f) => {
    const hit = cache[f ? 1 : 0]; if (hit) return hit; const out = [], g = f === 0; let k = 0;
    const win = (c, ww, y0, y1, o) => out.push({ x0: c - ww / 2, x1: c + ww / 2, y0, y1, kind: 'window', id: `${i}/${f}/${k}`, room: 0, part: 'w', stair: false, shop: null, ...o });
    const doorAt = g && !ring && (i === 0 || (street && n > 5)) ? (shops.length ? n - 1 : Math.floor(n / 2)) : -1;
    for (k = 0; k < n; k++) {
      const c = (k + 0.5) * step, s = g && shops.length && step * 3 <= W ? Math.floor(k / 3) : -1, use = s >= 0 && s * 3 + 2 < n && (doorAt < 0 || s * 3 + 2 < doorAt) && s < 4 ? shops[s + first * 4] || null : null;
      if (use) { const part = `shop${s}`; if (k % 3 === 1) out.push({ x0: c - 0.55, x1: c + 0.55, y0: 0, y1: 2.25, kind: 'door', id: part, room: 0, part, stair: false, shop: use }); else win(c, Math.min(1.8, step - 0.5), 0.5, 2.25, { part, shop: use }); }
      else if (k === doorAt) out.push({ x0: c - 0.55, x1: c + 0.55, y0: 0, y1: 2.15, kind: 'door', id: `d${i}`, room: 0, part: 'core', stair: true, shop: null });
      else if (!low || k % 2 === 0) win(c, w, low ? 1.1 : 0.9, low ? 2.0 : fam === 'works' ? 2.5 : 2.3);
    }
    out.forEach((o, q) => { o.k = q; }); return (cache[f ? 1 : 0] = out);
  };
}

/** A flat cap over the outline (with courtyards) at height y. */
function cap(m, p, holes, y, up = 1) {
  const V = (q) => q.map(([x, z]) => new THREE.Vector2(x, z)), all = [p, ...holes].flat(), t = THREE.ShapeUtils.triangulateShape(V(p), holes.map(V)); m.grow(all.length, t.length * 3); const s = m.n; for (const [x, z] of all) m.vert([x, y, z], [0, up, 0], x, z);
  for (const [a, b, c] of t) { const A = all[a], B = all[b], D = all[c]; (B[1] - A[1]) * (D[0] - A[0]) - (B[0] - A[0]) * (D[1] - A[1]) > 0 === up > 0 ? m.tri3(s + a, s + b, s + c) : m.tri3(s + a, s + c, s + b); }
}
function slopes(m, p, q, y0, y1) { for (let i = 0; i < p.length; i++) { const j = (i + 1) % p.length, a = p[i], b = p[j], c = q[j], d = q[i], w = len(a, b), e = Math.hypot(len(a, d), y1 - y0), k = (w - len(d, c)) / 2; if (w > 0.05) m.polyW([[a[0], y0, a[1]], [b[0], y0, b[1]], [c[0], y1, c[1]], [d[0], y1, d[1]]], [[0, 0], [w, 0], [w - k, e], [k, e]]); } }

const OFFICE = /^(works|office|public|civic|government|university|college|school|kindergarten|hospital|clinic|commercial|retail|supermarket|hotel|industrial|warehouse|transportation|train_station|museum|theatre|sports|service|parking)$/; // no balconies
/** One body of a house: walls and roof. k stretches a storey, r.up: its foot is above the ground or on another part. */
function* body(m, r, tpl, D, o, k = 1) {
  const b = { id: r.id, type: 'B', w: 18, d: 11, entrances: 1, floors: r.floors, style: r.style, x: 0, y: 0, z: 0 }, C = context(b, tpl, D, o), { fam } = C, top = STO * r.floors, low = r.kind === 'low', y = r.y + BASE, deep = r.up ? 0 : Math.min(-0.7, r.low - y - 0.6), co = low ? null : CO[fam], rings = [r.poly, ...(r.holes || [])];
  for (const [h, p] of rings.entries()) for (let i = 0; i < p.length; i++) {
    const a = p[i], e = p[(i + 1) % p.length], W = len(a, e); if (W < 0.05 || (!h && r.gone?.includes(i))) continue; const ux = (e[0] - a[0]) / W, uz = (e[1] - a[1]) / W, street = h === 0 && !r.up && (i === 0 || r.edges?.includes(i)) && !low, side = street ? 0 : 1, E = Object.create(C); E.w = E.W = W; E.E = 1; E.seed = (C.seed + i * 13 + h * 29) % 97; E.less = null; E.flat = !D; E.office = OFFICE.test(r.kind); const ops = bays(r, C, i, W, h);
    const from = !h && r.hid?.[i] ? Math.min(r.floors - 1, Math.floor((r.hid[i] - y) / STO / k + 0.15)) : 0, cut = Math.max(0, from); E.ops = (_e, f) => ops(f);
    m.push(); m.o = [a[0], y, a[1]]; m.x = [ux, 0, uz]; m.y = [0, k, 0]; m.z = [-uz, 0, ux]; // z: outwards
    const base = low || r.up ? 0 : fam === 'stalin' ? Math.min(2, r.floors) : fam === 'center' || (fam === 'center2' && C.v !== 1) ? 1 : 0;
    if (!r.up && !cut) { plain(m, C, L.PLASTER, C.plinth); wall(m, 0, deep, W, -0.69, 0); }
    if (!D) { const f0 = r.up ? 0 : -0.7; if (base > cut) { plain(m, C, L.PLASTER, C.stone, PAT.RUST); wall(m, 0, cut ? cut * STO : f0, W, base * STO, 0); } paint(m, C); wall(m, 0, Math.max(cut, base) ? Math.max(cut, base) * STO : f0, W, top, 0); }
    if (ops(0).length || D) for (let f = cut; f < r.floors; f++) { m.push().move(0, f * STO, 0); storey(m, E, side, 0, f, 0); m.pop(); if (f % 3 === 2) yield; }
    if (D && !r.up && !cut) { // plinth between the doors, downpipe
      plain(m, C, L.PLAIN, C.plinth); let x = 0; for (const q of [...ops(0).filter((q) => q.kind === 'door'), { x0: W, x1: W }]) { if (q.x0 - x > 0.1) m.box(x, -0.7, 0, q.x0 - (q.x0 < W ? 0.08 : 0), 0.3, 0.05, { skip: 'kb' }); x = q.x1 + 0.08; }
      if (W > 6 && !low && fam !== 'panel') { plain(m, C, L.PLAIN, '#6f6a62'); m.box(0.16, 0.1, 0.1, 0.26, top - 0.05, 0.22, { skip: 'b' }); }
    }
    plain(m, C, L.PLASTER, C.trim); const led = (y0, y1, q) => m.box(-q * 0.8, y0, -0.02, W + q * 0.8, y1, q, { skip: 'k', grain: 'x' });
    if (co && !r.blind?.includes(i) | h) { if (street && r.floors > 1 && base > cut) led(base * STO - 0.16, base * STO + 0.06, fam === 'center2' ? 0.1 : 0.18); for (const [y0, y1, q] of D ? co : co.slice(1)) led(top + y0, top + y1, q); if (D > 1 && street) snowPad(m, C, 0, W, top + co[co.length - 1][1], co[co.length - 1][2]); }
    m.pop(); yield;
  }
  // roof
  const over = co ? co[co.length - 1] : [0, 0.05, 0.25], yt = y + top * k, y0 = yt + over[1] - 0.02, metal = () => plain(m, C, L.METAL, r.style.roofColor || '#5d6468', PAT.STAND), p = r.poly; let done = false;
  if (r.up === 2) { const q = [...p].reverse(); plain(m, C, L.PLASTER, C.trim); cap(m, q, [], y, -1); }
  if (r.rh) done = crown(m, r.style.roof, inset(p, -over[2]) || p, y0, r.rh, metal);
  if (!done && r.style.roof === 'hip' && !r.holes?.length) {
    const eave = inset(p, -over[2]) || p;
    if (p.length === 4) { // a real hip with a ridge
      const k2 = len(p[0], p[1]) >= len(p[1], p[2]) ? 0 : 1, q = [...eave.slice(k2), ...eave.slice(0, k2)], mid = (a, c, t) => [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t], W = len(q[0], q[1]), S = len(q[1], q[2]), h = r.rh || Math.min(3.4, S * 0.27), t = Math.min(0.5, S / 2 / W), M0 = mid(q[0], q[3], 0.5), M1 = mid(q[1], q[2], 0.5), A = mid(M0, M1, t), B = mid(M0, M1, 1 - t), sl = Math.hypot(S / 2, h), P = (c, yy) => [c[0], yy, c[1]];
      metal(); m.polyW([P(q[0], y0), P(q[1], y0), P(B, y0 + h), P(A, y0 + h)], [[0, 0], [W, 0], [W * (1 - t), sl], [W * t, sl]]); m.polyW([P(q[2], y0), P(q[3], y0), P(A, y0 + h), P(B, y0 + h)], [[0, 0], [W, 0], [W * (1 - t), sl], [W * t, sl]]);
      for (const [a, c, e] of [[q[1], q[2], B], [q[3], q[0], A]]) m.polyW([P(a, y0), P(c, y0), P(e, y0 + h)], [[0, 0], [S, 0], [S / 2, sl]]);
      if (D && !r.part) { const c = mid(A, B, 0.3); plain(m, C, L.BRICK, '#a5604a'); m.push(); m.o = [c[0], y0 + h, c[1]]; m.box(-0.4, -0.8, -0.3, 0.4, 0.75, 0.3, { skip: 'b' }); plain(m, C, L.PLAIN, '#cfc8ba'); m.box(-0.46, 0.75, -0.36, 0.46, 0.85, 0.36); m.pop(); } done = true;
    } else for (const [d, h] of r.rh ? [[r.rh * 1.5, r.rh], [r.rh, r.rh], [r.rh * 0.5, r.rh], [0.4, r.rh * 0.5]] : [[3.2, 1.9], [2, 1.2], [1.1, 0.7]]) { const q = inset(p, d); if (!q || Math.abs(area2(q)) < 4) continue; metal(); slopes(m, eave, q, y0, y0 + h); cap(m, q, [], y0 + h); done = true; break; }
  }
  if (!done) {
    if (low) metal(); else plain(m, C, L.GRAVEL, '#7b7d7e'); cap(m, p, r.holes || [], y0);
    for (const [h, q] of rings.entries()) for (let i = 0; i < q.length; i++) { const a = q[i], e = q[(i + 1) % q.length], W = len(a, e); if (W < 0.3 || (!h && r.gone?.includes(i))) continue; const ux = (e[0] - a[0]) / W, uz = (e[1] - a[1]) / W; m.push(); m.o = [a[0], yt, a[1]]; m.x = [ux, 0, uz]; m.y = [0, 1, 0]; m.z = [-uz, 0, ux]; if (low) { metal(); m.box(-0.1, -0.06, -0.1, W + 0.1, over[1] + 0.06, 0.25, { skip: '' }); } else { paint(m, C, 0.94, 0); m.box(0, over[1] - 0.05, -0.22, W, over[1] + 0.5, 0, { skip: 'b' }); plain(m, C, L.METAL, '#8b9092'); m.box(-0.04, over[1] + 0.5, -0.27, W + 0.04, over[1] + 0.55, 0.05, { skip: '' }); } m.pop(); }
  }
  yield;
}
/** A shaped roof (roofs.js) → true when it was drawn. */
function crown(m, shape, p, y, h, metal) {
  const F = faces(shape, p, y, h); if (!F) return false; metal(); if (shape === 'dome' || shape === 'onion') m.aux = 0;
  for (const [P, N] of F) { const w = Math.hypot(P[1][0] - P[0][0], P[1][2] - P[0][2]), e = Math.hypot(P[P.length - 1][0] - P[0][0], P[P.length - 1][1] - P[0][1], P[P.length - 1][2] - P[0][2]), uv = P.map((q, i) => (P.length > 4 ? [q[0] + q[2], q[1]] : [i === 1 || i === 2 ? w : 0, i > 1 ? e : 0])); if (!N) { m.polyW(P, uv); continue; } m.grow(P.length, 6); const s = m.n; P.forEach((q, i) => m.vert(q, N[i], uv[i][0], uv[i][1])); for (let i = 2; i < P.length; i++) m.tri3(s, s + i - 1, s + i); }
  return true;
}
/** Churches, drums, porches: smooth walls, tall windows with a round top, a cornice; a gilded cross over a dome. */
function* smooth(m, r, D, sac) {
  const C = { bake: false, D }, S = r.style, H = r.y1 - r.y0, p = r.poly, n = p.length, stone = S.wallColor || '#e9e2d2', trim = '#f1ece0', h = Math.min(H * 0.62, 5.5), rows = sac && H > 15 ? Math.min(3, Math.floor(H / 9)) : 1, glass = H > 2.6, P0 = p.reduce((s, q, i) => s + len(q, p[(i + 1) % n]), 0), drum = n > 7 && Math.abs(area2(p)) / 2 / P0 / P0 > 0.066;
  for (let i = 0; i < n; i++) {
    const a = p[i], e = p[(i + 1) % n], W = len(a, e); if (W < 0.04 || r.gone?.includes(i)) continue; m.push(); m.o = [a[0], r.y0, a[1]]; m.x = [(e[0] - a[0]) / W, 0, (e[1] - a[1]) / W]; m.y = [0, 1, 0]; m.z = [-m.x[2], 0, m.x[0]]; const lo = Math.max(0, (r.hid?.[i] ?? r.y0) - r.y0);
    plain(m, C, L.PLASTER, stone); wall(m, 0, lo || (r.foot ? -1.5 : 0), W, H, 0); if (W > 0.5 && H > 1.2) { plain(m, C, L.PLASTER, trim); const q = Math.min(0.3, H * 0.06); m.box(-q * 0.5, H - q * 1.6, -0.02, W + q * 0.5, H, q, { skip: 'k' }); if (D && !lo && r.foot) { plain(m, C, L.PLASTER, '#8f887c'); m.box(0, -1.4, 0, W, 0.6, 0.06, { skip: 'kb' }); } }
    const k = drum ? (W > 0.55 && i % 2 === 0 ? 1 : 0) : Math.floor(W / (sac ? 3.4 : 2.8)), ww = drum ? W * 0.5 : Math.min(1.25, W / Math.max(1, k) * 0.42);
    if (glass && k) for (let f = 0; f < rows; f++) for (let j = 0; j < k; j++) { const c = (j + 0.5) * W / k, part = H / rows, hh = Math.min(h, part * 0.62), y0 = f * part + (part - hh) * 0.45; if (y0 < lo) continue; const arch = [[c - ww / 2, y0], [c + ww / 2, y0], ...(D ? [0, 1, 2, 3, 4, 5, 6] : [0, 2, 4, 6]).map((q) => [c + Math.cos(q / 6 * Math.PI) * ww / 2, y0 + hh - ww / 2 + Math.sin(q / 6 * Math.PI) * ww / 2])];
      if (D) { plain(m, C, L.PLASTER, trim); const big = arch.map(([x, y]) => [c + (x - c) * 1.28, y0 + hh / 2 + (y - y0 - hh / 2) * (1 + 0.28 * ww / hh)]); m.polyW(big.map(([x, y]) => m.P(x, y, 0.03)), big, null, m.D(0, 0, 1)); } plain(m, C, L.PLAIN, '#2b3743'); m.polyW(arch.map(([x, y]) => m.P(x, y, 0.05)), arch, null, m.D(0, 0, 1)); }
    m.pop(); if (i % 8 === 7) yield;
  }
  const metal = () => plain(m, C, L.METAL, S.roofColor || '#5d6468', PAT.STAND), rh = r.rh || 0; if (!rh || !crown(m, S.roof, p, r.y1, rh, metal)) { const q = rh ? inset(p, rh * 1.2) || inset(p, rh * 0.5) : null; metal(); if (q && Math.abs(area2(q)) > 1) { slopes(m, p, q, r.y1, r.y1 + rh); cap(m, q, [], r.y1 + rh); } else cap(m, p, [], r.y1); }
  if (r.hang) { plain(m, C, L.PLASTER, trim); cap(m, [...p].reverse(), [], r.y0, -1); }
  if (sac && r.tip && rh) { const c = middle(p), R = Math.sqrt(Math.abs(area2(p)) / 6.28), q = Math.min(2.6, Math.max(0.9, R * 0.8)); m.push(); m.o = [c[0], r.y1 + rh - 0.1, c[1]]; m.x = [1, 0, 0]; m.y = [0, 1, 0]; m.z = [0, 0, 1]; plain(m, C, L.METAL, '#e0b64a'); const t = q * 0.035; m.box(-t, 0, -t, t, q, t, { skip: 'b' }); m.box(-q * 0.27, q * 0.62, -t, q * 0.27, q * 0.62 + t * 2, t); m.box(-q * 0.13, q * 0.8, -t, q * 0.13, q * 0.8 + t * 2, t); m.pop(); }
  yield;
}

export function* buildReal(m, r, tpl, D, o) {
  m.flags = m.group = m.aux = 0; m.ao = 1; if (r.body !== 0) yield* body(m, r, tpl, D, o); const g = r.y + 1.5, cross = r.sac && !/mosque|synagogue/.test(r.kind);
  for (const [i, q] of (r.parts || []).entries()) { const up = q.y0 > g, hang = up && !r.parts.some((t) => t !== q && Math.abs(t.y1 - q.y0) < 0.9 && inside(t.poly, middle(q.poly)));
    if (r.sac || q.mute) yield* smooth(m, { ...q, foot: !up, hang, tip: /dome|onion|cone|pyramidal/.test(q.style.roof) && Math.abs(area2(q.poly)) < 900 && !r.parts.some((t) => t !== q && t.y0 > q.y0 + 1 && inside(t.poly, middle(q.poly)) && t.y1 + t.rh > q.y1 + q.rh) }, D, cross);
    else yield* body(m, { ...q, id: `${r.id}.${i}`, y: q.y0 - (up ? BASE : 0), low: r.low, up: up ? (hang ? 2 : 1) : 0, part: 1, kind: q.kind || r.kind }, tpl, D, o, (q.y1 - q.y0) / (STO * q.floors)); }
}
const inside = (p, c) => { let r = false; p.forEach((a, i) => { const b = p[(i + p.length - 1) % p.length]; if ((a[1] > c[1]) !== (b[1] > c[1]) && c[0] < (b[0] - a[0]) * (c[1] - a[1]) / (b[1] - a[1]) + a[0]) r = !r; }); return r; };

const farMat = (pbr) => {
  const m = pbr ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }) : new THREE.MeshLambertMaterial({ vertexColors: true }); m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { gSnow: G.snow, gLamps: G.lamps, uHide: m.userData.hide });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n attribute vec4 aW; attribute float aId; uniform highp sampler2D uHide; varying vec4 vW; varying vec3 vN2; varying float vS;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n vW=aW; vN2=normal; vS=fract(aId*.137); { int i=int(aId+.5), w=textureSize(uHide,0).x; if(texelFetch(uHide,ivec2(i%w,i/w),0).r>.5) gl_Position=vec4(2.,2.,2.,1.); }');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      uniform float gSnow,gLamps; varying vec4 vW; varying vec3 vN2; varying float vS; float fRo=.9; float h21(vec2 p){ p=fract(p*vec2(.1031,.1030)+vS); p+=dot(p,p.yx+33.33); return fract((p.x+p.y)*p.x*7.3); } vec3 glowW;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      glowW=vec3(0.); if(vN2.y>.3) diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.84,.89,.97),smoothstep(.1,.6,gSnow)*.95);
      else if(vW.z>.5&&vW.y>0.){ vec2 q=vec2(vW.x/vW.z,vW.y/3.), id=floor(q), f=fract(q), aa=clamp(fwidth(q)*.75,vec2(.002),vec2(.5)); float w=.24;
        vec2 e=smoothstep(vec2(.5-w,.3)-aa,vec2(.5-w,.3)+aa,f)*(1.-smoothstep(vec2(.5+w,.77)-aa,vec2(.5+w,.77)+aa,f)); float k=mix(e.x*e.y,w*2.*.47,smoothstep(.35,.9,max(aa.x,aa.y)*2.)); if(vW.y>vW.w) k=0.; float on=step(.55,h21(id+.5))*gLamps;
        diffuseColor.rgb*=.94+.06*step(.12,f.y); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.075,.095,.12),k*.9); glowW=vec3(1.,.62,.26)*k*on*.75; fRo=mix(.9,.14,k); }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=fRo;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=glowW;');
  }; m.customProgramCacheKey = () => `real-far${pbr ? 'p' : ''}`; return m;
};

export class RealHouses {
  /** B: Buildings, blocks: Blocks (its material and pages are shared), Page: the multi-draw buffer. */
  constructor(B, Page) { this.B = B; this.Page = Page; this.group = new THREE.Group(); this.group.name = 'real'; B.group.add(this.group); this.list = new Map(); this.keys = new Map(); this.pages = []; this.free = []; this.t = 0; this.at = new Map(); this.stat = { tris: 0, near: 0, mid: 0 }; }
  get q() { return LOD[this.B.quality] || LOD.medium; }

  setFar(rows) {
    const n = rows.length, S = Math.ceil(Math.sqrt(n + 1)), tex = this.hide = new THREE.DataTexture(new Uint8Array(S * S), S, S, THREE.RedFormat); tex.unpackAlignment = 1; tex.needsUpdate = true; const mat = this.farM = farMat(this.B.quality !== 'low'); mat.userData.hide = { value: tex }; const T = new Map(), c = new THREE.Color();
    let next = 0; rows.forEach(([id, flat, y, low, floors, wallC, roofC, roof, shop, holes, rh, mute]) => {
      if (!this.at.has(id)) this.at.set(id, next++); const k = this.at.get(id); const P = (f) => Array.from({ length: f.length / 2 }, (_, i) => [f[i * 2], f[i * 2 + 1]]), p = P(flat), hs = (holes || []).map(P), key = `${Math.floor(p[0][0] / TILE)}:${Math.floor(p[0][1] / TILE)}`; let t = T.get(key); if (!t) T.set(key, t = { pos: [], nor: [], col: [], w: [], id: [], idx: [] });
      const top = y + BASE + STO * floors + 0.3, V = (x, yy, z, nx, ny, nz, a, b2, s, h) => { t.pos.push(x, yy, z); t.nor.push(nx, ny, nz); t.col.push(c.r, c.g, c.b); t.w.push(a, b2, s, h); t.id.push(k); return t.pos.length / 3 - 1; };
      c.set(shade(wallC, 0.9)); for (const r of [p, ...hs]) for (let i = 0; i < r.length; i++) { const a = r[i], e = r[(i + 1) % r.length], W = len(a, e); if (W < 0.3) continue; const nx = -(e[1] - a[1]) / W, nz = (e[0] - a[0]) / W, N = Math.floor((W - 0.7) / 2.7), s = N > 0 && !mute ? W / N : 0, H = STO * floors, v = [V(a[0], low - 0.6, a[1], nx, 0, nz, 0, low - 0.6 - y, s, H), V(e[0], low - 0.6, e[1], nx, 0, nz, W, low - 0.6 - y, s, H), V(e[0], top, e[1], nx, 0, nz, W, top - y - BASE, s, H), V(a[0], top, a[1], nx, 0, nz, 0, top - y - BASE, s, H)]; t.idx.push(v[0], v[1], v[2], v[0], v[2], v[3]); }
      c.set(roof === 'flat' ? '#85878a' : roofC); const F = rh ? faces(roof, p, top, rh, false) : null; if (F) { for (const [P, N] of F) { const u = P[1].map((v, i) => v - P[0][i]), w = P[2].map((v, i) => v - P[0][i]), g = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...g) || 1, v = P.map((a, i) => V(...a, ...(N ? N[i] : g.map((e) => e / l)), 0, 0, 0, 0)); for (let i = 2; i < v.length; i++) t.idx.push(v[0], v[i - 1], v[i]); } return; }
      const q = roof === 'hip' && !hs.length ? inset(p, 2.4) : null, all = [q || p, ...hs], tri = THREE.ShapeUtils.triangulateShape(all[0].map((v) => new THREE.Vector2(...v)), hs.map((h) => h.map((v) => new THREE.Vector2(...v)))), yy = q ? top + 1.7 : top, base = all.flat().map(([x, z]) => V(x, yy, z, 0, 1, 0, 0, 0, 0, 0)), A = all.flat();
      for (const [a, b, d] of tri) (A[b][1] - A[a][1]) * (A[d][0] - A[a][0]) - (A[b][0] - A[a][0]) * (A[d][1] - A[a][1]) > 0 ? t.idx.push(base[a], base[b], base[d]) : t.idx.push(base[a], base[d], base[b]);
      if (q) for (let i = 0; i < p.length; i++) { const j = (i + 1) % p.length, W = len(p[i], p[j]) || 1, nx = -(p[j][1] - p[i][1]) / W * 0.55, nz = (p[j][0] - p[i][0]) / W * 0.55, a = V(p[i][0], top, p[i][1], nx, 0.83, nz, 0, 0, 0, 0), b = V(p[j][0], top, p[j][1], nx, 0.83, nz, 0, 0, 0, 0), d = V(q[j][0], yy, q[j][1], nx, 0.83, nz, 0, 0, 0, 0), e = V(q[i][0], yy, q[i][1], nx, 0.83, nz, 0, 0, 0, 0); t.idx.push(a, b, d, a, d, e); }
      void shop;
    });
    this.farTris = 0; for (const t of T.values()) { const g = new THREE.BufferGeometry(); for (const [k, a, s] of [['position', t.pos, 3], ['normal', t.nor, 3], ['color', t.col, 3], ['aW', t.w, 4], ['aId', t.id, 1]]) g.setAttribute(k, new THREE.Float32BufferAttribute(a, s)); g.setIndex(t.idx); g.computeBoundingSphere(); const o = new THREE.Mesh(g, mat); o.name = 'real-far'; o.matrixAutoUpdate = false; o.castShadow = o.receiveShadow = false; this.group.add(o); this.farTris += t.idx.length / 3; }
  }
  show(h, near) { const i = this.at.get(h.id); if (i === undefined || !this.hide) return; this.hide.image.data[i] = near ? 255 : 0; this.hide.needsUpdate = true; }

  add(key, list) { if (!list?.length) return; this.B.blocks.start(); this.keys.set(key, list.map((r) => r.id)); for (const r of list) { if (this.list.has(r.id)) continue; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, W = 0; r.poly.forEach((p, i) => { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); if (!r.blind?.includes(i)) W += len(p, r.poly[(i + 1) % r.poly.length]); }); for (const q of r.holes || []) q.forEach((p, i) => { W += len(p, q[(i + 1) % q.length]); }); this.list.set(r.id, { id: r.id, b: r, box: [x0, z0, x1, z1], bays: W / 2.7 * r.floors, lod: 2, slot: null, d: 1e3 }); } this.t = 0; }
  remove(key) { for (const id of this.keys.get(key) || []) { const h = this.list.get(id); if (!h) continue; this.cancel(h); this.release(h); this.show(h, false); this.list.delete(id); } this.keys.delete(key); }
  cancel(h) { this.B.jobs = this.B.jobs.filter((j) => j.h !== h); h.q_real = false; h.busy = false; }
  release(h) { const s = h.slot; if (s) { s.page.free(s); h.slot = null; if (!s.page.used) { this.group.remove(s.page); s.page.geometry.dispose(); s.page.dispose(); this.pages.splice(this.pages.indexOf(s.page), 1); } } h.lod = 2; }
  *detail(h, lod) {
    const K = this.B.blocks, m = this.free.pop() || new Mesher(16000); h.busy = true; // a buffer of its own: a nearer house may overtake this one in the queue
    try {
      m.n = m.ni = 0; m.seed = 77; m.stack.length = 0; m.o = [0, 0, 0]; m.x = [1, 0, 0]; m.y = [0, 1, 0]; m.z = [0, 0, 1]; yield* buildReal(m, h.b, K.parts.templates, lod === 0 ? this.q.D : 0, { signs: K.signs, cache: new Map() }); yield;
      let s = null; for (const p of this.pages) if ((s = p.put(m))) break; if (!s) { yield; const p = new this.Page(Math.max(this.q.page, m.n + 8, Math.ceil(m.ni / 2) + 8), K.mat); this.pages.push(p); this.group.add(p); yield; s = p.put(m); }
      this.release(h); h.slot = s; h.lod = lod; h.tris = m.ni / 3; this.show(h, true); yield 'heavy';
    } finally { h.busy = false; if (this.free.length < 2) this.free.push(m); }
  }
  update(dt) {
    if (!this.list.size || (this.t -= dt) > 0 || !this.B.blocks.parts?.templates) return; this.t = 0.25; const f = this.B.ctx.focus, c = this.B.ctx.camera?.position, q = this.q, D = ([x0, z0, x1, z1], p) => Math.hypot(Math.max(x0 - p.x, 0, p.x - x1), Math.max(z0 - p.z, 0, p.z - z1));
    const all = [...this.list.values()]; for (const h of all) { const a = f ? D(h.box, f) : 1e3, e = c ? Math.hypot(D(h.box, c), Math.max(0, c.y - h.b.y - 3 * h.b.floors)) : 1e3; h.d = Math.min(e, a + 6); }
    all.sort((a, b) => a.d - b.d); let left = q.tris, most = q.tris * 0.6; this.stat = { tris: 0, near: 0, mid: 0 };
    for (const h of all) {
      const k = (l) => (h.lod <= l ? 1.15 : 1), c0 = h.bays * (q.D === 2 ? 95 : 55) + 300, c1 = h.bays * 22 + 80, want = h.d < q.near * k(0) && (c0 < most * k(0) || h.d < 4) ? 0 : h.d < q.mid * k(1) && c1 < left * k(1) ? 1 : 2; if (want === 0) most -= c0; if (want < 2) left -= want ? c1 : c0; if (h.slot) { this.stat.tris += h.tris; this.stat[h.lod ? 'mid' : 'near']++; }
      if (h.q_real && h.job !== want && !h.busy) this.cancel(h);
      if (want === 2) { if (h.slot) { this.release(h); this.show(h, false); } } else if (want !== h.lod && !h.q_real) { h.job = want; const self = this; this.B.job(h, 'real', (function* () { yield* self.detail(h, want); h.q_real = false; })()); }
    }
  }
  dispose() { for (const p of this.pages) { p.geometry.dispose(); p.dispose(); } this.group.traverse((o) => { if (o.name === 'real-far') o.geometry.dispose(); }); this.farM?.dispose(); this.hide?.dispose(); }
}
