/** Shared by the attractions of the Central Park. */
export const G = { s: 'granite' };
/** Steel handrail: posts and two rails through the points [x, z] at floor height y. */
export function rail(P, pts, y, h = 1.0, col = '#e8ebec', o = {}) { const { core: c, fine: f } = P, m = { s: 'metal' }; for (let i = 0; i < pts.length - 1; i++) { const [a, b] = [pts[i], pts[i + 1]], y0 = a[2] ?? y, y1 = b[2] ?? y, L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(L / 1.4)); c.bar([a[0], y0 + h, a[1]], [b[0], y1 + h, b[1]], 0.07, col, m); f.bar([a[0], y0 + h * 0.5, a[1]], [b[0], y1 + h * 0.5, b[1]], 0.04, col, m); for (let j = 0; j <= n; j++) { const t = j / n; (o.k || f).box(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, 0.06, 0.06, y0 + (y1 - y0) * t, y0 + (y1 - y0) * t + h, col, { ...m, top: false }); } } }
/** Ticket kiosk, front +z. */
export function booth(P, x, z, rot, col, roof) { const { shell: k, core: c } = P; for (const q of [P.shell, P.core, P.fine]) q.push(x, 0, z, rot); k.box(0, 0, 1.9, 1.7, 0, 1.0, col, { top: false }); k.box(0, 0, 1.9, 1.7, 1.0, 2.25, '#f4f1e8', { s: { f: 'curtain', b: 'plain', l: 'curtain', r: 'curtain' }, nf: 1, ns: 1, m: 1, top: false }); k.box(0, 0.1, 2.3, 2.2, 2.25, 2.45, roof, { bot: '#8f8a80', top: roof }); c.taper([[-1.1, -0.95], [1.1, -0.95], [1.1, 1.15], [-1.1, 1.15]], 2.45, [[-0.2, -0.1], [0.2, -0.1], [0.2, 0.3], [-0.2, 0.3]], 2.95, roof); c.box(0, 0.95, 1.5, 0.3, 0.96, 1.04, '#8a6a4a', { bot: true }); c.box(0, 0.98, 0.9, 0.06, 2.0, 2.2, '#ffe2b0', { s: 'lampW', bot: true }); for (const q of [P.shell, P.core, P.fine]) q.pop(); }
/** Draw (and describe) a whole landmark turned by rot inside its record; pop the three kits at the end. */
export const turned = (P, rot) => { for (const q of [P.shell, P.core, P.fine]) q.push(0, 0, 0, rot); };
const spin = (x, z, r) => { const c = Math.cos(r), s = Math.sin(r); return [x * c + z * s, z * c - x * s]; };
export const turnSolids = (L, r) => L.map(([x, z, hw, hd, t, y0, y1]) => [...spin(x, z, r), hw, hd, t + r, y0, y1]);
export const turnSup = (L, r) => L.map((s) => { const [x, z] = spin(s.x, s.z, r); return { ...s, x, z, rot: (s.rot || 0) + r }; });
