/** Pet looks. Sizes are for scale 1 (a ~0.65 m tall dog); `s` scales the whole animal. */
import { rng } from '../lib/shared.js';
import { noise3 } from './sdf.js';

const DOG = {
  kind: 'dog', s: 1, leg: 0.27, L: 0.3, hip: 0.098, belly: 0.092, chest: 0.115, neckR: 0.075, neckUp: 0.155, neckFwd: 0.095,
  headR: 0.128, headW: 1, muzL: 0.075, muzR: 0.05, muzDrop: 0.3, legR: 0.029, paw: 0.041, haunch: 1, stance: 0.062,
  ear: 'floppy', earL: 1, earW: 1, tail: 'plume', tailL: 0.3, tailR: 0.028, eye: 0.29, eyeX: 0.45, eyeY: 0.08,
  iris: '#5a3418', nose: '#241a1c', inner: '#c98f86', tongue: '#e8788a', fur: 0, tuft: 0, tuftLen: 0.05, collar: '#c8372d', tag: '#f2c14a', furN: 1,
};
const CAT = {
  ...DOG, kind: 'cat', s: 0.72, leg: 0.225, L: 0.25, hip: 0.09, belly: 0.09, chest: 0.09, neckR: 0.062, neckUp: 0.115, neckFwd: 0.085,
  headR: 0.132, headW: 1.08, muzL: 0.012, muzR: 0.042, muzDrop: 0.36, legR: 0.026, paw: 0.036, stance: 0.052,
  ear: 'cat', tail: 'cat', tailL: 0.42, tailR: 0.022, eye: 0.36, eyeX: 0.48, eyeY: 0.02, iris: '#7fb04a', nose: '#d98a86', inner: '#e8b0a6', collar: null,
};

// painters: (p, tag, A, o) fill o.c (base hex), o.d (second hex), o.m (mask: >0 → second colour)
const patch = (p, cx, cy, cz, rx, ry, rz) => 1 - Math.hypot((p[0] - cx) / rx, (p[1] - cy) / ry, (p[2] - cz) / rz);
const wob = (p, f, a) => (noise3(p[0] * f + 7, p[1] * f + 3, p[2] * f + 11) - 0.5) * a;

function tabby(base, stripe, cream) {
  return (p, tag, A, o) => {
    const ax = Math.abs(p[0]), h = A.head, r = A.spec.headR;
    o.c = base; o.d = stripe; let m = -0.6;
    if (tag === 'body' || tag === 'hip' || tag === 'chest') {
      const up = (p[1] - A.hipY) / 0.09;
      m = Math.sin(p[2] * 62 + Math.abs(up) * 0.9 + wob(p, 14, 3.2)) * 0.75 - 0.32 + Math.min(0.3, up * 0.25);
      if (ax < 0.018 && up > 0.4) m = 0.7;                                   // dorsal line
      if (up < -0.55) { o.c = cream; m = -0.8; }
      if (tag === 'chest' && p[2] > A.sho[2] + 0.055 && ax < 0.055) { o.c = cream; m = -0.8; }
    } else if (tag === 'tail') m = Math.sin(A.tailT(p) * 27) * 0.9 - 0.1 + (A.tailT(p) > 0.86 ? 2 : 0);
    else if (tag === 'leg') { m = Math.sin(p[1] * 88 + wob(p, 12, 1.5)) * 0.8 - 0.25; if (p[1] < 0.075) { o.c = cream; m = -1; } }
    else if (tag === 'neck') m = Math.sin(p[1] * 70) * 0.6 - 0.35;
    else if (tag === 'head' || tag === 'cheek') {
      const y = (p[1] - h[1]) / r, z = (p[2] - h[2]) / r;
      if (y > 0.28) m = Math.cos(p[0] / r * 10.5) * 0.9 - 0.15 - Math.max(0, 0.45 - y) * 3;   // the "M"
      else if (ax / r > 0.62 && z < 0.72) m = Math.sin(y * 14 - z * 3) * 0.8 - 0.25;
      if (z > 0.62 && y < -0.12) { o.c = cream; m = -1; }
    } else if (tag === 'muzzle') { o.c = cream; m = -1; }
    else if (tag === 'ear') { o.c = base; m = -0.6; }
    o.m = m;
  };
}

