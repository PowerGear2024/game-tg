// @ts-check
/**
 * Declarative scene format (`scene.json` v1) for the 3D-Town / «Мій Харків» engine and Studio editor.
 * Pure data helpers: zero DOM / Three.js dependencies.
 */

/** @typedef {import('../types.js').Vec3} Vec3 */
/** @typedef {import('../types.js').SceneNode} SceneNode */
/** @typedef {import('../types.js').SceneNodeKind} SceneNodeKind */
/** @typedef {import('../types.js').SceneEnvironment} SceneEnvironment */
/** @typedef {import('../types.js').SceneDocument} SceneDocument */
/** @typedef {import('../types.js').SceneValidationResult} SceneValidationResult */
/** @typedef {import('../types.js').PrefabDescriptor} PrefabDescriptor */

export const SCENE_SCHEMA_VERSION = 1;

/** @type {Set<SceneNodeKind>} */
const VALID_KINDS = new Set(['landmark', 'building', 'prop', 'trigger', 'spawn', 'light', 'box', 'sphere', 'cylinder', 'beacon']);

/** @type {readonly PrefabDescriptor[]} */
export const PREFAB_CATALOG = Object.freeze([
  // Landmarks (real Kharkiv procedural modules)
  { id: 'lm_derzhprom', label: 'Держпром', kind: 'landmark', category: 'Landmarks', defaultColor: '#d9d4c7', defaultScale: [1, 1, 1] },
  { id: 'lm_mirror', label: 'Дзеркальний струмінь', kind: 'landmark', category: 'Landmarks', defaultColor: '#e8edf2', defaultScale: [1, 1, 1] },
  { id: 'lm_uspen', label: 'Успенський собор', kind: 'landmark', category: 'Landmarks', defaultColor: '#f2e8d5', defaultScale: [1, 1, 1] },
  { id: 'lm_station', label: 'Південний вокзал', kind: 'landmark', category: 'Landmarks', defaultColor: '#e5d4b3', defaultScale: [1, 1, 1] },
  { id: 'lm_opera', label: 'ХНАТОБ', kind: 'landmark', category: 'Landmarks', defaultColor: '#d7dce2', defaultScale: [1, 1, 1] },
  { id: 'lm_wheel', label: 'Колесо огляду', kind: 'landmark', category: 'Landmarks', defaultColor: '#f4f6f8', defaultScale: [1, 1, 1] },

  // Buildings
  { id: 'house_cottage', label: 'Котедж', kind: 'building', category: 'Buildings', defaultColor: '#e3c79e', defaultScale: [1, 1, 1] },
  { id: 'block_flats', label: 'Багатоповерхівка', kind: 'building', category: 'Buildings', defaultColor: '#b7c0c9', defaultScale: [1, 1, 1] },
  { id: 'shop_kiosk', label: 'Кіоск / Кав’ярня', kind: 'building', category: 'Buildings', defaultColor: '#d87c52', defaultScale: [1, 1, 1] },

  // Nature
  { id: 'tree_oak', label: 'Дерево', kind: 'prop', category: 'Nature', defaultColor: '#4c8b4f', defaultScale: [1, 1, 1] },
  { id: 'bush_cluster', label: 'Кущ', kind: 'prop', category: 'Nature', defaultColor: '#3d7541', defaultScale: [1, 1, 1] },
  { id: 'park_plaza', label: 'Площа / Сквер', kind: 'prop', category: 'Nature', defaultColor: '#989ea6', defaultScale: [1, 1, 1] },

  // Street Props
  { id: 'bench', label: 'Лавка', kind: 'prop', category: 'Props', defaultColor: '#8d5b34', defaultScale: [1, 1, 1] },
  { id: 'lamp_street', label: 'Ліхтар', kind: 'prop', category: 'Props', defaultColor: '#ffd98e', defaultScale: [1, 1, 1] },
  { id: 'road_strip', label: 'Дорога', kind: 'prop', category: 'Props', defaultColor: '#454b54', defaultScale: [1, 1, 1] },

  // Logic
  { id: 'trigger_zone', label: 'Тригер-зона', kind: 'trigger', category: 'Logic', defaultColor: '#38bdf8', defaultScale: [4, 2.5, 4] },
  { id: 'point_light', label: 'Джерело світла', kind: 'light', category: 'Logic', defaultColor: '#ffd27d', defaultScale: [1, 1, 1] },
  { id: 'spawn_point', label: 'Точка спавну', kind: 'spawn', category: 'Logic', defaultColor: '#34d399', defaultScale: [1, 1, 1] },
]);

