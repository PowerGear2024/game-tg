// @ts-check
/**
 * Shared JSDoc type definitions for the 3D-Town / «Мій Харків» client.
 * Import via `/** @typedef {import('./types.js').WorldIndex} WorldIndex *\/`.
 */

/** @typedef {number[]} Point2D */

/**
 * @typedef {Object} OsmBuilding
 * @property {string | number} id
 * @property {number} x
 * @property {number} z
 * @property {number} w
 * @property {number} d
 * @property {number} [h]
 */

/**
 * @typedef {Object} WorldRoad
 * @property {string} id
 * @property {string} [name]
 * @property {string} [kind]
 * @property {string} [cls]
 * @property {string} [surface]
 * @property {number} width
 * @property {number} [sidewalk]
 * @property {Point2D[]} points
 * @property {boolean} [closed]
 */

/**
 * @typedef {Object} WorldZone
 * @property {string} id
 * @property {string} type
 * @property {string} [name]
 * @property {Point2D[]} poly
 */

/**
 * @typedef {Object} WorldPoi
 * @property {string} id
 * @property {string} name
 * @property {string} [kind]
 * @property {number} x
 * @property {number} z
 */

/**
 * @typedef {Object} WorldIndex
 * @property {string | number} [rev]
 * @property {string[]} chunks
 * @property {Point2D[]} [edge]
 * @property {Point2D[] | null} [quarter]
 * @property {Array<{ id: string, [key: string]: any }>} [districts]
 * @property {Array<{ id: string, [key: string]: any }>} [transit]
 * @property {WorldRoad[]} roads
 * @property {WorldZone[]} zones
 * @property {{ bodies?: Array<{ id?: string, kind?: string, name?: string, poly: Point2D[] }>, [key: string]: any }} [water]
 * @property {Array<{ poly?: Point2D[], x?: number, z?: number, name?: string, r?: number }>} plazas
 * @property {WorldPoi[]} pois
 * @property {Array<any>} bridges
 * @property {Array<any>} [piers]
 * @property {Array<any>} forbid
 * @property {Array<any>} [blocks]
 * @property {Array<any>} [far]
 * @property {any} [relief]
 * @property {number} [mended]
 * @property {Array<any>} buildings
 * @property {Array<any>} props
 * @property {Array<any>} interact
 * @property {Array<any>} trees
 * @property {Array<any>} bushes
 * @property {Array<any>} beds
 * @property {Array<any>} rocks
 * @property {Array<any>} fences
 * @property {Array<any>} gates
 * @property {Array<any>} hills
 * @property {Array<any>} supports
 * @property {Array<any>} colliders
 * @property {Array<any>} landmarks
 */

/**
 * @typedef {Object} ChunkRecord
 * @property {string} key
 * @property {number} ix
 * @property {number} iz
 * @property {any} raw
 * @property {any} part
 * @property {any} [big]
 * @property {Promise<void> | null} [get]
 * @property {number} [pause]
 * @property {number} view
 * @property {number} solid
 * @property {number} dv
 * @property {number} ds
 * @property {boolean} want
 * @property {boolean} wantS
 */

/**
 * @typedef {Object} TransitTrack
 * @property {Point2D[]} pts
 * @property {number[]} cum
 * @property {number} total
 */

export {};