export const BREEDS = {
  bim: { ...DOG, s: 0.92, leg: 0.24, L: 0.29, chest: 0.12, belly: 0.105, hip: 0.105, ear: 'floppy', earL: 1.15, earW: 1.25, tail: 'plume', tailL: 0.27, tailR: 0.036,
    muzL: 0.062, muzR: 0.054, fur: 0.017, furF: 26, tuft: 105, tuftLen: 0.062, eyeY: 0.06, iris: '#6b3d1a', collar: '#cf3b2e',
    paint(p, tag, A, o) {
      const h = A.head, r = A.spec.headR; o.c = '#e2d7c5'; o.d = '#96602f';
      let m = Math.max(patch(p, 0.02, A.hipY + 0.1, -0.06, 0.13, 0.12, 0.15), patch(p, -0.09, A.hipY - 0.01, 0.06, 0.06, 0.09, 0.08), patch(p, 0.05, A.hipY + 0.02, -0.2, 0.09, 0.12, 0.08)) * 1.6;
      if (tag === 'tail') m = 0.5 - A.tailT(p) * 1.4;
      if (tag === 'leg') m = p[1] > 0.16 ? wob(p, 9, 2) - 0.3 : -1;
      if (tag === 'head' || tag === 'cheek' || tag === 'neck') {
        const y = p[1] - h[1];
        m = Math.max(patch(p, r * 0.72, h[1] + r * 0.25, h[2] + r * 0.4, r * 0.62, r * 0.85, r * 1.1), patch(p, -r * 0.95, h[1] + r * 0.35, h[2] - r * 0.1, r * 0.75, r * 0.8, r * 0.8), y > 0 && Math.abs(p[0]) > r * 0.3 ? 0.3 : -1) * 1.8;
        if (Math.abs(p[0]) < r * 0.2 && p[2] > h[2]) m = -1;
      }
      if (tag === 'ear') { m = 1; o.d = '#7a4a24'; } if (tag === 'muzzle') m = -1;
      m += wob(p, 22, 0.5);
    o.m = m; } },
  rex: { ...DOG, s: 1.06, leg: 0.3, L: 0.33, chest: 0.118, belly: 0.092, hip: 0.1, neckR: 0.085, neckUp: 0.175, headR: 0.122, muzL: 0.1, muzR: 0.047, ear: 'erect', earL: 1.08, tail: 'saber', tailL: 0.36, tailR: 0.042,
    fur: 0.006, furF: 30, tuft: 34, tuftLen: 0.045, iris: '#7a4a1c', inner: '#b98a72', collar: '#2f5fa8', legR: 0.031,
    paint(p, tag, A, o) {
      const h = A.head, r = A.spec.headR, y = p[1] - A.hipY; o.c = '#cf9352'; o.d = '#2f2521'; let m = -0.8;
      if (tag === 'body' || tag === 'hip' || tag === 'chest') { m = y * 15 + 0.15 - Math.max(0, p[2] - A.sho[2]) * 9; if (y < -0.045 || p[2] > A.sho[2] + 0.07) o.c = '#e6bd86'; }
      if (tag === 'neck') { m = -(p[2] - (A.sho[2] + 0.02 + (p[1] - A.sho[1]) * 0.5)) * 18 - 0.3; if (p[2] > A.sho[2] + 0.06) o.c = '#e6bd86'; }
      if (tag === 'tail') m = 0.55 - A.under(p) * 1.8;
      if (tag === 'leg') { m = (p[1] - A.hipY + 0.03) * 18; if (p[1] < 0.1) o.c = '#e2b57b'; }
      if (tag === 'head' || tag === 'cheek') { m = (p[1] - h[1] - r * 0.62) * 14 + (Math.abs(p[0]) < r * 0.3 ? 0.35 : -0.25); if (p[1] < h[1] - r * 0.25) o.c = '#deb07a'; if (p[2] > h[2] + r * 0.75 && p[1] < h[1] + r * 0.25) m = 0.35; }
      if (tag === 'muzzle') m = 0.9 - Math.max(0, h[1] - r * 0.55 - p[1]) * 30; if (tag === 'ear') { o.c = '#5a4030'; m = 0.3; }
      o.m = m + wob(p, 26, 0.7); } },
  sharik: { ...DOG, s: 1.2, leg: 0.265, L: 0.32, chest: 0.142, belly: 0.13, hip: 0.125, neckR: 0.1, neckUp: 0.15, headR: 0.14, headW: 1.06, muzL: 0.062, muzR: 0.064, legR: 0.037, paw: 0.05, stance: 0.075,
    ear: 'floppy', earL: 0.98, earW: 1.2, tail: 'curl', tailL: 0.34, tailR: 0.05, fur: 0.01, furF: 22, tuft: 50, tuftLen: 0.055, eye: 0.255, iris: '#5b3214', collar: '#8a5a32', tag: '#c9ccd2',
    paint(p, tag, A, o) {
      const h = A.head, r = A.spec.headR, ax = Math.abs(p[0]); o.c = tag === 'ear' ? '#211a19' : '#352c29'; o.d = '#c07c3e'; let m = -0.8;
      if (tag === 'leg') m = (0.135 - p[1]) * 16;
      if (tag === 'head' || tag === 'cheek') m = Math.max(patch([ax, p[1], p[2]], r * 0.4, h[1] + r * 0.56, h[2] + r * 0.72, r * 0.2, r * 0.15, r * 0.4) * 2, patch([ax, p[1], p[2]], r * 0.62, h[1] - r * 0.42, h[2] + r * 0.65, r * 0.42, r * 0.32, r * 0.6) * 2);
      if (tag === 'muzzle') m = (ax - A.spec.muzR * 0.42) * 32 + Math.max(0, h[1] - r * 0.5 - p[1]) * 40;
      if (tag === 'chest' || tag === 'neck') m = patch([ax, p[1], p[2]], 0.045, A.hipY + 0.02, A.sho[2] + 0.12, 0.05, 0.065, 0.12) * 1.8;
      if (tag === 'tail') m = A.under(p) * 2 - 0.9;
      if (tag === 'body' && p[1] < A.hipY - 0.09) m = -0.2;
      o.m = m + wob(p, 24, 0.45); } },
  zhuzha: { ...DOG, s: 0.62, leg: 0.185, L: 0.21, chest: 0.135, belly: 0.13, hip: 0.13, neckR: 0.1, neckUp: 0.14, neckFwd: 0.09, headR: 0.158, headW: 1.05, muzL: 0.03, muzR: 0.05, muzDrop: 0.32, legR: 0.042, paw: 0.047, stance: 0.072,
    ear: 'fluff', earL: 0.95, earW: 1.3, tail: 'pom', tailL: 0.22, tailR: 0.05, fur: 0.024, furF: 19, tuft: 70, tuftLen: 0.05, eye: 0.27, eyeX: 0.4, eyeY: 0.0, iris: '#3b2414', collar: '#ee6f9d', tag: '#f7d45e', bow: '#ee6f9d',
    paint(p, tag, A, o) { o.c = '#e9e1d4'; o.d = tag === 'ear' ? '#e8c08c' : '#f3dcba'; o.m = tag === 'ear' ? 0.6 : tag === 'muzzle' ? -0.8 : wob(p, 12, 1.6) - 0.55; } },
  murka: { ...CAT, tuft: 14, tuftLen: 0.03, fur: 0.003, furF: 40, iris: '#93b63c', paint: tabby('#ad9170', '#6a523c', '#efe3cf') },
  barsik: { ...CAT, s: 0.8, belly: 0.105, chest: 0.098, hip: 0.102, headR: 0.138, headW: 1.12, tailR: 0.026, tuft: 22, tuftLen: 0.032, fur: 0.004, furF: 36, iris: '#d9a02c', collar: '#3f9a5a', paint: tabby('#f0a052', '#cd6a26', '#fdeed8') },
  snezhok: { ...CAT, s: 0.74, belly: 0.1, hip: 0.1, tail: 'catfluff', tailR: 0.044, tailL: 0.36, tuft: 60, tuftLen: 0.042, fur: 0.012, furF: 24, iris: '#58a6e0', inner: '#f0b8b4', nose: '#e79a98', collar: '#3a78d0', tag: '#f2c14a',
    paint(p, tag, A, o) { o.c = '#e7e4e0'; o.d = '#e4e1e6'; o.m = tag === 'tail' ? A.tailT(p) - 1.1 : wob(p, 10, 1.4) - 0.6; } },
  dymka: { ...CAT, s: 0.76, belly: 0.1, hip: 0.098, headW: 1.14, tail: 'catfluff', tailR: 0.04, tailL: 0.38, tuft: 48, tuftLen: 0.036, fur: 0.009, furF: 26, iris: '#e8a93a', inner: '#a58a92', nose: '#5b5058', collar: '#8a5bc0', tag: '#f2c14a',
    paint(p, tag, A, o) {
      const h = A.head, r = A.spec.headR; o.c = '#959bab'; o.d = '#5f6575'; let m = -0.7;
      if (tag === 'body' || tag === 'hip') m = (p[1] - A.hipY - 0.03) * 12;
      if (tag === 'tail') m = A.tailT(p) * 1.8 - 0.6; if (tag === 'leg') m = (0.085 - p[1]) * 12; if (tag === 'ear') m = 0.3;
      if (tag === 'head') m = (p[1] - h[1] - r * 0.55) * 9;
      if (tag === 'chest' || tag === 'neck' || tag === 'muzzle' || tag === 'cheek') o.c = p[2] > A.sho[2] + 0.04 ? '#c9cdd8' : '#959bab';
      o.m = m + wob(p, 18, 0.7); } },
  kesha: { kind: 'parrot', s: 1, body: '#46b83c', wing: '#2f9a3b', wing2: '#2b74c9', wing3: '#f0cf3a', head: '#63cf45', cheek: '#f4d544', brow: '#e2452f', beak: '#e9e2d2', beakD: '#4a4448', belly: '#a6dc4c', tail: '#2b74c9', tail2: '#d9412e', foot: '#8c8078', iris: '#f09a2a', eye: 0.27 },
};

