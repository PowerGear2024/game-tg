/** Exterior wall skins and everything fixed to them. All functions work in a wall frame: x along the wall, y up, z outwards, z = 0 on the outer face. */
import { L } from './textures.js';
import { F } from './mesher.js';

export const ATTIC = 27;          // pseudo room: panes that never become real glass
export const shade = (hex, k) => { // multiply (k<1) or lighten (k>1) a css colour
  const n = parseInt(hex.slice(1), 16), f = (v) => Math.round(k <= 1 ? v * k : v + (255 - v) * (k - 1)); return '#' + ((f(n >> 16 & 255) << 16) | (f(n >> 8 & 255) << 8) | f(n & 255)).toString(16).padStart(6, '0');
};
export const mixc = (a, b, t) => { const p = parseInt(a.slice(1), 16), q = parseInt(b.slice(1), 16), f = (s) => Math.round((p >> s & 255) * (1 - t) + (q >> s & 255) * t); return '#' + ((f(16) << 16) | (f(8) << 8) | f(0)).toString(16).padStart(6, '0'); };

/** Extent of a strip that protrudes p from the wall so that strips of neighbouring walls meet exactly at the corners. */
export const span = (W, p) => [W.s0 > 0 ? -p : W.s0 < 0 ? p : 0, W.len];
/** Free x-intervals of [a,b] outside the openings that touch the height band y0..y1. */
export function gaps(W, a, b, y0, y1, pad = 0) {
  let list = [[a, b]];
  for (const o of W.openings) { if (o.y1 + pad <= y0 || o.y0 - pad >= y1) continue; const n = []; for (const [p, q] of list) { if (o.x1 + pad <= p || o.x0 - pad >= q) { n.push([p, q]); continue; } if (o.x0 - pad > p + 0.01) n.push([p, o.x0 - pad]); if (o.x1 + pad < q - 0.01) n.push([o.x1 + pad, q]); } list = n; }
  return list;
}

/** Flat skin with rectangular holes, as a crack-free grid; an optional top profile [[x,y]..] adds the gable. side=-1 draws the inner face. */
export function skin(m, W, o) {
  const { x0 = 0, x1 = W.len, y0, y1, z = 0, holes = [], top, side = 1, aoLo = 1, aoHi = 1, band = 0.55 } = o, xs = [x0, x1], ys = [y0, y1];
  for (const h of holes) { for (const v of [h.x0, h.x1]) if (v > x0 + 1e-3 && v < x1 - 1e-3) xs.push(v); for (const v of [h.y0, h.y1]) if (v > y0 + 1e-3 && v < y1 - 1e-3) ys.push(v); }
  if (aoLo < 1 && y1 - y0 > band * 2) ys.push(y0 + band); if (aoHi < 1 && y1 - y0 > band * 2) ys.push(y1 - band * 0.8);
  if (top) for (const [t] of top) if (t > x0 + 1e-3 && t < x1 - 1e-3) xs.push(t);
  const uniq = (a) => a.sort((p, q) => p - q).filter((v, i) => !i || v - a[i - 1] > 1e-3), X = uniq(xs), Y = uniq(ys), nx = side > 0 ? 1 : -1, u0 = o.u0 || 0;
  const A = (y) => { let k = 1; if (aoLo < 1) k = Math.min(k, aoLo + (1 - aoLo) * Math.min(1, (y - y0) / band)); if (aoHi < 1) k = Math.min(k, aoHi + (1 - aoHi) * Math.min(1, (y1 - y) / (band * 0.8))); return k; };
  const put = (a, b, ya, yb, yc, yd) => nx > 0 ? m.quad([a, ya, z], [b, yb, z], [b, yc, z], [a, yd, z], undefined) : m.quad([b, yb, z], [a, ya, z], [a, yd, z], [b, yc, z], undefined);
  void put; const N = m.D(0, 0, nx);
  const poly = (pts) => { if (nx < 0) pts.reverse(); m.polyW(pts.map((p) => m.P(p[0], p[1], z)), pts.map((p) => [p[0] * nx + u0, p[1]]), pts.map((p) => A(Math.min(p[1], y1))), N); };
  for (let j = 0; j + 1 < Y.length; j++) for (let i = 0; i + 1 < X.length; i++) {
    const a = X[i], b = X[i + 1], c = Y[j], d = Y[j + 1], mx = (a + b) / 2, my = (c + d) / 2; if (holes.some((h) => mx > h.x0 && mx < h.x1 && my > h.y0 && my < h.y1)) continue; poly([[a, c], [b, c], [b, d], [a, d]]);
  }
  if (top && top.length > 1) {
    const at = (x) => { for (let i = 0; i + 1 < top.length; i++) if (x <= top[i + 1][0] + 1e-6) { const [p, q] = [top[i], top[i + 1]]; return q[0] - p[0] < 1e-6 ? q[1] : p[1] + (q[1] - p[1]) * Math.max(0, (x - p[0]) / (q[0] - p[0])); } return top[top.length - 1][1]; };
    for (let i = 0; i + 1 < X.length; i++) {
      const a = X[i], b = X[i + 1], ya = at(a + 1e-5), yb = at(b - 1e-5); if (ya < y1 + 0.004 && yb < y1 + 0.004) continue;
      const hs = holes.filter((h) => h.y1 > y1 && h.x0 < b - 1e-3 && h.x1 > a + 1e-3), P = [[a, y1], [b, y1]]; if (hs.length) { const h = hs[0]; if (h.y0 > y1 + 1e-3) poly([[a, y1], [b, y1], [b, h.y0], [a, h.y0]]); poly([[a, h.y1], [b, h.y1], [b, yb], [a, ya]]); continue; }
      if (yb > y1 + 1e-3) P.push([b, yb]); if (ya > y1 + 1e-3) P.push([a, ya]); poly(P);
    }
  }
}

