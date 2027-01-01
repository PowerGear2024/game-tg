/**
 * The ways of the metro trains: the same arithmetic as backend/sim/metro.py (tests/test_metro.py compares them). A train is a pure function of the server's clock. Owner: TRANSPORT.
 */

export const legTime = (d, V, A) => (d >= (V * V) / A ? d / V + V / A : 2 * Math.sqrt(d / A));
export function legAt(d, t, V, A) {
  const v = Math.min(V, Math.sqrt(d * A)), T = d / v + v / A, up = v / A;
  return t >= T ? d : t < up ? (A * t * t) / 2 : t > T - up ? d - (A * (T - t) ** 2) / 2 : v * (t - up / 2);
}
export class Way {
  /** d = entry of `ways`, n = the whole message of the metro */
  constructor(d, n) {
    Object.assign(this, { id: d.id, n: d.n, name: d.name, color: d.color, way: d.dir, period: d.period, end: d.end, phase: d.phase, count: d.count, runs: d.runs, calls: d.calls, halls: d.halls, sign: d.sign, V: n.v, A: n.a });
    const p = d.pts, L = [p[0]], K = n.bend;
    for (let i = 0; i + 3 < p.length; i += 3) for (let k = 1; k <= K; k++) { const t = k / K, r = 1 - t, w = [r * r * r, 3 * r * r * t, 3 * r * t * t, t * t * t]; L.push([0, 1, 2].map((j) => w[0] * p[i][j] + w[1] * p[i + 1][j] + w[2] * p[i + 2][j] + w[3] * p[i + 3][j])); }
    this.pts = L; this.sum = [0]; for (let i = 1; i < L.length; i++) this.sum.push(this.sum[i - 1] + Math.hypot(L[i][0] - L[i - 1][0], L[i][1] - L[i - 1][1], L[i][2] - L[i - 1][2])); this.len = this.sum[L.length - 1];
    this.stops = d.halls.map((h, i) => ({ id: n.halls[h].id, name: n.halls[h].name, hall: h, s: (this.sum[K * (1 + 2 * i)] + this.sum[K * (2 + 2 * i)]) / 2 }));
  }
  wrap(tau) { return ((tau % this.period) + this.period) % this.period; }
  sAt(tau) { const t = this.wrap(tau); for (let i = this.runs.length - 1; i >= 0; i--) { const [t0, a, b] = this.runs[i]; if (t >= t0) return a + legAt(b - a, t - t0, this.V, this.A); } return this.runs[0][1]; }
  /** [[arr, dep, stop], stands there now] */
  callAt(tau) { const t = this.wrap(tau); for (const c of this.calls) if (t < c[1]) return [c, t >= c[0]]; return [this.calls[this.calls.length - 1], false]; }
  point(dir, s, out) {
    const S = this.sum, L = this.pts; s = Math.max(0, Math.min(this.len - 1e-6, s)); let lo = 0, hi = S.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m] <= s) lo = m; else hi = m; }
    const a = L[lo], b = L[hi], k = (s - S[lo]) / (S[hi] - S[lo]); for (let j = 0; j < 3; j++) out[j] = a[j] + (b[j] - a[j]) * k; return out;
  }
  dirAt() { return 0; }
}
