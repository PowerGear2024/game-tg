/** Street furniture: lamps, benches, signs, transport stops, booths. */
import { def } from '../registry.js';
import { wood, stone, iron, paint, cloth, plain, glow, glass, mat } from '../kit.js';
import { T, FLOWERS, lantern, planks, tyre } from '../parts.js';
import { localizeKharkiv } from '../../ui/citymap-kharkiv.js';

const PI = Math.PI;
function lampPost(k, h, p, park) {
  const top = h - 0.6, R = 0.024;
  if (k.lod === 2) k.lathe([[0.155, 0], [0.12, 0.12], [0.05, 0.47], [R + 0.004, 0.62], [R + 0.004, top]], T.iron, { seg: 10, keep: true, crease: 0.55 });
  else k.lathe([[0, 0], [0.155, 0], [0.155, 0.05], [0.125, 0.07], [0.118, 0.16], [0.09, 0.2], [0.075, 0.42], [0.05, 0.47], [0.056, 0.5], [0.05, 0.53], [0.036, 0.6], [R + 0.006, top * 0.6], [R, top - 0.12], [0.045, top - 0.1], [0.045, top - 0.07], [0.026, top - 0.05], [0.055, top - 0.01], [0, top - 0.01]], T.iron, { seg: 10, keep: true, crease: 0.55 });
  if (!k.lod) k.ring(4, () => { k.box(0.02, 0.24, 0.03, T.iron, { at: [0, 0.18, 0.075], tz: 0.4 }); }, 0.4);
  if (!park) { k.tube([[-0.165, top - 0.3, 0], [0.165, top - 0.3, 0]], 0.011, T.iron, { seg: 6 }); if (k.lod < 2) for (const s of [-1, 1]) { k.sphere(0.02, T.iron, { at: [s * 0.165, top - 0.3, 0], seg: 6, rings: 4 }); if (!k.lod) k.tube([[s * 0.03, top - 0.12, 0], [s * 0.1, top - 0.14, 0], [s * 0.135, top - 0.2, 0], [s * 0.1, top - 0.25, 0], [s * 0.075, top - 0.21, 0]], 0.008, T.iron, { curve: 4, seg: 5 }); } }
  else if (!k.lod) k.ring(3, () => k.tube([[0, top - 0.32, 0.026], [0, top - 0.24, 0.1], [0, top - 0.1, 0.12], [0, top - 0.02, 0.07]], 0.009, T.iron, { curve: 4, seg: 5 }));
  lantern(k, [p.broken ? 0.02 : 0, top + 0.02, 0], 0.27, { broken: p.broken, tilt: p.broken ? -0.16 : 0 });
  k.light([0, top + 0.24, 0], { range: park ? 8 : 10, intensity: park ? 0.85 : 1 });
}
def('lamp_street', (k, p) => lampPost(k, 3.4, p, false), { lamp: true, broken: true });
def('lamp_park', (k, p) => lampPost(k, 2.6, p, true), { lamp: true, broken: true });
def('lamp_wall', (k, p) => { // origin bottom centre, wall behind (-z)
  k.box(0.1, 0.2, 0.02, T.iron, { at: [0, 0.2, -0.14] }); k.tube([[0, 0.24, -0.13], [0, 0.34, -0.06], [0, 0.46, 0], [0, 0.46, 0.03]], 0.011, T.iron, { curve: 4 });
  lantern(k, [0, 0.05, 0.01], 0.19, p); k.light([0, 0.2, 0.05], { range: 6, intensity: 0.6 });
}, { lamp: true, broken: true });

def('bench', (k, p) => {
  const W = [T.honey, T.oak, wood('#a2542f')][p.v], L = 1.7, br = p.broken;
  if (p.v === 1) { // chunky all-wood
    for (const s of [-1, 1]) { const x = s * 0.72; k.box(0.1, 0.43, 0.11, T.oakD, { at: [x, 0, 0.2] }).bar([x, 0, -0.2], [x, 0.9, -0.3], 0.1, 0.09, T.oakD); k.bar([x, 0.36, -0.22], [x, 0.36, 0.26], 0.08, 0.09, T.oakD); k.box(0.09, 0.055, 0.5, W, { at: [x, 0.62, -0.02] }).box(0.08, 0.2, 0.08, T.oakD, { at: [x, 0.44, 0.2] }); }
    for (let i = 0; i < 3; i++) if (!(br && i === 1)) k.box(L, 0.045, 0.145, W, { at: [0, 0.405, 0.2 - i * 0.16], irr: 0.008 });
    for (let i = 0; i < 2; i++) k.box(L, 0.135, 0.04, W, { at: [br && i ? 0.04 : 0, 0.54 + i * 0.17, -0.222 - i * 0.02], rot: [-0.12, 0, br && i ? 0.09 : 0], irr: 0.008 });
    k.bar([-0.7, 0.16, 0], [0.7, 0.16, 0], 0.07, 0.07, T.oakD);
  } else {
    if (k.far) for (const s of [-1, 1]) k.bar([s * 0.74, 0, 0.05], [s * 0.74, 0.86, -0.27], 0.05, 0.12, T.iron, { keep: true }); else for (const s of [-1, 1]) { const x = s * 0.74;
      k.tube([[x, 0.02, 0.27], [x, 0.2, 0.2], [x, 0.4, 0.23], [x, 0.415, 0], [x, 0.4, -0.17], [x, 0.62, -0.24], [x, 0.88, -0.3]], 0.019, T.iron, { curve: 4, seg: 6 });
      k.tube([[x, 0.41, -0.12], [x, 0.2, -0.17], [x, 0.02, -0.28]], 0.019, T.iron, { curve: 4, seg: 6 }).tube([[x, 0.12, 0.21], [x, 0.17, 0.0], [x, 0.12, -0.21]], 0.012, T.iron, { curve: 4, seg: 5 });
      k.tube([[x, 0.41, 0.22], [x, 0.58, 0.25], [x, 0.64, 0.14], [x, 0.63, -0.1], [x, 0.66, -0.24]], 0.016, T.iron, { curve: 4, seg: 6 });
      for (const z of [0.27, -0.28]) k.cyl(0.035, 0.03, 0.02, T.iron, { at: [x, 0, z], seg: 8 });
      if (!k.lod) k.tube([[x, 0.36, 0.1], [x, 0.29, 0.06], [x, 0.3, -0.02], [x, 0.35, -0.01]], 0.008, T.iron, { curve: 4, seg: 5 }); }
    for (let i = 0; i < 5; i++) { if (br && i === 2) continue; k.box(L, 0.028, 0.076, W, { at: [0, 0.42, 0.2 - i * 0.088], rot: br && i === 3 ? [0, 0, 0.0] : null }); }
    for (let i = 0; i < 4; i++) { if (br && i === 3) { k.box(L * 0.6, 0.07, 0.024, W, { at: [-0.28, 0.76, -0.27], rot: [-0.2, 0, -0.13] }); continue; } k.box(L, 0.07, 0.024, W, { at: [0, 0.5 + i * 0.09, -0.185 - i * 0.022], rot: [-0.24, 0, 0] }); }
    if (!k.lod) for (const s of [-1, 1]) for (let i = 0; i < 5; i++) k.sphere(0.009, T.iron, { at: [s * 0.74, 0.448, 0.2 - i * 0.088], half: true, seg: 5, rings: 2 });
  }
}, { variants: 3, broken: true });
def('bench_stone', (k, p) => {
  const S = p.v ? T.stoneL : T.stone;
  for (const s of [-1, 1]) { k.box(0.2, 0.06, 0.42, S, { at: [s * 0.52, 0, 0], irr: 0.01 }).box(0.15, 0.3, 0.34, S, { at: [s * 0.52, 0.06, 0], irr: 0.012, tx: 1.1 }).box(0.22, 0.05, 0.42, S, { at: [s * 0.52, 0.335, 0] }); }
  k.box(1.6, 0.075, 0.5, S, { at: [0, 0.385, 0], b: 0.025, irr: 0.012 });
}, { variants: 2 });

