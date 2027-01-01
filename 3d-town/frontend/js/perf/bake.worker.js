/* Second thread of bake.js: runs a texture painter of the game and hands the finished arrays back. Module files are loaded as they are; only `three` is replaced by recorders, unless the painter calculates with it. */
const blobs = new Map(); let three = null, whole = null;
const ready = new Promise((ok) => { self.addEventListener('message', function first(e) { if (!e.data.names) return; self.removeEventListener('message', first); const { names, values } = e.data; self.__V = values; whole = e.data.three && URL.createObjectURL(new Blob([`export * from '${e.data.three}'; export const mergeGeometries = null, mergeVertices = null;`], { type: 'text/javascript' }));
  three = URL.createObjectURL(new Blob([`const mk = (n) => class { constructor(...a) { this.__c = n; this.__a = a; } };\n` + names.map((n) => `export const ${n} = ${n in values ? `self.__V.${n}` : `mk('${n}')`};`).join('\n') + '\nexport const mergeGeometries = null, mergeVertices = null;'], { type: 'text/javascript' })); ok(); }); });
self.document = { createElement: () => new OffscreenCanvas(1, 1) };
/** A module and everything it imports as blob addresses. */
function load(url, lib) {
  const key = lib + url; if (!blobs.has(key)) blobs.set(key, (async () => {
    const r = await fetch(url); if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); let s = await r.text(); const from = /(^\s*(?:import\s*|(?:import|export)\b[^'"\n;]*?\bfrom\s*))(['"])([^'"]+)\2/gm;
    const want = [...new Set([...s.matchAll(from)].map((m) => m[3]))], map = new Map(await Promise.all(want.map(async (w) => [w, w.startsWith('.') ? await load(new URL(w, url).href, lib) : lib])));
    return URL.createObjectURL(new Blob([s.replace(from, (_, a, q, w) => a + q + map.get(w) + q)], { type: 'text/javascript' }));
  })());
  return blobs.get(key);
}
const move = [];
const pack = (o) => {
  if (!o || typeof o !== 'object') return typeof o === 'function' ? undefined : o;
  if (ArrayBuffer.isView(o)) { if (!move.includes(o.buffer)) move.push(o.buffer); return o; }
  if (Array.isArray(o)) return o.map(pack);
  if (typeof OffscreenCanvas !== 'undefined' && o instanceof OffscreenCanvas) return undefined;
  const q = {}; for (const k of Object.keys(o)) q[k] = pack(o[k]); return q;
};
self.onmessage = async ({ data: m }) => {
  if (!m.id) return; await ready;
  try {
    const M = await import(await load(m.url, m.maths ? whole : three)); if (!m.fn) { self.postMessage({ id: m.id, out: true }); return; } const f = M[m.fn]; let r = f(...m.args); if (r && typeof r.next === 'function') { let s = r.next(); while (!s.done) s = r.next(); r = s.value; }
    move.length = 0; const out = pack(r); self.postMessage({ id: m.id, out }, move);
  } catch (e) { self.postMessage({ id: m.id, error: m.fn + ': ' + String(e?.stack || e).slice(0, 300) }); }
};
