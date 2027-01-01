/**
 * The next door on the way to a target: out of the flat, down the stairs, out of the house, or up to the own flat.
 * An arrow that points through the wall at a tram stop leaves a newcomer standing in his room.
 * stepTo(me, t, inter, physics) → t itself, or {x, y, z, label, lift, door, via: true}
 */
import { flatOf, premiseOf } from './access.js';

export function stepTo(me, t, inter, physics) {
  if (!t || t.x == null || !me?.building) return t;
  const b = inter.buildings.get(me.building); if (!b) return t;
  const [at, , room] = physics.locate(t.x, (t.y || 0) + 0.05, t.z), here = at === b.id, flats = b.access === 'flats';
  const mine = flats ? flatOf(me.room) : null, shop = flats ? premiseOf(me.room, b) : null, goal = here && flats ? flatOf(room) : null, goalShop = here && flats ? premiseOf(room, b) : null;
  if (here && mine === goal && (shop?.id || null) === (goalShop?.id || null)) return t;
  const go = (o, label) => { if (!o) return t; const up = o.y - me.y; return { x: o.x, y: o.y, z: o.z, label: up < -1.5 ? 'Вниз по лестнице' : up > 1.5 ? 'Вверх по лестнице' : label, lift: Math.abs(up) > 1.5 ? Math.sign(up) : 0, door: o.id, via: true }; };
  if (mine) return go(inter.doors.get(`${mine}/door_flat`), 'Дверь в подъезд');
  if (shop) return go(inter.doors.get(`${b.id}/door_shop~${shop.id.split('/')[1]}`), 'Выход на улицу');
  if (goal) return go(inter.doors.get(`${goal}/door_flat`), 'Дверь квартиры');
  let best = null, d = Infinity;
  for (const o of inter.doors.values()) if (o.building === b.id && o.d.kind === 'entry' && !/door_shop~/.test(o.id) && !flatOf(o.id)) { const q = Math.hypot(o.x - me.x, o.z - me.z); if (q < d) { d = q; best = o; } }
  return go(best, 'Выход на улицу');
}

/**
 * The same with the rooms in between: the nearest shut door on the real path, and `ax, az` = the corner to walk to now (the arrow turns there, the
 * distance and the light column stay with the door). The path is searched in small portions; until it is found the last answer stays.
 */
