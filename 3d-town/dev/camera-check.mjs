// Checks of the camera rig (frontend/js/camera.js), looking up above all. node dev/camera-check.mjs <address of a running game server>
import { launch, sleep } from './perf-lib.mjs';
const url = process.argv[2] || 'http://127.0.0.1:8090', b = await launch({}); const guard = setTimeout(() => process.exit(2), 60000); let bad = 0;
await b.send('Page.navigate', { url: `${url}/api/health` }); await sleep(1200);
await b.ev(`(() => { const s = document.createElement('script'); s.type = 'importmap'; s.textContent = JSON.stringify({ imports: { three: 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js', 'three/addons/': 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/' } }); document.head.append(s); })()`);
const out = await b.ev(`(async () => {
  const { CameraRig } = await import('/js/camera.js'), D = Math.PI / 180, R = [], dt = 1 / 60, me = { x: 0, y: 0, z: 0, buildingId: null, level: 0, vx: 0, vz: 0 };
  const rig = (o = {}) => { const r = new CameraRig({ world: { hills: [], ...o.world }, aspect: o.aspect || 1.6 }); r.snap(0, o.y || 0, 0); Object.assign(r, o.set); run(r, 60, { y: o.y || 0 }); return r; };
  const run = (r, n, s = {}) => { let jump = 0, p = r.camera.position.clone(); for (let i = 0; i < n; i++) { r.update(dt, { ...me, ...s }); jump = Math.max(jump, p.distanceTo(r.camera.position)); p.copy(r.camera.position); } return jump; };
  const gaze = (r) => { const e = r.camera.matrixWorld; r.camera.updateMatrixWorld(); return Math.asin(-e.elements[9]) / D; }, head = (r) => { r.camera.updateMatrixWorld(); r.camera.updateProjectionMatrix(); const f = r.focus; return f.clone().setY(f.y + 0.5).project(r.camera); };
  const drag = (r, deg, s) => { r.held = true; let j = 0; const n = Math.ceil(Math.abs(deg)); for (let i = 0; i < n; i++) { r.orbit(0, deg / n * D); j = Math.max(j, run(r, 1, s)); } return j; };
  const t = (name, ok, info) => R.push([name, Boolean(ok), info]);
  { const r = rig(); r.setPitch(27 * D); run(r, 60); const g = gaze(r); drag(r, -13); run(r, 60); const low = gaze(r); drag(r, -8); run(r, 30); const soft = gaze(r); r.held = false; run(r, 90); t('a short pull gives only a little and springs back', soft - low < 1.5 && Math.abs(gaze(r) - low) < 0.1 && r.up === 0, [g, low, soft, gaze(r)]); }
  for (const a of [1.6, 0.46]) { const r = rig({ aspect: a }), j = drag(r, -120); run(r, 90); const g = gaze(r), h = head(r); t('full drag looks 50 degrees up, aspect ' + a, Math.abs(g - 50) < 0.6, g); t('camera above ground, person low in the picture', r.camera.position.y >= 0.3 && h.y < -0.33, [r.camera.position.y, h.y]); t('no jump', j < 0.9, j);
    r.held = false; const k = run(r, 240, { vz: -2, z: 0 }); t('walking on brings the usual view back', r.up === 0 && gaze(r) < 0 && k < 0.4, [gaze(r), k]); }
  { const r = rig(); let worst = 1, m = 0; r.held = true; for (let i = 0; i < 110; i++) { r.orbit(0, -1 * D); run(r, 3); const h = head(r), g = gaze(r); if (g > 20) worst = Math.min(worst, -h.y); m = Math.max(m, Math.abs(0.55 / (r.camera.position.distanceTo(r.focus) * Math.tan(21 * D) * 1.6))); } t('person stays in the lower third and narrow from 20 degrees up', worst > 0.3 && m < 0.5, [worst, m]); }
  { const r = rig(); drag(r, -120); drag(r, 120); run(r, 60); t('dragging back returns to the normal angles', r.up === 0 && gaze(r) < -10, gaze(r)); }
  { const r = rig(); r.setMode('free', r.focus.clone()); run(r, 90); drag(r, -150); run(r, 120); t('free mode 30 degrees up, above ground', Math.abs(gaze(r) - 30) < 0.6 && r.camera.position.y > 1, [gaze(r), r.camera.position.y]); }
  { const hills = [{ id: 'h', x: 0, z: 20, r: 30, h: 8 }], r = rig({ world: { hills } }); r.yaw = r.tYaw = 0; drag(r, -120); run(r, 90); const { terrainHeight } = await import('/js/lib/shared.js'), p = r.camera.position; t('not inside a slope', p.y - terrainHeight({ hills }, p.x, p.z) > 0.25, [p.y, terrainHeight({ hills }, p.x, p.z)]); }
  { const wall = 1.2, r = rig({ set: { walls: (a, b, c, x, y, z) => z < wall } }); r.yaw = r.tYaw = 0; drag(r, -70); run(r, 90); const p = r.camera.position; t('stops before a wall behind the person', p.z < wall && p.y >= 0.3, [p.z, p.y, head(r).y]); }
  { const r = rig({ set: {} }); r.pitch = 0.6; for (let i = 0; i < 90; i++) r.update(dt, { ...me, buildingId: 'x' }); drag(r, -120, { buildingId: 'x' }); run(r, 30, { buildingId: 'x' }); t('indoors the old limit stays', r.up < 0.01 && gaze(r) < -30, [r.up, gaze(r)]); }
  for (const p of [-50, -30, 0, 20]) { const r = rig(); r.setPitch(p * D); run(r, 60); t('setPitch ' + p, p > 0 ? gaze(r) < 0 : Math.abs(gaze(r) + p) < 0.6, gaze(r)); }
  return R; })()`);
for (const [n, ok, info] of out || [['page', false, b.log.slice(-3)]]) { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', n, JSON.stringify(info, (k, v) => (typeof v === 'number' ? +v.toFixed(2) : v))); }
clearTimeout(guard); await b.close(); process.exit(bad ? 1 : 0);
