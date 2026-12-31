// First load on a slow line: node dev/perf-load.mjs [--url http://127.0.0.1:8322] [--net 4g|3g|off] [--throttle 4] [--mobile] [--repeat] [--list] [--profile]
// Prints transfer by group, the import waterfall and time to: first picture (splash), playable, everything loaded. --repeat measures the second visit (warm cache).
import { args, launch, enter, makeAccount, sleep, profiler, blame, hot } from './perf-lib.mjs';
const { opt, has } = args(), url = opt('url', 'http://127.0.0.1:8322'), mobile = has('mobile'), key = 'load_' + (Date.now() % 1e8);
const NET = { '4g': { latency: 60, downloadThroughput: 9e6 / 8, uploadThroughput: 4e6 / 8 }, '3g': { latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 0.75e6 / 8 } }[opt('net', '4g')];
const b = await launch({ size: mobile ? '390x844' : '1280x800', mobile, dpr: mobile ? 2 : 1 }), req = new Map();
const guard = setTimeout(() => { console.log('TIMEOUT'); b.close().then(() => process.exit(2)); }, 100000);
try {
  await makeAccount(url, key); await b.send('Network.enable');
  if (NET) await b.send('Network.emulateNetworkConditions', { offline: false, ...NET });
  if (+opt('throttle', 1) > 1) await b.send('Emulation.setCPUThrottlingRate', { rate: +opt('throttle') });
  b.on.set('Network.requestWillBeSent', (p) => req.set(p.requestId, { url: p.request.url, t: p.timestamp, size: 0 }));
  b.on.set('Network.loadingFinished', (p) => { const r = req.get(p.requestId); if (r) { r.end = p.timestamp; r.size = p.encodedDataLength; } });
  for (let round = 0; round <= (has('repeat') ? 1 : 0); round++) {
    req.clear(); const pr = has('profile') ? await profiler(b) : null;
    const ready = await enter(b, url, key, opt('q', mobile ? '' : 'medium')); await b.until('__town.app.restLoaded', 60000);
    const all = await b.ev('performance.now()|0'), R = [...req.values()].filter((r) => r.end), t0 = Math.min(...R.map((r) => r.t)), g = {};
    for (const r of R) { const k = /world\.json/.test(r.url) ? 'world.json' : /shared/.test(r.url) ? 'other data' : /three/.test(r.url) ? 'three.js' : /\/js\//.test(r.url) ? 'js: ' + (r.url.match(/\/js\/([^/]+)\//)?.[1] || 'core') : 'page'; (g[k] ||= [0, 0]); g[k][0]++; g[k][1] += r.size; }
    const js = R.filter((r) => /\.js/.test(r.url));
    console.log(`${round ? 'second visit' : 'first visit'}: playable ${ready} ms, all ${all} ms | ${R.length} requests, ${(R.reduce((s, r) => s + r.size, 0) / 1024) | 0} KB | last script ${((Math.max(...js.map((r) => r.end)) - t0) * 1000) | 0} ms, world.json ${((R.find((r) => /world\.json/.test(r.url))?.end - t0) * 1000) | 0} ms | first paint ${await b.ev('(performance.getEntriesByName("first-contentful-paint")[0]?.startTime||0)|0')} ms | marks ${JSON.stringify(await b.ev('__town.app.marks||{}'))}`);
    console.log('  ' + Object.entries(g).sort((x, y) => y[1][1] - x[1][1]).map(([k, v]) => `${k} ${v[0]}/${(v[1] / 1024) | 0}KB`).join(' · '));
    if (pr) { const { profile } = await pr.stop(), h = hot(profile, 25); console.log('  js by module, ms per s: ' + h.mods.map((x) => x.join(' ')).join(' · ')); const span = profile.timeDeltas.reduce((s, x) => s + x, 0) / 1e6; for (const x of h.fns) console.log(`    ${String(Math.round(x[1] * span)).padStart(6)} ms  ${x[0]}`); }
    if (has('list')) for (const r of R.sort((x, y) => x.t - y.t)) console.log(`   ${String(((r.t - t0) * 1000) | 0).padStart(6)} → ${String(((r.end - t0) * 1000) | 0).padStart(6)}  ${String((r.size / 1024) | 0).padStart(4)}KB ${r.url.replace(url, '')}`);
  }
} catch (e) { console.log('FAILED', e.message, b.log.slice(-4).join('\n')); } finally { clearTimeout(guard); await b.close(); process.exit(0); }
