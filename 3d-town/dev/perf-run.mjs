// Scripted tour of the running game with measurements. See docs/PERF.md.
//   node dev/perf-run.mjs [--url http://127.0.0.1:8322] [--parts plaza,bridge,street,house,floor2,school,rain,night,snow] [--q low|medium|high|auto]
//     [--throttle 4] [--mobile] [--size 1280x800] [--dpr 1] [--profile] [--toggles] [--json out.json] [--shots dir] [--key name] [--novsync]
//   --toggles: GPU ms, draw calls, triangles per module (A/B inside one run, short turns); --profile: names of functions behind every frame > 50 ms.
import { writeFileSync } from 'node:fs';
import { args, launch, sleep, enter, makeAccount, instrument, collect, profiler, blame, hot } from './perf-lib.mjs';

const { opt, has } = args();
const url = opt('url', 'http://127.0.0.1:8322'), key = opt('key', 'perf_' + (Date.now() % 1e8)), q = opt('q', 'medium');
const parts = opt('parts', 'plaza,street,house').split(','), mobile = has('mobile');
const wait = (ms) => ({ wait: ms });
// Every part: prepare (not measured) → measured script. `T` = window.__town, `A` = app.
const setup = { tp: (id) => `T.tp(${JSON.stringify(id)})`, at: (x, z, y = 0) => `T.tp(${x}, ${z}, ${y})` };
const SPIN = 'A.rig.tYaw += 0.9';
const PARTS = {
  plaza: { at: [0, 11.6], prep: ['T.setTime(13)', 'T.setWeather("sunny")', setup.at(0, 11.6)], run: ['T.setCam({pitch:0.35,dist:9})', SPIN, SPIN, 'T.walkTo(8,-4)', SPIN, SPIN, 'T.walkTo(-8,10)', SPIN, SPIN], step: 900 },
  bridge: { at: 'bridge', prep: ['(()=>{ const b=A.world.bridges[0]; T.tp(b.x,b.z,(b.rise||0.6)+0.3) })()'], run: [SPIN, '(()=>{ const b=A.world.bridges[0]; T.walkTo(b.x+Math.sin(b.rotY||0)*14,b.z+Math.cos(b.rotY||0)*14) })()', SPIN, SPIN, '(()=>{ const b=A.world.bridges[0]; T.walkTo(b.x-Math.sin(b.rotY||0)*14,b.z-Math.cos(b.rotY||0)*14) })()', SPIN, SPIN, SPIN], step: 900 },
  street: { prep: [setup.tp('house_02')], run: ['A.walkTo({x:-12,y:0,z:-12},true,null)', SPIN, SPIN, SPIN, 'A.walkTo({x:23,y:0,z:-14},true,null)', SPIN, SPIN, SPIN, 'A.walkTo({x:50,y:0,z:-8},true,null)', SPIN], step: 1100 },
  house: { prep: ['T.tp(A.home.buildingId)'], run: ['(()=>{ const b=A.world.buildings.find(b=>b.id===A.home.buildingId); A.walkTo({x:b.x,y:0.2,z:b.z},false,null) })()', 'null', 'null', 'null', SPIN, SPIN, SPIN, SPIN], step: 900 },
  floor2: { prep: [], run: ['T.use(A.home.bed||A.home.buildingId+"/bed_main")', 'null', 'null', 'null', 'null', 'null', SPIN, SPIN, 'A.stand()', SPIN], step: 900 },
  school: { prep: [setup.tp('pub_school')], run: ['(()=>{ const b=A.world.buildings.find(b=>b.id==="pub_school"); A.walkTo({x:b.x,y:0.2,z:b.z},false,null) })()', 'null', 'null', 'null', SPIN, SPIN, SPIN, SPIN], step: 900 },
  still: { at: [0, 11.6], prep: ['T.setTime(13)', setup.at(0, 11.6), 'T.setCam({pitch:0.35,dist:9})'], run: ['null', 'null', 'null'], step: 1200 },
  evening: { at: [0, 11.6], prep: ['T.setTime(20)', setup.at(0, 11.6), 'T.setCam({pitch:0.35,dist:9})'], run: ['null', 'null', 'null'], step: 1200 },
  bridgeview: { at: 'bridge', prep: ['T.setTime(16)', '(()=>{ const b=A.world.bridges[0]; T.tp(b.x,b.z,(b.rise||0.6)+0.3) })()', 'T.setCam({pitch:0.3,dist:9})'], run: ['null', 'null', 'null'], step: 1200 },
  rain: { at: [0, 11.6], prep: [setup.at(0, 11.6), 'T.setTime(15)', 'T.setWeather("rain")', 'null'], run: [SPIN, 'T.walkTo(8,-4)', SPIN, SPIN, 'T.walkTo(-8,10)', SPIN, SPIN, SPIN], step: 900 },
  night: { prep: ['T.setTime(22)', 'T.setWeather("sunny")', 'null'], run: [SPIN, 'T.walkTo(8,-4)', SPIN, SPIN, 'T.walkTo(-8,10)', SPIN, SPIN, SPIN], step: 900 },
  snow: { at: [0, 11.6], prep: [setup.at(0, 11.6), 'T.setTime(18)', 'T.setSeason("winter")', 'T.setWeather("snow")', 'null'], run: [SPIN, 'T.walkTo(8,-4)', SPIN, SPIN, 'T.walkTo(-8,10)', SPIN, SPIN, SPIN], step: 900 },
};
const js = (s) => `((T,A)=>{ ${s.startsWith('(') || s.startsWith('T.') || s.startsWith('A.') || s === 'null' ? 'return ' + s : s} })(window.__town, window.__town.app)`;

