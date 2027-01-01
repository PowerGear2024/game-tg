/** Exterior of a house: dressed facades, roofs, chimneys and every architectural feature. */
import { L } from './textures.js';
import { F, V } from './mesher.js';
import { Roof, deck, planeAxes, ROOF_LAYER } from './roof.js';
import { ATTIC, shade, mixc, span, gaps, skin, reveal, spandrel, windowUnit, shutters, timber, gableTimber, quoins, plinth, patches, logs, flowerbox, foliage, leaves, lantern, pane } from './facade.js';
import { STUB, enter, outlineRects, inPoly } from './plan.js';
import { doorUnit, railing } from './interior.js';

const DEG = Math.PI / 180;
export const pitchOf = (p, d = 42) => (p === undefined || p === null ? Math.tan(d * DEG) : p > 3 ? Math.tan(p * DEG) : p > 1.7 ? Math.tan(p) : p);

/** Skewed board along an edge a→b (3D): sits outside of it by o0..o1 along out, spans y+lo..y+hi. */
function edgeBoard(m, a, b, out, o0, o1, lo, hi) {
  const P = (p, o, y) => [p[0] + out[0] * o, p[1] + y, p[2] + out[1] * o], d = V.sub(b, a), flip = d[0] * out[1] - d[2] * out[0] > 0, q = (p, r, s, t) => (flip ? m.quad(p, r, s, t) : m.quad(r, p, t, s));
  // flip: looking from outside, a→b runs left→right
  q(P(a, o1, lo), P(b, o1, lo), P(b, o1, hi), P(a, o1, hi)); q(P(b, o0, lo), P(a, o0, lo), P(a, o0, hi), P(b, o0, hi)); q(P(a, o1, hi), P(b, o1, hi), P(b, o0, hi), P(a, o0, hi)); q(P(a, o0, lo), P(b, o0, lo), P(b, o1, lo), P(a, o1, lo));
  q(P(a, o0, lo), P(a, o1, lo), P(a, o1, hi), P(a, o0, hi)); q(P(b, o1, lo), P(b, o0, lo), P(b, o0, hi), P(b, o1, hi));
}

/** Everything of a roof except the loose tiles: deck, soffit, boards, ridge caps, gutters, rafters. */
export function roofParts(m, roof, S, o = {}) {
  const faces = roof.faces(), E = roof.edges(faces), mat = S.roofMat, lay = ROOF_LAYER[mat] ?? L.RTILE, thatch = mat === 'thatch', curved = mat === 'tile', T = S.modern ? '#4a4d52' : S.trim; m.ao = 1;
  deck(m, faces, lay, S.roofColor, S.soffit);
  const lift = mat === 'tile' ? 0.045 : mat === 'slate' || mat === 'shingle' ? 0.025 : 0;
  for (const e of E.eave) {
    const tk = e.v.thick * Math.hypot(1, e.f.pl[0], e.f.pl[1]); let { a, b } = e;
    if (thatch) { m.mat(L.THATCH, shade(S.roofColor, 0.9)); edgeBoard(m, a, b, e.out, -0.02, 0.0, 0, tk); continue; }
    if (e.level) { // eave: fascia, gutter, rafter tails
      m.mat(L.WOOD, T, 0.05); edgeBoard(m, a, b, e.out, -0.02, 0.022, -0.05, tk + lift * 0.4);
      const len = Math.hypot(b[0] - a[0], b[2] - a[2]), dx = (b[0] - a[0]) / len, dz = (b[2] - a[2]) / len;
      if (o.gutter !== false && len > 1.2) { m.mat(L.PLAIN, S.modern ? '#50555b' : '#6d4a35'); const g = 0.075, p = (q, s) => [q[0] + e.out[0] * g + dx * s, q[1] + tk * 0.5, q[2] + e.out[1] * g + dz * s]; m.tube(p(a, 0), p(b, 0), 0.055, 0.055, 5, { out: [0, -1, 0], a0: -1.65, a1: 1.65 }); m.tube(p(b, 0), p(a, 0), 0.05, 0.05, 4, { out: [0, -1, 0], a0: 1.65, a1: -1.65 }); }
      if (o.rafters !== false && !S.modern && e.down > 0.05) { // sloping tails under the overhang
        const n = Math.max(1, Math.round(len / 0.75)), ov = o.overhang ?? 0.45, s = e.down; m.mat(L.WOOD, S.beam, 0.08);
        for (let i = 0; i < n; i++) { const t = (i + 0.5) / n * len, bx = a[0] + dx * t, bz = a[2] + dz * t, i0 = -0.03, i1 = -ov, f = (q, y) => [bx + e.out[0] * q, a[1] - q * s + y, bz + e.out[1] * q]; const w = 0.045, c = (p, k) => [p[0] + dx * k, p[1], p[2] + dz * k], A = f(i0, 0), B = f(i1, 0), C = f(i1, -0.13), D = f(i0 - 0.02, -0.07); const right = dx * e.out[1] - dz * e.out[0] > 0 ? 1 : -1; m.quad(...ord(right, c(A, w), c(D, w), c(C, w), c(B, w))); m.quad(...ord(-right, c(A, -w), c(D, -w), c(C, -w), c(B, -w))); m.quad(...ord(right, c(D, -w), c(C, -w), c(C, w), c(D, w))); m.quad(...ord(right, c(A, -w), c(D, -w), c(D, w), c(A, w))); }
      }
    } else { // rake: barge board + verge tiles
      if (a[1] > b[1]) [a, b] = [b, a]; const l = Math.hypot(b[0] - a[0], b[2] - a[2]), sl = (b[1] - a[1]) / l, ux = (b[0] - a[0]) / l, uz = (b[2] - a[2]) / l, foot = e.v.planes.length && Math.abs(a[1] - Math.min(...e.v.foot.map((p) => roof.hOf(e.v, p[0], p[1])))) < 0.05, A = foot ? [a[0] - ux * 0.022, a[1] - sl * 0.022, a[2] - uz * 0.022] : a;
      m.mat(L.WOOD, S.modern ? T : S.beam, 0.05); edgeBoard(m, A, b, e.out, -0.015, 0.045, -0.15 * Math.hypot(1, sl) * 0.75, tk + lift * 0.3);
      if (curved) verge(m, a, b, e.out, tk, S); else if (lift) { m.mat(L.WOOD, shade(T, 0.85)); edgeBoard(m, A, b, e.out, -0.05, 0.06, tk + lift * 0.3, tk + lift + 0.035); }
    }
  }
  for (const r of E.ridge) ridgeCaps(m, r, S, lift);
  if (!thatch) { m.mat(L.PLAIN, S.modern ? '#5b6066' : '#6b5a4c'); for (const q of E.valley) { void q; } }
  return { faces, edges: E };
}
const ord = (s, a, b, c, d) => (s > 0 ? [a, b, c, d] : [d, c, b, a]);
function verge(m, a, b, out, tk, S) {
  const d = V.sub(b, a), len = Math.hypot(...d), n = Math.max(1, Math.round(len / 0.36)), u = d.map((v) => v / len), up = V.norm([-(u[0] * u[1]), 1 - u[1] * u[1], -(u[2] * u[1])]), at = (t, k) => [a[0] + u[0] * t + out[0] * 0.0 + up[0] * k, a[1] + u[1] * t + tk + up[1] * k, a[2] + u[2] * t + up[2] * k], st = len / n;
  for (let i = 0; i < n; i++) { m.mat(L.PLASTER, S.roofColor, 0.13); m.tube(at(i * st, 0.045), at((i + 1) * st + 0.02, 0.028), 0.088, 0.074, 7, { out: up, cap0: true }); }
}
function ridgeCaps(m, r, S, lift) {
  const { a, b, v, p, q } = r, d = V.sub(b, a), len = Math.hypot(...d); if (len < 0.05) return; const tk = v.thick * Math.max(Math.hypot(1, p[0], p[1]), Math.hypot(1, q[0], q[1])), concave = Math.hypot(p[0] - q[0], p[1] - q[1]); if (concave < 0.15) return;
  let A = a, B = b, u = d.map((k) => k / len); if (a[1] > b[1]) { A = b; B = a; u = u.map((k) => -k); } const up = V.norm(V.sub([0, 1, 0], u.map((k) => k * u[1]))), off = tk * 0.82 + lift, at = (t, k) => [A[0] + u[0] * t + up[0] * k, A[1] + u[1] * t + up[1] * k + off, A[2] + u[2] * t + up[2] * k];
  if (S.roofMat === 'thatch') { m.mat(L.THATCH, shade(S.roofColor, 0.8)); m.tube(at(-0.05, -0.02), at(len + 0.05, -0.02), 0.17, 0.17, 7, { out: up, a0: -1.7, a1: 1.7, caps: true }); return; }
  if (S.modern || S.roofMat === 'metal' || S.roofMat === 'membrane') { m.mat(L.PLAIN, shade(S.roofColor, 0.85)); m.tube(at(0, -0.02), at(len, -0.02), 0.07, 0.07, 4, { out: up, a0: -1.7, a1: 1.7, caps: true }); return; }
  const n = Math.max(1, Math.round(len / 0.38)), s = len / n, c = S.roofMat === 'tile' ? S.roofColor : shade(S.roofColor, 0.9); for (let i = 0; i < n; i++) { m.mat(S.roofMat === 'shingle' ? L.WOOD : L.PLASTER, c, 0.12); m.tube(at(i * s - (i ? 0 : 0.04), 0.012), at((i + 1) * s + 0.02, -0.012), 0.125, 0.105, S.roofMat === 'tile' ? 6 : 3, { out: up, a0: -1.85, a1: 1.85, cap0: true, cap1: i === n - 1 }); }
}

export function* buildShell(m, g, P, signs) {
  const { b, S, r, groups: G } = P, top = b.levels.length - 1, feats = b.features || [], eaveY = b.levels[top].y + b.levels[top].h; P.lampPos = []; P.smoke = []; P.tileJobs = [];
  const roofs = planRoofs(P, eaveY); P.roofs = roofs;
  yield;
  for (const W of P.facades) { yield* facade(m, g, P, W, roofs, feats, signs); }
  if (b.style.jetty) jetty(m, P);
  for (const f of roofs.towers || []) towerWalls(m, g, f, P, eaveY);
  for (const q of roofs.glass) glassRoof(m, g, q, P);
  yield;
  m.group = P.gRoof; m.ao = 0.85; wingGables(m, P, roofs, eaveY, { stone: L.STONE, brick: L.BRICK, siding: L.SIDING, logs: L.WOOD, panel: L.PANEL }[S.wall] ?? L.PLASTER); m.ao = 1; yield;
  if (roofs.main.vols.length) { const q = roofParts(m, roofs.main, S, { overhang: roofs.ov }); P.tileJobs.push({ faces: q.faces, group: P.gRoof }); }
  yield;
  if (roofs.flat) flatRoof(m, P, roofs, eaveY);
  yield; if (roofs.low.vols.length) { m.group = P.gSlab[1] || 0; const q = roofParts(m, roofs.low, S, { overhang: Math.min(roofs.ov, 0.3) }); P.tileJobs.push({ faces: q.faces, group: m.group }); lowWalls(m, P, roofs.low); }
  for (const e of roofs.gapGable || []) gapGable(m, e, P, eaveY);
  yield;
  for (const f of feats) { const fn = FEATURES[f.kind]; if (fn) { m.group = 0; m.flags = 0; m.ao = 1; m.o = [0, 0, 0]; m.x = [1, 0, 0]; m.y = [0, 1, 0]; m.z = [0, 0, 1]; m.stack.length = 0; fn(m, f, P, g); m.group = 0; yield; } }
}

