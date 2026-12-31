// Shared by dev/perf-*.mjs: headless Chrome over CDP, dev login, frame/GPU/memory recorder, CPU profile analysis.
import { spawn } from 'node:child_process';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function args() {
  const a = process.argv.slice(2);
  return { opt: (n, d) => { const i = a.indexOf('--' + n); return i < 0 ? d : a[i + 1]; }, has: (n) => a.includes('--' + n), raw: a };
}

/** Runs in the page before any script: counts frames, GL allocations, shader links, exceptions. Costs < 0.05 ms a frame. */
function recorder() {
  const P = (window.__perf = { t: new Float64Array(40000), n: 0, links: [], uploads: [], buf: 0, tex: 0, bufN: 0, texN: 0, errors: [], long: [] });
  const tick = (t) => { P.t[P.n++ % P.t.length] = performance.now(); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  addEventListener('error', (e) => P.errors.push(String(e.message)));
  addEventListener('unhandledrejection', (e) => P.errors.push('promise: ' + String(e.reason?.message || e.reason)));
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) P.long.push([e.startTime, e.duration]); }).observe({ entryTypes: ['longtask'] }); } catch { /* not supported */ }
  const G = WebGL2RenderingContext.prototype, size = new WeakMap(), bound = {};
  const wrap = (k, f) => { const o = G[k]; G[k] = function (...a) { return f.call(this, o, a); }; };
  const bpp = { 0x8058: 4, 0x8C43: 4, 0x881A: 8, 0x8C3A: 4, 0x8229: 1, 0x822B: 2, 0x8814: 16, 0x822D: 2, 0x822E: 4, 0x81A6: 4, 0x81A5: 2, 0x8CAC: 4, 0x88F0: 4, 0x8051: 3, 0x8C41: 3, 0x822F: 4, 0x8230: 8, 0x8D7C: 4, 0x8D70: 16 };
  const put = (o, v, k) => { const old = size.get(o) || 0; P[k] += v - old; size.set(o, v); };
  wrap('bindTexture', function (o, a) { bound[a[0]] = a[1]; return o.apply(this, a); });
  wrap('texStorage2D', function (o, a) { const t = bound[a[0]]; let v = 0; for (let i = 0; i < a[1]; i++) v += Math.max(1, a[3] >> i) * Math.max(1, a[4] >> i) * (bpp[a[2]] || 4) * (a[0] === 0x8513 ? 6 : 1); if (t) put(t, v, 'tex'); return o.apply(this, a); });
  wrap('texStorage3D', function (o, a) { const t = bound[a[0]]; let v = 0; for (let i = 0; i < a[1]; i++) v += Math.max(1, a[3] >> i) * Math.max(1, a[4] >> i) * a[5] * (bpp[a[2]] || 4); if (t) put(t, v, 'tex'); return o.apply(this, a); });
  wrap('texImage2D', function (o, a) { const t = bound[a[0]]; if (t && a.length === 9 && a[1] === 0) put(t, a[3] * a[4] * (bpp[a[2]] || 4), 'tex'); return o.apply(this, a); });
  for (const k of ['texSubImage2D', 'texSubImage3D', 'bufferSubData', 'generateMipmap', 'readPixels']) wrap(k, function (o, a) { const t = performance.now(), r = o.apply(this, a), d = performance.now() - t; if (d > 2) P.uploads.push([t, k, d]); return r; });
  wrap('renderbufferStorageMultisample', function (o, a) { P.rb = Math.max(P.rb || 0, a[1] * a[3] * a[4] * 4); return o.apply(this, a); });
  wrap('createTexture', function (o, a) { P.texN++; return o.apply(this, a); });
  wrap('deleteTexture', function (o, a) { if (a[0] && size.has(a[0])) { P.tex -= size.get(a[0]); size.delete(a[0]); } if (a[0]) P.texN--; return o.apply(this, a); });
  wrap('createBuffer', function (o, a) { P.bufN++; return o.apply(this, a); });
  wrap('bindBuffer', function (o, a) { bound[a[0]] = a[1]; return o.apply(this, a); });
  wrap('bufferData', function (o, a) { const b = bound[a[0]], v = typeof a[1] === 'number' ? a[1] : a[1]?.byteLength || 0; if (b) put(b, v, 'buf'); return o.apply(this, a); });
  wrap('deleteBuffer', function (o, a) { if (a[0]) { P.bufN--; P.buf -= size.get(a[0]) || 0; size.delete(a[0]); } return o.apply(this, a); });
  wrap('linkProgram', function (o, a) { P.links.push(performance.now()); return o.apply(this, a); });
}