def('bin', (k, p) => {
  if (p.v === 0) { k.cyl(0.16, 0.18, 0.55, T.black, { at: [0, 0.1, 0], seg: 12 }); const n = [14, 10, 8][k.lod]; k.ring(n, () => k.box(0.075, 0.56, 0.02, T.honey, { at: [0, 0.1, 0.19], keep: true })); for (const y of [0.17, 0.56]) k.hoop(0.2, 0.21, 0.025, T.iron, { at: [0, y, 0], seg: 16 }); k.lathe([[0.17, 0.66], [0.215, 0.66], [0.22, 0.685], [0.205, 0.7], [0.15, 0.7], [0.14, 0.62], [0, 0.6]], T.iron, { seg: 16 }); k.ring(4, () => k.box(0.03, 0.1, 0.03, T.iron, { at: [0, 0, 0.14] })); k.tube([[-0.18, 0.68, 0], [-0.12, 0.76, 0], [0, 0.79, 0], [0.12, 0.76, 0], [0.18, 0.68, 0]], 0.012, T.iron, { curve: 3 }); }
  else { const G = paint('#4b6a56'); k.lathe([[0, 0.03], [0.15, 0.03], [0.17, 0.08], [0.205, 0.5], [0.21, 0.52], [0.2, 0.54], [0.18, 0.52]], G, { seg: 16, keep: true }); k.lathe([[0.215, 0.62], [0.222, 0.64], [0.2, 0.7], [0.12, 0.77], [0, 0.79]], G, { seg: 16, keep: true }); k.ring(3, () => k.box(0.03, 0.14, 0.012, T.iron, { at: [0, 0.5, 0.2] })); k.cyl(0.17, 0.17, 0.04, T.iron, { seg: 14 }); k.hoop(0.185, 0.195, 0.03, T.brass, { at: [0, 0.3, 0], seg: 16 }); }
}, { variants: 2 });

