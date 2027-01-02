// @ts-check
/**
 * Dedicated Web Worker for CityStream: fetches raw chunk JSON, runs addPlots(),
 * loads templates/archetypes once per worker lifetime, and expands buildings off the main thread.
 */
import { addPlots } from '../builder/lots.js';
import { prepareChunkSync } from './chunk-prepare.js';

/** @typedef {import('../types.js').ChunkWorkerRequest} ChunkWorkerRequest */
/** @typedef {import('../types.js').ChunkWorkerResponse} ChunkWorkerResponse */

/** @type {any} */ let templates = null;
/** @type {Promise<any> | null} */ let templatesP = null;
let templatesSent = false;
/** @type {Map<string, any>} */ const arch = new Map();
/** @type {Map<string, Promise<any>>} */ const archP = new Map();
/** @type {Set<string>} */ const archSent = new Set();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const scope = /** @type {any} */ (globalThis);

/**
 * @param {string} path
 * @returns {Promise<any>}
 */
async function fetchJson(path) {
  const origin = scope.location?.origin || '';
  const url = origin && path.startsWith('/') ? `${origin}${path}` : path;
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (i > 5) throw e;
      await sleep(400 * 2 ** i);
    }
  }
}

/**
 * @param {string} v
 * @returns {Promise<any>}
 */
function ensureTemplates(v) {
  if (templates) return Promise.resolve(templates);
  if (!templatesP) {
    templatesP = fetchJson(`/world/templates.json${v}`)
      .then((t) => { templates = t; return t; })
      .catch((e) => { templatesP = null; throw e; });
  }
  return templatesP;
}

/**
 * @param {string} name
 * @param {string} v
 * @returns {Promise<any>}
 */
function ensureArch(name, v) {
  if (arch.has(name)) return Promise.resolve(arch.get(name));
  let p = archP.get(name);
  if (!p) {
    p = fetchJson(`/world/arch/${name}.json${v}`)
      .then((r) => { arch.set(name, r); return r; })
      .finally(() => { archP.delete(name); });
    archP.set(name, p);
  }
  return p;
}

/** @param {MessageEvent<ChunkWorkerRequest>} ev */
scope.onmessage = async (ev) => {
  const { id = 0, key, ix, iz, rev, filter, skipIds } = ev.data;
  const v = rev ? `?v=${rev}` : '';
  try {
    const raw = await fetchJson(`/world/c_${ix}_${iz}.json${v}`);
    await addPlots(raw, arch);
    const need = new Set((raw.buildings || []).map((b) => b.arch).filter((a) => a && a !== 'block'));
    await Promise.all([ensureTemplates(v), ...[...need].map((a) => ensureArch(a, v))]);
    const res = prepareChunkSync(key, raw, { templates, arch }, filter, null, new Set(skipIds || []));

    /** @type {Record<string, any>} */ const newArch = {};
    for (const [k, val] of arch) {
      if (!archSent.has(k)) {
        newArch[k] = val;
        archSent.add(k);
      }
    }
    const templatesOut = templatesSent ? null : templates;
    templatesSent = true;

    /** @type {ChunkWorkerResponse} */
    const msg = {
      id,
      ok: true,
      raw,
      part: res.part,
      big: res.big,
      compacts: res.compacts,
      keptIds: res.keptIds,
      newArch,
      templates: templatesOut,
    };
    scope.postMessage(msg);
  } catch (err) {
    /** @type {ChunkWorkerResponse} */
    const msg = {
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    scope.postMessage(msg);
  }
};
