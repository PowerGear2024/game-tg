// @ts-check
/**
 * Pure chunk preparation helpers shared by the Chunk Web Worker, CityStream main-thread fallback, and Node tests.
 * Zero DOM / Three.js dependencies.
 */
import { expand } from '../buildings/expand.js';

/** @typedef {import('../types.js').ChunkFilter} ChunkFilter */

/**
 * @param {number[] | null | undefined} box
 * @param {number} x
 * @param {number} z
 * @returns {boolean}
 */
export function inBox(box, x, z) {
  return Array.isArray(box) && box.length >= 4 && x >= box[0] && z >= box[1] && x <= box[2] && z <= box[3];
}

/**
 * Decide whether a building record in a chunk should be kept under the active city-pack filter.
 * @param {any} b
 * @param {ChunkFilter} filter
 * @returns {boolean}
 */
export function shouldKeepBuilding(b, filter) {
  if (!filter?.useOsm) return true;
  const idStr = String(b?.id ?? '');
  const isLandmark = b.kind === 'landmark' || /^(lm|shed)_/.test(idStr);
  const isPlayerHome = Boolean(b.playerHome) || Boolean(filter.homeId && b.id === filter.homeId);
  const isCityPlayable =
    (b.access === 'flats' || b.access === 'public' || /^(b|pub)_/.test(idStr)) &&
    !inBox(filter.legacyExcludeBox, b.x, b.z);
  return isLandmark || isPlayerHome || isCityPlayable;
}

/**
 * Re-attach non-enumerable `compact` and `parts` metadata stripped by `postMessage` structured cloning.
 * @param {any} expanded
 * @param {any} compact
 * @param {{ templates: any, arch: any }} parts
 * @returns {any}
 */
export function rehydrateBuilding(expanded, compact, parts) {
  if (!expanded || !compact) return expanded;
  Object.defineProperty(expanded, 'compact', { value: compact, enumerable: false, configurable: true, writable: true });
  Object.defineProperty(expanded, 'parts', { value: parts, enumerable: false, configurable: true, writable: true });
  return expanded;
}

/**
 * Assemble the view/solid chunk part and the landmark far-collider part from filtered buildings.
 * @param {string} key
 * @param {any} raw
 * @param {any[]} buildings
 * @param {Set<string>} removedIds
 * @param {ChunkFilter} filter
 * @param {any} relief
 * @returns {{ part: any, big: { id: string, colliders: any[] } }}
 */
export function assembleChunkPart(key, raw, buildings, removedIds, filter, relief) {
  const lm = new Set((raw.landmarks || []).map((l) => l.id));
  const big = (o) => lm.has(o.ref) || lm.has(o.b);
  const useOsm = Boolean(filter?.useOsm);
  const hideFences = Boolean(filter?.hideFences);
  const keepProp = (p) => !useOsm || p.kind === 'metro_entrance' || !removedIds.has(p.b);
  const keepCol = (o) => !useOsm || (!removedIds.has(o.ref) && !removedIds.has(o.b));
  const part = {
    ...raw,
    id: key,
    buildings,
    props: (raw.props || []).filter(keepProp),
    interact: (raw.interact || []).filter((it) => !useOsm || !removedIds.has(it.b)),
    fences: hideFences ? [] : (raw.fences || []),
    gates: hideFences ? [] : (raw.gates || []),
    beds: hideFences ? [] : (raw.beds || []),
    hills: raw.hills || [],
    relief,
    colliders: (raw.colliders || []).filter((o) => !big(o) && keepCol(o)),
  };
  const bigPart = {
    id: `big ${key}`,
    colliders: (raw.colliders || []).filter(big),
  };
  return { part, big: bigPart };
}

/**
 * Filter and synchronously expand a raw chunk into worker-ready data plus compact records for rehydration.
 * @param {string} key
 * @param {any} raw
 * @param {{ templates: any, arch: any }} parts
 * @param {ChunkFilter} filter
 * @param {any} [relief]
 * @param {Set<string> | null} [skipIds]
 * @returns {{ part: any, big: { id: string, colliders: any[] }, compacts: Array<[string, any]>, keptIds: string[], removedIds: string[] }}
 */
export function prepareChunkSync(key, raw, parts, filter, relief = null, skipIds = null) {
  /** @type {Set<string>} */ const removedIds = new Set();
  /** @type {string[]} */ const keptIds = [];
  /** @type {any[]} */ const expandedBuildings = [];
  /** @type {Array<[string, any]>} */ const compacts = [];

  for (const b of raw.buildings || []) {
    if (!shouldKeepBuilding(b, filter)) {
      removedIds.add(b.id);
      continue;
    }
    keptIds.push(b.id);
    if (!skipIds || !skipIds.has(b.id)) {
      const h = expand(b, parts);
      expandedBuildings.push(h);
      if (b && 'arch' in b) {
        compacts.push([b.id, h?.compact || b]);
      }
    }
  }

  const { part, big } = assembleChunkPart(key, raw, expandedBuildings, removedIds, filter, relief);
  return { part, big, compacts, keptIds, removedIds: [...removedIds] };
}
