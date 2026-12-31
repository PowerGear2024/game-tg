/** Look + outfit → cached rig dimensions and LOD geometries. */
import * as THREE from 'three';
import { HA, HE } from './pose.js';
import { Geo } from './meshkit.js';
import { dims } from './rig.js';
import { headSurface, buildHead } from './head.js';
import { buildHair } from './hair.js';
import { dress } from './clothes.js';
import { buildHat, buildGlasses, buildScarf, buildBag } from './wear.js';

const cache = new Map();
/** Shared per look+outfit; reference counted. */
export function acquireBody(look, outfit) {
  const { outfits, ...lk } = look, key = JSON.stringify([lk, outfit]);
  let e = cache.get(key);
  if (!e) { const D = headSurface(dims(look)); D.finish(); e = { key, D, outfit, geo: [null, null, null], refs: 0 }; cache.set(key, e); }
  e.refs++;
  return e;
}
/** radius of head, hair, hat and ears by direction: hands collide with it */
function halo(g, D) {
  const top = !D.halo ? (D.halo = new Float32Array(HA * HE)) : D.halo, v = new THREE.Vector3(), lim = D.chinY - 0.01 * D.hs;
  if (!top[0]) for (let j = 0; j < HE; j++) for (let i = 0; i < HA; i++) { const e = ((j + 0.5) / HE - 0.5) * Math.PI, a = (i / HA) * 2 * Math.PI; v.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)); const k = Math.pow(Math.pow(Math.abs(v.x) / D.rx, 2.2) + Math.pow(Math.abs(v.y) / D.ry, 2.2) + Math.pow(Math.abs(v.z) / D.rz, 2.2), -1 / 2.2); top[j * HA + i] = k; }
  for (let k = 0; k < g.count; k++) { const x = g.p[k * 3], y = g.p[k * 3 + 1], z = g.p[k * 3 + 2]; if (y < lim) continue; const dy = y - D.cY, dz = z - D.cZ, r = Math.hypot(x, dy, dz), e = Math.asin(dy / r); if (e < -0.75) continue; const i = Math.round((Math.atan2(x, dz) / (2 * Math.PI) + 1) * HA) % HA, j = Math.max(0, Math.min(HE - 1, Math.floor((e / Math.PI + 0.5) * HE))); if (r > top[j * HA + i]) top[j * HA + i] = r; }
}
export function releaseBody(e) { if (--e.refs > 0) return; e.geo.forEach((g) => g && g.dispose()); cache.delete(e.key); }

/** Build split into steps so that the game can spread it over frames. */
export function* bodySteps(e, lod) {
  if (e.geo[lod]) return;
  const g = new Geo(), { D, outfit: o } = e;
  buildHead(g, D, lod); yield; buildHair(g, D, lod, o); buildHat(g, D, lod, o); buildGlasses(g, D, lod, o); halo(g, D); yield;
  dress(g, D, o, lod); buildScarf(g, D, lod, o); buildBag(g, D, lod, o); yield;
  if (!e.geo[lod] && e.refs > 0) e.geo[lod] = g.build();
}
export function bodyGeometry(e, lod) { if (!e.geo[lod]) for (const _ of bodySteps(e, lod)); return e.geo[lod]; }