/** @type {Map<string, PrefabDescriptor>} */
const PREFAB_MAP = new Map(PREFAB_CATALOG.map((p) => [p.id, p]));

/**
 * @param {string} prefabId
 * @returns {PrefabDescriptor | undefined}
 */
export function getPrefab(prefabId) {
  return PREFAB_MAP.get(prefabId);
}

/** @returns {string} */
const nowIso = () => new Date().toISOString();

/**
 * @param {any} v
 * @returns {v is Vec3}
 */
function isVec3(v) {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
}

/**
 * @param {Vec3} v
 * @returns {Vec3}
 */
const cloneVec3 = (v) => [Number(v[0]), Number(v[1]), Number(v[2])];

/**
 * @param {SceneNode} n
 * @returns {SceneNode}
 */
function cloneNode(n) {
  return {
    ...n,
    pos: cloneVec3(n.pos),
    rot: cloneVec3(n.rot),
    scale: cloneVec3(n.scale),
    ...(n.tags ? { tags: [...n.tags] } : {}),
    ...(n.collider
      ? {
          collider: {
            enabled: Boolean(n.collider.enabled),
            ...(n.collider.halfExtents ? { halfExtents: cloneVec3(n.collider.halfExtents) } : {}),
          },
        }
      : {}),
    ...(n.interact
      ? {
          interact: {
            enabled: Boolean(n.interact.enabled),
            label: String(n.interact.label ?? ''),
            ...(n.interact.action !== undefined ? { action: String(n.interact.action) } : {}),
          },
        }
      : {}),
  };
}

/**
 * @param {SceneDocument} doc
 * @returns {SceneDocument}
 */
function cloneDoc(doc) {
  return {
    schemaVersion: doc.schemaVersion,
    meta: { ...doc.meta },
    environment: { ...doc.environment },
    spawn: { ...doc.spawn },
    nodes: doc.nodes.map(cloneNode),
  };
}

/**
 * @param {SceneDocument} doc
 * @param {string} [prefix]
 * @returns {string}
 */
export function makeNodeId(doc, prefix = 'node') {
  const clean = String(prefix || 'node').replace(/[^a-zA-Z0-9_-]/g, '_') || 'node';
  const used = new Set((doc?.nodes || []).map((n) => n.id));
  for (let i = 1; ; i++) {
    const candidate = `${clean}_${i}`;
    if (!used.has(candidate)) return candidate;
  }
}

/**
 * @param {{ id?: string, name?: string, cityId?: string }} [opts]
 * @returns {SceneDocument}
 */
export function createEmptyScene(opts = {}) {
  /** @type {SceneDocument} */
  const doc = {
    schemaVersion: SCENE_SCHEMA_VERSION,
    meta: {
      id: opts.id || 'sandbox_scene',
      name: opts.name || 'Нова сцена',
      cityId: opts.cityId || 'generic',
      updatedAt: nowIso(),
    },
    environment: {
      skyHour: 15.5,
      fogDensity: 0.0025,
      groundSize: 180,
      groundColor: '#3f5242',
      grid: true,
    },
    spawn: { x: 0, y: 0, z: 12, rotY: 0 },
    nodes: [
      {
        id: 'spawn_1',
        name: 'Точка спавну',
        kind: 'spawn',
        prefab: 'spawn_point',
        pos: [0, 0, 12],
        rot: [0, 0, 0],
        scale: [1, 1, 1],
        color: '#34d399',
        visible: true,
      },
    ],
  };
  return doc;
}

/**
 * Build a ready-to-edit Kharkiv square preset scene using real procedural Mirror Stream landmark.
 * @returns {SceneDocument}
 */