const SIGN = { bg: '#7d5130', fg: '#ffe9bd', style: 'board' };
def('signpost', (k, p) => {
  const rawNames = p.arms || p.labels || (p.text ? String(p.text).split(/[\n|;]/) : null);
  const names = (rawNames ? rawNames.map((n) => localizeKharkiv(null, n, 'uk') || n) : ['Майдан', 'Парк', 'Озеро', 'Ринок']).slice(0, 4);
  k.lathe([[0, 0], [0.12, 0], [0.13, 0.04], [0.1, 0.1], [0, 0.12]], T.stone, { seg: 9 }).box(0.09, 2.08, 0.09, T.oakD, { at: [0, 0.05, 0], irr: 0.01, tx: 0.86, tz: 0.86, keep: true }).box(0.14, 0.1, 0.14, T.oakD, { at: [0, 2.1, 0], tx: 0.2, tz: 0.2 });
  names.forEach((n, i) => { const y = 1.86 - i * 0.235, s = i % 2 ? -1 : 1, a = [0.12, -0.2, 0.28, -0.1][i] * s, w = 0.62, W = [T.honey, T.oak, T.oakL, T.oak][i];
    k.g([s * 0.07, y, 0.055], [0, a, (k.R() - 0.5) * 0.06], () => { const q = [[-w / 2, -0.085], [w / 2 - 0.09, -0.085], [w / 2, 0], [w / 2 - 0.09, 0.085], [-w / 2, 0.085], [-w / 2 + 0.03, 0]].map(([x, yy]) => [x * s, yy]); k.slab(q, 0.03, W, { b: 0.006, keep: true }); if (k.lod < 2) k.text(n, w - 0.17, 0.12, { at: [-s * 0.025, 0, 0.018], ...SIGN, bg: '#7d5130', res: 64 }); if (!k.lod) k.sphere(0.011, T.iron, { at: [-s * 0.07, 0, 0.018], seg: 6, rings: 3 }); });
  });
});
def('street_sign', (k, p) => {
  k.cyl(0.06, 0.05, 0.08, T.iron, { seg: 8 }).cyl(0.022, 0.02, 2.3, T.iron, { seg: 8, keep: true }).sphere(0.035, T.iron, { at: [0, 2.33, 0], seg: 8 });
  const sName = p.text || p.name;
  for (const s of [1, -1]) k.g([0, 2.02, 0], [0, s > 0 ? 0 : PI, 0], () => { if (s > 0) k.box(0.5, 0.17, 0.022, paint('#23497f'), { at: [0, -0.085, 0], keep: true }); k.text((sName && (localizeKharkiv(null, sName, 'uk') || sName)) || 'Квіткова вул.', 0.48, 0.15, { at: [0, 0, 0.0125], bg: '#23497f', fg: '#ffffff', border: '#ffffff', style: 'flat', res: 72 }); });
  if (!k.lod) for (const s of [-1, 1]) k.tube([[0, 1.84, 0], [s * 0.1, 1.87, 0], [s * 0.17, 1.93, 0]], 0.008, T.iron, { curve: 3, seg: 5 });
});
const ROAD = { crossing: 'roadCross', cross: 'roadCross', pedestrian: 'roadCross', limit: 'roadLimit', speed: 'roadLimit', parking: 'roadParking', stop: 'roadStop', kids: 'roadKids', children: 'roadKids', school: 'roadKids', yield: 'roadGive', give: 'roadGive', bus: 'bus' }, ROADS = ['roadCross', 'roadLimit', 'roadKids', 'roadParking', 'roadGive', 'roadStop'];
def('road_sign', (k, p) => {
  const stop = p.kind === 'stop', st = stop ? 'bus' : ROAD[p.sign || p.type || p.kind || p.kind2 || p.text] || ROADS[p.v], y = 2.13, TRI = [[0, 0.5], [-0.5, -0.4], [0.5, -0.4]], GIV = [[0, -0.5], [0.5, 0.4], [-0.5, 0.4]], OCT = Array.from({ length: 8 }, (_, i) => [Math.cos((i + 0.5) * PI / 4) / 2, Math.sin((i + 0.5) * PI / 4) / 2]);
  k.cyl(0.05, 0.05, 0.06, T.concrete, { seg: 8 }).cyl(0.02, 0.02, 2.36, T.steel, { at: [0, 0, -0.03], seg: 8, keep: true });
  const w = 0.46, poly = st === 'roadKids' ? TRI : st === 'roadGive' ? GIV : st === 'roadStop' ? OCT : null, disc = st === 'roadLimit';
  if (disc) k.cyl(w / 2, w / 2, 0.018, T.steel, { at: [0, y, -0.012], rot: [PI / 2, 0, 0], seg: 24, b: 0, keep: true }); else k.slab((poly || [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]).map(([a, b]) => [a * w, b * w]), 0.018, T.steel, { at: [0, y, 0], keep: true });
  k.text(st === 'roadLimit' ? String(p.limit || 30) : '', w * 0.985, w * 0.985, { at: [0, y, 0.0105], style: st, poly, disc, res: 128 });
  if (stop && p.text) k.box(0.78, 0.2, 0.02, paint('#1c5fb8'), { at: [0, y - 0.52, 0], keep: true }).text(localizeKharkiv(null, p.text, 'uk') || p.text, 0.75, 0.17, { at: [0, y - 0.42, 0.0115], bg: '#1c5fb8', fg: '#ffffff', style: 'flat', res: 72 });
}, { variants: 6 });

def('mailbox', (k, p) => {
  const C = paint(['#c23b30', '#3f6f9e', '#5a8a4c'][p.v]);
  k.box(0.08, 0.8, 0.08, T.oak, { irr: 0.01, keep: true }).box(0.06, 0.05, 0.36, T.oak, { at: [0, 0.74, 0] }).bar([0, 0.52, 0], [0, 0.74, 0.14], 0.045, 0.045, T.oak);
  k.g([0, 0.8, 0], null, () => { const pr = [[-0.115, 0], [0.115, 0], [0.115, 0.14]]; for (let i = 1; i < 8; i++) { const a = (i / 8) * PI; pr.push([Math.cos(a) * 0.115, 0.14 + Math.sin(a) * 0.115]); } pr.push([-0.115, 0.14]);
    k.slab(pr, 0.41, C, { smooth: 0.6, b: 0.008, keep: true }); k.slab(pr.map(([x, y]) => [x * 1.06, y * 1.04 - 0.004]), 0.025, C, { at: [0, 0, 0.2], smooth: 0.6 });
    if (!k.lod) { k.box(0.03, 0.03, 0.02, T.brass, { at: [0, 0.2, 0.22] }); }
    k.box(0.012, 0.17, 0.02, plain('#e9b73c'), { at: [0.13, 0.08, -0.05] }).box(0.012, 0.06, 0.075, plain('#e9b73c'), { at: [0.13, 0.2, -0.02] });
    if (p.number || p.text || p.label) { k.box(0.2, 0.085, 0.01, T.cream, { at: [0, 0.05, 0.215], b: 0.002 }); k.text(String(p.label || p.text || p.number), 0.19, 0.075, { at: [0, 0.0925, 0.2215], bg: '#f6ecd2', fg: '#3a2417', style: 'flat', res: 64 }); if (p.label || p.text) for (const s of [-1, 1]) k.text(String(p.label || p.text), 0.34, 0.1, { at: [s * 0.1185, 0.08, 0], rot: [0, s * PI / 2, 0], bg: '#f6ecd2', fg: '#3a2417', style: 'flat', res: 72 }); }
  });
}, { variants: 3 });
def('house_number', (k, p) => { k.box(0.4, 0.3, 0.022, T.oakD, { at: [0, 0, -0.012], b: 0.01, keep: true }).box(0.35, 0.25, 0.012, T.cream, { at: [0, 0.025, 0.002], b: 0.004 }); k.text(String(p.number ?? p.text ?? '1'), 0.33, 0.23, { at: [0, 0.15, 0.0145], bg: '#f3e6c6', fg: '#3b2316', border: '#9b6a3c', style: 'flat', res: 96 }); if (!k.lod) for (const s of [-1, 1]) k.sphere(0.012, T.brass, { at: [s * 0.18, 0.15, 0.003], seg: 6, rings: 3 }); });

