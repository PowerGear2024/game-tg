/**
 * Stairs, vestibules, platforms and tunnels of the metro, everything by code. Owner: TRANSPORT. Plan and measures: backend/sim/metro.py plan(), frame of the pavilion.
 * All walls look inwards only: from outside (the camera beside a train) one sees through them. The light of the lamps is worked out once per vertex.
 */
import * as THREE from 'three';
import { localizeKharkiv } from '../ui/citymap-kharkiv.js';

const uk = (s) => (s ? (localizeKharkiv(null, s, 'uk') || s) : '');
const _c = new THREE.Color(), SLOPE = 0.6, UP = 0.9, W_ST = 1.7, HALL_H = 4.6, HALF_P = 4.3, TRACK = 5.55, WALL = 7.1, W_ROOM = 4.2, LOW = 2.7, BED = 1.25;
export const T = { plain: 0, granite: 1, marble: 2, tile: 3, concrete: 4, glow: 5, flute: 6, coffer: 7, brick: 8 };
export const COLORS = { 1: '#c8402f', 2: '#2f6fb0', 3: '#3f8f4f' };

/** Look of every platform: its own stone, columns, ceiling, lamps and ornament. vault: flat | arch | triple ; col: round | square | eight | pylon | fan | none (the columns stand in backend/sim/metro.py too) */
export const LOOKS = {
  'Вокзальная': { vault: 'triple', col: 'pylon', wall: '#e9dcc2', wt: T.marble, stone: '#d8c29a', floor: '#8a7f78', floor2: '#6a3b33', ceil: '#f6f0e2', lamp: 'globe', warm: '#ffe2b0', trim: '#b08a45', art: 'rails', ink: '#8c3b2c' },
  'Центральный рынок': { vault: 'flat', col: 'round', wall: '#e6c88e', wt: T.tile, stone: '#b5563a', floor: '#a79a86', floor2: '#7d6a52', ceil: '#f4ead6', lamp: 'square', warm: '#ffe9c4', trim: '#7a3d25', art: 'baskets', ink: '#8a4a22' },
  'Площадь Конституции': { vault: 'flat', col: 'eight', wall: '#efece6', wt: T.marble, stone: '#8e2f2b', floor: '#b9b3ab', floor2: '#7c2f2b', ceil: '#faf7f0', lamp: 'ring', warm: '#fff0d2', trim: '#c19a4b', art: 'ribbon', ink: '#8e2f2b' },
  'Спортивная': { vault: 'flat', col: 'fan', wall: '#dfe7ee', wt: T.flute, stone: '#f2f4f5', floor: '#8f9aa4', floor2: '#3f6f9e', ceil: '#eef3f6', lamp: 'line', warm: '#eef6ff', trim: '#d8722c', art: 'tracks', ink: '#2f6fb0' },
  'Исторический музей': { vault: 'triple', col: 'pylon', wall: '#a8523c', wt: T.brick, stone: '#e7dcc6', floor: '#8d8178', floor2: '#5b4038', ceil: '#f3ead9', lamp: 'globe', warm: '#ffdca6', trim: '#8a6a3a', art: 'towers', ink: '#f0dfc0' },
  'Университет': { vault: 'flat', col: 'square', wall: '#dcd8cf', wt: T.marble, stone: '#3f4a45', floor: '#77807c', floor2: '#2f3b37', ceil: '#f3f2ec', lamp: 'line', warm: '#fff6e6', trim: '#b58f4c', art: 'books', ink: '#3f5a4e' },
  'Академика Барабашова': { vault: 'flat', col: 'round', wall: '#cfe3e2', wt: T.tile, stone: '#e9f0ef', floor: '#9aa7a6', floor2: '#2f7f83', ceil: '#f2f8f7', lamp: 'square', warm: '#f2fbff', trim: '#2f7f83', art: 'stars', ink: '#1f6a70' },
  'Салтовская': { vault: 'arch', col: 'none', wall: '#d9cdb8', wt: T.flute, stone: '#c9793a', floor: '#9c9389', floor2: '#c9793a', ceil: '#efe7d8', lamp: 'line', warm: '#ffedcf', trim: '#c9793a', art: 'houses', ink: '#a85a24' },
  'Ботанический сад': { vault: 'arch', col: 'none', wall: '#cfe0bf', wt: T.tile, stone: '#4e8a4c', floor: '#97a08d', floor2: '#4e8a4c', ceil: '#f0f6e8', lamp: 'globe', warm: '#f6ffdf', trim: '#8a6a3a', art: 'leaves', ink: '#3b7a3f' },
  'Госпром': { vault: 'flat', col: 'square', wall: '#c9cccd', wt: T.concrete, stone: '#9aa2a6', floor: '#838a8d', floor2: '#4a5257', ceil: '#e8ebec', lamp: 'square', warm: '#f4f8ff', trim: '#3f8f4f', art: 'grid', ink: '#46525a' },
  // the real centre
  'Южный вокзал': { vault: 'arch', col: 'none', wall: '#d8c7a2', wt: T.marble, stone: '#8a5a3a', floor: '#8f8479', floor2: '#5f3e2c', ceil: '#f5eddb', lamp: 'ring', warm: '#ffe6bb', trim: '#b08a45', art: 'rails', ink: '#7c4a2c' },
  'Благовещенский базар': { vault: 'triple', col: 'round', wall: '#c9665a', wt: T.brick, stone: '#f0e3cf', floor: '#a08f7e', floor2: '#7d3a33', ceil: '#f6ecdc', lamp: 'globe', warm: '#ffe3b4', trim: '#c19a4b', art: 'baskets', ink: '#f6e6cc' },
  'Майдан Конституции': { vault: 'flat', col: 'eight', wall: '#e4dccd', wt: T.marble, stone: '#6a7a86', floor: '#a9a49c', floor2: '#4c5b66', ceil: '#f7f4ec', lamp: 'square', warm: '#fff1d6', trim: '#c19a4b', art: 'ribbon', ink: '#4c5b66' },
  'Архитектора Бекетова': { vault: 'triple', col: 'pylon', wall: '#dfe3df', wt: T.marble, stone: '#a7b7ac', floor: '#8b938d', floor2: '#3f5a4e', ceil: '#f6f6f0', lamp: 'globe', warm: '#fff2d8', trim: '#b58f4c', art: 'towers', ink: '#3f5a4e' },
  'Сад Шевченко': { vault: 'flat', col: 'fan', wall: '#cfe2cc', wt: T.tile, stone: '#f0f2ea', floor: '#8f9c8a', floor2: '#3d7a4a', ceil: '#f2f8ec', lamp: 'line', warm: '#f8ffe6', trim: '#3d7a4a', art: 'leaves', ink: '#2f6a3c' },
  'Метростроителей': { vault: 'triple', col: 'round', wall: '#cdd6df', wt: T.marble, stone: '#54708c', floor: '#8b929a', floor2: '#34495e', ceil: '#eef2f6', lamp: 'ring', warm: '#f3f6ff', trim: '#b58f4c', art: 'rings', ink: '#3b5876' },
};

