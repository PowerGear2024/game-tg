// Every shop, cafe and public building of the city: the button at its door says «Войти» and the tap-to-walk path leads from the pavement inside. Started by tests/test_access.py.
import { readFileSync, readdirSync } from 'node:fs'; import { pathToFileURL } from 'node:url';
const ROOT = process.argv[2], at = (p) => pathToFileURL(`${ROOT}/frontend/js/${p}`).href, W = `${ROOT}/shared/world/`, J = (f) => JSON.parse(readFileSync(W + f, 'utf8'));
const { Physics } = await import(at('physics.js')), { Interactions, findPath } = await import(at('interact.js')), { expand } = await import(at('buildings/expand.js'));
const index = J('index.json'), templates = J('templates.json'), arch = {}, files = new Set(readdirSync(W)), raw = new Map(), hour = 12, T = 64, hours = JSON.parse(process.argv[3]); let total = 0, bad = 0; const why = {};
const chunk = (k) => { if (!raw.has(k)) { const f = `c_${k.replace(':', '_')}.json`; raw.set(k, files.has(f) ? J(f) : null); } return raw.get(k); };
for (const f of [...files].filter((f) => /^c_/.test(f))) { const key = f.slice(2, -5).replace('_', ':'), me = chunk(key), todo = []; if (!me) continue;
  for (const b of me.buildings || []) { if (b.access === 'flats') for (const p of b.premises || []) todo.push([b.id, `${b.id}/door_shop~${p.id.split('/')[1]}`]); else if (b.id.startsWith('pub_')) todo.push([b.id, `${b.id}/door_entry`]); } if (!todo.length) continue;
  const [X, Z] = key.split(':').map(Number), ph = new Physics({ ...index, buildings: [], props: [], interact: [], trees: [], bushes: [], beds: [], rocks: [], fences: [], gates: [], hills: [], supports: [], colliders: [] }), parts = [];
  for (let i = X - 1; i <= X + 1; i++) for (let j = Z - 1; j <= Z + 1; j++) { const c = chunk(`${i}:${j}`); if (!c) continue; for (const b of c.buildings || []) if (b.arch && b.arch !== 'block') arch[b.arch] ??= J(`arch/${b.arch}.json`);
    const P = { ...c, id: `${i}:${j}`, relief: index.relief, hills: c.hills || [], buildings: (c.buildings || []).map((b) => expand(b, { templates, arch }, b.premises ? { storey: 0 } : {})) }; ph.addArea(P); parts.push(P); }
  const inter = new Interactions({ world: { buildings: [] }, physics: ph, residents: new Map(), home: () => ({ owners: {} }), keys: () => [], guests: () => [], hour: () => hour, hours: () => hours, doorState: () => ({ open: false, locked: false }), object: () => null, entities: () => new Map(), selfId: () => 'p:1' });
  for (const P of parts) for (const _ of inter.addPart(P.id, P, P.buildings));
  for (const [bid, id] of todo) { total++; const d = inter.doors.get(id), no = (w) => { bad++; (why[w] ||= []).push(id); }; if (!d) { no('no door'); continue; }
    const spot = (l) => { const x = d.x + d.sin * l, z = d.z + d.cos * l, y = ph.ground(x, z, d.y + 0.4); return { x, y, z, rot: Math.atan2(d.x - x, d.z - z), building: ph.locate(x, (y ?? 0) + 0.05, z)[0], room: null, level: 0 }; }, s = spot(1.0);
    if (s.y == null || !ph.canStand(s.x, s.z, s.y, 0.25)) { no('cannot stand in front'); continue; }
    const t = inter.find(s), r = t && inter.describe(t, s); if (t?.id !== id) { no('button offers ' + (t ? t.id.replace(/^[^/]+\//, '').replace(/[~_\d].*/, '') : 'nothing')); continue; } if (r.send !== 'door' || !r.allowed || r.label !== 'Войти') { no('client refuses: ' + r.label); continue; }
    const go = spot(-1.6), out = spot(1.0); let from = null; for (const l of [7, 6, 5, 4, 3]) { const q = spot(l); if (q.y != null && !q.building && ph.canStand(q.x, q.z, q.y, 0.3)) { from = q; break; } }
    if (!from) { no('no pavement'); continue; } const p = findPath(ph, inter, from, { x: go.x, y: d.y, z: go.z }), e = p?.at(-1); if (!e || ph.locate(e[0], e[1] + 0.05, e[2])[0] !== bid) { no('no way in'); continue; }
    // The door stands open and its leaf hangs over the pavement: in, out and past it on foot, step by step as the game walks.
    ph.setDoor(id, 1); const side = (a, l) => { const x = d.x + d.sin * l + d.cos * a, z = d.z + d.cos * l - d.sin * a; return { x, y: ph.ground(x, z, d.y + 0.4), z }; }, free = (q) => q.y != null && !ph.locate(q.x, q.y + 0.05, q.z)[0] && ph.canStand(q.x, q.z, q.y, 0.3), L = side(-2.5, 1), R = side(2.5, 1);
    const walk = (a, g) => { const q = findPath(ph, inter, { ...spot(1), ...a, building: ph.locate(a.x, a.y + 0.05, a.z)[0] }, g); if (!q) return 'no path'; let { x, y, z } = a; for (const n of q) for (let i = 0; ; i++) { const dx = n[0] - x, dz = n[2] - z, l = Math.hypot(dx, dz); if (l < 0.12) break; if (i > 900) return 'stuck'; const m = Math.min(l, 0.08), r = ph.move(x, y, z, dx / l * m, dz / l * m); [x, y, z] = r; } return ''; };
    for (const [n, a, g] of [['in', from, { x: go.x, y: d.y, z: go.z }], ['out', { x: e[0], y: e[1], z: e[2] }, from], ...(free(L) && free(R) ? [['past', L, R], ['back', R, L]] : [])]) { const r = walk(a, g); if (r) { no(`open door, ${n}: ${r}`); break; } }
    ph.setDoor(id, 0);
  } }
console.log(JSON.stringify({ total, bad, why: Object.fromEntries(Object.entries(why).map(([k, v]) => [k, v.length + ': ' + v.slice(0, 12).join(' ')])) }, null, 1));
process.exit(bad ? 1 : 0);
