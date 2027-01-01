/** Takes a rectangle out of a built piece of ground: its triangles are cut along the four edges, every attribute is interpolated. Owner: TRANSPORT. */
export function cutHole(g, X, Z, c, s, hw, hd) {
  const pos = g.attributes.position, idx = g.index; if (!idx) return 0;
  const N = pos.count, u = (i) => (pos.getX(i) - X) * c - (pos.getZ(i) - Z) * s, v = (i) => (pos.getX(i) - X) * s + (pos.getZ(i) - Z) * c, src = idx.array, out = [], fresh = [], groups = g.groups.length ? g.groups : [{ start: 0, count: src.length, materialIndex: 0 }], parts = []; let hits = 0;
  // a corner = [u, v, a, b, c weights of the three old corners]
  const cut = (P, e, lim, sign) => { const inn = [], ext = []; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], da = sign * a[e] - lim, db = sign * b[e] - lim; (da <= 0 ? inn : ext).push(a); if ((da < 0 && db > 0) || (da > 0 && db < 0)) { const t = da / (da - db), m = a.map((q, k) => q + (b[k] - q) * t); inn.push(m); ext.push(m); } } return [inn, ext]; };
  for (const q of groups) {
    const from = out.length;
    for (let i = q.start; i < q.start + q.count; i += 3) {
      const T = [src[i], src[i + 1], src[i + 2]], U = T.map(u), V = T.map(v); if (Math.min(...U) >= hw || Math.max(...U) <= -hw || Math.min(...V) >= hd || Math.max(...V) <= -hd) { out.push(...T); continue; }
      hits++; let P = [[U[0], V[0], 1, 0, 0], [U[1], V[1], 0, 1, 0], [U[2], V[2], 0, 0, 1]];
      for (const [e, lim, sign] of [[0, hw, 1], [0, hw, -1], [1, hd, 1], [1, hd, -1]]) { const [a, b] = cut(P, e, lim, sign); if (b.length > 2) { const at = b.map((w) => N + fresh.push([T, w[2], w[3], w[4]]) - 1); for (let k = 1; k + 1 < at.length; k++) out.push(at[0], at[k], at[k + 1]); } P = a; if (P.length < 3) break; }
    }
    parts.push([from, out.length - from, q.materialIndex]);
  }
  if (!hits) return 0;
  g.dispose(); // the buffers of the old corners
  for (const [k, a] of Object.entries(g.attributes)) { const n = a.itemSize, arr = new a.array.constructor((N + fresh.length) * n), old = a.array; arr.set(old.subarray(0, N * n)); fresh.forEach(([T, p, q, r], i) => { for (let j = 0; j < n; j++) arr[(N + i) * n + j] = old[T[0] * n + j] * p + old[T[1] * n + j] * q + old[T[2] * n + j] * r; }); const b = new a.constructor(arr, n, a.normalized); b.usage = a.usage; g.setAttribute(k, b); }
  g.setIndex(out); const had = g.groups.length; g.clearGroups(); if (had) for (const p of parts) if (p[1]) g.addGroup(...p); return hits;
}