/** Roof volumes: main block, two-storey wings, corner towers, dormers; `low` holds the roofs of one-storey parts. */
export function planRoofs(P, eaveY) {
  const { b, S } = P, st = b.style, lv = b.levels, top = lv[lv.length - 1], main = new Roof(), low = new Roof(), type = st.roof, steep = type === 'gambrel' || type === 'mansard', deg = pitchOf(S.pitch), p = steep ? Math.tan(27 * DEG) : deg, lp = steep ? deg : undefined, feats = b.features || [], multi = lv.length > 1, thick = S.roofMat === 'thatch' ? 0.3 : S.modern ? 0.16 : 0.13;
  const ov = steep ? Math.min(S.overhang, 0.32) : Math.min(S.overhang, 0.62), rectOf = (f) => [f.x - f.w / 2, f.z - f.d / 2, f.x + f.w / 2, f.z + f.d / 2], front = Math.max(b.d / 2, ...top.outline.filter((q) => Math.abs(q[0]) <= b.w / 2 + 0.01).map((q) => (st.jetty ? q[1] : 0))), wings = feats.filter((f) => f.kind === 'wing' || (f.kind === 'tower' && f.base === 'ground')), inMain = (x, z) => Math.abs(x) < b.w / 2 + 0.01 && z > -b.d / 2 - 0.01 && z < front + 0.01;
  const inWing = (x, z) => !inMain(x, z) && wings.some((f) => { const q = rectOf(f); return x > q[0] - 0.05 && x < q[2] + 0.05 && z > q[1] - 0.05 && z < q[3] + 0.05; }), rects = outlineRects(top.outline, inWing), out = { main, low, ov, rects, flat: type === 'flat', lowFlat: [], glass: [] };
  const wingRidge = (q, M) => { const mx = (M[0] + M[2]) / 2, mz = (M[1] + M[3]) / 2, ex = q[0] < M[0] - 0.01 ? -1 : q[2] > M[2] + 0.01 ? 1 : 0, ez = q[1] < M[1] - 0.01 ? -1 : q[3] > M[3] + 0.01 ? 1 : 0, r = [...q], over = [ov, ov, ov, ov], ends = [true, true]; if (ez > 0) { r[1] = Math.max(Math.min(r[1], M[3]), mz); r[1] = mz; over[1] = 0; ends[0] = false; } else if (ez < 0) { r[3] = mz; over[3] = 0; ends[1] = false; } else if (ex > 0) { r[0] = mx; over[0] = 0; ends[0] = false; } else if (ex < 0) { r[2] = mx; over[2] = 0; ends[1] = false; } return { r, over, ends, ridge: ez ? 'z' : 'x' }; };
  if (!out.flat) {
    const M = rects[0], rx = (st.roofRidge || 'x') === 'x';
    if (type === 'butterfly') { const c = rx ? (M[1] + M[3]) / 2 : (M[0] + M[2]) / 2, k = Math.min(p, 0.35), A = rx ? [M[0], M[1], M[2], c] : [M[0], M[1], c, M[3]], B = rx ? [M[0], c, M[2], M[3]] : [c, M[1], M[2], M[3]]; main.add(A, { type: 'shed', ridge: rx ? 'x' : 'z', pitch: k, eave: eaveY, low: rx ? 3 : 2, over: rx ? [ov, ov, ov, 0] : [ov, ov, 0, ov], thick }); main.add(B, { type: 'shed', ridge: rx ? 'x' : 'z', pitch: k, eave: eaveY, low: rx ? 1 : 0, over: rx ? [ov, 0, ov, ov] : [0, ov, ov, ov], thick }); }
    else if (type === 'shed') main.add(M, { type: 'shed', ridge: rx ? 'x' : 'z', pitch: Math.min(p, 0.4), eave: eaveY, low: rx ? 1 : 0, over: [ov, ov, ov, ov], thick });
    else {
      main.add(M, { type: type === 'crossgable' ? 'gable' : type, ridge: rx ? 'x' : 'z', pitch: p, lowPitch: lp, eave: eaveY, over: [ov, ov, ov, ov], thick });
      if (type === 'crossgable' && !wings.some((f) => f.levels === 2 && f.kind === 'wing' && f.side === (rx ? 'front' : 'right'))) { // cross gable centred over the busiest part of the facade
        const span = rx ? M[2] - M[0] : M[3] - M[1], w = Math.min(span * 0.44, 4.6), door = b.doors?.find((q) => q.kind === 'entry'), sd = rx ? 1 : wings.some((f) => f.side === 'right') ? -1 : 1, dx = rx ? (door ? Math.sign(-door.x || 1) : 1) * (span / 2 - w / 2 - 0.35) : 0, tw = feats.some((f) => f.kind === 'tower' || f.kind === 'dormer'), c = rx ? (tw ? 0 : dx) : 0, k = Math.max(p, 0.9), cx = rx ? (M[0] + M[2]) / 2 + c : 0, cz = rx ? 0 : (M[1] + M[3]) / 2, mx = (M[0] + M[2]) / 2, mz = (M[1] + M[3]) / 2, o2 = ov * 0.8;
        if (rx) main.add([cx - w / 2, mz, cx + w / 2, M[3]], { type: 'gable', ridge: 'z', pitch: k, eave: eaveY, over: [o2, 0, o2, ov + 0.06], thick }); else if (sd > 0) main.add([mx, cz - w / 2, M[2], cz + w / 2], { type: 'gable', ridge: 'x', pitch: k, eave: eaveY, over: [0, o2, ov + 0.06, o2], thick }); else main.add([M[0], cz - w / 2, mx, cz + w / 2], { type: 'gable', ridge: 'x', pitch: k, eave: eaveY, over: [ov + 0.06, o2, 0, o2], thick });
      }
    }
    for (const q0 of rects.slice(1)) { const w = wingRidge(q0, M); main.add(w.r, { type: ['hip', 'halfhip'].includes(type) ? type : 'gable', ridge: w.ridge, pitch: steep ? 0.9 : p, eave: eaveY, over: w.over, ends: w.ends, thick }); }
    for (const f of wings) if (f.kind === 'wing' && f.levels === 2) {
      const w = wingRidge(rectOf(f), M); if (f.roof === 'shed' && type === 'shed') { const r = rectOf(f), s = wingSide(f), e = [ov, ov, ov, ov]; e[(s + 2) % 4] = 0; const v0 = main.vols[0]; main.addRaw({ planes: v0.planes, foot: [[r[0] - e[0], r[1] - e[1]], [r[2] + e[2], r[1] - e[1]], [r[2] + e[2], r[3] + e[3]], [r[0] - e[0], r[3] + e[3]]], wall: [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]], ext: [e[1] > 0, e[2] > 0, e[3] > 0, e[0] > 0], eave: eaveY, rect: r, thick }); }
      else main.add(w.r, { type: 'gable', ridge: w.ridge, pitch: pitchOf(f.pitch, 38), eave: eaveY, over: w.over, ends: w.ends, thick });
    }
    for (const f of feats) if (f.kind === 'dormer') dormerVolume(main, f, eaveY, thick, P);
  }
  for (const f of feats) if (f.kind === 'tower' && f.base === 'ground') { // walls raised by h, steep spire
    const r = rectOf(f), e = eaveY + (f.h ?? 1.2), o = 0.32, cx = f.x, cz = f.z, n = 8, R = Math.min(f.w, f.d) / 2, k = 1.75, T = out.towers ??= []; T.push(f); f._e = e;
    if (f.roof === 'cone') { const planes = [], foot = [], wall = r; const c = R + o, q = c * Math.tan(Math.PI / n); for (let i = 0; i < n; i++) { const a = i * Math.PI * 2 / n; planes.push([-Math.cos(a) * k, -Math.sin(a) * k, e + k * R + k * (Math.cos(a) * cx + Math.sin(a) * cz)]); } for (let i = 0; i < n; i++) { const a = (i - 0.5) * Math.PI * 2 / n, d = c / Math.cos(Math.PI / n); foot.push([cx + Math.cos(a) * d, cz + Math.sin(a) * d]); } void q; f._v = main.addRaw({ planes, foot, wall: [[wall[0], wall[1]], [wall[2], wall[1]], [wall[2], wall[3]], [wall[0], wall[3]]], ext: foot.map(() => true), eave: e, rect: r, thick: 0.12, tag: 'tower' }); }
    else f._v = main.add(r, { type: 'hip', ridge: 'x', pitch: k, eave: e, over: [o, o, o, o], thick: 0.12, tag: 'tower' });
  }
  if (multi) { // one-storey parts
    const up = top.outline, y = lv[1].y; for (const q0 of outlineRects(lv[0].outline)) for (const q of subtractOutline(q0, up)) {
      const w = q[2] - q[0], d = q[3] - q[1]; if (w < 0.3 || d < 0.3 || out.lowFlat.concat(out.glass.map((e) => e.q)).some((c) => c[0] <= q[0] + 0.01 && c[1] <= q[1] + 0.01 && c[2] >= q[2] - 0.01 && c[3] >= q[3] - 0.01) || low.vols.some((v) => v.rect[0] <= q[0] + 0.01 && v.rect[1] <= q[1] + 0.01 && v.rect[2] >= q[2] - 0.01 && v.rect[3] >= q[3] - 0.01)) continue;
      const cx = (q[0] + q[2]) / 2, cz = (q[1] + q[3]) / 2, f = wings.find((k) => { const c = rectOf(k); return cx > c[0] && cx < c[2] && cz > c[1] && cz < c[3]; }), probe = (x, z) => inPoly(up, x, z), side = probe(cx, q[1] - 0.3) ? 1 : probe(cx, q[3] + 0.3) ? 3 : probe(q[0] - 0.3, cz) ? 0 : probe(q[2] + 0.3, cz) ? 2 : -1, o = Math.min(ov, 0.35), over = [o, o, o, o], kind = f?.roof || (feats.some((k) => k.kind === 'terrace') ? 'flat' : 'shed'); if (side >= 0) over[side] = 0;
      if (kind === 'flat') { out.lowFlat.push(q); continue; } if (kind === 'glass') { out.glass.push({ q, side, room: f.room }); continue; }
      const dep = side % 2 ? d : w, wid = side % 2 ? w : d;
      if (kind === 'shed' || side < 0) low.add(q, { type: 'shed', low: (Math.max(0, side) + 2) % 4, pitch: Math.min(0.5, Math.max(pitchOf(f?.pitch, 18), 1.1 / dep)), eave: y, over, thick, ridge: side % 2 ? 'x' : 'z' });
      else low.add(q, { type: type === 'hip' ? 'hip' : 'gable', ridge: side % 2 ? 'z' : 'x', pitch: Math.min(pitchOf(f?.pitch, 38), 2.6 / (wid / 2)), eave: y, over, ends: [side !== 0 && side !== 1, side !== 2 && side !== 3], thick });
    }
  }
  if (!multi) for (const f of wings) if (f.kind === 'wing') { // glass or flat extension of a one-storey house
    const q = rectOf(f), M = rects[0], s = wingSide(f); if (s === 0) q[2] = Math.min(q[2], M[0]); if (s === 2) q[0] = Math.max(q[0], M[2]); if (s === 1) q[3] = Math.min(q[3], M[1]); if (s === 3) q[1] = Math.max(q[1], M[3]);
    if (f.roof === 'glass') out.glass.push({ q, side: (s + 2) % 4, room: f.room, y: eaveY }); else out.lowFlat.push(q); (out.gapGable ||= []).push({ q, M, s });
  }
  return out;
}
const wingSide = (f) => ({ left: 0, back: 1, right: 2, front: 3 })[f.side] ?? 3;
function subtractOutline(q, up) { const xs = [q[0], q[2], ...up.map((p) => p[0]).filter((v) => v > q[0] + 0.01 && v < q[2] - 0.01)].sort((a, b) => a - b), zs = [q[1], q[3], ...up.map((p) => p[1]).filter((v) => v > q[1] + 0.01 && v < q[3] - 0.01)].sort((a, b) => a - b), cells = []; for (let i = 0; i + 1 < xs.length; i++) for (let j = 0; j + 1 < zs.length; j++) if (xs[i + 1] - xs[i] > 0.01 && zs[j + 1] - zs[j] > 0.01 && !inPoly(up, (xs[i] + xs[i + 1]) / 2, (zs[j] + zs[j + 1]) / 2)) cells.push([xs[i], zs[j], xs[i + 1], zs[j + 1]]);
  for (let again = true; again;) { again = false; for (let i = 0; i < cells.length && !again; i++) for (let j = 0; j < cells.length; j++) { if (i === j) continue; const a = cells[i], c = cells[j], e = (u, v) => Math.abs(u - v) < 0.01; if ((e(a[1], c[1]) && e(a[3], c[3]) && e(a[2], c[0])) || (e(a[0], c[0]) && e(a[2], c[2]) && e(a[3], c[1]))) { cells[i] = [a[0], a[1], c[2], c[3]]; cells.splice(j, 1); again = true; break; } } } return cells; }

/** Dormer {x,z,w,rotY|side,...}: a small gable house standing on the slope. */
function dormerVolume(roof, f, eaveY, thick, P) {
  const rot = f.rotY ?? ({ front: 0, back: Math.PI, left: -Math.PI / 2, right: Math.PI / 2 }[f.side] ?? 0), n = [Math.round(Math.sin(rot)), Math.round(Math.cos(rot))], w = f.w || 1.5, M = P.b, main = roof.vols[0]; if (!main) return;
  const face = n[1] ? (n[1] > 0 ? main.rect[3] : main.rect[1]) : n[0] > 0 ? main.rect[2] : main.rect[0]; let c = n[1] ? f.z : f.x; if (c === undefined || Math.abs(c) < 0.05) c = face - (n[0] + n[1]) * 0.7; if ((face - c) * (n[0] + n[1]) < 0.15) c = face - (n[0] + n[1]) * 0.15; void M;
  const k = f.roof === 'shed' ? 0.25 : 0.85, sg = n[0] + n[1], up = (q) => roof.height(n[1] ? f.x : q, n[1] ? q : f.z), top = up(n[1] ? (main.rect[1] + main.rect[3]) / 2 : (main.rect[0] + main.rect[2]) / 2) - 0.15 - k * w / 2; let h = Math.max(1.0, f.h || 1.25), at = up(c); // never higher than the ridge: slide down the slope, then get lower
  while (Math.max(at, eaveY) + Math.min(h, 1.15) > top && (face - c) * sg > 0.35) { c += sg * 0.1; at = up(c); } h = Math.min(h, Math.max(0.9, top - Math.max(at, eaveY))); const e = Math.max(at, eaveY) + h, back = 4, R = n[1] ? [f.x - w / 2, Math.min(c, c - n[1] * back), f.x + w / 2, Math.max(c, c - n[1] * back)] : [Math.min(c, c - n[0] * back), f.z - w / 2, Math.max(c, c - n[0] * back), f.z + w / 2]; const o = 0.22, over = n[1] ? [o, n[1] < 0 ? o + 0.06 : 0, o, n[1] > 0 ? o + 0.06 : 0] : [n[0] < 0 ? o + 0.06 : 0, o, n[0] > 0 ? o + 0.06 : 0, o];
  f._v = roof.add(R, { type: 'gable', ridge: n[1] ? 'z' : 'x', pitch: k, eave: e, over, ends: [true, true], thick: Math.min(thick, 0.1), tag: 'dormer' }); f._n = n; f._c = c; f._base = at;
}

