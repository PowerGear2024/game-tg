// @ts-check
/** Kharkiv city-pack adapter: wires the canonical manifest, OSM data, transit, toponyms, and 3D layer into the engine registry. */

import manifest from '../../../shared/cities/kharkiv/city.json' with { type: 'json' };
import { registerCityPack } from '../engine/city-pack.js';
import { KHARKIV_OSM } from '../ui/kharkiv-osm.js';
import { KHARKIV_TRANSIT } from '../ui/kharkiv-transit.js';
import { KHARKIV_EXTRA_RIVERS, KHARKIV_RAILWAYS, localizeKharkiv } from '../ui/citymap-kharkiv.js';

export const KHARKIV_PACK = registerCityPack({
  id: 'kharkiv',
  manifest: /** @type {import('../types.js').CityManifest} */ (manifest),
  osm: KHARKIV_OSM,
  transit: KHARKIV_TRANSIT,
  extraRivers: KHARKIV_EXTRA_RIVERS,
  railways: KHARKIV_RAILWAYS,
  localize: localizeKharkiv,
  loadSceneLayer: () => import('../kharkiv-3d.js'),
  sceneLayerExport: 'Kharkiv3D',
});