const b = await launch({ size: opt('size', mobile ? '390x844' : '1280x800'), mobile, dpr: +opt('dpr', mobile ? 2 : 1), vsync: !has('novsync') });
const out = { q, mobile, throttle: +opt('throttle', 1), parts: {} };
const guard = setTimeout(() => { console.log('TIMEOUT'); b.close().then(() => process.exit(2)); }, +opt('limit', 110) * 1000);
try {
  await makeAccount(url, key);
  if (+opt('throttle', 1) > 1 && !has('fastload')) await b.send('Emulation.setCPUThrottlingRate', { rate: +opt('throttle') });
  const prof0 = has('profile') ? await profiler(b) : null;
  out.ready = await enter(b, url, key, q === 'auto' ? '' : q);
  if (+opt('throttle', 1) > 1) await b.send('Emulation.setCPUThrottlingRate', { rate: +opt('throttle') });
  await b.until('__town.app.restLoaded', 60000).catch(() => console.log('restLoaded: no'));
  out.rest = await b.ev('performance.now()|0');
  if (prof0) { const { profile, off } = await prof0.stop(); const long = await b.ev('__perf.long'); out.loadLong = long.reduce((s, x) => s + x[1], 0) | 0; out.load = blame(profile, off, long.filter((x) => x[1] > 120).sort((x, y) => y[1] - x[1]).slice(0, 14)); }
  out.gpu = await b.ev('(()=>{const g=__town.app.renderer.getContext(),x=g.getExtension("WEBGL_debug_renderer_info");return g.getParameter(x.UNMASKED_RENDERER_WEBGL)})()');
  out.timer = await b.ev(`(${instrument})()`);
  console.log(`GPU ${out.gpu} | playable ${out.ready} ms | all modules ${out.rest} ms | long tasks ${out.loadLong ?? '-'} ms`);
  for (const l of out.load || []) console.log(`   load ${l.at} ms: ${l.ms} ms  ${l.top.join(' · ')}`);
  await sleep(1500);
  for (const name of parts) {
    const p = PARTS[name]; if (!p) { console.log('no part', name); continue; }
    for (const s of p.prep) { await b.ev(js(s)); await sleep(500); }
    // While the server catches up with a new hour it may drop a teleport: ask again until the player is there.
    if (p.at) for (let i = 0; i < 6; i++) { const far = await b.ev(`(()=>{const m=__town.app.me,B=__town.app.world.bridges[0],q=${JSON.stringify(p.at)};const [x,z]=q==='bridge'?[B.x,B.z]:q;return Math.hypot(m.x-x,m.z-z)})()`); if (far < 3) break; await b.ev(js(p.prep.find((s) => /T\.tp/.test(s)))); await sleep(1500); }
    await sleep(+opt('settle', 1500));
    const at = await b.ev('(()=>{const m=__town.app.me;return `${m.x.toFixed(0)},${m.y.toFixed(1)},${m.z.toFixed(0)} ${m.building||"outdoors"} (${__town.app._pname}), seat ${!!m.seat}, dead ${__town.app.dead}`})()'); console.log(`-- ${name}: player at ${at}`); // a refused teleport would measure some other place
    const away = p.at ? await b.ev(`(()=>{const m=__town.app.me,B=__town.app.world.bridges[0],q=${JSON.stringify(p.at)};const [x,z]=q==='bridge'?[B.x,B.z]:q;return Math.hypot(m.x-x,m.z-z)})()`) : 0;
    if (away > 3 && name !== 'plaza') { console.log(`   SKIPPED ${name}: the player is ${away.toFixed(0)} m from the place to be measured`); continue; }
    await b.ev(`(${collect.toString().replace('function collect', 'window.__collect = function')}, __meter.reset())`);
    const pr = has('profile') ? await profiler(b) : null;
    for (const s of p.run) { await b.ev(js(s)); await sleep(p.step); }
    const r = await b.ev('__collect()'); let bl = [];
    if (pr) { const { profile, off } = await pr.stop(); bl = blame(profile, off, r.over50.sort((x, y) => y[1] - x[1]).slice(0, 8)); r.hot = hot(profile); }
    r.blame = bl; r.hitches = r.over50.length; delete r.over50; out.parts[name] = r;
    if (opt('shots')) await b.shot(`${opt('shots')}/${name}.png`);
    console.log(`${name.padEnd(7)} frame p50 ${r.p50} p95 ${r.p95} max ${r.max} | >50ms ${r.hitches}, own js ${r.cpuOver50} | cpu ${r.cpu50}/${r.cpu95}/${r.cpuMax} | gpu ${r.gpu50}/${r.gpu95} | calls ${r.calls}/${r.callsMax} | tris ${(r.tris / 1000) | 0}k/${(r.trisMax / 1000) | 0}k | heap ${r.heap} tex ${r.texMB}(${r.texs}) buf ${r.bufMB}(${r.geo}) MB | new shaders ${r.links} | ${r.q} ${r.dpr}`);
    console.log('        cpu by module [p50,p95,max]: ' + Object.entries(r.mods).sort((x, y) => y[1][1] - x[1][1]).map(([k, v]) => `${k} ${v.join('/')}`).join('  '));
    if (r.hot) { console.log(`   js busy ${r.hot.busy} ms/s: ` + r.hot.mods.map((x) => x.join(' ')).join(' · ')); for (const x of r.hot.fns) console.log(`      ${String(x[1]).padStart(6)} ms/s  ${x[0]}`); }
    if (!has('nohitch')) for (const h of bl) console.log(`   hitch ${h.ms} ms (js ${h.busy}): ${h.top.join(' · ')}  <${h.leaf.join(', ')}>`);
    if (r.uploads.length) console.log('   slow GL: ' + r.uploads.slice(0, 6).map((u) => `${u[1]} ${u[2].toFixed(0)}ms`).join(', '));
    if (has('toggles')) { out.parts[name].toggles = await toggles(); }
  }
  if (b.log.length) console.log([...new Set(b.log)].slice(0, 12).join('\n'));
  out.log = b.log;
} catch (e) { console.log('FAILED', e.message, b.log.slice(-6).join('\n')); } finally { clearTimeout(guard); if (opt('json')) writeFileSync(opt('json'), JSON.stringify(out, null, 1)); await b.close(); process.exit(0); }

