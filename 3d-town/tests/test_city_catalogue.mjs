// node tests/test_city_catalogue.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { makeCityCatalogue, filterCatalogue, hasMapPosition } from '../frontend/js/ui/kharkiv-catalog.js';
import { KHARKIV_TRANSIT } from '../frontend/js/ui/kharkiv-transit.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const world = read('../shared/world/index.json');
const catalogue = makeCityCatalogue(world);
assert.equal(catalogue.places.length, 39);
assert.equal(catalogue.routes.length, 114);
assert.equal(catalogue.stations.length, 30);
for (const entries of Object.values(catalogue)) assert.equal(new Set(entries.map((p) => p.id)).size, entries.length);
assert.equal(new Set(catalogue.places.map((p) => p.source)).size, 39);
assert.deepEqual(Object.fromEntries(['tram', 'trolley', 'bus', 'marshrutka', 'metro'].map((k) => [k, catalogue.routes.filter((r) => r.kind === k).length])), { tram: 13, trolley: 30, bus: 54, marshrutka: 14, metro: 3 });
assert.equal(catalogue.routes.filter((r) => r.sim3d).length, 5);
assert.equal(catalogue.stations.filter((r) => r.sim3d).length, 15);
for (const route of catalogue.routes.filter((r) => !r.path?.length)) {
  assert.equal(hasMapPosition(route), false, route.id);
  assert.equal(route.mapped, false);
  assert.equal(filterCatalogue(catalogue.routes, `${route.n}`, route.kind).some((p) => p.id === route.id), true);
}
for (const station of catalogue.stations.filter((s) => !s.inWorld)) {
  assert.equal(hasMapPosition(station), false, station.id);
  assert.equal(filterCatalogue(catalogue.stations, station.name).length, 1);
}
for (const place of catalogue.places) {
  assert.match(place.source, /^https:\/\//);
  assert.ok(place.address);
  if (place.game) assert.equal(place.approximate, false);
  else assert.equal(place.approximate, true);
  if (!place.mapped) assert.equal(hasMapPosition(place), false);
}
const buildings = new Map(readdirSync(new URL('../shared/world/', import.meta.url)).filter((f) => /^c_.*\.json$/.test(f)).flatMap((f) => read(`../shared/world/${f}`).buildings || []).map((b) => [b.id, b]));
for (const place of catalogue.places.filter((p) => p.game?.building)) {
  const b = buildings.get(place.game.building);
  assert.ok(b, place.id);
  assert.deepEqual([place.x, place.z], [b.x, b.z], place.id);
  if (place.game.unit) assert.ok(b.premises?.some((p) => p.id === place.game.unit), place.game.unit);
}
for (const place of catalogue.places.filter((p) => p.poi)) assert.ok(world.pois.some((p) => p.id === place.poi), place.poi);
const naukova = catalogue.stations.find((s) => s.id === 'm_naukova');
assert.deepEqual([naukova.x, naukova.z], [386, -242]); // actual new pavilion, not stale schematic coordinates
for (const query of ['никольский', 'ТРЦ нікольський']) assert.ok(filterCatalogue(catalogue.places, query).some((p) => p.id === 'khv_nikolsky'));
assert.equal(filterCatalogue(catalogue.places, 'базар').length, 11);
assert.equal(filterCatalogue(catalogue.places, 'кав’ярня').length, 10);
assert.equal(filterCatalogue(catalogue.routes, 'автобус №228')[0].id, 'bus_228');
assert.equal(filterCatalogue(catalogue.routes, 'маршрутка 270е')[0].id, 'marsh_270е');
assert.equal(filterCatalogue(catalogue.routes, '58(5)', 'trolley')[0].id, 'trolley_58_5');
assert.ok(!filterCatalogue(catalogue.routes, 'трамвай 2').some((p) => p.n === '27'));
assert.deepEqual(makeCityCatalogue({ transit: [] }), { places: [], routes: [], stations: [] });
assert.deepEqual(KHARKIV_TRANSIT, read('../shared/kharkiv_transit.json'));
console.log('OK: 39 sourced places, 114 routes, 30 stations; search, live bindings and off-map entries checked.');
