import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  PREFAB_CATALOG,
  SCENE_SCHEMA_VERSION,
  addNode,
  createEmptyScene,
  createKharkivPresetScene,
  duplicateNode,
  exportCityManifestPatch,
  fromFenixScene,
  parseScene,
  removeNode,
  serializeScene,
  toFenixScene,
  updateNode,
  validateSceneDoc,
} from '../frontend/js/engine/scene-doc.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 1. Preset scenes pass validation
const empty = createEmptyScene();
assert.equal(empty.schemaVersion, SCENE_SCHEMA_VERSION);
assert.deepEqual(validateSceneDoc(empty), { ok: true, errors: [] });
assert.equal(empty.nodes.length, 1);
assert.equal(empty.nodes[0].kind, 'spawn');

const kh = createKharkivPresetScene();
assert.deepEqual(validateSceneDoc(kh), { ok: true, errors: [] });
assert.equal(kh.meta.cityId, 'kharkiv');
assert.ok(kh.nodes.some((n) => n.prefab === 'lm_mirror'));
assert.ok(kh.nodes.some((n) => n.kind === 'trigger'));
assert.ok(PREFAB_CATALOG.length >= 15);

// 2. addNode, updateNode (syncs spawn), duplicateNode, removeNode
let doc = empty;
const added = addNode(doc, { prefab: 'shop_kiosk', pos: [5, 0, -3], name: 'Кава' });
doc = added.doc;
assert.equal(doc.nodes.length, 2);
assert.equal(added.node.name, 'Кава');

doc = updateNode(doc, 'spawn_1', { pos: [10, 0, 20], rot: [0, 1.5, 0] });
assert.deepEqual(doc.spawn, { x: 10, y: 0, z: 20, rotY: 1.5 });

const dup = duplicateNode(doc, added.node.id);
assert.ok(dup);
assert.notEqual(dup.node.id, added.node.id);
assert.deepEqual(dup.node.pos, [7, 0, -1]);
doc = dup.doc;
assert.equal(doc.nodes.length, 3);

doc = removeNode(doc, dup.node.id);
assert.equal(doc.nodes.length, 2);

// 3. Round-trip serializeScene / parseScene
const text = serializeScene(kh);
const parsed = parseScene(text);
assert.deepEqual(parsed, kh);

// 4. parseScene rejects invalid inputs
assert.throws(() => parseScene('{bad json'), /Invalid scene JSON/);
assert.throws(
  () => parseScene(JSON.stringify({ ...empty, schemaVersion: 99 })),
  /schemaVersion/
);
assert.throws(
  () => parseScene(JSON.stringify({ ...empty, nodes: [empty.nodes[0], empty.nodes[0]] })),
  /duplicated/
);
assert.throws(
  () => parseScene(JSON.stringify({ ...empty, nodes: [{ ...empty.nodes[0], pos: [1, 2] }] })),
  /pos/
);

// 5. exportCityManifestPatch
const patch = exportCityManifestPatch(kh);
assert.equal(patch.cityId, 'kharkiv');
assert.equal(typeof patch.spawn.x, 'number');
assert.equal(typeof patch.spawn.z, 'number');
assert.ok(patch.pois.some((p) => p.id === 'lm_mirror'));
assert.ok(patch.pois.some((p) => p.kind === 'trigger'));

// 6. Bidirectional FENIX 3D scene.json bridge
const fenixExport = toFenixScene(kh);
assert.equal(fenixExport.schemaVersion, 1);
assert.equal(fenixExport.engine, 'fenix-3d');
assert.ok(Array.isArray(fenixExport.nodes) && fenixExport.nodes.length === kh.nodes.length);
const fenixKinds = new Set(['box', 'sphere', 'cylinder', 'beacon', 'spawn', 'trigger']);
for (const n of fenixExport.nodes) {
  assert.ok(fenixKinds.has(n.kind), `Unexpected FENIX kind: ${n.kind}`);
  assert.equal(n.position.length, 3);
  assert.equal(n.rotation.length, 3);
  assert.equal(n.scale.length, 3);
}
const reimported = parseScene(JSON.stringify(fenixExport));
assert.deepEqual(validateSceneDoc(reimported), { ok: true, errors: [] });
assert.equal(reimported.nodes.length, fenixExport.nodes.length);
assert.ok(reimported.nodes.some((n) => n.kind === 'trigger' && n.interact?.enabled));
const directFrom = fromFenixScene({
  schemaVersion: 1,
  engine: 'fenix-3d',
  name: 'Portal Room',
  backgroundColor: '#0b1220',
  gridVisible: true,
  nodes: [
    { id: 'sp-1', name: 'Start', kind: 'spawn', position: [3, 0, 5], rotation: [0, 0.5, 0], scale: [1, 1, 1], color: '#22c55e' },
    { id: 'tr-1', name: 'Door', kind: 'trigger', position: [0, 1, 0], rotation: [0, 0, 0], scale: [2, 2, 2], color: '#38bdf8', trigger: { event: 'onEnter', action: 'toast', value: 'Hello FENIX!' } },
  ],
});
assert.deepEqual(directFrom.spawn, { x: 3, y: 0, z: 5, rotY: 0.5 });
assert.equal(directFrom.nodes[1].interact?.label, 'Hello FENIX!');

// 7. Pure engine layer guard & studio.html entry check
const sceneDocSrc = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'engine', 'scene-doc.js'), 'utf8');
const sceneDocCode = sceneDocSrc.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
assert.ok(!/from\s+['"]three/.test(sceneDocCode), 'scene-doc.js must not import three');
assert.ok(!/\b(document|window|localStorage)\s*\./.test(sceneDocCode), 'scene-doc.js must not access DOM');

const studioHtml = fs.readFileSync(path.join(ROOT, 'frontend', 'studio.html'), 'utf8');
assert.ok(studioHtml.includes('./js/studio/main.js'), 'studio.html must load ./js/studio/main.js');

console.log('test_scene_studio.mjs: OK');
