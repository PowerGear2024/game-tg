import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expand, expandSteps } from '../frontend/js/buildings/expand.js';
import {
  assembleChunkPart,
  prepareChunkSync,
  rehydrateBuilding,
  shouldKeepBuilding,
} from '../frontend/js/engine/chunk-prepare.js';
import { ChunkWorkerClient } from '../frontend/js/engine/chunk-worker.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORLD = path.join(ROOT, 'shared', 'world');
const templates = JSON.parse(fs.readFileSync(path.join(WORLD, 'templates.json'), 'utf8'));

function loadChunk(file) {
  return JSON.parse(fs.readFileSync(path.join(WORLD, file), 'utf8'));
}

function loadNeededArch(raw) {
  const arch = new Map();
  for (const b of raw.buildings || []) {
    if (b.arch && b.arch !== 'block' && !arch.has(b.arch)) {
      const p = path.join(WORLD, 'arch', `${b.arch}.json`);
      arch.set(b.arch, JSON.parse(fs.readFileSync(p, 'utf8')));
    }
  }
  return arch;
}

function runExpandSteps(b, parts) {
  const it = expandSteps(b, parts);
  let s = it.next();
  while (!s.done) s = it.next();
  return s.value;
}

// 1. prepareChunkSync matches main-thread expandSteps + assembleChunkPart (block + arch + landmark chunks)
for (const file of ['c_-1_-9.json', 'c_-1_-1.json', 'c_-1_5.json']) {
  const raw = loadChunk(file);
  const arch = loadNeededArch(raw);
  const parts = { templates, arch };
  const filter = { useOsm: true, hideFences: true, legacyExcludeBox: [-160, -160, 160, 160], homeId: null };
  const key = file.replace(/^c_/, '').replace(/\.json$/, '').replace('_', ':');

  const workerRes = prepareChunkSync(key, raw, parts, filter, null, null);

  const mainBuildings = [];
  const removedIds = new Set();
  for (const b of raw.buildings || []) {
    if (!shouldKeepBuilding(b, filter)) { removedIds.add(b.id); continue; }
    mainBuildings.push(runExpandSteps(b, parts));
  }
  const mainRes = assembleChunkPart(key, raw, mainBuildings, removedIds, filter, null);

  assert.deepEqual(workerRes.part.buildings.map((b) => b.id), mainRes.part.buildings.map((b) => b.id));
  assert.deepEqual(workerRes.part.colliders, mainRes.part.colliders);
  assert.deepEqual(workerRes.part.props, mainRes.part.props);
  assert.deepEqual(workerRes.part.interact, mainRes.part.interact);
  assert.deepEqual(workerRes.part.fences, mainRes.part.fences);
  assert.deepEqual(workerRes.big, mainRes.big);
  assert.deepEqual(workerRes.keptIds, mainRes.part.buildings.map((b) => b.id));
}

// 2. structuredClone strips non-enumerable compact/parts; rehydrateBuilding restores them cleanly
{
  const raw = loadChunk('c_-1_-9.json');
  const arch = loadNeededArch(raw);
  const parts = { templates, arch };
  const filter = { useOsm: false, hideFences: false, legacyExcludeBox: null, homeId: null };
  const workerRes = prepareChunkSync('-1:-9', raw, parts, filter, null, null);
  const blockIdx = workerRes.part.buildings.findIndex((b) => b.compact?.arch === 'block');
  assert.ok(blockIdx >= 0, 'Expected at least one block building in c_-1_-9.json');

  const cloned = structuredClone(workerRes);
  const clonedBlock = cloned.part.buildings[blockIdx];
  assert.equal(clonedBlock.compact, undefined, 'structuredClone should drop non-enumerable compact');
  assert.equal(clonedBlock.parts, undefined, 'structuredClone should drop non-enumerable parts');

  const compactsMap = new Map(cloned.compacts);
  rehydrateBuilding(clonedBlock, compactsMap.get(clonedBlock.id), parts);
  const dCompact = Object.getOwnPropertyDescriptor(clonedBlock, 'compact');
  const dParts = Object.getOwnPropertyDescriptor(clonedBlock, 'parts');
  assert.equal(dCompact?.enumerable, false);
  assert.equal(dParts?.enumerable, false);
  assert.equal(clonedBlock.compact.arch, 'block');

  const storey0 = expand(clonedBlock, parts, { storey: 0, entrance: 0 });
  assert.equal(storey0.storey, 0);
  assert.ok(Array.isArray(storey0.levels) && storey0.levels.length > 0);
}

// 3. skipIds skips expanding cached buildings while keptIds preserves exact order
{
  const raw = loadChunk('c_-1_-9.json');
  const arch = loadNeededArch(raw);
  const parts = { templates, arch };
  const filter = { useOsm: false, hideFences: false, legacyExcludeBox: null, homeId: null };
  const full = prepareChunkSync('-1:-9', raw, parts, filter, null, null);
  assert.ok(full.keptIds.length >= 1);
  const skip = new Set([full.keptIds[0]]);
  const partial = prepareChunkSync('-1:-9', raw, parts, filter, null, skip);
  assert.deepEqual(partial.keptIds, full.keptIds);
  assert.ok(!partial.part.buildings.some((b) => b.id === full.keptIds[0]));
  assert.equal(partial.part.buildings.length, full.part.buildings.length - 1);
}

// 4. shouldKeepBuilding honors useOsm, legacyExcludeBox, homeId, landmarks
{
  const filter = { useOsm: true, hideFences: true, legacyExcludeBox: [-160, -160, 160, 160], homeId: 'house_42' };
  assert.equal(shouldKeepBuilding({ id: 'lm_derzhprom', kind: 'landmark', x: 0, z: 0 }, filter), true);
  assert.equal(shouldKeepBuilding({ id: 'house_42', kind: 'house', access: 'private', x: 10, z: 10 }, filter), true);
  assert.equal(shouldKeepBuilding({ id: 'house_99', kind: 'house', access: 'private', x: 10, z: 10 }, filter), false);
  assert.equal(shouldKeepBuilding({ id: 'b_007', kind: 'block', access: 'flats', x: 10, z: 10 }, filter), false);
  assert.equal(shouldKeepBuilding({ id: 'b_007', kind: 'block', access: 'flats', x: 300, z: 10 }, filter), true);
  assert.equal(shouldKeepBuilding({ id: 'house_99', kind: 'house', x: 10, z: 10 }, { ...filter, useOsm: false }), true);
}

// 5. ChunkWorkerClient safely disables itself in Node (no Worker global) and rejects prepare()
{
  const client = new ChunkWorkerClient();
  assert.equal(client.available, false);
  await assert.rejects(
    client.prepare({
      key: '0:0',
      ix: 0,
      iz: 0,
      rev: '',
      filter: { useOsm: false, hideFences: false, legacyExcludeBox: null, homeId: null },
      skipIds: [],
    }),
    /unavailable/
  );
  client.dispose();
}

console.log('test_chunk_worker.mjs: OK');
