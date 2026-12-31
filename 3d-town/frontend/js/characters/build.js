/** Look + outfit → cached rig dimensions and LOD geometries. */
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
export function releaseBody(e) { if (--e.refs > 0) return; e.geo.forEach((g) => g && g.dispose()); cache.delete(e.key); }

/** Build split into steps so that the game can spread it over frames. */
export function* bodySteps(e, lod) {
  if (e.geo[lod]) return;
  const g = new Geo(), { D, outfit: o } = e;
  buildHead(g, D, lod); yield; buildHair(g, D, lod, o); buildHat(g, D, lod, o); buildGlasses(g, D, lod, o); yield;
  dress(g, D, o, lod); buildScarf(g, D, lod, o); buildBag(g, D, lod, o); yield;
  if (!e.geo[lod] && e.refs > 0) e.geo[lod] = g.build();
}
export function bodyGeometry(e, lod) { if (!e.geo[lod]) for (const _ of bodySteps(e, lod)); return e.geo[lod]; }