const topAt = (top, x) => { for (let i = 0; i + 1 < top.length; i++) if (x <= top[i + 1][0] + 1e-6) { const p = top[i], q = top[i + 1]; return p[1] + (q[1] - p[1]) * (x - p[0]) / Math.max(1e-6, q[0] - p[0]); } return top[top.length - 1][1]; };
function* facade(m, g, P, W, roofs, feats, signs) {
  const { S, b, r } = P, last = W.level === b.levels.length - 1; enter(m, W); m.ao = 1; let top = null;
  const world = (x, d = 0.02) => [W.ox + W.dx * x - W.n[0] * d, W.oz + W.dz * x - W.n[1] * d];
  if (last && roofs.main.vols.length) { const a = world(0), c = world(W.len); top = roofs.main.profile(a[0], a[1], c[0], c[1], (v) => v.tag !== 'dormer' && v.tag !== 'tower'); if (top.length > 1) { top[0][0] = 0; top[top.length - 1][0] = W.len; for (const p of top) p[1] = Math.max(p[1], W.y1); if (top.every((p) => p[1] < W.y1 + 0.02)) top = null; } else top = null; }
  const H = top ? Math.max(...top.map((p) => p[1])) - W.y1 : 0;
  // attic window in a tall gable
  if (top && H > 1.75 && !S.modern && W.len > 3.2) { const w = H > 2.6 ? 0.95 : 0.7, y0 = W.y1 + (H > 2.6 ? 0.45 : 0.32), h = Math.min(H > 2.6 ? 1.05 : 0.8, H * 0.5), px = top.reduce((a, q) => (q[1] > a[1] ? q : a))[0], fit = (x) => x - w / 2 > 0.55 && x + w / 2 < W.len - 0.55 && Math.min(topAt(top, x - w / 2 - 0.15), topAt(top, x + w / 2 + 0.15)) > y0 + h + 0.22, cx = [px, W.len / 2, W.len * 0.62, W.len * 0.38, W.len * 0.74, W.len * 0.26].find(fit); if (cx !== undefined) W.openings.push({ id: 'attic', kind: 'window', room: null, x0: cx - w / 2, x1: cx + w / 2, y0, y1: y0 + h, rise: 0, attic: true }); }
  const holes = W.openings, wall = S.wall, lay = { timber: L.PLASTER, plaster: L.PLASTER, stone: L.STONE, brick: L.BRICK, logs: L.WOOD, siding: L.SIDING, panel: L.PANEL }[wall] ?? L.PLASTER, base = W.level === 0 && S.base !== 'none' && S.base, bh = wall === 'timber' || wall === 'plaster' ? 1.0 : 0.55;
  const col = wall === 'logs' ? shade(S.log, 0.45) : S.color, z = wall === 'logs' ? -0.06 : 0; W.top = top;
  m.mat(lay, col); skin(m, W, { y0: W.y0, y1: W.y1, z, holes, top, aoLo: W.level ? 0.94 : 0.7, aoHi: last && !(H > 0.5) ? 0.72 : 0.9, u0: W.u0 });
  yield;
  if (wall === 'logs') logs(m, W, W.level ? W.y0 : base ? bh + 0.02 : 0, W.y1, S, r, top);
  const fr = wall === 'timber', rust = !S.modern && wall !== 'logs';
  if (fr) timber(m, W, W.level ? W.y0 : base ? bh + 0.075 : 0, W.y1, S, r, { noSole: W.level === 0 && base });
  else if (rust && (wall === 'plaster' || wall === 'stone' || wall === 'brick')) { // storey beam + corner stones
    if (W.level || b.levels.length === 1) { const e = span(W, 0.07); m.mat(L.WOOD, S.beam, 0.08); if (W.level) m.box(e[0], W.y0 - 0.1, 0, e[1], W.y0 + 0.1, 0.07, { bevel: 0.018, skip: 'k' }); if (top && H > 0.9) m.box(e[0], W.y1 - 0.1, 0, e[1], W.y1 + 0.1, 0.07, { bevel: 0.018, skip: 'k' }); }
    quoins(m, W, W.level ? W.y0 + 0.1 : base ? bh + 0.075 : 0, W.y1 - (W.level ? 0 : 0.1), { ...S, stone: wall === 'brick' ? S.stoneLight : S.stone }, r); if (wall === 'plaster' && b.style.family !== 'modern') patches(m, W, W.y0 + 0.2, W.y1, S, r, Math.round(W.len / 3.4));
  } else if (wall === 'siding' || wall === 'panel') { const e = span(W, 0.035), T = wall === 'siding' ? '#f4efe4' : '#4b5056'; m.mat(L.PLAIN, T); if (W.level) m.box(e[0], W.y0 - 0.09, 0, e[1], W.y0 + 0.09, 0.035, { skip: 'k' }); m.box(e[0], W.y1 - 0.14, 0, e[1], W.y1, 0.032, { skip: 'k' }); const ya = W.level ? W.y0 + 0.09 : 0, yb = W.y1 - 0.14; if (W.s0 > 0) m.box(-0.03, ya, 0, 0.12, yb, 0.03, { skip: 'k' }); if (W.s1 > 0) m.box(W.len - 0.12, ya, 0, W.len, yb, 0.03, { skip: 'k' }); }
  if (top && H > 0.9 && rust) gableTimber(m, W, W.y1 + (fr ? 0 : 0.1), top, S, r);
  if (base) plinth(m, W, W.y0, bh, S, wall === 'logs' ? { p: 0.12 } : {});
  yield;
  // openings
  const lim = (o) => { let a = 0.16, c = W.len - 0.16; for (const q of W.openings) if (q !== o && q.y0 < o.y1 && q.y1 > o.y0) { if (q.x1 <= o.x0) a = Math.max(a, q.kind === 'window' ? (q.x1 + o.x0) / 2 : q.x1 + 0.16); else if (q.x0 >= o.x1) c = Math.min(c, q.kind === 'window' ? (q.x0 + o.x1) / 2 : q.x0 - 0.16); } return [a, c]; };
  for (const o of W.openings) {
    const rm = o.attic ? ATTIC : P.rooms.get(o.room)?.i ?? ATTIC; m.mat(wall === 'timber' || wall === 'plaster' ? L.PLASTER : lay, col); reveal(m, o, 0, -0.14, 0.7);
    if (o.kind === 'window') { if (o.rise) { m.mat(lay, col); spandrel(m, o, z, -0.12); } windowUnit(m, g, o, S, rm, { z0: wall === 'logs' ? 0.075 : base && o.y0 < bh ? 0.06 : 0, style: o.attic ? 'cross' : undefined }); if (S.shutters && !o.attic && o.x1 - o.x0 < 1.7) { const [a, c] = lim(o); if (wall === 'logs') m.push().move(0, 0, 0.1); shutters(m, o, S, a, c); if (wall === 'logs') m.pop(); } if (o.attic && P.b.features?.some((f) => f.kind === 'flowerbox')) flowerbox(m, (o.x0 + o.x1) / 2, o.y0 - 0.1, o.x1 - o.x0 + 0.2, S, r, 0.05); }
    else if (o.door) entry(m, g, P, W, o, S, rm, signs, feats);
  }
  if (last && top && H > 1.2 && rust && roofs.ov > 0.2) { // purlin ends carrying the gable overhang
    const at = (x) => { for (let i = 0; i + 1 < top.length; i++) if (x <= top[i + 1][0] + 1e-6) { const [p, q] = [top[i], top[i + 1]]; return p[1] + (q[1] - p[1]) * (x - p[0]) / Math.max(1e-6, q[0] - p[0]); } return W.y1; }, pk = top.reduce((a, q) => (q[1] > a[1] ? q : a)), ov = roofs.ov - 0.05; m.mat(L.WOOD, S.beam, 0.06); const g0 = m.group; m.group = P.gRoof;
    for (const x of [0.12, pk[0], W.len - 0.12]) { const y = Math.min(at(Math.max(0, x - 0.08)), at(Math.min(W.len, x + 0.08))) - 0.01; if (y < W.y1 - 0.4) continue; const e = world(x, -ov * 0.9); if (roofs.main.height(e[0], e[1]) < y - 0.03) continue; m.box(x - 0.08, y - 0.2, 0, x + 0.08, y, ov, { skip: 'k', bevel: 0.012 }); m.beam([x, y - 0.75, 0.05], [x, y - 0.16, ov * 0.8], 0.1, 0.1, [1, 0, 0]); } m.group = g0;
  }
  m.pop(); yield;
}

function entry(m, g, P, W, o, S, rm, signs, feats) {
  const D = P.doors.get(o.door), { b } = P, main = D.kind === 'entry', c = 0.13, T = S.trim, w = o.x1 - o.x0, cx = (o.x0 + o.x1) / 2, z0 = W.level === 0 && S.base !== 'none' ? 0.03 : 0;
  m.mat(S.modern ? L.PLAIN : L.WOOD, S.modern ? '#4a4e53' : T, 0.05); const p = S.modern ? 0.03 : main ? 0.11 : 0.06; m.box(o.x0 - c, o.y0 - 0.05, 0, o.x0, o.y1, p, { bevel: 0.016, skip: 'k' }); m.box(o.x1, o.y0 - 0.05, 0, o.x1 + c, o.y1, p, { bevel: 0.016, skip: 'k' }); m.box(o.x0 - c - 0.09, o.y1, 0, o.x1 + c + 0.09, o.y1 + (S.modern ? 0.08 : 0.2), p + 0.025, { bevel: 0.02, skip: 'k' }); void z0;
  if (!S.modern && main) for (const q of [-1, 1]) { const x = cx + q * (w / 2 + 0.02); m.beam([x, o.y1 - 0.26, p * 0.6], [x - q * 0.24, o.y1 + 0.02, p * 0.6], 0.07, 0.06); }
  m.mat(S.modern ? L.PLAIN : L.STONE, S.stoneLight); m.box(o.x0, o.y0 - 0.06, -W.th, o.x1, o.y0 + 0.006, p, { skip: 'b' });
  doorUnit(m, g, D, o, -W.th / 2, Math.cos(D.rotY) * W.dx - Math.sin(D.rotY) * W.dz < 0, rm);
  if (!main) return;
  const lamps = (b.lights || []).filter((l) => l.kind === 'exterior'), porch = feats.find((f) => (f.kind === 'porch' || f.kind === 'veranda') && f.door === o.door), clear = (x) => x > 0.2 && x < W.len - 0.2 && !W.openings.some((q) => q !== o && x > q.x0 - 0.32 && x < q.x1 + 0.32 && q.y0 < 2.4); void lamps; void porch;
  // number and name plates: beside the door frame, else on the other side, else on the lintel
  const plates = (t) => { const post = S.wall === 'timber', free = (x) => x > 0.45 && x < W.len - 0.45 && !W.openings.some((q) => { if (q === o || q.attic || q.y0 > o.y0 + 1.5) return false; const k = q.x1 - q.x0, e = 0.22 + (q.kind !== 'window' ? 0.15 : (S.shutters && k < 1.7 ? k / 2 + 0.08 : 0.12) + (post && !S.shutters ? 0.14 : 0)); return x > q.x0 - e && x < q.x1 + e; }), s = t < cx ? -1 : 1, off = Math.max(Math.abs(t - cx), w / 2 + c + (post ? 0.36 : 0.23)); for (const q of [s, -s]) if (free(cx + q * off)) return signs.house(m, b, cx + q * off, o.y0 + 1.2); m.push().move(0, 0, S.modern ? 0 : p + 0.025); signs.house(m, b, cx + 0.21, o.y1 + (S.modern ? 0.1 : -0.04), true); m.pop(); };
  let n = 0, done = false; for (const l of lamps) { const t = (l.x - W.ox) * W.dx + (l.z - W.oz) * W.dz, d = (l.x - W.ox) * W.n[0] + (l.z - W.oz) * W.n[1]; if (Math.abs(d) > 0.5 || t < 0.1 || t > W.len - 0.1 || l.y > W.y1) continue; l._done = true; P.lampPos.push(lantern(m, t, l.y - 0.05, S)); n = 2; if (signs && !done) { plates(t); done = true; } }
  for (const q of [1, -1]) { const x = cx + q * (w / 2 + c + 0.24); if (n < (w > 1.4 ? 2 : 1) && clear(x)) { const lp = lantern(m, x, o.y0 + 1.78, S, S.base !== 'none' ? 0.0 : 0); P.lampPos.push(lp); n++; if (signs && n === 1) plates(x); } }
  if (!n) { const lp = lantern(m, cx, o.y1 + 0.5, S); P.lampPos.push(lp); if (signs) plates(cx + 0.1); }
  if (b.style.sign && signs && !feats.some((f) => f.kind === 'signboard')) signs.shop(m, b, W, o, S, P);
  if (b.style.awning && !feats.some((f) => f.kind === 'canopy')) awning(m, W, o, b.style.awning, S, P);
}

/** Striped canvas awning over the shop window (or the door when there is none). */
function awning(m, W, o, A, S, P) {
  const win = W.openings.filter((q) => q.kind === 'window' && !q.attic && q.x1 - q.x0 > 0.9).sort((a, c) => (c.x1 - c.x0) - (a.x1 - a.x0)), t = win[0] || o; let x0 = t.x0 - 0.3, x1 = t.x1 + 0.3; for (const q of win) if (Math.min(Math.abs(q.x0 - x1), Math.abs(q.x1 - x0)) < 1.4 || (q.x0 >= x0 && q.x1 <= x1)) { x0 = Math.min(x0, q.x0 - 0.3); x1 = Math.max(x1, q.x1 + 0.3); } x0 = Math.max(0.1, x0); x1 = Math.min(W.len - 0.1, x1); if (t !== o) { if (o.x0 > x0 && o.x0 - 0.5 < x1 && t.x1 < o.x0) x1 = Math.min(x1, o.x0 - 0.55); if (o.x1 < x1 && o.x1 + 0.5 > x0 && t.x0 > o.x1) x0 = Math.max(x0, o.x1 + 0.55); }
  canvas(m, P, W, x0, x1, Math.min(t.y1 + 0.42, W.y1 - 0.18), 1.0, A); void S;
}
function canvas(m, P, W, x0, x1, y, d, A) {
  const n = Math.max(3, Math.round((x1 - x0) / 0.27)), k = 0.42 * d, w = (x1 - x0) / n, g0 = m.group; m.group = P.groups.add({ type: 'att', level: W.level, W: W.g, y0: y - 0.8, y1: y + 0.1 });
  for (let i = 0; i < n; i++) { const a = x0 + i * w, c = a + w, col = i % 2 ? A.color2 || '#fff6e8' : A.color; m.mat(L.CARPET, col); m.quad([a, y - k, d], [c, y - k, d], [c, y, 0.02], [a, y, 0.02], undefined, 0.92, 1); m.quad([c, y - k - 0.015, d], [a, y - k - 0.015, d], [a, y - 0.015, 0.02], [c, y - 0.015, 0.02], undefined, 0.6, 0.6); const v = 4, hy = 0.2; for (let j = 0; j < v; j++) { const e = a + w * j / v, f = a + w * (j + 1) / v, h = (q) => hy * (0.65 + 0.35 * Math.sin(Math.PI * q)); m.quad([e, y - k - h(j / v), d + 0.012], [f, y - k - h((j + 1) / v), d + 0.012], [f, y - k, d], [e, y - k, d], undefined, 0.85, 1); m.quad([f, y - k - h((j + 1) / v), d + 0.012], [e, y - k - h(j / v), d + 0.012], [e, y - k, d], [f, y - k, d], undefined, 0.6, 0.7); } }
  m.mat(L.PLAIN, '#3b3532'); for (const x of [x0 + 0.04, x1 - 0.04]) { m.tube([x, y - k - 0.02, d - 0.02], [x, y - 0.85, 0.03], 0.014, 0.014, 4); m.tube([x, y - k - 0.03, d - 0.02], [x, y - 0.04, 0.03], 0.014, 0.014, 4); } m.tube([x0, y - k - 0.03, d - 0.01], [x1, y - k - 0.03, d - 0.01], 0.016, 0.016, 4, { caps: true }); m.group = g0;
}

function flatRoof(m, P, roofs, y) {
  const { b, S } = P, top = b.levels[b.levels.length - 1], ph = 0.42; m.group = P.gRoof; m.ao = 1; const cells = []; for (const q of roofs.rects) { const parts = cells.reduce((a, c) => a.flatMap((e) => cutRect(e, c)), [q]); cells.push(...parts); }
  for (const [x0, z0, x1, z1] of cells) { m.mat(L.GRAVEL, S.roofColor); m.quad([x0, y + 0.02, z1], [x1, y + 0.02, z1], [x1, y + 0.02, z0], [x0, y + 0.02, z0], [x0, -z1, x1, -z0]); } void top;
  for (const W of P.facades) { if (W.level !== b.levels.length - 1) continue; enter(m, W); m.group = P.gRoof; const [e0, e1] = span(W, 0.1); m.mat(L.PANEL, S.color); m.box(e0, y - 0.05, -0.18, e1, y + ph, 0.1, { skip: '' }); const [f0, f1] = span(W, 0.15); m.mat(L.PLAIN, '#565b61'); m.box(f0, y + ph, -0.22, f1, y + ph + 0.06, 0.15, { bevel: 0.012 }); m.pop(); }
}
const cutRect = (r, h) => { if (h[0] >= r[2] - 1e-3 || h[2] <= r[0] + 1e-3 || h[1] >= r[3] - 1e-3 || h[3] <= r[1] + 1e-3) return [r]; const o = [], z0 = Math.max(r[1], h[1]), z1 = Math.min(r[3], h[3]); if (h[1] > r[1]) o.push([r[0], r[1], r[2], h[1]]); if (h[3] < r[3]) o.push([r[0], h[3], r[2], r[3]]); if (h[0] > r[0]) o.push([r[0], z0, h[0], z1]); if (h[2] < r[2]) o.push([h[2], z0, r[2], z1]); return o; };

/** Gable of the main block above a one-storey wing, where there is no facade to carry it. */
function gapGable(m, { q, M, s }, P, y) {
  const { S } = P, x = s === 0 ? M[0] : M[2], z = s === 1 ? M[1] : M[3], [a, c] = s === 0 ? [[x, q[1]], [x, q[3]]] : s === 2 ? [[x, q[3]], [x, q[1]]] : s === 1 ? [[q[2], z], [q[0], z]] : [[q[0], z], [q[2], z]], l = Math.hypot(c[0] - a[0], c[1] - a[1]), dx = (c[0] - a[0]) / l, dz = (c[1] - a[1]) / l, top = P.roofs.main.profile(a[0] + dz * 0.02, a[1] - dx * 0.02, c[0] + dz * 0.02, c[1] - dx * 0.02); if (top.length < 2) return; top[0][0] = 0; top[top.length - 1][0] = l;
  m.push(); m.o = [a[0] - dz * 0.11, 0, a[1] + dx * 0.11]; m.x = [dx, 0, dz]; m.y = [0, 1, 0]; m.z = [-dz, 0, dx]; m.group = P.gRoof; m.mat({ stone: L.STONE, brick: L.BRICK, siding: L.SIDING, panel: L.PANEL, logs: L.WOOD }[S.wall] ?? L.PLASTER, S.wall === 'logs' ? S.log : S.color); skin(m, { len: l, openings: [] }, { y0: y - 0.25, y1: y, top }); if (!S.modern && S.wall !== 'logs') gableTimber(m, { len: l, openings: [], s0: 0, s1: 0 }, y, top, S, P.r); m.pop();
}

