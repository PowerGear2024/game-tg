/** Modern hotel by the square (2012): eleven storeys of sea-green mirror glass in a light stone frame. Front +z. */
import { roofBits, steps } from './parts.js';
import { sign } from './hotel.js';
export function* build(P) {
  const { shell: k, core: c, fine: f } = P, S = '#d8d2c6', G = '#3f8f96', H = 32, w = 26, d = 16;
  k.box(0, 0, w + 0.2, d + 0.2, 0, 0.5, '#5d5a58', { s: 'granite', top: false }); k.box(-10, 0, 6, d, 0.5, H - 2, S, { s: { f: 'slit', b: 'white', l: 'white', r: false }, bay: 2, fh: 2.85, top: '#5b6067', glow: [0.8, 0.1] }); k.box(10.5, -1, 5, d - 2, 0.5, H - 5, S, { s: { f: 'slit', b: 'white', l: false, r: 'white' }, bay: 2, fh: 2.85, top: '#5b6067', glow: [0.8, 0.1] });
  // glass body with a bowed front
  const n = 8, pts = []; for (let i = 0; i <= n; i++) { const x = -7 + i * 15 / n; pts.push([x, d / 2 + 0.3 + Math.sin(i / n * Math.PI) * 1.9]); } for (let i = 0; i < n; i++) k.wall(...pts[i], ...pts[i + 1], 4, H, G, { s: 'curtain', n: 1, m: 10, glow: [0.15, 0.4] }); k.wall(8, d / 2 + 0.3, 8, -d / 2, 0.5, H, G, { s: 'curtain', bay: 1.9, m: 11 }); k.wall(-7, -d / 2, -7, d / 2 + 0.3, H - 2, H, G, { s: 'curtain', bay: 1.9, m: 1 }); k.wall(8, -d / 2, -7, -d / 2, 0.5, H, S, { s: 'white', bay: 2.2, m: 11 }); k.flat([...pts, [8, -d / 2], [-7, -d / 2]], H, '#5b6067');
  for (let i = 0; i < n; i++) { k.wall(...pts[i], ...pts[i + 1], 0.5, 4, S, { s: 'shop', n: 1, m: 1 }); const m = [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2], a = Math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0]), l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]); c.push(m[0], 0, m[1], -a); for (const y of [4, H - 0.2]) c.box(0, 0.1, l + 0.1, 0.5, y - 0.2, y + 0.25, S, { bot: true }); f.box(-l / 2, 0.06, 0.1, 0.16, 4.2, H - 0.3, '#cfd6d6', { s: 'metal' }); c.pop(); }
  yield; k.box(0.5, d / 2 + 4, 8, 4, 3.5, 3.85, S, { bot: true, top: '#6d6a66' }); for (const x of [-2.8, 3.8]) k.cyl(x, d / 2 + 5.4, 0.16, 0.16, 0, 3.5, 8, '#c9ccd1', { s: 'metal' }); steps(k, 0.5, d / 2 + 2.6, 7, 2, 0.3); roofBits(P, -10, 0, 5, 12, H - 2, 4); c.box(1, -2, 7, 6, H, H + 1.6, '#b9bcbd', { top: '#4d5157' }); sign(k, 0.5, H - 0.4, d / 2 - 1, 'ГОТЕЛЬ', 1.4, 'lampC'); c.box(0.5, d / 2 + 4, 6, 0.2, 3.42, 3.5, '#ffffff', { s: 'lampC', bot: true });
}
export const solids = () => [[-10, 0, 3, 8, 0, -1, 30], [0.5, 0.6, 7.5, 9, 0, -1, 32], [10.5, -1, 2.5, 7, 0, -1, 27]];
export const doors = [{ id: 'main', x: 0.5, y: 0.3, z: 10.2, rotY: 0, w: 2, h: 2.6, kind: 'glass' }];
export const light = { by: 'hotel', share: 0.8, flood: [0.75, 0.95, 1.0], power: 0.7 };