def('bus_stop', (k, p) => {
  const W = 3.4, D = 1.5;
  k.box(W, 0.06, D, T.concrete, { b: 0.015 });
  for (const x of [-1.55, 0, 1.55]) { k.box(0.09, 2.2, 0.09, T.oakD, { at: [x, 0.05, -0.62], keep: true }); if (x) { k.box(0.09, 2.12, 0.09, T.oakD, { at: [x, 0.05, 0.36], keep: true }); k.bar([x, 1.85, 0.36], [x, 2.15, 0.62], 0.06, 0.06, T.oakD); } }
  for (const x of [-1.55, 1.55]) { k.bar([x, 2.2, -0.7], [x, 2.36, 0.7], 0.08, 0.1, T.oakD); planks(k, 0.9, 0.62, 4, 0.03, T.oak, { at: [x, 0.1, -0.13], rot: [0, PI / 2, 0] }); k.box(0.02, 1.15, 0.86, T.windowG, { at: [x, 0.78, -0.13], b: 0 }); k.box(0.05, 0.05, 0.9, T.oakD, { at: [x, 0.74, -0.13] }); }
  planks(k, 3.02, 0.62, 4, 0.03, T.oak, { at: [0, 0.1, -0.62] }); k.box(3.0, 1.2, 0.02, T.windowG, { at: [0, 0.8, -0.62], b: 0 }).box(3.05, 0.05, 0.05, T.oakD, { at: [0, 0.74, -0.62] }).box(3.05, 0.09, 0.08, T.oakD, { at: [0, 2.05, -0.62] }).box(3.05, 0.09, 0.08, T.oakD, { at: [0, 2.12, 0.36] });
  k.g([0, 2.36, 0], [-0.115, 0, 0], () => { k.box(W, 0.05, D + 0.0, T.oakD, { at: [0, 0, 0], keep: true }); const n = [6, 4, 1][k.lod]; for (let j = 0; j < n; j++) { const m = k.lod === 2 ? 1 : 12; for (let i = 0; i < m; i++) k.box(W / m - 0.006, 0.035, D / n + 0.05, paint(['#b2452f', '#a83f2b', '#bd5036'][Math.floor(k.R() * 3)], { r: 0.7 }), { at: [-W / 2 + (W / m) * (i + 0.5), 0.05, -D / 2 + (D / n) * (j + 0.5)], rot: [-0.06, 0, 0], b: 0, keep: true }); } });
  for (let i = 0; i < 3; i++) k.box(2.5, 0.03, 0.115, T.honey, { at: [0, 0.42, -0.22 - i * 0.125] }); for (const x of [-1.1, 0, 1.1]) { k.box(0.05, 0.34, 0.05, T.iron, { at: [x, 0.05, -0.2] }).box(0.05, 0.34, 0.05, T.iron, { at: [x, 0.05, -0.5] }).box(0.05, 0.035, 0.4, T.iron, { at: [x, 0.385, -0.34] }); }
  const bName = p.name || p.text; k.text((bName && (localizeKharkiv(null, bName, 'uk') || bName)) || 'Зупинка', 1.9, 0.27, { at: [0, 2.22, 0.735], bg: '#1c5fb8', fg: '#ffffff', style: 'flat', res: 96 }); k.box(1.96, 0.32, 0.04, paint('#1c5fb8'), { at: [0, 2.06, 0.71], b: 0.01 });
  k.box(0.6, 0.86, 0.03, T.oakD, { at: [1.12, 1.02, -0.59] }); k.text('Розклад', 0.54, 0.8, { at: [1.12, 1.45, -0.572], style: 'timetable', res: 200 });
  k.text('Ярмарок\n🎪', 0.44, 0.6, { at: [-1.05, 1.4, -0.605], style: 'poster', bg: '#ffd56b', fg: '#7a2b1c', res: 160 });
  k.box(0.5, 0.06, 0.12, T.lamp, { at: [0, 2.14, -0.2] }); k.light([0, 2.0, 0.2], { range: 7, intensity: 0.6, halo: 0.5 });
});