/** Installed after the game is ready: GPU timer around the whole frame, CPU time per module. */
export function instrument() {
  const app = window.__town.app, gl = app.renderer.getContext(), ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const M = (window.__meter = { gpu: [], cpu: [], calls: [], tris: [], mods: {}, tag: null, tags: {}, on: true, ext: Boolean(ext) });
  const wait = [], pool = [];
  const env = () => app.mod.env;
  const timeMod = (k) => { const m = app.mod[k]; if (!m?.update || m.__timed) return; m.__timed = 1; const f = m.update.bind(m); m.update = (dt) => { const t = performance.now(); try { return f(dt); } finally { (M.mods[k] ||= []).push(performance.now() - t); } }; };
  const E = env(), R = E.render.bind(E); E.renderRaw = R;
  E.render = () => {
    for (const k in app.mod) timeMod(k);
    while (wait.length && gl.getQueryParameter(wait[0].q, gl.QUERY_RESULT_AVAILABLE)) { const w = wait.shift(), v = gl.getQueryParameter(w.q, gl.QUERY_RESULT) / 1e6; if (!gl.getParameter(ext.GPU_DISJOINT_EXT) && v < 2000) { M.gpu.push(v); if (w.tag) (M.tags[w.tag] ||= { gpu: [], calls: [], tris: [], cpu: [] }).gpu.push(v); } pool.push(w.q); }
    const q = ext && wait.length < 8 ? pool.pop() || gl.createQuery() : null, t = performance.now(), tag = M.tag;
    if (q) gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
    try { R(); } finally { if (q) { gl.endQuery(ext.TIME_ELAPSED_EXT); wait.push({ q, tag }); } }
    const c = performance.now() - t, i = app.renderer.info.render; (M.mods.render ||= []).push(c); M.calls.push(i.calls); M.tris.push(i.triangles);
    if (tag) { const T = (M.tags[tag] ||= { gpu: [], calls: [], tris: [], cpu: [] }); T.calls.push(i.calls); T.tris.push(i.triangles); T.cpu.push(c); }
  };
  const F = app._frame.bind(app); app._frame = (t) => { const s = performance.now(); F(t); M.cpu.push(performance.now() - s); };
  M.reset = () => { M.gpu.length = M.cpu.length = M.calls.length = M.tris.length = 0; M.mods = {}; M.tags = {}; M.t0 = performance.now(); M.n0 = window.__perf.n; };
  M.reset();
  return M.ext;
}

/** Statistics since the last reset. */
export function collect() {
  const M = window.__meter, P = window.__perf, L = P.t.length, a = [];
  for (let i = Math.max(M.n0 + 1, P.n - L + 1); i < P.n; i++) a.push([P.t[(i - 1) % L], P.t[i % L] - P.t[(i - 1) % L]]);
  const q = (v, k) => { if (!v.length) return 0; const s = [...v].sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor(s.length * k))].toFixed(2); };
  const d = a.map((x) => x[1]), mods = {};
  for (const k in M.mods) mods[k] = [q(M.mods[k], 0.5), q(M.mods[k], 0.95), +Math.max(...M.mods[k]).toFixed(1)];
  return { frames: d.length, p50: q(d, 0.5), p95: q(d, 0.95), max: q(d, 1), over50: a.filter((x) => x[1] > 50), over33: d.filter((x) => x > 33.4).length, cpu50: q(M.cpu, 0.5), cpu95: q(M.cpu, 0.95), cpuMax: q(M.cpu, 1), cpuOver50: M.cpu.filter((x) => x > 50).length, gpu50: q(M.gpu, 0.5), gpu95: q(M.gpu, 0.95), calls: q(M.calls, 0.5), callsMax: q(M.calls, 1), tris: q(M.tris, 0.5), trisMax: q(M.tris, 1), mods,
    heap: Math.round((performance.memory?.usedJSHeapSize || 0) / 1e6), geo: window.__town.app.renderer.info.memory.geometries, texs: window.__town.app.renderer.info.memory.textures, progs: window.__town.app.renderer.info.programs?.length, texMB: Math.round(P.tex / 1e6), bufMB: Math.round(P.buf / 1e6), links: P.links.filter((t) => t > M.t0).length, uploads: P.uploads.filter((u) => u[0] > M.t0), errors: P.errors, dpr: +window.__town.app.quality.dpr.toFixed(2), q: window.__town.app.quality.level };
}

