/**
 * Painting of large textures on a second thread while the game loads. The painters stay what they are (plain functions or generators in their modules).
 *   want(file, fn, args)  start painting, e.g. want('buildings/textures.js', 'buildTextures', [256, 4])
 *   want(…, args, true)  the painter calculates with three (vectors, colours, geometry), not only makes textures
 *   take(file, fn, args)  the finished result, once, or null → the caller paints it himself
 *   settled(part)         promise: the orders whose file starts with `part` are finished or given up
 *   thread(file)          a thread of its own that stays during the game: t.ready, await t.call(fn, args) → plain data or null (then the caller works it out himself), t.end()
 *   once(file, fn, args)  one order for a thread of its own, which ends afterwards: promise of plain data or null
 * Results are plain data and textures. The painter must not need the page; the same arguments give the same picture.
 */
import * as THREE from 'three';

const jobs = new Map(), wait = new Map(), HERE = import.meta.url.startsWith('blob:') ? '' : new URL('../', import.meta.url).href; /* inside the second thread itself nobody orders */  let worker, n = 0;
const key = (file, fn, args) => `${file}|${fn}|${JSON.stringify(args)}`;
function spawn() {
  const w = new Worker(new URL('./bake.worker.js', import.meta.url)), names = Object.keys(THREE), values = {}, three = JSON.parse(document.querySelector('script[type=importmap]')?.textContent || '{}').imports?.three;
  for (const k of names) if (['number', 'string'].includes(typeof THREE[k])) values[k] = THREE[k];
  w.postMessage({ names, values, three: three && new URL(three, location.href).href }); return w; // whole address: the thread reads it from inside a blob
}
function start() {
  if (worker !== undefined) return worker; worker = null;
  try {
    if (typeof OffscreenCanvas === 'undefined' || (navigator.hardwareConcurrency || 2) < 3) return null;
    worker = spawn();
    worker.onmessage = ({ data: m }) => { const f = wait.get(m.id); wait.delete(m.id); if (m.error) console.info('[bake]', m.error); f?.(m.error ? null : open(m.out)); };
    worker.onerror = (e) => { console.info('[bake] второй поток не работает:', e.message); stop(); };
  } catch (e) { console.info('[bake]', e.message); worker = null; }
  return worker;
}
function stop() { worker?.terminate(); worker = null; for (const f of wait.values()) f(null); wait.clear(); }
/** Recorders become objects of three again. */
function open(o) {
  if (!o || typeof o !== 'object' || ArrayBuffer.isView(o)) return o; if (Array.isArray(o)) return o.map(open);
  if (!o.__c) { for (const k in o) o[k] = open(o[k]); return o; }
  const t = new THREE[o.__c](...o.__a.map(open)); for (const k in o) if (k !== '__c' && k !== '__a') t[k] = open(o[k]); return t;
}
export function want(file, fn, args = [], maths = false) {
  const k = key(file, fn, args); if (jobs.has(k) || !start()) return; const j = { out: null }; jobs.set(k, j);
  j.done = new Promise((ok) => { const id = ++n, t = setTimeout(() => { wait.delete(id); ok(null); }, 15000); wait.set(id, (r) => { clearTimeout(t); ok(r); }); worker.postMessage({ id, url: HERE + file, fn, args, maths }); }).then((r) => { j.out = r; });
}
export function take(file, fn, args = []) { const k = key(file, fn, args), j = jobs.get(k); if (!j) return null; const r = j.out; jobs.delete(k); return r; }
export async function settled(part = '') { await Promise.all([...jobs].filter(([k]) => k.startsWith(part)).map(([, j]) => j.done)); }
/** Nothing more to paint: the thread ends and its memory is free. */
export function rest() { if (wait.size === 0 && worker) { worker.terminate(); worker = undefined; jobs.clear(); } }
/** Only data goes in and out (numbers, lists, typed arrays); the modules are loaded first, until then `ready` is false. */
export function thread(file, limit = 6000) {
  const url = HERE + file, open = new Map(); let w = null, k = 0, bad = 0;
  const T = { ready: false, end() { w?.terminate(); w = null; T.ready = false; for (const f of open.values()) f(null); open.clear(); },
    call(fn, args = []) {
      if (!w) return Promise.resolve(null); const id = ++k;
      return new Promise((ok) => { const t = setTimeout(() => done(null), limit), done = (r) => { clearTimeout(t); if (!open.delete(id)) return; if (r) bad = 0; else if (++bad > 2) T.end(); ok(r); }; open.set(id, done); try { w.postMessage({ id, url, fn, args, maths: true }); } catch (e) { console.info('[bake]', e.message); done(null); } });
    } };
  try {
    if ((navigator.hardwareConcurrency || 2) < 3) return T; w = spawn();
    w.onmessage = ({ data: m }) => { if (m.error) console.info('[bake]', m.error); open.get(m.id)?.(m.error ? null : m.out); }; w.onerror = (e) => { console.info('[bake]', file, e.message); T.end(); };
    limit *= 5; T.call('').then((r) => { T.ready = Boolean(r && w); }); limit /= 5;
  } catch (e) { console.info('[bake]', e.message); w = null; }
  return T;
}
export async function once(file, fn, args = [], limit = 25000) { const T = thread(file, limit); try { return await T.call(fn, args); } finally { T.end(); } }
