/** Sun/moon paths and the look of every moment of the day (colour keys over a normalised sun height). */
import * as THREE from 'three';

const DEG = Math.PI / 180;
// sunrise, sunset, highest sun elevation (kept below 58° so there is always a readable side shadow)
export const SUN = { spring: [6.0, 19.6, 44], summer: [5.0, 20.9, 49], autumn: [6.6, 18.7, 39], winter: [7.8, 17.3, 31] };
export const SEASONS = ['spring', 'summer', 'autumn', 'winter'];

let _win = 0; // current winter weight updated by solar() for crisp, non-blown-out snow light

/** out: {x, evening, sunDir, moonDir}; x = -1 midnight … 0 horizon … 1 noon */
export function solar(hour, sw, out) {
  _win = Math.min(1, Math.max(0, sw[3] || 0));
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
  night: { zen: '#0c1638', mid: '#1a2d5e', hor: '#365184', sun: '#a9c4f8', hs: '#6384cc', hg: '#383e68', cl: '#7088bf', cs: '#1e2d56', glow: '#6e8ed6', below: '#243564',
    si: 1.32, hi: 1.28, ex: 1.04, sat: 1.04, con: 1.04, gl: 0.0, st: 1, env: 0.58, bs: 0.36, bt: 0.82, warm: '#edf1ff' },
  dusk: { zen: '#1b3172', mid: '#565ea8', hor: '#f29b78', sun: '#b8b8ff', hs: '#889be8', hg: '#624e76', cl: '#f0a4ad', cs: '#485391', glow: '#ff8d5a', below: '#6e6ca6',
    si: 0.48, hi: 1.36, ex: 1.04, sat: 1.07, con: 1.04, gl: 0.62, st: 0.48, env: 0.62, bs: 0.32, bt: 0.90, warm: '#fff0ee' },
  hor: { zen: '#335db0', mid: '#9f90cc', hor: '#ffbc82', sun: '#ffa157', hs: '#b6b6eb', hg: '#a68462', cl: '#ffc99f', cs: '#7f78b2', glow: '#ffa054', below: '#bc9ab2',
    si: 3.35, hi: 1.65, ex: 1.02, sat: 1.08, con: 1.05, gl: 1.0, st: 0.05, env: 0.54, bs: 0.27, bt: 1.08, warm: '#fff1dc' },
  gold: { zen: '#3676d1', mid: '#9fc0ee', hor: '#ffe0b2', sun: '#ffbc6e', hs: '#c4c4ea', hg: '#be9462', cl: '#ffeed0', cs: '#9d9fce', glow: '#ffc57d', below: '#cfc4d4',
    si: 5.2, hi: 1.48, ex: 1.0, sat: 1.07, con: 1.05, gl: 0.82, st: 0, env: 0.48, bs: 0.22, bt: 1.28, warm: '#fff5e2' },
  day: { zen: '#3379dc', mid: '#78b2f0', hor: '#d6e7fa', sun: '#ffdaa4', hs: '#c5d2f2', hg: '#bc9d6c', cl: '#fffdf9', cs: '#a2b7e4', glow: '#ffe6bc', below: '#c2d7f0',
    si: 4.95, hi: 1.26, ex: 0.99, sat: 1.06, con: 1.05, gl: 0.42, st: 0, env: 0.46, bs: 0.15, bt: 1.62, warm: '#fff9ee' },
  noon: { zen: '#2f75db', mid: '#6eacf0', hor: '#cfe5fb', sun: '#ffe5be', hs: '#c8d6f5', hg: '#b8a072', cl: '#fffefe', cs: '#a4bbe8', glow: '#fff1d2', below: '#bed8f4',
    si: 4.85, hi: 1.26, ex: 0.97, sat: 1.06, con: 1.05, gl: 0.34, st: 0, env: 0.46, bs: 0.14, bt: 1.72, warm: '#fffbf4' },
};
// mornings are cooler and pinker than evenings
const MORNING = {
  dusk: { ...K.dusk, zen: '#223e85', mid: '#7284c9', hor: '#f5b8ad', cl: '#f4c0c8', cs: '#5c6aa8', glow: '#ffa28c', hs: '#96a8f0', hg: '#6a5b82', below: '#7e84ba' },
  hor: { ...K.hor, zen: '#3f73c7', mid: '#a3b1e6', hor: '#ffd2b2', sun: '#ffb478', hs: '#b2c0f2', hg: '#a89074', cl: '#ffddcc', cs: '#8e92c6', glow: '#ffba8a', below: '#c6b4ca' },
  gold: { ...K.gold, zen: '#4186dc', mid: '#99c4f0', hor: '#ffe8ce', sun: '#ffd296', hs: '#c2cff2', hg: '#bf9f76', cl: '#fff5e6', cs: '#a2aed6', glow: '#ffdaa6', below: '#cfd4e6' },
};
const STOPS = [[-0.36, 'night'], [-0.13, 'dusk'], [0.02, 'hor'], [0.17, 'gold'], [0.5, 'day'], [0.9, 'noon']];
/** Overcast multiplies the clear look into this mood; colours are scaled by the clear horizon brightness. */
const GREY = { zen: '#7d8faf', mid: '#9aaac5', hor: '#bfc9d8', cl: '#dfe5ef', cs: '#818fa9', hs: '#c0cfe8', hg: '#8c8c84', below: '#aebbd0', sun: '#e8eef8' };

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
  // crisp winter daylight balance: cool luminous shadow fill, gentle exposure guard against blown-out snow
  if (_win > 0.01) {
    const day = Math.min(1, Math.max(0, (x + 0.12) / 0.55)), wk = _win * day;
    if (wk > 0.01) {
      out.hg.lerp(out.hs, 0.16 * wk);
      out.hi *= 1 + 0.06 * wk;
      out.si *= 1 - 0.06 * wk;
      out.ex *= 1 - 0.03 * wk;
      out.bt *= 1 + 0.08 * wk;
      out.hor.lerp(_c.setRGB(0.68, 0.77, 0.92), 0.10 * wk * (1 - 0.5 * cover));
    }
  }
  return out;
}