export async function launch({ size = '1280x800', mobile = false, dpr = 1, vsync = true } = {}) {
  const [W, H] = size.split('x').map(Number);
  const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
  const dir = mkdtempSync(join(tmpdir(), 'perf-'));
  const p = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, `--window-size=${W},${H}`, '--no-first-run', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--mute-audio', '--hide-scrollbars', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--enable-precise-memory-info', ...(vsync ? [] : ['--disable-gpu-vsync', '--disable-frame-rate-limit']), 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const port = await new Promise((res, rej) => { let s = ''; p.stderr.on('data', (d) => { s += d; const m = s.match(/127\.0\.0\.1:(\d+)/); if (m) res(m[1]); }); setTimeout(() => rej(new Error('Chrome did not start')), 20000).unref(); });
  let t; for (let i = 0; i < 60 && !t; i++) { t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === 'page'); if (!t) await sleep(100); }
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
  let id = 0; const cb = new Map(), log = [], on = new Map();
  const send = (method, params = {}) => new Promise((r) => { cb.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  ws.onmessage = (e) => { const m = JSON.parse(e.data);
    if (m.id) { cb.get(m.id)?.(m); cb.delete(m.id); return; }
    on.get(m.method)?.(m.params);
    if (m.method === 'Runtime.exceptionThrown') log.push('EXCEPTION ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 500));
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') log.push('ERROR ' + m.params.args.map((x) => x.value ?? x.description).join(' ').slice(0, 500)); };
  await send('Runtime.enable'); await send('Page.enable'); await send('Performance.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: dpr, mobile });
  if (mobile) { await send('Emulation.setTouchEmulationEnabled', { enabled: true }); await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 12; SM-A525F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' }); }
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${recorder})()` });
  const ev = async (js) => { const r = await send('Runtime.evaluate', { expression: `(async()=>{ return (${js}) })()`, awaitPromise: true, returnByValue: true }); const x = r.result?.exceptionDetails; if (x) throw new Error(x.exception?.description || x.text); return r.result?.result?.value; };
  const until = async (js, ms = 40000, step = 150) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = await ev(js); if (v) return v; } catch { /* page not ready */ } await sleep(step); } throw new Error('timeout: ' + js); };
  const close = async () => { try { ws.close(); } catch { /* closed */ } p.kill(); await sleep(400); try { rmSync(dir, { recursive: true, force: true }); } catch { /* locked by antivirus */ } };
  return { send, ev, until, log, on, close, shot: async (f) => { const { writeFileSync } = await import('node:fs'); const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(f, Buffer.from(r.result.data, 'base64')); } };
}

/** Opens the game with a dev key and passes character creation if the account is new. Returns ms from navigation to playable. */
export async function enter(b, url, key, q) {
  const t0 = Date.now(), u = `${url}/?dev=${key}${q ? '&q=' + q : ''}${process.env.TRACE ? '&trace' : ''}`;
  await b.send('Page.navigate', { url: u });
  await b.until('window.__town?.app && (__town.app.ready || __town.app.creating) || (document.readyState==="complete" && window.__town)', 90000).catch(() => {});
  // window.__town appears only after start(): a new account waits inside creation, so talk through the module's app when it is there
  for (let i = 0; i < 400; i++) {
    const s = await b.ev('window.__town ? "in" : document.querySelector("[class*=create],[class*=studio],[id*=create]") ? "create" : ""').catch(() => '');
    if (s === 'in') return Date.now() - t0;
    await sleep(100);
  }
  throw new Error('did not enter: ' + b.log.slice(-5).join(' | '));
}
/** Creates the account by talking to the server directly (REST + WebSocket), so page runs start in the world at once. */
export async function makeAccount(url, key) {
  const auth = await (await fetch(`${url}/api/auth/session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ initData: '', devKey: key }) })).json();
  if (!auth.token) throw new Error('auth: ' + JSON.stringify(auth));
  const ws = new WebSocket(`${url.replace('http', 'ws')}/ws?token=${encodeURIComponent(auth.token)}`);
  return new Promise((res, rej) => {
    const to = setTimeout(() => rej(new Error('account timeout')), 15000);
    ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.type === 'welcome') { clearTimeout(to); ws.close(); res('ok'); }
      else if (m.type === 'create') { if (m.step === 'name' && m.ok !== false) ws.send(JSON.stringify({ type: 'create', cmd: 'name', name: 'Замер' + key.replace(/\D/g, '').slice(-6) })); else if (m.step === 'look') ws.send(JSON.stringify({ type: 'create', cmd: 'finish', look: m.look || {} })); else if (m.ok === false) ws.send(JSON.stringify({ type: 'create', cmd: 'name', name: m.suggest?.[0] || 'Замер' + Date.now() % 1e6 })); } };
    ws.onerror = () => rej(new Error('ws'));
  });
}

