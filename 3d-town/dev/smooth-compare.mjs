// The ground of a city piece worked out in the second thread and in the main one must be the same to the last bit.  node dev/smooth-compare.mjs --url http://127.0.0.1:8541 [--n 80]
import { args, launch, sleep, enter, makeAccount } from './perf-lib.mjs';
const { opt } = args(), url = opt('url', 'http://127.0.0.1:8541'), key = 'perf_' + (Date.now() % 1e8), b = await launch({ size: '393x851', mobile: true });
const job = async (N) => {
  const notes = (window.__notes ||= []); const info = console.info; console.info = (...a) => { if (notes.length < 6) notes.push(a.join(' ').slice(0, 300)); info(...a); };
  const C = window.__town.app.mod.terrain.city, M = await import('/js/terrain/citychunk.js'), B = await import('/js/perf/bake.js'), W = window.__town.app.world, line = B.thread('terrain/citychunk.js'), ids = [...W.chunks], out = { pieces: 0, bytes: 0, bad: [], notes, water: 0, main: 0, send: 0, trip: 0 };
  for (let i = 0; i < 200 && !line.ready; i++) await new Promise((r) => setTimeout(r, 50)); if (!line.ready) return 'thread does not start';
  const same = (a, b, at, bad) => { if (ArrayBuffer.isView(a)) { if (a.constructor !== b?.constructor || a.length !== b.length) return bad.push(at); out.bytes += a.byteLength; for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return bad.push(`${at}[${i}] ${a[i]} ${b[i]}`); } else if (a && typeof a === 'object') { for (const k of new Set([...Object.keys(a), ...Object.keys(b || {})])) same(a[k], b?.[k], `${at}.${k}`, bad); } else if (!Object.is(a, b)) bad.push(`${at} ${a} ${b}`); };
  for (let n = 0; n < N; n++) {
    const id = ids[Math.floor((n + 0.5) * ids.length / N)], [ix, iz] = id.split(':').map(Number), raw = await (await fetch(`/world/c_${ix}_${iz}.json`)).json(), q = n % 4 === 3 ? 'medium' : 'low';
    const near = { crossings: raw.crossings || [], buildings: (raw.buildings || []).filter((o) => o.w).map((o) => ({ ...o, rotY: o.rotY || 0 })), hills: raw.hills || [], parkings: raw.parkings || [] }, mk = () => { const w = C.city.chunkWorld(ix, iz, near); w.steps = (raw.supports || []).filter((s) => String(s.tag).startsWith('steps_')); return w; };
    const t0 = performance.now(), it = M.chunkData(ix, iz, mk(), 3, q, {}, C.disc, C.city.discs, null); let s = it.next(); while (!s.done) s = it.next(); const t1 = performance.now();
    const p = line.call('chunkJob', [ix, iz, M.slim(mk(), ix, iz), 3, q, C.disc, C.city.discs.map(({ x, z, r, a }) => ({ x, z, r, a }))]), t2 = performance.now(), r = await p; out.main += t1 - t0; out.send += t2 - t1; out.trip += performance.now() - t2;
    if (!r) { out.bad.push(`${id} no answer`); continue; } const bad = []; if (!(s.value.base.ball[3] > 0)) (() => { const P = s.value.base.pos, i = P.findIndex((v) => !(v === v)), h = near.hills[0]; out.bad.push(`${id} NaN at ${i} of ${P.length}: ${P.slice(i - i % 3, i + 3)} relief ${C.city.reliefAt(ix * 64 + 1, iz * 64 + 1)} ${JSON.stringify(h)}`); })(); same(s.value, r, '', bad); if (bad.length) out.bad.push(`${id}: ${bad.slice(0, 3).join(' | ')}`); out.pieces++; if (mk().water.bodies.length) out.water++;
  }
  line.end(); for (const k of ['main', 'send', 'trip']) out[k] = +(out[k] / N).toFixed(2); out.bad.length = Math.min(8, out.bad.length); return out;
};
try { await makeAccount(url, key); await enter(b, url, key, ''); await sleep(2000); console.log(JSON.stringify(await b.ev(`(${job})(${+opt('n', 80)})`), null, 1)); console.log('thread of the game itself', await b.ev('window.__town.app.mod.terrain.city.line?.ready'), 'errors', b.log.slice(0, 5)); } finally { await b.close(); }