/** Gable / cheek walls between the ground-floor wall top and the lean-to roof. */
function lowWalls(m, P, roof) {
  const { S, r } = P, lay = S.wall === 'timber' ? L.PLASTER : { stone: L.STONE, brick: L.BRICK, logs: L.WOOD, siding: L.SIDING, panel: L.PANEL }[S.wall] ?? L.PLASTER;
  for (const v of roof.vols) rectWalls(m, v, (x, z) => { void x; void z; return v.eave - 0.02; }, roof, lay, S.wall === 'logs' ? S.log : S.color, S, r, v.eave);
}
/** Vertical walls standing under a volume, from bottom(x,z) up to its underside. */
/** Gable of the main house showing above the roof of a two-storey wing or tower: no facade exists there. */
function wingGables(m, P, roofs, eaveY, lay) {
  const R = roofs.main, v0 = R.vols[0], { b, S } = P; if (!v0) return; const M = v0.rect, col = S.wall === 'logs' ? S.log : S.color;
  for (const f of b.features || []) {
    if (!((f.kind === 'wing' && f.levels === 2) || (f.kind === 'tower' && f.base === 'ground')) || b.levels.length < 2) continue; const q = [f.x - f.w / 2, f.z - f.d / 2, f.x + f.w / 2, f.z + f.d / 2];
    for (const [i, n] of [[0, [-1, 0]], [1, [0, -1]], [2, [1, 0]], [3, [0, 1]]]) {
      if (i < 2 ? q[i] > M[i] - 0.05 : q[i] < M[i] + 0.05) continue; const X = i % 2 === 0, k = X ? 1 : 0, a = Math.max(q[k], M[k]), c = Math.min(q[k + 2], M[k + 2]); if (c - a < 0.1) continue; const K = 28;
      const col2 = (t, d) => (X ? [M[i] + n[0] * d, t] : [t, M[i] + n[1] * d]), hi = (t) => R.hOf(v0, ...col2(t, -0.01)), lo = (t) => { let h = eaveY - 0.05; const p = col2(t, 0.02); for (const v of R.vols) if (v !== v0 && R.inside(v.hf, p[0], p[1])) h = Math.max(h, R.hOf(v, p[0], p[1]) - 0.02); return h; }; m.mat(lay, col);
      for (let j = 0; j < K; j++) { let t0 = a + (c - a) * j / K, t1 = a + (c - a) * (j + 1) / K; const y0 = lo(t0), y1 = lo(t1), z0 = hi(t0), z1 = hi(t1); if (z0 - y0 < 0.01 && z1 - y1 < 0.01) continue; const A = col2(t0, 0), B = col2(t1, 0), Y0 = Math.max(y0, z0), Y1 = Math.max(y1, z1), pts = [[A[0], y0, A[1]], [B[0], y1, B[1]], [B[0], Y1, B[1]], [A[0], Y0, A[1]]], uv = [[t0, y0], [t1, y1], [t1, Y1], [t0, Y0]]; if (i === 0 || i === 3 ? false : true) { pts.reverse(); uv.reverse(); } m.polyW(pts.map((p) => m.P(...p)), uv, null, m.D(n[0], 0, n[1])); }
    }
  }
}
function rectWalls(m, v, bottom, roof, lay, col, S, r, minY, only) {
  const p = v.wall; for (let i = 0; i < 4; i++) {
    if (only && !only.includes(i)) continue; let a = p[(i + 1) % 4], c = p[i]; const l = Math.hypot(c[0] - a[0], c[1] - a[1]), dx = (c[0] - a[0]) / l, dz = (c[1] - a[1]) / l, n = [-dz, dx], q = (t) => [a[0] + dx * t - n[0] * 0.01, a[1] + dz * t - n[1] * 0.01]; if (!v.ext[i] && !only) continue;
    const s0 = q(0), s1 = q(l), pr = roof.profile(s0[0], s0[1], s1[0], s1[1], (w) => w === v); if (pr.length < 2) continue; pr[0][0] = 0; pr[pr.length - 1][0] = l; if (Math.max(...pr.map((k) => k[1])) < minY + 0.03) continue;
    m.push(); { const o3 = m.P(a[0], 0, a[1]), X = m.D(dx, 0, dz), Z = m.D(n[0], 0, n[1]); m.o = o3; m.x = X; m.z = Z; } m.mat(lay, col); const xs = []; for (let k = 0; k + 1 < pr.length; k++) xs.push([pr[k], pr[k + 1]]);
    for (const [e, f] of xs) for (let k = 0, K = minY < 0 ? 10 : 1; k < K; k++) { // pieces are cut where the wall dives into the roof below
      const at = (t) => [e[0] + (f[0] - e[0]) * t, e[1] + (f[1] - e[1]) * t]; let u = at(k / K), w = at((k + 1) / K), b0 = bottom(...q(u[0])), b1 = bottom(...q(w[0])); const h0 = u[1] - b0, h1 = w[1] - b1; if (h0 <= 1e-3 && h1 <= 1e-3) continue; if (h0 < 0 || h1 < 0) { const t = h0 / (h0 - h1), p2 = [u[0] + (w[0] - u[0]) * t, u[1] + (w[1] - u[1]) * t]; if (h0 < 0) { u = p2; b0 = p2[1]; } else { w = p2; b1 = p2[1]; } }
      m.polyW([m.P(u[0], b0, 0), m.P(w[0], b1, 0), m.P(w[0], w[1], 0), m.P(u[0], u[1], 0)], [[u[0], b0], [w[0], b1], [w[0], w[1]], [u[0], u[1]]], [0.85, 0.85, 0.95, 0.95], m.D(0, 0, 1)); }
    if (!S.modern && pr.length > 2) gableTimber(m, { len: l, openings: [] }, minY, pr, S, r); m.pop();
  }
}

/** Frame at a feature: origin on its centre, +z outwards. */
const frame = (m, f, y = 0) => m.push().move(f.x, y, f.z).rot('y', f.rotY || 0);
const isX = (f) => Math.abs(Math.sin(f.rotY || 0)) > 0.7;
const size = (f) => (isX(f) ? [f.d, f.w] : [f.w, f.d]); // [along the wall, outwards]
function wallAt(P, x, z, level) { let best = null; for (const W of P.facades) { if (level !== undefined && W.level !== level) continue; const t = (x - W.ox) * W.dx + (z - W.oz) * W.dz, d = (x - W.ox) * W.n[0] + (z - W.oz) * W.n[1]; if (t < -0.4 || t > W.len + 0.4 || d < -0.6) continue; if (!best || Math.abs(d) < best.d) best = { W, t, d: Math.abs(d) }; } return best; }

function stoneStack(m, w, d, y0, y1, S, r, brick) { // box shaft with random proud blocks, frame at its axis
  const lay = brick ? L.BRICK : L.STONE, c = brick ? S.brick : S.stone; m.mat(lay, c); m.box(-w / 2, y0, -d / 2, w / 2, y1, d / 2, { skip: 'tb' });
  if (brick) return; const h = 0.27; let k = 0; for (let y = y0; y < y1 - 0.1; y += h, k++) for (let i = 0; i < 4; i++) { const sx = i % 2 ? 1 : -1, sz = i < 2 ? 1 : -1, a = (k + i) % 2 ? 0.34 : 0.2, e = (k + i) % 2 ? 0.2 : 0.34, hh = Math.min(h, y1 - y); if (hh < 0.12 || (k + i) % 3 === 0) continue; const A = Math.min(a, w * 0.48), E = Math.min(e, d * 0.48), t = 0.025 + r() * 0.02; m.mat(L.STONE, S.stone, 0.17); m.push().move(sx * (w / 2 - A / 2 + t / 2), y + hh / 2, sz * (d / 2 - E / 2 + t / 2)); m.block(A + t, hh - 0.014, E + t, 0.02); m.pop(); }
}
function chimneyTop(m, w, d, y, S, r, P, pots = 1) {
  for (const [q, h, c] of [[0.05, 0.1, S.stoneDark], [0.11, 0.13, S.stoneLight]]) { m.mat(L.STONE, c, 0.05); m.push().move(0, y + h / 2, 0); m.block(w + q * 2, h, d + q * 2, 0.022); m.pop(); y += h; }
  for (let i = 0; i < pots; i++) { const x = pots > 1 ? (i - (pots - 1) / 2) * w * 0.5 : 0; m.mat(L.PLASTER, '#b4583a', 0.08); m.lathe(x, 0, [[0.12, y], [0.1, y + 0.05], [0.09, y + 0.26], [0.115, y + 0.3], [0.115, y + 0.36], [0.075, y + 0.361]], 8); m.mat(L.PLAIN, '#1b1614'); m.ring(x, y + 0.352, 0, 0.09, 0, 8); }
  P.smoke.push(m.P(0, y + 0.42, 0)); void r;
}

