import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GENERIC_CITY_PACK,
  getCityPack,
  hasCityOsm,
  inLegacyExclude,
  listCityPacks,
  localizePlace,
  polyInLegacyExclude,
  registerCityPack,
  setActiveCity,
} from '../frontend/js/engine/city-pack.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 1. Validate canonical Kharkiv city.json manifest
const manifestPath = path.join(ROOT, 'shared', 'cities', 'kharkiv', 'city.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
assert.equal(manifest.schemaVersion, 1);
assert.equal(manifest.id, 'kharkiv');
assert.equal(manifest.name.uk, 'Мій Харків');
assert.equal(manifest.name.ru, 'Мой Харьков');
assert.equal(manifest.name.en, 'My Kharkiv');
assert.deepEqual(manifest.spawn, { x: 470, z: -72 });
assert.equal(manifest.world.osmOverlay, true);
assert.equal(manifest.assets.transit, '/shared/kharkiv_transit.json');

// 2. Verify GENERIC_CITY_PACK defaults
assert.equal(getCityPack().id, 'generic');
assert.equal(hasCityOsm({ transit: [{ id: 'metro' }] }), false);
assert.equal(localizePlace(null, 'Площа Ринок'), 'Площа Ринок');
assert.equal(inLegacyExclude(GENERIC_CITY_PACK, 0, 0), false);
assert.equal(polyInLegacyExclude(GENERIC_CITY_PACK, [[0, 0], [10, 10]]), false);

// 3. Register a synthetic second city (Lviv) and confirm zero bleed
registerCityPack({
  id: 'lviv_test',
  manifest: {
    schemaVersion: 1,
    id: 'lviv_test',
    name: { uk: 'Мій Львів', ru: 'Мой Львов', en: 'My Lviv' },
    timeZone: 'Europe/Kyiv',
    coords: { lat: 49.8397, lon: 24.0297 },
    world: { inland: true, osmOverlay: true, legacyExcludeBox: [-136, -116, 150, 134] },
  },
  osm: { roads: [] },
  localize: (_id, fallback) => `LVIV:${fallback || ''}`,
});
assert.ok(listCityPacks().includes('lviv_test'));
setActiveCity('lviv_test');
assert.equal(getCityPack().id, 'lviv_test');
assert.equal(hasCityOsm({ transit: [{ id: 'metro' }] }), true);
assert.equal(hasCityOsm({ transit: [] }), false);
assert.equal(localizePlace(null, 'Ратуша'), 'LVIV:Ратуша');
assert.equal(inLegacyExclude(getCityPack(), 0, 0), true);
assert.equal(inLegacyExclude(getCityPack(), 470, -72), false);
assert.equal(polyInLegacyExclude(getCityPack(), [[0, 0], [100, 100]]), true);
assert.equal(polyInLegacyExclude(getCityPack(), [[0, 0], [470, -72]]), false);

// Unknown city falls back cleanly to generic
setActiveCity('unknown_city_xyz');
assert.equal(getCityPack().id, 'generic');
assert.equal(localizePlace(null, 'Вулиця'), 'Вулиця');

// 4. Static coupling guard: core engine files must not import Kharkiv modules directly
const CORE_FILES = [
  'stream.js',
  'interact.js',
  'network.js',
  'ui/map.js',
  'transport/metro.js',
  'transport/panel.js',
  'transport/hall.js',
  'transport/index.js',
  'transport/trams.js',
  'buildings/signs.js',
  'ui/hud.js',
  'ui/jobs.js',
  'app.js',
];
const FORBIDDEN = /from\s+['"][^'"]*(kharkiv-osm|kharkiv-transit|citymap-kharkiv)\.js['"]/;
for (const rel of CORE_FILES) {
  const src = fs.readFileSync(path.join(ROOT, 'frontend', 'js', rel), 'utf8');
  assert.equal(FORBIDDEN.test(src), false, `Direct Kharkiv data import found in ${rel}`);
  if (rel === 'app.js') {
    assert.equal(/import\(['"]\.\/kharkiv-3d\.js['"]\)/.test(src), false, 'app.js must load scene layer through getCityPack()');
  }
}

console.log('OK: city-pack manifest, registry, multi-city isolation, and core decoupling guard.');
