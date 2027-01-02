/**
 * Ways on foot. pathSteps() = the way a tap or an errand walks, street() = the part of it under the open sky, which the goal arrow (wayout.js) follows too.
 *   pathSteps(physics, inter, me, goal) → iterator, its value: [[x, y, z]...]; [] = already there; null = no way at all.
 *   `part: true` on the list = the goal itself cannot be reached, the way ends at the nearest place that can.
 * A way never leads through a flat, a shop, a house or a staircase unless it starts or ends there.
 */
import { flatOf, premiseOf } from './access.js';

const G = 0.3;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const NEAR = 2.5;           // nearer than this counts as having come to the goal: it may be a bench or a car

/** '' = street, 'b_012/17' a flat, 'b_012/2' a shop, 'b_012/stairs', 'house_31'. */
function zoneOf(physics, inter, x, y, z) {
  const [b, , room] = physics.locate(x, y + 0.05, z); if (!b) return ''; const B = inter?.buildings.get(b);
  return B?.access !== 'flats' ? b : room ? flatOf(room) || premiseOf(room, B)?.id || `${b}/stairs` : ''; // in a doorway: between two zones
}
const stairsOf = (physics, inter, p, zone) => (flatOf(physics.locate(p.x, (p.y || 0) + 0.05, p.z)[2]) ? `${zone.split('/')[0]}/stairs` : null);

/** Small weighted A* on the collision world, all at once. */
export function findPath(...a) { const it = pathSteps(...a); let r; do r = it.next(); while (!r.done); return r.value; }
/** The same in small parts (< 1 ms each), so a long way never holds up a frame. */
export function* pathSteps(physics, inter, me, goal) {
  const from = { x: me.x, y: me.y, z: me.z, building: me.building, room: me.room }, to = { x: goal.x, y: goal.y || 0, z: goal.z };
  const A = zoneOf(physics, inter, from.x, from.y, from.z), B = zoneOf(physics, inter, to.x, to.y, to.z), open = new Set(['', A, B, stairsOf(physics, inter, from, A), stairsOf(physics, inter, to, B)]), may = (z) => open.has(z);
  const far = Math.hypot(to.x - from.x, to.z - from.z); let a = null, b = null;
  if (far < 30 || A === B) { a = yield* search(physics, inter, from, to, G, 0.27, 5000, may); if (a.full) return a.path; }
  // Between a bed and a wardrobe the gap is narrower than the coarse grid can see.
  if (A && B && A.split('/')[0] === B.split('/')[0]) { b = yield* search(physics, inter, from, to, 0.13, 0.252, 24000, may); if (b.full) return b.path; if (a && b.rest > a.rest - 0.3) b = a; if (A === B) return ended(b, far); }
  // Further: out of the house, along the street, into the house; each part is small, and round a whole block the street part goes in metres.
  const legs = []; let p = from, end = to;
  if (A) { const o = yield* gate(physics, inter, from, A, may, false); if (!o) return ended(b || a || (yield* search(physics, inter, from, to, G, 0.27, 24000, may)), far); legs.push(...o.path); p = o.spot; }
  let last = null;
  if (B) { last = yield* gate(physics, inter, to, B, may, true); if (last) end = last.spot; }
  const s = yield* street(physics, p, end); if (s.path) for (const q of s.path.slice(1)) legs.push(q);
  if (s.path?.length) { const q = s.path.at(-1); p = { x: q[0], y: q[1], z: q[2], building: null }; }
  let rest = Math.hypot(p.x - to.x, p.z - to.z) + Math.abs(p.y - to.y) * 2.5;
  if (s.full || rest < 12) { // the last metres to the very place, through the door
    const c = yield* search(physics, inter, p, to, G, 0.27, last ? 24000 : 5000, may); if (c.path && c.rest < rest - 0.1) { legs.push(...c.path); rest = c.rest; }
  }
  return ended({ path: legs, rest }, far);
}
/** A way that stops short: worth walking only when it really brings the person nearer. */
function ended(r, far) {
  if (!r?.path) return r?.rest < 0.4 ? [] : null;
  if (r.rest < NEAR) return r.path; if (!r.path.length || r.rest > far - 2) return null;
  r.path.part = true; return r.path;
}
/** The street door of a zone: {spot in front of it, path from the person to the spot}. entering: the person is the goal inside, only the spot matters. */
function* gate(physics, inter, p, zone, may, entering) {
  const bid = zone.split('/')[0], B = inter.buildings.get(bid), shop = B?.access === 'flats' && B.premises?.some((q) => q.id === zone), L = [];
  for (const o of inter.doors.values()) {
    if (o.building !== bid || (o.d.kind !== 'entry' && o.d.kind !== 'back') || flatOf(o.id)) continue;
    if (B?.access === 'flats' && (shop ? premiseOf(o.id, B)?.id !== zone : premiseOf(o.id, B))) continue;
    for (const k of [1, -1]) { const x = o.x + o.sin * k, z = o.z + o.cos * k, y = physics.ground(x, z, o.y + 0.4); if (y != null && !physics.locate(x, y + 0.05, z)[0] && physics.canStand(x, z, y, 0.27)) { L.push({ x, y, z, o, d: Math.hypot(o.x - p.x, o.z - p.z) + Math.abs(o.y - p.y) }); break; } }
  }
  L.sort((a, b) => a.d - b.d);
  for (const q of L.slice(0, 3)) { // the nearest door may belong to another staircase
    const spot = { x: q.x, y: q.y, z: q.z, building: null }; if (entering && !inter.passable(q.o, { building: null, room: null })) continue;
    const r = yield* entering ? search(physics, inter, spot, p, G, 0.27, 16000, may) : search(physics, inter, p, spot, G, 0.27, 16000, may);
    if (r.full || (entering && r.rest < NEAR)) return { spot, path: r.path || [] };
  }
  return null;
}

