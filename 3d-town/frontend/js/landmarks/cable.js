/**
 * Cable car «Парк — Павлово Поле» over Sarzhyn Yar: two stations, steel pylons, two lanes of rope, two-seat cabins of four colours.
 * Every station draws its half of the line, so the line is there whichever end is loaded; the cabins are placed by the clock and agree for all players.
 * Frame of the line: +z = along the rope away from the own station, x = +2 the cabins leave, x = -2 they arrive, y above the ground of the station.
 */
import * as THREE from 'three';
import { G, rail, turned, turnSolids, turnSup } from './park_common.js';
import { Part, COLORS } from './mover.js';
import { steps } from './parts.js';
import { text } from './letters.js';
import { bed } from './house.js';
const LEN = 223.36, X = 2, Z0 = -2.5, MID = LEN / 2, LOOP = 2 * LEN + 2 * Math.PI * X, N = 38, SPEED = 2.2, ROPE = 3.05, M = { s: 'metal' }, W = '#f1f3f3', GR = '#aab2b6', PY = 0.6;
// [metres from the wheel of the park station, height of the rope over the world zero, ground] — pylons
const PYL = [[16, 13.2, 6], [37, 17, 6], [59, 17.4, 5.8], [87, 16, 1.7], [115, 14.6, 0], [143, 14, 0], [171, 13.6, 0], [194, 12.8, 0.1], [210, 9.6, 2.5]];
const END = [[0, 6 + ROPE], [5.5, 6 + ROPE], ...PYL, [LEN - 5.5, 2.94 + ROPE], [LEN, 2.94 + ROPE]];
/** Height of the rope, s metres from the park station. */
function ropeY(s) { let i = 0; while (i < END.length - 2 && s > END[i + 1][0]) i++; const a = END[i], b = END[i + 1], L = b[0] - a[0], t = (s - a[0]) / L; return a[1] + (b[1] - a[1]) * t - (L > 12 ? L * 0.022 * 4 * t * (1 - t) : 0); }
/** side: park = true; turn = angle between the front of the record and the rope; y = ground of the record */
export function station({ park, turn, y, sign }) {
  const S = (z) => (park ? z - Z0 : LEN - (z - Z0)), pyl = PYL.filter(([s]) => (park ? s < MID : s >= MID)).map(([s, r, g]) => ({ z: (park ? s : LEN - s) + Z0, top: r - y, g: g - y }));
  const H1 = 5.2;
  function* build(P) {
    const { shell: k, core: c, fine: f } = P; k.g0 = c.g0 = f.g0 = 0.5; turned(P, turn);
    // platform, steps between the lanes, rails
    k.box(0, -0.9, 9, 9.4, 0, PY, '#b3aca2', { ...G, topS: 'tiles', top: '#b8b0a4' }); steps(k, 0, 3.8, 2.4, 4, PY); c.box(0, 3.76, 9.06, 0.12, PY - 0.1, PY + 0.01, '#f3b72f'); for (const s of [-1, 1]) { rail(P, [[s * 4.4, 3.7], [s * 4.4, -3.6]], PY); rail(P, [[s * 4.4, 3.7], [s * 3.1, 3.7]], PY); rail(P, [[s * 1.3, 3.8, PY], [s * 1.3, 5.2, 0]], PY, 0.95); bed(P, s * 2.55, 6.3, 1.6, 4.4, 0.4); } yield;
    // machine room with a mosaic wall of our own: sun, hills and cabins
    k.box(0, -5.1, 9, 2.6, 0, H1, '#efe9dc', { s: { f: 'plain', b: 'plain', l: 'plain', r: 'plain' }, glow: [1, 0.8] }); k.box(0, -5.1, 9.1, 2.7, 0, 0.7, '#8f8a86', { ...G, top: false }); c.box(-3.1, -3.77, 1.1, 0.08, PY, PY + 2.15, '#5b7f93', { s: 'metal' }); k.wall(0.6, -3.76, 4.1, -3.76, PY + 0.9, PY + 2.3, W, { s: 'curtain', n: 3, m: 1 }); c.box(2.35, -3.72, 3.7, 0.14, PY + 0.76, PY + 0.9, '#8a6a4a', { bot: true });
    mosaic(P); yield;
    // folded roof on slender posts
    for (const s of [-1, 1]) for (const z of [-3.2, 0.3, 3.3]) k.limb([s * 4.15, 0, z], [s * 4.0, H1, z], 0.17, 0.12, 6, W, { ...M, glow: [1, 0.8] }); k.box(0, -1, 10.2, 11.4, H1, H1 + 0.32, '#ffffff', { bot: '#e6dfd0', top: '#d9d6cf', glow: [0.95, 0.95] }); const n = 6, w = 10.2 / n;
    for (let i = 0; i < n; i++) { const a = -5.1 + i * w, b = a + w, m = a + w / 2, y0 = H1 + 0.32, y1 = y0 + 0.85, z0 = -6.7, z1 = 4.7, C = ['#e2483c', '#f3b72f', '#3f9b57', '#3b78c9'][i % 4]; k.quad([[a, y0, z1], [b, y0, z1], [m, y1, z1], [m, y1, z1]], C, { glow: [1, 1] }); k.quad([[b, y0, z0], [a, y0, z0], [m, y1, z0], [m, y1, z0]], C, { glow: [0.8, 0.8] }); k.quad([[a, y0, z0], [a, y0, z1], [m, y1, z1], [m, y1, z0]], '#e9e7e1', { s: 'metal', glow: [0.3, 0.3] }); k.quad([[b, y0, z1], [b, y0, z0], [m, y1, z0], [m, y1, z1]], '#dcdad4', { s: 'metal', glow: [0.3, 0.3] }); }
    k.box(0, 4.76, 8.2, 0.16, H1 - 0.5, H1 + 0.3, '#35618f', { bot: true, glow: [0.9, 0.9] }); text(c, 0, H1 - 0.33, 4.85, sign, 0.44, '#ffe9c4', { depth: 0.05, t: 0.17, gap: 0.28, s: 'lampN', sides: false }); for (const x of [-3, 0, 3]) for (const z of [-2, 1.8]) c.box(x, z, 0.5, 0.5, H1 - 0.06, H1 - 0.005, '#ffe9c4', { s: 'lampN', bot: true, top: false });
    // hub of the big wheel
    c.cyl(0, Z0, 0.3, 0.3, ROPE - 0.1, H1, 8, '#3b78c9', M); f.cyl(0, Z0, 0.55, 0.5, H1 - 0.9, H1 - 0.05, 8, GR, M); yield;
    for (const p of pyl) { pylon(P, p); yield; }
    // ropes of the own half
    const stops = [...new Set([0, ...END.map(([s]) => (park ? s : LEN - s)).filter((s) => s > 0 && s < MID)])].sort((a, b) => a - b).concat([MID]); for (let i = 0; i < stops.length - 1; i++) { const a = stops[i], b = stops[i + 1], m = b - a > 12 ? 3 : 1; for (let j = 0; j < m; j++) { const s0 = a + (b - a) * j / m, s1 = a + (b - a) * (j + 1) / m, h = (s) => ropeY(park ? s : LEN - s) - y; for (const x of [-X, X]) k.bar([x, h(s0), s0 + Z0], [x, h(s1), s1 + Z0], 0.07, '#4d5357', M); } }
    for (const q of [k, c, f]) q.pop();
  }
  function mosaic(P) {
    const { shell: k, core: c, fine: f } = P, z = -6.41; if (k.q < 1 && park) return; c.box(0, z - 0.02, 8.2, 0.06, 0.95, 4.85, '#5b87a8', { s: 'tiles', bot: true }); for (const q of [c, f]) q.push(0, 0, z - 0.05, Math.PI); const disc = (q, x, y0, r, m, col, e) => { for (let i = 0; i < m; i++) { const a = i / m * Math.PI * 2, b = (i + 1) / m * Math.PI * 2; q.quad([[x, y0, e], [x + Math.cos(a) * r, y0 + Math.sin(a) * r, e], [x + Math.cos(b) * r, y0 + Math.sin(b) * r, e], [x + Math.cos(b) * r, y0 + Math.sin(b) * r, e]], col, { s: 'tiles' }); } };
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2, r0 = 0.72, r1 = i % 2 ? 1.0 : 1.2, t = 0.13, p = (r, e) => [2.3 + Math.cos(a + e) * r, 3.55 + Math.sin(a + e) * r, 0.02]; f.quad([p(r0, -t), p(r1, 0), p(r1, 0), p(r0, t)].map((v) => v), i % 2 ? '#f3b72f' : '#e98a3a', { s: 'tiles' }); } disc(c, 2.3, 3.55, 0.62, 12, '#f6c94a', 0.03);
    for (const [pts, col, e] of [[[-4, 2.2, -2.4, 3.2, -0.6, 2.4, 1.2, 2.9, 4, 2.0], '#6fae6a', 0.035], [[-4, 1.7, -1.8, 2.1, 0.6, 1.6, 2.6, 2.1, 4, 1.5], '#3f8a55', 0.05]]) for (let i = 0; i < pts.length - 2; i += 2) c.quad([[pts[i], 1.0, e], [pts[i + 2], 1.0, e], [pts[i + 2], pts[i + 3], e], [pts[i], pts[i + 1], e]], col, { s: 'tiles' });
    c.quad([[-4, 4.06, 0.06], [4, 4.56, 0.06], [4, 4.62, 0.06], [-4, 4.12, 0.06]], '#f4efe2', {}); for (const [x, col] of [[-2.9, '#e2483c'], [-0.9, '#f3b72f'], [1.0, '#3b78c9']]) { const y0 = 4.1 + (x + 4) * 0.0625; f.box(x, 0.06, 0.05, 0.03, y0 - 0.35, y0, '#f4efe2'); c.box(x, 0.06, 0.66, 0.06, y0 - 0.95, y0 - 0.35, col, { bot: true }); f.box(x, 0.1, 0.44, 0.04, y0 - 0.62, y0 - 0.42, '#dff0f5'); } for (const q of [c, f]) q.pop();
  }
  function pylon(P, { z, top, g }) { const { shell: k, core: c, fine: f } = P, o = { ...M, glow: [0.9, 0.6] }; k.box(0, z, 1.5, 1.5, g - 0.6, g + 0.35, '#9a9894', { ...G, topS: 'granite' }); k.limb([0, g + 0.3, z], [0, top + 0.25, z], 0.38, 0.22, 8, W, o); k.bar([-X - 0.5, top + 0.32, z], [X + 0.5, top + 0.32, z], 0.26, W, o); for (const s of [-1, 1]) { c.bar([0, top - 0.9, z], [s * (X - 0.3), top + 0.25, z], 0.14, W, o); k.box(s * (X + 0.32), z, 0.1, 2.3, top - 0.05, top + 0.18, '#f3b72f', { bot: true }); for (let i = 0; i < 4; i++) f.at(s * (X + 0.18), 0, z - 0.9 + i * 0.6, 0, (q) => q.limb([-0.1, top - 0.14, 0], [0.16, top - 0.14, 0], 0.15, 0.15, 7, '#4d5357', M)); } for (let i = 0; i < Math.floor((top - g - 2) / 0.45); i++) f.box(0, z + 0.42, 0.42, 0.04, g + 2 + i * 0.45, g + 2.04 + i * 0.45, GR, M); for (const s of [-1, 1]) f.bar([s * 0.22, g + 2, z + 0.42], [s * 0.22, top, z + 0.36], 0.04, GR, M); }
  function extra(host) {
    const g = new THREE.Group(); g.rotation.y = turn; host.parent.add(g); const h = { ...host, parent: g };
    const wheel = new Part(h, 'cable-wheel', ({ shell: k, core: c }) => { k.g0 = c.g0 = 0.5; for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2, b = (i + 1) / 16 * Math.PI * 2; (i % 2 ? k : k).bar([Math.sin(a) * X, 0, Math.cos(a) * X], [Math.sin(b) * X, 0, Math.cos(b) * X], 0.16, '#3b78c9', M); if (i % 2 === 0) c.bar([0, 0, 0], [Math.sin(a) * X, 0, Math.cos(a) * X], 0.12, '#f1f3f3', M); } }); wheel.mesh.position.set(0, ROPE, Z0);
    const cab = new Part(h, 'cable-cabins', ({ shell: k, core: c, fine: f }) => {
      k.g0 = c.g0 = f.g0 = 0.5; const r = (w, d, z = 0) => [[-w, z - d], [w, z - d], [w, z + d], [-w, z + d]], C = '#ffffff', y = -2.35; k.taper(r(0.42, 0.34), y, r(0.56, 0.5), y + 0.3, C, { top: false, bot: true }); k.taper(r(0.56, 0.5), y + 0.3, r(0.6, 0.54), y + 0.82, C, { top: '#5a4a3e' }); k.taper(r(0.62, 0.58), y + 1.72, r(0.3, 0.28), y + 1.95, C, { bot: '#e6dfd0' });
      for (const s of [-1, 1]) for (const t of [-1, 1]) (t < 0 ? k : c).bar([s * 0.56, y + 0.8, t * 0.5], [s * 0.56, y + 1.74, t * 0.5], 0.06, '#f4f6f6', M); c.box(0, -0.42, 0.98, 0.1, y + 0.82, y + 1.35, '#8a6a4a'); f.box(0, 0.5, 1.1, 0.05, y + 0.98, y + 1.03, '#f4f6f6', { ...M, bot: true }); k.bar([0, y + 1.9, 0], [0, 0, 0], 0.08, '#8d9498', M); c.box(0, 0, 0.16, 0.5, -0.08, 0.1, '#4d5357', { ...M, bot: true }); f.box(0, 0, 0.3, 0.3, y + 1.66, y + 1.72, '#ffe2b0', { s: 'lampW', bot: true });
    }, 24);
    const m = new THREE.Matrix4(), e = new THREE.Euler(), q = new THREE.Quaternion(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1); for (let i = 0; i < 24; i++) cab.mesh.setColorAt(i, COLORS[0]); let last = 1;
    const place = () => {
      const t = (Date.now() / 1000 * SPEED) % LOOP; wheel.mesh.rotation.y = -(Date.now() / 1000 * SPEED / X) % (Math.PI * 2) * 1; let n = 0;
      for (let i = 0; i < N; i++) { let u = (t + i * LOOP / N + (park ? 0 : LOOP / 2)) % LOOP, x, z, a, s; if (u <= LEN) { x = X; s = u; a = 0; } else if (u < LEN + Math.PI * X) continue; else if (u < 2 * LEN + Math.PI * X) { x = -X; s = 2 * LEN + Math.PI * X - u; a = Math.PI; } else { a = (u - 2 * LEN - Math.PI * X) / X + Math.PI; x = Math.cos(a) * X; z = -Math.abs(Math.sin(a)) * X; s = 0; } if (s > MID) continue; if (n >= 24) break; p.set(x, ropeY(park ? s : LEN - s) - y, (z ?? s) + Z0); q.setFromEuler(e.set(0, a, 0)); cab.mesh.setMatrixAt(n, m.compose(p, q, one)); cab.mesh.setColorAt(n++, COLORS[i % 4]); }
      cab.mesh.count = n; cab.mesh.instanceMatrix.needsUpdate = true; cab.mesh.instanceColor.needsUpdate = true;
    }; place();
    return { update(dt, d) { wheel.lod(d); cab.lod(d); if (d < 130 || (last += dt) > 0.1) { last = 0; place(); } }, setQuality(v) { wheel.setQuality(v); cab.setQuality(v); }, dispose() { wheel.dispose(); cab.dispose(); host.parent.remove(g); } };
  }
  const solids = () => turnSolids([[0, -5.1, 4.5, 1.3, 0, 0, H1], ...[-1, 1].flatMap((s) => [...[-3.2, 0.3, 3.3].map((z) => [s * 4.1, z, 0.16, 0.16, 0, 0, H1]), [s * 4.4, 0, 0.06, 3.7, 0, 0, PY + 1], [s * 3.75, 3.72, 0.65, 0.06, 0, 0, PY + 1], [s * 2.55, 6.3, 0.8, 2.2, 0, 0, 0.4]]), ...pyl.map(({ z, top, g }) => [0, z, 0.75, 0.75, 0, g - 0.3, Math.min(top, g + 4)])], turn);
  const supports = () => turnSup([{ kind: 'flat', x: 0, z: -0.9, hw: 4.5, hd: 4.7, y: PY }, { kind: 'ramp', x: 0, z: 4.5, hw: 1.2, hd: 0.7, y: PY, y1: 0 }], turn);
  return { build, extra, solids, supports, doors: [], lamps: [{ pos: [0, 4.6, 0.5], color: '#ffe6bd', intensity: 40, range: 13 }], light: { by: 'none', flood: [1, 0.93, 0.8], power: 0.9 } };
}