export const FEATURES = {
  chimney(m, f, P) {
    const { S, r, roofs } = P, w = f.w || 0.75, d = f.d || 0.6, wall = f.mode === 'wall', brick = S.wall === 'brick' || f.mat === 'brick', ridge = Math.max(...roofs.main.faces().flatMap((q) => q.poly.map((p) => q.pl[0] * p[0] + q.pl[1] * p[1] + q.pl[2])), 6.6);
    if (wall) { // hearth stack on the outside wall
      const n = wallAt(P, f.x, f.z, 0), W = n?.W; m.group = P.groups.add({ type: 'stack', level: 0, n: W ? W.n : [0, 1], cx: f.x, cz: f.z, half: 1, y0: 0, y1: ridge + 2 }); m.push().move(f.x, 0, f.z); const al = W && Math.abs(W.n[0]) > 0.5, ww = w, dd = d, k = 0.72, nx = W ? W.n[0] : 0, nz = W ? W.n[1] : 0;
      stoneStack(m, ww, dd, -0.2, 2.3, S, r, brick); m.mat(L.STONE, S.stoneLight, 0.04); m.push().move(0, 0.08, 0); m.block(ww + 0.14, 0.3, dd + 0.14, 0.03); m.pop();
      const w2 = al ? ww * 0.92 : ww * k, d2 = al ? dd * k : dd * 0.92, ox = -nx * (ww - w2) / 2, oz = -nz * (dd - d2) / 2, A = [[-ww / 2, dd / 2], [ww / 2, dd / 2], [ww / 2, -dd / 2], [-ww / 2, -dd / 2]], B = [[-w2 / 2 + ox, d2 / 2 + oz], [w2 / 2 + ox, d2 / 2 + oz], [w2 / 2 + ox, -d2 / 2 + oz], [-w2 / 2 + ox, -d2 / 2 + oz]]; m.mat(L.STONE, S.stoneLight); for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; m.quad([A[i][0], 2.3, A[i][1]], [A[j][0], 2.3, A[j][1]], [B[j][0], 2.75, B[j][1]], [B[i][0], 2.75, B[i][1]]); }
      const y1 = Math.max(ridge + 0.6, 7.2); m.move(ox, 0, oz); stoneStack(m, w2, d2, 2.75, y1, S, r, brick); capLid(m, w2, d2, y1 - 0.02); m.move(-ox, 0, -oz); capLid(m, ww, dd, 2.28); m.move(ox, 0, oz); chimneyTop(m, w2, d2, y1, S, r, P, Math.max(w2, d2) > 0.85 ? 2 : 1); m.pop(); return;
    }
    m.group = P.gRoof; const h = roofs.main.height(f.x, f.z), y0 = (h > 0 ? h : 6.2) - 0.8, y1 = Math.max(h > 0 ? h + (f.h || 0.9) : 7.1, Math.min(ridge + 0.45, (h > 0 ? h : 6.2) + 2.6)); m.push().move(f.x, 0, f.z); stoneStack(m, w, d, y0, y1, S, r, brick); chimneyTop(m, w, d, y1, S, r, P, w > 0.85 ? 2 : 1); m.pop();
  },
  dormer(m, f, P, g) {
    const v = f._v, { S, r, roofs } = P; if (!v) return; m.group = P.gRoof; const M = roofs.main, n = f._n, others = (x, z) => { let h = -1e3; for (const w of M.vols) if (w !== v && w.tag !== 'dormer' && M.inside(w.hf, x, z)) h = Math.max(h, M.hOf(w, x, z)); return h; }, i = n[1] > 0 ? 2 : n[1] < 0 ? 0 : n[0] > 0 ? 1 : 3, sides = [0, 1, 2, 3].filter((k) => k !== i && k !== (i + 2) % 4);
    rectWalls(m, v, (x, z) => others(x, z) - 0.05, M, S.wall === 'stone' ? L.STONE : S.wall === 'siding' ? L.SIDING : L.PLASTER, S.wall === 'logs' ? S.log : S.color, { ...S, modern: true }, r, -10, sides);
    // front with window
    const p = v.wall, a = p[(i + 1) % 4], c = p[i], l = Math.hypot(c[0] - a[0], c[1] - a[1]), dx = (c[0] - a[0]) / l, dz = (c[1] - a[1]) / l, b0 = f._base + P.b.style.overhang * 0, e = v.eave, w = Math.min(l - 0.5, 1.0), o = { id: 'dormer', kind: 'window', x0: (l - w) / 2, x1: (l + w) / 2, y0: b0 + 0.3, y1: e - 0.05, rise: 0 }, W = { len: l, openings: [o], s0: 1, s1: 1 };
    m.push(); m.o = [a[0], 0, a[1]]; m.x = [dx, 0, dz]; m.y = [0, 1, 0]; m.z = [n[0], 0, n[1]]; const pk = [[0, e], [l / 2, e + l / 2 * -v.planes[0][0] * Math.sign(-v.planes[0][0] || 1) * 1], [l, e]]; pk[1][1] = M.hOf(v, (a[0] + c[0]) / 2, (a[1] + c[1]) / 2); m.mat(S.wall === 'stone' ? L.STONE : L.PLASTER, S.wall === 'logs' ? S.log : S.color); skin(m, W, { y0: b0 - 0.25, y1: e, holes: [o], top: pk, aoLo: 0.75 }); reveal(m, o, 0, -0.14, 0.7);
    windowUnit(m, null, o, S, ATTIC, { casing: 0.07 }); m.mat(L.WOOD, S.beam, 0.05); m.box(0, b0 - 0.25, 0, 0.12, e, 0.045, { bevel: 0.012, skip: 'k' }); m.box(l - 0.12, b0 - 0.25, 0, l, e, 0.045, { bevel: 0.012, skip: 'k' }); m.box(-0.04, e, 0, l + 0.04, e + 0.13, 0.055, { bevel: 0.012, skip: 'k' }); if (f.flowers !== false && r.chance(0.5)) flowerbox(m, l / 2, o.y0 - 0.08, w + 0.1, S, r, 0.04); m.pop();
  },
  porch(m, f, P) { porch(m, f, P); }, veranda(m, f, P) { porch(m, f, P); },
  balcony(m, f, P) { balcony(m, f, P); }, terrace(m, f, P) { balcony(m, f, P); },
  bay(m, f, P, g) {
    const { S, r } = P, [w, d] = size(f), n = wallAt(P, f.x, f.z, 0), y0 = f.y0 ?? 0.5, h = f.h || 2.1, y1 = y0 + h, W = n?.W, room = (f.room && P.rooms.get(f.room)?.i) ?? (W ? P.rooms.get(W.segs.find((s) => n.t >= s.x0 && n.t <= s.x1)?.room)?.i : undefined) ?? ATTIC; m.group = W ? P.groups.add({ type: 'att', level: 0, W: W.g, y0, y1: y1 + 0.8 }) : 0; frame(m, f); const D2 = d / 2, k = Math.min(d * 0.75, w * 0.22), a = [[-w / 2, -D2], [-w / 2 + k, D2], [w / 2 - k, D2], [w / 2, -D2]];
    m.mat(L.STONE, S.stone); const base = [[-w / 2, -D2], [w / 2, -D2], [w / 2 - k, D2], [-w / 2 + k, D2]]; void base;
    for (let i = 0; i < 3; i++) { const p = a[i], q = a[i + 1], l = Math.hypot(q[0] - p[0], q[1] - p[1]); m.push().move(p[0], 0, p[1]).rot('y', -Math.atan2(q[1] - p[1], q[0] - p[0])); m.mat(L.STONE, S.stone); m.quad([0, -0.2, 0], [l, -0.2, 0], [l, y0 + 0.45, 0], [0, y0 + 0.45, 0], undefined, 0.6, 1); m.mat(L.STONE, S.stoneLight, 0.05); m.box(-0.03, y0 + 0.45, -0.1, l + 0.03, y0 + 0.52, 0.06, { bevel: 0.014 }); const o = { x0: 0.07, x1: l - 0.07, y0: y0 + 0.52, y1: y1 - 0.2, rise: 0 }; m.mat(L.WOOD, S.trim, 0.05); m.box(0, o.y0, -0.12, 0.07, y1, 0.02); m.box(l - 0.07, o.y0, -0.12, l, y1, 0.02); m.box(0.07, o.y1, -0.12, l - 0.07, y1, 0.03, { skip: 'lr' }); windowUnit(m, null, o, S, ATTIC - 0, { bare: true, style: i === 1 ? 'grid' : 'cross' }); void room; m.pop(); }
    // hipped cap
    const o = 0.18, A = [[-w / 2 - o, -D2], [-w / 2 + k - o * 0.6, D2 + o], [w / 2 - k + o * 0.6, D2 + o], [w / 2 + o, -D2]], B = [[-w / 2 + k * 0.6, -D2], [w / 2 - k * 0.6, -D2]], yt = y1 + 0.62, lay = ROOF_LAYER[S.roofMat] ?? L.RTILE; m.mat(lay, S.roofColor); m.quad([A[0][0], y1, A[0][1]], [A[1][0], y1, A[1][1]], [B[0][0], yt, B[0][1]], [B[0][0], yt, B[0][1]]); m.quad([A[1][0], y1, A[1][1]], [A[2][0], y1, A[2][1]], [B[1][0], yt, B[1][1]], [B[0][0], yt, B[0][1]]); m.quad([A[2][0], y1, A[2][1]], [A[3][0], y1, A[3][1]], [B[1][0], yt, B[1][1]], [B[1][0], yt, B[1][1]]);
    m.mat(L.WOOD, S.trim); m.polyW([A[0], A[3], A[2], A[1]].map((p) => m.P(p[0], y1 - 0.001, p[1])), A.map((p) => p), null); for (let i = 0; i < 3; i++) { const p = A[i], q = A[i + 1]; m.beam([p[0], y1 + 0.0, p[1]], [q[0], y1 + 0.0, q[1]], 0.1, 0.05, [0, 0, 1], { bevel: 0 }); } m.pop(); void r;
  },
  garagebox(m, f, P) { box(m, f, P, true); }, annex(m, f, P) { box(m, f, P, false); },
  pergola(m, f, P) {
    const { S, r } = P, h = f.h || 2.4, c = mixc(S.beam, '#a87a4c', 0.35); m.mat(L.WOOD, c); const ps = f.posts?.length ? f.posts : [[f.x - f.w / 2 + 0.1, f.z - f.d / 2 + 0.1], [f.x + f.w / 2 - 0.1, f.z - f.d / 2 + 0.1], [f.x + f.w / 2 - 0.1, f.z + f.d / 2 - 0.1], [f.x - f.w / 2 + 0.1, f.z + f.d / 2 - 0.1]]; for (const [x, z] of ps) { m.mat(L.WOOD, c, 0.08); m.push().move(x, h / 2 - 0.05, z); m.block(0.15, h + 0.1, 0.15, 0.02, { grain: 'y' }); m.pop(); m.mat(L.STONE, S.stone); m.push().move(x, 0.06, z); m.block(0.26, 0.2, 0.26, 0.03); m.pop(); }
    const x0 = f.x - f.w / 2, x1 = f.x + f.w / 2, z0 = f.z - f.d / 2, z1 = f.z + f.d / 2; for (const z of [z0 + 0.1, z1 - 0.1]) { m.mat(L.WOOD, c, 0.06); m.box(x0 - 0.15, h, z - 0.05, x1 + 0.15, h + 0.16, z + 0.05); } const n = Math.max(3, Math.round(f.w / 0.42)); for (let i = 0; i <= n; i++) { const x = x0 + 0.05 + (f.w - 0.1) * i / n; m.mat(L.WOOD, c, 0.1); m.box(x - 0.035, h + 0.16, z0 - 0.2, x + 0.035, h + 0.27, z1 + 0.2); }
    for (let i = 0; i < f.w * f.d * 1.5; i++) leaves(m, r.range(x0, x1), h + r.range(0.2, 0.36), r.range(z0, z1), r.range(0.25, 0.42), 13, r, 0.35); for (const [x, z] of ps) if (r.chance(0.7)) for (let y = 0.3; y < h; y += 0.24) leaves(m, x, y, z, 0.17, 7, r, 0.8);
  },
  flowerbox(m, f, P) { const { S, r } = P, n = wallAt(P, f.x, f.z, f.level ?? (f.y > 3.2 ? 1 : 0)); if (n) { enter(m, n.W); flowerbox(m, n.t, f.y ?? 1, f.w || 1.1, S, r, 0.005); m.pop(); } else { frame(m, f); flowerbox(m, 0, f.y ?? 1, f.w || 1.1, S, r, -0.12); m.pop(); } },
  solar(m, f, P) {
    const M = P.roofs.main; m.group = P.gRoof; const w = f.w || Math.ceil((f.count || 4) / 2), d = f.d || 1.7, h = M.vols.length ? M.height(f.x, f.z) : 6.24, e = 0.05, hx = M.vols.length ? (M.height(f.x + e, f.z) - M.height(f.x - e, f.z)) / (2 * e) : 0, hz = M.vols.length ? (M.height(f.x, f.z + e) - M.height(f.x, f.z - e)) / (2 * e) : 0; if (h < 0) return; m.push(); const N = V.norm([-hx, 1, -hz]), X = Math.abs(hx) > Math.abs(hz) ? [0, 0, 1] : [1, 0, 0]; m.o = [f.x, h + 0.13 * Math.hypot(1, hx, hz) + 0.05, f.z]; m.y = N; m.x = X; m.z = V.cross(X, N); if (!M.vols.length) m.rot('x', 0.35).move(0, 0.35, 0);
    const nx = Math.max(1, Math.round(w / 0.95)), nz = Math.max(1, Math.round(d / 0.8)); m.mat(L.PLAIN, '#c9ced3'); m.box(-w / 2, 0, -d / 2, w / 2, 0.06, d / 2); for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) { const x0 = -w / 2 + w * i / nx + 0.03, x1 = -w / 2 + w * (i + 1) / nx - 0.03, z0 = -d / 2 + d * j / nz + 0.03, z1 = -d / 2 + d * (j + 1) / nz - 0.03; m.mat(L.WTILE, '#1c3a66', 0.05); m.box(x0, 0.06, z0, x1, 0.075, z1, { skip: 'b' }); } m.pop();
  },
  cellarhatch(m, f, P) { const { S } = P; frame(m, f); const [w, d] = size(f), h = 0.55; m.mat(L.STONE, S.stone); m.box(-w / 2, -0.1, -d / 2, -w / 2 + 0.14, h, d / 2); m.box(w / 2 - 0.14, -0.1, -d / 2, w / 2, h, d / 2); m.mat(L.WOOD, S.trim, 0.05); for (let i = 0; i < 2; i++) { const a = i ? 0.01 : -w / 2 + 0.12, c = i ? w / 2 - 0.12 : -0.01; m.quad([a, 0.12, d / 2 - 0.02], [c, 0.12, d / 2 - 0.02], [c, h + 0.03, -d / 2], [a, h + 0.03, -d / 2], undefined, 1, 1, true); } m.mat(L.PLAIN, '#3a3230'); for (const x of [-0.12, 0.12]) m.tube([x, 0.3, 0.12], [x, 0.42, -0.1], 0.015, 0.015, 4); m.mat(L.WOOD, S.trim); m.box(-w / 2 + 0.14, -0.1, d / 2 - 0.08, w / 2 - 0.14, 0.12, d / 2 - 0.01); m.pop(); },
  vane(m, f, P) { const M = P.roofs.main, h = M.vols.length ? M.height(f.x, f.z) : 6.6; if (h < 0) return; m.group = P.gRoof; m.push().move(f.x, h + 0.2, f.z); m.mat(L.PLAIN, '#37312e'); m.tube([0, -0.1, 0], [0, 1.1, 0], 0.022, 0.014, 5, { cap1: true }); for (let i = 0; i < 2; i++) { m.rot('y', Math.PI / 2 * i); m.tube([-0.26, 0.55, 0], [0.26, 0.55, 0], 0.01, 0.01, 4, { caps: true }); } m.rot('y', 0.7); m.mat(L.PLAIN, '#d9a441'); m.lathe(0, 0, [[0.001, 0.58], [0.05, 0.63], [0.001, 0.68]], 6); m.tube([-0.34, 0.86, 0], [0.34, 0.86, 0], 0.012, 0.012, 4); m.prism([[0.34, 0.79], [0.52, 0.86], [0.34, 0.93]], -0.008, 0.008); m.prism([[-0.4, 0.76], [-0.18, 0.86], [-0.4, 0.98]], -0.008, 0.008); m.prism([[-0.12, 0.88], [0.12, 0.88], [0.16, 1.1], [0.02, 1.0], [-0.14, 1.14]], -0.008, 0.008); m.pop(); },
};

function porch(m, f, P) {
  const { S, r } = P, [w, d] = size(f), y = f.y ?? 0.2, n = wallAt(P, f.x - Math.sin(f.rotY || 0) * d / 2, f.z - Math.cos(f.rotY || 0) * d / 2, 0), wood = f.mat !== 'stone' && !S.modern, c = mixc(S.beam, '#a87a4c', 0.25); m.group = 0; frame(m, f);
  // deck: stone rim + boards, one step
  m.mat(L.STONE, S.stone); m.box(-w / 2, -0.2, -d / 2, w / 2, y - 0.05, d / 2, { skip: 'kt', lo: 0.7 }); if (wood) { m.mat(L.PLANKS, mixc(S.trim, '#b98452', 0.55)); m.box(-w / 2 - 0.03, y - 0.05, -d / 2, w / 2 + 0.03, y, d / 2 + 0.03, { skip: 'k', grain: 'x' }); } else { m.mat(L.FLAG, S.stoneLight); m.box(-w / 2 - 0.03, y - 0.05, -d / 2, w / 2 + 0.03, y, d / 2 + 0.03, { skip: 'k' }); } m.pop();
  if (f.steps) { const s = f.steps, [sw, sd] = [s.w, s.d]; m.push().move(s.x, 0, s.z).rot('y', s.rotY || f.rotY || 0); m.mat(L.STONE, S.stoneLight, 0.05); m.push().move(0, -0.045, 0); m.block(sw, 0.29, sd, 0.025, { skip: 'b' }); m.pop(); m.pop(); }
  const mt = f.mat === 'iron' ? 'iron' : f.mat === 'glass' ? 'glass' : S.modern ? 'modern' : 'wood'; for (const q of f.rails || []) railing(m, [q[0], y, q[1]], [q[2], y, q[3]], 0.9, mt, c, S);
  const roofed = f.roof && f.roof !== 'none', ry = f.roofY || y + 2.75; const gid = P.groups.add({ type: 'att', level: 0, W: n?.W.g || 0, y0: 0.6, y1: ry + 1.5, keep: y + 0.28 }); m.group = gid;
  for (const [x, z] of f.posts || []) { m.push().move(x, 0, z).rot('y', f.rotY || 0); m.mat(L.STONE, S.stone); if (!S.modern) { m.push().move(0, y + 0.14, 0); m.block(0.27, 0.28, 0.27, 0.025, { skip: 'b' }); m.pop(); } m.mat(S.modern ? L.PLAIN : L.WOOD, S.modern ? '#4a4e53' : c, 0.06); const h = ry - y - 0.02; m.push().move(0, y + h / 2, 0); m.block(S.modern ? 0.1 : 0.15, h, S.modern ? 0.1 : 0.15, 0.02, { grain: 'y', skip: 'b' }); m.pop(); if (!S.modern && roofed) for (const q of [-1, 1]) m.beam([0, ry - 0.55, 0], [q * 0.42, ry - 0.1, 0], 0.085, 0.07, [0, 0, 1]); m.pop(); }
  if (!roofed) return;
  frame(m, f); const o = 0.25, R = new Roof(), ty = f.roof === 'gable' ? 'gable' : f.roof === 'flat' ? 'flat' : 'shed'; m.mat(L.WOOD, c, 0.05); m.box(-w / 2, ry - 0.16, d / 2 - 0.21, w / 2, ry, d / 2 - 0.05); for (const q of [-1, 1]) m.box(q * (w / 2 - 0.08) - 0.07, ry - 0.15, -d / 2, q * (w / 2 - 0.08) + 0.07, ry - 0.01, d / 2 - 0.05, { skip: 'k' });
  const S2 = { ...S }, wallTop = 0.02; let vol; if (ty === 'gable') vol = R.add([-w / 2, -d / 2 + wallTop, w / 2, d / 2], { type: 'gable', ridge: 'z', pitch: Math.min(0.75, 1.7 / w), eave: ry, over: [o, 0, o, o], thick: 0.1 }); else if (ty === 'flat') { m.mat(L.PLAIN, '#5b6066'); m.box(-w / 2 - 0.12, ry, -d / 2, w / 2 + 0.12, ry + 0.16, d / 2 + 0.15); } else { const pitch = Math.min(0.42, 0.62 / Math.max(0.8, d)); vol = R.add([-w / 2, -d / 2 + wallTop, w / 2, d / 2], { type: 'shed', low: 3, pitch, eave: ry, over: [o, 0, o, o], thick: 0.1, ridge: 'x' }); }
  if (vol) { const q = roofPartsLocal(m, R, S2); P.tileJobs.push({ faces: q.faces, group: gid, frame: [m.o, m.x, m.y, m.z] }); if (ty === 'gable') rectWalls(m, vol, () => ry, R, S.wall === 'siding' ? L.SIDING : L.PLASTER, S.wall === 'logs' ? S.log : S.color, S, r, ry, [2]); else rectWalls(m, vol, () => ry, R, L.PLANKS, S.soffit, { ...S, modern: true }, r, ry, [1, 3]); }
  m.pop();
}
/** Roof solver output is in frame coordinates; route raw vertices through the current frame. */
function roofPartsLocal(m, R, S) {
  const vert = m.vert, P = m.P.bind(m), D = m.D.bind(m), fr = { o: m.o, x: m.x, y: m.y, z: m.z }, polyW = m.polyW; void vert; void P;
  m.polyW = function (pts, uvs, aos, n) { const T = (p) => [fr.o[0] + fr.x[0] * p[0] + fr.y[0] * p[1] + fr.z[0] * p[2], fr.o[1] + fr.x[1] * p[0] + fr.y[1] * p[1] + fr.z[1] * p[2], fr.o[2] + fr.x[2] * p[0] + fr.y[2] * p[1] + fr.z[2] * p[2]]; return polyW.call(m, pts.map(T), uvs, aos, n && D(...n)); };
  try { return roofParts(m, R, S, { overhang: 0.24, gutter: false }); } finally { delete m.polyW; }
}