/** Breed for any pet id; unknown ids get a deterministic mix. */
export function breedFor(id, species) {
  const key = String(id).replace(/^a:/, '');
  if (BREEDS[key]) return BREEDS[key];
  const r = rng(key);
  if (species === 'parrot' || species === 'bird') {
    const p = r.pick([['#3f8fe0', '#2a62bd', '#f4d544', '#7cc0f0'], ['#e2452f', '#b52a22', '#f0cf3a', '#ee7a4a'], ['#f3d23c', '#dca823', '#ffffff', '#f8e684'], ['#46b83c', '#2f9a3b', '#2b74c9', '#a6dc4c']]);
    return { ...BREEDS.kesha, body: p[0], head: p[0], wing: p[1], wing2: p[2], belly: p[3], tail: p[1] };
  }
  const src = species === 'cat' ? [BREEDS.murka, BREEDS.barsik, BREEDS.snezhok, BREEDS.dymka] : [BREEDS.bim, BREEDS.rex, BREEDS.sharik, BREEDS.zhuzha];
  const a = r.pick(src), b = r.pick(src);
  const k = r.range(0.9, 1.1);
  return { ...a, s: a.s * k, tail: b.tail, tailL: b.tailL, tailR: b.tailR, ear: a.ear, earL: a.earL * r.range(0.85, 1.15), iris: b.iris, paint: r.chance(0.6) ? b.paint : a.paint, collar: r.pick(['#cf3b2e', '#2f5fa8', '#3f9a5a', '#e0a02c', null]) };
}
