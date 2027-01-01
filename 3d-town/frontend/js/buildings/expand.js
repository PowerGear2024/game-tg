/**
 * Compact building (docs/CITY.md §3) → ordinary record of docs/BUILDINGS.md. Pure data, no three.js. Same result as tools/worldgen/city/sections.py (tests/test_expand.py).
 *
 *   expand(rec, {templates, arch}, opts) → record; all heights absolute (rec.y included). A record without `arch` is returned as it is.
 *     arch 'house_07' | 'pub_x'  complete copy: prefix `<arch>/` → `<id>/`, heights + y, own fields win. parts.arch = Map or object id → full record
 *     arch 'block', no opts      outer shell: every level with y, h, outline; rooms, outer walls, colliders, ground slab and street doors of storey 0
 *     {storey: n}                shell + everything of storey n, and the staircases of n-1 and n+1 (flights, slab strips, walls), so that a walker always has ground
 *     {storey: n, entrance: e}   the same, but only section e (0…) of that storey: 4-10 times less work
 *     {full: 99}                 what sections.py gives: all storeys below `full` with interiors (5-10 thousand objects, only for tests and tools)
 *   `record.compact` (not enumerable) is the compact record, `record.parts` the parts, `record.storey` the storey asked for (or -1).
 *   units(rec) → [[number, entrance, floor, part]], flatsOf(rec) → ids, doorX(side) → local x of a street door, unitAt(rec, x, z) → entrance index at a world position
 */
const D2 = 5.5, STO = 3.0;
/** Python round(v, 3): exact ties go to the even digit. */
export const R = (v) => { const t = v * 1000, r = Math.round(t); if (Math.abs(t - r) < 0.4999) return r / 1000; const s = v * 16; if (Number.isInteger(s) && s % 2) { const f = Math.floor(t); return (f % 2 ? f + 1 : f) / 1000; } return +v.toFixed(3); };

export const TYPES = { A: { w: 12, xs: -4.44, flats: ['FA'] }, B: { w: 18, xs: 0, flats: ['FBL', 'FBR'] }, C: { w: 12, xs: 0, flats: ['FCL', 'FCR'] } };
const SIDE = { A: [1, -2.99, 8.88, 2.9], BL: [-1, -1.45, 7.44, 1.45], BR: [1, 1.45, 7.44, 1.45], CL: [-1, -1.45, 4.44, 1.45], CR: [1, 1.45, 4.44, 1.45] };
export const doorX = (k) => SIDE[k][1] + SIDE[k][0] * SIDE[k][2] / 2;
const LISTS = ['doors', 'furniture', 'lights', 'supports', 'colliders', 'interact', 'stairs'], EMPTY = [];

export function units(b) {
  const fl = TYPES[b.type].flats, shop = b.shops || {}, out = []; let n = 0;
  for (let e = 0; e < b.entrances; e++) for (let f = 0; f < b.floors; f++) for (const t of fl) { n++; out.push([n, e, f, shop[n] ? `U${t.slice(1)}_${shop[n]}` : t]); }
  return out;
}
export const flatsOf = (b) => units(b).filter((u) => u[3][0] === 'F').map((u) => `${b.id}/${u[0]}`);
export function unitAt(b, x, z) { const dx = x - b.x, dz = z - b.z, lx = dx * Math.cos(b.rotY || 0) - dz * Math.sin(b.rotY || 0); return Math.max(0, Math.min(b.entrances - 1, Math.floor((lx + b.w / 2) / TYPES[b.type].w))); }