function balcony(m, f, P) {
  const { S, r } = P, [w, d] = size(f), y = f.y ?? 3.2, lvl = f.level ?? 1, n = wallAt(P, f.x - Math.sin(f.rotY || 0) * d / 2, f.z - Math.cos(f.rotY || 0) * d / 2, lvl), c = mixc(S.beam, '#a87a4c', 0.25), mt = f.mat === 'iron' ? 'iron' : f.mat === 'glass' ? 'glass' : S.modern ? 'modern' : 'wood', over = f.kind === 'terrace'; void n;
  m.group = P.groups.add({ type: 'att', level: lvl, W: 0, y0: y - 0.6, y1: y + 1.2 }); frame(m, f, y);
  if (S.modern && mt !== 'wood') { m.mat(L.PLAIN, '#e7e4dd'); m.box(-w / 2, -0.2, -d / 2, w / 2, -0.03, d / 2, { skip: 'k' }); m.mat(L.PLANKS, '#a8835c'); m.box(-w / 2, -0.03, -d / 2, w / 2, 0, d / 2, { skip: 'kb' }); }
  else { m.mat(L.PLANKS, mixc(S.trim, '#b98452', 0.55)); m.box(-w / 2 - 0.03, -0.05, -d / 2, w / 2 + 0.03, 0, d / 2 + 0.03, { skip: 'k', grain: 'x' }); m.mat(L.WOOD, c, 0.05); m.box(-w / 2, -0.24, d / 2 - 0.1, w / 2, -0.05, d / 2, { bevel: 0.012 }); const k = Math.max(2, Math.round(w / 0.7)); if (!over) for (let i = 0; i <= k; i++) { const x = -w / 2 + 0.05 + (w - 0.1) * i / k; m.box(x - 0.045, -0.2, -d / 2, x + 0.045, -0.05, d / 2 - 0.1, { skip: 'kf' }); } if (!over && !(f.posts || []).length) for (const q of [-1, 1]) { const x = q * (w / 2 - 0.18); m.beam([x, -1.0, -d / 2 + 0.05], [x, -0.2, d / 2 - 0.22], 0.11, 0.1, [1, 0, 0]); m.box(x - 0.055, -1.15, -d / 2, x + 0.055, -0.2, -d / 2 + 0.09, { skip: 'k' }); } }
  m.pop();
  for (const q of f.rails || []) railing(m, [q[0], y, q[1]], [q[2], y, q[3]], 0.95, mt, c, S, { drop: 0.05 });
  if (f.flowers) { let best = null; for (const q of f.rails || []) { const l = Math.hypot(q[2] - q[0], q[3] - q[1]); if (!best || l > best.l) best = { q, l }; } if (best) { const q = best.q; m.push().move((q[0] + q[2]) / 2, 0, (q[1] + q[3]) / 2).rot('y', f.rotY || 0); flowerbox(m, 0, y + 0.86, best.l - 0.3, S, r, 0.04); m.pop(); } }
  m.group = (f.posts || []).length ? P.groups.add({ type: 'att', level: lvl, W: 0, y0: 0, y1: y, keep: 0.32 }) : 0; for (const [x, z] of f.posts || []) { m.push().move(x, 0, z).rot('y', f.rotY || 0); if (S.modern) { m.mat(L.PLAIN, '#4a4e53'); m.box(-0.05, -0.1, -0.05, 0.05, y - 0.05, 0.05); } else { m.mat(L.STONE, S.stone); m.push().move(0, 0.14, 0); m.block(0.28, 0.4, 0.28, 0.03); m.pop(); m.mat(L.WOOD, c, 0.05); m.box(-0.08, 0.3, -0.08, 0.08, y - 0.24, 0.08, { grain: 'y' }); for (const q of [-1, 1]) m.beam([0, y - 0.75, 0], [q * 0.42, y - 0.24, 0], 0.09, 0.08); } m.pop(); }
}

/** Garage or shed built against the house. */
function box(m, f, P, garage) {
  const { S, r } = P, h = f.h || 2.5, n = wallAt(P, f.x, f.z, 0); let rot = f.rotY; if (rot === undefined) rot = 0; const q = { ...f, rotY: rot }, [w, d] = size(q), lay = { stone: L.STONE, brick: L.BRICK, logs: L.WOOD, siding: L.SIDING, panel: L.PANEL }[S.wall] ?? L.PLASTER, col = S.wall === 'logs' ? S.log : S.color; m.group = n ? P.groups.add({ type: 'att', level: 0, W: n.W.g, y0: 0, y1: h + 1.4, keep: STUB + 0.05 }) : 0; frame(m, q); capLid(m, w - 0.04, d - 0.04, h - 0.3);
  const flat = f.roof === 'flat' || (S.modern && f.roof !== 'gable'), dc = f.doorColor || (S.modern ? '#8c9298' : P.b.style.doorColor || '#7a4a2a'), eave = garage && !flat ? h - 0.15 : h - 0.1, dw = garage ? Math.min(w - 0.6, 2.7) : 0.85, dh = garage ? Math.min(2.1, eave - 0.2) : 1.85, o = { x0: w / 2 - dw / 2, x1: w / 2 + dw / 2, y0: 0, y1: dh, rise: 0, kind: 'door' };
  const wall = (len, y1, holes, top) => { const W = { len, openings: holes, s0: 1, s1: 1, u0: 0 }; m.mat(garage ? lay : L.PLANKS, garage ? col : mixc(S.trim, '#b98452', 0.4)); skin(m, W, { y0: -0.2, y1, holes, top, aoLo: 0.7, aoHi: 0.85 }); if (garage && S.base !== 'none') plinth(m, W, -0.2, 0.45, S); };
  for (const [ox, oz, ry, len, hs] of [[-w / 2, d / 2, 0, w, [o]], [w / 2, d / 2, Math.PI / 2, d, []], [w / 2, -d / 2, Math.PI, w, []], [-w / 2, -d / 2, -Math.PI / 2, d, []]]) {
    m.push().move(ox, 0, oz).rot('y', ry); wall(len, eave, hs); if (hs.length) { m.mat(L.WOOD, S.trim, 0.04); m.box(o.x0 - 0.12, -0.05, 0, o.x0, dh, 0.07, { skip: 'k', bevel: 0.012 }); m.box(o.x1, -0.05, 0, o.x1 + 0.12, dh, 0.07, { skip: 'k', bevel: 0.012 }); m.box(o.x0 - 0.18, dh, 0, o.x1 + 0.18, dh + 0.18, 0.085, { skip: 'k', bevel: 0.014 }); m.mat(L.WOOD, S.modern ? '#6b7076' : P.b.style.doorColor || '#7a4a2a'); reveal(m, o, 0, -0.1, 0.6);
      if (garage) { const k = 5; for (let i = 0; i < k; i++) { m.mat(L.WOOD, dc, 0.04); m.box(o.x0, dh * i / k + 0.012, -0.1, o.x1, dh * (i + 1) / k - 0.004, -0.06, { bevel: 0.012, skip: 'k' }); } const nw = 4, ww = (o.x1 - o.x0 - 0.3) / nw; for (let i = 0; i < nw; i++) { const a = o.x0 + 0.15 + ww * i + 0.05, c = a + ww - 0.1, y0 = dh * 0.825, y1 = dh * 0.965; m.mat(L.PLAIN, shade(dc, 1.25)); m.box(a - 0.035, y0 - 0.035, -0.06, c + 0.035, y0, -0.03, { skip: 'k' }); m.box(a - 0.035, y1, -0.06, c + 0.035, y1 + 0.03, -0.03, { skip: 'k' }); m.box(a - 0.035, y0, -0.06, a, y1, -0.03, { skip: 'k' }); m.box(c, y0, -0.06, c + 0.035, y1, -0.03, { skip: 'k' }); pane(m, null, a, y0, c, y1, -0.045, ATTIC); } m.mat(L.PLAIN, '#3a3230'); m.box((o.x0 + o.x1) / 2 - 0.12, 0.55, -0.06, (o.x0 + o.x1) / 2 + 0.12, 0.59, -0.02); } else { m.mat(L.PLANKS, S.trim); m.quad([o.x0, 0, -0.06], [o.x1, 0, -0.06], [o.x1, dh, -0.06], [o.x0, dh, -0.06], undefined, 0.8, 1, true); m.mat(L.PLAIN, '#3a3230'); m.box(o.x1 - 0.16, 1, -0.06, o.x1 - 0.1, 1.12, -0.02, { skip: 'k' }); } } m.pop();
  }
  const R = new Roof(); if (flat) { m.mat(L.PLAIN, '#5b6066'); m.box(-w / 2 - 0.1, eave, -d / 2, w / 2 + 0.1, eave + 0.18, d / 2 + 0.12, { bevel: 0.014 }); } else { const v = R.add([-w / 2, -d / 2, w / 2, d / 2], { type: 'gable', ridge: 'z', pitch: Math.min(0.75, 1.5 / (w / 2)), eave, over: [0.2, 0.05, 0.2, 0.25], thick: 0.1 }), e = roofPartsLocal(m, R, S); P.tileJobs.push({ faces: e.faces, group: m.group, frame: [m.o, m.x, m.y, m.z] }); rectWalls(m, v, () => eave, R, garage ? lay : L.PLANKS, garage ? col : S.soffit, S, r, eave, [0, 2]); }
  m.pop();
}

