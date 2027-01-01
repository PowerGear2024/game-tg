/** Building parts shared by the classical and Stalin-era landmarks. P = {shell, core, fine} kits; every helper takes local coordinates. */
export const rad = Math.PI / 180, ROOF = '#5b6067', DARK = '#3f4247';
export const mix = (a, b, t) => { const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)), x = p(a), y = p(b); return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join(''); };
/** Same turn and move for all three kits. */
export function at(P, x, y, z, rot, fn) { const k = [P.shell, P.core, P.fine]; k.forEach((q) => q.push(x, y, z, rot)); fn(P); k.forEach((q) => q.pop()); }

/**
 * A storeyed block: plinth, ground floor, storeys, cornice, parapet.
 * o = { fl, fh, col, base, baseS, s (storeys style), topS (style of the last storey), bay, nf, ns, hide:'fblr', plinth, cor (cornice overhang), par (parapet), down (light from the cornice), roof, belt }
 * returns the height of the roof edge
 */
export function block(P, x, z, w, d, o) {
  const { shell: k, core: c, fine: f } = P, fh = o.fh || 2.6, pl = o.plinth ?? 0.8, gf = o.gf || fh * 1.15, col = o.col, hide = o.hide || '', top = pl + gf + (o.fl - 1) * fh, tr = o.trim || mix(col, '#ffffff', 0.35);
  const side = (s) => ({ f: hide.includes('f') ? false : s, b: hide.includes('b') ? false : s, l: hide.includes('l') ? false : s, r: hide.includes('r') ? false : s }), cm = { nf: o.nf, ns: o.ns, bay: o.bay || 2.4, fh, pad: o.pad || 0 };
  k.box(x, z, w + 0.16, d + 0.16, 0, pl, o.stone || '#6d5f58', { s: 'granite', top: false }); k.box(x, z, w, d, pl, pl + gf, o.base || col, { ...cm, s: side(o.baseS || o.s || 'st'), m: 1, top: false, glow: o.up ? [1, 0.75] : [0, 0] });
  const last = o.topS ? 1 : 0, y1 = pl + gf, y2 = top - last * fh, ys = o.down ? Math.max(y1, y2 - fh * 3) : y2; if (ys > y1) k.box(x, z, w, d, y1, ys, col, { ...cm, s: side(o.s || 'st'), top: false, glow: o.up ? [0.75, 0.1] : o.down ? [0, 0.12] : [0, 0] });
  if (y2 > ys) k.box(x, z, w, d, ys, y2, col, { ...cm, s: side(o.s || 'st'), top: false, glow: [0.12, last ? 0.8 : 1] }); if (last) k.box(x, z, w, d, y2, top, col, { ...cm, s: side(o.topS), top: false, glow: o.down ? [0.8, 1] : [0, 0] });
  const co = o.cor ?? 0.45, par = o.par ?? 0.6; k.box(x, z, w, d, top, top + 0.35 + par, tr, { top: o.roof || ROOF }); if (co) { k.box(x, z, w + co * 2, d + co * 2, top + 0.12, top + 0.42, tr, { bot: mix(col, '#40342a', 0.45) }); c.box(x, z, w + co, d + co, top - 0.16, top + 0.12, tr, { bot: mix(col, '#40342a', 0.35), top: false }); }
  c.box(x, z, w + 0.12, d + 0.12, top + 0.27 + par, top + 0.37 + par, tr, { top: false, bot: false }); c.box(x, z, w - 0.5, d - 0.5, top + 0.2, top + 0.36 + par, o.roof || ROOF, { s: side(false), top: o.roof || ROOF });
  if (o.belt !== false) c.box(x, z, w + 0.2, d + 0.2, pl + gf - 0.12, pl + gf + 0.14, tr, { bot: mix(col, '#40342a', 0.4) }); if (last) c.box(x, z, w + 0.18, d + 0.18, y2 - 0.1, y2 + 0.12, tr, { bot: mix(col, '#40342a', 0.4) });
  if (co && !o.plain) { const n = Math.round(w / 0.9), m = Math.round(d / 0.9); for (let i = 0; i <= n; i++) if (!hide.includes('f')) f.box(x - w / 2 + i * w / n, z + d / 2 + co * 0.72, 0.2, co * 0.5, top - 0.16, top + 0.12, tr, { top: false, s: { f: 'plain', b: false, l: 'plain', r: 'plain' }, bot: true }); }
  return top + 0.35 + par;
}
/** Classical column: base, shaft with a slight swelling, capital. */
export function column(k, x, z, r, y0, y1, col, o = {}) {
  const h = y1 - y0, n = o.n || 10; if (k.far) { k.cyl(x, z, r, r * 0.9, y0, y1, n, col, { top: false, glow: o.glow }); return; } if (o.sq) { k.box(x, z, r * 2, r * 2, y0, y1, col, { top: false, glow: o.glow }); k.box(x, z, r * 2.5, r * 2.5, y0, y0 + r * 0.7, col, { glow: o.glow }); k.box(x, z, r * 2.6, r * 2.6, y1 - r * 0.7, y1, col, { bot: true }); return; }
  if (o.lite || k.q < 1) { const g = o.glow || [0, 0], p = { top: false, glow: [g[0], g[0]] }; if (k.q === 1) k.box(x, z, r * 2.6, r * 2.6, y0, y0 + r * 0.8, col, { glow: [g[0], g[0]] }); k.cyl(x, z, r, r * 0.86, k.q === 1 ? y0 + r * 0.8 : y0, y1 - r * 0.9, n, col, { top: false, glow: g }); k.box(x, z, r * 2.5, r * 2.5, y1 - r * 0.9, y1, col, { ...p, glow: [g[1], g[1]], bot: true }); return; }
  k.box(x, z, r * 2.7, r * 2.7, y0, y0 + r * 0.5, col, { glow: o.glow }); k.lathe(x, z, [[r * 1.22, y0 + r * 0.5], [r * 1.22, y0 + r * 0.8], [r, y0 + r * 1.05], [r * 0.99, y0 + h * 0.35], [r * 0.84, y1 - r * 1.5], [r * 1.0, y1 - r * 1.3], [r * 0.9, y1 - r * 1.2], [r * 1.3, y1 - r * 0.4]], n, col, { glow: o.glow ? o.glow[0] * 0.8 : 0 }); k.box(x, z, r * 2.8, r * 2.8, y1 - r * 0.42, y1, col, { bot: true });
}
/** Balcony with a slab, brackets and a railing; faces +z from the wall at z. */
export function balcony(P, x, z, w, d, y, col, o = {}) {
  const { core: c, fine: f } = P; c.box(x, z + d / 2, w, d, y - 0.18, y, col, { bot: true }); if (o.solid) { c.box(x, z + d - 0.05, w, 0.12, y, y + 0.85, o.solid, { s: { f: 'plain', b: 'plain', l: 'plain', r: 'plain' } }); for (const s of [-1, 1]) c.box(x + s * (w / 2 - 0.05), z + d / 2, 0.1, d, y, y + 0.85, o.solid); return; }
  const m = o.rail || '#4b4a48', q = { s: 'metal' }; c.bar([x - w / 2, y + 0.9, z + d - 0.05], [x + w / 2, y + 0.9, z + d - 0.05], 0.07, m, q); for (const s of [-1, 1]) c.bar([x + s * (w / 2 - 0.04), y + 0.9, z], [x + s * (w / 2 - 0.04), y + 0.9, z + d], 0.07, m, q);
  const n = Math.max(3, Math.round(w / 0.32)); for (let i = 0; i <= n; i++) f.bar([x - w / 2 + 0.04 + i * (w - 0.08) / n, y, z + d - 0.05], [x - w / 2 + 0.04 + i * (w - 0.08) / n, y + 0.88, z + d - 0.05], 0.035, m, q);
}
/** Row of small turned posts between y and y+h along x, facing +z. */
export function balustrade(P, x0, x1, z, y, h, col, step = 0.42) {
  const { core: c, fine: f } = P, w = x1 - x0, m = (x0 + x1) / 2; c.box(m, z, w, 0.3, y + h - 0.14, y + h, col, { bot: true }); c.box(m, z, w, 0.3, y, y + 0.12, col); const n = Math.max(1, Math.round(w / 3.2)); for (let i = 0; i <= n; i++) c.box(x0 + i * w / n, z, 0.42, 0.4, y, y + h + 0.06, col);
  const k = Math.round(w / step); for (let i = 0; i < k; i++) { const x = x0 + (i + 0.5) * w / k; f.box(x, z, 0.13, 0.13, y + 0.1, y + h - 0.12, col, { top: false }); }
}
/** Steps going down towards +z; the top step ends at z. */
export function steps(k, x, z, w, n, y, col = '#a59d97', o = {}) { if (k.far) { const g = Math.ceil(n / 4), L = n * 0.34 / g; for (let i = 0; i < g; i++) k.box(x, z + (i + 1) * L / 2, w + (o.wide || 0) * (i + 1) * n / g, (i + 1) * L, y - (i + 1) * y / g, y - i * y / g, col, { s: 'granite' }); return; } const h = y / n; for (let i = 0; i < n; i++) k.box(x, z + (i + 1) * 0.17, w + (o.wide || 0) * i, (i + 1) * 0.34, y - (i + 1) * h, y - i * h, col, { s: 'granite', topS: 'granite' }); }
/** Door leaf with a frame and a lantern on both sides. */
export function door(P, x, z, w, h, y, trim, o = {}) {
  const { shell: k, core: c } = P; k.wall(x - w / 2, z + 0.03, x + w / 2, z + 0.03, y, y + h, '#6b4a30', { s: o.s || 'door', n: 1, m: 1 }); for (const s of [-1, 1]) c.box(x + s * (w / 2 + 0.14), z + 0.08, 0.3, 0.2, y, y + h + 0.1, trim, { top: false }); c.box(x, z + 0.12, w + 0.8, 0.32, y + h + 0.08, y + h + 0.36, trim, { bot: true });
  if (o.lamps !== false) for (const s of [-1, 1]) lantern(P, x + s * (w / 2 + 0.75), y + h * 0.72, z);
}
export function lantern(P, x, y, z, s = 1) { const { core: c, fine: f } = P; c.box(x, z + 0.26 * s, 0.2 * s, 0.2 * s, y, y + 0.34 * s, '#ffe2b0', { s: 'lampW', bot: true }); f.box(x, z + 0.26 * s, 0.28 * s, 0.28 * s, y + 0.34 * s, y + 0.42 * s, '#33302c', { bot: true, s: 'metal' }); f.bar([x, y + 0.38 * s, z], [x, y + 0.38 * s, z + 0.3 * s], 0.05, '#33302c', { s: 'metal' }); }
/** Vents, chimneys, a lift house: life on a flat roof. */
export function roofBits(P, x, z, w, d, y, seed = 1) {
  const { core: c, fine: f } = P, r = (i) => { const v = Math.sin(seed * 12.9 + i * 78.2) * 43758.5; return v - Math.floor(v); }; c.box(x + (r(1) - 0.5) * w * 0.4, z - d * 0.12, 2.2, 1.8, y, y + 1.7, '#a8a298', { top: DARK });
  for (let i = 0; i < Math.min(5, w / 5); i++) { const X = x + (r(i + 3) - 0.5) * w * 0.8, Z = z + (r(i + 9) - 0.5) * d * 0.55; if (i % 2) f.cyl(X, Z, 0.16, 0.16, y, y + 1, 6, '#7f8388', { s: 'metal' }); else f.box(X, Z, 0.9, 0.6, y, y + 0.9, '#9c8f82', { top: DARK }); }
}
/** Flag pole with the state flag, cloth slightly waved. */
export function flag(P, x, y, z, h = 4, cols = ['#2f62c0', '#f2cb3a']) {
  const { shell: k } = P; k.bar([x, y, z], [x, y + h, z], 0.09, '#c9ccd1', { s: 'metal' }); const n = 5, L = 2.4, H = 1.5; for (let i = 0; i < n; i++) { const a = i / n, b = (i + 1) / n, za = Math.sin(a * 5) * 0.16 * a, zb = Math.sin(b * 5) * 0.16 * b; cols.forEach((col, j) => { const y1 = y + h - 0.1 - j * H / 2, y0 = y1 - H / 2, A = [x + a * L, y0 - a * 0.12, z + za], B = [x + b * L, y0 - b * 0.12, z + zb], C = [x + b * L, y1 - b * 0.12, z + zb], D = [x + a * L, y1 - a * 0.12, z + za]; k.quad([A, B, C, D], col); k.quad([B, A, D, C], col); }); }
}
