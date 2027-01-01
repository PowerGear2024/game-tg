/**
 * Rails of the tram lines: world.transit path → widened corners → place of a car. Owner: TRANSPORT.
 * The same arithmetic as backend/sim/tramline.py (tests/test_transport.py compares them); terrain and wires use `rail` too.
 */
export const OFF = 1.5, JOINTS = [-6.9, -2.1, 2.1, 6.9], HALF = 6.9, SWITCH = 18, STEP = 0.5;
const TIGHT = 9, WIDE = 20;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function walk(p, s, at) {
  at = clamp(at, 0, s[s.length - 1]);
  let a = 0, b = s.length; while (a < b) { const m = (a + b) >> 1; if (s[m] <= at) a = m + 1; else b = m; }
  const i = Math.min(p.length - 2, Math.max(0, a - 1)), l = s[i + 1] - s[i], k = l > 1e-9 ? (at - s[i]) / l : 0;
  return [p[i][0] + (p[i + 1][0] - p[i][0]) * k, p[i][1] + (p[i + 1][1] - p[i][1]) * k];
}
function sums(p) { const s = [0]; for (let i = 1; i < p.length; i++) s.push(s[i - 1] + Math.sqrt((p[i][0] - p[i - 1][0]) ** 2 + (p[i][1] - p[i - 1][1]) ** 2)); return s; }
function unit(a, b) { const x = b[0] - a[0], z = b[1] - a[1], l = Math.sqrt(x * x + z * z) || 1; return [x / l, z / l]; }

/** Middle line of the tracks: the path of the street with its corners as arcs. */
export function rail(path) {
  const p = [[+path[0][0], +path[0][1]]];
  for (let i = 1; i < path.length; i++) { const q = path[i], e = p[p.length - 1]; if (Math.sqrt((q[0] - e[0]) ** 2 + (q[1] - e[1]) ** 2) >= 0.05) p.push([+q[0], +q[1]]); }
  const s = sums(p), bends = [], corners = [], out = [], n = p.length; let i = 0;
  for (let k = 1; k < n - 1; k++) {
    const a = unit(walk(p, s, s[k] - 4), p[k]), b = unit(p[k], walk(p, s, s[k] + 4)), t = Math.abs(Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]));
    if (t > 0.17) bends.push([t, s[k]]);
  }
  bends.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const b of bends) if (corners.every((c) => Math.abs(b[1] - c[1]) > 9)) corners.push(b);
  corners.sort((a, b) => a[1] - b[1]);
  corners.forEach(([t, at], k) => {
    const lo = k ? corners[k - 1][1] : 0, hi = k + 1 < corners.length ? corners[k + 1][1] : s[n - 1];
    const d = Math.min((t > 0.75 ? TIGHT : WIDE) * Math.tan(Math.min(t, 2.4) / 2), 0.48 * (at - lo), 0.48 * (hi - at));
    const a = walk(p, s, at - d), b = walk(p, s, at + d), u = unit(walk(p, s, at - d - 2), a), v = unit(b, walk(p, s, at + d + 2));
    while (i < n && s[i] < at - d - 0.05) out.push(p[i++]);
    const turn = Math.acos(clamp(u[0] * v[0] + u[1] * v[1], -1, 1)), chord = Math.sqrt((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2);
    const h = turn > 0.02 ? ((chord / (2 * Math.sin(turn / 2))) * 4) / 3 * Math.tan(turn / 4) : chord / 3;
    const c0 = [a[0] + u[0] * h, a[1] + u[1] * h], c1 = [b[0] - v[0] * h, b[1] - v[1] * h];
    for (let m = 0; m <= 12; m++) { const q = m / 12, r = 1 - q, w0 = r * r * r, w1 = 3 * r * r * q, w2 = 3 * r * q * q, w3 = q * q * q; out.push([a[0] * w0 + c0[0] * w1 + c1[0] * w2 + b[0] * w3, a[1] * w0 + c0[1] * w1 + c1[1] * w2 + b[1] * w3]); }
    while (i < n && s[i] < at + d + 0.05) i++;
  });
  while (i < n) out.push(p[i++]);
  return out;
}

const ease = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