export function createKharkivPresetScene() {
  /** @type {SceneDocument} */
  let doc = {
    schemaVersion: SCENE_SCHEMA_VERSION,
    meta: {
      id: 'kharkiv_mirror_square',
      name: 'Харків — Сквер Перемоги',
      cityId: 'kharkiv',
      updatedAt: nowIso(),
    },
    environment: {
      skyHour: 16.5,
      fogDensity: 0.002,
      groundSize: 200,
      groundColor: '#486048',
      grid: true,
    },
    spawn: { x: 0, y: 0, z: 14, rotY: 0 },
    nodes: [],
  };

  /** @type {Array<Partial<SceneNode> & { prefab: string }>} */
  const specs = [
    { id: 'spawn_1', prefab: 'spawn_point', name: 'Старт гравця', pos: [0, 0, 14], rot: [0, 0, 0] },
    { id: 'plaza_1', prefab: 'park_plaza', name: 'Площа біля фонтану', pos: [0, 0, -4], scale: [1.4, 1, 1.8] },
    { id: 'lm_mirror_1', prefab: 'lm_mirror', name: 'Дзеркальний струмінь', pos: [0, 0, -18], rot: [0, 0, 0] },
    {
      id: 'trigger_1',
      prefab: 'trigger_zone',
      name: 'Вітання',
      pos: [0, 1.25, 8],
      scale: [6, 2.5, 4],
      interact: { enabled: true, label: 'Вітаємо на площі біля Дзеркального струменя!', action: 'toast' },
    },
    { id: 'kiosk_1', prefab: 'shop_kiosk', name: 'Кав’ярня', pos: [14, 0, 2], rot: [0, -Math.PI / 2, 0] },
    { id: 'tree_1', prefab: 'tree_oak', name: 'Дуб (лівий)', pos: [-14, 0, -8], scale: [1.15, 1.2, 1.15] },
    { id: 'tree_2', prefab: 'tree_oak', name: 'Дуб (правий)', pos: [14, 0, -12], scale: [1.0, 1.05, 1.0] },
    { id: 'tree_3', prefab: 'tree_oak', name: 'Липа', pos: [-13, 0, 8], scale: [0.95, 1.0, 0.95] },
    { id: 'lamp_1', prefab: 'lamp_street', name: 'Ліхтар (захід)', pos: [-7, 0, 2], rot: [0, Math.PI / 2, 0] },
    { id: 'lamp_2', prefab: 'lamp_street', name: 'Ліхтар (схід)', pos: [7, 0, 2], rot: [0, -Math.PI / 2, 0] },
    { id: 'bench_1', prefab: 'bench', name: 'Лавка (захід)', pos: [-7, 0, -5], rot: [0, Math.PI / 2, 0] },
    { id: 'bench_2', prefab: 'bench', name: 'Лавка (схід)', pos: [7, 0, -5], rot: [0, -Math.PI / 2, 0] },
  ];

  for (const s of specs) {
    doc = addNode(doc, s).doc;
  }
  return doc;
}

/**
 * Validate a parsed SceneDocument.
 * @param {any} doc
 * @returns {SceneValidationResult}
 */