function bike(k, C, o = {}) {
  const r = 0.32, w = (z) => k.g([0, r, z], [0, 0, PI / 2], () => { k.lathe([[r - 0.02, -0.018], [r, 0], [r - 0.02, 0.018], [r - 0.035, 0], [r - 0.02, -0.018]], T.rubber, { seg: 24, crease: -1, keep: true }); k.hoop(r - 0.045, r - 0.034, 0.02, T.chrome, { at: [0, -0.01, 0], seg: 20 }); k.cyl(0.03, 0.03, 0.07, T.steel, { at: [0, -0.035, 0], seg: 8 }); if (!k.lod) for (let i = 0; i < 12; i++) k.g([0, 0, 0], [0, (i / 12) * PI * 2, 0], () => k.tube([[0, 0, 0.02], [0, 0, r - 0.04]], 0.0025, T.chrome, { seg: 3 })); });
  w(-0.48); w(0.48);
  const t = (a, b, rr = 0.016, m = C) => k.tube([a, b], rr, m, { seg: 7, keep: k.lod < 2 });
  const S = [0, 0.76, -0.2], H = [0, 0.8, 0.34], B = [0, 0.3, -0.06], RA = [0, r, -0.48];
  t(H, [0, 0.74, -0.18]); t([0, 0.72, 0.36], B, 0.019); t(S, B); t(RA, B, 0.011); t(RA, [0, 0.7, -0.18], 0.011); t([0, 0.86, 0.32], [0, 0.62, 0.38], 0.02); t([0.03, 0.62, 0.38], [0.03, r, 0.48], 0.01); t([-0.03, 0.62, 0.38], [-0.03, r, 0.48], 0.01); t(S, [0, 0.84, -0.22], 0.012, T.chrome);
  k.sphere(1, wood('#6a3e25', { d: 0, r: 0.6 }), { at: [0, 0.87, -0.23], s: [0.07, 0.035, 0.13], seg: 9 });
  k.tube([[0.24, 0.93, 0.2], [0.2, 0.96, 0.27], [0, 0.93, 0.33], [-0.2, 0.96, 0.27], [-0.24, 0.93, 0.2]], 0.011, T.chrome, { curve: 4 }); for (const s of [-1, 1]) k.tube([[s * 0.245, 0.925, 0.19], [s * 0.225, 0.945, 0.24]], 0.017, T.black, { seg: 6 });
  k.g([0.035, 0.3, -0.06], [0, 0, PI / 2], () => { k.hoop(0.055, 0.075, 0.008, T.steel, { at: [0, -0.004, 0], seg: 14 }); }); k.bar([0.05, 0.3, -0.06], [0.05, 0.16, 0.02], 0.014, 0.02, T.steel).bar([-0.05, 0.3, -0.06], [-0.05, 0.44, -0.14], 0.014, 0.02, T.steel).box(0.08, 0.02, 0.06, T.black, { at: [0.09, 0.15, 0.02] }).box(0.08, 0.02, 0.06, T.black, { at: [-0.09, 0.43, -0.14] });
  for (const z of [-0.48, 0.48]) k.lathe([[r + 0.025, -0.03], [r + 0.032, 0], [r + 0.025, 0.03]], C, { at: [0, r, z], rot: [0, 0, PI / 2], order: 'YXZ', a0: z > 0 ? PI * 0.25 : PI * 0.55, arc: PI * 0.7, seg: 12 });
  if (o.basket !== false) { k.g([0, 0.72, 0.52], null, () => { k.lathe([[0.09, 0], [0.13, 0.17], [0.14, 0.18], [0.125, 0.18], [0.09, 0.02], [0, 0.02]], cloth('#c79a5a'), { seg: 12, s: [1.15, 1, 0.9] }); if (o.flowers) for (let i = 0; i < 9; i++) { const a = i * 2.4, q = 0.03 + (i % 3) * 0.035; k.flower([Math.cos(a) * q, 0.21 + (i % 2) * 0.03, Math.sin(a) * q], 0.035, plain(FLOWERS.mixed[i % 6]), [Math.cos(a) * 0.4, 1, Math.sin(a) * 0.4]); k.leaf([Math.cos(a) * 0.05, 0.16, Math.sin(a) * 0.05], [Math.cos(a), 0.6, Math.sin(a)], 0.1, 0.05, plain('#5d9a3a')); } }); k.sphere(0.035, T.lamp, { at: [0, 0.68, 0.45], seg: 7, rings: 5 }); }
}
def('bicycle', (k, p) => { bike(k, paint(['#3f8f8a', '#c8463a', '#e0a83a', '#5d74b8'][p.v]), { flowers: p.v === 0 || p.v === 2 }); k.bar([-0.02, 0.3, -0.1], [-0.17, 0.0, -0.16], 0.014, 0.014, T.steel); }, { variants: 4 });
def('bike_rack', (k, p) => {
  for (const z of [-0.28, 0.28]) k.box(1.8, 0.05, 0.06, T.iron, { at: [0, 0, z] });
  for (let i = 0; i < 6; i++) { const x = -0.8 + i * 0.32; k.tube([[x, 0.04, 0.28], [x, 0.5, 0.24], [x, 0.72, 0], [x, 0.5, -0.24], [x, 0.04, -0.28]], 0.016, T.ironL, { curve: 4, seg: 6 }); }
  k.box(1.8, 0.05, 0.05, T.iron, { at: [0, 0.7, 0] });
});
def('hydrant', (k) => {
  const C = paint('#cf3a2c'), Y = paint('#e8b93b');
  k.lathe([[0, 0], [0.15, 0], [0.15, 0.04], [0.11, 0.05], [0.1, 0.08], [0.1, 0.5], [0.13, 0.51], [0.13, 0.55], [0.12, 0.6], [0.08, 0.69], [0.03, 0.72], [0.03, 0.78], [0, 0.78]], C, { seg: 14, crease: 0.6, keep: true }); k.hoop(0.1, 0.108, 0.03, Y, { at: [0, 0.2, 0] });
  for (const s of [-1, 1]) k.g([s * 0.09, 0.38, 0], [0, 0, -s * PI / 2], () => k.cyl(0.05, 0.05, 0.05, C, { seg: 10 }).cyl(0.06, 0.055, 0.03, Y, { at: [0, 0.05, 0], seg: 6 }));
  k.g([0, 0.34, 0.09], [PI / 2, 0, 0], () => k.cyl(0.065, 0.065, 0.04, C, { seg: 10 }).cyl(0.075, 0.07, 0.035, Y, { at: [0, 0.04, 0], seg: 6 })); if (!k.lod) k.ring(6, () => k.cyl(0.012, 0.012, 0.02, Y, { at: [0, 0.04, 0.13], seg: 6, b: 0 }));
});
def('post_box', (k) => {
  const C = paint('#2f62ad'); k.box(0.36, 0.06, 0.3, T.iron).box(0.1, 0.4, 0.1, T.iron, { at: [0, 0.05, 0] });
  const pr = [[-0.24, 0.42], [0.24, 0.42], [0.24, 1.1]]; for (let i = 1; i < 10; i++) { const a = (i / 10) * PI; pr.push([Math.cos(a) * 0.24, 1.1 + Math.sin(a) * 0.17]); } pr.push([-0.24, 1.1]);
  k.slab(pr, 0.4, C, { smooth: 0.6, b: 0.015, keep: true }); k.box(0.3, 0.035, 0.02, T.black, { at: [0, 1.04, 0.195], b: 0 }).box(0.36, 0.03, 0.09, C, { at: [0, 1.085, 0.21], rot: [0.35, 0, 0] });
  k.text('ПОШТА', 0.38, 0.13, { at: [0, 0.93, 0.202], bg: '#2f62ad', fg: '#fff', style: 'flat', res: 72 }).box(0.3, 0.34, 0.012, paint('#3a70bf'), { at: [0, 0.48, 0.2] }).text('Виїмка листів\n9:00  14:00  18:00', 0.2, 0.12, { at: [0, 0.73, 0.2075], bg: '#fff', fg: '#234', style: 'flat', res: 72 }); if (!k.lod) k.cyl(0.018, 0.018, 0.02, T.brass, { at: [0.11, 0.62, 0.2], rot: [PI / 2, 0, 0], seg: 8 });
});
def('notice_board_out', (k, p) => {
  for (const s of [-1, 1]) k.box(0.1, 1.86, 0.1, T.oakD, { at: [s * 0.72, 0, 0], irr: 0.012, keep: true });
  k.box(1.36, 0.95, 0.04, wood('#b98f5e'), { at: [0, 0.72, 0], keep: true }).box(1.42, 0.07, 0.09, T.oak, { at: [0, 0.67, 0] }).box(1.42, 0.07, 0.09, T.oak, { at: [0, 1.64, 0] });
  for (const s of [-1, 1]) k.g([0, 1.8, s * 0.072], [s * 0.72, 0, 0], () => { planks(k, 1.6, 0.2, 2, 0.03, wood('#a8482f'), { at: [0, -0.1, 0] }); });
  k.box(1.6, 0.05, 0.05, T.oakD, { at: [0, 1.88, 0] });
  k.text((p.text && (localizeKharkiv(null, p.text, 'uk') || p.text)) || 'Дошка оголошень', 0.9, 0.13, { at: [0, 1.555, 0.0225], bg: '#7d5130', fg: '#ffe9bd', style: 'board', res: 80 });
  const P = [['Свято\n🎉', '#ffd56b', '#7a2b1c', -0.46, 1.22, 0.05], ['Зник кіт\n🐈', '#fff8e8', '#333', -0.13, 1.25, -0.06], ['Робота\n🔨', '#cfe6f5', '#1d3f63', 0.18, 1.2, 0.03], ['Риболовля\n🎣', '#d6efc4', '#24552a', 0.48, 1.24, -0.04]];
  for (const [t, bg, fg, x, y, a] of P) { k.text(t, 0.26, 0.36, { at: [x, y, 0.024], rot: [0, 0, a], bg, fg, style: 'poster', res: 128 }); if (!k.lod) k.sphere(0.014, paint(['#d33', '#36c', '#2a4'][Math.abs((x * 10) | 0) % 3]), { at: [x, y + 0.16, 0.03], seg: 6, rings: 3 }); }
  k.text('План міста', 0.5, 0.3, { at: [-0.38, 0.89, 0.024], style: 'townmap', res: 192 }).text('Куплю яблука', 0.24, 0.16, { at: [0.06, 0.88, 0.024], rot: [0, 0, 0.05], bg: '#fff6da', fg: '#533', style: 'flat', res: 64 }).text('Уроки гітари', 0.26, 0.16, { at: [0.44, 0.9, 0.024], rot: [0, 0, -0.05], bg: '#f7dbe6', fg: '#634', style: 'flat', res: 64 });
});
def('phone_booth', (k) => {
  const C = paint('#c02f2a'); k.box(1, 0.1, 1, T.stoneD, { b: 0.02 });
  for (const x of [-1, 1]) for (const z of [-1, 1]) k.box(0.1, 1.95, 0.1, C, { at: [x * 0.42, 0.1, z * 0.42], keep: true });
  k.box(0.96, 0.24, 0.96, C, { at: [0, 1.98, 0], b: 0.02, keep: true }).box(1, 0.05, 1, C, { at: [0, 1.96, 0] }).box(0.9, 0.16, 0.9, C, { at: [0, 2.22, 0], tx: 0.55, tz: 0.55, b: 0.03 });
  for (let f = 0; f < 4; f++) k.g([0, 0, 0], [0, f * PI / 2, 0], () => { k.box(0.76, 0.22, 0.05, C, { at: [0, 0.1, 0.42] }); if (f === 2) { k.box(0.76, 1.64, 0.04, C, { at: [0, 0.32, 0.42] }); return; } k.box(0.74, 1.64, 0.012, T.windowG, { at: [0, 0.32, 0.42], b: 0 }); if (k.lod < 2) { for (const x of [-0.2, 0.2]) k.box(0.025, 1.64, 0.03, C, { at: [x, 0.32, 0.42], b: 0 }); for (let i = 1; i < 5; i++) k.box(0.74, 0.025, 0.03, C, { at: [0, 0.32 + i * 0.33, 0.42], b: 0 }); } k.text('ТЕЛЕФОН', 0.72, 0.15, { at: [0, 2.1, 0.4815], bg: '#fff4d8', fg: '#8a1d18', style: 'flat', e: 0.4, res: 72 }); });
  k.box(0.3, 0.5, 0.14, T.iron, { at: [0, 1.0, -0.33] }).box(0.2, 0.16, 0.02, T.chrome, { at: [0.03, 1.24, -0.255] }).tube([[-0.12, 1.42, -0.23], [-0.14, 1.3, -0.2], [-0.12, 1.16, -0.23]], 0.022, T.black, { curve: 3 }).box(0.4, 0.03, 0.2, T.steel, { at: [0, 0.94, -0.3] }).box(0.4, 0.03, 0.4, T.lamp, { at: [0, 1.94, 0] });
  k.light([0, 1.8, 0], { range: 5, intensity: 0.45, halo: 0.5 });
});
def('clock_post', (k) => {
  k.lathe([[0, 0], [0.22, 0], [0.22, 0.07], [0.17, 0.1], [0.16, 0.24], [0.11, 0.3], [0.09, 0.6], [0.06, 0.66], [0.065, 0.7], [0.045, 0.76], [0.038, 2.6], [0.06, 2.62], [0.06, 2.67], [0.04, 2.7], [0.08, 2.86], [0, 2.86]], T.iron, { seg: 12, keep: true });
  if (!k.lod) k.ring(4, () => k.tube([[0, 2.45, 0.04], [0, 2.55, 0.15], [0, 2.72, 0.19], [0, 2.84, 0.12]], 0.011, T.iron, { curve: 4, seg: 5 }), 0.785);
  k.g([0, 3.12, 0], null, () => { k.cyl(0.25, 0.25, 0.2, T.iron, { rot: [PI / 2, 0, 0], at: [0, 0, -0.1], seg: 26, keep: true });
    for (const s of [0, PI]) k.g([0, 0, 0], [0, s, 0], () => { k.hoop(0.215, 0.25, 0.03, T.brass, { at: [0, 0, 0.1], rot: [PI / 2, 0, 0], seg: 26 }); k.text('', 0.44, 0.44, { at: [0, 0, 0.106], style: 'clock', disc: true, res: 256, e: 0.35 }); }); });
  k.g([0, 3.36, 0], null, () => k.lathe([[0.1, 0], [0.1, 0.03], [0.05, 0.07], [0.03, 0.14], [0, 0.24]], T.iron, { seg: 10 }));
  for (const s of [0, PI]) for (const [nm, L, w] of [['hour', 0.12, 0.018], ['minute', 0.18, 0.012]]) k.mover(nm, [0, 3.12, s ? -0.118 : 0.118], () => k.box(w, L, 0.006, T.black, { at: [0, -0.02, 0], rot: [0, s, 0], b: 0, keep: true }), { sign: s ? -1 : 1 });
  k.light([0, 3.1, 0.3], { range: 5, intensity: 0.35, halo: 0.4 });
});
def('flag_pole', (k, p) => {
  const cs = [['#ffffff', '#3b6fb6', '#c8372d'], ['#f2c14a', '#4c9a5f', '#f2c14a']][p.v];
  k.lathe([[0, 0], [0.15, 0], [0.15, 0.06], [0.09, 0.1], [0.05, 0.12], [0.034, 0.2], [0.02, 5.86], [0, 5.86]], T.white, { seg: 10, keep: true }).sphere(0.055, T.brass, { at: [0, 5.9, 0], seg: 10 }).tube([[0.045, 0.9, 0], [0.04, 5.8, 0]], 0.005, T.rope, { seg: 3 }).box(0.03, 0.12, 0.03, T.iron, { at: [0.045, 0.9, 0] });
  k.mover('flag', [0, 5.75, 0], () => { for (let i = 0; i < 3; i++) k.sheet((u, v) => [0, -(i + v) * 0.27, 0.04 + u * 1.25], 12, 2, cloth(cs[i]), { double: true, swayF: (u) => Math.pow(u, 1.1) * 0.95, uv: (u, v) => [u * 1.2, v * 0.27], keep: true, minU: 5 }); }, { range: 200 });
}, { variants: 2 });
def('viewpoint_scope', (k) => {
  k.lathe([[0, 0], [0.2, 0], [0.2, 0.05], [0.1, 0.09], [0.06, 0.14], [0.05, 1.0], [0.09, 1.03], [0.09, 1.08], [0, 1.08]], T.verdigris, { seg: 12, keep: true }).tube([[-0.13, 1.08, 0], [-0.13, 1.24, 0]], 0.018, T.brass, {}).tube([[0.13, 1.08, 0], [0.13, 1.24, 0]], 0.018, T.brass, {}).box(0.3, 0.03, 0.08, T.brass, { at: [0, 1.06, 0] });
  k.g([0, 1.27, 0], [PI / 2 - 0.12, 0, 0], () => { for (const s of [-1, 1]) k.lathe([[0, -0.2], [0.04, -0.2], [0.045, -0.12], [0.06, -0.1], [0.065, 0.12], [0.085, 0.16], [0.085, 0.24], [0.07, 0.24], [0.065, 0.2], [0, 0.2]], s > 0 ? T.verdigris : T.verdigris, { at: [s * 0.075, 0, 0], seg: 12 }); k.box(0.08, 0.2, 0.05, T.brass, { at: [0, -0.1, 0] }); });
  k.text('Огляд\n1 монета', 0.16, 0.12, { at: [0, 0.8, 0.056], bg: '#e9d9a8', fg: '#333', style: 'flat', res: 64 });
});
def('traffic_cone', (k) => { const O = paint('#ef6a24', { r: 0.6 }); k.box(0.35, 0.035, 0.35, O, { b: 0.01 }); k.lathe([[0.13, 0.03], [0.1, 0.18]], O, { seg: 14, keep: true }).lathe([[0.1, 0.18], [0.078, 0.28]], T.white, { seg: 14, keep: true }).lathe([[0.078, 0.28], [0.052, 0.4]], O, { seg: 14, keep: true }).lathe([[0.052, 0.4], [0.038, 0.46]], T.white, { seg: 14 }).lathe([[0.038, 0.46], [0.02, 0.54], [0, 0.55]], O, { seg: 14 }); });

