// @ts-check
/**
 * Engine City-as-Data registry: decouples core runtime modules (stream, map, interact, transport, HUD)
 * from any specific city's OSM data, localization dictionary, legacy exclusion rules, or 3D scene layer.
 */

/** @typedef {import('../types.js').CityPack} CityPack */
/** @typedef {import('../types.js').Point2D} Point2D */
/** @typedef {import('../types.js').WorldIndex} WorldIndex */

/** @type {CityPack} */
export const GENERIC_CITY_PACK = Object.freeze({
  id: 'generic',
  manifest: {
    schemaVersion: 1,
    id: 'generic',
    name: { uk: 'Місто', ru: 'Город', en: 'City' },
    timeZone: 'Europe/Kyiv',
    coords: { lat: 0, lon: 0 },
    world: {
      inland: false,
      osmOverlay: false,
      legacyExcludeBox: null,
      excludeDistrictIds: [],
      keepBuildingPrefixes: [],
      hideLegacyFences: false,
      hideLegacyFarHouses: false,
    },
    assets: {},
  },
  osm: null,
  transit: null,
  extraRivers: [],
  railways: [],
  localize: (_id, fallback) => fallback || '',
  loadSceneLayer: null,
  sceneLayerExport: null,
});

/** @type {Map<string, CityPack>} */
const PACKS = new Map([['generic', GENERIC_CITY_PACK]]);
let activeId = 'generic';

/**
 * Register a city pack by id. If no city is active yet and Kharkiv is registered, keep it as the default
 * for backward compatibility until `setActiveCity()` is called explicitly by the server handshake.
 * @param {CityPack} pack
 * @returns {CityPack}
 */
export function registerCityPack(pack) {
  if (!pack || !pack.id) throw new Error('CityPack requires a non-empty id');
  PACKS.set(pack.id, pack);
  if (activeId === 'generic' && pack.id === 'kharkiv') activeId = 'kharkiv';
  return pack;
}

/**
 * @param {string | null | undefined} cityId
 * @returns {CityPack}
 */
export function setActiveCity(cityId) {
  const key = String(cityId || '').trim().toLowerCase();
  activeId = PACKS.has(key) ? key : 'generic';
  return PACKS.get(activeId) || GENERIC_CITY_PACK;
}

/**
 * @param {string | null | undefined} [cityId]
 * @returns {CityPack}
 */
export function getCityPack(cityId) {
  if (cityId) return PACKS.get(String(cityId).trim().toLowerCase()) || GENERIC_CITY_PACK;
  return PACKS.get(activeId) || GENERIC_CITY_PACK;
}

/** @returns {string[]} */
export function listCityPacks() {
  return [...PACKS.keys()];
}

/**
 * True when the active city pack enables its OSM overlay for the loaded world.
 * @param {Partial<WorldIndex> | null | undefined} world
 * @param {CityPack} [pack]
 * @returns {boolean}
 */
export function hasCityOsm(world, pack = getCityPack()) {
  if (!pack.osm || !pack.manifest?.world?.osmOverlay) return false;
  if (!world) return true;
  return (world.transit || []).some((r) => r.id === 'metro');
}

/**
 * @param {CityPack} pack
 * @param {number} x
 * @param {number} z
 * @returns {boolean}
 */
export function inLegacyExclude(pack, x, z) {
  const box = pack?.manifest?.world?.legacyExcludeBox;
  if (!Array.isArray(box) || box.length < 4) return false;
  return x >= box[0] && z >= box[1] && x <= box[2] && z <= box[3];
}

/**
 * @param {CityPack} pack
 * @param {Point2D[] | null | undefined} pts
 * @returns {boolean}
 */
export function polyInLegacyExclude(pack, pts) {
  const box = pack?.manifest?.world?.legacyExcludeBox;
  if (!Array.isArray(box) || box.length < 4) return false;
  return Array.isArray(pts) && pts.length > 0 && pts.every(([x, z]) => inLegacyExclude(pack, x, z));
}

/**
 * Localize a toponym, stop, street, or POI name through the active city pack.
 * @param {string | null | undefined} [id]
 * @param {string | null | undefined} [fallback]
 * @param {string} [lang]
 * @param {Point2D | null} [coords]
 * @returns {string}
 */
export function localizePlace(id, fallback, lang, coords) {
  const fn = getCityPack().localize;
  if (typeof fn === 'function') return fn(id, fallback, lang, coords);
  return fallback || '';
}
