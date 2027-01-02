/**
 * Roofs over any outline of the real map: dome, onion, cone, pyramidal, gabled, round, skillion, hip, flat.
 *   faces(shape, poly, y, h, fine) → [[points [x,y,z].., normals [nx,ny,nz].. | null], ..]   poly anticlockwise from above, y = top of the walls, h = height
 */
const len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
/** Profiles from the edge (t = 0) to the tip: [radius, height] as shares. */
const dome = (n) => Array.from({ length: n + 1 }, (_, i) => [Math.cos(i / n * Math.PI / 2), Math.sin(i / n * Math.PI / 2)]);
const ONION = [[1, 0], [1.16, 0.1], [1.22, 0.22], [1.13, 0.35], [0.88, 0.48], [0.55, 0.6], [0.28, 0.72], [0.12, 0.85], [0.05, 1]], ONION_LOW = [[1, 0], [1.22, 0.2], [0.88, 0.48], [0.28, 0.72], [0, 1]];

export function middle(p) { let a = 0, x = 0, z = 0; for (let i = 0; i < p.length; i++) { const u = p[i], v = p[(i + 1) % p.length], k = u[0] * v[1] - v[0] * u[1]; a += k; x += (u[0] + v[0]) * k; z += (u[1] + v[1]) * k; } return Math.abs(a) < 1e-4 ? [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length] : [x / 3 / a, z / 3 / a]; }

/** Inset of an outline by d, or null where it would fold over. */
export function inset(p, d) {
  const n = p.length, out = p.map((b, i) => {
    const a = p[(i + n - 1) % n], c = p[(i + 1) % n], l1 = len(a, b) || 1, l2 = len(b, c) || 1, u = [(b[0] - a[0]) / l1, (b[1] - a[1]) / l1], v = [(c[0] - b[0]) / l2, (c[1] - b[1]) / l2], n1 = [u[1], -u[0]], n2 = [v[1], -v[0]], k = 1 + n1[0] * n2[0] + n1[1] * n2[1];
    return k < 0.25 ? null : [b[0] + (n1[0] + n2[0]) / k * d, b[1] + (n1[1] + n2[1]) / k * d];
  });
  if (out.some((q) => !q)) return null; for (let i = 0; i < n; i++) { const a = out[i], b = out[(i + 1) % n], A = p[i], B = p[(i + 1) % n]; if ((b[0] - a[0]) * (B[0] - A[0]) + (b[1] - a[1]) * (B[1] - A[1]) <= 0.02) return null; } return out;
}

function turned(p, y, h, prof) {
  const c = middle(p), out = [], r = p.reduce((s, q) => s + len(q, c), 0) / p.length, n = p.length, round = n > 6, P = ([k, t], q) => [c[0] + (q[0] - c[0]) * k, y + h * t, c[1] + (q[1] - c[1]) * k];
  const slope = prof.map((q, i) => { const a = prof[Math.max(0, i - 1)], b = prof[Math.min(prof.length - 1, i + 1)], dr = (a[0] - b[0]) * r, dy = (b[1] - a[1]) * h, l = Math.hypot(dr, dy) || 1; return [dy / l, dr / l]; }), N = (i, q) => { const l = len(q, c) || 1; return [(q[0] - c[0]) / l * slope[i][0], slope[i][1], (q[1] - c[1]) / l * slope[i][0]]; };
  for (let k = 0; k + 1 < prof.length; k++) for (let i = 0; i < n; i++) { const a = p[i], b = p[(i + 1) % n], tip = prof[k + 1][0] < 0.01; out.push(tip ? [[P(prof[k], a), P(prof[k], b), P(prof[k + 1], b)], round ? [N(k, a), N(k, b), N(k + 1, b)] : null] : [[P(prof[k], a), P(prof[k], b), P(prof[k + 1], b), P(prof[k + 1], a)], round ? [N(k, a), N(k, b), N(k + 1, b), N(k + 1, a)] : null]); } return out;
}

/** Roofs with a ridge: height is a function of the distance from the long axis of the outline; strips across it. */
function ridged(p, y, h, f) {
  let L = 0, ux = 1, uz = 0; p.forEach((a, i) => { const b = p[(i + 1) % p.length], l = len(a, b); if (l > L) { L = l; ux = (b[0] - a[0]) / l; uz = (b[1] - a[1]) / l; } });
  const U = (q) => q[0] * ux + q[1] * uz, W = (q) => -q[0] * uz + q[1] * ux, us = p.map(U), ws = p.map(W), u0 = Math.min(...us), u1 = Math.max(...us), w0 = Math.min(...ws), w1 = Math.max(...ws), back = (u, w) => [u * ux - w * uz, u * uz + w * ux], n = f.length - 1, out = [], pt = (u, k) => { const [x, z] = back(u, w0 + (w1 - w0) * f[k][0]); return [x, y + h * f[k][1], z]; };
  for (let k = 0; k < n; k++) out.push([[pt(u1, k), pt(u0, k), pt(u0, k + 1), pt(u1, k + 1)], null]); for (const u of [u0, u1]) { const e = f.map((_, k) => pt(u, k)); out.push([u === u0 ? e.reverse() : e, null]); } return out;
}

export function faces(shape, p, y, h, fine = true) {
  if (shape === 'dome') return turned(p, y, h, dome(fine ? 7 : 3)); if (shape === 'onion') return turned(p, y, h, fine ? ONION : ONION_LOW); if (shape === 'cone' || shape === 'pyramidal') return turned(p, y, h, [[1, 0], [0, 1]]);
  const box = p.length <= 6; if (shape === 'gabled' && box) return ridged(p, y, h, [[0, 0], [0.5, 1], [1, 0]]); if (shape === 'skillion' && box) return ridged(p, y, h, [[0, 0], [1, 1], [1, 0]]);
  if (shape === 'round') { const k = fine ? 8 : 4; return ridged(p, y, h, Array.from({ length: k + 1 }, (_, i) => [0.5 - Math.cos(i / k * Math.PI) / 2, Math.sin(i / k * Math.PI)])); }
  return null; // flat and sloping edges: the caller has its own
}