/** Reveal (thickness) of an opening between depths z0 (outer) and z1 (inner). */
export function reveal(m, o, z0, z1, ao = 0.8) {
  const { x0, x1, y0, y1 } = o, q = (a, b, c, d) => m.quad(a, b, c, d, undefined, ao, ao);
  q([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]); q([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]); q([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]);
  if (!o.noSill) q([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
}

const archY = (o, x) => { const w = (o.x1 - o.x0) / 2, r = o.rise, cx = (o.x0 + o.x1) / 2, k = (x - cx) / w; return o.y1 - r + r * Math.sqrt(Math.max(0, 1 - k * k)); };
/** Fills the corners above an arched head flush with the wall and adds the curved soffit. */
export function spandrel(m, o, z = 0, z1 = -0.12) {
  const n = 8, w = o.x1 - o.x0, pt = (i) => { const x = o.x0 + w * i / n; return [x, archY(o, x)]; };
  for (let i = 0; i < n; i++) { const a = pt(i), b = pt(i + 1); m.quad([a[0], a[1], z], [b[0], b[1], z], [b[0], o.y1, z], [a[0], o.y1, z], [a[0], a[1], b[0], o.y1]); m.quad([a[0], a[1], z1], [b[0], b[1], z1], [b[0], b[1], z], [a[0], a[1], z], undefined, 0.75, 0.75); }
}

/** Pane quad: stores the position inside the window in the colour channel. g = mesher of the real glass (optional). */
export function pane(m, g, x0, y0, x1, y1, z, room, full = [x0, y0, x1, y1], door = -1) {
  const put = (q, back) => {
    const f = q.flags, a = q.aux, n = q.D(0, 0, 1); q.flags = F.PANE | (door >= 0 ? F.DOOR : 0); q.aux = door >= 0 ? door : room; q.layer = L.PLAIN; q.grow(4, 12); const s = q.n;
    for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) { q.r = 255 * (x - full[0]) / (full[2] - full[0]); q.g = 255 * (y - full[1]) / (full[3] - full[1]); q.b = 255; q.vert(q.P(x, y, z), n, x, y, 1); }
    q.tri3(s, s + 1, s + 2); q.tri3(s, s + 2, s + 3); if (back) { q.tri3(s, s + 2, s + 1); q.tri3(s, s + 3, s + 2); } q.flags = f; q.aux = a;
  };
  put(m); if (g && room !== ATTIC) { g.o = m.o; g.x = m.x; g.y = m.y; g.z = m.z; g.group = m.group; put(g, true); }
}

/** Complete window in an opening o {x0,x1,y0,y1}. */
export function windowUnit(m, g, o, S, room, opt = {}) {
  const { x0, x1, y0, y1 } = o, w = x1 - x0, h = y1 - y0, T = S.trim, modern = S.modern, arched = o.rise > 0, c = opt.casing ?? (modern ? 0.05 : 0.1), p = opt.proud ?? (modern ? 0.02 : 0.05), Z = opt.z0 ?? 0, fz = -0.13, sash = opt.sash || S.sash;
  // casing
  if (!opt.bare) {
    m.mat(modern ? L.PLAIN : L.WOOD, T, 0.06); const top = arched ? y1 - o.rise : y1;
    m.box(x0 - c, y0 - 0.02, Z - 0.02, x0, top, Z + p, { bevel: 0.012, skip: 'kbt', lo: 0.85 }); m.box(x1, y0 - 0.02, Z - 0.02, x1 + c, top, Z + p, { bevel: 0.012, skip: 'kbt', lo: 0.85 });
    if (arched) { const n = 8; for (let i = 0; i < n; i++) { const a0 = Math.PI * (1 - i / n), a1 = Math.PI * (1 - (i + 1) / n), cx = (x0 + x1) / 2, R = (a, r) => [cx + Math.cos(a) * (w / 2 + r), top + Math.sin(a) * (o.rise + r)], A = R(a0, 0), B = R(a1, 0), C = R(a1, c), D = R(a0, c); m.mat(S.stoneArch ? L.STONE : L.WOOD, S.stoneArch ? S.stone : T, 0.08); m.prism([A, B, C, D], Z - 0.02, Z + p, { noBack: true, swap: false }); } }
    else { const e = modern ? 0 : 0.07; m.mat(modern ? L.PLAIN : L.WOOD, T, 0.06); m.box(x0 - c - e, top, Z - 0.02, x1 + c + e, top + (modern ? 0.05 : 0.15), Z + p + (modern ? 0 : 0.018), { bevel: modern ? 0.006 : 0.016, skip: 'k' }); }
    m.mat(S.stoneSill ? L.PLAIN : L.WOOD, S.stoneSill ? S.stoneLight : shade(T, 1.06), 0.05); m.box(x0 - c - 0.05, y0 - 0.08, Z - 0.1, x1 + c + 0.05, y0, Z + p + 0.06, { bevel: 0.014, skip: 'k' });
  }
  // sash
  const s = modern ? 0.045 : 0.06, sk = 'k'; m.mat(L.PLAIN, sash, 0.03);
  m.box(x0, y0, fz, x0 + s, y1, fz + 0.06, { skip: 'l' + 'tb' }); m.box(x1 - s, y0, fz, x1, y1, fz + 0.06, { skip: 'r' + 'tb' }); m.box(x0 + s, y0, fz, x1 - s, y0 + s, fz + 0.06, { skip: 'blr' });
  if (!arched) m.box(x0 + s, y1 - s, fz, x1 - s, y1, fz + 0.06, { skip: 'tlr' });
  // muntins
  const st = opt.style || S.window, b = modern ? 0.03 : 0.034, zb = fz + 0.05, vs = [], hs = [], X0 = x0 + s, X1 = x1 - s, Y0 = y0 + s, Y1 = arched ? y1 : y1 - s; void sk;
  if (st === 'panorama') { const n = Math.max(1, Math.round(w / 1.15)); for (let i = 1; i < n; i++) vs.push(X0 + (X1 - X0) * i / n); if (h > 1.7) hs.push(Y0 + (Y1 - Y0) * 0.24); }
  else if (st === 'plain') { if (w > 1.05) vs.push((x0 + x1) / 2); }
  else if (st === 'grid') { const n = Math.max(2, Math.round(w / 0.36)), k = Math.max(2, Math.round(h / 0.4)); for (let i = 1; i < n; i++) vs.push(X0 + (X1 - X0) * i / n); for (let i = 1; i < k; i++) hs.push(Y0 + (Y1 - Y0) * i / k); }
  else { vs.push((x0 + x1) / 2); if (w > 1.5) { vs.length = 0; vs.push(x0 + w / 3, x0 + w * 2 / 3); } hs.push(Y0 + (Y1 - Y0) * (h > 1.05 ? 0.64 : 0.5)); if (h > 1.7) hs.push(Y0 + (Y1 - Y0) * 0.3); }
  m.mat(L.PLAIN, sash, 0.03); vs.forEach((v, i) => m.box(v - b / 2 - (st === 'grid' || modern ? 0 : 0.012), Y0, fz + 0.005, v + b / 2 + (st === 'grid' || modern ? 0 : 0.012), arched ? archY(o, v) : Y1, zb + (i % 2) * 0.001, { skip: 'tb', grain: 'y' })); hs.forEach((v) => m.box(X0, v - b / 2, fz + 0.008, X1, v + b / 2, zb - 0.006, { skip: 'lr' }));
  pane(m, g, x0 + 0.01, y0 + 0.01, x1 - 0.01, y1 - 0.01, fz + 0.03, room, [x0, y0, x1, y1]);
}

/** Pair of shutters beside a window. */
export function shutters(m, o, S, x0lim, x1lim) {
  const w = Math.min(0.56, Math.max(0.3, (o.x1 - o.x0) * 0.5)), c = 0.13, h = (o.rise ? o.y1 - o.rise * 0.4 : o.y1) - o.y0;
  for (const s of [-1, 1]) {
    const a = s < 0 ? o.x0 - c - w : o.x1 + c; if (a < x0lim + 0.02 || a + w > x1lim - 0.02) continue; const y = o.y0 - 0.02, Z = 0.012;
    m.mat(L.WAINSCOT, S.shutter, 0.05); m.box(a, y, 0, a + w, y + h, Z + 0.028, { bevel: 0.008, skip: 'k' });
    m.mat(L.PLAIN, shade(S.shutter, 0.86), 0.04); for (const k of [0.14, 0.86]) m.box(a + 0.03, y + h * k - 0.045, Z + 0.02, a + w - 0.03, y + h * k + 0.045, Z + 0.052, { skip: 'k', bevel: 0.006 });
    m.beam([a + 0.05, y + h * 0.18, Z + 0.036], [a + w - 0.05, y + h * 0.82, Z + 0.036], 0.07, 0.022, [0, 0, 1], { back: 0, bevel: 0, skip: 'k' });
  }
}

/** Beams of a half-timbered wall on the free wall areas between y0 and y1. */
export function timber(m, W, y0, y1, S, r, o = {}) {
  const T = S.beam, p = 0.055, bw = 0.17, box = (a, b, c, d, q = p) => { if (b - a > 0.03 && d - c > 0.03) { m.mat(L.WOOD, T, 0.1); m.box(a, c, -0.01, b, d, q, { bevel: 0.016, skip: 'k' }); } };
  const [e0, e1] = span(W, p), lo = y0 + (o.noSole ? 0 : 0.17), hi = y1 - 0.19;
  if (!o.noSole) for (const [a, b] of gaps(W, e0, e1, y0, lo)) box(a, b, y0, lo, p + 0.008);
  for (const [a, b] of gaps(W, e0, e1, hi, y1)) box(a, b, hi, y1, p + 0.008);
  // posts: wall ends, both sides of each opening, then subdivisions
  const posts = [[e0, 0.15], [W.len - 0.15, W.len]], ops = W.openings.filter((q) => q.y0 < hi && q.y1 > lo).sort((a, b) => a.x0 - b.x0), pad = 0.1;
  for (const q of ops) posts.push([q.x0 - pad - bw + 0.03, q.x0 - pad + 0.005], [q.x1 + pad - 0.005, q.x1 + pad + bw - 0.03]);
  posts.sort((a, b) => a[0] - b[0]); const P = [];
  for (const q of posts) { const l = P[P.length - 1]; if (q[1] > W.len || q[0] < e0 - 0.001) { q[0] = Math.max(q[0], e0); q[1] = Math.min(q[1], W.len); if (q[1] - q[0] < 0.06) continue; } if (l && q[0] < l[1] + 0.12) l[1] = Math.max(l[1], q[1]); else P.push([...q]); }
  for (const q of ops) for (const s of P) { if (s[0] < q.x1 + pad - 0.02 && s[1] > q.x0 - pad + 0.02) { if ((s[0] + s[1]) / 2 < (q.x0 + q.x1) / 2) s[1] = q.x0 - pad + 0.005; else s[0] = q.x1 + pad - 0.005; } }
  const F0 = P.filter((q) => q[1] - q[0] > 0.05); for (const q of F0) box(q[0], q[1], lo, hi);
  // bays between neighbouring posts
  for (let i = 0; i + 1 < F0.length; i++) {
    const a = F0[i][1], b = F0[i + 1][0], w = b - a, op = ops.find((q) => q.x0 < b && q.x1 > a); if (w < 0.1) continue;
    if (op) { // panels under / above the opening
      if (op.y0 - 0.1 - lo > 0.3) { const t = op.y0 - 0.09; if (op.y0 - lo > 0.62 && r.chance(0.6)) { const n = w > 1.3 ? 2 : 1; for (let k = 0; k < n; k++) { const xa = a + w * k / n, xb = a + w * (k + 1) / n; brace(m, xa, xb, lo, t, T, k % 2 ? -1 : 1); } } else box(a + w / 2 - 0.06, a + w / 2 + 0.06, lo, t); }
      continue;
    }
    const n = Math.max(1, Math.round(w / 1.35)), mid = lo + (hi - lo) * 0.5, rail = r.chance(0.65);
    for (let k = 0; k < n; k++) {
      const xa = a + w * k / n + (k ? 0.06 : 0), xb = a + w * (k + 1) / n - (k < n - 1 ? 0.06 : 0); if (k) box(xa - 0.12, xa, lo, hi);
      const edge = (i === 0 && k === 0) || (i === F0.length - 2 && k === n - 1);
      if (rail) { box(xa, xb, mid - 0.065, mid + 0.065, p - 0.01); if (xb - xa > 0.45 && (edge || r.chance(0.35))) brace(m, xa, xb, lo, mid - 0.065, T, i === 0 && k === 0 ? 1 : -1); }
      else if (xb - xa > 0.4) brace(m, xa, xb, lo, hi, T, i === 0 && k === 0 ? 1 : i === F0.length - 2 ? -1 : r.chance(0.5) ? 1 : -1);
    }
  }
}
function brace(m, xa, xb, y0, y1, T, dir) {
  const w = xb - xa, h = y1 - y0, t = 0.12; if (w < 0.3 || h < 0.3) return; const ex = Math.min(w, h * 0.9), a = dir > 0 ? xa : xb, c = a + dir * ex; m.mat(L.WOOD, T, 0.1);
  // parallelogram trimmed square to the panel so that nothing overlaps the frame
  const k = t / Math.min(1.6, h / ex) * 0.9, A = [a, y1], B = [a, y1 - t * 1.4], C = [c - dir * k, y0], D = [c, y0], E = [c, y0 + t * 1.4], G = [a + dir * k, y1], P = dir > 0 ? [A, B, C, D, E, G] : [G, E, D, C, B, A]; m.prism(P, 0, 0.042, { noBack: true });
}
/** Post-and-rafter frame inside a gable triangle; top = profile [[x,y]..]. */
export function gableTimber(m, W, y1, top, S, r) {
  const T = S.beam, p = 0.05, pk = top.reduce((a, b) => (b[1] > a[1] ? b : a)), H = pk[1] - y1; if (H < 0.9) return; const at = (x) => { for (let i = 0; i + 1 < top.length; i++) if (x <= top[i + 1][0]) { const [a, b] = [top[i], top[i + 1]]; return a[1] + (b[1] - a[1]) * (x - a[0]) / Math.max(1e-6, b[0] - a[0]); } return top[top.length - 1][1]; };
  m.mat(L.WOOD, T, 0.08); for (let i = 0; i + 1 < top.length; i++) { const a = top[i], b = top[i + 1]; if (Math.max(a[1], b[1]) < y1 + 0.1 || b[0] - a[0] < 0.05) continue; const c = 0.17, sl = Math.hypot(b[0] - a[0], b[1] - a[1]) / (b[0] - a[0]), y = (q, d) => Math.max(y1, q[1] - d * sl); const lo = (q) => q[1] - c * sl, P = [[a[0], y(a, c)]]; if ((lo(a) < y1) !== (lo(b) < y1)) P.push([a[0] + (b[0] - a[0]) * (y1 - lo(a)) / (lo(b) - lo(a)), y1]); P.push([b[0], y(b, c)], [b[0], Math.max(b[1], y1)], [a[0], Math.max(a[1], y1)]); m.prism(P.filter((q, j) => !j || Math.hypot(q[0] - P[j - 1][0], q[1] - P[j - 1][1]) > 1e-3), 0, p, { noBack: true }); }
  const hs = W.openings.filter((o) => o.y1 > y1), x = pk[0], posts = [x]; if (H > 1.6) posts.push(x - H * 0.5, x + H * 0.5); for (const o of hs) posts.push(o.x0 - 0.17, o.x1 + 0.17);
  for (const q of posts) { if (q < 0.2 || q > W.len - 0.2) continue; const o = hs.find((h) => q > h.x0 - 0.15 && q < h.x1 + 0.15), y = Math.min(at(q - 0.07), at(q + 0.07)) - 0.03; const seg = o ? [[y1, o.y0 - 0.1], [o.y1 + 0.16, y]] : [[y1, y]]; for (const [a, b] of seg) if (b - a > 0.12) { m.mat(L.WOOD, T, 0.1); m.box(q - 0.07, a, 0, q + 0.07, b, p, { bevel: 0.014, skip: 'kbt' }); } }
  if (H > 1.5) { const y = hs.length ? hs[0].y1 + 0.24 : y1 + H * 0.52; let a = 0, b = W.len; for (let t = 0; t <= W.len; t += 0.02) if (at(t) > y + 0.09) { a = t; break; } for (let t = W.len; t >= 0; t -= 0.02) if (at(t) > y + 0.09) { b = t; break; } if (b - a > 0.5) { m.mat(L.WOOD, T, 0.08); m.box(a, y - 0.07, 0, b, y + 0.07, p + 0.012, { bevel: 0.014, skip: 'k' }); } }
  void r;
}

/** Alternating corner stones at the start corner of W (covers both faces of the corner). */
export function quoins(m, W, y0, y1, S, r, o = {}) {
  if (!(W.s0 > 0)) return; const p = o.p ?? 0.05; let y = y0, i = 0;
  while (y < y1 - 0.08) {
    let h = r.range(0.24, 0.34); if (y + h > y1 - 0.12) h = y1 - y; const a = i % 2 ? r.range(0.4, 0.5) : r.range(0.22, 0.28), b = i % 2 ? r.range(0.22, 0.28) : r.range(0.4, 0.5), t = p + r.range(-0.012, 0.014);
    if (!W.openings.some((q) => q.x0 - 0.12 < a && q.y0 < y + h && q.y1 > y)) { m.mat(L.STONE, S.stone, 0.16); m.push().move((a - t) / 2, y + h / 2, (t - b) / 2); m.block(a + t, h - 0.012, b + t, 0.022, { skip: 'k' }); m.pop(); }
    y += h; i++;
  }
}
/** Stone (or brick) wainscot standing proud of the wall with a coping course. */
export function plinth(m, W, y0, y1, S, o = {}) {
  const p = o.p ?? 0.06, [a, b] = span(W, p), brick = S.base === 'brick', bl = W.openings.map((q) => ({ x0: q.x0 - 0.1, x1: q.x1 + 0.1, y0: q.y0 - 0.09, y1: q.y1 + 0.1 }));
  const list = gaps({ openings: bl }, a, b, y0, y1);
  for (const q of bl) if (q.y0 > y0 + 0.12 && q.y0 < y1) { const x0 = Math.max(a, q.x0), x1 = Math.min(b, q.x1); m.mat(brick ? L.BRICK : L.STONE, brick ? S.brick : S.stone, 0.03); skin(m, W, { x0, x1, y0, y1: q.y0 + 0.03, z: p, aoLo: 0.6, u0: W.u0, band: 0.3 }); m.quad([x0, q.y0 + 0.03, p], [x1, q.y0 + 0.03, p], [x1, q.y0 + 0.03, 0], [x0, q.y0 + 0.03, 0]); }
  for (const [c, d] of list) { m.mat(brick ? L.BRICK : L.STONE, brick ? S.brick : S.stone, 0.03); m.ao = 1; skin(m, W, { x0: c, x1: d, y0, y1, z: p, aoLo: 0.6, u0: W.u0, band: 0.3 }); for (const [x, s] of [[c, -1], [d, 1]]) { m.quad(...(s < 0 ? [[x, y0, 0], [x, y0, p], [x, y1, p], [x, y1, 0]] : [[x, y0, p], [x, y0, 0], [x, y1, 0], [x, y1, p]]), [0, y0, p, y1]); }
    let x = c; m.layer = L.STONE; while (x < d - 0.02) { let w = 0.34 + m.rand() * 0.34; if (d - x - w < 0.25) w = d - x; m.mat(L.STONE, S.stoneLight, 0.12); m.box(x + 0.004, y1, -0.01, x + w - 0.004, y1 + 0.075, p + 0.028 + m.rand() * 0.012, { bevel: 0.016, skip: 'k' }); x += w; } }
}
/** Loose stones peeking through the plaster. */
export function patches(m, W, y0, y1, S, r, n) {
  for (let i = 0; i < n; i++) { const cx = r.range(0.4, W.len - 0.4), cy = r.range(y0 + 0.4, y1 - 0.4), k = r.int(2, 5); for (let j = 0; j < k; j++) { const w = r.range(0.2, 0.36), h = r.range(0.13, 0.2), x = cx + (j % 2) * 0.3 - 0.15 + r.range(-0.06, 0.06), y = cy + Math.floor(j / 2) * 0.19; if (x < 0.25 || x > W.len - 0.25 || W.openings.some((q) => q.x0 - 0.75 < x && q.x1 + 0.75 > x && q.y0 - 0.45 < y && q.y1 + 0.4 > y)) continue; m.mat(L.STONE, S.stoneLight, 0.15); m.push().move(x, y, 0).rot('z', r.range(-0.05, 0.05)); m.block(w, h, 0.05, 0.022, { skip: 'k' }); m.pop(); } }
}
/** Round logs with ends crossing at the corners. */
export function logs(m, W, y0, y1, S, r, top) {
  const D = 0.27, R = 0.15, n = Math.ceil((y1 - y0) / D), h = (y1 - y0) / n, at = top ? (x) => { for (let i = 0; i + 1 < top.length; i++) if (x <= top[i + 1][0]) { const [a, b] = [top[i], top[i + 1]]; return a[1] + (b[1] - a[1]) * (x - a[0]) / Math.max(1e-6, b[0] - a[0]); } return -1; } : null;
  W = { ...W, openings: W.openings.map((q) => ({ x0: q.x0 - 0.12, x1: q.x1 + 0.12, y0: q.y0 + 0.02, y1: q.y1 + 0.02 })) };
  const run = (y, a, b, ends) => { m.mat(L.WOOD, S.log, 0.1); m.tube([a, y, -0.05], [b, y, -0.05], R, R, 6, { out: [0, 0, 1], a0: ends ? -Math.PI : -1.9, a1: ends ? Math.PI : 1.9, cap0: ends || a > 0.02, cap1: ends || b < W.len - 0.02 }); };
  const odd = W.axis === 'x' ? 0 : 0.5;
  for (let i = 0; i <= n; i++) {
    const y = y0 + (i + odd) * h; if (y > y1 + 0.02) break; const ov = 0.24, a = W.s0 > 0 ? -ov : 0, b = W.len + (W.s1 > 0 ? ov : 0);
    for (const [c, d] of gaps(W, 0, W.len, y - h * 0.4, y + h * 0.4, 0)) { run(y, c, d, false); if (c < 0.01 && a < 0) run(y, a, 0.02, true); if (d > W.len - 0.01 && b > W.len) run(y, W.len - 0.02, b, true); }
  }
  if (top) for (let y = y1 + h * (odd ? 0.5 : 1); ; y += h) { let a = -1, b = -1; for (let t = 0; t <= W.len; t += 0.04) if (at(t) > y + 0.12) { if (a < 0) a = t; b = t; } if (b - a < 0.35) break; for (const [c, d] of gaps(W, a, b, y - h * 0.4, y + h * 0.4, 0)) run(y, c, d, false); }
}

export function flowerbox(m, x, y, w, S, r, z = 0) {
  const d = 0.24, h = 0.2; m.mat(L.WOOD, S.boxColor || S.trim, 0.08); m.box(x - w / 2, y - h, z, x + w / 2, y, z + d, { bevel: 0.014, skip: 'kt' }); m.mat(L.WOOD, shade(S.trim, 0.8)); for (const q of [-1, 1]) m.box(x + q * (w / 2 - 0.1) - 0.03, y - h - 0.12, z, x + q * (w / 2 - 0.1) + 0.03, y - h, z + 0.16, { skip: 'k' });
  m.mat(L.LEAF, '#4a3322'); m.quad([x - w / 2, y - 0.03, z + d], [x + w / 2, y - 0.03, z + d], [x + w / 2, y - 0.03, z], [x - w / 2, y - 0.03, z]); foliage(m, x, y - 0.02, z + d * 0.55, w - 0.08, 0.14, S, r); winterBox(m, x, y - 0.03, z, w, d);
}
/** Pieces that live only in the warm season or only in winter; the shader swaps them one by one with the snow cover. */
function seasonal(m, flag, fn) { const f = m.flags, a = m.aux; m.flags = flag; fn(() => { m.aux = Math.floor(m.rand() * 250); }); m.flags = f; m.aux = a; }
/** What stays in a window box in winter: snow on the soil, cut fir sprigs and red-berry twigs. */
function winterBox(m, x, y, z, w, d) {
  const R = () => m.rand(), nx = Math.max(4, Math.round(w / 0.13)), px = 0.1 + R(); m.push().move(x - w / 2, y, z);
  seasonal(m, F.SNOW, () => { m.aux = 0; m.mat(L.PLAIN, '#eef4fc'); m.grow((nx + 1) * 5, nx * 24); const s = m.n, prof = [[0, 0], [0.16, 0.045], [0.5, 0.075], [0.84, 0.045], [1, 0]];
    for (let i = 0; i <= nx; i++) for (const [k, h] of prof) { const e = Math.min(1, Math.min(i, nx - i) * 0.9), q = h * e * (0.8 + 0.35 * Math.sin(i * 1.9 + px * 9) * Math.cos(i * 0.7 + k * 3)); m.vert(m.P(w * i / nx, q, d * k), m.D(i === 0 ? -0.5 : i === nx ? 0.5 : 0, 1, (k - 0.5) * 1.1), i, k, 0.85 + h * 2); }
    for (let i = 0; i < nx; i++) for (let k = 0; k < 4; k++) { const a = s + i * 5 + k; m.tri3(a, a + 1, a + 6); m.tri3(a, a + 6, a + 5); } });
  seasonal(m, F.WINTER, (next) => {
    const n = Math.max(3, Math.round(w * 6.5)); for (let i = 0; i < n; i++) { next(); const a = w * (i + 0.2 + 0.6 * R()) / n;
      m.push().move(a, 0.015, d * (0.35 + 0.35 * R())).rot('y', (R() - 0.5) * 1.8).rot('z', (R() - 0.5) * 0.9).rot('x', 0.15 + R() * 0.75); if ((i + Math.round(px * 7)) % 3 === 1) berries(m, 0.24 + R() * 0.08); else sprig(m, 0.25 + R() * 0.09); m.pop(); }
  }); m.pop();
}
/** Flat fir sprig growing along +y with needles on both sides. */
function sprig(m, l) {
  m.mat(L.LEAF, ['#4c9a58', '#5aa862', '#418a50'][Math.floor(m.rand() * 3)], 0.12); const n = 6, N = m.D(0, 0.12, 0.99), v = (x, y, z, ao) => m.vert(m.P(x, y, z), N, x, y, ao); m.grow(n * 6, n * 12);
  for (let i = 0; i < n; i++) { const y = l * (i + 0.2) / (n + 0.6), b = 0.085 * (1 - 0.72 * i / n), h = l / n; for (const q of [-1, 1]) { const s = m.n; v(0, y - h * 0.35, 0, 0.55); v(q * b, y + h * 1.15, -0.014 * (i % 2), 1); v(0, y + h * 0.75, 0.006, 0.75); m.tri3(s, s + 1, s + 2); m.tri3(s, s + 2, s + 1); } }
}
function berries(m, l) {
  m.mat(L.WOOD, '#6b4a35'); m.tube([0, 0, 0], [0.012, l, 0], 0.006, 0.003, 3); m.tube([0.005, l * 0.45, 0], [-0.05, l * 0.85, 0.02], 0.004, 0.002, 3);
  for (const [x, y, z] of [[0.012, l, 0], [0.03, l * 0.8, 0.012], [-0.012, l * 0.68, 0.014], [-0.05, l * 0.86, 0.02], [-0.03, l * 0.66, 0.02]]) { m.mat(L.PLAIN, m.rand() < 0.5 ? '#d81e2c' : '#b91526'); octa(m, x, y, z, 0.022, 0.1); }
}
const FLOWERS = [['#e8455a', '#ff7d92', '#ffd0d6'], ['#f0a02c', '#ffd34d', '#e8622c'], ['#c457c9', '#f08bd0', '#ffffff'], ['#ff6f61', '#ffffff', '#ffc84a'], ['#7a62e0', '#b9a1ff', '#ffe27a']];
export function foliage(m, x, y, z, w, d, S, r) { seasonal(m, F.SUMMER, (next) => summer(m, x, y, z, w, d, r, next)); }
function summer(m, x, y, z, w, d, r, next) {
  const pal = r.pick(FLOWERS), greens = ['#4e9a36', '#63ab3f', '#3f8a35', '#7cba4a', '#357a30'], trail = r.chance(0.55), up = Math.round(w * 26), n = up + (trail ? Math.round(w * 10) : 0); m.aux = 250; m.mat(L.LEAF, '#3a7a2e'); m.blob(x, y + 0.02, z, 0.11, 0.7, 0.1, 0.35); m.push().move(x, y + 0.03, z); m.box(-w / 2, -0.03, -d * 0.6, w / 2, 0.07, d * 0.6, { skip: 'bk' }); m.pop();
  for (let i = 0; i < n; i++) { // folded leaves
    const t = i >= up, px = x - w / 2 + w * r(), a = r.range(-1.4, 1.4), out = t ? r.range(0.75, 1.1) : r.range(-0.7, 1), l = r.range(0.11, 0.17), b = l * 0.42, py = t ? y - r.range(-0.02, 0.2) : y + r.range(0.03, 0.17), pz = z + (t ? d * r.range(0.8, 1.1) : d * out * 0.75), tilt = t ? r.range(1.4, 2.2) : r.range(0.25, 1.25);
    next(); m.mat(L.LEAF, r.pick(greens), 0.12); m.push().move(px, py, pz).rot('y', a).rot('x', tilt); leaf(m, l, b, 0.62 + (py - y) * 2.2); m.pop();
  }
  const f = Math.round(w * 13); for (let i = 0; i < f; i++) { m.aux = Math.floor(m.rand() * 110); m.mat(L.PLAIN, r.pick(pal), 0.08); m.push().move(x - w / 2 + 0.04 + (w - 0.08) * (i + r()) / f, y + r.range(0.1, 0.24), z + d * r.range(-0.2, 1.05)).rot('y', r.range(-0.7, 0.7)).rot('x', r.range(-1.0, -0.15)); bloom(m, r.range(0.038, 0.058)); m.pop(); }
}
/** Loose cluster of leaves around a point, R = radius, flat = vertical squash. */
export function leaves(m, x, y, z, R, n, r, flat = 0.6) {
  const G = ['#4e9a36', '#6ab045', '#3f8a35', '#7cba4a']; seasonal(m, F.SUMMER, (next) => { for (let i = 0; i < n; i++) { next(); const a = r() * 6.283, q = Math.sqrt(r()) * R, k = r.range(-1, 1) * R * flat, l = r.range(0.13, 0.2); m.mat(L.LEAF, r.pick(G), 0.12); m.push().move(x + Math.cos(a) * q, y + k, z + Math.sin(a) * q).rot('y', a + r.range(-0.6, 0.6)).rot('x', r.range(0.9, 1.9)); leaf(m, l, l * 0.48, 0.75 + k / R * 0.3); m.pop(); } });
}
/** One leaf in the local xy-plane growing along +y, two-sided through opposite winding. */
export function leaf(m, l, b, ao) {
  m.grow(4, 12); const s = m.n, N = m.D(0, 0.55, 0.83); for (const [x, y, z] of [[0, 0, 0], [b, l * 0.45, -b * 0.35], [0, l, 0.01], [-b, l * 0.45, -b * 0.35]]) m.vert(m.P(x, y, z), N, x, y, Math.min(1.1, ao * (0.7 + y / l * 0.45))); m.tri3(s, s + 1, s + 2); m.tri3(s, s + 2, s + 3); m.tri3(s, s + 2, s + 1); m.tri3(s, s + 3, s + 2);
}
/** Five-petal flower facing +z. */
export function bloom(m, R) { m.grow(11, 30); const s = m.n, N = m.D(0, 0.3, 0.95); m.vert(m.P(0, 0, -R * 0.2), N, 0, 0, 0.55); for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5, q = i % 2 ? R * 0.55 : R; m.vert(m.P(Math.cos(a) * q, Math.sin(a) * q, 0), N, q, a, 1); } for (let i = 0; i < 10; i++) m.idx[m.ni++] = s, m.idx[m.ni++] = s + 1 + i, m.idx[m.ni++] = s + 1 + (i + 1) % 10; }
export function octa(m, x, y, z, r, up = 0.6) {
  m.grow(6, 24); const s = m.n; for (const p of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) m.vert(m.P(x + p[0] * r, y + p[1] * r * 0.75, z + p[2] * r), m.D(p[0] * 0.7, up, p[2] * 0.7 + 0.6 - up), p[0], p[2], 0.8 + p[1] * 0.2);
  for (const f of [[0, 2, 4], [4, 2, 1], [1, 2, 5], [5, 2, 0], [4, 3, 0], [1, 3, 4], [5, 3, 1], [0, 3, 5]]) m.tri3(s + f[0], s + f[1], s + f[2]);
}

