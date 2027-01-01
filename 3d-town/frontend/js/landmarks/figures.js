/** Bronze and stone people for monuments and attics. h = height in metres, +z = where the figure looks. */
const REST = { l: [[0.27, 1.13, 0.0], [0.28, 0.86, 0.08]], r: [[-0.27, 1.13, 0.0], [-0.28, 0.86, 0.08]] };
/**
 * o = { col, s, glow, n, hem (height of the coat edge: 0.02 dress, 0.42 long coat, 0.86 jacket), lean [x, z], l, r = [[elbow], [hand]], step (left leg forward), head [x, z] tilt, hat, scarf, beard, wide, sit, prop(k, s) }
 * Local units: 1.8 = height of a standing figure, arms go from the shoulders (±0.21, 1.42).
 */
export function figure(k, x, y, z, rot, h, o = {}) {
  const s = h / 1.8, n = o.n || 8, col = o.col || '#4a4436', q = { s: o.s || 'bronze', glow: o.glow }, L = o.lean || [0, 0], hem = o.hem ?? 0.42, w = o.wide || 1, st = o.step || 0; k.push(x, y, z, rot);
  const P = (v) => { const t = v[1] / 1.8; return [(v[0] + L[0] * t) * s, v[1] * s, (v[2] + L[1] * t) * s]; }, R = (a) => a.map(([X, Y, Z, a1, a2, f]) => { const p = P([X, Y, Z]); return [...p, a1 * s * w, a2 * s * w, f]; }), long = 1 - hem;
  k.loft(R([[0, hem, st * 0.12, 0.2 + long * 0.12, 0.18 + long * 0.1, 0.09], [0, hem + (1 - hem) * 0.5, st * 0.05, 0.19 + long * 0.05, 0.165 + long * 0.04, 0.06], [0, 1.02, 0, 0.175, 0.135, 0.02], [0, 1.26, 0.015, 0.225, 0.155, 0.02], [0, 1.41, 0.0, 0.215, 0.13], [0, 1.49, 0.0, 0.1, 0.085], [0, 1.56, 0.015, 0.062, 0.066]]), n, col, { ...q, k: 5, tw: 3 });
  const H = o.head || [0, 0], hd = (Y) => [H[0] * (Y - 1.55), H[1] * (Y - 1.55) + 0.025], he = n > 11 ? [[1.53, 0.052, 0.056], [1.56, 0.066, 0.075], [1.6, 0.079, 0.094], [1.65, 0.088, 0.106], [1.7, 0.092, 0.111], [1.75, 0.086, 0.104], [1.785, 0.066, 0.08], [1.808, 0.036, 0.044], [1.815, 0.004, 0.004]] : [[1.54, 0.05, 0.056], [1.6, 0.08, 0.096], [1.69, 0.092, 0.11], [1.765, 0.074, 0.09], [1.805, 0.036, 0.044], [1.813, 0.004, 0.004]]; k.loft(R(he.map(([Y, a, b]) => [hd(Y)[0], Y, hd(Y)[1], a * (o.scarf ? 1.22 : 1) / w, b * (o.scarf ? 1.15 : 1) / w])), Math.max(6, n - 2), col, q);
  if (o.hat) k.loft(R([[hd(1.74)[0], 1.735, hd(1.74)[1], 0.15 / w, 0.16 / w], [hd(1.76)[0], 1.755, hd(1.76)[1], 0.105 / w, 0.12 / w], [hd(1.86)[0], 1.86, hd(1.86)[1], 0.09 / w, 0.1 / w], [hd(1.88)[0], 1.885, hd(1.88)[1], 0.004, 0.004]]), 7, col, q);
  const F = (X, Y, Z) => P([hd(Y)[0] + X, Y, hd(Y)[1] + Z]);
  if (o.beard) for (const a of [-1, 1]) k.limb(F(0, 1.615, 0.1), F(a * 0.062, 1.585, 0.076), 0.021 * s, 0.013 * s, 5, col, { ...q, cap: true });
  if (n > 11) { k.limb(F(0, 1.695, 0.1), F(0, 1.64, 0.122), 0.011 * s, 0.019 * s, 5, col, { ...q, cap: true }); for (const a of [-1, 1]) { k.limb(F(a * 0.012, 1.7, 0.104), F(a * 0.066, 1.695, 0.082), 0.013 * s, 0.01 * s, 4, col, { ...q, cap: true }); k.limb(F(a * 0.09, 1.69, 0), F(a * 0.09, 1.63, 0), 0.02 * s, 0.014 * s, 5, col, { ...q, cap: true }); } k.loft(R([[hd(1.6)[0], 1.57, hd(1.6)[1] - 0.03, 0.09 / w, 0.085 / w], [hd(1.66)[0], 1.66, hd(1.66)[1] - 0.025, 0.103 / w, 0.1 / w], [hd(1.73)[0], 1.73, hd(1.73)[1] - 0.035, 0.092 / w, 0.085 / w], [hd(1.76)[0], 1.76, hd(1.76)[1] - 0.04, 0.05 / w, 0.05 / w]]), 10, col, q); }
  if (hem > 0.1) for (const a of [-1, 1]) { const f = a > 0 ? st : -st, A = [a * 0.095, Math.max(hem, 0.55), f * 0.12], B = [a * 0.105, 0.09, f * 0.2]; k.limb(P(A), P(B), 0.095 * s, 0.062 * s, 6, col, q); if (k.q === 1) k.limb(P([B[0], 0.05, B[2] - 0.05]), P([B[0] + a * 0.03, 0.045, B[2] + 0.17]), 0.055 * s, 0.05 * s, 5, col, { ...q, cap: true }); }
  for (const a of ['l', 'r']) { const [E, D] = o[a] || REST[a], g = a === 'l' ? 1 : -1, S = [g * 0.175 * w, 1.375, 0]; k.limb(P(S), P(E), 0.082 * s, 0.066 * s, 6, col, n > 7 ? { ...q, cap: true } : q); k.limb(P(E), P(D), 0.068 * s, 0.046 * s, 6, col, { ...q, cap: true }); }
  o.prop?.(k, s, P, q, col); k.pop();
}