class Mass {
  constructor() { this.p = []; this.n = []; this.c = []; this.t = []; this.lamps = []; }
  /** Corners in a ring; the face turns to the point `to`. */
  quad(a, b, c, d, col, t = 0, to = null) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [d[0] - a[0], d[1] - a[1], d[2] - a[2]], q = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...q) || 1; let n = q.map((e) => e / l), V = [a, b, c, d];
    if (to && n[0] * (to[0] - a[0]) + n[1] * (to[1] - a[1]) + n[2] * (to[2] - a[2]) < 0) { n = n.map((e) => -e); V = [a, d, c, b]; }
    _c.set(col); for (const i of [0, 1, 2, 0, 2, 3]) { this.p.push(...V[i]); this.n.push(...n); this.c.push(_c.r, _c.g, _c.b); this.t.push(t); }
  }
  /** Parallelogram o + u·i + v·j in cells, for the light of the lamps. */
  panel(o, u, v, col, t, to, step = 1.5) {
    const nu = Math.max(1, Math.round(Math.hypot(...u) / step)), nv = Math.max(1, Math.round(Math.hypot(...v) / step)), at = (i, j) => [0, 1, 2].map((k) => o[k] + (u[k] * i) / nu + (v[k] * j) / nv);
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) this.quad(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1), col, t, to);
  }
  /** Solid seen from outside. */
  box(x0, x1, y0, y1, z0, z1, col, t = 0, skip = '') {
    const f = (k, n, ...q) => { if (!skip.includes(k)) this.quad(...q, col, t, [q[0][0] + n[0], q[0][1] + n[1], q[0][2] + n[2]]); };
    f('r', [1, 0, 0], [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]); f('l', [-1, 0, 0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]); f('t', [0, 1, 0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]);
    f('b', [0, -1, 0], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]); f('f', [0, 0, 1], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]); f('k', [0, 0, -1], [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
  }
  /** Column with a changing radius: rings [[y, r], …]. */
  turn(x, z, rings, sides, col, t = 0, turn = 0) {
    for (let j = 0; j + 1 < rings.length; j++) for (let i = 0; i < sides; i++) { const a = ((i + turn) / sides) * Math.PI * 2, b = ((i + 1 + turn) / sides) * Math.PI * 2, [y0, r0] = rings[j], [y1, r1] = rings[j + 1], m = (a + b) / 2; this.quad([x + Math.cos(a) * r0, y0, z + Math.sin(a) * r0], [x + Math.cos(b) * r0, y0, z + Math.sin(b) * r0], [x + Math.cos(b) * r1, y1, z + Math.sin(b) * r1], [x + Math.cos(a) * r1, y1, z + Math.sin(a) * r1], col, t, [x + Math.cos(m) * 50, y1 < y0 ? y0 : y0, z + Math.sin(m) * 50]); }
  }
  lamp(x, y, z, power, col) { _c.set(col); this.lamps.push([x, y, z, power, _c.r, _c.g, _c.b]); }
  /** → geometry with the light in the colours. */
  geometry(ambient, power) { const it = this.bake(ambient, power); let r; do r = it.next(); while (!r.done); return r.value; }
  /** The light of the lamps into the colours, in parts for the job queue. */
  *bake(ambient = 0.34, power = 0.62) {
    const { p, n, c, t } = this, L = this.lamps;
    for (let i = 0; i < p.length; i += 3) {
      if (i % 2400 === 2397) yield; if (t[i / 3] === T.glow) continue; let r = ambient, g = ambient, b = ambient; const nx = n[i], ny = n[i + 1], nz = n[i + 2];
      for (const q of L) { const dx = q[0] - p[i], dz = q[2] - p[i + 2], dy = q[1] - p[i + 1], d2 = dx * dx + dy * dy + dz * dz; if (d2 > 150) continue; const d = Math.sqrt(d2) || 1, f = (q[3] * (0.28 + 0.72 * Math.max(0, (nx * dx + ny * dy + nz * dz) / d)) * (1 - d2 / 150)) / (1 + d2 * 0.16); r += f * q[4]; g += f * q[5]; b += f * q[6]; }
      c[i] *= r * power; c[i + 1] *= g * power; c[i + 2] *= b * power;
    }
    const g = new THREE.BufferGeometry(), set = (k, a, m) => g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(a), m)); set('position', p, 3); set('normal', n, 3); set('color', c, 3); set('aT', t, 1); g.computeBoundingSphere(); return g;
  }
}