/** Adds one part to the level and the lists: global ids, section offset, storey height. */
export function place(o, bid, tag, coreTag, dx, y, lvl, lv, out) {
  const pre = tag[0] === 'F' ? `${bid}/${tag.slice(1)}/` : `${bid}/`, post = tag[0] === 'F' ? '' : '~' + tag.replace(/^U+/, '');
  const P = (i) => { const k = i.indexOf('#'); return k < 0 ? pre + i + post : pre + i.slice(0, k) + post + i.slice(k); };
  for (const r of o.rooms) lv.rooms.push({ ...r, id: P(r.id), rects: r.rects.map(([a, b, c, d]) => [R(a + dx), b, R(c + dx), d]) });
  for (const w of o.walls) {
    const q = { ...w, id: P(w.id), ax: R(w.ax + dx), bx: R(w.bx + dx), room: P(w.room) }; if ('room2' in w) q.room2 = w.room2 === 'stair' ? `${bid}/stair~${coreTag}` : P(w.room2);
    q.openings = w.openings.map((p) => { const u = { ...p, id: P(p.id) }; if ('door' in p) u.door = P(p.door); return u; }); lv.walls.push(q);
  }
  for (const h of o.holes) lv.holes.push([R(h[0] + dx), h[1], R(h[2] + dx), h[3]]);
  for (const k of ['doors', 'furniture', 'lights', 'interact', 'supports', 'colliders']) for (const s of o[k]) {
    const e = { ...s }; e.id = P(s.id); e.x = R(s.x + dx); e.level = lvl; if ('y0' in e) e.y0 = R(e.y0 + y); if ('y1' in e) e.y1 = R(e.y1 + y); if ('y' in e) e.y = R(e.y + y);
    if (lvl === 0 && (e.tag || '').startsWith('wall')) e.y0 = R(e.y0 - 0.4);
    if ('room' in e) e.room = P(e.room); if ('ref' in e) e.ref = P(e.ref);
    if (e.slots) e.slots = e.slots.map((t) => { const u = { ...t, x: R(t.x + dx), y: R(t.y + y) }; if ('ax' in u) u.ax = R(u.ax + dx); return u; });
    if (k === 'interact') { e.b = bid; if (e.tags) e.tags = e.tags.slice(); } out[k].push(e);
  }
  for (const s of o.stairs) out.stairs.push({ ...s, id: P(s.id), from: lvl, to: lvl + 1, parts: s.parts.map((p) => ({ ...p, x: R(p.x + dx), y: R(p.y + y), y1: R(p.y1 + y) })), rails: s.rails.map((p) => ({ ...p, ax: R(p.ax + dx), bx: R(p.bx + dx), ay: R(p.ay + y), by: R(p.by + y) })) });
}
/**
 * What the owner changed in one flat (overlay of backend/sim/builder.py: rooms, gone, goneI, furniture, colliders, lights, interact; coordinates of the expanded record).
 * lists = record with furniture, colliders, lights, interact; rooms = its rooms; dx, dy, level: an opened section has its own origin.
 */
export function applyOver(lists, rooms, bid, no, o, dx = 0, dy = 0, level) {
  const pre = `${bid}/`, gone = new Set(o.gone), gi = new Set([...(o.gone || []), ...(o.goneI || [])]), ch = o.rooms || {};
  for (const r of rooms) { const k = r.id.slice(pre.length); if (!k.startsWith(no + '/')) continue; const q = ch[k] || ch[k.slice(k.indexOf('/') + 1)]; if (q) Object.assign(r, q); }
  const mv = (e) => { const q = { ...e }; if (dx) { q.x = R(q.x - dx); } if (dy) for (const k of ['y', 'y0', 'y1']) if (k in q) q[k] = R(q[k] - dy); if (level !== undefined) q.level = level; if (q.slots) q.slots = q.slots.map((t) => { const u = { ...t, x: R(t.x - dx), y: R(t.y - dy) }; if ('ax' in u) u.ax = R(u.ax - dx); return u; }); return q; };
  const put = (k, drop) => { lists[k] = lists[k].filter((e) => !drop(e)).concat((o[k] || []).map(mv)); };
  if (gone.size || o.furniture?.length) { put('furniture', (e) => gone.has(e.id)); put('colliders', (e) => gone.has(e.id.split('#')[0])); put('lights', (e) => gone.has(e.ref)); }
  if (gi.size || o.interact?.length) put('interact', (e) => gi.has(e.id) || gi.has(e.ref));
}
const noRoom2 = (w) => { const { room2, ...q } = w; void room2; return q; }; // eslint-disable-line no-unused-vars
/** Outer walls only (storeys nobody is in). */
const shellPart = (p, colliders) => ({ rooms: p.rooms, walls: p.walls.filter((w) => w.ext).map(noRoom2), holes: EMPTY, doors: colliders ? p.doors.filter((d) => d.kind === 'entry') : EMPTY, furniture: EMPTY, lights: EMPTY, interact: EMPTY, supports: EMPTY, stairs: EMPTY, colliders: colliders ? p.colliders.filter((c) => c.tag === 'wall_ext') : EMPTY });
const corePart = (p) => ({ ...p, rooms: EMPTY, walls: EMPTY, furniture: EMPTY, lights: EMPTY, interact: EMPTY, doors: EMPTY });

/** Piece by piece: one house is up to 100 KB of records. */
function* copyArch(b, arch) {
  const by = b.y || 0, A = arch?.get ? arch.get(b.arch) : arch?.[b.arch]; if (!A) throw new Error(`expand: arch ${b.arch} is not loaded`);
  const src = {}; let load = 0; for (const k of Object.keys(A)) { const t = JSON.stringify(A[k]); if (t === undefined) continue; if ((load += t.length) > 24000) { load = t.length; yield; } src[k] = JSON.parse(t.replaceAll(`"${b.arch}/`, `"${b.id}/`)); } yield;
  const lift = (e, ...ks) => { for (const k of ks) if (k in e) e[k] = R(e[k] + by); };
  for (const l of src.levels) lift(l, 'y');
  let n = 0; for (const k of LISTS) if (k !== 'stairs') for (const e of src[k] || []) { if (++n % 400 === 0) yield; lift(e, 'y', 'y0', 'y1'); for (const s of e.slots || []) lift(s, 'y'); if (e.b) e.b = b.id; }
  for (const s of src.stairs || []) for (const p of [...s.parts, ...s.rails]) lift(p, 'y', 'y1', 'ay', 'by');
  for (const f of src.features || []) lift(f, 'y', 'y0', 'y1', 'roofY');
  const style = { ...src.style, ...b.style }; for (const k in b) if (k !== 'style' && k !== 'arch') src[k] = b[k]; src.style = style; return src;
}

