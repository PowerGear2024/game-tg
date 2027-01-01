/**
 * Painting of large textures on a second thread while the game loads. The painters stay what they are (plain functions or generators in their modules).
 *   want(file, fn, args)  start painting, e.g. want('buildings/textures.js', 'buildTextures', [256, 4])
 *   take(file, fn, args)  the finished result, once, or null → the caller paints it himself
 *   settled(part)         promise: the orders whose file starts with `part` are finished or given up
 *   thread(file)          a thread of its own that stays during the game: t.ready, await t.call(fn, args) → plain data or null (then the caller works it out himself), t.end()
 *   once(file, fn, args)  one order for a thread of its own, which ends afterwards: promise of plain data or null
 * Results are plain data and textures. The painter must not need the page; the same arguments give the same picture.
 */
import * as THREE from 'three';

const jobs = new Map(), wait = new Map();
let worker, n = 0;
const key = (file, fn, args) => `${file}|${fn}|${JSON.stringify(args)}`;
function spawn() {
  return new Worker(new URL('./bake.worker.js', import.meta.url), { type: 'module' });
}
function start() {
  if (worker !== undefined) return worker;
  worker = null;
  try {
    if (typeof OffscreenCanvas === 'undefined' || (navigator.hardwareConcurrency || 2) < 3) return null;
    worker = spawn();
    worker.onmessage = ({ data: m }) => { const f = wait.get(m.id); wait.delete(m.id); if (m.error) console.info('[bake]', m.error); f?.(m.error ? null : open(m.out)); };
    worker.onerror = (e) => { console.info('[bake] второй поток не работает:', e.message); stop(); };
  } catch (e) { console.info('[bake]', e.message); worker = null; }
  return worker;
}

function stop() {
  worker?.terminate();
  worker = null;
  for (const f of wait.values()) f(null);
  wait.clear();
}

function applyTexProps(t, o) {
  if (o.format !== undefined) t.format = o.format;
  if (o.type !== undefined) t.type = o.type;
  if (o.colorSpace !== undefined) t.colorSpace = o.colorSpace;
  if (o.wrapS !== undefined) t.wrapS = o.wrapS;
  if (o.wrapT !== undefined) t.wrapT = o.wrapT;
  if (o.minFilter !== undefined) t.minFilter = o.minFilter;
  if (o.magFilter !== undefined) t.magFilter = o.magFilter;
  if (o.generateMipmaps !== undefined) t.generateMipmaps = o.generateMipmaps;
  if (o.anisotropy !== undefined) t.anisotropy = o.anisotropy;
  if (o.flipY !== undefined) t.flipY = o.flipY;
  if (o.userData !== undefined) t.userData = open(o.userData);
  t.needsUpdate = true;
  return t;
}

/** Reconstruct DataTexture / DataArrayTexture objects transferred from the worker. */
function open(o) {
  if (!o || typeof o !== 'object' || ArrayBuffer.isView(o)) return o;
  if (Array.isArray(o)) return o.map(open);
  if (o.__tex === 'DataArrayTexture') {
    return applyTexProps(new THREE.DataArrayTexture(o.data, o.w, o.h, o.d), o);
  }
  if (o.__tex === 'DataTexture') {
    return applyTexProps(new THREE.DataTexture(o.data, o.w, o.h), o);
  }
  for (const k in o) o[k] = open(o[k]);
  return o;
}

export function want(file, fn, args = [], _maths = false) {
  const k = key(file, fn, args);
  if (jobs.has(k) || !start()) return;
  const j = { out: null };
  jobs.set(k, j);
  j.done = new Promise((ok) => {
    const id = ++n;
    const t = setTimeout(() => { wait.delete(id); ok(null); }, 15000);
    wait.set(id, (r) => { clearTimeout(t); ok(r); });
    worker.postMessage({ id, key: `${file}:${fn}`, args });
  }).then((r) => { j.out = r; });
}

export function take(file, fn, args = []) {
  const k = key(file, fn, args), j = jobs.get(k);
  if (!j) return null;
  const r = j.out;
  jobs.delete(k);
  return r;
}

export async function settled(part = '') {
  await Promise.all([...jobs].filter(([k]) => k.startsWith(part)).map(([, j]) => j.done));
}

/** Nothing more to paint: the thread ends and its memory is free. */
export function rest() { if (wait.size === 0 && worker) { worker.terminate(); worker = undefined; jobs.clear(); } }
/** Only data goes in and out (numbers, lists, typed arrays); the modules are loaded first, until then `ready` is false. */
export function thread(file, limit = 6000) {
  const pending = new Map(); let w = null, k = 0, bad = 0;
  const T = { ready: false, end() { w?.terminate(); w = null; T.ready = false; for (const f of pending.values()) f(null); pending.clear(); },
    call(fn, args = []) {
      if (!w) return Promise.resolve(null); const id = ++k;
      return new Promise((ok) => { const t = setTimeout(() => done(null), limit), done = (r) => { clearTimeout(t); if (!pending.delete(id)) return; if (r) bad = 0; else if (++bad > 2) T.end(); ok(r); }; pending.set(id, done); try { w.postMessage({ id, key: fn ? `${file}:${fn}` : '', args }); } catch (e) { console.info('[bake]', e.message); done(null); } });
    } };
  try {
    if ((navigator.hardwareConcurrency || 2) < 3) return T; w = spawn();
    w.onmessage = ({ data: m }) => { if (m.error) console.info('[bake]', m.error); pending.get(m.id)?.(m.error ? null : m.out); }; w.onerror = (e) => { console.info('[bake]', file, e.message); T.end(); };
    limit *= 5; T.call('').then((r) => { T.ready = Boolean(r && w); }); limit /= 5;
  } catch (e) { console.info('[bake]', e.message); w = null; }
  return T;
}
export async function once(file, fn, args = [], limit = 25000) { const T = thread(file, limit); try { return await T.call(fn, args); } finally { T.end(); } }