/** One material for everything of stone: pattern by the kind of surface, metres from the position. Polished floors show the lamps of the ceiling. */
export function stoneMaterial(lampsAt) {
  const m = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uLamp = { value: lampsAt }; // y of the lamps, distance of the rows from the middle, step along z, first z
    sh.vertexShader = 'attribute float aT; varying float vT; varying vec3 vL; varying vec3 vNn; varying vec3 vEye;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vT = aT; vL = position; vNn = normal; vEye = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;');
    sh.fragmentShader = `varying float vT; varying vec3 vL; varying vec3 vNn; varying vec3 vEye; uniform vec4 uLamp;
      float h2(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(.1031,.1030,.0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      float vn(vec2 p){ vec2 i = floor(p), f = p - i; f = f*f*(3.-2.*f); return mix(mix(h2(i), h2(i+vec2(1,0)), f.x), mix(h2(i+vec2(0,1)), h2(i+vec2(1,1)), f.x), f.y); }
      float joint(vec2 p, vec2 size, float w){ vec2 q = p / size, d = abs(fract(q - .5) - .5) * size, a = fwidth(p) + 1e-4; vec2 l = 1. - smoothstep(vec2(w), vec2(w) + a * 1.5, d); return max(l.x, l.y) * clamp(w * 3. / max(a.x, a.y), 0., 1.); }
      ` + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      { int k = int(vT + .5); vec3 n = abs(vNn); vec2 p = n.y > max(n.x, n.z) ? vL.xz : n.x > n.z ? vec2(vL.z, vL.y) : vL.xy; vec3 c = diffuseColor.rgb;
        if (k == 1) { vec2 s = vec2(.6); c *= .9 + .16 * h2(floor(p / s)) + .12 * (vn(p * 26.) - .5) + .1 * (vn(p * 7.) - .5); c *= 1. - .32 * joint(p, s, .004);
          vec3 V = normalize(vEye - vL); float t = (uLamp.x - vL.y) / max(V.y, .03); vec2 hit = vL.xz - V.xz * t; float row = abs(abs(hit.x - floor((hit.x + 12.) / 24.) * 24.) - uLamp.y), al = abs(fract((hit.y - uLamp.w) / uLamp.z + .5) - .5) * uLamp.z, soft = .12 + t * .018, fr = .05 + .55 * pow(1. - max(V.y, 0.), 3.);
          float g = (1. - smoothstep(.3, .3 + soft * 3., row)) * (1. - smoothstep(.34, .34 + soft * 5., al)); c += vec3(1., .95, .85) * g * fr * 1.3 * step(0., uLamp.x - vL.y) / (1. + t * .03); c = mix(c, c + .05, fr); }
        else if (k == 2) { vec2 s = vec2(.9, 1.2); vec2 id = floor(p / s); float v = vn(p * vec2(1.3, 2.1) + id * 7.3), w = vn(p * 4.1 + v * 3. + id * 3.1); float vein = smoothstep(.07, .0, abs(w - .5)) * .22; c *= .93 + .12 * h2(id) + .1 * (v - .5); c = mix(c, c * vec3(.72, .69, .66), vein); c *= 1. - .25 * joint(p, s, .003); }
        else if (k == 3) { vec2 s = vec2(.3, .15); vec2 q = p; q.x += step(.5, fract(p.y / .3)) * .15; c *= .93 + .14 * h2(floor(q / s)); c = mix(c, c * .62, joint(q, s, .004)); }
        else if (k == 4) { c *= .84 + .26 * vn(p * 1.1) + .12 * vn(p * 9.); c *= 1. - .25 * joint(p, vec2(2., 1.5), .008); }
        else if (k == 5) c *= 1.9;
        else if (k == 6) { float a = fract(p.x / .3), e = clamp(.06 / max(fwidth(p.x), 1e-4), 0., 1.); c *= mix(.95, .84 + .2 * smoothstep(.0, .5, abs(a - .5)) , e); }
        else if (k == 7) { vec2 s = vec2(1.5), q = abs(fract(p / s) - .5); float e = smoothstep(.43, .4, max(q.x, q.y)); c *= mix(1.05, .86, e); c *= 1. - .2 * smoothstep(.02, .0, abs(max(q.x, q.y) - .42)); }
        else if (k == 8) { vec2 s = vec2(.26, .078); vec2 q = p; q.x += step(.5, fract(p.y / .156)) * .13; c *= .8 + .34 * h2(floor(q / s)); c = mix(c, vec3(.5, .45, .4) * max(max(c.r, c.g), .15) * 1.6, joint(q, s, .005) * .7); }
        diffuseColor.rgb = c; }`);
  };
  m.customProgramCacheKey = () => 'metrostone1'; return m;
}

// ---- words and ornaments
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; };
const FONT = '"Trebuchet MS", "Segoe UI", sans-serif';
function fit(g, s, w, px, weight = 700) { do { g.font = `${weight} ${px}px ${FONT}`; px -= 2; } while (g.measureText(s).width > w && px > 12); }
const ARTS = {
  rails(g, w, h) { g.lineWidth = 7; for (const y of [h * 0.36, h * 0.64]) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); } for (let x = 20; x < w; x += 40) { g.beginPath(); g.moveTo(x, h * 0.26); g.lineTo(x, h * 0.74); g.stroke(); } for (let x = 100; x < w; x += 200) { g.beginPath(); g.arc(x, h / 2, h * 0.34, 0, 7); g.fill(); g.save(); g.fillStyle = '#e9dcc2'; g.beginPath(); g.arc(x, h / 2, h * 0.1, 0, 7); g.fill(); g.restore(); } },
  baskets(g, w, h) { for (let x = 50; x < w; x += 100) { g.beginPath(); g.moveTo(x - 30, h * 0.5); g.lineTo(x + 30, h * 0.5); g.lineTo(x + 20, h * 0.85); g.lineTo(x - 20, h * 0.85); g.fill(); g.lineWidth = 5; g.beginPath(); g.arc(x, h * 0.5, 26, Math.PI, 0); g.stroke(); for (const d of [-15, 0, 15]) { g.beginPath(); g.arc(x + d, h * 0.44, 9, 0, 7); g.fill(); } } },
  ribbon(g, w, h) { g.lineWidth = 9; for (const s of [0, Math.PI]) { g.beginPath(); for (let x = 0; x <= w; x += 6) g[x ? 'lineTo' : 'moveTo'](x, h / 2 + Math.sin((x / w) * Math.PI * 8 + s) * h * 0.3); g.stroke(); } for (let x = w / 16; x < w; x += w / 8) { g.beginPath(); g.moveTo(x, h * 0.34); g.lineTo(x + 14, h / 2); g.lineTo(x, h * 0.66); g.lineTo(x - 14, h / 2); g.fill(); } },
  tracks(g, w, h) { g.lineWidth = 6; for (let i = 0; i < 4; i++) { g.beginPath(); for (let x = 0; x <= w; x += 8) g[x ? 'lineTo' : 'moveTo'](x, h * (0.2 + i * 0.2) + Math.sin((x / w) * Math.PI * 4) * h * 0.1); g.stroke(); } },
  towers(g, w, h) { for (let x = 0; x < w; x += 128) { g.fillRect(x + 8, h * 0.45, 52, h * 0.45); g.beginPath(); g.moveTo(x + 2, h * 0.45); g.lineTo(x + 34, h * 0.1); g.lineTo(x + 66, h * 0.45); g.fill(); for (let i = 0; i < 3; i++) g.fillRect(x + 70 + i * 20, h * 0.58, 12, h * 0.32); } },
  books(g, w, h) { g.lineWidth = 6; for (let x = 64; x < w; x += 128) { g.beginPath(); g.moveTo(x, h * 0.35); g.quadraticCurveTo(x - 24, h * 0.16, x - 46, h * 0.3); g.lineTo(x - 46, h * 0.78); g.quadraticCurveTo(x - 24, h * 0.64, x, h * 0.84); g.quadraticCurveTo(x + 24, h * 0.64, x + 46, h * 0.78); g.lineTo(x + 46, h * 0.3); g.quadraticCurveTo(x + 24, h * 0.16, x, h * 0.35); g.lineTo(x, h * 0.84); g.stroke(); } },
  stars(g, w, h) { g.lineWidth = 4; for (let x = 32; x < w; x += 64) { const y = h * (0.5 + 0.24 * Math.sin(x * 0.021)); g.beginPath(); g.arc(x, y, 9, 0, 7); g.fill(); g.beginPath(); g.moveTo(x, y); g.lineTo(x + 64, h * (0.5 + 0.24 * Math.sin((x + 64) * 0.021))); g.stroke(); } },
  houses(g, w, h) { for (let x = 0, i = 0; x < w; x += 64, i++) { const t = h * [0.25, 0.45, 0.15, 0.35][i % 4]; g.fillRect(x + 4, t, 52, h * 0.9 - t); g.save(); g.globalCompositeOperation = 'destination-out'; for (let y = t + 10; y < h * 0.82; y += 16) for (let k = 0; k < 3; k++) g.fillRect(x + 11 + k * 15, y, 8, 8); g.restore(); } },
  leaves(g, w, h) { g.lineWidth = 5; g.beginPath(); for (let x = 0; x <= w; x += 6) g[x ? 'lineTo' : 'moveTo'](x, h / 2 + Math.sin((x / w) * Math.PI * 8) * h * 0.14); g.stroke(); for (let x = 16, s = 1; x < w; x += 32, s = -s) { g.save(); g.translate(x, h / 2 + Math.sin((x / w) * Math.PI * 8) * h * 0.14); g.rotate(s * 0.9); g.beginPath(); g.ellipse(0, -s * 24, 11, 25, 0, 0, 7); g.fill(); g.restore(); } },
  grid(g, w, h) { for (let x = 0, i = 0; x < w; x += 32, i++) for (let j = 0; j < 4; j++) if ((i * 7 + j * 5) % 3) g.fillRect(x + 3, h * (0.1 + j * 0.2), 26, h * 0.15); },
  rings(g, w, h) { g.lineWidth = 8; for (let x = 64; x < w; x += 96) { g.beginPath(); g.arc(x, h / 2, h * 0.36, 0, 7); g.stroke(); g.beginPath(); g.arc(x, h / 2, h * 0.17, 0, 7); g.stroke(); } },
};
/** Lines of text on one sheet; each entry says where it is. */
class Sheet {
  constructor(w, h) { [this.c, this.g] = canvas(w, h); this.w = w; this.h = h; this.y = 0; this.P = []; this.U = []; }
  /** A board: parts of text from left to right. bg, and for each part {s, col, badge} */
  row(h, draw, w = this.w) { const r = [0, this.y, w, h]; const g = this.g; g.save(); g.translate(0, this.y); g.beginPath(); g.rect(0, 0, w, h); g.clip(); draw(g, w, h); g.restore(); this.y += h + 2; return r; }
  board(text, { bg = '#23282f', fg = '#ffffff', badges = [], exit = false, h = 76, w = this.w } = {}) {
    return this.row(h, (g) => { g.fillStyle = bg; g.fillRect(0, 0, w, h); g.textBaseline = 'middle'; let x = 22; if (exit) { g.strokeStyle = '#ffd75e'; g.lineWidth = 8; g.beginPath(); g.moveTo(x + 22, h * 0.78); g.lineTo(x + 22, h * 0.24); g.moveTo(x + 4, h * 0.44); g.lineTo(x + 22, h * 0.22); g.lineTo(x + 40, h * 0.44); g.stroke(); x += 62; } for (const b of badges) { g.fillStyle = COLORS[b]; g.beginPath(); g.arc(x + 25, h / 2, 25, 0, 7); g.fill(); g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = `800 34px ${FONT}`; g.fillText(b, x + 25, h / 2 + 2); x += 62; } g.fillStyle = fg; g.textAlign = 'left'; fit(g, text, w - x - 20, Math.round(h * 0.58)); g.fillText(text, x, h / 2 + 2); }, w);
  }
  /** Puts a piece of the sheet on a rectangle: o = lower left corner seen by the reader, u = to the right, v = up */
  put(r, o, u, v) { const [x, y, w, h] = r, a = x / this.w, b = (x + w) / this.w, c = 1 - (y + h) / this.h, d = 1 - y / this.h, V = [o, o.map((e, i) => e + u[i]), o.map((e, i) => e + u[i] + v[i]), o.map((e, i) => e + v[i])], Q = [[a, c], [b, c], [b, d], [a, d]]; for (const i of [0, 1, 2, 0, 2, 3]) { this.P.push(...V[i]); this.U.push(...Q[i]); } }
  /** Two sides, hanging across the way: seen from +z and from -z. */
  hang(front, back, x, y, z, w, h) { if (front) this.put(front, [x - w / 2, y, z + 0.06], [w, 0, 0], [0, h, 0]); if (back) this.put(back, [x + w / 2, y, z - 0.06], [-w, 0, 0], [0, h, 0]); }
  /** What has been put so far; a second call makes a second mesh of the same picture. */
  mesh() { if (!this.m) { const t = new THREE.CanvasTexture(this.c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; this.m = new THREE.MeshBasicMaterial({ map: t, fog: false, color: '#e8e8e8' }); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.U, 2)); g.computeBoundingSphere(); this.P = []; this.U = []; const m = new THREE.Mesh(g, this.m); m.name = 'metro signs'; return m; }
}
/** Scheme of the three lines. */
function scheme(g, w, h, net, here) {
  g.fillStyle = '#f7f5ee'; g.fillRect(0, 0, w, h); g.fillStyle = '#23282f'; g.font = `800 40px ${FONT}`; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText('Схема ліній метро', 34, 42);
  const S = net.stations, X = S.map((s) => s.x), Z = S.map((s) => s.z), x0 = Math.min(...X), x1 = Math.max(...X), z0 = Math.min(...Z), z1 = Math.max(...Z), at = (s) => [90 + ((s.x - x0) / (x1 - x0)) * (w - 270), 120 + ((s.z - z0) / (z1 - z0)) * (h - 220)];
  for (const way of net.ways) { if (way.dir) continue; g.strokeStyle = way.color; g.lineWidth = 15; g.lineJoin = g.lineCap = 'round'; g.beginPath(); way.halls.forEach((i, k) => { const q = at(S[net.halls[i].st]); g[k ? 'lineTo' : 'moveTo'](...q); }); g.stroke(); }
  g.font = `700 21px ${FONT}`; S.forEach((s, i) => { const [x, y] = at(s), names = s.halls.map((k) => net.halls[k]); g.fillStyle = '#fff'; g.strokeStyle = '#23282f'; g.lineWidth = 6; g.beginPath(); g.arc(x, y, names.length > 1 ? 17 : 11, 0, 7); g.fill(); g.stroke(); if (i === here) { g.fillStyle = '#d33a2c'; g.beginPath(); g.arc(x, y, 7, 0, 7); g.fill(); } const left = x > w - 260; g.textAlign = left ? 'right' : 'left'; names.forEach((q, j) => { g.fillStyle = COLORS[q.line]; g.fillText(uk(q.name), x + (left ? -24 : 24), y - 15 - (names.length - 1 - j) * 24); }); });
}
const wallX = (S, r, x, y, z, len, h, side) => S.put(r, side > 0 ? [x, y, z - len / 2] : [x, y, z + len / 2], [0, 0, side > 0 ? len : -len], [0, h, 0]); // on a wall that looks to +x (side 1) or -x (-1)

// ---- pieces
function steps(M, hx, za, drop, yb, col, edge) {
  const n = Math.round(drop / 0.1533), rise = drop / n, run = rise / SLOPE;
  for (let i = 0; i < n; i++) { const y = yb - i * rise, z = za - i * run; M.quad([hx - W_ST, y, z], [hx + W_ST, y, z], [hx + W_ST, y - rise, z], [hx - W_ST, y - rise, z], edge, 0, [hx, y - 1, z - 50]); M.quad([hx - W_ST, y - rise, z], [hx + W_ST, y - rise, z], [hx + W_ST, y - rise, z - run], [hx - W_ST, y - rise, z - run], col, T.granite, [hx, y + 50, z]); }
}
/** Side of a flight between its floor and the height top(z). */
function flank(M, x, za, zb, floor, top, col, t, to) { const n = Math.max(1, Math.round(Math.abs(za - zb) / 1.2)); for (let i = 0; i < n; i++) { const a = za + ((zb - za) * i) / n, b = za + ((zb - za) * (i + 1)) / n, m = (floor(a) + top(a)) / 2, k = (floor(b) + top(b)) / 2; M.quad([x, floor(a), a], [x, floor(b), b], [x, k, b], [x, m, a], col, t, to); M.quad([x, m, a], [x, k, b], [x, top(b), b], [x, top(a), a], col, t, to); } }

/** Stairs from the street, vestibules, turnstiles, passage. */
export function station(net, k, mats) {
  const st = net.stations[k], P = net.plans[st.plan], M = new Mass(), S = new Sheet(1024, 1024), { V, z1, z2, zh, gate } = P, look = LOOKS[net.halls[st.halls[0]].name] || LOOKS['Вокзальная'], wall = look.wall, line = COLORS[net.halls[st.halls[0]].line], G = '#8f8a84', top = (z) => Math.min(-0.12, (z - UP) * SLOPE + LOW), floor = (z) => (z - UP) * SLOPE;
  steps(M, 0, UP, P.up ? -V : -V, 0, '#9a938c', '#6d6761');
  for (const s of [-1, 1]) { flank(M, s * W_ST, UP, -3.35, (z) => floor(z) - 0.2, () => 0, wall, look.wt, [0, V, -5]); flank(M, s * W_ST, -3.35, z1, (z) => floor(z) - 0.2, top, wall, look.wt, [0, V, -5]); for (let z = UP - 0.4, i = 0; z > z1 + 0.6; z -= 1.6, i++) M.box(s * W_ST - (s > 0 ? 0.1 : 0), s * W_ST + (s > 0 ? 0 : 0.1), floor(z) + 0.84, floor(z) + 0.9, z - 0.03, z + 0.03, '#5d6167'); M.quad([s * (W_ST - 0.1), 0.9, UP], [s * (W_ST - 0.1), floor(z1) + 0.9, z1], [s * (W_ST - 0.1), floor(z1) + 0.96, z1], [s * (W_ST - 0.1), 0.96, UP], '#c3c7cb', 0, [0, 0, 0]); M.quad([s * (W_ST - 0.1), 0.96, UP], [s * (W_ST - 0.1), floor(z1) + 0.96, z1], [s * (W_ST - 0.04), floor(z1) + 0.96, z1], [s * (W_ST - 0.04), 0.96, UP], '#dfe2e4', 0, [0, 9, 0]); }
  { const n = 12; for (let i = 0; i < n; i++) { const a = -3.35 + ((z1 + 3.35) * i) / n, b = -3.35 + ((z1 + 3.35) * (i + 1)) / n; M.quad([-W_ST, top(a), a], [W_ST, top(a), a], [W_ST, top(b), b], [-W_ST, top(b), b], look.ceil, 0, [0, -50, a]); } M.quad([-W_ST, top(-3.35), -3.35], [W_ST, top(-3.35), -3.35], [W_ST, 0.06, -3.35], [-W_ST, 0.06, -3.35], look.ceil, 0, [0, 0, 9]); }
  for (let z = -4.6; z > z1 + 0.5; z -= 2.4) { M.box(-0.6, 0.6, top(z) - 0.1, top(z) - 0.02, z - 0.14, z + 0.14, look.warm, T.glow); M.lamp(0, top(z) - 0.4, z, 0.9, look.warm); }
  const room = (hx, za, street) => {
    const mid = [hx, V + 1.3, (za + z2) / 2], hole = P.twin && (street ? 1 : -1), d = za - z2; M.panel([hx - W_ROOM, V, za], [2 * W_ROOM, 0, 0], [0, 0, -d], look.floor, T.granite, mid); M.panel([hx - W_ROOM, V + LOW, za], [2 * W_ROOM, 0, 0], [0, 0, -d], look.ceil, T.coffer, mid);
    M.panel([hx - 1.2, V + 0.004, za], [2.4, 0, 0], [0, 0, -d], look.floor2, T.granite, [hx, V + 9, za]);
    for (const s of [-1, 1]) { const x = hx + s * W_ROOM, to = [hx, V + 1, za]; if (s === hole) { M.panel([x, V, za], [0, 0, gate - 1.4 - za], [0, LOW, 0], wall, look.wt, to); M.panel([x, V, gate - 4.2], [0, 0, z2 - gate + 4.2], [0, LOW, 0], wall, look.wt, to); M.panel([x, V + LOW - 0.2, gate - 1.4], [0, 0, -2.8], [0, 0.2, 0], wall, 0, to); } else M.panel([x, V, za], [0, 0, -d], [0, LOW, 0], wall, look.wt, to);
      M.box(Math.min(x, x - s * 0.04), Math.max(x, x - s * 0.04), V, V + 0.16, z2, gate - 4.2, look.trim); }
    for (const [z, open, way] of [[za, street, -1], [z2, true, 1]]) { const to = [hx, V + 1, z + way * 5]; if (!open) { M.panel([hx - W_ROOM, V, z], [2 * W_ROOM, 0, 0], [0, LOW, 0], wall, look.wt, to); continue; } for (const s of [-1, 1]) M.panel([hx + s * W_ST, V, z], [s * (W_ROOM - W_ST), 0, 0], [0, LOW, 0], wall, look.wt, to); for (const s of [-1, 1]) M.box(hx + s * W_ST - 0.07, hx + s * W_ST + 0.07, V, V + LOW, z + (way > 0 ? 0 : -0.05), z + (way > 0 ? 0.05 : 0), look.trim); }
    for (let z = za - 1.1; z > z2 + 0.4; z -= 2.1) for (const x of [-2.3, 2.3]) { M.box(hx + x - 0.34, hx + x + 0.34, V + LOW - 0.05, V + LOW - 0.01, z - 0.34, z + 0.34, look.warm, T.glow); M.lamp(hx + x, V + LOW - 0.35, z, 0.85, look.warm); }
    // the shaft down to the platform
    const f = (z) => V + (z - z2) * SLOPE, e = zh; steps(M, hx, z2, V - P.P, V, '#9a938c', '#6d6761');
    for (const s of [-1, 1]) { flank(M, hx + s * W_ST, z2, e, (z) => f(z) - 0.2, () => V + LOW, wall, look.wt, [hx, V, z2]); M.quad([hx + s * (W_ST - 0.1), V + 0.9, z2], [hx + s * (W_ST - 0.1), P.P + 0.9, P.z3], [hx + s * (W_ST - 0.1), P.P + 0.96, P.z3], [hx + s * (W_ST - 0.1), V + 0.96, z2], '#c3c7cb', 0, [hx, V, z2]); M.quad([hx + s * (W_ST - 0.1), V + 0.96, z2], [hx + s * (W_ST - 0.1), P.P + 0.96, P.z3], [hx + s * (W_ST - 0.04), P.P + 0.96, P.z3], [hx + s * (W_ST - 0.04), V + 0.96, z2], '#dfe2e4', 0, [hx, V + 50, z2]); }
    M.panel([hx - W_ST, V + LOW, z2], [2 * W_ST, 0, 0], [0, 0, e - z2], look.ceil, 0, [hx, V, z2]); M.quad([hx - W_ST, P.P + HALL_H, e], [hx + W_ST, P.P + HALL_H, e], [hx + W_ST, V + LOW, e], [hx - W_ST, V + LOW, e], wall, look.wt, [hx, V, z2]); M.box(hx - 0.6, hx + 0.6, V + LOW - 0.08, V + LOW - 0.01, z2 - 2.2, z2 - 1.9, look.warm, T.glow); M.lamp(hx, V + LOW - 0.4, z2 - 2, 1.1, look.warm);
  };
  room(0, z1, true); const H = st.halls.map((i) => net.halls[i]);
  // turnstiles: cabinets with a lamp, low leaves of glass between them
  for (let i = -3; i <= 3; i++) { const x = i * 1.4 + (i < 0 ? 0.7 : i > 0 ? -0.7 : 0); if (!i) continue; M.box(x - 0.14, x + 0.14, V, V + 1.02, gate - 0.62, gate + 0.62, '#aeb4b9', T.flute); M.box(x - 0.16, x + 0.16, V + 1.02, V + 1.06, gate - 0.65, gate + 0.65, '#3a4047'); M.box(x - 0.05, x + 0.05, V + 1.061, V + 1.07, gate + 0.3, gate + 0.5, '#6fe08a', T.glow); }
  for (let i = -2; i <= 2; i++) for (const s of [-1, 1]) M.box(i * 1.4 + (s < 0 ? -0.55 : 0.04), i * 1.4 + (s < 0 ? -0.04 : 0.55), V + 0.3, V + 0.95, gate - 0.02, gate + 0.02, '#a9c7d2');
  for (const s of [-1, 1]) M.box(s > 0 ? 3.64 : -W_ROOM, s > 0 ? W_ROOM : -3.64, V, V + 1.0, gate - 0.05, gate + 0.05, '#8f969c');
  // booth of the attendant and a bench
  M.box(-W_ROOM, -W_ROOM + 0.9, V, V + 1.0, z1 - 2.6, z1 - 1.0, look.trim); M.box(-W_ROOM, -W_ROOM + 0.9, V + 1.0, V + 2.1, z1 - 2.6, z1 - 1.0, '#b8d3da'); M.box(W_ROOM - 0.5, W_ROOM - 0.06, V + 0.4, V + 0.47, z1 - 3.2, z1 - 1.0, '#9a6b3c'); for (const z of [z1 - 1.3, z1 - 2.9]) M.box(W_ROOM - 0.45, W_ROOM - 0.1, V, V + 0.4, z - 0.05, z + 0.05, '#4a4e53');
  if (P.twin) {
    const hx = H[1].hx, a = gate - 1.4, c = gate - 4.2, w = hx - 2 * W_ROOM, m = [hx / 2, V + 1, (a + c) / 2]; room(hx, gate - 0.4, false); M.panel([W_ROOM, V, a], [w, 0, 0], [0, 0, c - a], look.floor, T.granite, m); M.panel([W_ROOM, V + LOW - 0.2, a], [w, 0, 0], [0, 0, c - a], look.ceil, 0, m); for (const z of [a, c]) M.panel([W_ROOM, V, z], [w, 0, 0], [0, LOW - 0.2, 0], wall, look.wt, m); for (let x = W_ROOM + 1.5; x < hx - W_ROOM; x += 3) { M.box(x - 0.6, x + 0.6, V + LOW - 0.25, V + LOW - 0.21, m[2] - 0.12, m[2] + 0.12, look.warm, T.glow); M.lamp(x, V + LOW - 0.5, m[2], 0.9, look.warm); }
  }
  // words
  const B = (i) => [H[i].line], name = S.board(`Станція «${uk(H[0].name)}»`, { bg: line, h: 92 }), exit = S.board('Вихід у місто', { exit: true, w: 620 }), down = S.board(P.twin ? `До поїздів: ${uk(H[0].name)}` : 'До поїздів', { badges: B(0) });
  const boards = [], own = (z, build) => { const { P: p0, U: u0 } = S, m = new Mass(), b = new THREE.Group(); S.P = []; S.U = []; build(m); b.add(new THREE.Mesh(m.geometry(0.36), mats.room), S.mesh()); S.P = p0; S.U = u0; b.userData.z = z; b.name = 'metro board'; boards.push(b); }; // hidden by metro.js when they hang between the viewer and the player
  own(z1 - 0.15, (M) => { S.put(name, [-W_ST + 0.1, V + LOW - 0.34, z1 - 0.012], [2 * W_ST - 0.2, 0, 0], [0, 0.3, 0]); S.hang(null, exit, 0, V + LOW - 0.5, z1 - 0.3, 2.9, 0.36); M.box(-1.5, 1.5, V + LOW - 0.52, V + LOW - 0.12, z1 - 0.345, z1 - 0.255, '#1b1f25'); });
  own(z2 + 0.14, () => S.hang(down, null, 0, V + LOW - 0.44, z2 + 0.14, 3.2, 0.24)); { const f = S.row(64, (g, w, h) => { g.fillStyle = '#eef0f1'; g.fillRect(0, 0, w, h); g.fillStyle = '#23282f'; fit(g, 'Каса · оплата проїзду на турнікеті', w - 40, 40); g.textBaseline = 'middle'; g.fillText('Каса · оплата проїзду на турнікеті', 20, h / 2); }, 760); wallX(S, f, -W_ROOM + 0.91, V + 1.75, z1 - 1.8, 1.5, 0.14, 1); }
  const map = S.row(520, (g, w, h) => scheme(g, w, h, net, k), 900); wallX(S, map, -W_ROOM + 0.02, V + 0.95, gate - 2.6, 2.3, 1.33, 1); wallX(S, map, W_ROOM - 0.02, V + 0.95, z1 - 2.1, 2.3, 1.33, -1);
  if (P.twin) { const to = S.board(`Перехід: «${uk(H[1].name)}»`, { badges: B(1) }), fro = S.board(`Перехід: «${uk(H[0].name)}», вихід у місто`, { badges: B(0) }), dn = S.board(`До поїздів: ${uk(H[1].name)}`, { badges: B(1) }), hx = H[1].hx, z = gate - 2.8; wallX(S, to, W_ROOM - 0.03, V + LOW - 0.17, z, 2.5, 0.15, -1); S.put(to, [W_ROOM + 0.5, V + 1.7, gate - 4.19], [3.6, 0, 0], [0, 0.27, 0]); S.put(fro, [hx - W_ROOM - 0.5, V + 1.7, gate - 1.41], [-3.6, 0, 0], [0, 0.27, 0]); S.hang(dn, null, hx, V + LOW - 0.44, z2 + 0.14, 3.2, 0.24); }
  const g = new THREE.Group(), mesh = new THREE.Mesh(M.geometry(0.36), mats.room); mesh.name = 'metro vestibule'; g.add(mesh, S.mesh(), ...boards); g.boards = boards; g.name = 'metro station'; g.tris = M.p.length / 9;
  // daylight at the top of the stairs while the city itself is not drawn
  const day = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 3), new THREE.MeshBasicMaterial({ fog: false, side: THREE.DoubleSide })); day.position.set(0, -1.1, -3.3); day.visible = false; day.name = 'metro day'; g.add(day); g.day = day; return g;
}

/** Platform with its two tracks. */
/** One hall, in parts: a job for app.perf.jobs, returns the group. */
export function* hall(net, i, mats) {
  const H = net.halls[i], st = net.stations[H.st], P = net.plans[st.plan], L = LOOKS[H.name] || LOOKS['Вокзальная'], M = new Mass(), S = new Sheet(2048, 1024), y = P.P, za = P.zh, zb = P.zb, len = za - zb, mid = (za + zb) / 2, hx = 0, to = [hx, y + 1.8, mid], along = [0, 0, -len], arch = L.vault === 'arch', sheet = (pts, col, t) => { for (let k = 0; k + 1 < pts.length; k++) { const [a, b] = [pts[k], pts[k + 1]]; M.panel([a[0], y + a[1], za], [b[0] - a[0], b[1] - a[1], 0], along, col, t, [hx, y + 1.8, za], 2); } };
  // floor with a carpet of a second stone, edge, warning line
  M.panel([-HALF_P, y, za], [2 * HALF_P, 0, 0], along, L.floor, T.granite, to, 1.2); for (const s of [-1, 1]) { M.panel([s * 2.05, y + 0.005, P.z3 - 1], [s * 0.3, 0, 0], [0, 0, zb - P.z3 + 2], L.floor2, T.granite, [0, y + 9, mid]); M.panel([s * 3.62, y + 0.006, za], [s * 0.1, 0, 0], along, '#f2c230', 0, [0, y + 9, mid]); M.panel([s * 4.05, y + 0.006, za], [s * 0.25, 0, 0], along, '#d9d5cd', T.granite, [0, y + 9, mid]); }
  for (let z = P.z3 - 3.5; z > zb + 3; z -= 6) M.quad([-0.85, y + 0.005, z], [0, y + 0.005, z + 0.85], [0.85, y + 0.005, z], [0, y + 0.005, z - 0.85], L.floor2, T.granite, [0, y + 9, z]);
  for (const s of [-1, 1]) {
    yield; M.panel([s * HALF_P, y - BED, za], along, [0, BED, 0], '#77736d', T.concrete, [s * 9, y, mid]); M.panel([s * HALF_P, y - BED, za], [s * (WALL - HALF_P), 0, 0], along, '#4b4845', T.concrete, [0, 50, mid]);
    for (const r of [-0.76, 0.76]) M.box(s * TRACK + r - 0.04, s * TRACK + r + 0.04, y - BED, y - 1.1, zb, za, '#8d8f91', 0, 'bfk'); for (let z = za - 0.5; z > zb; z -= 1.2) M.box(s * TRACK - 1.2, s * TRACK + 1.2, y - BED, y - BED + 0.05, z - 0.13, z + 0.13, '#3a3430', 0, 'bk');
    const hi = arch ? 3.0 : L.vault === 'triple' ? 3.3 : 3.9; M.panel([s * WALL, y - BED, za], along, [0, BED + 0.9, 0], '#6a665f', T.concrete, [0, y, mid]); M.panel([s * WALL, y + 0.9, za], along, [0, hi - 0.9, 0], L.wall, L.wt, [0, y, mid], 1.6); M.box(Math.min(s * WALL, s * (WALL - 0.05)), Math.max(s * WALL, s * (WALL - 0.05)), y + 0.84, y + 0.94, zb, za, L.trim);
  }
  yield;
  // ceiling
  const A = (x0, y0, x1, y1, up, n) => Array.from({ length: n + 1 }, (_, k) => { const q = k / n; return [x0 + (x1 - x0) * q, y0 + (y1 - y0) * q + Math.sin(q * Math.PI) * up]; });
  if (arch) { sheet(A(-WALL, 3.0, WALL, 3.0, 1.55, 12), L.ceil, T.coffer); for (let z = za - 3; z > zb; z -= 6) for (const p of [A(-WALL, 2.97, WALL, 2.97, 1.5, 12)]) for (let k = 0; k < 12; k++) M.panel([p[k][0], y + p[k][1], z], [p[k + 1][0] - p[k][0], p[k + 1][1] - p[k][1], 0], [0, 0, -0.35], L.stone, 0, [0, y, z]); }
  else if (L.vault === 'triple') { for (const s of [-1, 1]) sheet(A(s * WALL, 3.3, s * 3.05, 3.3, 0.75, 6), L.ceil, 0); for (const s of [-1, 1]) M.panel([s * 3.05, y + 3.3, za], [s * -0.9, 0, 0], along, L.stone, 0, to); sheet(A(-2.15, 3.3, 2.15, 3.3, 1.2, 8), L.ceil, T.coffer); }
  else { for (const s of [-1, 1]) { sheet([[s * WALL, 3.9], [s * 3.1, 3.9]], L.ceil, T.flute); sheet([[s * 3.1, 3.9], [s * 3.1, 3.62]], L.stone, 0); sheet([[s * 3.1, 3.62], [s * 2.1, 3.62]], L.stone, 0); sheet([[s * 2.1, 3.62], [s * 2.1, 4.45]], L.ceil, 0); } sheet([[-2.1, 4.45], [2.1, 4.45]], L.ceil, T.coffer); }
  // columns where the solids stand
  for (const [cx, cz] of P.cols?.[st.halls.indexOf(i)] || []) {
    yield;
    const top = y + (L.vault === 'triple' ? 3.3 : 3.62), x = cx; M.box(x - 0.42, x + 0.42, y, y + 0.14, cz - 0.42, cz + 0.42, L.trim, 0, 'b');
    if (L.col === 'round') M.turn(x, cz, [[y + 0.14, 0.36], [y + 0.3, 0.3], [top - 0.5, 0.3], [top - 0.3, 0.33], [top, 0.48]], 16, L.stone, L.wt === T.tile ? T.tile : T.marble);
    else if (L.col === 'eight') { M.turn(x, cz, [[y + 0.14, 0.38], [y + 0.34, 0.34], [top - 0.34, 0.34], [top, 0.5]], 8, L.stone, T.marble, 0.5); M.turn(x, cz, [[top - 0.42, 0.375], [top - 0.34, 0.375]], 8, L.trim, 0, 0.5); }
    else if (L.col === 'fan') M.turn(x, cz, [[y + 0.14, 0.26], [y + 1.9, 0.26], [top - 0.5, 0.34], [top - 0.15, 0.62], [top, 1.0]], 18, L.stone, T.flute);
    else if (L.col === 'pylon') { M.box(x - 0.36, x + 0.36, y + 0.14, top - 0.35, cz - 0.55, cz + 0.55, L.stone, T.marble, 'tb'); M.box(x - 0.42, x + 0.42, top - 0.35, top, cz - 0.7, cz + 0.7, L.trim, 0, 't'); M.box(x - 0.39, x + 0.39, y + 2.15, y + 2.45, cz - 0.16, cz + 0.16, L.warm, T.glow); }
    else { M.box(x - 0.32, x + 0.32, y + 0.14, top, cz - 0.32, cz + 0.32, L.stone, T.marble, 'tb'); for (const e of [-1, 1]) M.box(x + e * 0.32 - 0.02, x + e * 0.32 + 0.02, y + 0.5, top - 0.4, cz - 0.03, cz + 0.03, L.trim); }
    if (L.vault === 'triple') for (const e of [-1, 1]) for (let k = 0; k < 5; k++) { const a = (k / 5) * (Math.PI / 2), b = ((k + 1) / 5) * (Math.PI / 2), R = 2.3, q = (t) => [cz + e * (0.55 + R * (1 - Math.cos(t)) * 0.5), top - 0.75 + 0.75 * Math.sin(t)]; const [z0, y0] = q(a), [z2, y2] = q(b); for (const s of [-1, 1]) M.quad([x + s * 0.34, y0, z0], [x + s * 0.34, y2, z2], [x + s * 0.34, top, z2], [x + s * 0.34, top, z0], L.stone, 0, [x + s * 50, y0, z0]); M.quad([x - 0.34, y0, z0], [x + 0.34, y0, z0], [x + 0.34, y2, z2], [x - 0.34, y2, z2], L.stone, 0, [x, y0 - 50, z0 + e * 50]); }
  }
  yield;
  // lamps
  const cz0 = za - 4, hang = L.vault === 'triple' ? 4.4 : arch ? 4.5 : 4.45, power = arch ? 2.1 : 1.5;
  if (L.lamp === 'line') { for (const x of arch ? [-2.6, 2.6] : [-1.3, 1.3]) { const h = arch ? y + 3.0 + 1.55 * Math.sin(((x + WALL) / (2 * WALL)) * Math.PI) - 0.12 : y + hang - 0.06; for (let z = za - 1.5; z > zb + 1; z -= 3) M.box(x - 0.09, x + 0.09, h - 0.05, h, z - 1.2, z + 1.2, L.warm, T.glow); } }
  for (let z = cz0, k = 0; z > zb + 1; z -= 4, k++) {
    if (L.lamp === 'globe') { M.turn(0, z, [[y + hang - 0.55, 0.02], [y + hang, 0.02]], 4, L.trim); M.turn(0, z, [[y + hang - 0.98, 0.02], [y + hang - 0.93, 0.15], [y + hang - 0.78, 0.25], [y + hang - 0.63, 0.15], [y + hang - 0.55, 0.05]], 12, L.warm, T.glow); }
    else if (L.lamp === 'ring') { for (let q = 0; q < 16; q++) { const a = (q / 16) * 6.2832, b = ((q + 1) / 16) * 6.2832, r = 0.72, h = y + hang - 0.55, pt = (t, R, d) => [Math.cos(t) * R, h + d, z + Math.sin(t) * R]; M.quad(pt(a, r, 0), pt(b, r, 0), pt(b, r - 0.14, 0), pt(a, r - 0.14, 0), L.warm, T.glow, [0, -50, z]); M.quad(pt(a, r, 0), pt(b, r, 0), pt(b, r, 0.12), pt(a, r, 0.12), L.trim, 0, pt((a + b) / 2, 50, 0)); M.quad(pt(a, r - 0.14, 0), pt(b, r - 0.14, 0), pt(b, r - 0.14, 0.12), pt(a, r - 0.14, 0.12), L.warm, T.glow, [0, h, z]); } for (const a of [0.8, 2.9, 5]) M.turn(Math.cos(a) * 0.65, z + Math.sin(a) * 0.65, [[y + hang - 0.5, 0.012], [y + hang, 0.012]], 3, L.trim); }
    else if (L.lamp === 'square') for (const x of [-1.1, 1.1]) M.box(x - 0.42, x + 0.42, y + hang - 0.07, y + hang - 0.01, z - 0.42, z + 0.42, L.warm, T.glow);
    M.lamp(0, y + hang - 1.0, z, power * 1.5, L.warm); if (k % 1 === 0) for (const s of [-1, 1]) { M.lamp(s * 5.6, y + 3.0, z, power * 0.7, L.warm); if (!arch) M.box(s * 5.6 - 0.07, s * 5.6 + 0.07, y + (L.vault === 'triple' ? 4.0 : 3.88) - 0.06, y + (L.vault === 'triple' ? 4.0 : 3.88), z - 0.9, z + 0.9, L.warm, T.glow); }
  }
  yield;
  // end walls: with the stairs in front, the far one with a big picture; mouths of the tunnels beside them
  const top = HALL_H; for (const s of [-1, 1]) M.panel([s * W_ST, y, za], [s * (HALF_P - W_ST), 0, 0], [0, top, 0], L.wall, L.wt, [0, y + 1, zb]); M.panel([-HALF_P, y, zb], [2 * HALF_P, 0, 0], [0, top, 0], L.wall, L.wt, [0, y + 1, za]);
  for (const [z, d] of [[za, zb], [zb, za]]) for (const s of [-1, 1]) { const in0 = TRACK - 1.55, q = [0, y, d]; M.quad([s * HALF_P, y + 2.75, z], [s * WALL, y + 2.75, z], [s * WALL, y + top, z], [s * HALF_P, y + top, z], L.stone, L.wt, q); M.box(Math.min(s * in0, s * WALL), Math.max(s * in0, s * WALL), y + 2.68, y + 2.78, z - 0.05, z + 0.05, L.trim); M.quad([s * HALF_P, y - BED, z], [s * HALF_P, y + 2.75, z], [s * (HALF_P - 0.12), y + 2.75, z], [s * (HALF_P - 0.12), y - BED, z], L.trim, 0, q); }
  yield;
  // parapet of the stairs, benches
  const f = (z) => y + Math.max(0, (z - P.z3) * SLOPE); for (const s of [-1, 1]) { const x = s * W_ST, X = s * (W_ST + 0.15), e = P.z3; flank(M, X, za, e, () => y, (z) => f(z) + 1.0, L.wall, L.wt, [s * 50, y, za]); flank(M, x, za, e, (z) => f(z) - 0.2, (z) => f(z) + 1.0, L.wall, L.wt, [0, y, za]); M.quad([x, f(za) + 1, za], [X, f(za) + 1, za], [X, f(e) + 1, e], [x, f(e) + 1, e], L.trim, 0, [x, y + 90, e]); M.quad([x, y, e], [X, y, e], [X, y + 1, e], [x, y + 1, e], L.trim, 0, [x, y, zb]); }
  for (let z = P.z3 - 6; z > zb + 4; z -= 12) { M.box(-0.95, 0.95, y + 0.42, y + 0.48, z - 0.22, z + 0.22, '#9a6b3c'); for (const x of [-0.7, 0.7]) M.box(x - 0.04, x + 0.04, y, y + 0.42, z - 0.18, z + 0.18, '#4a4e53'); }
  yield;
  // words: the long band on the walls behind the tracks, boards, scheme
  const bandTitle = uk(H.name).toUpperCase();
  const band = S.row(150, (g, w, h) => { g.fillStyle = L.ink === '#f0dfc0' ? '#7c3a2a' : '#fbf8f0'; g.fillRect(0, 0, w, h); g.strokeStyle = g.fillStyle = L.ink; g.globalAlpha = 0.9; g.fillRect(0, 4, w, 7); g.fillRect(0, h - 11, w, 7); for (const x of [0, w - 560]) { g.save(); g.translate(x, 16); g.beginPath(); g.rect(0, 0, 560, h - 32); g.clip(); ARTS[L.art](g, 560, h - 32); g.restore(); } g.globalAlpha = 1; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = L.ink; fit(g, bandTitle, w - 1180, 92, 800); g.fillText(bandTitle, w / 2, h / 2 + 4); });
  yield;
  for (const s of [-1, 1]) for (const k of [-1, 0, 1]) wallX(S, band, s * (WALL - 0.03), y + 1.55, mid + k * 15.2, 14.6, 1.07, -s);
  const ways = net.ways.filter((w) => w.halls.includes(i)), ends = (w) => { const n = w.halls.indexOf(i), last = uk(net.halls[w.halls[w.halls.length - 1]].name); return n === w.halls.length - 1 ? 'Поїзд далі не йде, посадки немає' : `до станції «${last}»`; }, side = (w) => -w.sign[w.halls.indexOf(i)], left = ways.find((w) => side(w) < 0), right = ways.find((w) => side(w) > 0), C = COLORS[H.line];
  const pair = (a, b) => S.row(96, (g, w, h) => { g.fillStyle = '#23282f'; g.fillRect(0, 0, w, h); g.fillStyle = C; g.fillRect(0, h - 10, w, 10); g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.textAlign = 'left'; fit(g, `←  ${ends(a)}`, w / 2 - 50, 50); g.fillText(`←  ${ends(a)}`, 24, h / 2 - 3); g.textAlign = 'right'; fit(g, `${ends(b)}  →`, w / 2 - 50, 50); g.fillText(`${ends(b)}  →`, w - 24, h / 2 - 3); });
  yield;
  const there = pair(left, right), out = S.board(st.halls.length > 1 ? `Вихід у місто · перехід на станцію «${uk(net.halls[st.halls.find((q) => q !== i)].name)}»` : 'Вихід у місто', { exit: true, w: 1500, h: 96 }), bh = y + (L.vault === 'flat' ? 2.75 : 2.6);
  const stone = mats.hall(i, new THREE.Vector4(y + hang - 0.1, L.lamp === 'line' || L.lamp === 'square' ? 1.2 : 0.0, L.lamp === 'line' ? 3 : 4, cz0)), boards = []; // the boards across the way are meshes of their own: metro.js hides one that hangs between the viewer and the player
  for (const z of [P.z3 - 2.2, mid - 4]) { const M = new Mass(), { P: p0, U: u0 } = S; S.P = []; S.U = []; M.box(-2.3, 2.3, bh - 0.03, bh + 0.43, z - 0.045, z + 0.045, '#1b1f25'); for (const x of [-1.8, 1.8]) M.box(x - 0.02, x + 0.02, bh + 0.4, y + 3.7, z - 0.02, z + 0.02, '#3a3f45'); S.hang(there, out, 0, bh, z, 4.5, 0.4); const b = new THREE.Group(); b.add(new THREE.Mesh(M.geometry(0.34), stone), S.mesh()); S.P = p0; S.U = u0; b.userData.z = z; b.name = 'metro board'; boards.push(b); }
  yield;
  const map = S.row(560, (g, w, h) => scheme(g, w, h, net, H.st), 960); S.put(map, [-1.9, y + 0.95, zb + 0.03], [3.8, 0, 0], [0, 2.2, 0]); for (const s of [-1, 1]) M.box(s * 2.0 - 0.06, s * 2.0 + 0.06, y + 0.85, y + 3.25, zb, zb + 0.05, L.trim);
  yield;
  const g = new THREE.Group(), mesh = new THREE.Mesh(yield* M.bake(0.34), stone); mesh.name = 'metro hall';
  const shade = new THREE.Mesh(new THREE.PlaneGeometry(2 * HALF_P, len).rotateX(-Math.PI / 2), mats.shade); shade.position.set(0, y + 0.012, mid); shade.receiveShadow = true; shade.name = 'metro shade'; shade.renderOrder = 2; g.add(mesh, S.mesh(), shade, ...boards); g.boards = boards; g.name = `metro hall ${H.name}`; g.tris = M.p.length / 9; g.position.x = H.hx; return g;
}

/** Six metres of tunnel: a horseshoe seen from inside only, with a lamp and cables. Space: z along the way, y from the `rails` of the cars. */
export function tunnel(mats) {
  const M = new Mass(), R = [[-1.75, -0.89], [-1.75, 1.3], [-1.6, 2.2], [-1.15, 2.85], [-0.45, 3.15], [0.45, 3.15], [1.15, 2.85], [1.6, 2.2], [1.75, 1.3], [1.75, -0.89]], to = [0, 1, 0], Z = 3.12;
  for (let i = 0; i + 1 < R.length; i++) M.panel([R[i][0], R[i][1], Z], [R[i + 1][0] - R[i][0], R[i + 1][1] - R[i][1], 0], [0, 0, -2 * Z], '#6b6a68', T.concrete, to, 1.6);
  M.panel([-1.75, -0.89, Z], [3.5, 0, 0], [0, 0, -2 * Z], '#3d3b39', T.concrete, [0, 9, 0]); for (const z of [-3, 0]) for (let i = 1; i + 2 < R.length; i++) { const a = R[i], b = R[i + 1], k = 0.95; M.quad([a[0] * k, a[1], z], [b[0] * k, b[1] - 0.08, z], [b[0] * k, b[1] - 0.08, z + 0.3], [a[0] * k, a[1], z + 0.3], '#7b7976', 0, to); }
  for (const r of [-0.76, 0.76]) M.box(r - 0.04, r + 0.04, -0.89, -0.74, -Z, Z, '#9a9c9e', 0, 'bfk'); for (let z = -2.6; z < 3; z += 1.2) M.box(-1.2, 1.2, -0.89, -0.84, z - 0.13, z + 0.13, '#2f2b28', 0, 'b'); for (const y of [0.5, 0.65, 0.8]) M.box(1.68, 1.74, y, y + 0.05, -Z, Z, '#26292d', 0, 'bfk');
  for (const s of [-1, 1]) { M.box(s * 1.66 - 0.06, s * 1.66 + 0.06, 1.62, 1.78, -0.45, 0.45, '#ffe6b8', T.glow); M.lamp(s * 1.3, 1.6, 0, 0.9, '#ffd9a0'); }
  const g = M.geometry(0.12), m = new THREE.InstancedMesh(g, mats.tube, 90); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; m.count = 0; m.name = 'metro tunnel'; m.tris = M.p.length / 9; return m;
}
export function materials() {
  const room = stoneMaterial(new THREE.Vector4(-1e3, 0, 4, 0)), tube = stoneMaterial(new THREE.Vector4(-1e3, 0, 4, 0)), made = [room, tube], shade = new THREE.ShadowMaterial({ opacity: 0.42, fog: false, depthWrite: false });
  const prev = tube.onBeforeCompile; tube.onBeforeCompile = (sh, r) => { prev(sh, r); sh.vertexShader = sh.vertexShader.replace('inverse(modelMatrix)', 'inverse(modelMatrix * instanceMatrix)').replace('#include <project_vertex>', '#include <project_vertex>\n vFar = -mvPosition.z;').replace('varying float vT;', 'varying float vT; varying float vFar;'); sh.fragmentShader = 'varying float vFar;\n' + sh.fragmentShader.replace('diffuseColor.rgb = c; }', 'diffuseColor.rgb = c * (1. - smoothstep(18., 62., vFar)); }'); }; tube.customProgramCacheKey = () => 'metrotube1';
  return { room, tube, shade, hall: (i, v) => { const m = stoneMaterial(v); made.push(m); return m; }, dispose() { made.forEach((m) => m.dispose()); shade.dispose(); } };
}