export function validateSceneDoc(doc) {
  /** @type {string[]} */
  const errors = [];
  if (!doc || typeof doc !== 'object') {
    return { ok: false, errors: ['Scene document must be a JSON object'] };
  }
  if (doc.schemaVersion !== SCENE_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${SCENE_SCHEMA_VERSION}`);
  }
  if (!doc.meta || typeof doc.meta !== 'object') {
    errors.push('meta object is required');
  } else {
    if (typeof doc.meta.id !== 'string' || !doc.meta.id.trim()) errors.push('meta.id must be a non-empty string');
    if (typeof doc.meta.name !== 'string' || !doc.meta.name.trim()) errors.push('meta.name must be a non-empty string');
  }
  if (!doc.environment || typeof doc.environment !== 'object') {
    errors.push('environment object is required');
  } else {
    const h = doc.environment.skyHour;
    if (typeof h !== 'number' || !Number.isFinite(h) || h < 0 || h > 24) {
      errors.push('environment.skyHour must be a number in [0, 24]');
    }
  }
  if (!doc.spawn || typeof doc.spawn !== 'object') {
    errors.push('spawn object is required');
  } else {
    for (const k of ['x', 'y', 'z', 'rotY']) {
      if (typeof doc.spawn[k] !== 'number' || !Number.isFinite(doc.spawn[k])) {
        errors.push(`spawn.${k} must be a finite number`);
      }
    }
  }
  if (!Array.isArray(doc.nodes)) {
    errors.push('nodes must be an array');
  } else {
    /** @type {Set<string>} */
    const seen = new Set();
    doc.nodes.forEach((n, i) => {
      const p = `nodes[${i}]`;
      if (!n || typeof n !== 'object') { errors.push(`${p} must be an object`); return; }
      if (typeof n.id !== 'string' || !n.id.trim()) errors.push(`${p}.id must be a non-empty string`);
      else if (seen.has(n.id)) errors.push(`${p}.id "${n.id}" is duplicated`);
      else seen.add(n.id);
      if (!VALID_KINDS.has(n.kind)) errors.push(`${p}.kind "${n.kind}" is invalid`);
      if (typeof n.prefab !== 'string' || !n.prefab.trim()) errors.push(`${p}.prefab must be a non-empty string`);
      if (!isVec3(n.pos)) errors.push(`${p}.pos must be a [x, y, z] finite vector`);
      if (!isVec3(n.rot)) errors.push(`${p}.rot must be a [x, y, z] finite vector`);
      if (!isVec3(n.scale)) errors.push(`${p}.scale must be a [x, y, z] finite vector`);
    });
  }
  return { ok: errors.length === 0, errors };
}

/**
 * Append a normalized node to a cloned SceneDocument.
 * @param {SceneDocument} doc
 * @param {Partial<SceneNode> & { prefab: string }} spec
 * @returns {{ doc: SceneDocument, node: SceneNode }}
 */
export function addNode(doc, spec) {
  const next = cloneDoc(doc);
  const desc = getPrefab(spec.prefab);
  const id = spec.id && !next.nodes.some((n) => n.id === spec.id)
    ? spec.id
    : makeNodeId(next, spec.prefab || 'node');
  /** @type {SceneNode} */
  const node = {
    id,
    name: spec.name || desc?.label || spec.prefab,
    kind: spec.kind || desc?.kind || 'prop',
    prefab: spec.prefab,
    pos: isVec3(spec.pos) ? cloneVec3(spec.pos) : [0, 0, 0],
    rot: isVec3(spec.rot) ? cloneVec3(spec.rot) : [0, 0, 0],
    scale: isVec3(spec.scale) ? cloneVec3(spec.scale) : cloneVec3(desc?.defaultScale || [1, 1, 1]),
    color: spec.color || desc?.defaultColor || '#d1d5db',
    visible: spec.visible !== false,
    ...(spec.locked ? { locked: true } : {}),
    ...(spec.tags ? { tags: [...spec.tags] } : {}),
    ...(spec.collider ? { collider: { enabled: Boolean(spec.collider.enabled), ...(spec.collider.halfExtents ? { halfExtents: cloneVec3(spec.collider.halfExtents) } : {}) } } : {}),
    ...(spec.interact ? { interact: { enabled: Boolean(spec.interact.enabled), label: String(spec.interact.label ?? ''), ...(spec.interact.action !== undefined ? { action: String(spec.interact.action) } : {}) } } : {}),
  };
  next.nodes.push(node);
  if (node.kind === 'spawn') {
    next.spawn = { x: node.pos[0], y: node.pos[1], z: node.pos[2], rotY: node.rot[1] };
  }
  next.meta.updatedAt = nowIso();
  return { doc: next, node };
}

/**
 * Patch a single node immutably; keeps `doc.spawn` synced when modifying a `spawn` node.
 * @param {SceneDocument} doc
 * @param {string} id
 * @param {Partial<SceneNode>} patch
 * @returns {SceneDocument}
 */
export function updateNode(doc, id, patch) {
  const next = cloneDoc(doc);
  const idx = next.nodes.findIndex((n) => n.id === id);
  if (idx < 0) return doc;
  const cur = next.nodes[idx];
  const tags = patch.tags ? [...patch.tags] : cur.tags ? [...cur.tags] : undefined;
  const collider = patch.collider !== undefined
    ? (patch.collider ? { enabled: Boolean(patch.collider.enabled), ...(patch.collider.halfExtents ? { halfExtents: cloneVec3(patch.collider.halfExtents) } : {}) } : undefined)
    : cur.collider;
  const interact = patch.interact !== undefined
    ? (patch.interact ? { enabled: Boolean(patch.interact.enabled), label: String(patch.interact.label ?? ''), ...(patch.interact.action !== undefined ? { action: String(patch.interact.action) } : {}) } : undefined)
    : cur.interact;
  /** @type {SceneNode} */
  const updated = {
    ...cur,
    ...patch,
    id: cur.id,
    pos: isVec3(patch.pos) ? cloneVec3(patch.pos) : cloneVec3(cur.pos),
    rot: isVec3(patch.rot) ? cloneVec3(patch.rot) : cloneVec3(cur.rot),
    scale: isVec3(patch.scale) ? cloneVec3(patch.scale) : cloneVec3(cur.scale),
  };
  if (tags) updated.tags = tags; else delete updated.tags;
  if (collider) updated.collider = collider; else delete updated.collider;
  if (interact) updated.interact = interact; else delete updated.interact;
  next.nodes[idx] = updated;
  if (updated.kind === 'spawn') {
    next.spawn = { x: updated.pos[0], y: updated.pos[1], z: updated.pos[2], rotY: updated.rot[1] };
  }
  next.meta.updatedAt = nowIso();
  return next;
}

/**
 * Remove a node by id immutably.
 * @param {SceneDocument} doc
 * @param {string} id
 * @returns {SceneDocument}
 */
export function removeNode(doc, id) {
  if (!doc.nodes.some((n) => n.id === id)) return doc;
  const next = cloneDoc(doc);
  next.nodes = next.nodes.filter((n) => n.id !== id);
  next.meta.updatedAt = nowIso();
  return next;
}

/**
 * Duplicate a node offset by [+2, 0, +2] with a unique id.
 * @param {SceneDocument} doc
 * @param {string} id
 * @returns {{ doc: SceneDocument, node: SceneNode } | null}
 */
export function duplicateNode(doc, id) {
  const src = doc.nodes.find((n) => n.id === id);
  if (!src) return null;
  const nextId = makeNodeId(doc, src.prefab);
  return addNode(doc, {
    ...cloneNode(src),
    id: nextId,
    name: `${src.name} (копія)`,
    pos: [src.pos[0] + 2, src.pos[1], src.pos[2] + 2],
  });
}

/**
 * @param {SceneDocument} doc
 * @returns {string}
 */
export function serializeScene(doc) {
  return JSON.stringify(doc, null, 2);
}

/**
 * Convert a `game-tg` SceneDocument into a strict FENIX 3D v1 `scene.json` document.
 * @param {SceneDocument} doc
 * @returns {{ schemaVersion: 1, engine: 'fenix-3d', name: string, backgroundColor: string, gridVisible: boolean, nodes: Array<Record<string, any>> }}
 */
export function toFenixScene(doc) {
  /** @param {string} kind */
  const mapKind = (kind) => {
    if (kind === 'spawn' || kind === 'trigger' || kind === 'beacon' || kind === 'box' || kind === 'sphere' || kind === 'cylinder') {
      return kind;
    }
    if (kind === 'landmark' || kind === 'light') return 'beacon';
    return 'box';
  };
  return {
    schemaVersion: 1,
    engine: 'fenix-3d',
    name: doc.meta?.name || 'Kharkiv Scene',
    backgroundColor: '#0b1220',
    gridVisible: doc.environment?.grid !== false,
    nodes: (doc.nodes || []).map((n) => {
      /** @type {Record<string, any>} */
      const out = {
        id: n.id,
        name: n.name,
        kind: mapKind(n.kind),
        position: cloneVec3(n.pos),
        rotation: cloneVec3(n.rot),
        scale: cloneVec3(n.scale),
        color: n.color || '#d1d5db',
      };
      if (n.interact?.enabled) {
        out.trigger = {
          event: n.kind === 'trigger' ? 'onEnter' : 'onInteract',
          action: n.interact.action === 'haptic' || n.interact.action === 'emit' || n.interact.action === 'teleport'
            ? n.interact.action
            : 'toast',
          value: n.interact.label || n.name,
        };
      }
      return out;
    }),
  };
}

/**
 * Convert a FENIX 3D v1 `scene.json` document into a valid `game-tg` SceneDocument.
 * @param {any} fenixDoc
 * @returns {SceneDocument}
 */
export function fromFenixScene(fenixDoc) {
  if (!fenixDoc || typeof fenixDoc !== 'object' || fenixDoc.schemaVersion !== 1) {
    throw new Error('Invalid FENIX 3D scene document');
  }
  const idBase = String(fenixDoc.name || 'fenix_scene').toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'fenix_scene';
  /** @type {SceneDocument} */
  let doc = {
    schemaVersion: SCENE_SCHEMA_VERSION,
    meta: {
      id: idBase,
      name: String(fenixDoc.name || 'FENIX Scene'),
      cityId: 'generic',
      updatedAt: nowIso(),
    },
    environment: {
      skyHour: 16,
      fogDensity: 0.002,
      groundSize: 180,
      groundColor: '#3f5242',
      grid: fenixDoc.gridVisible !== false,
    },
    spawn: { x: 0, y: 0, z: 12, rotY: 0 },
    nodes: [],
  };

  /** @param {string} kind */
  const mapPrefab = (kind) => {
    switch (kind) {
      case 'spawn': return { kind: /** @type {SceneNodeKind} */ ('spawn'), prefab: 'spawn_point' };
      case 'trigger': return { kind: /** @type {SceneNodeKind} */ ('trigger'), prefab: 'trigger_zone' };
      case 'beacon': return { kind: /** @type {SceneNodeKind} */ ('light'), prefab: 'point_light' };
      case 'cylinder': return { kind: /** @type {SceneNodeKind} */ ('prop'), prefab: 'lamp_street' };
      case 'sphere': return { kind: /** @type {SceneNodeKind} */ ('prop'), prefab: 'tree_oak' };
      default: return { kind: /** @type {SceneNodeKind} */ ('building'), prefab: 'house_cottage' };
    }
  };

  for (const n of Array.isArray(fenixDoc.nodes) ? fenixDoc.nodes : []) {
    const mapped = mapPrefab(String(n?.kind || 'box'));
    /** @type {Partial<SceneNode> & { prefab: string }} */
    const spec = {
      id: typeof n?.id === 'string' && n.id.trim() ? n.id : undefined,
      name: typeof n?.name === 'string' && n.name.trim() ? n.name : mapped.prefab,
      kind: mapped.kind,
      prefab: mapped.prefab,
      pos: isVec3(n?.position) ? n.position : isVec3(n?.pos) ? n.pos : [0, 0, 0],
      rot: isVec3(n?.rotation) ? n.rotation : isVec3(n?.rot) ? n.rot : [0, 0, 0],
      scale: isVec3(n?.scale) ? n.scale : [1, 1, 1],
      color: typeof n?.color === 'string' && n.color.trim() ? n.color : '#d1d5db',
    };
    if (n?.trigger && typeof n.trigger === 'object') {
      spec.interact = {
        enabled: true,
        label: String(n.trigger.value ?? ''),
        action: String(n.trigger.action ?? 'toast'),
      };
    }
    doc = addNode(doc, spec).doc;
  }
  return doc;
}

/**
 * Parse and validate a `scene.json` string (auto-converts `engine: "fenix-3d"` scenes).
 * @param {string} text
 * @returns {SceneDocument}
 */
export function parseScene(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(`Invalid scene JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (raw && typeof raw === 'object' && raw.engine === 'fenix-3d') {
    const converted = fromFenixScene(raw);
    const check = validateSceneDoc(converted);
    if (!check.ok) throw new Error(`Invalid converted FENIX scene: ${check.errors.join('; ')}`);
    return converted;
  }
  const res = validateSceneDoc(raw);
  if (!res.ok) {
    throw new Error(`Invalid scene document: ${res.errors.join('; ')}`);
  }
  return /** @type {SceneDocument} */ (raw);
}

/**
 * Export a minimal City-as-Data (`city.json`) patch snippet derived from landmarks & triggers.
 * @param {SceneDocument} doc
 * @returns {{ cityId: string, spawn: { x: number, z: number }, pois: Array<{ id: string, name: string, kind: string, x: number, z: number }> }}
 */
export function exportCityManifestPatch(doc) {
  const pois = doc.nodes
    .filter((n) => n.kind === 'landmark' || n.kind === 'trigger' || n.interact?.enabled)
    .map((n) => ({
      id: n.kind === 'landmark' ? n.prefab : n.id,
      name: n.interact?.label || n.name,
      kind: n.kind,
      x: Number(n.pos[0].toFixed(2)),
      z: Number(n.pos[2].toFixed(2)),
    }));
  return {
    cityId: doc.meta.cityId || 'generic',
    spawn: { x: Number(doc.spawn.x.toFixed(2)), z: Number(doc.spawn.z.toFixed(2)) },
    pois,
  };
}