/** Wall lantern as in the reference: iron arm, tapered glass body, pointed cap. Returns the light position in building space. */
export function lantern(m, x, y, S, z = 0) {
  const I = '#2f2a28', Z = z + 0.24; m.mat(L.PLAIN, I); m.box(x - 0.05, y - 0.02, z, x + 0.05, y + 0.26, z + 0.025, { bevel: 0.008, skip: 'k' }); m.tube([x, y + 0.2, z + 0.02], [x, y + 0.26, Z], 0.016, 0.012, 5); m.tube([x, y + 0.04, z + 0.02], [x, y + 0.24, z + 0.17], 0.012, 0.01, 4);
  m.push().move(x, y, Z).rot('y', Math.PI / 4); m.lathe(0, 0, [[0.012, -0.24], [0.075, -0.19], [0.085, -0.17]], 4); m.lathe(0, 0, [[0.155, 0.135], [0.13, 0.16], [0.03, 0.24], [0.02, 0.29], [0.001, 0.31]], 4); m.ring(0, 0.135, 0, 0.0, 0.155, 4);
  for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2, c = Math.sin(a), s = Math.cos(a); m.tube([c * 0.085, -0.17, s * 0.085], [c * 0.125, 0.135, s * 0.125], 0.011, 0.011, 3); }
  const f = m.flags; m.flags = F.LAMP; m.mat(L.PLAIN, '#ffc266'); m.tube([0, -0.165, 0], [0, 0.13, 0], 0.078, 0.116, 4); m.flags = f; const p = m.P(0, 0, 0.08); p.g = m.group; m.pop(); return p;
}