/** Very light stand-in for distant houses: textured walls, window quads, roof planes. */
export function buildFar(m, P, eaveY) {
  const { b, S } = P, roofs = P.roofs || (P.roofs = planRoofs(P, eaveY)), wall = { timber: L.PLASTER, plaster: L.PLASTER, stone: L.STONE, brick: L.BRICK, logs: L.WOOD, siding: L.SIDING, panel: L.PANEL }[S.wall] ?? L.PLASTER, rust = !S.modern && S.wall !== 'logs';
  for (const W of P.facades) {
    enter(m, W); let top = null; if (W.level === b.levels.length - 1 && roofs.main.vols.length) { const q = (x) => [W.ox + W.dx * x - W.n[0] * 0.02, W.oz + W.dz * x - W.n[1] * 0.02], a = q(0), c = q(W.len); top = roofs.main.profile(a[0], a[1], c[0], c[1]); if (top.length > 1) { top[0][0] = 0; top[top.length - 1][0] = W.len; for (const p of top) p[1] = Math.max(p[1], W.y1); } else top = null; }
    m.mat(wall, S.wall === 'logs' ? S.log : S.color); skin(m, W, { y0: W.y0, y1: W.y1, top, aoLo: W.level ? 0.95 : 0.75, aoHi: 0.85, u0: W.u0 }); const e = [0, W.len], flat = (x0, y0, x1, y1, z) => m.quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]);
    if (W.level === 0 && S.base && S.base !== 'none') { m.mat(S.base === 'brick' ? L.BRICK : L.STONE, S.base === 'brick' ? S.brick : S.stone); flat(e[0], W.y0, e[1], 0.95, 0.03); }
    if (rust && S.wall !== 'siding') { m.mat(L.WOOD, S.beam); if (W.level) flat(0, W.y0 - 0.1, W.len, W.y0 + 0.1, 0.03); if (S.wall === 'timber') { flat(0, W.y1 - 0.19, W.len, W.y1, 0.03); for (const [a, c] of gaps(W, 0, W.len, W.y0 + 0.4, W.y1 - 0.4, 0.2)) { flat(a, W.level ? W.y0 : 0.95, a + 0.17, W.y1, 0.03); flat(c - 0.17, W.level ? W.y0 : 0.95, c, W.y1, 0.03); } } }
    for (const o of W.openings) { if (o.attic) continue; m.mat(L.WOOD, S.trim); flat(o.x0 - 0.12, o.y0 - 0.08, o.x1 + 0.12, o.y1 + 0.14, 0.04); if (o.kind === 'window') pane(m, null, o.x0 + 0.03, o.y0 + 0.03, o.x1 - 0.03, o.y1 - 0.03, 0.05, P.rooms.get(o.room)?.i ?? ATTIC); else { m.mat(L.WOOD, P.doors.get(o.door)?.color || S.trim); flat(o.x0, o.y0, o.x1, o.y1, 0.05); } if (S.shutters && o.kind === 'window') { m.mat(L.WAINSCOT, S.shutter); flat(o.x0 - 0.55, o.y0, o.x0 - 0.1, o.y1, 0.045); flat(o.x1 + 0.1, o.y0, o.x1 + 0.55, o.y1, 0.045); } }
    m.pop();
  }
  for (const R of [roofs.main, roofs.low]) { if (!R.vols.length) continue; const fs = R.faces(); deck(m, fs, ROOF_LAYER[S.roofMat] ?? L.RTILE, S.roofColor, S.soffit); m.mat(L.WOOD, S.beam); for (const e of R.edges(fs).eave) edgeBoard(m, e.a, e.b, e.out, -0.01, 0.03, -0.1, e.v.thick * Math.hypot(1, e.f.pl[0], e.f.pl[1])); }
  if (roofs.flat) flatRoof(m, P, roofs, eaveY);
  for (const f of b.features || []) { m.group = 0; if (f.kind === 'chimney') { const w = f.w || 0.75, d = f.d || 0.6, wl = f.mode === 'wall', h = roofs.main.height(f.x, f.z); m.mat(L.STONE, S.stone); m.box(f.x - w / 2, wl ? -0.2 : (h > 0 ? h - 0.6 : 6), f.z - d / 2, f.x + w / 2, Math.max(h > 0 ? h + 1.3 : 7.6, wl ? 8.6 : 0), f.z + d / 2, { skip: 'b' }); } else if (f.kind === 'porch' || f.kind === 'veranda') { m.mat(L.STONE, S.stone); m.box(f.x - f.w / 2, -0.1, f.z - f.d / 2, f.x + f.w / 2, 0.2, f.z + f.d / 2, { skip: 'b' }); if (f.roof && f.roof !== 'none') { m.mat(ROOF_LAYER[S.roofMat] ?? L.RTILE, S.roofColor); const y = f.roofY || 2.95; m.box(f.x - f.w / 2 - 0.2, y, f.z - f.d / 2 - 0.2, f.x + f.w / 2 + 0.2, y + 0.25, f.z + f.d / 2 + 0.2); m.mat(L.WOOD, S.beam); for (const [x, z] of f.posts || []) m.box(x - 0.08, 0.2, z - 0.08, x + 0.08, y, z + 0.08, { skip: 'tb' }); } } else if (f.kind === 'balcony' || f.kind === 'terrace') { m.mat(L.WOOD, S.beam); m.box(f.x - f.w / 2, (f.y || 3.2) - 0.2, f.z - f.d / 2, f.x + f.w / 2, f.y || 3.2, f.z + f.d / 2); for (const q of f.rails || []) m.beam([q[0], (f.y || 3.2) + 0.5, q[1]], [q[2], (f.y || 3.2) + 0.5, q[3]], 0.7, 0.05, Math.abs(q[2] - q[0]) > Math.abs(q[3] - q[1]) ? [0, 0, 1] : [1, 0, 0], { bevel: 0 }); } else if (f.kind === 'garagebox' || f.kind === 'annex') { m.mat(wall, S.color); m.box(f.x - f.w / 2, -0.1, f.z - f.d / 2, f.x + f.w / 2, f.h || 2.5, f.z + f.d / 2, { skip: 'b' }); } }
  farExtras(m, P, roofs, eaveY, wall); wingGables(m, P, roofs, eaveY, wall); void lantern; void foliage; void F; void planeAxes;
}
/** Dormers, towers, bays and awnings of the far mesh: without them the roof has holes and the silhouette changes when somebody comes near. */
function farExtras(m, P, roofs, eaveY, lay) {
  const { b, S } = P, M = roofs.main, col = S.wall === 'logs' ? S.log : S.color, plain = S.wall === 'timber' || S.wall === 'plaster' || S.wall === 'logs' ? L.PLASTER : lay; m.group = 0;
  const walls = (p, y0, y1) => { let cx = 0, cz = 0; for (const q of p) { cx += q[0] / p.length; cz += q[1] / p.length; } for (let i = 0; i < p.length; i++) { let a = p[i], c = p[(i + 1) % p.length]; if ((c[0] - a[0]) * ((a[1] + c[1]) / 2 - cz) - (c[1] - a[1]) * ((a[0] + c[0]) / 2 - cx) < 0) [a, c] = [c, a]; m.quad([a[0], y0, a[1]], [c[0], y0, c[1]], [c[0], y1, c[1]], [a[0], y1, a[1]]); } };
  for (const f of b.features || []) {
    if (f._v && f._n) { // dormer: cheeks, gable, window
      const v = f._v, n = f._n, [x0, z0, x1, z1] = v.rect, w = n[1] ? x1 - x0 : z1 - z0, y0 = f._base - 0.5; m.mat(plain, col); walls(v.wall, y0, v.eave); m.push(); m.move(n[1] ? f.x : f._c, 0, n[1] ? f._c : f.z).rot('y', Math.atan2(n[0], n[1])); const h = M.hOf(v, n[1] ? f.x : f._c - n[0] * 0.02, n[1] ? f._c - n[1] * 0.02 : f.z); m.quad([-w / 2, v.eave, 0], [w / 2, v.eave, 0], [0, h, 0], [0, h, 0]); m.mat(L.WOOD, S.trim); const q = Math.min(w - 0.5, 1) / 2; m.quad([-q - 0.1, f._base + 0.2, 0.02], [q + 0.1, f._base + 0.2, 0.02], [q + 0.1, v.eave + 0.05, 0.02], [-q - 0.1, v.eave + 0.05, 0.02]); pane(m, null, -q, f._base + 0.3, q, v.eave - 0.05, 0.04, ATTIC); m.pop();
    } else if (f.kind === 'tower' && f.base === 'ground' && f._e) { m.mat(plain === L.PLASTER ? L.PLASTER : lay, col); const o = 0.01, r = [f.x - f.w / 2 - o, f.z - f.d / 2 - o, f.x + f.w / 2 + o, f.z + f.d / 2 + o]; walls([[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]], eaveY - 0.1, f._e); m.mat(L.WOOD, S.beam); m.box(r[0] - 0.05, eaveY - 0.1, r[1] - 0.05, r[2] + 0.05, eaveY + 0.1, r[3] + 0.05, { skip: 'b' }); }
    else if (f.kind === 'belltower' || (f.kind === 'tower' && f.base === 'roof')) {
      const h0 = M.vols.length ? Math.max(6, M.height(f.x, f.z)) : 6.1, w = f.w || 2, d = f.d || 2, y1 = h0 + (f.h || 3), bell = f.kind === 'belltower', yo = bell ? y1 - 1.25 : y1, e = 0.28; m.push().move(f.x, 0, f.z); m.mat({ stone: L.STONE, brick: L.BRICK, siding: L.SIDING }[S.wall] ?? L.PLASTER, S.color); m.box(-w / 2, h0 - 1.8, -d / 2, w / 2, yo, d / 2, { skip: 'b' });
      if (bell) { m.mat(L.STONE, S.stoneLight); m.box(-w / 2 - 0.1, yo - 0.08, -d / 2 - 0.1, w / 2 + 0.1, yo + 0.08, d / 2 + 0.1); m.mat(L.WOOD, S.beam); for (const x of [-1, 1]) for (const z of [-1, 1]) m.box(x * (w / 2 - 0.1) - 0.1, yo, z * (d / 2 - 0.1) - 0.1, x * (w / 2 - 0.1) + 0.1, y1, z * (d / 2 - 0.1) + 0.1, { skip: 'tb' }); m.mat(L.PLAIN, '#d8a441'); m.tube([0, yo + 0.3, 0], [0, yo + 0.95, 0], 0.34, 0.1, 6); if (f.clock !== false) for (let i = 0; i < 4; i++) { m.push().rot('y', i * Math.PI / 2).move(0, yo - 0.72, (i % 2 ? w : d) / 2); for (const [c, r, z] of [[S.beam, 0.56, 0.03], ['#fbf4e2', 0.47, 0.05]]) { m.mat(L.PLAIN, c); const p = []; for (let k = 0; k < 10; k++) p.push([Math.cos(k * 0.6283) * r, Math.sin(k * 0.6283) * r]); m.polyW(p.map((q) => m.P(q[0], q[1], z)), p); } m.mat(L.PLAIN, '#33291f'); m.push().rot('z', -0.9); m.quad([-0.03, 0, 0.06], [0.03, 0, 0.06], [0.03, 0.26, 0.06], [-0.03, 0.26, 0.06]); m.pop(); m.push().rot('z', 0.6); m.quad([-0.025, 0, 0.06], [0.025, 0, 0.06], [0.025, 0.38, 0.06], [-0.025, 0.38, 0.06]); m.pop(); m.pop(); } }
      const X = w / 2 + e, Z = d / 2 + e, yt = y1 + Math.min(w, d) / 2 * 1.35, ye = y1 - e * 1.35, A = [[-X, Z], [X, Z], [X, -Z], [-X, -Z]]; m.mat(ROOF_LAYER[S.roofMat] ?? L.RTILE, S.roofColor); for (let i = 0; i < 4; i++) { const p = A[i], q = A[(i + 1) % 4], u = Math.hypot(q[0] - p[0], q[1] - p[1]); m.polyW([m.P(p[0], ye, p[1]), m.P(q[0], ye, q[1]), m.P(0, yt, 0)], [[0, 0], [u, 0], [u / 2, u * 0.85]]); } m.mat(L.WOOD, S.soffit); m.quad([-X, ye, -Z], [X, ye, -Z], [X, ye, Z], [-X, ye, Z]); m.pop();
    } else if (f.kind === 'bay') { const [w, d] = size(f), y0 = f.y0 ?? 0.5, y1 = y0 + (f.h || 2.1); m.push(); frame(m, f); m.mat(L.STONE, S.stone); m.box(-w / 2, -0.2, -d / 2, w / 2, y0 + 0.5, d / 2, { skip: 'bk' }); m.mat(L.WOOD, S.trim); m.box(-w / 2, y0 + 0.5, -d / 2, w / 2, y1, d / 2, { skip: 'tbk' }); for (const s of [-1, 1]) pane(m, null, s * w * 0.24 - w * 0.2, y0 + 0.6, s * w * 0.24 + w * 0.2, y1 - 0.2, d / 2 + 0.02, ATTIC); m.mat(ROOF_LAYER[S.roofMat] ?? L.RTILE, S.roofColor); m.quad([-w / 2 - 0.15, y1, d / 2 + 0.15], [w / 2 + 0.15, y1, d / 2 + 0.15], [w / 2 - 0.3, y1 + 0.6, -d / 2], [-w / 2 + 0.3, y1 + 0.6, -d / 2]); for (const s of [-1, 1]) { const p = [[s * (w / 2 + 0.15), y1, d / 2 + 0.15], [s * (w / 2 + 0.15), y1, -d / 2], [s * (w / 2 - 0.3), y1 + 0.6, -d / 2]]; if (s < 0) p.reverse(); m.polyW(p.map((q) => m.P(...q)), p.map((q) => [q[2], q[1]])); } m.pop(); }
    else if (f.kind === 'canopy') { const a = b.style.awning || { color: '#c8463a', color2: '#fff6e8' }, rot = f.rotY ?? { front: 0, back: Math.PI, left: -Math.PI / 2, right: Math.PI / 2 }[f.side] ?? 0, [w, d] = size({ ...f, rotY: rot }), y = f.y ?? 2.6, n = Math.max(3, Math.round(w / 0.45)); m.push(); frame(m, { ...f, rotY: rot }); for (let i = 0; i < n; i++) { const x0 = -w / 2 + w * i / n, x1 = x0 + w / n; m.mat(L.CARPET, i % 2 ? a.color2 || '#fff6e8' : a.color); m.quad([x0, y - 0.1, d / 2], [x1, y - 0.1, d / 2], [x1, y + 0.4, -d / 2], [x0, y + 0.4, -d / 2]); m.quad([x0, y - 0.3, d / 2], [x1, y - 0.3, d / 2], [x1, y - 0.1, d / 2], [x0, y - 0.1, d / 2]); } m.pop(); }
  }
}

function jetty(m, P) { // projecting storey: soffit, bressummer, joist ends, brackets
  const { S, b } = P, j = b.style.jetty, up = P.facades.find((W) => W.level === 1 && W.side === 'front'), dn = P.facades.find((W) => W.level === 0 && W.side === 'front'); if (!up || !dn) return; enter(m, up); m.group = P.gSlab[1]; m.ao = 1;
  m.mat(L.PLANKS, S.soffit); m.quad([0, 2.98, -j], [up.len, 2.98, -j], [up.len, 2.98, 0], [0, 2.98, 0], undefined, 0.6, 0.6); m.mat(L.WOOD, S.beam, 0.05); m.box(-0.05, 2.96, -0.12, up.len + 0.05, 3.22, 0.07, { bevel: 0.018 }); for (const x of [0, up.len]) m.box(x - (x ? 0.1 : 0.05), 2.96, -j - 0.05, x + (x ? 0.05 : 0.1), 3.22, -0.1, { skip: 'f' });
  const n = Math.round(up.len / 0.62), shift = (up.ox - dn.ox) * dn.dx + (up.oz - dn.oz) * dn.dz; for (let i = 0; i <= n; i++) { const x = 0.12 + (up.len - 0.24) * i / n; m.mat(L.WOOD, S.beam, 0.1); m.box(x - 0.06, 2.8, -j - 0.02, x + 0.06, 2.97, 0.02, { skip: 'tk', bevel: 0.01 }); const xd = x + shift; if (i % 2 === 0 && !dn.openings.some((o) => xd > o.x0 - 0.3 && xd < o.x1 + 0.3 && o.y1 > 2.0) ) m.beam([x, 2.15, -j + 0.06], [x, 2.84, -0.08], 0.11, 0.11, [1, 0, 0]); }
  m.pop();
}
function towerWalls(m, g, f, P, eaveY) { // raised drum above the eaves with small windows and a timber crown
  const { S, r } = P, e = f._e, x0 = f.x - f.w / 2, z0 = f.z - f.d / 2, x1 = f.x + f.w / 2, z1 = f.z + f.d / 2, lay = { stone: L.STONE, brick: L.BRICK, siding: L.SIDING, logs: L.WOOD, panel: L.PANEL }[S.wall] ?? L.PLASTER; m.group = P.gRoof; void g;
  for (const [ox, oz, ry, len] of [[x0, z1, 0, f.w], [x1, z1, Math.PI / 2, f.d], [x1, z0, Math.PI, f.w], [x0, z0, -Math.PI / 2, f.d]]) {
    m.push().move(ox, 0, oz).rot('y', ry); const o = { x0: len / 2 - 0.32, x1: len / 2 + 0.32, y0: eaveY + 0.35, y1: e - 0.28, rise: 0.18 }, ok = o.y1 - o.y0 > 0.4, W = { len, openings: ok ? [o] : [], s0: 1, s1: 1 }; m.mat(lay, S.wall === 'logs' ? S.log : S.color); skin(m, W, { y0: eaveY - 0.02, y1: e + 0.02, holes: W.openings, aoHi: 0.75 }); if (ok) { reveal(m, o, 0, -0.14, 0.7); spandrel(m, o); windowUnit(m, null, o, S, ATTIC, { style: 'cross', casing: 0.08 }); }
    m.mat(L.WOOD, S.beam, 0.05); m.box(-0.07, eaveY - 0.1, 0, len, eaveY + 0.1, 0.07, { bevel: 0.016, skip: 'k' }); m.box(-0.07, e - 0.18, 0, len, e, 0.07, { bevel: 0.016, skip: 'k' }); if (S.wall === 'timber') { m.box(-0.055, eaveY + 0.1, 0, 0.15, e - 0.18, 0.055, { bevel: 0.014, skip: 'k' }); m.box(len - 0.15, eaveY + 0.1, 0, len, e - 0.18, 0.055, { bevel: 0.014, skip: 'k' }); } else if (!S.modern) quoins(m, W, eaveY + 0.1, e - 0.18, S, r); m.pop();
  }
  const v = f._v, h = P.roofs.main.hOf(v, f.x, f.z); m.push().move(f.x, h + 0.1, f.z); m.mat(L.PLAIN, '#d9a441'); m.lathe(0, 0, [[0.05, -0.1], [0.025, 0.12], [0.02, 0.3], [0.075, 0.38], [0.075, 0.44], [0.02, 0.5], [0.002, 0.85]], 7); m.pop();
}
/** Greenhouse / studio roof of glass on timber ribs. */
function glassRoof(m, g, o, P) {
  const { S } = P, q = o.q, side = o.side < 0 ? 1 : o.side, w = side % 2 ? q[2] - q[0] : q[3] - q[1], d = side % 2 ? q[3] - q[1] : q[2] - q[0], k = Math.min(0.42, 0.95 / d), y0 = o.y ?? 3.2, ang = Math.atan(k), len = d / Math.cos(ang) + 0.2, room = P.rooms.get(o.room)?.i ?? ATTIC, c = S.modern ? '#4a4e53' : S.trim; m.group = P.gSlab[1] || 0; m.push(); // frame: x along the wall, z outwards from the house wall
  m.o = side === 1 ? [q[0], 0, q[1]] : side === 3 ? [q[2], 0, q[3]] : side === 0 ? [q[0], 0, q[3]] : [q[2], 0, q[1]]; m.rot('y', side === 1 ? 0 : side === 3 ? Math.PI : side === 0 ? Math.PI / 2 : -Math.PI / 2);
  m.push().move(0, y0 + d * k, 0).rot('x', ang); m.push().rot('x', -Math.PI / 2); const n = Math.max(2, Math.round(w / 0.75)); // local plane: x right, y = up-slope inwards → use negative
  for (let i = 0; i < n; i++) pane(m, g, w * i / n + 0.02, -len, w * (i + 1) / n - 0.02, 0, 0.03, room, [0, -len, w, 0]); m.pop(); m.mat(S.modern ? L.PLAIN : L.WOOD, c, 0.04);
  for (let i = 0; i <= n; i++) { const x = Math.min(w - 0.04, Math.max(0.04, w * i / n)); m.box(x - 0.035, -0.04, 0, x + 0.035, 0.07, len, { grain: 'z' }); } for (const t of [0.02, 0.5, 1]) { const z = (len - 0.07) * t; m.box(0, -0.03, z, w, 0.055, z + 0.07); } m.pop();
  m.mat(S.modern ? L.PLAIN : L.WOOD, c); m.box(0, y0 - 0.02, d - 0.16, w, y0 + 0.07, d + 0.03); for (const s of [0, 1]) { const x = s ? w : 0, P3 = [[x, y0, 0], [x, y0, d], [x, y0 + d * k, 0]]; m.mat(L.PLANKS, S.soffit); s ? m.quad([x, y0, d], [x, y0, 0], [x, y0 + d * k, 0], [x, y0, d]) : m.quad(P3[0], P3[1], P3[2], P3[0]); } m.pop();
}