export class WayOut {
  constructor(inter, physics, search) { this.inter = inter; this.physics = physics; this.search = search; this.key = ''; this.path = null; this.it = null; }
  step(me, t) {
    const s = stepTo(me, t, this.inter, this.physics); if (!s || s.x == null || !me) return s;
    if (Math.hypot(t.x - (this.gx ?? t.x), t.z - (this.gz ?? t.z)) > 6) { this.key = ''; this.path = this.it = this.corner = null; } this.gx = t.x; this.gz = t.z; // another goal
    if (!me.building) return this._street(me, s);
    if (!s.via && this.physics.locate(s.x, (s.y || 0) + 0.05, s.z)[0] !== me.building) return s;
    const door = s.door && this.inter.doors.get(s.door); if (door && s.label === 'Выход на улицу') this.exit = door;
    const key = `${Math.round(s.x * 2)},${Math.round(s.z * 2)},${Math.round(s.y || 0)}|${Math.round(me.x)},${Math.round(me.y)},${Math.round(me.z)}`;
    if (key !== this.key) { this.key = key; this.it = this.search(this.physics, this.inter, me, door ? this.inter.standFor(door, me) : { x: s.x, y: s.y || me.y, z: s.z }); }
    if (this.it) { const t0 = performance.now(); let r; do r = this.it.next(); while (!r.done && performance.now() - t0 < 2); if (r.done) { this.it = null; this.path = r.value; this.to = s.door || ''; } }
    if (door) { // straight in front of the door: the arrow goes through it, not to the spot before it
      const a = through(door, me); if (a) return { ...s, ax: a[0], az: a[1] };
    }
    if (!this.path?.length || this.to !== (s.door || '')) return s;
    let a = null;
    for (const [x, y, z] of this.path) {
      const d = this.inter.doorNear(x, y, z, 0.5);
      if (d && d !== door && !this.inter.doorState(d.id).open && Math.hypot(d.x - me.x, d.z - me.z) > 0.2 && this._across(me, s, d)) return { x: d.x, y: d.y, z: d.z, label: 'Дверь из комнаты', lift: 0, door: d.id, via: true, ...(a && { ax: a[0], az: a[1] }) };
      if (Math.abs(y - me.y) < 0.9 && this.physics.lineClear(me.x, me.y + 0.5, me.z, x, y + 0.5, z, 0.15)) a = [x, z];
    }
    return a && Math.hypot(a[0] - me.x, a[1] - me.z) > 0.6 ? { ...s, ax: a[0], az: a[1] } : s;
  }
  /** In the street: the arrow goes round a house or a fence. The corner is looked up five times a second, the way again after every three metres or four seconds. */
  _street(me, s) {
    const now = performance.now(), D = Math.hypot(s.x - me.x, s.z - me.z), P = this.physics;
    const e = this.exit; // just out of the door: some steps away from the house first, not back through it
    if (e) { const dx = me.x - e.x, dz = me.z - e.z, k = (Math.sign(dx * e.sin + dz * e.cos) || 1) * 4; if (Math.hypot(dx, dz) < 2.4 && D > 5) return { ...s, ax: e.x + e.sin * k, az: e.z + e.cos * k }; this.exit = null; }
    if (s.door === true) { // a house to go into: near it the arrow goes through its door
      let o = null, d = 3.5; if (D < 12) for (const q of this.inter.doors.values()) if (q.d?.kind === 'entry' && Math.abs(q.y - me.y) < 2) { const e = Math.hypot(q.x - s.x, q.z - s.z); if (e < d) { d = e; o = q; } }
      s = { ...s, via: true }; if (o) { s.x = o.x; s.y = o.y; s.z = o.z; if (Math.hypot(o.x - me.x, o.z - me.z) < 3) { s.label = 'Заходите в дверь'; const a = through(o, me); if (a) return { ...s, ax: a[0], az: a[1] }; } }
    }
    const key = `s${Math.round(s.x / 2)},${Math.round(s.z / 2)}|${Math.round(me.x / 3)},${Math.round(me.z / 3)}|${Math.floor(now / 4000)}`; // the houses around may still be loading
    if (key !== this.key) { this.key = key; const k = Math.min(1, AHEAD / (D || 1)); this.it = D < 4 || seen(P, me, me.x + (s.x - me.x) * k, me.z + (s.z - me.z) * k, D <= AHEAD) ? null : roundHouses(P, me, s); if (!this.it) this.path = null; this.at = 0; }
    if (this.it) { let r; do r = this.it.next(); while (!r.done && performance.now() - now < 2); if (r.done) { this.it = null; this.path = r.value; this.to = 'street'; this.at = 0; } }
    if (this.to !== 'street' || !this.path?.length) return s;
    if (now - (this.at || 0) > 200) { this.at = now; this.corner = null; for (const [x, z] of this.path) if (Math.hypot(x - me.x, z - me.z) < 40 && seen(P, me, x, z, false)) this.corner = [x, z]; }
    const a = this.corner; return a && Math.hypot(a[0] - me.x, a[1] - me.z) > 1 ? { ...s, ax: a[0], az: a[1] } : s;
  }
  /** Does the path really go through this door, not just past it: it leaves it on the other side. */
  _across(me, s, d) {
    const side = (x, z) => (x - d.x) * d.sin + (z - d.z) * d.cos, P = this.path; let n = 0, near = 1.2;
    for (let i = 1; i < P.length; i++) { const p = P[i - 1], q = P[i]; if (side(p[0], p[2]) * side(q[0], q[2]) <= 0 && Math.hypot((p[0] + q[0]) / 2 - d.x, (p[2] + q[2]) / 2 - d.z) < Math.max(near, Math.hypot(q[0] - p[0], q[2] - p[2]))) n++; }
    return n % 2 === 1 || (!n && side(me.x, me.z) * side(P[0][0], P[0][2]) < 0);
  }
}

