/** Ferris wheel of the Central Park (2012, 55 m in reality, 30 m here): white steel, closed cabins, a slow turn, ribbons of light in the evening. Drawn in the x,y plane, front +z; turned by T so that the front looks to the alley (local +x of the record). */
import * as THREE from 'three';
import { G, rail, booth, turned, turnSolids, turnSup } from './park_common.js';
import { Part, COLORS } from './mover.js';
import { steps } from './parts.js';
import { text } from './letters.js';
import { bed } from './house.js';
const W = '#f1f3f3', GR = '#c3c9cc', Y = 16.7, R = 13.2, N = 24, PY = 0.9, D = 0.85, TAU = Math.PI * 2, T = Math.PI / 2, M = { s: 'metal' };
export function* build(P) {
  const { shell: k, core: c, fine: f } = P; k.g0 = c.g0 = f.g0 = 0.5; turned(P, T); k.flat([[-14.5, -4.4], [14.5, -4.4], [14.5, 6.2], [-14.5, 6.2]], 0.045, '#b6ada4', { s: 'tiles' });
  // two frames: each four tapering legs, tied by rungs
  for (const s of [-1, 1]) { const z0 = s * 2.75, z1 = s * 1.75; for (const d of [-1, 1]) { const a = [d * 7.6, 0.3, z0], b = [d * 0.35, Y, z1]; k.limb(a, b, 0.42, 0.27, 6, W, { ...M, glow: [1, 0.6] }); c.limb([d * 3.1, 0.3, z0 + s * 0.35], [d * 0.2, Y - 1.2, z1], 0.24, 0.18, 6, W, { ...M, glow: [0.9, 0.5] }); k.box(d * 7.6, z0, 1.7, 1.5, 0, 0.5, '#9a9894', { ...G, topS: 'granite' }); c.box(d * 3.1, z0 + s * 0.35, 1, 0.9, 0, 0.45, '#9a9894', { ...G, topS: 'granite' }); }
    for (const t of [0.3, 0.55, 0.78]) { const x = 7.6 + (0.35 - 7.6) * t, y = 0.3 + (Y - 0.3) * t, z = z0 + (z1 - z0) * t; (t === 0.55 ? k : c).bar([-x, y, z], [x, y, z], 0.22, GR, { ...M, glow: [0.7, 0.7] }); } f.bar([-5.4, 5.3, s * 2.43], [2.35 + 1.1, 9.3, s * 2.2], 0.12, GR, M); f.bar([5.4, 5.3, s * 2.43], [-3.45, 9.3, s * 2.2], 0.12, GR, M); } yield;
  k.limb([0, Y, -2.3], [0, Y, 2.3], 0.62, 0.62, 10, GR, { ...M, glow: [0.8, 0.8] }); for (const s of [-1, 1]) { const q = []; for (let i = 0; i < 12; i++) { const a = i / 12 * TAU, b = (i + 1) / 12 * TAU, p = (t) => [Math.cos(t) * 0.62, Y + Math.sin(t) * 0.62, s * 2.31]; k.quad(s > 0 ? [[0, Y, 2.31], p(a), p(b), p(b)] : [[0, Y, -2.31], p(b), p(a), p(a)], '#e2483c', { glow: [1, 1] }); } }
  // platform under the lowest cabin, steps from the alley, fence, booth, name
  k.box(0, 0.9, 10, 4.8, 0, PY, '#b3aca2', { ...G, top: '#a39a90', topS: 'tiles' }); steps(k, 0, 3.3, 4, 5, PY); c.box(0, 3.24, 10.06, 0.14, PY - 0.12, PY + 0.01, '#e2483c'); rail(P, [[-5, 3.2], [-2.05, 3.2]], PY); rail(P, [[2.05, 3.2], [5, 3.2]], PY); for (const s of [-1, 1]) { rail(P, [[s * 5, 3.2], [s * 5, -1.4]], PY); rail(P, [[s * 2.1, 3.25, PY], [s * 2.1, 5.0, 0]], PY); } rail(P, [[-5, -1.4], [5, -1.4]], PY); yield;
  booth(P, -7.4, 4.5, 0.25, '#3b78c9', '#e2483c'); for (const s of [-1, 1]) { k.box(s * 2.85, 5.15, 0.3, 0.3, 0, 3.5, W, { ...M, glow: [1, 1] }); c.box(s * 2.85, 5.15, 0.4, 0.4, 3.5, 3.75, '#ffe9c4', { s: 'lampN' }); } k.box(0, 5.15, 5.42, 0.24, 2.75, 3.5, '#35618f', { bot: true, glow: [0.9, 0.9] }); text(c, 0, 2.93, 5.28, 'ОГЛЯДОВЕ КОЛЕСО', 0.34, '#ffe9c4', { depth: 0.05, t: 0.17, gap: 0.28, s: 'lampN', sides: false }); bed(P, 7.6, 4.9, 3.4, 1.2, 0.4); for (const q of [k, c, f]) q.pop();
}
export function extra(host0) {
  const g = new THREE.Group(), host = { ...host0, parent: g }; g.rotation.y = T; host0.parent.add(g); g.updateMatrixWorld(true);
  // turning part: two rims, spokes, ties, light ribbons
  const rot = new Part(host, 'wheel-rim', ({ shell: k, core: c, fine: f }) => {
    k.g0 = c.g0 = f.g0 = 0.5; const p = (i, r, z) => { const a = i / N * TAU; return [Math.sin(a) * r, Math.cos(a) * r, z]; };
    for (const s of [-1, 1]) for (let i = 0; i < N; i++) { k.bar(p(i, R, s * D), p(i + 1, R, s * D), 0.24, W, M); c.bar(p(i, R - 1.5, s * D), p(i + 1, R - 1.5, s * D), 0.13, W, M); f.bar(p(i, R - 1.5, s * D), p(i + 1, R, s * D), 0.09, GR, M); f.bar(p(i + 1, R - 1.5, s * D), p(i, R, s * D), 0.09, GR, M); (i % 2 ? c : k).bar(p(i, 0.5, s * (D + 0.45)), p(i, R, s * D), 0.1, GR, M);
      const a = p(i + 0.06, R - 0.1, s * (D + 0.13)), b = p(i + 0.94, R - 0.1, s * (D + 0.13)), d = p(i + 0.94, R + 0.1, s * (D + 0.13)), e = p(i + 0.06, R + 0.1, s * (D + 0.13)); k.quad(s > 0 ? [a, b, d, e] : [b, a, e, d], '#fff2d8', { s: ['lampN', 'lampC', 'lampN', 'lampR'][i % 4] }); if (i % 2 === 0) { const g = p(i, 4, s * (D + 0.4)), h = p(i, R - 1.8, s * (D + 0.16)); c.bar(g, h, 0.05, '#eef6ff', { s: 'lampC' }); } }
    for (let i = 0; i < N; i++) { c.bar(p(i, R, -D), p(i, R, D), 0.16, GR, M); c.bar(p(i, R - 1.5, -D), p(i, R - 1.5, D), 0.1, GR, M); }
  });
  const cab = new Part(host, 'wheel-cabins', ({ shell: k, core: c, fine: f }) => {
    k.g0 = c.g0 = f.g0 = 0.6; const q = (w, d) => [[-w, -d], [w, -d], [w, d], [-w, d]], C = '#ffffff', GL = '#5f7f8d', y = -2.35; k.taper(q(0.5, 0.45), y, q(0.72, 0.62), y + 0.28, C, { top: false, bot: true }); k.taper(q(0.72, 0.62), y + 0.28, q(0.74, 0.64), y + 0.78, C, { top: false }); k.taper(q(0.72, 0.62), y + 0.78, q(0.68, 0.58), y + 1.48, GL, { s: 'metal', top: false, glow: [0.9, 0.9] }); k.taper(q(0.78, 0.68), y + 1.48, q(0.42, 0.36), y + 1.78, C, { bot: true });
    for (const s of [-1, 1]) { for (const t of [-1, 1]) c.bar([s * 0.71, y + 0.76, t * 0.61], [s * 0.67, y + 1.5, t * 0.57], 0.08, C); k.bar([0, y + 1.7, s * 0.3], [0, 0, s * (D - 0.06)], 0.08, '#8d9498', M); f.box(0, s * 0.64, 0.05, 0.05, y + 0.3, y + 1.48, C, { top: false }); } c.box(0, 0, 0.3, 0.3, y + 1.4, y + 1.46, '#ffe2b0', { s: 'lampW', bot: true }); f.box(0, 0, 1.0, 0.9, y + 0.5, y + 0.6, '#8a6a4a');
  }, N);
  rot.mesh.position.set(0, Y, 0); for (let i = 0; i < N; i++) cab.mesh.setColorAt(i, COLORS[i % 4]); const m = new THREE.Matrix4(); let a = 0, last = 1;
  const place = () => { rot.mesh.rotation.z = -a; for (let i = 0; i < N; i++) { const t = a + i / N * TAU; cab.mesh.setMatrixAt(i, m.makeTranslation(Math.sin(t) * R, Y + Math.cos(t) * R, 0)); } cab.mesh.instanceMatrix.needsUpdate = true; }; place();
  return { update(dt, d) { a = (a + dt * 0.04) % TAU; rot.lod(d); cab.lod(d); if (d < 130 || (last += dt) > 0.1) { last = 0; place(); } }, setQuality(q) { rot.setQuality(q); cab.setQuality(q); }, dispose() { rot.dispose(); cab.dispose(); host0.parent.remove(g); } };
}
export const solids = () => turnSolids([...[-1, 1].flatMap((s) => [-1, 1].flatMap((d) => [[d * 7.6, s * 2.75, 0.85, 0.75, 0, 0, 3.5], [d * 3.1, s * 3.1, 0.5, 0.45, 0, 0, 2.2]])), [-7.4, 4.5, 0.95, 0.85, 0.25, 0, 2.6], [7.6, 4.9, 1.7, 0.6, 0, 0, 0.4], ...[-1, 1].flatMap((s) => [[s * 2.85, 5.15, 0.15, 0.15, 0, 0, 3.7], [s * 5, 0.9, 0.08, 2.4, 0, 0, PY + 1], [s * 3.55, 3.24, 1.5, 0.08, 0, 0, PY + 1]]), [0, -1.45, 5, 0.08, 0, 0, PY + 1]], T);
export const supports = () => turnSup([{ kind: 'flat', x: 0, z: 0.9, hw: 5, hd: 2.4, y: PY }, { kind: 'ramp', x: 0, z: 4.15, hw: 2, hd: 0.85, y: PY, y1: 0 }, { kind: 'flat', x: 0, z: -1, hw: 14.5, hd: 3.4, y: 0.05 }], T);
export const doors = [];
export const lamps = [{ pos: [0, 4.2, 4.6], color: '#ffe0b0', intensity: 34, range: 14 }, { pos: [0, 9, 0], color: '#d6e6ff', intensity: 40, range: 20 }];
export const light = { by: 'none', flood: [0.92, 0.95, 1.0], power: 0.8 };
