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
 * @property {string} [credit]
 * @property {any[]} [realRows]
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

/**
 * @typedef {Object} AuthCredentials
 * @property {string} [initData]
 * @property {string | null} [devKey]
 * @property {string} [lang]
 * @property {string} [startParam]
 */

/**
 * @typedef {Object} AuthSessionResponse
 * @property {string} token
 * @property {Record<string, any>} [user]
 * @property {boolean} [creating]
 * @property {any} [weather]
 * @property {boolean} [devMode]
 * @property {string} [cityId]
 * @property {any} [city]
 * @property {string} [lang]
 * @property {string} [error]
 */

/**
 * @typedef {{ type: string, [key: string]: any }} NetMessage
 */

/**
 * @typedef {(msg: NetMessage) => void} NetHandler
 */

/**
 * @typedef {Object} QueuedMessage
 * @property {NetMessage} msg
 * @property {number} at
 */

/**
 * @typedef {Object} InterpSample
 * @property {number} t
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} r
 */

/**
 * @typedef {Object} PlayerPose
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} rot
 * @property {string | null} [building]
 * @property {number} [level]
 * @property {string | null} [room]
 */

/**
 * @typedef {Object} InteractSlot
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} rotY
 * @property {string} [pose]
 * @property {number} ax
 * @property {number} az
 */

/**
 * @typedef {Object} InteractPrompt
 * @property {string} [id]
 * @property {string} [icon]
 * @property {string} [label]
 * @property {string} [hint]
 * @property {boolean} [allowed]
 * @property {string} [why]
 * @property {string | null} [sound]
 * @property {any} [target]
 * @property {string | null} [send]
 * @property {Record<string, any> | null} [payload]
 * @property {string | null} [local]
 * @property {boolean} [crossDoor]
 */

/**
 * @typedef {Object} CityWorldRules
 * @property {boolean} [inland]
 * @property {boolean} [osmOverlay]
 * @property {number[] | null} [legacyExcludeBox]
 * @property {string[]} [excludeDistrictIds]
 * @property {string[]} [keepBuildingPrefixes]
 * @property {boolean} [hideLegacyFences]
 * @property {boolean} [hideLegacyFarHouses]
 */

/**
 * @typedef {Object} CityManifest
 * @property {number} schemaVersion
 * @property {string} id
 * @property {{ uk: string, ru: string, en: string }} name
 * @property {string} timeZone
 * @property {{ lat: number, lon: number }} coords
 * @property {{ x: number, z: number }} [spawn]
 * @property {CityWorldRules} [world]
 * @property {Record<string, string>} [assets]
 * @property {string} [sceneLayer]
 */

/**
 * @typedef {Object} CityPack
 * @property {string} id
 * @property {CityManifest} manifest
 * @property {any | null} [osm]
 * @property {any | null} [transit]
 * @property {Array<{ width: number, pts: Point2D[], [key: string]: any }>} [extraRivers]
 * @property {Point2D[][]} [railways]
 * @property {((id?: string | null, fallback?: string | null, lang?: string, coords?: Point2D | null) => string) | null} [localize]
 * @property {(() => Promise<Record<string, any>>) | null} [loadSceneLayer]
 * @property {string | null} [sceneLayerExport]
 */

/**
 * @typedef {Object} ChunkFilter
 * @property {boolean} useOsm
 * @property {boolean} hideFences
 * @property {number[] | null} legacyExcludeBox
 * @property {string | null} homeId
 */

/**
 * @typedef {Object} ChunkWorkerRequest
 * @property {number} [id]
 * @property {string} key
 * @property {number} ix
 * @property {number} iz
 * @property {string | number} rev
 * @property {ChunkFilter} filter
 * @property {string[]} skipIds
 */

/**
 * @typedef {Object} ChunkWorkerResponse
 * @property {number} id
 * @property {boolean} ok
 * @property {string} [error]
 * @property {any} [raw]
 * @property {any} [part]
 * @property {any} [big]
 * @property {Array<[string, any]>} [compacts]
 * @property {string[]} [keptIds]
 * @property {Record<string, any>} [newArch]
 * @property {any | null} [templates]
 */

/** @typedef {[number, number, number]} Vec3 */

/**
 * @typedef {Object} SceneNodeCollider
 * @property {boolean} enabled
 * @property {Vec3} [halfExtents]
 */

/**
 * @typedef {Object} SceneNodeInteract
 * @property {boolean} enabled
 * @property {string} label
 * @property {string} [action]
 */

/** @typedef {'landmark' | 'building' | 'prop' | 'trigger' | 'spawn' | 'light' | 'box' | 'sphere' | 'cylinder' | 'beacon'} SceneNodeKind */

/**
 * @typedef {Object} SceneNode
 * @property {string} id
 * @property {string} name
 * @property {SceneNodeKind} kind
 * @property {string} prefab
 * @property {Vec3} pos
 * @property {Vec3} rot
 * @property {Vec3} scale
 * @property {string} [color]
 * @property {string[]} [tags]
 * @property {SceneNodeCollider} [collider]
 * @property {SceneNodeInteract} [interact]
 * @property {boolean} [visible]
 * @property {boolean} [locked]
 */

/**
 * @typedef {Object} SceneEnvironment
 * @property {number} skyHour
 * @property {number} fogDensity
 * @property {number} groundSize
 * @property {string} groundColor
 * @property {boolean} grid
 */

/**
 * @typedef {Object} SceneDocument
 * @property {number} schemaVersion
 * @property {{ id: string, name: string, cityId: string, updatedAt: string }} meta
 * @property {SceneEnvironment} environment
 * @property {{ x: number, y: number, z: number, rotY: number }} spawn
 * @property {SceneNode[]} nodes
 */

/**
 * @typedef {Object} SceneValidationResult
 * @property {boolean} ok
 * @property {string[]} errors
 */

/**
 * @typedef {Object} PrefabDescriptor
 * @property {string} id
 * @property {string} label
 * @property {SceneNodeKind} kind
 * @property {'Landmarks' | 'Buildings' | 'Nature' | 'Props' | 'Logic'} category
 * @property {string} defaultColor
 * @property {Vec3} defaultScale
 */

export {};