/**
 * The way outside, round houses and fences: A* over whole metres, and over half metres when that finds no gap. Every step is checked as it is walked.
 * → {full, path: [[x, y, z]...] from the start on, or null, rest}. ahead: enough when the way has come so much nearer; reach: so near is there; raw: every step, not only the corners.
 */
export function* street(physics, from, goal, { limit = 24000, ahead = Infinity, reach = 0, raw = false } = {}) {
  let r = yield* grid(physics, from, goal, 1, limit, ahead, reach);
  if (!r.full && !(yield* grid(physics, goal, from, 0.5, 6000, Infinity, 0)).shut) { // a goal in a closed yard is found out at once from its own side
    const q = yield* grid(physics, from, goal, 0.5, limit * 2, ahead, reach); if (q.full || q.rest < r.rest - 1) r = q;
  }
  if (!r.nodes) return { full: r.full, path: null, rest: r.rest };
  if (raw) return { full: r.full, path: r.nodes.map((c) => [c.x, c.y, c.z]), rest: r.rest };
  const n = r.nodes, out = [[n[0].x, n[0].y, n[0].z]]; let a = n[0];
  for (let i = 1; i < n.length;) { let j = i; while (j + 1 < n.length && j - i < 40 && straight(physics, a, n[j + 1])) { j++; yield; } a = n[j]; out.push([a.x, a.y, a.z]); i = j + 1; yield; }
  return { full: r.full, path: out, rest: r.rest };
}
function* grid(physics, from, goal, S, limit, ahead, reach) {
  const H = (x, y, z) => Math.hypot(x - goal.x, z - goal.z) + Math.abs(y - (goal.y ?? y)) * 1.5, K = (i, j, y) => ((i + 2048) * 4096 + j + 2048) * 64 + (Math.round(y / 1.3) + 32 & 63);
  const start = { i: 0, j: 0, x: from.x, y: from.y, z: from.z, g: 0, h: H(from.x, from.y, from.z), p: null }, done = new Map(), free = new Map(), buckets = []; let low = 0, top = start, n = 0, full = start.h < 1;
  const put = (c) => { const k = Math.max(0, Math.floor((c.g + c.h - start.h) * 2)); (buckets[k] ||= []).push(c); if (k < low) low = k; }; put(start); // a queue by half metres is enough here
  while (!full && n < limit) {
    while (low < buckets.length && !buckets[low]?.length) low++; if (low >= buckets.length) break;
    const c = buckets[low].pop();
    if (c.p) { if (done.has(K(c.i, c.j, c.y))) continue; const y = glide(physics, c.p, c); if (y === null) continue; c.y = y; } // the step is walked only when it is wanted
    const k = K(c.i, c.j, c.y); if (done.has(k)) continue; done.set(k, 1); if (!(++n & 7)) yield;
    if (c.h < top.h) top = c; if (c.h < Math.max(reach, S * 1.2) || start.h - c.h > ahead) { full = true; break; }
    for (const [a, b] of DIRS) {
      const i = c.i + a, j = c.j + b; if (i < -2000 || i > 2000 || j < -2000 || j > 2000) continue; const x = from.x + i * S, z = from.z + j * S, q = K(i, j, c.y); if (done.has(q)) continue;
      let ok = free.get(q); if (ok === undefined) { const y = physics.ground(x, z, c.y + 0.3); ok = y !== null && !physics.locate(x, y + 0.1, z)[0] && physics.canStand(x, z, y, 0.29); free.set(q, ok); } if (!ok) continue;
      put({ i, j, x, y: c.y, z, g: c.g + (a && b ? 1.414 : 1) * S, h: H(x, c.y, z), p: c });
    }
  }
  const shut = !full && n < limit; // everything around is known, there is no way out
  if (top === start) return { full, shut, nodes: full ? [start] : null, rest: start.h };
  const nodes = []; for (let c = top; c; c = c.p) nodes.push(c); return { full, shut, nodes: nodes.reverse(), rest: top.h };
}
/** Walks straight from a to b: the height there, or null when something is in the way. */
function glide(physics, a, b) {
  const d = Math.hypot(b.x - a.x, b.z - a.z), n = Math.ceil(d / 0.25); let y = a.y;
  for (let i = 1; i <= n; i++) { const x = a.x + (b.x - a.x) * i / n, z = a.z + (b.z - a.z) * i / n, g = physics.ground(x, z, y); if (g == null || y - g > 0.5 || !physics.canStand(x, z, g, 0.29)) return null; y = g; }
  return y;
}
/** The door that the next steps of a path lead through, looked for near the walker; a door just beside the way is none. */
export function doorAhead(inter, me, path, i) {
  for (const o of inter.doorsAround(me.x, me.y, me.z, 1.5)) {
    const side = (x, z) => (x - o.x) * o.sin + (z - o.z) * o.cos, off = (x, z) => (x - o.x) * o.cos - (z - o.z) * o.sin, half = (o.w || 1) / 2 + 0.25; let ax = me.x, az = me.z;
    for (let k = i; k < path.length && k < i + 4; k++) { const [bx, , bz] = path[k], a = side(ax, az), b = side(bx, bz); if (a * b < 0 && Math.abs(off(ax + (bx - ax) * a / (a - b), az + (bz - az) * a / (a - b))) < half) return o; ax = bx; az = bz; }
  }
  return null;
}

