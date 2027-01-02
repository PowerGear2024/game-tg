// Walk from the central square into streets that are not loaded yet, on an emulated phone. Which work held up which frame. See docs/PERF.md.
//   node dev/smooth-run.mjs --url http://127.0.0.1:8541 [--size 393x851] [--dpr 2.75] [--throttle 4] [--profile] [--walk 28] [--shots prefix] [--json out.json]
import { writeFileSync } from 'node:fs';
import { args, launch, sleep, enter, makeAccount, instrument, collect, profiler, blame, hot } from './perf-lib.mjs';

const { opt, has } = args(), url = opt('url', 'http://127.0.0.1:8541'), key = opt('key', 'perf_' + (Date.now() % 1e8)), rate = +opt('throttle', 4), walk = +opt('walk', 28), shots = opt('shots', '');
/** Named parts: every step of the piece-by-piece work, whoever drives it. */
function parts() {
  const app = window.__town.app, N = (window.__steps = {}), t0 = performance.now(), S = (window.__slow = []);
  const note = (k, d) => { const o = (N[k] ||= { n: 0, sum: 0, max: 0, over6: 0 }); o.n++; o.sum += d; if (d > o.max) o.max = d; if (d > 6) o.over6++; if (d > 15 && S.length < 400) S.push([Math.round(performance.now() - t0), k, +d.toFixed(1)]); };
  const wrap = (it, k) => ({ next: (v) => { const t = performance.now(); try { return it.next(v); } finally { note(typeof k === 'function' ? k() : k, performance.now() - t); } }, return: (v) => it.return?.(v) });
  const s = app.stream, nx = s.next.bind(s); s.next = () => { const j = nx(); if (j) j.it = wrap(j.it, `stream ${j.name}`); return j; };
  const J = app.perf.jobs, add = J.add.bind(J); J.add = (g, o = {}) => { const it = typeof g === 'function' ? g() : g; return add(it?.next ? wrap(it, `job ${o.owner || ''} ${(o.name || '').replace(/\d+/g, 'N')}`) : it, o); };
  const c = app.mod.terrain.city || app.mod.terrain.cur?.city || app.mod.terrain.now?.city, C = c || Object.values(app.mod.terrain).find((v) => v?._work);
  if (C) { const st = C._start.bind(C); C._start = (n) => { st(n); C.job.gen = wrap(C.job.gen, 'terrain chunk'); }; const w = C._work.bind(C); C._work = (b) => { const t = performance.now(); try { return w(b); } finally { note('terrain work (between frames)', performance.now() - t); } }; }
  for (const k in app.mod) { const m = app.mod[k]; if (!m?.addChunk || k === 'nature') continue; const f = m.addChunk.bind(m); m.addChunk = (...a) => { const t = performance.now(); try { return f(...a); } finally { note(`${k}.addChunk`, performance.now() - t); } }; }
  const time = (o, f, k) => { if (!o?.[f]) return; const g = o[f].bind(o); o[f] = (...a) => { const t = performance.now(); try { return g(...a); } finally { note(typeof k === 'function' ? k(...a) : k, performance.now() - t); } }; };
  const M = app.mod, lib = M.props?.lib, cover = M.nature?.cover || M.nature?.ground, B = M.buildings;
  if (lib) { const has = lib.map, g = lib.get.bind(lib); let deep = 0; lib.get = (kind, p, l, o) => { const n = lib.ms, t = performance.now(); deep++; try { return g(kind, p, l, o); } finally { if (!--deep && lib.ms !== n) note(`props model ${kind} ${l}`, performance.now() - t); } }; }
  time(M.props, '_lod', 'props _lod'); time(M.props, '_bakeChunk', 'props merge'); time(M.props, '_seasons', 'props _seasons'); time(lib?.atlas, 'upload', 'props atlas upload'); time(cover, '_cell', 'nature cell'); time(cover, '_litterOf', 'nature litter'); time(cover, 'update', 'nature cover update'); time(M.nature?.city, '_bare', 'nature bare');
  time(B?.distant, 'build', 'buildings farhouse'); time(B?.distant, 'update', 'buildings distant.update'); time(B?.blocks, 'update', 'buildings blocks.update'); time(B?.blocks, 'late', 'buildings blocks.late'); time(B, 'updateLod', 'buildings updateLod');
  if (B) { const j = B.job.bind(B); B.job = (h, kind, gen, ...r) => j(h, kind, gen?.next ? wrap(gen, `buildings ${kind}`) : gen, ...r); }
  const ch = M.characters; if (ch) { let raw = ch.job || null; Object.defineProperty(ch, 'job', { get: () => raw, set: (v) => { if (v?.it && !v.seen) { v.seen = 1; v.it = wrap(v.it, `characters body ${v.L}`); } raw = v; } }); }
  const ct = M.creatures; for (const o of [ct, ct?.pets, ct?.ambient]) time(o, 'update', 'creatures ' + (o === ct ? '' : 'part'));
  time(app.perf.gate, 'update', 'shader gate'); for (const k of ['_slow', '_updateSelf', '_updateRemote', '_partIn', '_partOut']) time(app, k, `app ${k}`); time(app.ui, 'setPlace', 'ui setPlace'); time(app.ui?.hud, 'setPlace', 'ui setPlace'); time(app.ui?.lay, 'run', 'ui layout'); time(app.net, '_recv', 'net');
  const Q = window.__hole = { n: 0, stop: 0, at: [] };
  const see = () => { if (Q.on) { const { me } = app, g = s.ground(me.x, me.z); Q.n++; if (!g) { Q.stop++; } const k = `${Math.floor(me.x / 64)}:${Math.floor(me.z / 64)}`; if (C && !C.live.has(k) && C.parts.has(k)) Q.coarse = (Q.coarse || 0) + 1; } requestAnimationFrame(see); }; see();
  window.__near = () => { const me = app.me, B = app.mod.buildings; return s.ready(me.x, me.z, 60) && !s.job && !(C?.job && C._dist(C.job.ix, C.job.iz) < 60); };
  window.__idle = () => window.__near() && !(app.mod.buildings.jobs || []).length && !J.size && !(C?.job);
  window.__left = () => { const b = app.mod.buildings, o = {}; for (const j of b.jobs) o[j.kind] = (o[j.kind] || 0) + 1; const p = app.mod.props; return { buildings: o, shells: b.list.filter((h) => h.shell).length, jobs: J.list.map((j) => `${j.owner} ${j.name} ${j.prio}`).slice(0, 6), props: [p.queue.length, p.jobs.length, p.dirty.size], holds: app.stream.job ? 1 : 0, houses: [...b.list].filter((h) => h.state === 'built' && !h.shell && h.d < b.q.shell).length, missing: b.jobs.filter((j) => j.kind === 'make' && Math.hypot(j.h.b.x - app.me.x, j.h.b.z - app.me.z) < 45).length, terrain: C.live.size, coarse: [...C.parts.values()].filter((q) => q.at && C._dist(...q.at) < C.q.near).length, near: __near() }; };
  const nc = M.nature?.city; if (nc) { let raw = null; Object.defineProperty(nc, 'job', { get: () => raw, set: (v) => { if (v?.it && !v.seen) { v.seen = 1; v.it = wrap(v.it, 'nature dress'); } raw = v; } }); }
  const pf = app.perf, sl = pf.slice?.bind(pf), dn = pf.done?.bind(pf); window.__who = {}; if (dn) { pf.slice = (w, m, u) => { const r = sl(w, m, u), q = (__who[w] ||= [0, 0, 0, 0]); q[0]++; if (r > 0) { q[1]++; q[2] += r; } return r; }; pf.done = (w, ms) => { (__who[w] ||= [0, 0, 0, 0])[3] += ms; return dn(w, ms); }; }
  return Boolean(C);
}
const WP = JSON.parse(opt('route', '0')) || [[8, 2], [13, -48], [22, -56], [22, -74], [27, -81], [66, -83], [99, -77], [121, -93], [131, -105]];
const START = opt('start', '0,12').split(',').map(Number); // --start x,z
const b = await launch({ size: opt('size', '393x851'), mobile: true, dpr: +opt('dpr', 2.75) }), out = { url, rate };
try {
  await makeAccount(url, key); await b.send('Emulation.setCPUThrottlingRate', { rate }); out.load = await enter(b, url, key, '');
  await b.ev(`(()=>{ const T=window.__town; T.setTime(13); T.setWeather("sunny"); const [X,Z]=${JSON.stringify(START)}; T.tp(X, Z, X||Z!==12 ? T.app.mod.terrain.heightAt(X,Z)+.1 : 0); return 1 })()`); 
  // the first day's sheet would lie over the picture at a random moment: wait for it and close it, in every run alike
  await b.until('__town.app.ready && !document.getElementById("boot-splash")', 60000).catch(() => {}); 
  await b.ev('(setInterval(() => { const u = __town.app.uiReal; if (u?.win?.cur) u.win.close(); if (u?.talk) u.closeDialog(); }, 300), 1)'); await sleep(6000); // the veil of the jump is gone
  out.city = await b.ev(`(${parts})()`); await b.ev(`(${instrument})()`);
  const picture = async (n) => { const [x, z] = n === 'start' ? [0, 12] : [121, -93]; await b.ev(`(()=>{ __town.tp(${x}, ${z}, 0); const e=document.createElement('style'); e.id='bare'; e.textContent='body>*:not(#game-canvas){visibility:hidden!important} body>* *{visibility:hidden!important}'; document.head.append(e); return 1 })()`); await sleep(2500); await b.ev(`(()=>{ const A=__town.app; A.rig.snap(A.me.x, A.me.y, A.me.z, {yaw: 0}); return 1 })()`); await sleep(9000); await b.shot(`${shots}-${n}.png`); await b.ev("(document.getElementById('bare').remove(), 1)"); };
  const phase = async (name, ms, js) => {
    await b.ev('(__meter.reset(), window.__steps0 = JSON.stringify(window.__steps), window.__slow.length = 0, window.__who && Object.values(__who).forEach((q) => q.fill(0)), Object.assign(window.__hole, {n:0,stop:0,coarse:0,on:true}), 1)');
    const pr = has('profile') ? await profiler(b) : null, t0 = Date.now(); let near = null;
    const d0 = await b.ev('[__town.app.me.x,__town.app.me.z]'); if (js) await b.ev(js); while (Date.now() - t0 < ms) { await sleep(250); if (near === null && !js && (await b.ev('__near()'))) near = Date.now() - t0; }
    const r = await b.ev(`(${collect})()`), p = pr && (await pr.stop()); delete r.uploads; r.near = near; r.hole = await b.ev('({...__hole})'); r.at = await b.ev('[__town.app.me.x,__town.app.me.z].map(Math.round)');
    r.over100 = r.over50.filter((x) => x[1] > 100).length; r.slow = await b.ev('__slow.sort((a,b)=>b[2]-a[2]).slice(0,14)');
    r.steps = await b.ev(`(()=>{ const a=JSON.parse(window.__steps0), o={}; for (const [k,v] of Object.entries(window.__steps)) { const q=a[k]; if (v.n > (q?.n||0)) o[k]=[v.n-(q?.n||0), Math.round(v.sum-(q?.sum||0)), +v.max.toFixed(1), v.over6-(q?.over6||0)]; } return Object.entries(o).sort((x,y)=>y[1][1]-x[1][1]).slice(0,24) })()`);
    if (p) { r.blame = blame(p.profile, p.off, [...r.over50].sort((x, y) => y[1] - x[1]).slice(0, 14)); r.hot = hot(p.profile, 30); }
    r.over50 = r.over50.length; out[name] = r;
    const { mods, steps, slow, hot: h, blame: bl, ...rest } = r; console.log(`\n== ${name}`, JSON.stringify(rest)); console.log(' mods p50/p95/max', JSON.stringify(mods)); for (const s of steps) console.log('  step', s[0], `n ${s[1][0]} sum ${s[1][1]} max ${s[1][2]} >6ms ${s[1][3]}`); console.log('  worst', JSON.stringify(slow));
    console.log('  asked/got/ms given/ms used', JSON.stringify(await b.ev('Object.entries(__who).map(([k, q]) => `${k} ${q.map(Math.round).join("/")}`)')));
    if (p) { for (const x of bl) console.log('  frame', x.at, x.ms, 'busy', x.busy, x.top.join(' | '), '#', x.leaf.join(' | ')); console.log('  hot', h.busy, JSON.stringify(h.mods)); for (const f of h.fns) console.log('    ', f[1], f[0]); }
  };
  await phase('stand', 10000, '');
  // the stick is held towards the next point of the route, so nothing has to search for a way
  await phase('walk', walk * 1000, `(()=>{ const A=__town.app, P=${JSON.stringify(WP)}, C=A.controls, old=C.readMove.bind(C); let i=0, bd=1e9, t=performance.now(); window.__stop=()=>{ C.readMove=old; };
    C.readMove=(m)=>{ const r=old(m), dx=P[i][0]-A.me.x, dz=P[i][1]-A.me.z, d=Math.hypot(dx,dz), now=performance.now(); if (d<bd-0.3) { bd=d; t=now; } if ((d<3||now-t>2500)&&i+1<P.length) { i++; bd=1e9; t=now; }
      const s=Math.sin(A.rig.moveYaw), c=Math.cos(A.rig.moveYaw); r.x=(dx*c-dz*s)/d; r.y=(dx*s+dz*c)/d; r.mag=1; r.run=true; r.analog=true; window.__wp=i; return r; }; return 1 })()`);
  out.wp = await b.ev('(__stop(), __wp)');
  console.log('left at the end of the walk', JSON.stringify(out.left = await b.ev('__left()')));
  const t1 = Date.now(); let t = null, full = null; while (Date.now() - t1 < 25000 && full === null) { await sleep(200); if (t === null && (await b.ev('__near()'))) t = Date.now() - t1; if (t !== null && (await b.ev('__idle()'))) full = Date.now() - t1; } out.after = { near: t, idle: full }; console.log('\nafter the walk: near city', t, 'ms, all queues empty', full, 'ms');
  console.log('left now', JSON.stringify(await b.ev('__left()')));
  out.stream = await b.ev('__town.app.stream.stats()'); console.log('stream', JSON.stringify(out.stream)); if (shots) { await picture('start'); await picture('end'); }
  console.log('load', out.load, 'errors', JSON.stringify(b.log.slice(0, 5)));
  if (opt('json')) writeFileSync(opt('json'), JSON.stringify(out));
} finally { await b.close(); }