/** One line: track in steps of about 1 m, timetable table `run`, heights. `d` = entry of the server's `net` message. */
export class Line {
  constructor(d, path) {
    Object.assign(this, { id: d.id, kind: d.kind || 'tram', n: d.n, name: d.name, color: d.color, period: d.period, turn: d.turn, a0: d.a0, b1: d.b1, stops: d.stops, calls: d.calls });
    const p = rail(path), s = sums(p); this.len = s[s.length - 1]; const n = (this.N = Math.max(2, Math.ceil(this.len))); this.step = this.len / n;
    this.x = new Float64Array(n + 1); this.z = new Float64Array(n + 1); this.nx = new Float64Array(n + 1); this.nz = new Float64Array(n + 1); this.y = new Float32Array(n + 1);
    for (let i = 0; i <= n; i++) { const q = walk(p, s, i * this.step); this.x[i] = q[0]; this.z[i] = q[1]; }
    let yv = 0; const yd = d.y.map((q) => (yv += q));
    for (let i = 0; i <= n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n, i + 1), u = unit([this.x[a], this.z[a]], [this.x[b], this.z[b]]); this.nx[i] = -u[1]; this.nz[i] = u[0];
      const k = Math.min(yd.length - 1, i / 2), j = k | 0; this.y[i] = (yd[j] + ((yd[j + 1] ?? yd[j]) - yd[j]) * (k - j)) / 100;
    }
    let v = 0; this.run = Float32Array.from(d.run, (q) => (v += q) / 100);
  }
  off(dir, s) { return OFF * (2 * ease((s - (dir ? this.b1 - SWITCH : this.a0)) / SWITCH) - 1); }
  /** Point of the rails → out[0..2]; the grounds of the ends go on straight. */
  point(dir, s, out) {
    const o = this.off(dir, s), f = clamp(s / this.step, 0, this.N - 1e-6), i = f | 0, k = f - i, j = i + 1, q = 1 - k;
    out[0] = this.x[i] * q + this.x[j] * k + (this.nx[i] * q + this.nx[j] * k) * o; out[1] = this.y[i] * q + this.y[j] * k; out[2] = this.z[i] * q + this.z[j] * k + (this.nz[i] * q + this.nz[j] * k) * o;
    return out;
  }
  sAt(tau) {
    const m = this.run.length, f = (((tau % this.period) + this.period) % this.period) / STEP, i = (f | 0) % m, k = f - Math.floor(f), r = this.run, a = r[(i + m - 1) % m], b = r[i], c = r[(i + 1) % m], d = r[(i + 2) % m];
    return b + 0.5 * k * (c - a + k * (2 * a - 5 * b + 4 * c - d + k * (3 * (b - c) + d - a)));
  }
  dirAt(tau) { return (((tau % this.period) + this.period) % this.period) < this.turn ? 0 : 1; }
  /** [call, stands there now]; call = [arr, dep, stop, dir, side] */
  callAt(tau) {
    const t = ((tau % this.period) + this.period) % this.period, L = this.calls; let i = L.length - 1; while (i > 0 && L[i][0] > t) i--;
    return t < L[i][1] ? [L[i], true] : [L[(i + 1) % L.length], false];
  }
  /** Name of the last stop of the way a car is on. */
  goal(tau) { const L = this.stops, [c] = this.callAt(tau); return (this.dirAt(tau) === 0 && !(c[2] === L.length - 1 && this.callAt(tau)[1]) ? L[L.length - 1] : L[0]).name; }
}
/** Rails of the change-over at both ends (world.transit entry) as polylines, for the picture of the street. */
export function crossings(t) {
  const p = rail(t.path), s = sums(p), L = s[s.length - 1];
  const at = (q) => { let b = 1e9, r = 0; for (let v = 0; v <= L; v += 0.5) { const w = walk(p, s, v), d = (w[0] - q.x) ** 2 + (w[1] - q.z) ** 2; if (d < b) { b = d; r = v; } } return clamp(r, HALF + 0.4, L - HALF - 0.4); };
  const ends = t.stops.map(at), a0 = Math.max(Math.min(...ends) + HALF + 1.5, 47), b1 = Math.max(...ends) - HALF - 1.5;
  return [a0, b1 - SWITCH].map((from) => Array.from({ length: 13 }, (_, i) => { const v = clamp(from + (SWITCH * i) / 12, 0, L), u = unit(walk(p, s, v - 0.5), walk(p, s, v + 0.5)), c = walk(p, s, v), w = OFF * (2 * ease(i / 12) - 1); return [c[0] - u[1] * w, c[1] + u[0] * w]; }));
}
