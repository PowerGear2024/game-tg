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
  parseScene,
  removeNode,
  serializeScene,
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

// 6. Pure engine layer guard & studio.html entry check
const sceneDocSrc = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'engine', 'scene-doc.js'), 'utf8');
assert.ok(!/from\s+['"]three/.test(sceneDocSrc), 'scene-doc.js must not import three');
assert.ok(!/\b(document|window|localStorage)\s*\./.test(sceneDocSrc), 'scene-doc.js must not access DOM');

const studioHtml = fs.readFileSync(path.join(ROOT, 'frontend', 'studio.html'), 'utf8');
assert.ok(studioHtml.includes('./js/studio/main.js'), 'studio.html must load ./js/studio/main.js');

console.log('test_scene_studio.mjs: OK');