/** The same as expand() for complete houses, in short steps. */
export function* expandSteps(b, parts, opts = {}) { if (!('arch' in b) || b.arch === 'block') return expand(b, parts, opts); return tag(yield* copyArch(b, parts?.arch), b, parts); }
const tag = (o, b, parts) => { for (const [k, value] of [['compact', b.compact || b], ['parts', parts]]) Object.defineProperty(o, k, { value, enumerable: false, configurable: true, writable: true }); return o; };
export function expand(b, parts, opts = {}) {
  if (!('arch' in b)) return b; const { templates: tpl, arch } = parts || {}, tagged = (o) => tag(o, b, parts);
  if (b.arch !== 'block') { const it = copyArch(b, arch); let s = it.next(); while (!s.done) s = it.next(); return tagged(s.value); }
  if (!tpl) throw new Error('expand: templates are not loaded');
  const src = b.compact || b, by = src.y || 0, W = src.w, n = src.floors, T = TYPES[src.type], py = opts.full !== undefined, full = opts.full ?? 0, st = opts.storey ?? -1, only = opts.entrance ?? -1, id = src.id;
  const out = { ...src }; for (const k of LISTS) out[k] = []; out.levels = []; out.features = src.features || [];
  const at = new Map(); for (const [no, e, f, name] of units(src)) { const k = e * 100 + f; if (!at.has(k)) at.set(k, []); at.get(k).push([name[0] + no, name]); }
  for (let f = 0; f < n; f++) {
    const y = by + 0.2 + f * STO, lv = { level: f, y: R(y), h: 2.8, outline: [[-W / 2, -D2], [W / 2, -D2], [W / 2, D2], [-W / 2, D2]], rooms: [], walls: [], holes: [] }; out.levels.push(lv);
    if (!py && f !== 0 && Math.abs(f - st) > 1) continue;
    for (let e = 0; e < src.entrances; e++) {
      const w = T.w, dx = -W / 2 + w * (e + 0.5), ct = `e${e + 1}f${f}`, mine = only < 0 || only === e, inside = py ? f < full : f === st && mine, well = !py && st >= 0 && mine && Math.abs(f - st) === 1;
      if (!inside && !well && !py && f !== 0) continue;
      for (const [tag, name] of [[ct, `core${src.type}_${f === 0 ? 'ground' : f === n - 1 ? 'top' : 'mid'}`], ...at.get(e * 100 + f)]) {
        let part = tpl[name]; const core = name.startsWith('core');
        if (py) { if (f >= full || (full < n && f === full - 1 && core)) part = { ...part, stairs: [], supports: [], colliders: part.colliders.filter((c) => c.tag !== 'rail') }; if (f >= full) part = { ...shellPart(part, false), rooms: part.rooms }; }
        else if (!inside) { if (well && core) { part = corePart(part); if (f === 0) { const s = shellPart(tpl[name], true); part = { ...part, rooms: s.rooms, walls: s.walls, doors: s.doors }; } } else if (f === 0) part = shellPart(part, true); else continue; }
        place(part, id, tag, ct, dx, y, f, lv, out);
      }
      if (py && f >= full) continue; const xs = dx + T.xs, rects = f === 0 ? [[dx - w / 2, -D2, dx + w / 2, D2]] : [[dx - w / 2, -D2, xs - 1.42, D2], [xs + 1.42, -D2, dx + w / 2, D2], [xs - 1.45, -D2, xs + 1.45, 0.24]];
      rects.forEach(([x0, z0, x1, z1], k) => { if (x1 - x0 > 0.05) out.supports.push({ id: `${id}/fl${k}~${ct}`, x: R((x0 + x1) / 2), z: R((z0 + z1) / 2), hw: R((x1 - x0) / 2), hd: R((z1 - z0) / 2), rotY: 0, kind: 'flat', y: R(y), tag: 'floor', level: f }); });
    }
  }
  if (src.over) for (const [no, e, f] of units(src)) { const o = src.over[no]; if (o && (py ? f < full : f === st && (only < 0 || only === e))) applyOver(out, out.levels[f].rooms, id, no, o); } // the flats as their owners made them
  if (!py) out.storey = st; return tagged(out);
}
