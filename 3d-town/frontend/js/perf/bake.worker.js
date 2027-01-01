/**
 * Second thread of bake.js: Vite Module Worker with a static painter registry.
 * Avoids runtime fetch() and Blob URL rewriting so Rollup/Vite can bundle cleanly.
 */
if (typeof self.document === 'undefined') {
  self.document = { createElement: () => new OffscreenCanvas(1, 1) };
}

import * as THREE from 'three';
import { foliageAtlas } from '../nature/atlas.js';
import { shapes } from '../nature/library.js';
import { buildTextures as buildBuildingTextures } from '../buildings/textures.js';
import { buildTextures as buildFurnitureTextures } from '../furniture/textures.js';
import { layers } from '../characters/material.js';
import { waveTexture } from '../terrain/waves.js';
import { detail } from '../props/detail.js';
import { treeData } from '../holiday/tree.js';
import { chunkJob } from '../terrain/citychunk.js';

const PAINTERS = {
  'nature/atlas.js:foliageAtlas': foliageAtlas,
  'nature/library.js:shapes': shapes,
  'buildings/textures.js:buildTextures': buildBuildingTextures,
  'furniture/textures.js:buildTextures': buildFurnitureTextures,
  'characters/material.js:layers': layers,
  'terrain/waves.js:waveTexture': waveTexture,
  'props/detail.js:detail': detail,
  'holiday/tree.js:treeData': treeData,
  'terrain/citychunk.js:chunkJob': chunkJob,
};

const move = [];
const pushBuf = (v) => {
  if (v && ArrayBuffer.isView(v) && !move.includes(v.buffer)) move.push(v.buffer);
};

const packTex = (kind, o) => {
  const data = o.image?.data;
  pushBuf(data);
  const out = {
    __tex: kind,
    data,
    w: o.image.width,
    h: o.image.height,
    format: o.format,
    type: o.type,
    colorSpace: o.colorSpace,
    wrapS: o.wrapS,
    wrapT: o.wrapT,
    minFilter: o.minFilter,
    magFilter: o.magFilter,
    generateMipmaps: o.generateMipmaps,
    anisotropy: o.anisotropy,
    flipY: o.flipY,
    userData: pack(o.userData),
  };
  if (kind === 'DataArrayTexture') out.d = o.image.depth;
  return out;
};

const pack = (o) => {
  if (!o || typeof o !== 'object') return typeof o === 'function' ? undefined : o;
  if (o instanceof THREE.DataArrayTexture) return packTex('DataArrayTexture', o);
  if (o instanceof THREE.DataTexture) return packTex('DataTexture', o);
  if (ArrayBuffer.isView(o)) {
    pushBuf(o);
    return o;
  }
  if (Array.isArray(o)) return o.map(pack);
  if (typeof OffscreenCanvas !== 'undefined' && o instanceof OffscreenCanvas) return undefined;
  const q = {};
  for (const k of Object.keys(o)) q[k] = pack(o[k]);
  return q;
};

self.onmessage = ({ data: m }) => {
  if (!m || !m.id) return;
  try {
    if (!m.key) { self.postMessage({ id: m.id, out: true }); return; }
    const fn = PAINTERS[m.key];
    if (!fn) throw new Error(`unknown painter: ${m.key}`);
    let r = fn(...(m.args || []));
    if (r && typeof r.next === 'function') {
      let s = r.next();
      while (!s.done) s = r.next();
      r = s.value;
    }
    move.length = 0;
    const out = pack(r);
    self.postMessage({ id: m.id, out }, move);
  } catch (e) {
    self.postMessage({ id: m.id, error: `${m.key}: ${String(e?.stack || e).slice(0, 300)}` });
  }
};