/** Names of the functions that were running inside the given frames (page time, ms). */
export function blame(profile, off, frames) {
  const nodes = new Map(); for (const n of profile.nodes) nodes.set(n.id, n);
  for (const n of profile.nodes) for (const c of n.children || []) nodes.get(c).parent = n;
  const where = (n) => { for (let x = n; x; x = x.parent) { const m = x.callFrame.url.match(/\/js\/(.+?\.js)/); if (m) return { fn: x.callFrame.functionName || '(anon)', file: m[1], line: x.callFrame.lineNumber + 1 }; } return null; };
  const ts = []; let t = profile.startTime; for (const d of profile.timeDeltas) { t += d; ts.push(t / 1000 - off); }
  const one = (from, to) => {
    const by = new Map(), leaf = new Map(); let busy = 0;
    for (let i = 0; i < ts.length - 1; i++) { if (ts[i] < from) continue; if (ts[i] > to) break; const n = nodes.get(profile.samples[i]), ms = ts[i + 1] - ts[i], f = n.callFrame.functionName; if (f === '(idle)') continue; busy += ms; const w = where(n); const k = w ? `${w.file} ${w.fn}:${w.line}` : f; by.set(k, (by.get(k) || 0) + ms); leaf.set(f, (leaf.get(f) || 0) + ms); }
    const top = (m, k) => [...m].sort((x, y) => y[1] - x[1]).slice(0, k).map(([n, v]) => `${n} ${v.toFixed(0)}ms`);
    return { busy: Math.round(busy), top: top(by, 4), leaf: top(leaf, 3) };
  };
  return frames.map(([at, d]) => ({ at: Math.round(at), ms: Math.round(d), ...one(at, at + d) }));
}
/** Where the main thread spends its time over the whole profile: by module folder and by function, in ms per second. */
export function hot(profile, k = 14) {
  const nodes = new Map(); for (const n of profile.nodes) nodes.set(n.id, n);
  for (const n of profile.nodes) for (const c of n.children || []) nodes.get(c).parent = n;
  const mod = new Map(), fn = new Map(); let total = 0, busy = 0;
  profile.samples.forEach((id, i) => { const n = nodes.get(id), ms = (profile.timeDeltas[i + 1] || 0) / 1000; total += ms; const f = n.callFrame.functionName; if (f === '(idle)' || f === '(program)') return; busy += ms;
    let m = f === '(garbage collector)' ? 'gc' : 'other', w = f; for (let x = n; x; x = x.parent) { const u = x.callFrame.url.match(/\/js\/(.+?\.js)/); if (u) { m = u[1].split('/').slice(0, 1)[0]; w = `${u[1]} ${x.callFrame.functionName || '(anon)'}:${x.callFrame.lineNumber + 1}${x === n ? '' : ' > ' + f}`; break; } }
    mod.set(m, (mod.get(m) || 0) + ms); fn.set(w, (fn.get(w) || 0) + ms); });
  const top = (q, n) => [...q].sort((a, b) => b[1] - a[1]).slice(0, n).map(([a, v]) => [a, +(v / total * 1000).toFixed(1)]);
  return { busy: Math.round(busy / total * 1000), mods: top(mod, 14), fns: top(fn, k) };
}
export async function profiler(b) {
  await b.send('Profiler.enable'); await b.send('Profiler.setSamplingInterval', { interval: 500 });
  const m = await b.send('Performance.getMetrics'), ts = m.result.metrics.find((x) => x.name === 'Timestamp').value * 1000, now = await b.ev('performance.now()');
  const off = ts - now; // ms; error = one CDP round trip, good enough for 50 ms frames
  await b.send('Profiler.start');
  return { stop: async () => ({ profile: (await b.send('Profiler.stop')).result.profile, off }) };
}