/** Module cost: the same still view drawn twice in one frame, with and without the module, each draw with its own GPU timer. */
async function toggles() {
  const res = await b.ev(`(async()=>{
    const A=__town.app, M=__meter, E=A.mod.env, out={}, R=A.renderer, gl=R.getContext(), X=gl.getExtension('EXT_disjoint_timer_query_webgl2');
    const g=(k)=>A.mod[k]?.group, sw={};
    for (const k of ['terrain','nature','props','buildings','characters','creatures','holiday']) if (g(k)) sw[k]=(on)=>{g(k).visible=on};
    const cover=A.mod.nature?.cover?.group||A.mod.nature?.cover?.mesh; if (cover) sw['  nature.cover']=(on)=>{cover.visible=on};
    for (const c of g('terrain')?.children||[]) if (c.isMesh||c.children.length) sw['  terrain.'+(c.name||c.type)]=(on)=>{c.visible=on};
    const furn=[]; for (const h of A.mod.buildings?.list||[]) for (const f of h.furn||[]) furn.push(f); if (furn.length) sw['  furniture']=(on)=>{for(const f of furn)f.visible=on};
    const Q=E.q; sw['shadow pass']=(on)=>{E.frame=on?0:1}; sw['post off, tone in materials']=(on)=>{E.q=on?Q:{...Q,post:false}}; const tr=[]; A.scene.traverseVisible(o=>{if(o.material&&!Array.isArray(o.material)&&o.material.transparent&&!o.isLight)tr.push(o)}); sw['all transparent']=(on)=>{for(const o of tr)o.visible=on}; sw['env sky+fx']=(on)=>{E.group.traverse(o=>{if(o.isMesh||o.isPoints){if(on)o.visible=o.__v??o.visible;else{o.__v=o.visible;o.visible=false}}})};
    const pend=[]; const draw=(rec)=>{const q=gl.createQuery(); gl.beginQuery(X.TIME_ELAPSED_EXT,q); const t=performance.now(); E.renderRaw(); const c=performance.now()-t; gl.endQuery(X.TIME_ELAPSED_EXT); const i=R.info.render; if(rec){rec.cpu.push(c);rec.calls=i.calls;rec.tris=i.triangles;pend.push([q,rec])}else gl.deleteQuery(q)};
    const poll=()=>{while(pend.length&&gl.getQueryParameter(pend[0][0],gl.QUERY_RESULT_AVAILABLE)){const [q,r]=pend.shift();r.gpu.push(gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6);gl.deleteQuery(q)}};
    const raf=()=>new Promise(r=>requestAnimationFrame(r)), med=(v)=>{const s=[...v].sort((a,b)=>a-b);return s[0]||0}; // the fastest draw: other programs on this GPU can only make a sample slower
    const hold=A.quality.update; A.quality.update=()=>{}; A.quality.dpr=1; A.resize(); for(let i=0;i<20;i++) await new Promise(r=>requestAnimationFrame(r));
    R.setAnimationLoop(null); const nr=()=>({gpu:[],cpu:[],calls:0,tris:0});
    const pair=async(name,set,n=14)=>{const a=nr(),z=nr(); for(let r=0;r<n;r++){for(const on of r&1?[true,false]:[false,true]){E.frame=0;set(on);draw(r<2?null:on?a:z)} set(true); await raf(); poll()} for(let i=0;i<60&&pend.length;i++){await raf();poll()}
      out[name]={gpu:+(med(a.gpu)-med(z.gpu)).toFixed(2),cpu:+(med(a.cpu)-med(z.cpu)).toFixed(2),calls:a.calls-z.calls,tris:a.tris-z.tris,total:+med(a.gpu).toFixed(2)}};
    let floor=1e9; const t9=performance.now(); for (const k in sw) for (let i=0;i<5;i++) { await pair(k,sw[k],i?10:14); const t=out[k].total; if (k!=='x'&&t<floor) floor=t; if (t<floor*1.12||performance.now()-t9>150000) break; await new Promise(r=>setTimeout(r,400)); }
    if (Q.post) { const F=E.post.finish, r=nr(); E.post.finish=function(c){const q=gl.createQuery();gl.beginQuery(X.TIME_ELAPSED_EXT,q);F.call(this,c);gl.endQuery(X.TIME_ELAPSED_EXT);pend.push([q,r])}; for(let i=0;i<24;i++){E.renderRaw();await raf();poll()} for(let i=0;i<60&&pend.length;i++){await raf();poll()} E.post.finish=F; out['post passes, timed alone']={gpu:+med(r.gpu).toFixed(2),note:'bloom + final pass'}; }
    const dpr=A.quality.dpr; for (const s of [1,0.5]) { A.quality.dpr=dpr*s; A.resize(); await pair('scale '+s,()=>{},7); } A.quality.dpr=dpr; A.resize();
    out['pixel-bound part']={gpu:+((out['scale 1'].total-out['scale 0.5'].total)/0.75).toFixed(2),note:'of '+out['scale 1'].total}; delete out['scale 1']; delete out['scale 0.5'];
    A.quality.update=hold; R.setAnimationLoop((t)=>A._frame(t)); return out })()`);
  const base = Math.min(...Object.values(res).map((v) => v.total || 1e9)); // the full frame is the same in every row; where it differs the row was disturbed
  for (const [k, v] of Object.entries(res).sort((x, y) => y[1].gpu - x[1].gpu)) console.log(`     ${k.padEnd(16)} gpu ${String(v.gpu).padStart(6)} ms  cpu ${v.cpu ?? ''}  calls ${v.calls ?? ''}  tris ${v.tris ?? ''}  ${v.note || 'of ' + v.total}${v.total > base * 1.12 ? '  DISTURBED' : ''}`);
  return res;
}