/** A point behind the door for the one who stands straight in front of it; null = go to the front of it first. */
function through(o, me) {
  const dx = me.x - o.x, dz = me.z - o.z, side = dx * o.sin + dz * o.cos, k = Math.sign(side) * 1.2;
  return Math.abs(dx * o.cos - dz * o.sin) < o.w / 2 - 0.1 && Math.abs(side) < 2.2 && Math.abs(o.y - me.y) < 0.6 ? [o.x - o.sin * k, o.z - o.cos * k] : null;
}

// ---------------------------------------------------------------- the street
const AHEAD = 70, LIMIT = 24000; // 18 ms in all for a yard that opens only on the far side, 2 ms per frame
const land = (P, x, z, y) => P.ground(x, z, y) ?? y;
/** Nothing solid on the straight line; `end`: the last metres may belong to the house with the door we look for. */
function seen(P, me, x, z, end) {
  const d = Math.hypot(x - me.x, z - me.z), n = Math.ceil(d); let y = me.y, px = me.x, pz = me.z, py = y;
  for (let i = 1; i <= n; i++) {
    const X = me.x + (x - me.x) * i / n, Z = me.z + (z - me.z) * i / n; y = land(P, X, Z, y);
    if (end && n - i < 3) return true;
    if (P.locate(X, y + 0.1, Z)[0] || !P.lineClear(px, py + 0.5, pz, X, y + 0.5, Z, 0.2)) return false;
    px = X; pz = Z; py = y;
  }
  return true;
}
/** A* over whole metres, in small portions. Returns [[x, z]...] to the goal, or to the nearest place reached if that is clearly nearer than now. */
export function* roundHouses(P, me, goal, limit = LIMIT) {
  const X0 = Math.round(me.x), Z0 = Math.round(me.z), h = (i, j) => Math.hypot(X0 + i - goal.x, Z0 + j - goal.z), K = (i, j) => (i + 512) * 1024 + j + 512;
  const start = { i: 0, j: 0, x: me.x, z: me.z, y: me.y, g: 0, h: h(0, 0), p: null }, best = new Map([[K(0, 0), 0]]), free = new Map();
  const buckets = []; let low = 0, top = start, n = 0;             // a queue by whole half metres is enough here
  const put = (c) => { const k = Math.floor((c.g + c.h - start.h) * 2); (buckets[Math.max(0, k)] ||= []).push(c); if (k < low) low = Math.max(0, k); };
  put(start);
  while (n++ < limit) {
    if (!(n & 15)) yield;
    while (low < buckets.length && !buckets[low]?.length) low++;
    if (low >= buckets.length) break;
    const c = buckets[low].pop(); if (best.get(K(c.i, c.j)) < c.g) continue;
    if (c.h < top.h) top = c;
    if (c.h < 2 || start.h - c.h > AHEAD) break;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      if (!a && !b) continue;
      const i = c.i + a, j = c.j + b; if (i < -500 || i > 500 || j < -500 || j > 500) continue;
      const k = K(i, j), g = c.g + (a && b ? 1.414 : 1); if (best.has(k) && best.get(k) <= g) continue;
      const x = X0 + i, z = Z0 + j; let y = free.get(k);
      if (y === undefined) { y = land(P, x, z, c.y); if (P.locate(x, y + 0.1, z)[0] || !P.canStand(x, z, y, 0.3)) y = null; free.set(k, y); }
      if (y === null || Math.abs(y - c.y) > 1.2 || !P.lineClear(c.x, c.y + 0.5, c.z, x, y + 0.5, z, 0.1)) continue;
      best.set(k, g); put({ i, j, x, z, y, g, h: h(i, j), p: c });
    }
  }
  if (start.h - top.h < 3 && top.h > 2) return null;
  const out = []; for (let c = top; c; c = c.p) out.push([c.x, c.z]); return out.reverse();
}