const SMALL = {
  towerRoof(m, f, P) { // round turret on the roof ridge, optionally a lighthouse
    const { S } = P, M = P.roofs.main, h0 = M.vols.length ? Math.max(6, M.height(f.x, f.z)) : 6.1, R = Math.min(f.w, f.d) / 2, y0 = h0 - 1.6, y1 = h0 + f.h, light = f.role === 'lighthouse', n = 12, yl = light ? y1 - 0.95 : y1; m.group = P.gRoof; m.push().move(f.x, 0, f.z);
    m.mat({ stone: L.STONE, brick: L.BRICK }[S.wall] ?? L.PLASTER, light ? '#f6efe0' : S.color); m.tube([0, y0, 0], [0, yl, 0], R, R * (light ? 0.86 : 1), n); if (light) { m.mat(L.PLASTER, '#c8463a'); m.tube([0, h0 + 0.35, 0], [0, h0 + 0.85, 0], R * 0.985, R * 0.955, n); m.mat(L.WOOD, S.beam); m.lathe(0, 0, [[R * 0.86, yl - 0.06], [R * 1.12, yl], [R * 1.12, yl + 0.07], [R * 0.6, yl + 0.071]], n); m.mat(L.PLAIN, '#3a3532'); for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2, c = Math.cos(a) * R * 1.07, q = Math.sin(a) * R * 1.07; m.tube([c, yl + 0.06, q], [c, yl + 0.36, q], 0.012, 0.012, 3); } for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2, b2 = (i + 1) / n * Math.PI * 2; m.tube([Math.cos(a) * R * 1.07, yl + 0.36, Math.sin(a) * R * 1.07], [Math.cos(b2) * R * 1.07, yl + 0.36, Math.sin(b2) * R * 1.07], 0.014, 0.014, 3); } m.flags = F.LAMP; m.mat(L.PLAIN, '#ffd27a'); m.tube([0, yl + 0.07, 0], [0, y1, 0], R * 0.55, R * 0.55, 8); m.flags = 0; m.mat(L.PLAIN, '#3a3532'); for (let i = 0; i < 8; i++) { const a = (i + 0.5) / 8 * Math.PI * 2; m.tube([Math.cos(a) * R * 0.6, yl + 0.07, Math.sin(a) * R * 0.6], [Math.cos(a) * R * 0.6, y1, Math.sin(a) * R * 0.6], 0.025, 0.025, 4); } }
    else for (let i = 0; i < 4; i++) { m.push().rot('y', i * Math.PI / 2 + 0.4); const W = { x0: -0.24, x1: 0.24, y0: h0 + 0.5, y1: h0 + 1.3, rise: 0 }; m.move(0, 0, R - 0.0); windowUnit(m, null, W, S, ATTIC, { z0: 0.0, casing: 0.07 }); m.mat(L.PLAIN, S.trim); m.box(-0.24, h0 + 0.5, -0.15, 0.24, h0 + 1.3, -0.14, { skip: 'k' }); m.pop(); }
    const rr = light ? R * 0.95 : R + 0.25, H = rr * 1.5, k = 5; m.mat(L.WOOD, S.beam); m.ring(0, y1 - 0.02, 0, 0, rr, n); for (let i = 0; i < k; i++) { const t0 = i / k, t1 = (i + 1) / k; m.mat(ROOF_LAYER[S.roofMat] === L.RTILE ? L.PLASTER : L.WOOD, S.roofColor, 0.08); m.tube([0, y1 + H * t0 - 0.02, 0], [0, y1 + H * t1 + 0.03, 0], rr * (1 - t0) + 0.045, rr * (1 - t1) + 0.01, n, { lo: 0.7 }); } m.mat(L.PLAIN, '#d9a441'); m.lathe(0, 0, [[0.03, y1 + H - 0.1], [0.02, y1 + H + 0.15], [0.06, y1 + H + 0.22], [0.02, y1 + H + 0.3], [0.002, y1 + H + 0.6]], 6); m.pop();
  },
};
FEATURES.tower = (m, f, P) => { if (f.base === 'roof') SMALL.towerRoof(m, f, P); };
FEATURES.belltower = (m, f, P) => {
  const { S, r } = P, M = P.roofs.main, h0 = M.vols.length ? Math.max(6, M.height(f.x, f.z)) : 6.1, w = f.w || 2, d = f.d || 2, y0 = h0 - 1.8, y1 = h0 + (f.h || 3), yo = y1 - 1.25; m.group = P.gRoof; m.push().move(f.x, 0, f.z);
  m.mat({ stone: L.STONE, brick: L.BRICK, siding: L.SIDING }[S.wall] ?? L.PLASTER, S.color); m.box(-w / 2, y0, -d / 2, w / 2, yo, d / 2, { skip: 'b' }); m.mat(L.STONE, S.stoneLight); m.push().move(0, yo, 0); m.block(w + 0.2, 0.16, d + 0.2, 0.03); m.pop();
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) { m.mat(L.WOOD, S.beam, 0.05); m.box(sx * (w / 2 - 0.1) - 0.1, yo + 0.08, sz * (d / 2 - 0.1) - 0.1, sx * (w / 2 - 0.1) + 0.1, y1, sz * (d / 2 - 0.1) + 0.1, { grain: 'y' }); m.beam([sx * (w / 2 - 0.12), y1 - 0.5, sz * (d / 2 - 0.1)], [sx * (w / 2 - 0.55), y1 - 0.08, sz * (d / 2 - 0.1)], 0.1, 0.09); }
  m.mat(L.PLAIN, '#d8a441'); m.lathe(0, 0, [[0.34, yo + 0.35], [0.3, yo + 0.42], [0.22, yo + 0.65], [0.17, yo + 0.85], [0.06, yo + 0.93], [0.03, y1]], 10); m.mat(L.WOOD, S.beam); m.box(-w / 2, y1 - 0.12, -0.06, w / 2, y1, 0.06);
  if (f.clock !== false) for (let i = 0; i < 4; i++) { m.push().rot('y', i * Math.PI / 2).move(0, yo - 0.72, (i % 2 ? w : d) / 2); m.mat(L.WOOD, S.beam); disc(m, 0.56, 0.05); m.mat(L.PLAIN, '#fbf4e2'); disc(m, 0.47, 0.065); m.mat(L.PLAIN, '#33291f'); for (let k = 0; k < 12; k++) { const a = k * Math.PI / 6; m.push().rot('z', a); m.box(-0.012, 0.36, 0.065, 0.012, 0.43, 0.072, { skip: 'k' }); m.pop(); } m.push().rot('z', -0.9); m.box(-0.018, -0.05, 0.07, 0.018, 0.25, 0.08, { skip: 'k' }); m.pop(); m.push().rot('z', 0.6); m.box(-0.012, -0.06, 0.072, 0.012, 0.37, 0.086, { skip: 'k' }); m.pop(); m.pop(); }
  const R = new Roof(), v = R.add([-w / 2, -d / 2, w / 2, d / 2], { type: 'hip', ridge: 'x', pitch: 1.35, eave: y1, over: [0.28, 0.28, 0.28, 0.28], thick: 0.1 }), q = roofPartsLocal(m, R, S); P.tileJobs.push({ faces: q.faces, group: m.group, frame: [m.o, m.x, m.y, m.z] }); const h = R.hOf(v, 0, 0); m.mat(L.PLAIN, '#d9a441'); m.lathe(0, 0, [[0.05, h], [0.02, h + 0.3], [0.08, h + 0.4], [0.02, h + 0.5], [0.002, h + 1]], 7); m.pop(); void r;
};
function disc(m, R, z) { const n = 20, p = []; for (let i = 0; i < n; i++) p.push([Math.cos(i / n * Math.PI * 2) * R, Math.sin(i / n * Math.PI * 2) * R]); m.prism(p, 0, z, { noBack: true }); }
FEATURES.canopy = (m, f, P) => { // striped awning over a shop window
  const { S } = P, A = P.b.style.awning || { color: '#c8463a', color2: '#fff6e8' }, rot = f.rotY ?? { front: 0, back: Math.PI, left: -Math.PI / 2, right: Math.PI / 2 }[f.side] ?? 0, [w, d] = size({ ...f, rotY: rot }), n = wallAt(P, f.x - Math.sin(rot) * d / 2, f.z - Math.cos(rot) * d / 2, 0); void S; if (!n) return; enter(m, n.W); canvas(m, P, n.W, n.t - w / 2, n.t + w / 2, (f.y ?? 2.6), d, A); m.pop();
};
FEATURES.signboard = (m, f, P) => { P.signs?.board(m, f, P, wallAt(P, f.x, f.z, f.y > 3.4 && P.b.levels.length > 1 ? 1 : 0)); };
FEATURES.flag = (m, f, P) => { const n = wallAt(P, f.x, f.z, f.y > 3.2 && P.b.levels.length > 1 ? 1 : 0); m.group = n ? n.W.g : 0; m.push().move(f.x, n && !n.W.top ? Math.min(f.y, n.W.y1 - 1.25) : f.y, f.z).rot('y', f.rotY || 0); m.mat(L.PLAIN, '#d8c9a6'); m.tube([0, 0, 0], [0, 0.9, 0.95], 0.022, 0.018, 5, { caps: true }); m.mat(L.PLAIN, '#d9a441'); octaBall(m, 0, 0.93, 0.98, 0.05); m.mat(L.CARPET, f.color || '#c8463a'); const N = 7, at = (t, k) => [Math.sin(t * 5) * 0.07 * t, 0.86 - k * 0.55 - t * 0.0 - 0.0, 0.9 - t * 0.0]; void at; for (let i = 0; i < N; i++) { const p = (q, k) => { const s = q / N; return [Math.sin(s * 6) * 0.05 + 0.0, 0.84 - s * 0.9 - k * 0.0, 0.88 - s * 0.0 - k * 0.6]; }, a = p(i, 1), b = p(i, 0), c = p(i + 1, 0), e = p(i + 1, 1); m.quad(a, b, c, e); m.quad(b, a, e, c); } m.pop(); };
function octaBall(m, x, y, z, r) { m.lathe(x, z, [[0.001, y - r], [r * 0.8, y - r * 0.5], [r, y], [r * 0.8, y + r * 0.5], [0.001, y + r]], 6); }
function capLid(m, w, d, y) { const f = m.flags; m.flags = F.CAP; m.mat(L.PLAIN, '#6e5542'); m.quad([-w / 2, y, d / 2], [w / 2, y, d / 2], [w / 2, y, -d / 2], [-w / 2, y, -d / 2]); m.flags = f; }

export const FRAME = 127; // cut group of the timber skeleton
/** Skeleton shown while a house is being built or pulled down: posts, plates, joists, rafters and battens. */
export function buildFrame(m, P) {
  const { b } = P, c = '#c79a62', G0 = m.group; m.ao = 1;
  for (const W of P.facades) {
    enter(m, W); m.group = FRAME; const y0 = W.level ? W.y0 : 0.05, y1 = W.y1, z = -W.th + 0.03, d = 0.12, n = Math.max(1, Math.round(W.len / 0.95)); m.mat(L.WOOD, c, 0.1); m.box(0, y0, z, W.len, y0 + 0.12, z + d); m.box(0, y1 - 0.14, z, W.len, y1, z + d);
    for (let i = 0; i <= n; i++) { const x = Math.min(W.len - 0.07, Math.max(0.07, W.len * i / n)); if (W.openings.some((o) => !o.attic && x > o.x0 - 0.06 && x < o.x1 + 0.06)) continue; m.mat(L.WOOD, c, 0.12); m.box(x - 0.06, y0 + 0.12, z, x + 0.06, y1 - 0.14, z + d, { skip: 'tb', grain: 'y' }); }
    for (const o of W.openings) { if (o.attic) continue; m.mat(L.WOOD, c, 0.12); for (const x of [o.x0 - 0.1, o.x1]) m.box(x, y0 + 0.12, z, x + 0.1, y1 - 0.14, z + d, { skip: 'tb', grain: 'y' }); m.box(o.x0, o.y1, z, o.x1, o.y1 + 0.1, z + d, { skip: 'lr' }); if (o.kind === 'window') m.box(o.x0, o.y0 - 0.1, z, o.x1, o.y0, z + d, { skip: 'lr' }); }
    if (W.len > 2.5) for (const s of [0, 1]) { const x = s ? W.len - 0.12 : 0.12, k = s ? -1 : 1; if (!W.openings.some((o) => !o.attic && Math.min(x, x + k * 1.1) < o.x1 && Math.max(x, x + k * 1.1) > o.x0)) m.beam([x, y0 + 1.7, z + d / 2], [x + k * 1.1, y0 + 0.12, z + d / 2], 0.1, 0.08); } m.pop();
  }
  m.push(); m.group = FRAME; const roof = P.roofs.main;
  for (const f of roof.faces()) {
    const [a, k, h] = f.pl, g = Math.hypot(a, k); if (g < 0.05) continue; const U = [a / g, k / g], T = [-U[1], U[0]], at = (u, t) => { const x = U[0] * u + T[0] * t, z = U[1] * u + T[1] * t; return [x, a * x + k * z + h - 0.02, z]; }, pu = f.poly.map((p) => p[0] * U[0] + p[1] * U[1]), pt = f.poly.map((p) => p[0] * T[0] + p[1] * T[1]);
    const cutAt = (A, B, v) => { const r = []; for (let i = 0; i < A.length; i++) { const j = (i + 1) % A.length; if ((A[i] > v) !== (A[j] > v)) r.push(B[i] + (B[j] - B[i]) * (v - A[i]) / (A[j] - A[i])); } return r.length < 2 ? null : [Math.min(...r), Math.max(...r)]; }, t0 = Math.min(...pt), t1 = Math.max(...pt), u0 = Math.min(...pu), u1 = Math.max(...pu), side = [T[0], 0, T[1]];
    const n = Math.max(1, Math.round((t1 - t0) / 0.75)); for (let i = 0; i <= n; i++) { const t = t0 + 0.05 + (t1 - t0 - 0.1) * i / n, r = cutAt(pt, pu, t); if (!r || r[1] - r[0] < 0.3) continue; m.mat(L.WOOD, c, 0.12); m.beam(at(r[0], t), at(r[1], t), 0.09, 0.13, side, { bevel: 0 }); }
    const q = Math.max(1, Math.round((u1 - u0) * Math.hypot(1, g) / 0.55)); for (let i = 1; i < q; i++) { const u = u0 + (u1 - u0) * i / q, r = cutAt(pu, pt, u); if (!r || r[1] - r[0] < 0.4) continue; m.mat(L.WOOD, c, 0.12); const A = at(u, r[0]), B = at(u, r[1]); A[1] += 0.08; B[1] += 0.08; m.beam(A, B, 0.07, 0.035, [0, 1, 0], { bevel: 0 }); }
  }
  const lv = b.levels[1]; if (lv) for (let z = -b.d / 2 + 0.3; z < b.d / 2 - 0.2; z += 0.6) { const xs = []; for (let x = -b.w / 2 + 0.15; x <= b.w / 2 - 0.1; x += 0.1) if (inPoly(b.levels[0].outline, x, z)) xs.push(x); if (xs.length > 5) { m.mat(L.WOOD, c, 0.12); m.box(xs[0], lv.y - 0.24, z - 0.04, xs[xs.length - 1], lv.y - 0.06, z + 0.04, { skip: 'lr' }); } }
  m.pop(); m.group = G0;
}