/** Striped awning sheet: from (z0,y0) back to (z1,y1) front, width w, with scalloped valance. */
export function awning(k, w, y0, z0, y1, z1, c1, c2, n = 8, o = {}) {
  for (let i = 0; i < n; i++) { const a = -w / 2 + (w * i) / n, b = a + w / n, m = cloth(i % 2 ? c2 : c1);
    k.sheet((u, v) => [a + (b - a) * u, y0 + (y1 - y0) * v - Math.sin(v * PI) * (o.sag ?? 0.04), z0 + (z1 - z0) * v], 1, 4, m, { double: true, uv: (u, v) => [u * 0.3, v], keep: true, flip: true });
    const s = Math.sign(z1 - z0) || 1; k.sheet((u, v) => [a + (b - a) * u, y1 - v * (0.13 + 0.07 * Math.sin(u * PI)), z1 + 0.004 * s], [6, 3, 1][k.lod], 1, m, { double: true, uv: (u, v) => [u * 0.3, v * 0.2], swayF: (u, v) => v * 0.1, keep: true }); }
}
def('kiosk', (k, p) => {
  if (p.goods) p.v = p.goods === 'news' ? 0 : 1; const drinks = p.goods === 'drinks', light = p.color || ['#4a917c', '#c45a48'][p.v];
  const C = paint(p.color || ['#3f7f6b', '#b2493a'][p.v]), W = 2.2, D = 1.9, rawTt = p.text || p.name, tt = (rawTt && (localizeKharkiv(null, rawTt, 'uk') || rawTt)) || (drinks ? 'НАПОЇ' : ['ГАЗЕТИ', 'МОРОЗИВО'][p.v]);
  k.box(2.3, 0.12, 2.0, T.stoneD, { b: 0.02 }).box(W, 0.85, D, C, { at: [0, 0.12, 0], keep: true }).box(W, 0.4, D, C, { at: [0, 1.92, 0], keep: true }).box(W, 1.0, 0.08, C, { at: [0, 0.95, -D / 2 + 0.04] });
  for (const x of [-1, 1]) { for (const z of [-1, 1]) k.box(0.1, 1.2, 0.1, T.cream, { at: [x * (W / 2 - 0.05), 0.95, z * (D / 2 - 0.05)], keep: true }); k.box(0.02, 0.96, D - 0.2, T.windowG, { at: [x * (W / 2 - 0.06), 0.96, 0], b: 0 }); for (let i = -1; i < 2; i++) k.box(0.05, 0.62, 0.52, paint(light, { r: 0.5 }), { at: [x * W / 2, 0.24, i * 0.6], b: 0.012 }); }
  for (let i = -1; i < 2; i++) k.box(0.6, 0.62, 0.05, paint(light, { r: 0.5 }), { at: [i * 0.68, 0.24, D / 2], b: 0.012 });
  k.box(W + 0.1, 0.05, 0.34, T.honey, { at: [0, 0.96, D / 2 + 0.02] }).box(W - 0.2, 0.9, 0.02, plain('#f7dca6', { e: 0.18, always: 0 }), { at: [0, 1.0, -D / 2 + 0.1], b: 0 });
  if (p.v === 0) { for (let i = 0; i < 6; i++) k.g([-0.82 + i * 0.33, 1.02, D / 2 + 0.04], [-0.5, 0, 0], () => { k.box(0.24, 0.012, 0.3, T.white, { b: 0 }); }); k.text('', 1.9, 0.62, { at: [0, 1.5, -D / 2 + 0.115], style: 'mags', res: 192 }); for (const s of [-1, 1]) k.text('', 0.9, 0.6, { at: [s * (W / 2 + 0.028), 0.55, 0], rot: [0, s * PI / 2, 0], style: 'mags', res: 192 }); }
  else if (drinks) { for (let i = 0; i < 8; i++) k.cyl(0.04, 0.04, 0.16, paint(['#e2402e', '#f0b63c', '#3f8a58', '#2f6ea8'][i % 4], { r: 0.25 }), { at: [-0.8 + i * 0.22, 1.01, D / 2 + 0.02], seg: 9 }).cyl(0.016, 0.016, 0.06, T.white, { at: [-0.8 + i * 0.22, 1.17, D / 2 + 0.02], seg: 6 }); } else { for (let i = 0; i < 5; i++) k.g([-0.7 + i * 0.35, 1.01, D / 2], null, () => { k.cyl(0.07, 0.085, 0.1, T.steel, { seg: 10 }).sphere(0.075, plain(['#f7e3b0', '#f29ab2', '#7a4a30', '#a8d8a0', '#fff'][i]), { at: [0, 0.1, 0], half: true, seg: 9, rings: 4 }); }); k.lathe([[0, 0], [0.1, 0.32], [0.11, 0.34], [0, 0.34]], plain('#d99a4e'), { at: [-0.85, 2.3, 0.75], seg: 10 }); }
  k.box(W - 0.2, 0.03, 0.3, T.lamp, { at: [0, 1.88, 0.3], b: 0 });
  awning(k, W, 1.92, D / 2, 1.66, D / 2 + 0.55, p.color2 || '#f4ead2', p.color || ['#3f7f6b', '#d4574a'][p.v], 8);
  for (const s of [-1, 1]) k.tube([[s * (W / 2 - 0.05), 1.5, D / 2 - 0.02], [s * (W / 2 - 0.05), 1.65, D / 2 + 0.53]], 0.012, T.iron);
  k.box(W + 0.12, 0.08, D + 0.12, T.cream, { at: [0, 2.3, 0] }).box(W, 0.34, D, paint('#54565e', { r: 0.7 }), { at: [0, 2.38, 0], tx: 0.62, tz: 0.55, b: 0.02, keep: true }).box(W * 0.6, 0.06, D * 0.52, T.cream, { at: [0, 2.7, 0] });
  k.box(1.7, 0.36, 0.06, T.oakD, { at: [0, 1.95, D / 2 + 0.03] }); k.text(tt, 1.62, 0.28, { at: [0, 2.13, D / 2 + 0.063], bg: '#4a2d1b', fg: '#ffe2a6', style: 'board', res: 112, e: 0.15 });
  k.light([0, 1.7, 1.1], { range: 6, intensity: 0.6, halo: 0.4 });
}, { variants: 2 });
/** Estate sign beside a gate: post with an arm, a hanging board with price and size on both sides. */
def('sale_sign', (k, p) => {
  const W = T.white, x0 = -0.42; k.box(0.1, 1.86, 0.1, W, { at: [x0, 0, 0], b: 0.01, keep: true }).box(0.14, 0.05, 0.14, T.oakD, { at: [x0, 1.86, 0], b: 0.01 }).box(0.1, 0.07, 0.1, T.oakD, { at: [x0, 1.91, 0], tx: 0.2, tz: 0.2, b: 0 }).box(0.17, 0.12, 0.17, T.stone, { at: [x0, -0.02, 0], irr: 0.02 });
  k.box(1.02, 0.07, 0.06, W, { at: [0.06, 1.66, 0], b: 0.008, keep: true }).bar([x0 + 0.03, 1.4, 0], [x0 + 0.26, 1.67, 0], 0.035, 0.045, W);
  for (const x of [-0.2, 0.42]) k.rod([x, 1.67, 0], [x, 1.55, 0], 0.007, T.iron);
  k.box(0.84, 0.56, 0.036, T.oakD, { at: [0.11, 1.0, 0], b: 0.008, keep: true }); for (const s of [1, -1]) k.text((p.label && (localizeKharkiv(null, p.label, 'uk') || p.label)) || 'Продається', 0.8, 0.52, { at: [0.11, 1.28, s * 0.0195], rot: s < 0 ? [0, PI, 0] : null, style: 'sale', res: 150, r: 0.55 });
});