/** A* on a grid of G metres, doors included. may(zone): which homes, shops and staircases the way may lead through. */
function* search(physics, inter, from, goal, G, R, limit, may) {
  const g = physics.ground(goal.x, goal.z, goal.y + 0.2);
  const gy = g ?? goal.y;
  const nodes = [], open = [], seen = new Map(), cells = new Map();
  const id = (i, j, y) => `${i},${j},${Math.round(y / 0.65)}`;
  const h = (x, y, z) => Math.hypot(x - goal.x, z - goal.z) + Math.abs(y - gy) * 2.5;
  const push = (n) => { let i = open.push(n) - 1; while (i) { const p = (i - 1) >> 1; if (open[p].f <= n.f) break; open[i] = open[p]; i = p; } open[i] = n; };
  const pop = () => {
    const top = open[0], n = open.pop();
    if (open.length) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= open.length) break; if (c + 1 < open.length && open[c + 1].f < open[c].f) c++; if (open[c].f >= n.f) break; open[i] = open[c]; i = c; } open[i] = n; }
    return top;
  };
  const start = { x: from.x, y: from.y, z: from.z, i: Math.round(from.x / G), j: Math.round(from.z / G), g: 0, f: 0, p: null };
  push(start); seen.set(id(start.i, start.j, start.y), 0);
  let best = start, bh = h(start.x, start.y, start.z), n = 0;
  while (open.length && n++ < limit) {
    if (!(n & 15)) yield;
    const c = pop();
    if (c.dead) continue;
    const hc = h(c.x, c.y, c.z);
    if (hc < bh) { bh = hc; best = c; if (hc < 0.32) break; }
    for (const [di, dj] of DIRS) {
      const i = c.i + di, j = c.j + dj, x = i * G, z = j * G;
      // A cell is asked for by up to eight neighbours at much the same height: test it once.
      const ck = (i + 4096) * 67108864 + (j + 4096) * 8192 + Math.round(c.y * 12) + 512;
      let q = cells.get(ck);
      if (q === undefined) { const gy0 = physics.ground(x, z, c.y); q = gy0 == null || !may(zoneOf(physics, inter, x, gy0, z)) ? null : { y: gy0, free: physics.canStand(x, z, gy0, R) }; cells.set(ck, q); }
      if (!q) continue;
      const y = q.y;
      if (c.y - y > 0.55) continue;
      if (slit(physics, c.x, c.z, x, z, c.y)) continue; // a slit in the ground between two good cells: a wall, the edge of a quay
      let cost = di && dj ? 1.414 * G : G;
      if (!q.free) {
        const d = inter?.doorNear(x, y, z);
        if (!d || inter.doorState(d.id).open || !inter.passable(d, from)) continue;
        const dx = x - d.x, dz = z - d.z, off = Math.abs(dx * d.cos - dz * d.sin);
        if (off > d.w / 2 - 0.16) continue;
        cost += 0.8;
      }
      const k = id(i, j, y), ng = c.g + cost, old = seen.get(k);
      if (old !== undefined && old <= ng) continue;
      seen.set(k, ng);
      push({ x, y, z, i, j, g: ng, f: ng + h(x, y, z) * 1.25, p: c });
    }
  }
  const full = bh < 0.4;
  if (best === start) return { full, rest: bh, path: full ? [] : null };
  for (let c = best; c; c = c.p) nodes.push(c);
  nodes.reverse();
  // String pulling: drop nodes that can be skipped in a straight walk.
  const out = [];
  let a = nodes[0];
  for (let i = 1; i < nodes.length;) {
    let j = i;
    while (j + 1 < nodes.length && j - i < 60 && straight(physics, a, nodes[j + 1])) j++;
    a = nodes[j]; out.push([a.x, a.y, a.z]); i = j + 1; yield;
  }
  if (bh < 0.32 && g != null && physics.canStand(goal.x, goal.z, gy, 0.26)) out.push([goal.x, gy, goal.z]);
  return { full, rest: bh, path: out };
}

function slit(physics, ax, az, bx, bz, y) { for (const k of [0.25, 0.5, 0.75]) if (physics.ground(ax + (bx - ax) * k, az + (bz - az) * k, y) == null) return true; return false; }
function straight(physics, a, b) {
  const d = Math.hypot(b.x - a.x, b.z - a.z), n = Math.ceil(d / 0.2);
  let y = a.y;
  for (let i = 1; i <= n; i++) {
    const x = a.x + ((b.x - a.x) * i) / n, z = a.z + ((b.z - a.z) * i) / n, g = physics.ground(x, z, y);
    if (g == null || y - g > 0.5 || !physics.canStand(x, z, g, 0.29)) return false;
    if (slit(physics, x - (b.x - a.x) / n, z - (b.z - a.z) / n, x, z, y)) return false;
    y = g;
  }
  return Math.abs(y - b.y) < 0.3;
}
