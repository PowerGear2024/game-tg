// Long-run stability: node dev/perf-soak.mjs [--url …] [--houses 20] [--who = which functions keep memory] [--unique = never the same house twice, else the second half repeats the first] [--mobile] [--q low]   (≈ 90 s; one round = enter a house, both floors, leave, walk)
// Every 5th round the connection is cut, every 7th the page goes to the background for 3 s. Prints memory after each few rounds and exceptions.
import { args, launch, enter, makeAccount, sleep } from './perf-lib.mjs';
const { opt, has } = args(), url = opt('url', 'http://127.0.0.1:8322'), N = +opt('houses', 20), key = 'soak_' + (Date.now() % 1e8), mobile = has('mobile');
const b = await launch({ size: mobile ? '390x844' : '1280x800', mobile, dpr: mobile ? 2 : 1 }), rows = [];
const guard = setTimeout(() => { report('TIMEOUT'); b.close().then(() => process.exit(2)); }, +opt('limit', 170) * 1000);
const snap = async (tag) => { await b.send('HeapProfiler.collectGarbage'); await b.send('HeapProfiler.collectGarbage'); const r = await b.ev('(()=>{const A=__town.app,i=A.renderer.info,P=__perf;let ob=0;A.scene.traverse(()=>ob++);return {heap:+(performance.memory.usedJSHeapSize/1e6).toFixed(1),geo:i.memory.geometries,tex:i.memory.textures,prog:i.programs.length,buf:+(P.buf/1e6).toFixed(1),texMB:+(P.tex/1e6).toFixed(1),nodes:document.querySelectorAll("*").length,ob,ents:A.ents.size,furn:A.mod.buildings.list?.reduce((s,h)=>s+(h.furn?.length||0),0),inner:A.mod.buildings.list?.filter(h=>h.inner).length,jobs:A.perf?.jobs.size??-1,conn:A.net.connected}})()'); rows.push([tag, r]); console.log(tag.padEnd(12), JSON.stringify(r)); };
const report = (why) => { const a = rows[1]?.[1], z = rows.at(-1)?.[1]; if (a && z) console.log(`${why}: heap ${a.heap} → ${z.heap} MB, geometries ${a.geo} → ${z.geo}, textures ${a.tex} → ${z.tex}, buffers ${a.buf} → ${z.buf} MB, DOM ${a.nodes} → ${z.nodes}; exceptions ${b.log.length}`); for (const l of [...new Set(b.log)].slice(0, 12)) console.log('  ', l); };
try {
  await makeAccount(url, key); await b.send('HeapProfiler.enable'); await enter(b, url, key, opt('q', mobile ? 'low' : 'medium')); await b.until('__town.app.restLoaded', 60000); await sleep(4000); await snap('start');
  await b.ev('(window.__houses=__town.app.world.buildings.map(b=>({id:b.id,x:b.x,z:b.z,l:b.levels.length})),0)');
  if (has('who')) await b.send('HeapProfiler.startSampling', { samplingInterval: 65536 });
  let last = await b.ev('__town.app.frame'), least = 1e9, seen = new Set();
  for (let i = 0; i < N; i++) {
    await b.ev(`(()=>{const h=__houses[${has('unique') ? i * 7 : (i % Math.max(10, N / 2 | 0)) * 3}%__houses.length];__town.dev('vitals',{hunger:90,thirst:90,energy:90,hygiene:90,warmth:90,health:100});__town.tp(h.x,h.z,0.2);window.__h=h;return h.id})()`); await sleep(2600);
    const at = await b.ev('__town.app.me.building'); if (at) seen.add(at);
    await b.ev('(__h.l>1&&__town.tp(__h.x,__h.z,3.2),0)'); await sleep(1200);
    await b.ev('(__town.tp(0,11.6,0),__town.walkTo(6,-4),0)'); await sleep(900);
    if (i % 5 === 4) { await b.ev('(__town.app.net.ws.close(),0)'); await b.until('__town.app.net.connected', 12000).catch(() => console.log('no reconnect')); }
    if (i % 7 === 6) { const t = (await b.send('Target.createTarget', { url: 'about:blank' })).result.targetId; await sleep(3000); if (!(await b.ev('document.hidden'))) console.log('the page was not hidden'); await b.send('Page.bringToFront'); await b.send('Target.closeTarget', { targetId: t }); await b.until('!document.hidden', 5000); await sleep(500); }
    // A round without new frames measures nothing: the page was hidden or the loop died.
    const f = await b.ev('__town.app.frame'); least = Math.min(least, f - last); if (f - last < 5) throw new Error(`round ${i + 1}: only ${f - last} frames were drawn, hidden=${await b.ev('document.hidden')}`); last = f;
    if (i === 4 || i === Math.floor(N / 2) || i === N - 1) { await sleep(1500); await snap(`after ${i + 1}`); }
  }
  if (has('who')) { // what was allocated during the rounds and is still alive: by the nearest function of ours
    await b.send('HeapProfiler.collectGarbage'); const p = (await b.send('HeapProfiler.stopSampling')).result.profile, by = new Map();
    const walk = (n, own) => { const m = n.callFrame.url.match(/\/js\/(.+?\.js)/), w = m ? `${m[1]} ${n.callFrame.functionName || '(anon)'}:${n.callFrame.lineNumber + 1}` : own; by.set(w, (by.get(w) || 0) + n.selfSize); for (const c of n.children) walk(c, w); };
    walk(p.head, 'other'); console.log('still alive, allocated during the rounds:'); for (const [k, v] of [...by].sort((x, y) => y[1] - x[1]).slice(0, 14)) console.log(`   ${(v / 1e6).toFixed(1).padStart(6)} MB  ${k}`);
  }
  console.log(`different houses really entered: ${seen.size}, least frames in a round: ${least}`); report('result');
} catch (e) { console.log('FAILED', e.message, b.log.slice(-6).join('\n')); report('partial'); } finally { clearTimeout(guard); await b.close(); process.exit(0); }
