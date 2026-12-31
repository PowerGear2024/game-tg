/** Sun/moon paths and the look of every moment of the day (colour keys over a normalised sun height). */
import * as THREE from 'three';

const DEG = Math.PI / 180;
// sunrise, sunset, highest sun elevation (kept below 58° so there is always a readable side shadow)
export const SUN = { spring: [6.0, 19.6, 44], summer: [5.0, 20.9, 49], autumn: [6.6, 18.7, 39], winter: [7.8, 17.3, 31] };
export const SEASONS = ['spring', 'summer', 'autumn', 'winter'];

/** out: {x, evening, sunDir, moonDir}; x = -1 midnight … 0 horizon … 1 noon */
export function solar(hour, sw, out) {
  let rise = 0, set = 0, top = 0;
  for (let i = 0; i < 4; i++) { const s = SUN[SEASONS[i]]; rise += s[0] * sw[i]; set += s[1] * sw[i]; top += s[2] * sw[i]; }
  const day = set - rise, h = ((hour % 24) + 24) % 24;
  let d = (h - rise) / day, n = 0;
  if (d >= 0 && d <= 1) out.x = Math.sin(Math.PI * d);
  else { n = (((h - set) + 24) % 24) / (24 - day); out.x = -Math.sin(Math.PI * n); d = n < 0.5 ? 1 + n * 0.5 : -(1 - n) * 0.5; }
  out.evening = h > (rise + set) / 2 || h < ((rise + set) / 2 + 12) % 24 ? 1 : 0;
  // east (+x) → south (+z, turned 30° so that noon light is never frontal) → west (-x)
  const az = (d - 0.5) * 205 * DEG + 32 * DEG, el = Math.max(-0.6, out.x * top * DEG);
  out.sunDir.set(-Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  const nn = out.x < 0 ? n : (h > 12 ? 0 : 1), ma = (nn - 0.5) * 150 * DEG - 28 * DEG, me = (16 + 30 * Math.sin(Math.PI * nn)) * DEG;
  out.moonDir.set(-Math.sin(ma) * Math.cos(me), Math.sin(me), Math.cos(ma) * Math.cos(me));
  return out;
}

/*  zenith, mid, horizon – sky gradient;  sun – light colour;  hs/hg – hemisphere sky/ground;  cl/cs – lit/shaded cloud;
    glow – halo round the sun / fog glow;  below – underside of the world;  numbers: si sun, hi hemisphere, ex exposure,
    sat saturation, con contrast, gl halo strength, st stars, env reflections, bs/bt bloom strength/threshold  */
const K = {
  night: { zen: '#0d1c4a', mid: '#1c3a78', hor: '#3d64a6', sun: '#9dbcff', hs: '#5f86dd', hg: '#39407a', cl: '#6f8fd0', cs: '#22356b', glow: '#6f94e6', below: '#263f7a',
    si: 1.25, hi: 1.2, ex: 1.02, sat: 1.02, con: 1.03, gl: 0.0, st: 1, env: 0.55, bs: 0.34, bt: 0.85, warm: '#eef2ff' },
  dusk: { zen: '#22408f', mid: '#6a6fc4', hor: '#f0957e', sun: '#b9b4ff', hs: '#8c9cf0', hg: '#6b5480', cl: '#e79ab0', cs: '#5560a6', glow: '#ff8a5c', below: '#7a78b8',
    si: 0.35, hi: 1.3, ex: 1.03, sat: 1.05, con: 1.03, gl: 0.55, st: 0.45, env: 0.6, bs: 0.30, bt: 0.95, warm: '#fff2f4' },
  hor: { zen: '#3a66bd', mid: '#a493d4', hor: '#ffb27a', sun: '#ff9a4e', hs: '#c0b8ea', hg: '#a88560', cl: '#ffc09a', cs: '#8c7fb8', glow: '#ff9a50', below: '#c49fb4',
    si: 3.0, hi: 1.75, ex: 1.03, sat: 1.06, con: 1.03, gl: 1, st: 0.05, env: 0.5, bs: 0.26, bt: 1.1, warm: '#fff3e4' },
  gold: { zen: '#3f83dc', mid: '#93b8ec', hor: '#ffdcae', sun: '#ffb866', hs: '#d4c6e2', hg: '#c0935c', cl: '#ffeac8', cs: '#a9a6d2', glow: '#ffc27a', below: '#d3c6d2',
    si: 5.0, hi: 1.55, ex: 1.0, sat: 1.05, con: 1.04, gl: 0.8, st: 0, env: 0.46, bs: 0.2, bt: 1.35, warm: '#fff6e8' },
  day: { zen: '#3d84e2', mid: '#7db4f0', hor: '#d3e4f9', sun: '#ffd79c', hs: '#d2d2ee', hg: '#c09c68', cl: '#ffffff', cs: '#a9bbe6', glow: '#ffe4b4', below: '#c4d8f2',
    si: 4.6, hi: 1.34, ex: 1.0, sat: 1.04, con: 1.04, gl: 0.45, st: 0, env: 0.44, bs: 0.16, bt: 1.6, warm: '#fffaf0' },
  noon: { zen: '#3780e4', mid: '#72b0f2', hor: '#cbe3fb', sun: '#ffe3b6', hs: '#d3d8f2', hg: '#bda26e', cl: '#ffffff', cs: '#aec2ec', glow: '#fff0cc', below: '#c2daf6',
    si: 4.5, hi: 1.34, ex: 0.98, sat: 1.04, con: 1.04, gl: 0.35, st: 0, env: 0.44, bs: 0.14, bt: 1.7, warm: '#fffcf6' },
};
// mornings are cooler and pinker than evenings
const MORNING = {
  dusk: { ...K.dusk, zen: '#2a4d9c', mid: '#7f8fd6', hor: '#f7b3ad', cl: '#f2b6c6', glow: '#ff9f8a', below: '#8f92c8' },
  hor: { ...K.hor, zen: '#4a7fd0', mid: '#a9b2e6', hor: '#ffcbb0', sun: '#ffae78', cl: '#ffd6c8', cs: '#9a97c8', glow: '#ffb48a', hs: '#b4bdf5', below: '#cdb9cc' },
  gold: { ...K.gold, zen: '#4a90e4', mid: '#9cc6f2', hor: '#ffe6cc', sun: '#ffd093', cl: '#fff2e2', glow: '#ffd6a4', below: '#d2d3e4' },
};
const STOPS = [[-0.36, 'night'], [-0.13, 'dusk'], [0.02, 'hor'], [0.17, 'gold'], [0.5, 'day'], [0.9, 'noon']];
/** Overcast multiplies the clear look into this mood; colours are scaled by the clear horizon brightness. */
const GREY = { zen: '#8494b4', mid: '#9dabc4', hor: '#b9c4d4', cl: '#dbe1ec', cs: '#8692ac', hs: '#c2cfe6', hg: '#8d8b80', below: '#aebace', sun: '#e6ecf6' };

export const COLS = ['zen', 'mid', 'hor', 'sun', 'hs', 'hg', 'cl', 'cs', 'glow', 'below', 'warm'];
export const NUMS = ['si', 'hi', 'ex', 'sat', 'con', 'gl', 'st', 'env', 'bs', 'bt'];
const lin = (k) => { const o = {}; for (const c of COLS) o[c] = new THREE.Color(k[c]); for (const n of NUMS) o[n] = k[n]; return o; };
const KL = Object.fromEntries(Object.entries(K).map(([k, v]) => [k, lin(v)]));
const ML = { ...KL, ...Object.fromEntries(Object.entries(MORNING).map(([k, v]) => [k, lin(v)])) };
const GL = Object.fromEntries(Object.entries(GREY).map(([k, v]) => [k, new THREE.Color(v)]));

export const makeLook = () => lin(K.day);
const _c = new THREE.Color();
const lum = (c) => c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;

/** Fill `out` for sun height x; evening 0..1 blends the morning and evening sets; cover 0..1 = overcast, dark 0..1 = storm gloom */
export function lookAt(x, evening, cover, dark, out) {
  // heavy clouds bring the evening earlier
  x -= 0.34 * dark * (1 - Math.min(1, Math.max(0, (x - 0.2) / 0.6)));
  let i = 0; while (i < STOPS.length - 2 && x > STOPS[i + 1][0]) i++;
  const a = STOPS[i], b = STOPS[i + 1];
  let t = Math.min(1, Math.max(0, (x - a[0]) / (b[0] - a[0]))); t = t * t * (3 - 2 * t) * 0.6 + t * 0.4;
  const set = evening ? KL : ML, A = set[a[1]], B = set[b[1]];
  for (const c of COLS) out[c].copy(A[c]).lerp(B[c], t);
  for (const n of NUMS) out[n] = A[n] + (B[n] - A[n]) * t;
  if (cover > 0.001) {
    // brightness of the moment: 1 by day, small at night
    const day = Math.min(1, Math.max(0, (x + 0.28) / 0.75)), lv = 0.10 + 0.90 * day * day;
    for (const c in GL) {
      _c.copy(GL[c]).multiplyScalar(c === 'hs' || c === 'hg' || c === 'sun' ? 0.35 + 0.65 * lv : lv);
      // nights stay blue, days go silver
      if (c !== 'hg') { _c.r *= 0.52 + 0.45 * day; _c.g *= 0.76 + 0.23 * day; _c.b *= 1.30 - 0.22 * day; }
      const L = lum(out[c]);
      out[c].lerp(_c, Math.min(0.985, cover * (1.20 - 0.32 * day) + (cover > 0.65 ? Math.min(0.2, (cover - 0.65) * 3) : 0)));
      if (day < 0.25 && c !== 'hg') out[c].multiplyScalar(Math.max(0.75, Math.min(1.35, (L * 0.85 + 0.02) / Math.max(1e-3, lum(out[c])))) * (1 - 0.25 * day) + 0.25 * day);
    }
    const g = 1 - 0.38 * dark * (0.4 + 0.6 * day);
    for (const c of ['zen', 'mid', 'hor', 'cl', 'cs', 'below']) out[c].multiplyScalar(g);
    out.glow.multiplyScalar(1 - 0.8 * cover); out.gl *= 1 - 0.85 * cover; out.st *= 1 - cover;
    out.si *= 1 - 0.80 * cover - 0.13 * cover * cover; out.hi *= 1 + 0.42 * cover * day + 0.42 * cover * (1 - day) - 0.22 * dark * day; out.sat *= 1 + 0.04 * cover; out.con *= 1 + 0.03 * cover;
    out.bt = out.bt * (1 - 0.25 * cover); out.bs *= 1 + 0.35 * cover; out.env *= 1 + 0.25 * cover;
  }
  return out;
}
